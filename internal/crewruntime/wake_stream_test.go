package crewruntime

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func TestWakeTokenMintVerifyRotateAndTopicScope(t *testing.T) {
	app := core.NewBaseApp(core.BaseAppConfig{DataDir: t.TempDir()})
	app.Store().Set(wakeStreamKeyStore, filepath.Join(t.TempDir(), "crew-wake.key"))

	tok1, err := mintWakeToken(app, false, []string{"agentA123456789"})
	if err != nil {
		t.Fatalf("mintWakeToken: %v", err)
	}
	if !strings.HasPrefix(tok1, wakeTokenPrefix) {
		t.Fatalf("unexpected token prefix: %q", tok1)
	}
	payload, ok := verifyWakeToken(app, tok1)
	if !ok || len(payload.Topics) != 1 || payload.Topics[0] != "agentA123456789" {
		t.Fatalf("scoped token verification failed: ok=%v payload=%+v", ok, payload)
	}
	if _, ok := verifyWakeToken(app, tok1+"tamper"); ok {
		t.Fatal("tampered token unexpectedly verified")
	}

	// Token scoped to agentA rejects subscribing to agentB.
	if _, err := resolveSubscribedTopics(payload.Topics, []string{"agentB987654321"}); err == nil {
		t.Fatal("expected out-of-scope topic subscription to fail")
	}
	allowed, err := resolveSubscribedTopics(payload.Topics, nil)
	if err != nil || !allowed["agentA123456789"] || len(allowed) != 1 {
		t.Fatalf("expected default scoped topics, got %v err=%v", allowed, err)
	}

	tok2, err := mintWakeToken(app, true, nil)
	if err != nil {
		t.Fatalf("rotate mintWakeToken: %v", err)
	}
	if _, ok := verifyWakeToken(app, tok1); ok {
		t.Fatal("old token still verified after rotation")
	}
	if _, ok := verifyWakeToken(app, tok2); !ok {
		t.Fatal("rotated token failed verification")
	}
}

