package crewruntime

import (
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const whDefaultMaxBotHandoffs = 4

var (
	whReasons = []string{
		"reassigned",
		"assigned",
		"unassigned",
		"review_outcome",
		"reopened",
		"ready",
		"created",
		"catch_up",
		"comment",
	}
	whCollections = []string{
		"webhook_configs",
		"webhook_mappings",
		"webhook_deliveries",
		"webhook_attempts",
		"webhook_routing",
		"webhook_bridges",
	}
	whTerminalStatuses = []string{"done", "wont_do"}

	reHTTPSHost = regexp.MustCompile(`^https://([^/:?#]+)`)
)

func whConflict(msg string, code ...string) error {
	c := "revision_conflict"
	if len(code) > 0 && code[0] != "" {
		c = code[0]
	}
	return apiReasonErr(http.StatusConflict, c, msg)
}

func whOnlyKeys(value any, fields []string) (map[string]any, error) {
	m, ok := asMap(value)
	if !ok {
		return nil, badRequestErr("Expected an object")
	}
	for k := range m {
		if !slices.Contains(fields, k) {
			return nil, badRequestErr("Unsupported field: " + k)
		}
	}
	return m, nil
}

func whGet(app core.App, collection string, id any) (*core.Record, error) {
	s, ok := asString(id)
	if !ok || !reCrewRecordID.MatchString(s) {
		return nil, notFoundErr("Record not found")
	}
	r, err := app.FindRecordById("crew_"+collection, s)
	if err != nil {
		return nil, notFoundErr("Record not found")
	}
	return r, nil
}

func whRows(app core.App, collection, filter string, params dbx.Params) []*core.Record {
	var rows []*core.Record
	var err error
	if params != nil {
		rows, err = app.FindRecordsByFilter("crew_"+collection, filter, "", 0, 0, params)
	} else {
		rows, err = app.FindRecordsByFilter("crew_"+collection, filter, "", 0, 0)
	}
	if err != nil {
		return nil
	}
	return rows
}

func whCheckRevision(record *core.Record, rev any) error {
	n, ok := asInt(rev)
	if !ok || record.GetInt("revision") != n {
		return whConflict("Revision conflict; reread and reassess")
	}
	return nil
}

func whJSONMap(r *core.Record, key string) map[string]any {
	return recordJSONMap(r, key)
}

func whJSONStrings(r *core.Record, key string) []string {
	return recordJSONStringSlice(r, key)
}

func whRouting(app core.App) (*core.Record, error) {
	rows := whRows(app, "webhook_routing", "singleton='routing'", nil)
	if len(rows) == 0 {
		return nil, notFoundErr("Webhook routing not found")
	}
	return rows[0], nil
}

func whExported(r *core.Record, app core.App) map[string]any {
	if r.Collection().Name == "crew_webhook_bridges" {
		return bridgeExported(r)
	}
	res := r.PublicExport()
	delete(res, "secret_ciphertext")
	if r.Collection().Name == "crew_webhook_configs" {
		res["secret_configured"] = r.GetString("secret_ciphertext") != ""
		res["url_configured"] = r.GetString("url") != ""
		host := ""
		if m := reHTTPSHost.FindStringSubmatch(r.GetString("url")); len(m) > 1 {
			host = m[1]
		}
		res["receiver_host"] = host
		delete(res, "url")
		if app != nil && r.GetString("scope") == "global" {
			res["setup"] = whSetupStatus(app, r)
		}
	}
	return res
}

func whWithLinks(app core.App, collection string, out map[string]any, title string) map[string]any {
	lnk := crewRecordLinkMust(app, collection, strField(out, "id"), title)
	out["path"] = lnk["path"]
	if u := lnk["url"]; u != "" {
		out["url"] = u
	}
	return out
}

func whReviewExport(app core.App, record *core.Record) map[string]any {
	out := record.PublicExport()
	decAny := recordJSONAny(record, "option_decisions")
	if arr, ok := asSlice(decAny); ok {
		hasFB := false
		for _, item := range arr {
			if m, ok := asMap(item); ok {
				if fb, ok := asSlice(m["feedback"]); ok && len(fb) > 0 {
					hasFB = true
					break
				}
			}
		}
		if hasFB {
			mapped := make([]any, 0, len(arr))
			for _, item := range arr {
				if m, ok := asMap(item); ok {
					if fb, ok := asSlice(m["feedback"]); ok && len(fb) > 0 {
						cp := make(map[string]any, len(m)+1)
						for k, v := range m {
							cp[k] = v
						}
						cp["feedback_text"] = reviewFeedbackTextFromAny(fb)
						mapped = append(mapped, cp)
						continue
					}
				}
				mapped = append(mapped, item)
			}
			out["option_decisions"] = mapped
		}
	}
	out["path"] = "#/approvals/" + record.Id
	if base := webhookInstanceURL(app); base != "" {
		out["url"] = base + "/" + strField(out, "path")
	}
	return out
}

func whLinkedExport(app core.App, collection string, record *core.Record) map[string]any {
	out := record.PublicExport()
	if collection == "tasks" {
		out["claim_state"] = whClaimState(record)
	}
	return whWithLinks(app, collection, out, record.GetString("title"))
}

func whClaimState(t *core.Record) string {
	until := t.GetString("claim_until")
	if t.GetString("claimed_by") == "" && until == "" {
		return ""
	}
	ts, ok := parseTimeISO(until)
	if ok && ts.After(time.Now().UTC()) {
		return "live"
	}
	return "expired"
}

func whRedactReplay(v any) any {
	switch x := v.(type) {
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = whRedactReplay(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			if k == "url" || k == "secret" || k == "secret_ciphertext" {
				continue
			}
			out[k] = whRedactReplay(val)
		}
		return out
	default:
		return v
	}
}

func whIdempotent(app core.App, b map[string]any, fn func() (map[string]any, error), required bool) (map[string]any, error) {
	keyVal, hasKeyVal := b["idempotency_key"]
	keyStr, keyIsStr := asString(keyVal)
	if !hasKeyVal || keyVal == nil || (keyIsStr && keyStr == "") {
		if required {
			return nil, badRequestErr("idempotency_key is required")
		}
		return fn()
	}
	if !keyIsStr || len(keyStr) > 200 {
		return nil, badRequestErr("Invalid idempotency_key")
	}
	expRev := 0
	if n, ok := asInt(b["expected_revision"]); ok {
		expRev = n
	}
	dataVal, okData := asMap(b["data"])
	if !okData {
		dataVal = map[string]any{}
	}
	fpInput := map[string]any{
		"id":                strField(b, "id"),
		"expected_revision": expRev,
		"data":              dataVal,
	}
	if execVal, ok := b["execution"]; ok && execVal != nil {
		fpInput["execution"] = execVal
	}
	fp, err := webhookFingerprint(app, canonicalJSON(fpInput))
	if err != nil {
		return nil, err
	}
	action := strField(b, "action")
	existing := whRows(app, "webhook_idempotency", "operation={:op} && key={:key}", dbx.Params{"op": action, "key": keyStr})
	if len(existing) > 0 {
		if existing[0].GetString("fingerprint") != fp {
			return nil, whConflict("Idempotency key already used for different input")
		}
		res, _ := whRedactReplay(whJSONMap(existing[0], "result")).(map[string]any)
		if res == nil {
			res = map[string]any{}
		}
		return res, nil
	}
	result, err := fn()
	if err != nil {
		return nil, err
	}
	col, err := app.FindCollectionByNameOrId("crew_webhook_idempotency")
	if err != nil {
		return nil, err
	}
	entry := core.NewRecord(col)
	entry.Set("operation", action)
	entry.Set("key", keyStr)
	entry.Set("fingerprint", fp)
	entry.Set("result", result)
	entry.Set("revision", 1)
	if err := app.Save(entry); err != nil {
		return nil, err
	}
	return result, nil
}

func whAudit(app core.App, r *core.Record, b map[string]any, actor string, changes map[string]any) error {
	col, err := app.FindCollectionByNameOrId("crew_events")
	if err != nil {
		return err
	}
	ev := core.NewRecord(col)
	ev.Set("parent", r.Id)
	ev.Set("action", strField(b, "action"))
	ev.Set("actor", actor)
	ev.Set("reported_agent", strField(b, "reported_agent"))
	ev.Set("reason", strField(b, "reason"))
	if changes == nil {
		changes = map[string]any{}
	}
	ev.Set("changes", changes)
	ev.Set("revision", 1)
	return app.Save(ev)
}

func whCancel(app core.App, filter string, params dbx.Params) {
	for _, row := range whRows(app, "webhook_deliveries", "("+filter+") && (state='pending' || state='in_flight')", params) {
		row.Set("state", "cancelled")
		row.Set("last_error", "obsolete")
		row.Set("revision", row.GetInt("revision")+1)
		_ = app.Save(row)
	}
}

type whTaskState struct {
	assigned   string
	readiness  string
	status     string
	archived   bool
	review     bool
	generation int
}

func whState(app core.App, t *core.Record) *whTaskState {
	pending := whRows(app, "reviews", "task={:task} && status='pending'", dbx.Params{"task": t.Id})
	return &whTaskState{
		assigned:   t.GetString("assigned_agent"),
		readiness:  t.GetString("readiness"),
		status:     t.GetString("status"),
		archived:   t.GetBool("archived"),
		review:     len(pending) > 0,
		generation: t.GetInt("wake_generation"),
	}
}

func whTerminal(status string) bool {
	return slices.Contains(whTerminalStatuses, status)
}

func whEligible(s *whTaskState) bool {
	return !s.archived && s.readiness == "ready" && (s.status == "todo" || s.status == "in_progress") && !s.review
}

func whActiveAgent(app core.App, id string) bool {
	if id == "" {
		return false
	}
	a, err := whGet(app, "agents", id)
	return err == nil && !a.GetBool("archived")
}

func whGlobalConfig(app core.App) *core.Record {
	rows := whRows(app, "webhook_configs", "scope='global'", nil)
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}

func whMappingFor(app core.App, agent string) *core.Record {
	rows := whRows(app, "webhook_mappings", "agent={:agent}", dbx.Params{"agent": agent})
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}

func whActiveDispatcher(app core.App) *core.Record {
	c := whGlobalConfig(app)
	if c != nil && c.GetBool("enabled") && whActiveAgent(app, c.GetString("agent")) {
		return c
	}
	return nil
}

func whAutomaticAgents(app core.App) map[string]bool {
	out := map[string]bool{}
	rt, err := whRouting(app)
	if err != nil || rt.GetBool("paused") || whActiveDispatcher(app) == nil {
		return out
	}
	for _, r := range whRows(app, "webhook_mappings", "bot_ref!='' && enabled=true", nil) {
		out[r.GetString("agent")] = true
	}
	return out
}

type whRouteTarget struct {
	config  *core.Record
	agent   string
	kind    string
	routing *core.Record
	mapping *core.Record
}

func whRoute(app core.App, t *core.Record) *whRouteTarget {
	s := whState(app, t)
	rt, err := whRouting(app)
	if err != nil || !whEligible(s) || rt.GetBool("paused") {
		return nil
	}
	id := s.assigned
	kind := "assignee"
	if id == "" {
		id = rt.GetString("triage_agent")
		kind = "triage"
	}
	if !whActiveAgent(app, id) {
		return nil
	}
	config := whActiveDispatcher(app)
	mapping := whMappingFor(app, id)
	if config == nil || mapping == nil || !mapping.GetBool("enabled") || mapping.GetString("bot_ref") == "" {
		return nil
	}
	return &whRouteTarget{config: config, agent: id, kind: kind, routing: rt, mapping: mapping}
}

func whEnqueue(app core.App, config *core.Record, payload map[string]any, t *core.Record, target string) (map[string]any, error) {
	col, err := app.FindCollectionByNameOrId("crew_webhook_deliveries")
	if err != nil {
		return nil, err
	}
	row := core.NewRecord(col)
	now := time.Now().UTC()
	if t != nil {
		t.Set("execution_required_generation", t.GetInt("wake_generation"))
		t.Set("comment_wake_generation", 0)
		t.Set("comment_wake_event", "")
		if err := app.Save(t); err != nil {
			return nil, err
		}
	}
	row.Set("config", config.Id)
	if t != nil {
		row.Set("task", t.Id)
		row.Set("generation", t.GetInt("wake_generation"))
	} else {
		row.Set("task", "")
		row.Set("generation", 0)
	}
	ag := strField(payload, "recipient_agent_id")
	if ag == "" {
		ag = config.GetString("agent")
	}
	row.Set("agent", ag)
	if target == "" {
		target = "test"
	}
	row.Set("target_kind", target)
	row.Set("epoch", strField(payload, "epoch"))
	row.Set("event_id", strField(payload, "event_id"))
	row.Set("payload", payload)
	row.Set("destination_version", config.GetInt("destination_version"))
	row.Set("state", "pending")
	row.Set("retry_cycle", 1)
	row.Set("next_attempt_at", formatTimeISO(now))
	row.Set("deadline_at", formatTimeISO(now.Add(24*time.Hour)))
	row.Set("revision", 1)
	if err := app.Save(row); err != nil {
		return nil, err
	}
	return whExported(row, app), nil
}

func whWake(app core.App, t *core.Record, causes []string, outcome string, extra map[string]any) (map[string]any, error) {
	target := whRoute(app, t)
	if target == nil {
		return nil, nil
	}
	subs := whJSONStrings(target.config, "subscriptions")
	matched := false
	for _, c := range causes {
		if slices.Contains(subs, c) {
			matched = true
			break
		}
	}
	if !matched {
		return nil, nil
	}
	reason := ""
	for _, r := range whReasons {
		if slices.Contains(causes, r) {
			reason = r
			break
		}
	}
	evID, err := webhookUUID()
	if err != nil {
		return nil, err
	}
	dm := target.config.GetString("dispatch_mode")
	if dm == "" {
		dm = "native"
	}
	payload := map[string]any{
		"schema_version":       1,
		"protocol_version":     crewProtocolVersion,
		"capabilities_digest":  capabilitiesDigest(),
		"event_id":             evID,
		"event_type":           "task.wake",
		"instance_id":          target.routing.GetString("instance_id"),
		"epoch":                target.routing.GetString("epoch"),
		"config_id":            target.config.Id,
		"destination_version":  target.config.GetInt("destination_version"),
		"instruction_revision": target.config.GetInt("instruction_revision"),
		"dispatch_mode":        dm,
		"target_agent_id":      target.agent,
		"recipient_agent_id":   target.agent,
		"dispatcher_agent_id":  target.config.GetString("agent"),
		"recipient_bot_ref":    target.mapping.GetString("bot_ref"),
		"mapping_revision":     target.mapping.GetInt("revision"),
		"target_kind":          target.kind,
		"task_id":              t.Id,
		"task_revision":        t.GetInt("revision"),
		"wake_generation":      t.GetInt("wake_generation"),
		"occurred_at":          nowISO(),
		"reason":               reason,
		"causes":               causes,
		"task_url":             webhookInstanceURL(app) + "/#/tasks/" + t.Id,
	}
	if outcome != "" {
		payload["review_outcome"] = outcome
	}
	for k, v := range extra {
		payload[k] = v
	}
	return whEnqueue(app, target.config, payload, t, target.kind)
}

func whSelfStarted(app core.App, current *whTaskState, name string) bool {
	if name == "" || current.assigned == "" || !whEligible(current) || current.status != "in_progress" {
		return false
	}
	a, err := whGet(app, "agents", current.assigned)
	return err == nil && a.GetString("name") == name
}

type whTransitionOpts struct {
	outcome        string
	review         string
	autoWithdraw   bool
	selfStartAgent string
}

func whTransition(app core.App, t *core.Record, old *whTaskState, opts whTransitionOpts) error {
	_, err := whTransitionResult(app, t, old, opts)
	return err
}

// wakeStreamAllowsCauses applies the workspace's shared Wake Rules
// (webhook_configs.subscriptions) to local SSE watchers as well as Grok Bots,
// falling back to Crew's default wake causes if no global config exists yet.
func wakeStreamAllowsCauses(app core.App, causes []string) bool {
	if len(causes) == 0 {
		return false
	}
	var subs []string
	if cfg := whGlobalConfig(app); cfg != nil {
		subs = whJSONStrings(cfg, "subscriptions")
	}
	if len(subs) == 0 {
		subs = []string{"created", "assigned", "reassigned", "ready", "reopened", "review_outcome"}
	}
	for _, c := range causes {
		if slices.Contains(subs, c) {
			return true
		}
	}
	return false
}

// wakeStreamTargetAgent resolves the opaque agent ID that should receive a
// local SSE wake for task t, or "" if no active agent should wake locally
// (including when an active Grok Bot mapping owns this agent, preventing
// double-wakes across Grok and local watchers).
func wakeStreamTargetAgent(app core.App, t *core.Record) string {
	s := whState(app, t)
	if !whEligible(s) {
		return ""
	}
	if whRoute(app, t) != nil {
		return ""
	}
	id := s.assigned
	if id == "" {
		if rt, err := whRouting(app); err == nil && !rt.GetBool("paused") {
			id = rt.GetString("triage_agent")
		}
	}
	if !whActiveAgent(app, id) {
		return ""
	}
	return id
}

func whTransitionResult(app core.App, t *core.Record, old *whTaskState, opts whTransitionOpts) (bool, error) {
	held := t.GetString("readiness") == "waiting" && !whTerminal(t.GetString("status"))
	since := ""
	if held {
		if old == nil || old.readiness != "waiting" || whTerminal(old.status) {
			since = nowISO()
		} else {
			since = t.GetString("held_since")
			if since == "" {
				since = t.GetString("updated")
			}
		}
	}
	if since != t.GetString("held_since") {
		t.Set("held_since", since)
		if err := app.Save(t); err != nil {
			return false, err
		}
	}
	current := whState(app, t)
	if old == nil && whSelfStarted(app, current, opts.selfStartAgent) {
		return true, nil
	}
	var causes []string
	if old == nil {
		if whEligible(current) {
			causes = append(causes, "created")
		}
	} else {
		if old.assigned != current.assigned {
			if current.assigned != "" {
				if old.assigned != "" {
					causes = append(causes, "reassigned")
				} else {
					causes = append(causes, "assigned")
				}
			} else {
				causes = append(causes, "unassigned")
			}
		}
		if old.readiness != "ready" && current.readiness == "ready" {
			causes = append(causes, "ready")
		}
		if (old.archived && !current.archived) || (whTerminal(old.status) && !whTerminal(current.status)) {
			causes = append(causes, "reopened")
		}
	}
	if opts.outcome != "" {
		causes = append(causes, "review_outcome")
	}
	invalidate := old != nil && (old.assigned != current.assigned ||
		(whEligible(old) && !whEligible(current)) ||
		(!old.review && current.review) ||
		opts.autoWithdraw)
	notify := whEligible(current) && len(causes) > 0 && !opts.autoWithdraw
	if invalidate || notify {
		t.Set("wake_generation", t.GetInt("wake_generation")+1)
		t.Set("comment_wake_generation", 0)
		t.Set("comment_wake_event", "")
		if err := app.Save(t); err != nil {
			return false, err
		}
		whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
	}
	if notify {
		// Ring the local wake-stream doorbell for actionable work wakes and
		// review decisions (approved / changes_requested / rejected) scoped to
		// the target agent's opaque ID (skipped when Grok Bot owns the agent),
		// respecting the workspace's shared Wake Rules.
		if (opts.outcome == "" || opts.outcome == "changes_requested" || opts.outcome == "approved" || opts.outcome == "rejected") && wakeStreamAllowsCauses(app, causes) {
			if targetID := wakeStreamTargetAgent(app, t); targetID != "" {
				ringWakeStream(app, targetID)
			}
		}
		var extra map[string]any
		if opts.outcome != "" && opts.review != "" {
			extra = map[string]any{"review_id": opts.review}
		}
		if _, err := whWake(app, t, causes, opts.outcome, extra); err != nil {
			return false, err
		}
	}
	return false, nil
}

func whAdvanceGeneration(app core.App, t *core.Record) error {
	t.Set("wake_generation", t.GetInt("wake_generation")+1)
	t.Set("comment_wake_generation", 0)
	t.Set("comment_wake_event", "")
	if err := app.Save(t); err != nil {
		return err
	}
	whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
	return nil
}

func whLiveExecution(app core.App, t *core.Record) bool {
	now := time.Now().UTC()
	future := func(val string) bool {
		ts, ok := parseTimeISO(val)
		return ok && ts.After(now)
	}
	rows := whRows(app, "webhook_executions",
		"task={:task} && generation={:generation} && (state='dispatching' || state='handed_off' || state='running')",
		dbx.Params{"task": t.Id, "generation": t.GetInt("wake_generation")})
	for _, r := range rows {
		if r.GetString("state") == "handed_off" {
			if future(r.GetString("handoff_deadline_at")) {
				return true
			}
		} else {
			if future(r.GetString("lease_until")) {
				return true
			}
		}
	}
	return false
}

func whCommentRoutable(app core.App, t *core.Record) bool {
	target := whRoute(app, t)
	return target != nil && slices.Contains(whJSONStrings(target.config, "subscriptions"), "comment")
}

func whCommentWakeNow(app core.App, t *core.Record, eventID string) (map[string]any, error) {
	t.Set("wake_generation", t.GetInt("wake_generation")+1)
	if err := app.Save(t); err != nil {
		return nil, err
	}
	whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
	return whWake(app, t, []string{"comment"}, "", map[string]any{"comment_event_id": eventID})
}

func whOwnerComment(app core.App, t *core.Record, eventID string) (string, error) {
	if wakeStreamAllowsCauses(app, []string{"comment"}) {
		if targetID := wakeStreamTargetAgent(app, t); targetID != "" {
			ringWakeStream(app, targetID)
		}
	}
	if !whCommentRoutable(app, t) {
		return "", nil
	}
	if whLiveExecution(app, t) {
		t.Set("comment_wake_generation", t.GetInt("wake_generation"))
		t.Set("comment_wake_event", eventID)
		if err := app.Save(t); err != nil {
			return "", err
		}
		return "deferred", nil
	}
	res, err := whCommentWakeNow(app, t, eventID)
	if err != nil {
		return "", err
	}
	if res != nil {
		return "woken", nil
	}
	return "", nil
}

func whCommentWakePending(t *core.Record) bool {
	return t.GetInt("comment_wake_generation") > 0 && t.GetInt("comment_wake_generation") == t.GetInt("wake_generation")
}

func whDeferredCommentWake(app core.App, t *core.Record) error {
	if !whCommentWakePending(t) {
		return nil
	}
	eventID := t.GetString("comment_wake_event")
	t.Set("comment_wake_generation", 0)
	t.Set("comment_wake_event", "")
	if err := app.Save(t); err != nil {
		return err
	}
	if !whCommentRoutable(app, t) {
		return nil
	}
	_, err := whCommentWakeNow(app, t, eventID)
	return err
}

func whClearCommentWake(app core.App, t *core.Record) error {
	if t.GetInt("comment_wake_generation") == 0 && t.GetString("comment_wake_event") == "" {
		return nil
	}
	t.Set("comment_wake_generation", 0)
	t.Set("comment_wake_event", "")
	return app.Save(t)
}

func whMaxBotHandoffs(app core.App) int {
	rt, err := whRouting(app)
	if err != nil {
		return whDefaultMaxBotHandoffs
	}
	if n := rt.GetInt("max_bot_handoffs"); n > 0 {
		return n
	}
	return whDefaultMaxBotHandoffs
}

func whValidateEndpoint(app core.App, rawURL string) error {
	if err := webhookValidateEndpoint(app, rawURL); err != nil {
		return badRequestErr("Receiver must be a reachable public HTTPS URL without credentials or fragments")
	}
	return nil
}

func whCredentialReady(app core.App, cipher string) error {
	if err := webhookCredentialReady(app, cipher); err != nil {
		return badRequestErr("Receiver credential unavailable")
	}
	return nil
}

func whValidateConfig(app core.App, d map[string]any) error {
	if hasKey(d, "url") {
		u, ok := asString(d["url"])
		if !ok || len(u) > 4096 {
			return badRequestErr("Invalid receiver URL")
		}
		if err := whValidateEndpoint(app, u); err != nil {
			return err
		}
	}
	if hasKey(d, "adapter") && strField(d, "adapter") != "crew-v1" {
		return badRequestErr("Unsupported adapter; only crew-v1 conforming receivers are supported")
	}
	if hasKey(d, "subscriptions") {
		arr, ok := asSlice(d["subscriptions"])
		if !ok || len(arr) == 0 {
			return badRequestErr("Invalid subscriptions")
		}
		for _, item := range arr {
			s, ok := asString(item)
			if !ok || !slices.Contains(whReasons, s) {
				return badRequestErr("Invalid subscriptions")
			}
		}
	}
	if hasKey(d, "secret") {
		sec, ok := asString(d["secret"])
		if !ok || len(sec) == 0 || len(sec) > 8192 || reNewline.MatchString(sec) {
			return badRequestErr("Invalid write-only secret")
		}
	}
	if hasKey(d, "clear_secret") {
		cs, ok := asBool(d["clear_secret"])
		if !ok || !cs {
			return badRequestErr("clear_secret must be true")
		}
	}
	if hasKey(d, "secret") && boolField(d, "clear_secret") {
		return badRequestErr("Cannot replace and clear credential together")
	}
	return nil
}

func whInstructionsReady(c *core.Record) bool {
	st := c.GetString("sync_status")
	return c.GetInt("applied_revision") == c.GetInt("instruction_revision") && (st == "reported" || st == "verified")
}

func whSetupStatus(app core.App, c *core.Record) map[string]any {
	test := []map[string]any{}
	add := func(code, message string) {
		test = append(test, map[string]any{"code": code, "message": message})
	}
	if !whActiveAgent(app, c.GetString("agent")) {
		add("dispatcher_missing", "Choose an active dispatcher agent.")
	}
	mapping := whMappingFor(app, c.GetString("agent"))
	if mapping == nil || mapping.GetString("bot_ref") == "" {
		add("dispatcher_mapping_missing", "Connect the selected dispatcher to its Grok Bot.")
	}
	if c.GetString("url") == "" || c.GetString("secret_ciphertext") == "" {
		add("credentials_missing", "Paste the webhook URL and key directly into Crew.")
	}
	if !whInstructionsReady(c) {
		add("instructions_not_applied", fmt.Sprintf("Apply instruction revision %d in Grok before testing.", c.GetInt("instruction_revision")))
	}
	rt, _ := whRouting(app)
	rtEpoch := ""
	if rt != nil {
		rtEpoch = rt.GetString("epoch")
	}
	runtimeOK := c.GetString("runtime_event_id") == c.GetString("test_event_id") &&
		c.GetString("runtime_context") == "webhook" &&
		c.GetString("runtime_epoch") == rtEpoch &&
		c.GetInt("runtime_destination_version") == c.GetInt("destination_version") &&
		c.GetInt("runtime_instruction_revision") == c.GetInt("instruction_revision")
	ack := runtimeOK && len(whRows(app, "webhook_executions", "event_id={:event} && state='test_acknowledged'", dbx.Params{"event": c.GetString("runtime_event_id")})) > 0
	mode := c.GetString("dispatch_mode")
	if mode == "" {
		mode = "native"
	}
	var bridge *core.Record
	if te := c.GetString("test_event_id"); te != "" {
		bridge = bridgeForEvent(app, te)
	}
	if bridge != nil {
		del, err := whGet(app, "webhook_deliveries", bridge.GetString("delivery"))
		if err != nil {
			bridge = nil
		} else if _, _, err := bridgeCurrent(app, del); err != nil {
			bridge = nil
		}
	}
	parent := bridge != nil && bridge.GetString("parent_received_at") != ""
	crossRequired := false
	for _, m := range whRows(app, "webhook_mappings", "agent!={:agent}", dbx.Params{"agent": c.GetString("agent")}) {
		if m.GetString("bot_ref") != "" && m.GetBool("enabled") && whActiveAgent(app, m.GetString("agent")) {
			crossRequired = true
			break
		}
	}
	recipientAck := bridge != nil && bridge.GetString("recipient_received_at") != "" && bridge.GetBool("recipient_automatic")
	blockers := append([]map[string]any{}, test...)
	if !runtimeOK {
		blockers = append(blockers, map[string]any{
			"code":    "runtime_unverified",
			"message": "Run the connection test so the webhook routine can report its available tools.",
		})
	} else {
		if !c.GetBool("runtime_execution_protocol") {
			blockers = append(blockers, map[string]any{
				"code":    "execution_protocol_missing",
				"message": "The webhook routine cannot use the required Crew execution protocol. Refresh its tools and test again.",
			})
		}
		if mode == "native" && !c.GetBool("runtime_native_handoff") {
			blockers = append(blockers, map[string]any{
				"code":    "native_handoff_missing",
				"message": "Native bot messaging is unavailable in the webhook routine. Select and test the parent bridge if supported.",
			})
		}
	}
	bridgeOverdue := false
	if bridge != nil {
		bridgeOverdue = boolField(bridgeExported(bridge), "overdue")
	}
	if mode == "parent_bridge" {
		block := func(code, message string) {
			blockers = append(blockers, map[string]any{"code": code, "message": message})
		}
		if !runtimeOK || !c.GetBool("runtime_parent_wake") {
			block("parent_wake_missing", "The routine must report an available parent-wake tool.")
		}
		if !parent {
			block("parent_receipt_missing", "Wait for the automatically activated parent to acknowledge the test.")
		}
		if parent && !bridge.GetBool("parent_native_handoff") {
			block("parent_native_handoff_missing", "Native bot messaging is unavailable in the parent turn.")
		}
		if parent && !bridge.GetBool("parent_execution_protocol") {
			block("parent_execution_protocol_missing", "The parent cannot use Crew's execution protocol.")
		}
		if crossRequired && (bridge == nil || bridge.GetString("recipient_agent") == c.GetString("agent")) {
			block("recipient_test_required", "Select another mapped bot and run an end-to-end test.")
		} else if crossRequired && !recipientAck {
			block("recipient_ack_missing", "Wait for the recipient's automatic acknowledgment; authorize development access in its chat if needed.")
		}
		if bridgeOverdue {
			block("bridge_overdue", "The bridge acknowledgment deadline expired. Inspect the conversations before starting a new test.")
		}
	}
	if !ack {
		blockers = append(blockers, map[string]any{
			"code":    "test_ack_missing",
			"message": "Wait for the harmless connection test acknowledgment before enabling.",
		})
	}
	bridgeRecipient := ""
	bridgeState := ""
	if bridge != nil {
		bridgeRecipient = bridge.GetString("recipient_agent")
		bridgeState = bridge.GetString("state")
	}
	return map[string]any{
		"dispatch_mode":                  mode,
		"test_event_id":                  c.GetString("test_event_id"),
		"parent_wake_reported":           runtimeOK && c.GetBool("runtime_parent_wake"),
		"parent_received":                parent,
		"bridge_send_reported":           bridge != nil && bridge.GetString("send_reported_at") != "",
		"recipient_acknowledged":         recipientAck,
		"bridge_test_recipient_agent_id": bridgeRecipient,
		"bridge_test_state":              bridgeState,
		"bridge_test_overdue":            bridgeOverdue,
		"can_test":                       len(test) == 0,
		"can_enable":                     len(blockers) == 0,
		"test_blockers":                  test,
		"blockers":                       blockers,
		"test_acknowledged":              ack,
		"runtime_reported":               runtimeOK,
		"native_handoff_reported":        runtimeOK && c.GetBool("runtime_native_handoff"),
	}
}

func whRequireReady(app core.App, c *core.Record) error {
	if !whActiveAgent(app, c.GetString("agent")) {
		return badRequestErr("Active dispatcher agent required")
	}
	mapping := whMappingFor(app, c.GetString("agent"))
	if mapping == nil || mapping.GetString("bot_ref") == "" {
		return badRequestErr("Dispatcher bot mapping required")
	}
	if !whInstructionsReady(c) {
		return badRequestErr("Apply the current dispatcher instructions first")
	}
	if c.GetString("url") == "" || c.GetString("secret_ciphertext") == "" {
		return badRequestErr("Enter receiver URL and credential in the owner UI")
	}
	if err := whCredentialReady(app, c.GetString("secret_ciphertext")); err != nil {
		return err
	}
	return whValidateEndpoint(app, c.GetString("url"))
}

func whInvalidateAgent(app core.App, agent string, b map[string]any, actor string) {
	for _, t := range whRows(app, "tasks", "assigned_agent={:agent} && readiness='ready'", dbx.Params{"agent": agent}) {
		t.Set("wake_generation", t.GetInt("wake_generation")+1)
		t.Set("revision", t.GetInt("revision")+1)
		_ = app.Save(t)
		whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
		_ = whAudit(app, t, b, actor, map[string]any{"mapping_invalidated": agent})
	}
	if rt, err := whRouting(app); err == nil && rt.GetString("triage_agent") == agent {
		whInvalidateTriage(app, b, actor)
	}
}

func whUpdateStartup(app core.App, b map[string]any, actor string, isAgent bool) (map[string]any, error) {
	d, err := whOnlyKeys(b["data"], []string{"enabled", "mapping_revision", "config_revision", "bot_ref"})
	if err != nil {
		return nil, err
	}
	agent, err := whGet(app, "agents", b["id"])
	if err != nil {
		return nil, err
	}
	if err := whCheckRevision(agent, b["expected_revision"]); err != nil {
		return nil, err
	}
	if agent.GetBool("archived") {
		return nil, badRequestErr("Choose an active agent")
	}
	enabled, okEn := asBool(d["enabled"])
	if !okEn {
		return nil, badRequestErr("enabled must be true or false")
	}
	mapping := whMappingFor(app, agent.Id)
	mapRev := 0
	saved := ""
	if mapping != nil {
		mapRev = mapping.GetInt("revision")
		saved = mapping.GetString("bot_ref")
	}
	reqMapRev, okMR := asInt(d["mapping_revision"])
	if !okMR || reqMapRev != mapRev {
		return nil, whConflict("Recipient mapping changed; reload settings")
	}
	if enabled {
		config := whActiveDispatcher(app)
		rt, _ := whRouting(app)
		if config == nil || rt == nil || rt.GetBool("paused") {
			return nil, whConflict("Connect and enable an integration before enabling automatic startup")
		}
		if err := whCheckRevision(config, d["config_revision"]); err != nil {
			return nil, err
		}
		botRef, okBR := asString(d["bot_ref"])
		if !okBR || strings.TrimSpace(botRef) == "" || len(botRef) > 500 || reNewline.MatchString(botRef) {
			return nil, badRequestErr("A recipient reference is required")
		}
		if saved != "" && strings.TrimSpace(botRef) != saved {
			return nil, whConflict("Change the recipient in integration settings")
		}
		if mapping != nil && saved != "" && mapping.GetBool("enabled") {
			out := agent.PublicExport()
			out["webhook_active"] = true
			return out, nil
		}
		if mapping == nil {
			if _, err := whHandle(app, map[string]any{
				"action":            "webhook.mapping.update",
				"expected_revision": d["mapping_revision"],
				"reported_agent":    b["reported_agent"],
				"data":              map[string]any{"agent": agent.Id, "bot_ref": d["bot_ref"], "enabled": true},
			}, actor, isAgent); err != nil {
				return nil, err
			}
		} else {
			mapping.Set("enabled", true)
			mapping.Set("revision", mapping.GetInt("revision")+1)
			if err := app.Save(mapping); err != nil {
				return nil, err
			}
			whInvalidateAgent(app, agent.Id, b, actor)
		}
	} else {
		if mapping == nil || !mapping.GetBool("enabled") {
			out := agent.PublicExport()
			out["webhook_active"] = false
			return out, nil
		}
		mapping.Set("enabled", false)
		mapping.Set("revision", mapping.GetInt("revision")+1)
		if err := app.Save(mapping); err != nil {
			return nil, err
		}
		whInvalidateAgent(app, agent.Id, b, actor)
	}
	if err := whAudit(app, agent, b, actor, map[string]any{"webhook_enabled": enabled}); err != nil {
		return nil, err
	}
	out := agent.PublicExport()
	out["webhook_active"] = enabled && whAutomaticAgents(app)[agent.Id]
	return out, nil
}

func whHandle(app core.App, b map[string]any, actor string, isAgent bool) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if d == nil {
		d = map[string]any{}
	}
	action := strField(b, "action")
	if strings.HasPrefix(action, "webhook.bridge.") {
		return bridgeHandle(app, b, actor)
	}
	if action == "webhook.credentials.update" && isAgent {
		return nil, forbiddenErr("Enter webhook credentials in the owner UI")
	}
	if action == "webhook.create" || action == "webhook.update" {
		return nil, badRequestErr("Use the global integration; legacy per-agent configuration is retired")
	}
	idemReq := action == "agent.ensure" || action == "webhook.create" || action == "webhook.test" || action == "webhook.catch_up"
	return whIdempotent(app, b, func() (map[string]any, error) {
		switch action {
		case "webhook.startup.update":
			return whUpdateStartup(app, b, actor, isAgent)

		case "agent.ensure":
			if _, err := whOnlyKeys(d, []string{"name", "instructions", "agent"}); err != nil {
				return nil, err
			}
			var agent *core.Record
			if strField(d, "agent") != "" {
				var err error
				agent, err = whGet(app, "agents", d["agent"])
				if err != nil {
					return nil, err
				}
			} else {
				name, ok := asString(d["name"])
				if !ok || strings.TrimSpace(name) == "" || len(name) > 200 {
					return nil, badRequestErr("Agent name required")
				}
				found := whRows(app, "agents", "name={:name}", dbx.Params{"name": name})
				if len(found) > 1 {
					return nil, whConflict("Agent name is ambiguous; use agent ID")
				}
				if len(found) == 1 {
					agent = found[0]
				}
			}
			if agent != nil {
				if agent.GetBool("archived") {
					return nil, badRequestErr("Restore the agent first")
				}
				if strField(d, "name") != "" && agent.GetString("name") != strField(d, "name") {
					return nil, whConflict("Agent ID and name do not match")
				}
				return whExported(agent, app), nil
			}
			ins := strField(d, "instructions")
			if len(ins) > crewAgentMaxBody {
				return nil, badRequestErr("instructions are limited to 100000 characters")
			}
			col, err := app.FindCollectionByNameOrId("crew_agents")
			if err != nil {
				return nil, err
			}
			agent = core.NewRecord(col)
			agent.Set("name", strField(d, "name"))
			agent.Set("instructions", ins)
			agent.Set("revision", 1)
			if err := app.Save(agent); err != nil {
				return nil, err
			}
			if err := crewSnapshotAgent(app, agent, b, actor); err != nil {
				return nil, err
			}
			if err := whAudit(app, agent, b, actor, map[string]any{"name": strField(d, "name")}); err != nil {
				return nil, err
			}
			return whExported(agent, app), nil

		case "webhook.routing.update":
			if _, err := whOnlyKeys(d, []string{"triage_agent", "max_bot_handoffs"}); err != nil {
				return nil, err
			}
			rt, err := whRouting(app)
			if err != nil {
				return nil, err
			}
			if err := whCheckRevision(rt, b["expected_revision"]); err != nil {
				return nil, err
			}
			if !hasKey(d, "triage_agent") && !hasKey(d, "max_bot_handoffs") {
				return nil, badRequestErr("triage_agent is required; use null to clear")
			}
			changes := map[string]any{}
			if hasKey(d, "max_bot_handoffs") {
				mh, ok := asInt(d["max_bot_handoffs"])
				if !ok || mh < 1 || mh > 20 {
					return nil, badRequestErr("max_bot_handoffs must be an integer from 1 to 20")
				}
				rt.Set("max_bot_handoffs", mh)
				changes["max_bot_handoffs"] = mh
			}
			if hasKey(d, "triage_agent") {
				id := strField(d, "triage_agent")
				if id != "" && !whActiveAgent(app, id) {
					return nil, badRequestErr("Active triage agent required")
				}
				if rt.GetString("triage_agent") != id {
					whInvalidateTriage(app, b, actor)
					whCancel(app, "target_kind='triage'", nil)
				}
				rt.Set("triage_agent", id)
				changes["triage_agent"] = id
			}
			rt.Set("revision", rt.GetInt("revision")+1)
			if err := app.Save(rt); err != nil {
				return nil, err
			}
			if err := whAudit(app, rt, b, actor, changes); err != nil {
				return nil, err
			}
			return whExported(rt, app), nil

		case "webhook.mapping.update":
			if _, err := whOnlyKeys(d, []string{"agent", "bot_ref", "bot_name", "enabled"}); err != nil {
				return nil, err
			}
			if hasKey(d, "bot_name") {
				bn, ok := asString(d["bot_name"])
				if !ok || len(bn) > 200 {
					return nil, badRequestErr("Invalid bot display name")
				}
			}
			if hasKey(d, "enabled") {
				if _, ok := asBool(d["enabled"]); !ok {
					return nil, badRequestErr("enabled must be true or false")
				}
			}
			agID := strField(d, "agent")
			if !whActiveAgent(app, agID) {
				return nil, badRequestErr("Active agent required")
			}
			botRefRaw, okBR := asString(d["bot_ref"])
			if !okBR || len(botRefRaw) > 500 || reNewline.MatchString(botRefRaw) {
				return nil, badRequestErr("Invalid bot reference")
			}
			ref := strings.TrimSpace(botRefRaw)
			m := whMappingFor(app, agID)
			isNew := false
			if m != nil {
				if err := whCheckRevision(m, b["expected_revision"]); err != nil {
					return nil, err
				}
				if strField(b, "id") != "" && strField(b, "id") != m.Id {
					return nil, whConflict("Mapping ID does not match agent")
				}
			} else {
				expRev, ok := asInt(b["expected_revision"])
				if !ok || expRev != 0 {
					return nil, whConflict("Use revision 0 to create mapping")
				}
				col, err := app.FindCollectionByNameOrId("crew_webhook_mappings")
				if err != nil {
					return nil, err
				}
				m = core.NewRecord(col)
				m.Set("agent", agID)
				isNew = true
			}
			if ref != "" && len(whRows(app, "webhook_mappings", "bot_ref={:ref} && agent!={:agent}", dbx.Params{"ref": ref, "agent": agID})) > 0 {
				return nil, whConflict("Bot reference already maps to another agent")
			}
			nextEnabled := m.GetBool("enabled")
			if hasKey(d, "enabled") {
				nextEnabled = boolField(d, "enabled")
			} else if isNew || (m.GetString("bot_ref") == "" && ref != "") {
				nextEnabled = ref != ""
			}
			if ref == "" {
				nextEnabled = false
			}
			if !isNew && m.GetInt("revision") > 0 && m.GetString("bot_ref") == ref && m.GetBool("enabled") == nextEnabled && (!hasKey(d, "bot_name") || strField(d, "bot_name") == m.GetString("bot_name")) {
				return whExported(m, app), nil
			}
			if m.GetString("bot_ref") != ref || m.GetBool("enabled") != nextEnabled {
				whInvalidateAgent(app, agID, b, actor)
				global := whGlobalConfig(app)
				if global != nil && global.GetString("agent") == agID && m.GetString("bot_ref") != "" && m.GetString("bot_ref") != ref {
					whInvalidateConfig(app, global, b, actor)
					global.Set("url", "")
					global.Set("secret_ciphertext", "")
					global.Set("routine_ref", "")
					global.Set("sync_status", "unverified")
					global.Set("applied_revision", 0)
					global.Set("destination_version", global.GetInt("destination_version")+1)
					global.Set("enabled", false)
					global.Set("revision", global.GetInt("revision")+1)
					if err := app.Save(global); err != nil {
						return nil, err
					}
				}
			}
			if m.GetString("bot_ref") == ref && hasKey(d, "bot_name") && strField(d, "bot_name") != m.GetString("bot_name") {
				whInvalidateAgent(app, agID, b, actor)
			}
			m.Set("bot_ref", ref)
			m.Set("enabled", nextEnabled)
			if hasKey(d, "bot_name") {
				m.Set("bot_name", strField(d, "bot_name"))
			}
			m.Set("revision", m.GetInt("revision")+1)
			if err := app.Save(m); err != nil {
				return nil, err
			}
			if err := whAudit(app, m, b, actor, map[string]any{"agent": agID, "mapping_changed": true}); err != nil {
				return nil, err
			}
			return whExported(m, app), nil

		case "webhook.retry":
			if _, err := whOnlyKeys(d, []string{"config_revision"}); err != nil {
				return nil, err
			}
			delivery, err := whGet(app, "webhook_deliveries", b["id"])
			if err != nil {
				return nil, err
			}
			if err := whCheckRevision(delivery, b["expected_revision"]); err != nil {
				return nil, err
			}
			c, err := whGet(app, "webhook_configs", delivery.GetString("config"))
			if err != nil {
				return nil, err
			}
			if err := whCheckRevision(c, d["config_revision"]); err != nil {
				return nil, err
			}
			if c.GetString("scope") != "global" {
				return nil, badRequestErr("Legacy receiver is retired")
			}
			if delivery.GetString("state") != "failed" || delivery.GetInt("destination_version") != c.GetInt("destination_version") {
				return nil, whConflict("Delivery is not retryable")
			}
			rt, err := whRouting(app)
			if err != nil {
				return nil, err
			}
			if rt.GetBool("paused") || delivery.GetString("epoch") != rt.GetString("epoch") {
				return nil, whConflict("Delivery epoch is obsolete or paused")
			}
			if taskID := delivery.GetString("task"); taskID != "" {
				t, err := whGet(app, "tasks", taskID)
				if err != nil {
					return nil, err
				}
				target := whRoute(app, t)
				payload := whJSONMap(delivery, "payload")
				subs := whJSONStrings(c, "subscriptions")
				var causes []string
				if rawC, ok := asSlice(payload["causes"]); ok {
					for _, x := range rawC {
						if s, ok := asString(x); ok {
							causes = append(causes, s)
						}
					}
				} else {
					causes = []string{strField(payload, "reason")}
				}
				subMatch := false
				for _, x := range causes {
					if slices.Contains(subs, x) {
						subMatch = true
						break
					}
				}
				if target == nil || target.config.Id != c.Id || target.kind != delivery.GetString("target_kind") || t.GetInt("wake_generation") != delivery.GetInt("generation") || !subMatch {
					return nil, whConflict("Delivery is stale")
				}
			}
			now := time.Now().UTC()
			delivery.Set("state", "pending")
			delivery.Set("attempts", 0)
			delivery.Set("retry_cycle", delivery.GetInt("retry_cycle")+1)
			delivery.Set("next_attempt_at", formatTimeISO(now))
			delivery.Set("deadline_at", formatTimeISO(now.Add(24*time.Hour)))
			delivery.Set("lease_until", "")
			delivery.Set("last_error", "")
			delivery.Set("revision", delivery.GetInt("revision")+1)
			if err := app.Save(delivery); err != nil {
				return nil, err
			}
			if err := whAudit(app, delivery, b, actor, map[string]any{}); err != nil {
				return nil, err
			}
			return whExported(delivery, app), nil
		}

		c, err := whGet(app, "webhook_configs", b["id"])
		if err != nil {
			return nil, err
		}
		if err := whCheckRevision(c, b["expected_revision"]); err != nil {
			return nil, err
		}
		if c.GetString("scope") != "global" {
			return nil, badRequestErr("Legacy receiver is retired")
		}

		switch action {
		case "webhook.credentials.update":
			if _, err := whOnlyKeys(d, []string{"url", "secret", "clear_secret"}); err != nil {
				return nil, err
			}
			if err := whValidateConfig(app, d); err != nil {
				return nil, err
			}
			dest := (hasKey(d, "url") && strField(d, "url") != c.GetString("url")) || hasKey(d, "secret") || boolField(d, "clear_secret")
			if hasKey(d, "url") && strField(d, "url") != c.GetString("url") {
				c.Set("secret_ciphertext", "")
			}
			if hasKey(d, "url") {
				c.Set("url", strField(d, "url"))
			}
			if hasKey(d, "secret") {
				sealed, err := webhookSeal(app, strField(d, "secret"))
				if err != nil {
					return nil, err
				}
				c.Set("secret_ciphertext", sealed)
			}
			if boolField(d, "clear_secret") {
				c.Set("secret_ciphertext", "")
			}
			if dest {
				c.Set("destination_version", c.GetInt("destination_version")+1)
				whInvalidateConfig(app, c, b, actor)
				c.Set("enabled", false)
				whCancel(app, "config={:config}", dbx.Params{"config": c.Id})
			}

		case "webhook.integration.update":
			if _, err := whOnlyKeys(d, []string{
				"agent", "instructions", "subscriptions",
				"role_instructions", "reporting_instructions", "dispatch_mode",
			}); err != nil {
				return nil, err
			}
			if err := whValidateConfig(app, d); err != nil {
				return nil, err
			}
			changed := false
			if hasKey(d, "dispatch_mode") {
				dm := strField(d, "dispatch_mode")
				if dm != "native" && dm != "parent_bridge" {
					return nil, badRequestErr("Unsupported dispatch mode")
				}
				if dm != c.GetString("dispatch_mode") {
					c.Set("dispatch_mode", dm)
					c.Set("destination_version", c.GetInt("destination_version")+1)
					c.Set("sync_status", "unverified")
					changed = true
				}
			}
			if hasKey(d, "agent") && strField(d, "agent") != c.GetString("agent") {
				agID := strField(d, "agent")
				if agID != "" && !whActiveAgent(app, agID) {
					return nil, badRequestErr("Active dispatcher agent required")
				}
				c.Set("agent", agID)
				c.Set("url", "")
				c.Set("secret_ciphertext", "")
				c.Set("routine_ref", "")
				c.Set("sync_status", "unverified")
				c.Set("applied_revision", 0)
				c.Set("destination_version", c.GetInt("destination_version")+1)
				changed = true
			}
			if hasKey(d, "instructions") {
				ins, ok := asString(d["instructions"])
				if !ok || strings.TrimSpace(ins) == "" || len(ins) > 40000 {
					return nil, badRequestErr("Dispatcher instructions required (at most 40000 characters)")
				}
				if ins != c.GetString("instructions") {
					block, err := setupManaged(ins)
					if err != nil {
						return nil, err
					}
					if block != ins {
						return nil, setupError("instructions_mismatch", "Edit only the managed block here; keep role/report settings separately")
					}
					h, err := setupHash(ins)
					if err != nil {
						return nil, err
					}
					c.Set("instructions", ins)
					c.Set("managed_hash", h)
					c.Set("instruction_revision", c.GetInt("instruction_revision")+1)
					c.Set("sync_status", "unverified")
					changed = true
				}
			}
			if hasKey(d, "subscriptions") {
				newS, _ := marshalNoEscape(d["subscriptions"])
				oldS, _ := marshalNoEscape(whJSONStrings(c, "subscriptions"))
				if newS != oldS {
					c.Set("subscriptions", d["subscriptions"])
					changed = true
				}
			}
			for _, field := range []string{"role_instructions", "reporting_instructions"} {
				if hasKey(d, field) {
					val, ok := asString(d[field])
					if !ok || len(val) > 40000 {
						return nil, badRequestErr("Invalid role or reporting instructions")
					}
					if val != c.GetString(field) {
						c.Set(field, val)
						c.Set("test_event_id", "")
						c.Set("sync_status", "unverified")
						changed = true
					}
				}
			}
			if changed {
				whInvalidateConfig(app, c, b, actor)
				c.Set("enabled", false)
				whCancel(app, "config={:config}", dbx.Params{"config": c.Id})
			}

		case "webhook.instructions.sync":
			if _, err := whOnlyKeys(d, []string{"instruction_revision", "routine_ref", "status", "instructions"}); err != nil {
				return nil, err
			}
			instRev, okIR := asInt(d["instruction_revision"])
			if !okIR || instRev != c.GetInt("instruction_revision") {
				return nil, whConflict("Instruction revision changed; reread and apply current instructions")
			}
			st := strField(d, "status")
			if st != "reported" && st != "verified" {
				return nil, badRequestErr("Sync status must be reported or verified")
			}
			ref, okRef := asString(d["routine_ref"])
			if !okRef || strings.TrimSpace(ref) == "" || len(ref) > 1000 {
				return nil, badRequestErr("Routine reference required")
			}
			if st == "verified" {
				h, err := setupHashValue(d["instructions"])
				if err != nil {
					return nil, err
				}
				if h != c.GetString("managed_hash") {
					return nil, setupError("instructions_mismatch", "The Crew managed instruction block differs; preserve surrounding role/report text and apply the current block")
				}
				c.Set("applied_hash", c.GetString("managed_hash"))
			} else {
				c.Set("applied_hash", "")
			}
			c.Set("applied_revision", instRev)
			c.Set("sync_status", st)
			c.Set("routine_ref", ref)

		case "webhook.runtime.report":
			if _, err := whOnlyKeys(d, []string{"event_id", "context", "native_handoff", "execution_protocol", "parent_wake"}); err != nil {
				return nil, err
			}
			nh, okNH := asBool(d["native_handoff"])
			ep, okEP := asBool(d["execution_protocol"])
			pwOK := true
			if hasKey(d, "parent_wake") {
				_, pwOK = asBool(d["parent_wake"])
			}
			if strField(d, "context") != "webhook" || !okNH || !okEP || !pwOK {
				return nil, badRequestErr("Report actual webhook-run capabilities")
			}
			deliveries := whRows(app, "webhook_deliveries", "event_id={:event}", dbx.Params{"event": d["event_id"]})
			rt, err := whRouting(app)
			if err != nil {
				return nil, err
			}
			var delivery *core.Record
			p := map[string]any{}
			if len(deliveries) > 0 {
				delivery = deliveries[0]
				p = whJSONMap(delivery, "payload")
			}
			pInstRev, _ := asInt(p["instruction_revision"])
			if delivery == nil ||
				strField(p, "event_type") != "webhook.test" ||
				c.GetString("test_event_id") != strField(d, "event_id") ||
				delivery.GetString("config") != c.Id ||
				delivery.GetString("epoch") != rt.GetString("epoch") ||
				delivery.GetInt("destination_version") != c.GetInt("destination_version") ||
				pInstRev != c.GetInt("instruction_revision") {
				return nil, setupError("stale_test", "Runtime report must reference a current connection test")
			}
			c.Set("runtime_event_id", strField(d, "event_id"))
			c.Set("runtime_epoch", rt.GetString("epoch"))
			c.Set("runtime_context", "webhook")
			c.Set("runtime_destination_version", c.GetInt("destination_version"))
			c.Set("runtime_instruction_revision", c.GetInt("instruction_revision"))
			c.Set("runtime_native_handoff", nh)
			c.Set("runtime_parent_wake", boolField(d, "parent_wake"))
			c.Set("runtime_execution_protocol", ep)
			c.Set("runtime_reported_at", nowISO())

		case "webhook.enable", "webhook.disable":
			if _, err := whOnlyKeys(d, nil); err != nil {
				return nil, err
			}
			enabled := action == "webhook.enable"
			if enabled {
				if err := whRequireReady(app, c); err != nil {
					return nil, err
				}
				status := whSetupStatus(app, c)
				if !boolField(status, "can_enable") {
					blockers, _ := status["blockers"].([]map[string]any)
					if len(blockers) > 0 {
						return nil, setupError(strField(blockers[0], "code"), strField(blockers[0], "message"), http.StatusBadRequest)
					}
					return nil, badRequestErr("Integration is not ready to enable")
				}
				rt, err := whRouting(app)
				if err != nil {
					return nil, err
				}
				if rt.GetBool("paused") {
					rt.Set("paused", false)
					rt.Set("revision", rt.GetInt("revision")+1)
					if err := app.Save(rt); err != nil {
						return nil, err
					}
				}
			} else {
				if c.GetBool("enabled") {
					whInvalidateConfig(app, c, b, actor)
				}
				whCancel(app, "config={:config}", dbx.Params{"config": c.Id})
			}
			c.Set("enabled", enabled)

		case "webhook.test":
			if _, err := whOnlyKeys(d, []string{"recipient_agent_id"}); err != nil {
				return nil, err
			}
			if err := whRequireReady(app, c); err != nil {
				return nil, err
			}
			rt, err := whRouting(app)
			if err != nil {
				return nil, err
			}
			if rt.GetBool("paused") {
				rt.Set("paused", false)
				rt.Set("revision", rt.GetInt("revision")+1)
				if err := app.Save(rt); err != nil {
					return nil, err
				}
			}
			recipient := c.GetString("agent")
			if hasKey(d, "recipient_agent_id") {
				recipient = strField(d, "recipient_agent_id")
			}
			if recipient != c.GetString("agent") && c.GetString("dispatch_mode") != "parent_bridge" {
				return nil, badRequestErr("Cross-bot connection tests require parent bridge mode")
			}
			mapping := whMappingFor(app, recipient)
			if !whActiveAgent(app, recipient) || mapping == nil || mapping.GetString("bot_ref") == "" {
				return nil, badRequestErr("Choose an active mapped test recipient")
			}
			evID, err := webhookUUID()
			if err != nil {
				return nil, err
			}
			dm := c.GetString("dispatch_mode")
			if dm == "" {
				dm = "native"
			}
			payload := map[string]any{
				"schema_version":       1,
				"protocol_version":     crewProtocolVersion,
				"capabilities_digest":  capabilitiesDigest(),
				"event_id":             evID,
				"event_type":           "webhook.test",
				"instruction_revision": c.GetInt("instruction_revision"),
				"test":                 true,
				"dispatcher_agent_id":  c.GetString("agent"),
				"recipient_agent_id":   recipient,
				"recipient_bot_ref":    mapping.GetString("bot_ref"),
				"mapping_revision":     mapping.GetInt("revision"),
				"dispatch_mode":        dm,
				"config_id":            c.Id,
				"destination_version":  c.GetInt("destination_version"),
				"instance_id":          rt.GetString("instance_id"),
				"epoch":                rt.GetString("epoch"),
				"occurred_at":          nowISO(),
			}
			c.Set("test_event_id", evID)
			c.Set("revision", c.GetInt("revision")+1)
			if err := app.Save(c); err != nil {
				return nil, err
			}
			res, err := whEnqueue(app, c, payload, nil, "test")
			if err != nil {
				return nil, err
			}
			if err := whAudit(app, c, b, actor, map[string]any{"delivery": res["id"]}); err != nil {
				return nil, err
			}
			return res, nil

		case "webhook.catch_up":
			if _, err := whOnlyKeys(d, []string{"tasks"}); err != nil {
				return nil, err
			}
			rawTasks, ok := asSlice(d["tasks"])
			if !ok || len(rawTasks) == 0 || len(rawTasks) > 100 {
				return nil, badRequestErr("Supply 1–100 task IDs and expected revisions")
			}
			seen := map[string]bool{}
			tasks := make([]*core.Record, 0, len(rawTasks))
			subs := whJSONStrings(c, "subscriptions")
			for _, rawEntry := range rawTasks {
				entry, err := whOnlyKeys(rawEntry, []string{"id", "expected_revision"})
				if err != nil {
					return nil, err
				}
				tid := strField(entry, "id")
				if seen[tid] {
					return nil, badRequestErr("Duplicate task")
				}
				seen[tid] = true
				t, err := whGet(app, "tasks", entry["id"])
				if err != nil {
					return nil, err
				}
				if err := whCheckRevision(t, entry["expected_revision"]); err != nil {
					return nil, err
				}
				target := whRoute(app, t)
				if target == nil || target.config.Id != c.Id || !slices.Contains(subs, "catch_up") {
					return nil, whConflict("Task is not eligible for this receiver's catch-up subscription")
				}
				tasks = append(tasks, t)
			}
			deliveries := make([]any, 0, len(tasks))
			for _, t := range tasks {
				t.Set("wake_generation", t.GetInt("wake_generation")+1)
				t.Set("revision", t.GetInt("revision")+1)
				if err := app.Save(t); err != nil {
					return nil, err
				}
				whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
				del, err := whWake(app, t, []string{"catch_up"}, "", nil)
				if err != nil {
					return nil, err
				}
				if del != nil {
					deliveries = append(deliveries, del)
				} else {
					deliveries = append(deliveries, nil)
				}
				if err := whAudit(app, t, b, actor, map[string]any{"wake_generation": t.GetInt("wake_generation")}); err != nil {
					return nil, err
				}
			}
			return map[string]any{"deliveries": deliveries}, nil

		default:
			return nil, badRequestErr("Unknown webhook action")
		}

		c.Set("revision", c.GetInt("revision")+1)
		if err := app.Save(c); err != nil {
			return nil, err
		}
		if err := whAudit(app, c, b, actor, map[string]any{
			"enabled":             c.GetBool("enabled"),
			"destination_version": c.GetInt("destination_version"),
			"credential_changed":  hasKey(d, "secret") || boolField(d, "clear_secret"),
		}); err != nil {
			return nil, err
		}
		return whExported(c, app), nil
	}, idemReq)
}

