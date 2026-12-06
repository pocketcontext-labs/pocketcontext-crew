package crewruntime

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const execActiveFilter = "(state='dispatching' || state='handed_off' || state='running')"

type execCurrentInfo struct {
	task    *core.Record
	target  *whRouteTarget
	payload map[string]any
}

func execFail(msg string, code ...string) error {
	c := "execution_conflict"
	if len(code) > 0 && code[0] != "" {
		c = code[0]
	}
	return apiReasonErr(http.StatusConflict, c, msg)
}

func execOnlyKeys(d map[string]any, keys []string) error {
	for k := range d {
		if !slices.Contains(keys, k) {
			return badRequestErr("Unsupported field: " + k)
		}
	}
	return nil
}

func execExported(r *core.Record) map[string]any {
	out := r.PublicExport()
	state := r.GetString("state")
	now := time.Now().UTC()
	waitingOverdue := false
	if state == "handed_off" {
		dl, ok := parseTimeISO(r.GetString("handoff_deadline_at"))
		if !ok || !dl.After(now) {
			waitingOverdue = true
		}
	}
	leaseExpired := false
	if state == "dispatching" || state == "running" {
		lu, ok := parseTimeISO(r.GetString("lease_until"))
		if !ok || !lu.After(now) {
			leaseExpired = true
		}
	}
	out["waiting_overdue"] = waitingOverdue
	out["lease_expired"] = leaseExpired
	return out
}

func execHandoffDeadline() string {
	return formatTimeISO(time.Now().UTC().Add(5 * time.Minute))
}

func execBeginResult(r *core.Record, info *execCurrentInfo) map[string]any {
	out := execExported(r)
	nextStep := "handoff"
	if r.GetString("state") == "running" {
		if info.target.agent == info.target.config.GetString("agent") {
			nextStep = "self_work"
		} else {
			nextStep = "work"
		}
	}
	out["next_step"] = nextStep
	out["recipient_agent_id"] = info.target.agent
	out["recipient_bot_ref"] = info.payload["recipient_bot_ref"]
	out["dispatcher_agent_id"] = info.target.config.GetString("agent")
	wid := r.GetString("worker_id")
	if wid == "" {
		wid = r.GetString("dispatch_worker_id")
	}
	out["execution"] = map[string]any{
		"id":        r.Id,
		"worker_id": wid,
		"fence":     r.GetInt("fence"),
	}
	out["task_context"] = info.task.PublicExport()
	return out
}

func execRows(app core.App, filter string, params dbx.Params) []*core.Record {
	return whRows(app, "webhook_executions", filter, params)
}

func execCurrent(app core.App, delivery *core.Record, expected ...map[string]any) (*execCurrentInfo, error) {
	payload := whJSONMap(delivery, "payload")
	rt, err := whRouting(app)
	if err != nil {
		return nil, err
	}
	if strField(payload, "event_type") != "task.wake" {
		return nil, execFail("Only task wake events can execute work")
	}
	if delivery.GetString("epoch") != rt.GetString("epoch") || rt.GetBool("paused") {
		return nil, execFail("Obsolete or paused execution epoch")
	}
	if len(expected) > 0 && expected[0] != nil {
		exp := expected[0]
		expGen, okGen := asInt(exp["generation"])
		if strField(exp, "epoch") != delivery.GetString("epoch") || !okGen || expGen != delivery.GetInt("generation") {
			return nil, execFail("Event epoch or generation mismatch")
		}
	}
	task, err := whGet(app, "tasks", delivery.GetString("task"))
	if err != nil {
		return nil, err
	}
	target := whRoute(app, task)
	if whClaimState(task) == "live" {
		return nil, execFail("Task is claimed by "+task.GetString("claimed_by")+" until "+task.GetString("claim_until"), "already_claimed")
	}
	if target == nil ||
		target.config.Id != delivery.GetString("config") ||
		target.agent != delivery.GetString("agent") ||
		target.kind != delivery.GetString("target_kind") ||
		task.GetInt("wake_generation") != delivery.GetInt("generation") ||
		target.config.GetInt("destination_version") != delivery.GetInt("destination_version") {
		return nil, execFail("Execution is no longer eligible")
	}
	mappings := whRows(app, "webhook_mappings", "agent={:agent}", dbx.Params{"agent": target.agent})
	pMapRev, _ := asInt(payload["mapping_revision"])
	if len(mappings) == 0 || mappings[0].GetInt("revision") != pMapRev || mappings[0].GetString("bot_ref") != strField(payload, "recipient_bot_ref") {
		return nil, execFail("Recipient mapping changed")
	}
	return &execCurrentInfo{task: task, target: target, payload: payload}, nil
}

