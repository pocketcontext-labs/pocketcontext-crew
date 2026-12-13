package crewruntime

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const (
	wakeStreamBrokerStore = "crew.wake_stream.broker"
	wakeStreamKeyStore    = "crew.wake_stream.keypath"

	// WakeStreamPath is the shared SSE doorbell endpoint served directly in
	// standalone/dev mode and intercepted by Drop's privateingress on Drop nodes
	// without waking the sleeping microVM.
	WakeStreamPath = "/.well-known/drop/wake"

	wakeTokenPrefix    = "pcw1."
	wakeStreamRingSize = 256
	wakeStreamMaxSubs  = 32
	wakeKeepaliveEvery = 25 * time.Second
	wakeMaxTopics      = 32
)

var wakeTopicPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

type wakeDoorbellEvent struct {
	Seq   uint64 `json:"seq"`
	Topic string `json:"topic,omitempty"`
	At    string `json:"at,omitempty"`
}

type wakeTokenPayload struct {
	App    string   `json:"app"`
	Iat    int64    `json:"iat"`
	Topics []string `json:"topics,omitempty"`
}

type wakeSubscriber struct {
	ch     chan wakeDoorbellEvent
	topics map[string]bool // empty = subscribe to all topics
}

func (s *wakeSubscriber) matches(topic string) bool {
	if len(s.topics) == 0 || topic == "" {
		return true
	}
	return s.topics[topic]
}

// wakeStreamBroker is a lightweight in-memory SSE doorbell per Crew instance.
// It carries only opaque monotonic sequence numbers and optional opaque topic
// IDs (agent IDs — never agent names, task prose or secrets), and forwards
// rings to Drop's node-local host-services broker when running inside Drop.
type wakeStreamBroker struct {
	queueID          string
	dropWakeEndpoint string
	dropClient       *http.Client
	keepalive        time.Duration

	mu          sync.Mutex
	seq         uint64
	ring        []wakeDoorbellEvent
	subs        map[uint64]*wakeSubscriber
	nextSub     uint64
	forwardBusy bool
	forwardQ    []string
}

func newWakeStreamBroker(dropEndpoint string) *wakeStreamBroker {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		now := time.Now().UnixNano()
		for i := range raw {
			raw[i] = byte(now >> uint((i%8)*8))
		}
	}
	return &wakeStreamBroker{
		queueID:          hex.EncodeToString(raw[:]),
		dropWakeEndpoint: strings.TrimRight(dropEndpoint, "/"),
		dropClient: &http.Client{
			Timeout: 2 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		keepalive: wakeKeepaliveEvery,
		ring:      make([]wakeDoorbellEvent, 0, wakeStreamRingSize),
		subs:      make(map[uint64]*wakeSubscriber),
	}
}

func detectDropWakeEndpoint() string {
	for _, env := range []string{"DROP_WAKE_ENDPOINT", "AWS_ENDPOINT_URL_S3"} {
		raw := strings.TrimSpace(os.Getenv(env))
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "http" || u.User != nil || u.RawQuery != "" || u.Port() == "" {
			continue
		}
		ip := net.ParseIP(u.Hostname())
		if ip == nil || !ip.IsLoopback() {
			continue
		}
		return strings.TrimRight(raw, "/")
	}
	return ""
}

func configureWakeStream(app core.App, p *Project) {
	app.Store().Set(wakeStreamKeyStore, filepath.Join(p.Cache, "crew-wake.key"))
	app.Store().Set(wakeStreamBrokerStore, newWakeStreamBroker(detectDropWakeEndpoint()))
}

func wakeBroker(app core.App) *wakeStreamBroker {
	if app == nil {
		return nil
	}
	b, _ := app.Store().Get(wakeStreamBrokerStore).(*wakeStreamBroker)
	return b
}

func sanitizeWakeTopic(topic string) string {
	topic = strings.TrimSpace(topic)
	if topic == "" || !wakeTopicPattern.MatchString(topic) {
		return ""
	}
	return topic
}

