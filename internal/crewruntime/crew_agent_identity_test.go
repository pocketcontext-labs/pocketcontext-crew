package crewruntime

import "testing"

func TestAgentUnifiedIdentityRevisionsAndRestore(t *testing.T) {
	a, _, _, _ := webhookFixture(t)

	// 1. Verify retired tables/columns do not exist on freshly migrated DB.
	if _, err := a.app.FindCollectionByNameOrId("crew_session_revisions"); err == nil {
		t.Fatal("crew_session_revisions should be retired")
	}
	agentsCol, err := a.app.FindCollectionByNameOrId("crew_agents")
	if err != nil {
		t.Fatal(err)
	}
	for _, retired := range []string{"brief", "kind", "startup_disabled"} {
		if agentsCol.Fields.GetByName(retired) != nil {
			t.Fatalf("crew_agents still has retired field %q", retired)
		}
	}
	if agentsCol.Fields.GetByName("instructions") == nil {
		t.Fatal("crew_agents missing instructions field")
	}

	// 2. Create agent -> revision 1 snapshot recorded.
	created := crewWrite(t, a, true, "agent.create", "", 0, map[string]any{
		"name":         "Learn",
		"instructions": "You are Learn. Research topics and save durable notes.",
	}, 200)
	id := created["id"].(string)
	if created["instructions"] != "You are Learn. Research topics and save durable notes." {
		t.Fatalf("unexpected instructions: %v", created["instructions"])
	}

	// 3. Read agent by case-insensitive exact name.
	byName := readJSON(t, a, map[string]any{"collection": "agents", "id": "learn"}, 200)
	items := byName["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["id"] != id {
		t.Fatalf("expected lookup by exact name to find %s, got %v", id, items)
	}

	// 4. Update agent -> revision 2 snapshot recorded.
	updated := crewWrite(t, a, true, "agent.update", id, 1, map[string]any{
		"instructions": "You are Learn v2. Always reply in Italian and save notes in English.",
	}, 200)
	if int(updated["revision"].(float64)) != 2 {
		t.Fatalf("expected revision 2, got %v", updated["revision"])
	}

	// 5. Read agent_revisions by parent name -> newest first.
	revsRes := readJSON(t, a, map[string]any{"collection": "agent_revisions", "parent": "Learn"}, 200)
	revs := revsRes["items"].([]any)
	if len(revs) != 2 {
		t.Fatalf("expected 2 revisions, got %d", len(revs))
	}
	rev2 := revs[0].(map[string]any)
	rev1 := revs[1].(map[string]any)
	if int(rev2["revision"].(float64)) != 2 || int(rev1["revision"].(float64)) != 1 {
		t.Fatalf("expected revisions newest-first (2, 1), got %v, %v", rev2["revision"], rev1["revision"])
	}

	// 6. Restore revision 1 -> revision 3 with original instructions.
	restored := crewWrite(t, a, true, "agent.restore", id, 2, map[string]any{
		"revision_id": rev1["id"],
	}, 200)
	if int(restored["revision"].(float64)) != 3 {
		t.Fatalf("expected revision 3, got %v", restored["revision"])
	}
	if restored["instructions"] != "You are Learn. Research topics and save durable notes." {
		t.Fatalf("restore did not bring back revision 1 instructions: %v", restored["instructions"])
	}

	// 7. Execution context returns unified instructions.
	ac, err := agentExecutionContext(a.app, id)
	if err != nil {
		t.Fatal(err)
	}
	if ac["instructions"] != "You are Learn. Research topics and save durable notes." {
		t.Fatalf("unexpected execution agent_context: %v", ac)
	}
}