func execLeaseSeconds(d map[string]any) (int, error) {
	if !hasKey(d, "lease_seconds") {
		return 300, nil
	}
	n, ok := asInt(d["lease_seconds"])
	if !ok || n < 30 || n > 900 {
		return 0, badRequestErr("lease_seconds must be between 30 and 900")
	}
	return n, nil
}

func execCheckWorker(d map[string]any) error {
	wid, ok := asString(d["worker_id"])
	if !ok || strings.TrimSpace(wid) == "" || len(wid) > 200 {
		return badRequestErr("worker_id required")
	}
	return nil
}

func execDeliveryFor(app core.App, r *core.Record) (*core.Record, error) {
	return whGet(app, "webhook_deliveries", r.GetString("delivery"))
}

func execProof(app core.App, r *core.Record, d map[string]any) (*execCurrentInfo, error) {
	if err := execCheckWorker(d); err != nil {
		return nil, err
	}
	fence, okFence := asInt(d["fence"])
	lu, okLU := parseTimeISO(r.GetString("lease_until"))
	if r.GetString("worker_id") != strField(d, "worker_id") ||
		!okFence || r.GetInt("fence") != fence ||
		!okLU || !lu.After(time.Now().UTC()) {
		return nil, execFail("Execution lease expired or fenced")
	}
	del, err := execDeliveryFor(app, r)
	if err != nil {
		return nil, err
	}
	return execCurrent(app, del)
}

func execSave(app core.App, r *core.Record, b map[string]any, actor string, changes map[string]any) (map[string]any, error) {
	r.Set("revision", r.GetInt("revision")+1)
	if err := app.Save(r); err != nil {
		return nil, err
	}
	if changes == nil {
		changes = map[string]any{"state": r.GetString("state"), "fence": r.GetInt("fence")}
	}
	if err := whAudit(app, r, b, actor, changes); err != nil {
		return nil, err
	}
	return execExported(r), nil
}

func execInvalidateStale(app core.App, task *core.Record, b map[string]any, actor string) {
	for _, r := range execRows(app, "task={:task} && "+execActiveFilter, dbx.Params{"task": task.Id}) {
		del, err := execDeliveryFor(app, r)
		if err == nil {
			if _, err2 := execCurrent(app, del); err2 == nil {
				continue
			}
		}
		r.Set("state", "invalidated")
		r.Set("outcome_code", "work_no_longer_eligible")
		r.Set("fence", r.GetInt("fence")+1)
		r.Set("lease_until", "")
		r.Set("worker_id", "")
		r.Set("dispatch_worker_id", "")
		_, _ = execSave(app, r, b, actor, map[string]any{"invalidated": true})
	}
}

type execHolder struct {
	name      string
	execution *core.Record
}

func execChatHolder(app core.App, task *core.Record) *execHolder {
	candidates := execRows(app, "task={:task} && generation={:gen} && "+execActiveFilter, dbx.Params{
		"task": task.Id,
		"gen":  task.GetInt("wake_generation"),
	})
	for _, r := range candidates {
		del, err := execDeliveryFor(app, r)
		if err != nil {
			continue
		}
		info, err := execCurrent(app, del)
		if err != nil {
			continue
		}
		agentID := info.target.agent
		if r.GetString("state") == "dispatching" {
			agentID = info.target.config.GetString("agent")
		}
		ag, err := whGet(app, "agents", agentID)
		if err != nil {
			continue
		}
		return &execHolder{name: ag.GetString("name"), execution: r}
	}
	return nil
}