func sanitizeWakeTopics(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var out []string
	seen := map[string]bool{}
	for _, item := range raw {
		for _, part := range strings.Split(item, ",") {
			t := strings.TrimSpace(part)
			if t == "" {
				continue
			}
			if !wakeTopicPattern.MatchString(t) {
				return nil, fmt.Errorf("invalid wake topic %q", t)
			}
			if !seen[t] {
				seen[t] = true
				out = append(out, t)
			}
			if len(out) > wakeMaxTopics {
				return nil, fmt.Errorf("at most %d wake topics are allowed", wakeMaxTopics)
			}
		}
	}
	return out, nil
}

// ringWakeStream rings the local SSE doorbell for topic (an opaque agent ID,
// or "" for a broadcast test ring) and forwards to Drop host services when
// running on Drop. It is non-blocking and never fails a task mutation.
func ringWakeStream(app core.App, topic string) uint64 {
	b := wakeBroker(app)
	if b == nil {
		return 0
	}
	return b.Ring(topic)
}

func (b *wakeStreamBroker) Ring(topic string) uint64 {
	topic = sanitizeWakeTopic(topic)
	ev := wakeDoorbellEvent{
		Topic: topic,
		At:    time.Now().UTC().Format(time.RFC3339),
	}
	var launchForward bool

	b.mu.Lock()
	b.seq++
	ev.Seq = b.seq
	if len(b.ring) >= wakeStreamRingSize {
		copy(b.ring, b.ring[1:])
		b.ring[len(b.ring)-1] = ev
	} else {
		b.ring = append(b.ring, ev)
	}
	for _, sub := range b.subs {
		if !sub.matches(topic) {
			continue
		}
		select {
		case sub.ch <- ev:
		default:
			select {
			case <-sub.ch:
			default:
			}
			select {
			case sub.ch <- ev:
			default:
			}
		}
	}
	if b.dropWakeEndpoint != "" {
		if !slices.Contains(b.forwardQ, topic) && len(b.forwardQ) < wakeStreamRingSize {
			b.forwardQ = append(b.forwardQ, topic)
		}
		if !b.forwardBusy {
			b.forwardBusy = true
			launchForward = true
		}
	}
	b.mu.Unlock()

	if launchForward {
		go b.forwardDropWakeLoop()
	}
	return ev.Seq
}

func (b *wakeStreamBroker) forwardDropWakeLoop() {
	for {
		b.mu.Lock()
		if len(b.forwardQ) == 0 {
			b.forwardBusy = false
			b.mu.Unlock()
			return
		}
		topic := b.forwardQ[0]
		b.forwardQ = b.forwardQ[1:]
		b.mu.Unlock()

		b.postDropWake(topic)
	}
}

