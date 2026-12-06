package crewruntime

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

func bridgeFail(msg string, code ...string) error {
	c := "bridge_conflict"
	if len(code) > 0 && code[0] != "" {
		c = code[0]
	}
	return apiReasonErr(http.StatusConflict, c, msg)
}

func bridgeOnlyKeys(d map[string]any, keys []string) error {
	for k := range d {
		if !slices.Contains(keys, k) {
			return badRequestErr("Unsupported field: " + k)
		}
	}
	return nil
}

func bridgeExported(r *core.Record) map[string]any {
	out := r.PublicExport()
	state := r.GetString("state")
	overdue := false
	if r.GetString("recipient_received_at") == "" && (state == "wake_prepared" || state == "send_prepared") {
		dl, ok := parseTimeISO(r.GetString("deadline_at"))
		if !ok || !dl.After(time.Now().UTC()) {
			overdue = true
		}
	}
	out["overdue"] = overdue
	return out
}

func bridgeCurrent(app core.App, delivery *core.Record) (map[string]any, *core.Record, error) {
	p := whJSONMap(delivery, "payload")
	c, err := whGet(app, "webhook_configs", delivery.GetString("config"))
	if err != nil {
		return nil, nil, err
	}
	rt, err := whRouting(app)
	if err != nil {
		return nil, nil, err
	}
	pInstRev, _ := asInt(p["instruction_revision"])
	if c.GetString("dispatch_mode") != "parent_bridge" ||
		rt.GetBool("paused") ||
		strField(p, "epoch") != rt.GetString("epoch") ||
		delivery.GetString("epoch") != strField(p, "epoch") ||
		c.GetInt("destination_version") != delivery.GetInt("destination_version") ||
		c.GetInt("instruction_revision") != pInstRev {
		return nil, nil, bridgeFail("Parent bridge event is stale", "stale_bridge")
	}
	evType := strField(p, "event_type")
	switch evType {
	case "webhook.test":
		if c.GetString("test_event_id") != strField(p, "event_id") {
			return nil, nil, bridgeFail("Connection test has been superseded", "stale_test")
		}
	case "task.wake":
		if _, err := execCurrent(app, delivery); err != nil {
			return nil, nil, err
		}
	default:
		return nil, nil, bridgeFail("Unsupported bridge event")
	}
	m := whMappingFor(app, strField(p, "recipient_agent_id"))
	pMapRev, _ := asInt(p["mapping_revision"])
	if m == nil || m.GetInt("revision") != pMapRev || m.GetString("bot_ref") != strField(p, "recipient_bot_ref") {
		return nil, nil, bridgeFail("Recipient mapping changed", "stale_bridge")
	}
	a, err := whGet(app, "agents", strField(p, "recipient_agent_id"))
	if err != nil {
		return nil, nil, err
	}
	if a.GetBool("archived") {
		return nil, nil, bridgeFail("Recipient is inactive", "stale_bridge")
	}
	return p, c, nil
}

func bridgeForEvent(app core.App, eventID string) *core.Record {
	rows := whRows(app, "webhook_bridges", "event_id={:event}", dbx.Params{"event": eventID})
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}

func bridgeSave(app core.App, r *core.Record, b map[string]any, actor string) (map[string]any, error) {
	r.Set("revision", r.GetInt("revision")+1)
	if err := app.Save(r); err != nil {
		return nil, err
	}
	if err := whAudit(app, r, b, actor, map[string]any{"state": r.GetString("state")}); err != nil {
		return nil, err
	}
	return bridgeExported(r), nil
}