func execGuardChatClaim(app core.App, task *core.Record) error {
	if holder := execChatHolder(app, task); holder != nil {
		return execFail("Webhook agent "+holder.name+" holds this task: "+execHolderSummary(holder.execution)+". Wait for completion or reconcile the execution.", "execution_required")
	}
	return nil
}

func execCompleteForReview(app core.App, task *core.Record, b map[string]any, actor string) (*core.Record, error) {
	p, ok := asMap(b["execution"])
	if !ok {
		return nil, nil
	}
	r, err := whGet(app, "webhook_executions", strField(p, "id"))
	if err != nil {
		return nil, err
	}
	if r.GetString("task") != task.Id || r.GetString("state") != "running" {
		return nil, nil
	}
	r.Set("state", "completed")
	r.Set("outcome_code", "review_requested")
	r.Set("completed_at", nowISO())
	r.Set("lease_until", "")
	if _, err := execSave(app, r, b, actor, map[string]any{
		"state":        "completed",
		"outcome_code": "review_requested",
	}); err != nil {
		return nil, err
	}
	return r, nil
}

func execReviewCompleted(r *core.Record) bool {
	return r.GetString("state") == "completed" && r.GetString("outcome_code") == "review_requested"
}

func execCancelForHold(app core.App, task *core.Record, b map[string]any, actor string) ([]string, error) {
	var out []string
	for _, r := range execRows(app, "task={:task} && "+execActiveFilter, dbx.Params{"task": task.Id}) {
		previous := r.GetString("state")
		r.Set("state", "invalidated")
		r.Set("outcome_code", "put_on_hold")
		r.Set("completed_at", nowISO())
		r.Set("fence", r.GetInt("fence")+1)
		r.Set("lease_until", "")
		r.Set("handoff_deadline_at", "")
		r.Set("worker_id", "")
		r.Set("dispatch_worker_id", "")
		if _, err := execSave(app, r, b, actor, map[string]any{"invalidated": true, "outcome_code": "put_on_hold"}); err != nil {
			return nil, err
		}
		cancelBody := make(map[string]any, len(b)+1)
		for k, v := range b {
			cancelBody[k] = v
		}
		cancelBody["action"] = "execution.cancel"
		if err := whAudit(app, task, cancelBody, actor, map[string]any{
			"execution":      r.Id,
			"previous_state": previous,
			"state":          "invalidated",
			"outcome_code":   "put_on_hold",
		}); err != nil {
			return nil, err
		}
		out = append(out, r.Id)
	}
	return out, nil
}