func (b *wakeStreamBroker) postDropWake(topic string) {
	var body []byte
	if topic != "" {
		body, _ = json.Marshal(map[string]string{"topic": topic})
	}
	req, err := http.NewRequest(http.MethodPost, b.dropWakeEndpoint+"/_drop/wake", bytes.NewReader(body))
	if err != nil {
		return
	}
	if len(body) > 0 {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := b.dropClient.Do(req)
	if err != nil {
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
}

func (b *wakeStreamBroker) stats(topic string) (queueID string, seq uint64, subscribers int) {
	topic = sanitizeWakeTopic(topic)
	b.mu.Lock()
	defer b.mu.Unlock()
	if topic == "" {
		return b.queueID, b.seq, len(b.subs)
	}
	count := 0
	for _, sub := range b.subs {
		if sub.matches(topic) {
			count++
		}
	}
	return b.queueID, b.seq, count
}

func (b *wakeStreamBroker) snapshot() (total int, wildcard int, topics []string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	total = len(b.subs)
	seen := map[string]bool{}
	for _, sub := range b.subs {
		if len(sub.topics) == 0 {
			wildcard++
			continue
		}
		for t := range sub.topics {
			if !seen[t] {
				seen[t] = true
				topics = append(topics, t)
			}
		}
	}
	slices.Sort(topics)
	if topics == nil {
		topics = []string{}
	}
	return total, wildcard, topics
}

var wakeKeyMu sync.Mutex

func wakeAppID() string {
	for _, env := range []string{"CREW_DROP_APP_ID", "DROP_APP_ID"} {
		if v := strings.TrimSpace(os.Getenv(env)); v != "" {
			return v
		}
	}
	return "local"
}

func wakeSecretIsExternal() bool {
	return len(strings.TrimSpace(os.Getenv("DROP_WAKE_SECRET"))) >= 16
}

func wakeKeyConfigured(app core.App) bool {
	if wakeSecretIsExternal() {
		return true
	}
	if app == nil {
		return false
	}
	path, _ := app.Store().Get(wakeStreamKeyStore).(string)
	if path == "" {
		return false
	}
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular() && st.Size() == 32
}

func wakeSecret(app core.App, rotate bool) ([]byte, error) {
	if env := strings.TrimSpace(os.Getenv("DROP_WAKE_SECRET")); len(env) >= 16 {
		if rotate {
			return nil, errors.New("wake token rotation is managed by Drop for this deployment")
		}
		return []byte(env), nil
	}
	path, _ := app.Store().Get(wakeStreamKeyStore).(string)
	if path == "" {
		return nil, errors.New("wake stream key storage unavailable")
	}
	wakeKeyMu.Lock()
	defer wakeKeyMu.Unlock()
	if !rotate {
		if b, err := os.ReadFile(path); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, errors.New("wake stream key storage unavailable")
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, errors.New("wake key generation failed")
	}
	if err := writeAtomic(path, b, 0o600); err != nil {
		return nil, errors.New("wake stream key storage unavailable")
	}
	return b, nil
}

func mintWakeToken(app core.App, rotate bool, topics []string) (string, error) {
	cleanTopics, err := sanitizeWakeTopics(topics)
	if err != nil {
		return "", err
	}
	secret, err := wakeSecret(app, rotate)
	if err != nil {
		return "", err
	}
	payloadBytes, err := json.Marshal(wakeTokenPayload{
		App:    wakeAppID(),
		Iat:    time.Now().UTC().Unix(),
		Topics: cleanTopics,
	})
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payloadBytes)
	sig := signWakePayload(secret, encoded)
	return wakeTokenPrefix + encoded + "." + sig, nil
}

func signWakePayload(secret []byte, encodedPayload string) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte("drop-wake-v1\x00"))
	mac.Write([]byte(encodedPayload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func verifyWakeToken(app core.App, token string) (wakeTokenPayload, bool) {
	var zero wakeTokenPayload
	if !strings.HasPrefix(token, wakeTokenPrefix) {
		return zero, false
	}
	rest := strings.TrimPrefix(token, wakeTokenPrefix)
	encoded, gotSig, ok := strings.Cut(rest, ".")
	if !ok || encoded == "" || gotSig == "" || strings.Contains(gotSig, ".") {
		return zero, false
	}
	secret, err := wakeSecret(app, false)
	if err != nil {
		return zero, false
	}
	wantSig := signWakePayload(secret, encoded)
	if !hmac.Equal([]byte(gotSig), []byte(wantSig)) {
		return zero, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return zero, false
	}
	var payload wakeTokenPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return zero, false
	}
	if payload.App != wakeAppID() {
		return zero, false
	}
	return payload, true
}

func extractWakeBearer(r *http.Request) string {
	if tok := strings.TrimSpace(r.Header.Get("X-Drop-Wake-Token")); tok != "" {
		return tok
	}
	auth := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(auth) < 8 || !strings.EqualFold(auth[:7], "Bearer ") {
		return ""
	}
	return strings.TrimSpace(auth[7:])
}

func parseLastEventID(raw string) (queueID string, seq uint64, ok bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", 0, false
	}
	qid, seqStr, found := strings.Cut(raw, ":")
	if !found || qid == "" || seqStr == "" {
		return "", 0, false
	}
	n, err := strconv.ParseUint(seqStr, 10, 64)
	if err != nil {
		return "", 0, false
	}
	return qid, n, true
}

