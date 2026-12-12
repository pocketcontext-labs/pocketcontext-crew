package crewruntime

import (
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const (
	crewSessionLeaseHours = 2
	crewSessionLeaseDur   = crewSessionLeaseHours * time.Hour
	crewAgentMaxBody      = 100000
)

func agentFindByRef(app core.App, ref any) (*core.Record, error) {
	s, ok := asString(ref)
	if !ok || strings.TrimSpace(s) == "" || len(s) > 200 {
		return nil, badRequestErr("agent (ID or exact name) is required")
	}
	if reCrewRecordID.MatchString(s) {
		ids, err := app.FindRecordsByFilter("crew_agents", "id={:id}", "", 1, 0, dbx.Params{"id": s})
		if err == nil && len(ids) > 0 {
			return ids[0], nil
		}
	}
	rows, err := app.FindRecordsByFilter("crew_agents", "name={:name}", "", 2, 0, dbx.Params{"name": s})
	if err != nil || len(rows) == 0 {
		var ci []*core.Record
		if err := app.RecordQuery("crew_agents").
			AndWhere(dbx.NewExp("LOWER([[name]])=LOWER({:name})", dbx.Params{"name": s})).
			Limit(2).
			All(&ci); err == nil && len(ci) > 0 {
			rows = ci
		}
	}
	if len(rows) == 0 {
		return nil, notFoundErr("Agent not found")
	}
	if len(rows) > 1 {
		return nil, badRequestErr("Agent name is ambiguous; use an agent ID")
	}
	return rows[0], nil
}

func agentRevisionEditedBy(row *core.Record) string {
	if reported := strings.TrimSpace(row.GetString("reported_agent")); reported != "" {
		return reported
	}
	actor := row.GetString("actor")
	if strings.HasPrefix(actor, "owner:") {
		return "owner"
	}
	if strings.HasPrefix(actor, "mcp:") {
		return "a connected agent"
	}
	return actor
}

func agentExportRevision(row *core.Record) map[string]any {
	out := row.PublicExport()
	out["edited_by"] = agentRevisionEditedBy(row)
	return out
}

func agentExecutionContext(app core.App, recipientID string) (map[string]any, error) {
	agent, err := app.FindRecordById("crew_agents", recipientID)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"agent_id":           agent.Id,
		"name":               agent.GetString("name"),
		"instructions":       agent.GetString("instructions"),
		"revision":           agent.GetInt("revision"),
		"execution_guidance": "This webhook execution already owns the selected task. Follow the agent's instructions for the work itself. The execution protocol takes precedence for task selection, ownership, renewal and completion. Skip manual chat startup, task selection, task.claim, task.claim_renew and task.release. Use the returned execution proof, execution.renew and the prescribed completion or review step. Keep the owner’s approval requirements; a wake grants no permission for external actions.",
	}, nil
}