func whInvalidateTriage(app core.App, b map[string]any, actor string) {
	for _, t := range whRows(app, "tasks", "assigned_agent='' && readiness='ready' && archived=false && (status='todo' || status='in_progress')", nil) {
		t.Set("wake_generation", t.GetInt("wake_generation")+1)
		t.Set("revision", t.GetInt("revision")+1)
		_ = app.Save(t)
		whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
		_ = whAudit(app, t, b, actor, map[string]any{
			"wake_generation":    t.GetInt("wake_generation"),
			"triage_invalidated": true,
		})
	}
}

func whInvalidateConfig(app core.App, config *core.Record, b map[string]any, actor string) {
	agent := config.GetString("agent")
	isGlobal := config.GetString("scope") == "global"
	if isGlobal {
		whInvalidateTriage(app, b, actor)
	} else if rt, err := whRouting(app); err == nil && rt.GetString("triage_agent") == agent {
		whInvalidateTriage(app, b, actor)
	}
	filter := "assigned_agent={:agent} && readiness='ready' && archived=false && (status='todo' || status='in_progress')"
	if isGlobal {
		filter = "assigned_agent!='' && readiness='ready' && archived=false && (status='todo' || status='in_progress')"
	}
	for _, t := range whRows(app, "tasks", filter, dbx.Params{"agent": agent}) {
		t.Set("wake_generation", t.GetInt("wake_generation")+1)
		t.Set("revision", t.GetInt("revision")+1)
		_ = app.Save(t)
		whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
		_ = whAudit(app, t, b, actor, map[string]any{
			"wake_generation":    t.GetInt("wake_generation"),
			"config_invalidated": config.Id,
		})
	}
}

func whDeactivate(app core.App, agent string, b map[string]any, actor string) {
	c := whGlobalConfig(app)
	if c != nil && c.GetString("agent") == agent {
		whInvalidateConfig(app, c, b, actor)
		c.Set("enabled", false)
		c.Set("revision", c.GetInt("revision")+1)
		_ = app.Save(c)
		whCancel(app, "config={:config}", dbx.Params{"config": c.Id})
	}
	if rt, err := whRouting(app); err == nil && rt.GetString("triage_agent") == agent {
		whInvalidateTriage(app, b, actor)
	}
	for _, t := range whRows(app, "tasks", "assigned_agent={:agent}", dbx.Params{"agent": agent}) {
		t.Set("wake_generation", t.GetInt("wake_generation")+1)
		t.Set("revision", t.GetInt("revision")+1)
		_ = app.Save(t)
		whCancel(app, "task={:task}", dbx.Params{"task": t.Id})
		_ = whAudit(app, t, b, actor, map[string]any{
			"wake_generation":      t.GetInt("wake_generation"),
			"invalidated_by_agent": agent,
		})
	}
	whCancel(app, "agent={:agent}", dbx.Params{"agent": agent})
}
