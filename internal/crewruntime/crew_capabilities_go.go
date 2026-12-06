package crewruntime

import (
	_ "embed"
	"encoding/json"
	"net/http"

	"github.com/pocketcontext-labs/pocketcontext-crew/internal/buildinfo"
)

//go:embed capabilities_doc.json
var capabilitiesDocRaw []byte

const crewProtocolVersion = 3

var crewExecutionOperations = []string{
	"webhook.runtime.report",
	"execution.test_ack",
	"webhook.bridge.prepare",
	"webhook.bridge.parent",
	"webhook.bridge.sent",
	"webhook.bridge.ack",
	"execution.begin",
	"execution.renew",
	"execution.dispatched",
	"execution.complete",
	"task.comment",
	"task.update",
	"review.request",
}

func capabilitiesNormalizeEnvelope(b map[string]any) (map[string]any, error) {
	if b == nil {
		return nil, badRequestErr("Expected request object")
	}
	data, ok := asMap(b["data"])
	if !ok || !hasKey(data, "_crew") {
		return b, nil
	}
	compat, ok := asMap(data["_crew"])
	if !ok {
		return nil, apiReasonErr(http.StatusBadRequest, "invalid_envelope", "Invalid compatibility envelope")
	}
	for k := range compat {
		if k != "idempotency_key" && k != "execution" {
			return nil, apiReasonErr(http.StatusBadRequest, "invalid_envelope", "Invalid compatibility envelope")
		}
	}
	for _, key := range []string{"idempotency_key", "execution"} {
		if !hasKey(compat, key) {
			continue
		}
		if existing, exists := b[key]; exists && existing != nil && existing != "" {
			if canonicalJSON(existing) != canonicalJSON(compat[key]) {
				return nil, apiReasonErr(http.StatusBadRequest, "conflicting_envelope", "Conflicting operation metadata")
			}
		}
		b[key] = compat[key]
	}
	copied := make(map[string]any, len(data))
	for k, v := range data {
		if k != "_crew" {
			copied[k] = v
		}
	}
	b["data"] = copied
	return b, nil
}

func capabilitiesDocument() map[string]any {
	var doc map[string]any
	if err := json.Unmarshal(capabilitiesDocRaw, &doc); err != nil {
		panic("invalid capabilities_doc.json: " + err.Error())
	}
	doc["server_version"] = buildinfo.Version
	doc["server_commit"] = buildinfo.Commit
	return doc
}

func capabilitiesFull() map[string]any {
	doc := capabilitiesDocument()
	doc["capabilities_digest"] = canonicalSHA256(doc)
	return doc
}

func capabilitiesDigest() string {
	return strField(capabilitiesFull(), "capabilities_digest")
}

func capabilitiesExecutionSubset(doc map[string]any) map[string]any {
	allOps, _ := asMap(doc["operations"])
	ops := make(map[string]any, len(crewExecutionOperations))
	for _, name := range crewExecutionOperations {
		source, _ := asMap(allOps[name])
		ds, _ := asMap(source["data_schema"])
		srcProps, _ := asMap(ds["properties"])
		props := make(map[string]any, len(srcProps))
		for k, v := range srcProps {
			if k != "_crew" {
				props[k] = v
			}
		}
		op := map[string]any{
			"data":        props,
			"required":    ds["required"],
			"revision":    source["revision"],
			"idempotency": source["idempotency"],
		}
		if ep, ok := source["execution_proof"]; ok && ep != nil && ep != "" {
			op["execution_proof"] = ep
		}
		ops[name] = op
	}
	if beginOp, ok := asMap(ops["execution.begin"]); ok {
		beginOp["returns"] = "Execution record with next_step self_work|handoff|work|reconcile, execution proof {id,worker_id,fence}, task_context, recipient_agent_id, recipient_bot_ref, dispatcher_agent_id. Fresh work/self_work include agent_context {agent_id,name,brief,workflow,revision,execution_guidance}. Follow execution_guidance over manual claim instructions. Handoff and reconcile omit agent_context; replays return reconcile without proof."
	}
	for _, action := range []string{"prepare", "parent", "sent", "ack"} {
		if bridgeOp, ok := asMap(ops["webhook.bridge."+action]); ok {
			bridgeOp["returns"] = "Bridge record (id, revision, stages) with next_step wake_parent|dispatch_task|test_complete|send_test|stop|reconcile."
		}
	}
	we, _ := asMap(doc["write_envelope"])
	compat, _ := asMap(doc["compatibility"])
	return map[string]any{
		"id":                  "crew-capabilities-execution",
		"subset":              "execution",
		"protocol_version":    doc["protocol_version"],
		"server_version":      doc["server_version"],
		"server_commit":       doc["server_commit"],
		"capabilities_digest": doc["capabilities_digest"],
		"operations":          ops,
		"write_envelope":      we["properties"],
		"compatibility": map[string]any{
			"path":   "data._crew",
			"fields": []string{"idempotency_key", "execution"},
			"reason": compat["reason"],
		},
		"limits":       doc["limits"],
		"wake_reasons": doc["wake_reasons"],
		"full":         `crew_read {collection:"capabilities"} lists every operation, collection and result schema.`,
	}
}

func capabilitiesDescribe(selector string) map[string]any {
	doc := capabilitiesFull()
	item := doc
	if selector == "execution" {
		item = capabilitiesExecutionSubset(doc)
	}
	return map[string]any{
		"items":       []any{item},
		"has_more":    false,
		"next_offset": nil,
	}
}