func TestWakeStreamBrokerTopicIsolationReplayAndResync(t *testing.T) {
	var mu sync.Mutex
	var forwardedTopics []string
	dropHost := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/_drop/wake" {
			var body struct {
				Topic string `json:"topic"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			mu.Lock()
			forwardedTopics = append(forwardedTopics, body.Topic)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer dropHost.Close()

	broker := newWakeStreamBroker(dropHost.URL)
	broker.keepalive = time.Hour

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		topics, err := resolveSubscribedTopics(nil, r.URL.Query()["topics"])
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		_ = broker.serveSSE(w, r, topics)
	}))
	defer srv.Close()

	// Subscriber A listens ONLY to topicA; Subscriber B listens ONLY to topicB.
	ctxA, cancelA := context.WithCancel(context.Background())
	defer cancelA()
	reqA, _ := http.NewRequestWithContext(ctxA, http.MethodGet, srv.URL+"?topics=topicA", nil)
	respA, err := srv.Client().Do(reqA)
	if err != nil {
		t.Fatalf("open SSE A: %v", err)
	}
	defer respA.Body.Close()
	rdA := bufio.NewReader(respA.Body)
	if line, err := rdA.ReadString('\n'); err != nil || !strings.HasPrefix(line, ": connected ") {
		t.Fatalf("expected connected A, got %q err=%v", line, err)
	}
	_, _ = rdA.ReadString('\n')

	ctxB, cancelB := context.WithCancel(context.Background())
	defer cancelB()
	reqB, _ := http.NewRequestWithContext(ctxB, http.MethodGet, srv.URL+"?topics=topicB", nil)
	respB, err := srv.Client().Do(reqB)
	if err != nil {
		t.Fatalf("open SSE B: %v", err)
	}
	defer respB.Body.Close()
	rdB := bufio.NewReader(respB.Body)
	if line, err := rdB.ReadString('\n'); err != nil || !strings.HasPrefix(line, ": connected ") {
		t.Fatalf("expected connected B, got %q err=%v", line, err)
	}
	_, _ = rdB.ReadString('\n')

	// Ring topicA -> only A receives seq=1; B must NOT receive topicA.
	if seq := broker.Ring("topicA"); seq != 1 {
		t.Fatalf("expected seq=1, got %d", seq)
	}
	evID, evName, evData := readSSEFrame(t, rdA)
	if evName != "wake" || evID != broker.queueID+":1" || !strings.Contains(evData, `"topic":"topicA"`) {
		t.Fatalf("unexpected frame A: id=%q event=%q data=%q", evID, evName, evData)
	}

	// Ring topicB -> B receives seq=2 directly (confirming seq=1 was skipped for B!).
	if seq := broker.Ring("topicB"); seq != 2 {
		t.Fatalf("expected seq=2, got %d", seq)
	}
	evID, evName, evData = readSSEFrame(t, rdB)
	if evName != "wake" || evID != broker.queueID+":2" || !strings.Contains(evData, `"topic":"topicB"`) {
		t.Fatalf("unexpected frame B: id=%q event=%q data=%q", evID, evName, evData)
	}

	// Verify Drop hostservices forward received both topics.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(forwardedTopics)
		mu.Unlock()
		if n >= 2 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	mu.Lock()
	gotForward := strings.Join(forwardedTopics, ",")
	mu.Unlock()
	if gotForward != "topicA,topicB" {
		t.Fatalf("expected Drop forward topics topicA,topicB, got %q", gotForward)
	}

	// Reconnect A with Last-Event-ID=queue:0 -> replays ONLY topicA (seq=1), skipping topicB (seq=2).
	ctxR, cancelR := context.WithCancel(context.Background())
	defer cancelR()
	reqR, _ := http.NewRequestWithContext(ctxR, http.MethodGet, srv.URL+"?topics=topicA", nil)
	reqR.Header.Set("Last-Event-ID", broker.queueID+":0")
	respR, err := srv.Client().Do(reqR)
	if err != nil {
		t.Fatalf("reconnect A: %v", err)
	}
	defer respR.Body.Close()
	evID, evName, evData = readSSEFrame(t, bufio.NewReader(respR.Body))
	if evName != "wake" || evID != broker.queueID+":1" || !strings.Contains(evData, `"topic":"topicA"`) {
		t.Fatalf("expected replay of topicA seq=1 only, got id=%q event=%q data=%q", evID, evName, evData)
	}

	// Reconnect with stale queue_id -> emits resync.
	ctxS, cancelS := context.WithCancel(context.Background())
	defer cancelS()
	reqS, _ := http.NewRequestWithContext(ctxS, http.MethodGet, srv.URL+"?topics=topicA", nil)
	reqS.Header.Set("Last-Event-ID", "oldqueue:1")
	respS, err := srv.Client().Do(reqS)
	if err != nil {
		t.Fatalf("resync: %v", err)
	}
	defer respS.Body.Close()
	evID, evName, _ = readSSEFrame(t, bufio.NewReader(respS.Body))
	if evName != "resync" || evID != broker.queueID+":2" {
		t.Fatalf("expected resync, got id=%q event=%q", evID, evName)
	}

	// Snapshot reports both active topic subscribers while streams are open.
	total, wildcard, topics := broker.snapshot()
	if total < 2 || wildcard != 0 {
		t.Fatalf("snapshot = (total=%d, wildcard=%d, topics=%v)", total, wildcard, topics)
	}
	if !strings.Contains(strings.Join(topics, ","), "topicA") || !strings.Contains(strings.Join(topics, ","), "topicB") {
		t.Fatalf("expected topicA and topicB in snapshot, got %v", topics)
	}
}

func readSSEFrame(t *testing.T, r *bufio.Reader) (id, event, data string) {
	t.Helper()
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Fatalf("readSSEFrame: %v", err)
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			if id != "" || event != "" || data != "" {
				return id, event, data
			}
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if v, ok := strings.CutPrefix(line, "id:"); ok {
			id = strings.TrimSpace(v)
		} else if v, ok := strings.CutPrefix(line, "event:"); ok {
			event = strings.TrimSpace(v)
		} else if v, ok := strings.CutPrefix(line, "data:"); ok {
			data = strings.TrimSpace(v)
		}
	}
}