func resolveSubscribedTopics(tokenTopics []string, queryTopics []string) (map[string]bool, error) {
	requested, err := sanitizeWakeTopics(queryTopics)
	if err != nil {
		return nil, err
	}
	if len(tokenTopics) > 0 {
		allowed := make(map[string]bool, len(tokenTopics))
		for _, t := range tokenTopics {
			allowed[t] = true
		}
		if len(requested) == 0 {
			return allowed, nil
		}
		filtered := make(map[string]bool, len(requested))
		for _, t := range requested {
			if !allowed[t] {
				return nil, fmt.Errorf("topic %q is outside this wake token's scope", t)
			}
			filtered[t] = true
		}
		return filtered, nil
	}
	if len(requested) == 0 {
		return nil, nil
	}
	out := make(map[string]bool, len(requested))
	for _, t := range requested {
		out[t] = true
	}
	return out, nil
}

func registerWakeStreamRoutes(e *core.ServeEvent) error {
	// Owner-only read-only wake status (never mints or exposes tokens).
	e.Router.GET("/api/crew/wake-status", func(re *core.RequestEvent) error {
		re.Response.Header().Set("Cache-Control", "no-store")
		mode := "direct"
		if wakeSecretIsExternal() || detectDropWakeEndpoint() != "" {
			mode = "drop"
		}
		total, wildcard, topics := 0, 0, []string{}
		if b := wakeBroker(re.App); b != nil {
			total, wildcard, topics = b.snapshot()
		}
		return re.JSON(http.StatusOK, map[string]any{
			"mode":                 mode,
			"configured":           wakeKeyConfigured(re.App),
			"subscribers_total":    total,
			"wildcard_subscribers": wildcard,
			"connected_topics":     topics,
		})
	}).Bind(apis.RequireAuth("users"))

	// Owner-only token mint/rotate endpoint (excluded from MCP proxy allowlist).
	e.Router.POST("/api/crew/wake-token", func(re *core.RequestEvent) error {
		re.Response.Header().Set("Cache-Control", "no-store")
		var body struct {
			Rotate bool     `json:"rotate"`
			Topics []string `json:"topics"`
		}
		if re.Request.Body != nil {
			dec := json.NewDecoder(io.LimitReader(re.Request.Body, 4096))
			if err := dec.Decode(&body); err != nil && !errors.Is(err, io.EOF) {
				return re.JSON(http.StatusBadRequest, map[string]any{"message": "invalid JSON body"})
			}
		}
		token, err := mintWakeToken(re.App, body.Rotate, body.Topics)
		if err != nil {
			return re.JSON(http.StatusBadRequest, map[string]any{"message": err.Error()})
		}
		cleanTopics, _ := sanitizeWakeTopics(body.Topics)
		mode := "direct"
		if wakeSecretIsExternal() || detectDropWakeEndpoint() != "" {
			mode = "drop"
		}
		qid, seq, subs := "", uint64(0), 0
		if b := wakeBroker(re.App); b != nil {
			topicForStats := ""
			if len(cleanTopics) == 1 {
				topicForStats = cleanTopics[0]
			}
			qid, seq, subs = b.stats(topicForStats)
		}
		return re.JSON(http.StatusOK, map[string]any{
			"token":       token,
			"wake_path":   WakeStreamPath,
			"mode":        mode,
			"rotatable":   !wakeSecretIsExternal(),
			"topics":      cleanTopics,
			"queue_id":    qid,
			"seq":         seq,
			"subscribers": subs,
		})
	}).Bind(apis.RequireAuth("users"))

	// Owner-only diagnostic doorbell ring (optionally scoped to one topic/agent).
	e.Router.POST("/api/crew/wake-test", func(re *core.RequestEvent) error {
		re.Response.Header().Set("Cache-Control", "no-store")
		var body struct {
			Topic string `json:"topic"`
		}
		if re.Request.Body != nil {
			dec := json.NewDecoder(io.LimitReader(re.Request.Body, 4096))
			if err := dec.Decode(&body); err != nil && !errors.Is(err, io.EOF) {
				return re.JSON(http.StatusBadRequest, map[string]any{"message": "invalid JSON body"})
			}
		}
		topic := strings.TrimSpace(body.Topic)
		if topic != "" && !wakeTopicPattern.MatchString(topic) {
			return re.JSON(http.StatusBadRequest, map[string]any{"message": "invalid wake topic"})
		}
		seq := ringWakeStream(re.App, topic)
		qid, _, subs := "", uint64(0), 0
		if b := wakeBroker(re.App); b != nil {
			qid, _, subs = b.stats(topic)
		}
		return re.JSON(http.StatusOK, map[string]any{
			"queue_id":    qid,
			"seq":         seq,
			"topic":       topic,
			"subscribers": subs,
		})
	}).Bind(apis.RequireAuth("users"))

	// Self-authenticated SSE doorbell endpoint (HMAC wake token in X-Drop-Wake-Token).
	e.Router.GET(WakeStreamPath, func(re *core.RequestEvent) error {
		token := extractWakeBearer(re.Request)
		payload, ok := verifyWakeToken(re.App, token)
		if token == "" || !ok {
			re.Response.Header().Set("Cache-Control", "no-store")
			return re.JSON(http.StatusUnauthorized, map[string]any{"message": "invalid wake token"})
		}
		topics, err := resolveSubscribedTopics(payload.Topics, re.Request.URL.Query()["topics"])
		if err != nil {
			re.Response.Header().Set("Cache-Control", "no-store")
			return re.JSON(http.StatusForbidden, map[string]any{"message": err.Error()})
		}
		b := wakeBroker(re.App)
		if b == nil {
			return re.JSON(http.StatusServiceUnavailable, map[string]any{"message": "wake stream unavailable"})
		}
		return b.serveSSE(re.Response, re.Request, topics)
	})
	return nil
}

