package crewruntime

import (
	"testing"
)

func TestStarterSetupCreatesRestoresAndIsIdempotent(t *testing.T) {
	a := newTestApp(t)

	// Agents / MCP clients cannot invoke starter.setup.
	crewWrite(t, a, true, "starter.setup", "", 0, map[string]any{}, 403)
	// Unexpected fields are rejected.
	crewWrite(t, a, false, "starter.setup", "", 0, map[string]any{"extra": true}, 400)

	// First call creates all 5 agents, 5 buckets, and 5 intro notes atomically.
	first := crewWrite(t, a, false, "starter.setup", "", 0, map[string]any{}, 200)
	if len(first["agents"].([]any)) != 5 || len(first["buckets"].([]any)) != 5 || len(first["notes"].([]any)) != 5 {
		t.Fatalf("unexpected first starter.setup counts: %+v", first)
	}

	// Second call is idempotent and does not duplicate agents, buckets, or intro notes.
	second := crewWrite(t, a, false, "starter.setup", "", 0, map[string]any{}, 200)
	if len(second["agents"].([]any)) != 5 || len(second["buckets"].([]any)) != 5 || len(second["notes"].([]any)) != 0 {
		t.Fatalf("unexpected second starter.setup counts: %+v", second)
	}

	// Archiving an agent and its bucket restores both in place without duplicating the intro note.
	buildAgent := first["agents"].([]any)[0].(map[string]any)
	buildBucket := first["buckets"].([]any)[0].(map[string]any)
	crewWrite(t, a, false, "agent.update", buildAgent["id"].(string), int(buildAgent["revision"].(float64)), map[string]any{"archived": true}, 200)
	crewWrite(t, a, false, "bucket.update", buildBucket["id"].(string), int(buildBucket["revision"].(float64)), map[string]any{"archived": true}, 200)

	restored := crewWrite(t, a, false, "starter.setup", "", 0, map[string]any{}, 200)
	if len(restored["notes"].([]any)) != 0 {
		t.Fatalf("expected no duplicate intro notes on restore, got %d", len(restored["notes"].([]any)))
	}
	agents := a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"agents"}`, 200)["items"].([]any)
	buckets := a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"buckets"}`, 200)["items"].([]any)
	notes := a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"notes"}`, 200)["items"].([]any)
	if len(agents) != 5 || len(buckets) != 5 || len(notes) != 5 {
		t.Fatalf("expected 5 agents/buckets/notes after restore, got %d/%d/%d", len(agents), len(buckets), len(notes))
	}
}