func execHandle(app core.App, b map[string]any, actor string) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if d == nil {
		d = map[string]any{}
	}
	action := strField(b, "action")

	if action == "execution.validate" {
		if err := execOnlyKeys(d, []string{"event_id", "epoch", "generation"}); err != nil {
			return nil, err
		}
		deliveries := whRows(app, "webhook_deliveries", "event_id={:event}", dbx.Params{"event": d["event_id"]})
		if len(deliveries) == 0 {
			return nil, execFail("Event not found")
		}
		delivery := deliveries[0]
		info, err := execCurrent(app, delivery, d)
		if err != nil {
			return nil, err
		}
		return map[string]any{
			"valid":               true,
			"task":                whLinkedExport(app, "tasks", info.task),
			"recipient_agent_id":  info.target.agent,
			"recipient_bot_ref":   info.payload["recipient_bot_ref"],
			"dispatcher_agent_id": info.target.config.GetString("agent"),
			"epoch":               delivery.GetString("epoch"),
			"generation":          delivery.GetInt("generation"),
		}, nil
	}

	applied := false
	result, err := whIdempotent(app, b, func() (map[string]any, error) {
		applied = true
		if action == "execution.test_ack" {
			if err := execOnlyKeys(d, []string{"event_id", "epoch"}); err != nil {
				return nil, err
			}
			deliveries := whRows(app, "webhook_deliveries", "event_id={:event}", dbx.Params{"event": d["event_id"]})
			if len(deliveries) == 0 {
				return nil, execFail("Event not found")
			}
			delivery := deliveries[0]
			payload := whJSONMap(delivery, "payload")
			rt, err := whRouting(app)
			if err != nil {
				return nil, err
			}
			config, err := whGet(app, "webhook_configs", delivery.GetString("config"))
			if err != nil {
				return nil, err
			}
			pInstRev, _ := asInt(payload["instruction_revision"])
			if strField(payload, "event_type") != "webhook.test" ||
				config.GetString("test_event_id") != strField(d, "event_id") ||
				strField(d, "epoch") != rt.GetString("epoch") ||
				delivery.GetString("epoch") != strField(d, "epoch") ||
				config.GetInt("destination_version") != delivery.GetInt("destination_version") ||
				rt.GetBool("paused") ||
				pInstRev != config.GetInt("instruction_revision") {
				return nil, execFail("Test event is stale or invalid")
			}
			acks := execRows(app, "event_id={:event}", dbx.Params{"event": d["event_id"]})
			if len(acks) > 0 {
				return execExported(acks[0]), nil
			}
			col, err := app.FindCollectionByNameOrId("crew_webhook_executions")
			if err != nil {
				return nil, err
			}
			ack := core.NewRecord(col)
			ack.Set("event_id", strField(d, "event_id"))
			ack.Set("delivery", delivery.Id)
			ack.Set("config", config.Id)
			ack.Set("epoch", strField(d, "epoch"))
			ack.Set("agent", config.GetString("agent"))
			ack.Set("state", "test_acknowledged")
			ack.Set("outcome_code", "test_no_task_action")
			ack.Set("completed_at", nowISO())
			return execSave(app, ack, b, actor, nil)
		}

		if action == "execution.acquire" || action == "execution.begin" {
			allowed := []string{"event_id", "epoch", "generation", "worker_id", "lease_seconds", "native_handoff"}
			if action == "execution.begin" {
				allowed = append(allowed, "role")
			} else {
				allowed = append(allowed, "phase")
			}
			if err := execOnlyKeys(d, allowed); err != nil {
				return nil, err
			}
			if err := execCheckWorker(d); err != nil {
				return nil, err
			}
			if hasKey(d, "native_handoff") {
				if _, ok := asBool(d["native_handoff"]); !ok {
					return nil, badRequestErr("native_handoff must report a boolean capability")
				}
			}
			seconds, err := execLeaseSeconds(d)
			if err != nil {
				return nil, err
			}
			begin := action == "execution.begin"
			var phase string
			if begin {
				role := strField(d, "role")
				if role != "dispatcher" && role != "recipient" {
					return nil, badRequestErr("role must be dispatcher or recipient")
				}
				if role == "dispatcher" {
					phase = "dispatch"
				} else {
					phase = "work"
				}
			} else {
				phase = strField(d, "phase")
			}
			if phase != "dispatch" && phase != "work" {
				return nil, badRequestErr("phase must be dispatch or work")
			}
			ds := whRows(app, "webhook_deliveries", "event_id={:event}", dbx.Params{"event": d["event_id"]})
			if len(ds) != 1 {
				return nil, execFail("Event not found")
			}
			delivery := ds[0]
			info, err := execCurrent(app, delivery, d)
			if err != nil {
				return nil, err
			}
			self := info.target.agent == info.target.config.GetString("agent")
			if info.target.config.GetString("dispatch_mode") == "parent_bridge" {
				br := bridgeForEvent(app, strField(d, "event_id"))
				if br == nil || br.GetString("parent_received_at") == "" || !br.GetBool("parent_execution_protocol") || !br.GetBool("parent_native_handoff") {
					return nil, execFail("Parent receipt and capability report required before dispatch", "parent_receipt_required")
				}
			}
			nh := boolField(d, "native_handoff")
			if phase == "dispatch" && !self && !nh {
				return nil, execFail("This runtime must report native handoff capability before dispatching another bot", "native_handoff_required")
			}
			execInvalidateStale(app, info.task, b, actor)
			existing := execRows(app, "event_id={:event}", dbx.Params{"event": d["event_id"]})
			var r *core.Record
			if len(existing) > 0 {
				r = existing[0]
				st := r.GetString("state")
				if st == "completed" {
					return nil, execFail("Execution already completed")
				}
				if phase != "work" || st != "handed_off" {
					return nil, execFail("Execution already acquired; reconcile or explicitly recover it")
				}
				dl, okDL := parseTimeISO(r.GetString("handoff_deadline_at"))
				if !okDL || !dl.After(time.Now().UTC()) {
					return nil, execFail("Recipient acknowledgment deadline expired; ask the owner to reconcile before retrying", "handoff_overdue")
				}
			} else if phase == "work" && (!self || begin) {
				return nil, execFail("Recipient work requires a prepared handoff", "handoff_required")
			}
			for _, other := range execRows(app, "task={:task} && "+execActiveFilter, dbx.Params{"task": delivery.GetString("task")}) {
				if r == nil || other.Id != r.Id {
					return nil, execFail("Task has another unresolved execution; reconcile it first")
				}
			}
			if r == nil {
				col, err := app.FindCollectionByNameOrId("crew_webhook_executions")
				if err != nil {
					return nil, err
				}
				r = core.NewRecord(col)
				for _, k := range []string{"event_id", "task", "agent", "config", "epoch"} {
					r.Set(k, delivery.GetString(k))
				}
				r.Set("delivery", delivery.Id)
				r.Set("generation", delivery.GetInt("generation"))
				r.Set("destination_version", delivery.GetInt("destination_version"))
				pMapRev, _ := asInt(info.payload["mapping_revision"])
				r.Set("mapping_revision", pMapRev)
				r.Set("revision", 0)
			}
			now := time.Now().UTC()
			if phase == "dispatch" {
				r.Set("state", "dispatching")
			} else {
				r.Set("state", "running")
			}
			r.Set("worker_id", strField(d, "worker_id"))
			r.Set("fence", r.GetInt("fence")+1)
			r.Set("lease_until", formatTimeISO(now.Add(time.Duration(seconds)*time.Second)))
			if phase == "work" {
				r.Set("acquired_at", formatTimeISO(now))
				r.Set("handoff_deadline_at", "")
			}
			if phase == "dispatch" {
				r.Set("dispatch_started_at", formatTimeISO(now))
				r.Set("handoff_capability_reported", nh)
				r.Set("dispatch_attempts", r.GetInt("dispatch_attempts")+1)
				r.Set("dispatch_worker_id", strField(d, "worker_id"))
				r.Set("dispatch_fence", r.GetInt("fence"))
			}
			if begin && phase == "dispatch" {
				if self {
					r.Set("state", "running")
					r.Set("acquired_at", formatTimeISO(now))
				} else {
					r.Set("state", "handed_off")
					r.Set("handoff_prepared_at", formatTimeISO(now))
					r.Set("handoff_deadline_at", execHandoffDeadline())
					r.Set("lease_until", "")
					r.Set("worker_id", "")
				}
			}
			saved, err := execSave(app, r, b, actor, nil)
			if err != nil {
				return nil, err
			}
			if begin {
				return execBeginResult(r, info), nil
			}
			return saved, nil
		}

		r, err := whGet(app, "webhook_executions", strField(b, "id"))
		if err != nil {
			return nil, err
		}
		if action == "execution.complete" && execReviewCompleted(r) {
			if err := execOnlyKeys(d, []string{"worker_id", "fence", "outcome", "mark_done", "task_revision"}); err != nil {
				return nil, err
			}
			if err := execCheckWorker(d); err != nil {
				return nil, err
			}
			fence, okFence := asInt(d["fence"])
			if r.GetString("worker_id") != strField(d, "worker_id") || !okFence || r.GetInt("fence") != fence {
				return nil, execFail("Execution lease expired or fenced")
			}
			outcome := strField(d, "outcome")
			if outcome != "completed" && outcome != "failed" {
				return nil, badRequestErr("outcome must be completed or failed")
			}
			if boolField(d, "mark_done") {
				return nil, badRequestErr("review.request already completed this execution; its completion cannot change the task")
			}
			out := execExported(r)
			out["already_completed"] = true
			return out, nil
		}
		if err := whCheckRevision(r, b["expected_revision"]); err != nil {
			return nil, err
		}

		if action == "execution.dispatched" {
			if err := execOnlyKeys(d, []string{"worker_id", "fence", "sent", "message_ref"}); err != nil {
				return nil, err
			}
			sent, okSent := asBool(d["sent"])
			if !okSent || !sent {
				return nil, badRequestErr("sent=true is required only after a successful native send")
			}
			msgRef := ""
			if hasKey(d, "message_ref") {
				s, ok := asString(d["message_ref"])
				if !ok || strings.TrimSpace(s) == "" || len(s) > 1000 {
					return nil, badRequestErr("Invalid optional message_ref")
				}
				msgRef = strings.TrimSpace(s)
			}
			if err := execCheckWorker(d); err != nil {
				return nil, err
			}
			fence, okFence := asInt(d["fence"])
			st := r.GetString("state")
			if r.GetString("dispatch_worker_id") != strField(d, "worker_id") ||
				!okFence || r.GetInt("dispatch_fence") != fence ||
				(st != "handed_off" && st != "running" && st != "completed") {
				return nil, execFail("Handoff report does not match dispatcher")
			}
			if msgRef != "" && r.GetString("handoff_message_ref") != "" && r.GetString("handoff_message_ref") != msgRef {
				return nil, execFail("A different send receipt is already recorded", "handoff_receipt_conflict")
			}
			if r.GetString("handoff_at") == "" {
				r.Set("handoff_at", nowISO())
			}
			if msgRef != "" {
				r.Set("handoff_message_ref", msgRef)
			}
			return execSave(app, r, b, actor, map[string]any{"handoff_reported": true})
		}

		if action == "execution.recover" {
			if err := execOnlyKeys(d, []string{"resolution"}); err != nil {
				return nil, err
			}
			res := strField(d, "resolution")
			if res != "cancel" && res != "retry" {
				return nil, badRequestErr("resolution must be cancel or retry")
			}
			st := r.GetString("state")
			if st == "completed" || st == "test_acknowledged" || st == "invalidated" {
				return nil, execFail("Terminal execution cannot be recovered")
			}
			if st == "dispatching" || st == "running" {
				if lu, ok := parseTimeISO(r.GetString("lease_until")); ok && lu.After(time.Now().UTC()) {
					return nil, execFail("Wait for the active lease to expire before recovery")
				}
			}
			r.Set("fence", r.GetInt("fence")+1)
			r.Set("lease_until", "")
			r.Set("worker_id", "")
			r.Set("dispatch_worker_id", "")
			r.Set("dispatch_fence", 0)
			r.Set("state", "failed")
			if res == "cancel" {
				r.Set("outcome_code", "owner_cancelled")
			} else {
				r.Set("outcome_code", "owner_retry_authorized")
			}
			if res == "retry" {
				del, err := execDeliveryFor(app, r)
				if err != nil {
					return nil, err
				}
				if _, err := execCurrent(app, del); err != nil {
					return nil, err
				}
				r.Set("state", "handed_off")
				r.Set("handoff_deadline_at", execHandoffDeadline())
			} else {
				r.Set("handoff_deadline_at", "")
				task, err := whGet(app, "tasks", r.GetString("task"))
				if err != nil {
					return nil, err
				}
				if task.GetInt("wake_generation") == r.GetInt("generation") {
					if err := whClearCommentWake(app, task); err != nil {
						return nil, err
					}
				}
			}
			return execSave(app, r, b, actor, nil)
		}

		var allowed []string
		switch action {
		case "execution.renew":
			allowed = []string{"worker_id", "fence", "lease_seconds"}
		case "execution.complete":
			allowed = []string{"worker_id", "fence", "outcome", "mark_done", "task_revision"}
		default:
			allowed = []string{"worker_id", "fence"}
		}
		if err := execOnlyKeys(d, allowed); err != nil {
			return nil, err
		}
		info, err := execProof(app, r, d)
		if err != nil {
			return nil, err
		}
		state := r.GetString("state")

		switch action {
		case "execution.renew":
			if state != "dispatching" && state != "running" {
				return nil, execFail("No renewable execution")
			}
			secs, err := execLeaseSeconds(d)
			if err != nil {
				return nil, err
			}
			r.Set("lease_until", formatTimeISO(time.Now().UTC().Add(time.Duration(secs)*time.Second)))
		case "execution.handoff":
			if state != "dispatching" {
				return nil, execFail("Not a dispatcher lease")
			}
			if info.target.agent != info.target.config.GetString("agent") && !r.GetBool("handoff_capability_reported") {
				return nil, execFail("Native handoff capability was not reported for this runtime", "native_handoff_required")
			}
			r.Set("state", "handed_off")
			r.Set("handoff_prepared_at", nowISO())
			r.Set("handoff_deadline_at", execHandoffDeadline())
			r.Set("lease_until", "")
			r.Set("worker_id", "")
		case "execution.start":
			if state != "dispatching" || info.target.config.GetString("agent") != r.GetString("agent") {
				return nil, execFail("Only self-directed dispatch can start locally")
			}
			r.Set("state", "running")
			r.Set("acquired_at", nowISO())
		case "execution.complete":
			if state != "dispatching" && state != "running" {
				return nil, execFail("No active execution")
			}
			outcome := strField(d, "outcome")
			if outcome != "completed" && outcome != "failed" {
				return nil, badRequestErr("outcome must be completed or failed")
			}
			if state == "dispatching" && outcome == "completed" {
				return nil, execFail("Dispatch alone does not complete work")
			}
			if hasKey(d, "mark_done") {
				if _, ok := asBool(d["mark_done"]); !ok {
					return nil, badRequestErr("mark_done must be boolean")
				}
			}
			if boolField(d, "mark_done") {
				if outcome != "completed" || state != "running" {
					return nil, badRequestErr("Only completed work may finish its task")
				}
				if err := whCheckRevision(info.task, d["task_revision"]); err != nil {
					return nil, err
				}
				before := whState(app, info.task)
				info.task.Set("status", "done")
				info.task.Set("claimed_by", "")
				info.task.Set("claim_until", "")
				info.task.Set("claimed_at", "")
				info.task.Set("revision", info.task.GetInt("revision")+1)
				if err := app.Save(info.task); err != nil {
					return nil, err
				}
				if err := whTransition(app, info.task, before, whTransitionOpts{}); err != nil {
					return nil, err
				}
				if err := whAudit(app, info.task, b, actor, map[string]any{"status": "done"}); err != nil {
					return nil, err
				}
			}
			r.Set("state", outcome)
			if outcome == "completed" {
				r.Set("outcome_code", "worker_completed")
			} else {
				r.Set("outcome_code", "worker_failed")
			}
			r.Set("completed_at", nowISO())
			r.Set("lease_until", "")
			if err := whDeferredCommentWake(app, info.task); err != nil {
				return nil, err
			}
		default:
			return nil, badRequestErr("Unknown execution action")
		}
		return execSave(app, r, b, actor, nil)
	}, true)
	if err != nil {
		return nil, err
	}

	if action == "execution.acquire" && !applied {
		latest, err := whGet(app, "webhook_executions", strField(result, "id"))
		if err != nil {
			return nil, err
		}
		if _, err := execProof(app, latest, map[string]any{"worker_id": d["worker_id"], "fence": result["fence"]}); err != nil {
			return nil, err
		}
		return execExported(latest), nil
	}
	if action == "execution.begin" && !applied {
		latest, err := whGet(app, "webhook_executions", strField(result, "id"))
		if err != nil {
			return nil, err
		}
		out := execExported(latest)
		out["replayed"] = true
		out["next_step"] = "reconcile"
		return out, nil
	}
	if action == "execution.begin" {
		ns := strField(result, "next_step")
		if ns == "work" || ns == "self_work" {
			ac, err := sessionExecutionContext(app, strField(result, "recipient_agent_id"))
			if err != nil {
				return nil, err
			}
			result["agent_context"] = ac
		}
		if tc, ok := asMap(result["task_context"]); ok {
			whWithLinks(app, "tasks", tc, strField(tc, "title"))
		}
	}
	return result, nil
}