func (b *wakeStreamBroker) serveSSE(w http.ResponseWriter, r *http.Request, topics map[string]bool) error {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return nil
	}

	lastID := r.Header.Get("Last-Event-ID")
	if lastID == "" {
		lastID = r.URL.Query().Get("last_event_id")
	}

	b.mu.Lock()
	if len(b.subs) >= wakeStreamMaxSubs {
		b.mu.Unlock()
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "too many wake subscribers", http.StatusTooManyRequests)
		return nil
	}
	b.nextSub++
	subID := b.nextSub
	sub := &wakeSubscriber{
		ch:     make(chan wakeDoorbellEvent, 16),
		topics: topics,
	}
	b.subs[subID] = sub

	qid := b.queueID
	curSeq := b.seq
	var replay []wakeDoorbellEvent
	needResync := false
	if lastID != "" {
		prevQID, prevSeq, valid := parseLastEventID(lastID)
		if !valid || prevQID != qid || prevSeq > curSeq {
			needResync = true
		} else if prevSeq < curSeq {
			if len(b.ring) == 0 || prevSeq+1 < b.ring[0].Seq {
				needResync = true
			} else {
				for _, ev := range b.ring {
					if ev.Seq > prevSeq && sub.matches(ev.Topic) {
						replay = append(replay, ev)
					}
				}
			}
		}
	}
	b.mu.Unlock()

	defer func() {
		b.mu.Lock()
		delete(b.subs, subID)
		b.mu.Unlock()
	}()

	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-store")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	writeEvent := func(name string, seq uint64, topic string) error {
		body := map[string]any{"queue_id": qid, "seq": seq}
		if topic != "" {
			body["topic"] = topic
		}
		payload, _ := json.Marshal(body)
		if _, err := fmt.Fprintf(w, "id: %s:%d\nevent: %s\ndata: %s\n\n", qid, seq, name, payload); err != nil {
			return err
		}
		flusher.Flush()
		return nil
	}

	if needResync {
		if err := writeEvent("resync", curSeq, ""); err != nil {
			return nil
		}
	} else if len(replay) > 0 {
		for _, ev := range replay {
			if err := writeEvent("wake", ev.Seq, ev.Topic); err != nil {
				return nil
			}
		}
	} else {
		if _, err := fmt.Fprintf(w, ": connected %s:%d\n\n", qid, curSeq); err != nil {
			return nil
		}
		flusher.Flush()
	}

	interval := b.keepalive
	if interval <= 0 {
		interval = wakeKeepaliveEvery
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return nil
		case ev := <-sub.ch:
			if err := writeEvent("wake", ev.Seq, ev.Topic); err != nil {
				return nil
			}
		case <-ticker.C:
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return nil
			}
			flusher.Flush()
		}
	}
}