func bridgeHandle(app core.App, b map[string]any, actor string) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if d == nil {
		d = map[string]any{}
	}
	applied := false
	action := strField(b, "action")
	result, err := whIdempotent(app, b, func() (map[string]any, error) {
		applied = true
		if action == "webhook.bridge.prepare" {
			if err := bridgeOnlyKeys(d, []string{"event_id", "epoch", "worker_id"}); err != nil {
				return nil, err
			}
			wid, ok := asString(d["worker_id"])
			if !ok || strings.TrimSpace(wid) == "" || len(wid) > 200 {
				return nil, badRequestErr("worker_id required")
			}
			deliveries := whRows(app, "webhook_deliveries", "event_id={:event}", dbx.Params{"event": d["event_id"]})
			if len(deliveries) == 0 || deliveries[0].GetString("epoch") != strField(d, "epoch") {
				return nil, bridgeFail("Bridge event not found or epoch mismatch")
			}
			delivery := deliveries[0]
			p, c, err := bridgeCurrent(app, delivery)
			if err != nil {
				return nil, err
			}
			if existing := bridgeForEvent(app, strField(d, "event_id")); existing != nil {
				out := bridgeExported(existing)
				out["next_step"] = "reconcile"
				return out, nil
			}
			col, err := app.FindCollectionByNameOrId("crew_webhook_bridges")
			if err != nil {
				return nil, err
			}
			r := core.NewRecord(col)
			for _, key := range []string{"event_id", "epoch", "config"} {
				r.Set(key, delivery.GetString(key))
			}
			r.Set("delivery", delivery.Id)
			r.Set("task_id", delivery.GetString("task"))
			r.Set("generation", delivery.GetInt("generation"))
			r.Set("event_type", strField(p, "event_type"))
			r.Set("dispatch_mode", "parent_bridge")
			pInstRev, _ := asInt(p["instruction_revision"])
			r.Set("instruction_revision", pInstRev)
			r.Set("destination_version", c.GetInt("destination_version"))
			r.Set("recipient_agent", strField(p, "recipient_agent_id"))
			r.Set("recipient_bot_ref", strField(p, "recipient_bot_ref"))
			pMapRev, _ := asInt(p["mapping_revision"])
			r.Set("mapping_revision", pMapRev)
			r.Set("wake_worker_id", wid)
			r.Set("state", "wake_prepared")
			now := time.Now().UTC()
			r.Set("wake_prepared_at", formatTimeISO(now))
			r.Set("deadline_at", formatTimeISO(now.Add(5*time.Minute)))
			out, err := bridgeSave(app, r, b, actor)
			if err != nil {
				return nil, err
			}
			out["next_step"] = "wake_parent"
			return out, nil
		}

		r, err := whGet(app, "webhook_bridges", strField(b, "id"))
		if err != nil {
			return nil, err
		}
		if err := whCheckRevision(r, b["expected_revision"]); err != nil {
			return nil, err
		}
		delivery, err := whGet(app, "webhook_deliveries", r.GetString("delivery"))
		if err != nil {
			return nil, err
		}
		p, c, err := bridgeCurrent(app, delivery)
		if err != nil {
			return nil, err
		}

		switch action {
		case "webhook.bridge.parent":
			if err := bridgeOnlyKeys(d, []string{"native_handoff", "execution_protocol"}); err != nil {
				return nil, err
			}
			nh, okNH := asBool(d["native_handoff"])
			ep, okEP := asBool(d["execution_protocol"])
			if !okNH || !okEP {
				return nil, badRequestErr("Report actual parent-turn capabilities")
			}
			if r.GetString("parent_received_at") != "" {
				out := bridgeExported(r)
				out["next_step"] = "reconcile"
				return out, nil
			}
			if boolField(bridgeExported(r), "overdue") {
				return nil, bridgeFail("Parent wake deadline expired; reconcile without retrying", "bridge_overdue")
			}
			now := time.Now().UTC()
			r.Set("parent_received_at", formatTimeISO(now))
			r.Set("parent_native_handoff", nh)
			r.Set("parent_execution_protocol", ep)
			r.Set("state", "parent_received")
			next := "stop"
			if ep && nh {
				if strField(p, "event_type") == "task.wake" {
					next = "dispatch_task"
				} else {
					next = "test_complete"
				}
				if strField(p, "event_type") == "webhook.test" && strField(p, "recipient_agent_id") != c.GetString("agent") {
					next = "send_test"
					r.Set("state", "send_prepared")
					r.Set("send_prepared_at", formatTimeISO(now))
					r.Set("deadline_at", formatTimeISO(now.Add(5*time.Minute)))
				}
			}
			out, err := bridgeSave(app, r, b, actor)
			if err != nil {
				return nil, err
			}
			out["next_step"] = next
			return out, nil

		case "webhook.bridge.sent":
			if err := bridgeOnlyKeys(d, []string{"sent", "message_ref"}); err != nil {
				return nil, err
			}
			sent, okSent := asBool(d["sent"])
			msgRef := ""
			if hasKey(d, "message_ref") {
				s, ok := asString(d["message_ref"])
				if !ok || len(s) > 1000 {
					return nil, badRequestErr("Record a real send result without inventing a receipt")
				}
				msgRef = s
			}
			if !okSent || !sent {
				return nil, badRequestErr("Record a real send result without inventing a receipt")
			}
			if strField(p, "event_type") != "webhook.test" || r.GetString("send_prepared_at") == "" {
				return nil, bridgeFail("No diagnostic send was prepared")
			}
			if r.GetString("send_reported_at") == "" {
				r.Set("send_reported_at", nowISO())
				r.Set("message_ref", msgRef)
				return bridgeSave(app, r, b, actor)
			}
			if msgRef != r.GetString("message_ref") {
				return nil, bridgeFail("Conflicting send result")
			}
			return bridgeExported(r), nil

		case "webhook.bridge.ack":
			if err := bridgeOnlyKeys(d, []string{"recipient_agent_id", "automatic"}); err != nil {
				return nil, err
			}
			auto, okAuto := asBool(d["automatic"])
			if !okAuto || !auto {
				return nil, badRequestErr("Acknowledge only from the automatically activated recipient turn")
			}
			if strField(p, "event_type") != "webhook.test" ||
				r.GetString("send_prepared_at") == "" ||
				strField(d, "recipient_agent_id") != r.GetString("recipient_agent") {
				return nil, bridgeFail("Recipient acknowledgment does not match the prepared diagnostic")
			}
			if r.GetString("recipient_received_at") != "" {
				return bridgeExported(r), nil
			}
			if boolField(bridgeExported(r), "overdue") {
				return nil, bridgeFail("Recipient acknowledgment deadline expired; reconcile without retrying", "bridge_overdue")
			}
			r.Set("recipient_received_at", nowISO())
			r.Set("recipient_automatic", true)
			r.Set("state", "recipient_received")
			return bridgeSave(app, r, b, actor)
		}
		return nil, badRequestErr("Unknown bridge operation")
	}, true)
	if err != nil {
		return nil, err
	}
	if !applied && (action == "webhook.bridge.prepare" || action == "webhook.bridge.parent") {
		r, err := whGet(app, "webhook_bridges", strField(result, "id"))
		if err != nil {
			return nil, err
		}
		out := bridgeExported(r)
		out["next_step"] = "reconcile"
		return out, nil
	}
	return result, nil
}