func execHolderSummary(r *core.Record) string {
	out := execExported(r)
	state := r.GetString("state")
	limitField := "lease_until"
	if state == "handed_off" {
		limitField = "handoff_deadline_at"
	}
	live := !boolField(out, "waiting_overdue") && !boolField(out, "lease_expired")
	limitVal := r.GetString(limitField)
	if limitVal == "" {
		limitVal = "none"
	}
	liveStr := "not live"
	if live {
		liveStr = "live"
	}
	return "execution " + r.Id + " (event " + r.GetString("event_id") + ", state " + state + ", " + limitField + " " + limitVal + ", " + liveStr + ")"
}

func execRequiredMessage(live []*core.Record) string {
	parts := make([]string, 0, len(live))
	for _, r := range live {
		parts = append(parts, execHolderSummary(r))
	}
	return "This task has a live webhook execution: " + strings.Join(parts, "; ") + ". Supply its execution proof, wait for it to end, or recover it"
}

func execIsLive(r *core.Record) bool {
	out := execExported(r)
	return !boolField(out, "waiting_overdue") && !boolField(out, "lease_expired")
}

func execGuardTaskWrite(app core.App, task *core.Record, b map[string]any, isAgent bool, hold bool) error {
	if !isAgent {
		return nil
	}
	execInvalidateStale(app, task, b, "system:execution-reconcile")
	live := func() []*core.Record {
		var out []*core.Record
		for _, r := range execRows(app, "task={:task} && "+execActiveFilter, dbx.Params{"task": task.Id}) {
			if execIsLive(r) {
				out = append(out, r)
			}
		}
		return out
	}
	pVal, hasP := b["execution"]
	if !hasP || pVal == nil {
		if hold {
			return nil
		}
		if holders := live(); len(holders) > 0 {
			return execFail(execRequiredMessage(holders), "execution_required")
		}
		return nil
	}
	p, ok := asMap(pVal)
	if !ok {
		return badRequestErr("execution must be an object")
	}
	if err := execOnlyKeys(p, []string{"id", "worker_id", "fence"}); err != nil {
		return err
	}
	r, err := whGet(app, "webhook_executions", strField(p, "id"))
	if err != nil {
		return err
	}
	if strField(b, "action") == "task.comment" && r.GetString("task") == task.Id && execReviewCompleted(r) {
		if err := execCheckWorker(p); err != nil {
			return err
		}
		fence, okFence := asInt(p["fence"])
		if r.GetString("worker_id") != strField(p, "worker_id") || !okFence || r.GetInt("fence") != fence {
			return execFail("Execution lease expired or fenced")
		}
		if holders := live(); len(holders) > 0 {
			return execFail(execRequiredMessage(holders), "execution_required")
		}
		return nil
	}
	if r.GetString("task") != task.Id || r.GetString("state") != "running" {
		return execFail("Task execution proof does not match active work")
	}
	_, err = execProof(app, r, p)
	return err
}
