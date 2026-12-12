package crewruntime

import "testing"

func TestAgentStartupTogglePreservesDispatcherAndOtherRecipients(t *testing.T) {
	a, config, _, _ := webhookFixture(t)
	dispatcher := apiWebhookRecord(t, a, "agents", config.GetString("agent"))
	dm, err := a.app.FindFirstRecordByFilter("crew_webhook_mappings", "agent={:id}", map[string]any{"id": dispatcher.Id})
	if err != nil {
		t.Fatal(err)
	}
	agent := crewWrite(t, a, true, "agent.create", "", 0, map[string]any{
		"name":         "Synthetic agent",
		"instructions": "Keep the synthetic agent's identity.",
	}, 200)
	id := agent["id"].(string)
	enable := map[string]any{"enabled": true, "mapping_revision": 0, "config_revision": config.GetInt("revision"), "bot_ref": "synthetic-new-ref"}
	updated := crewWrite(t, a, true, "webhook.startup.update", id, int(agent["revision"].(float64)), enable, 200)
	if updated["webhook_active"] != true {
		t.Fatal(updated)
	}
	if updated["instructions"] != "Keep the synthetic agent's identity." {
		t.Fatal(updated)
	}
	// Stale mapping revision conflicts.
	crewWrite(t, a, true, "webhook.startup.update", id, int(agent["revision"].(float64)), enable, 409)
	checkWake := func(assignee string, n int) {
		t.Helper()
		task := newTask(t, a, map[string]any{"title": "Synthetic startup check", "assigned_agent": assignee, "readiness": "ready"})
		if got := len(apiWebhookDeliveries(t, a, task["id"].(string))); got != n {
			t.Fatalf("agent %s: got %d wakes, want %d", assignee, got, n)
		}
	}
	checkWake(id, 1)
	crewWrite(t, a, true, "webhook.startup.update", dispatcher.Id, dispatcher.GetInt("revision"), map[string]any{"enabled": false, "mapping_revision": dm.GetInt("revision")}, 200)
	checkWake(dispatcher.Id, 0)
	checkWake(id, 1)
	if got := apiWebhookRecord(t, a, "webhook_configs", config.Id); !got.GetBool("enabled") || got.GetInt("revision") != config.GetInt("revision") {
		t.Fatal("shared configuration was altered")
	}
	dmAfterOff := apiWebhookRecord(t, a, "webhook_mappings", dm.Id)
	if dmAfterOff.GetBool("enabled") || dmAfterOff.GetString("bot_ref") != dm.GetString("bot_ref") {
		t.Fatal("dispatcher mapping bot_ref was altered or still enabled")
	}
	enable["mapping_revision"] = dmAfterOff.GetInt("revision")
	enable["bot_ref"] = dmAfterOff.GetString("bot_ref")
	crewWrite(t, a, true, "webhook.startup.update", dispatcher.Id, dispatcher.GetInt("revision"), enable, 200)
	checkWake(dispatcher.Id, 1)
}

func TestAgentStartupEnableIsAtomic(t *testing.T) {
	a, config, _, _ := webhookFixture(t)
	agent := crewWrite(t, a, true, "agent.create", "", 0, map[string]any{
		"name":         "Synthetic worker",
		"instructions": "Identity stays intact.",
	}, 200)
	id := agent["id"].(string)
	rev := int(agent["revision"].(float64))
	enable := map[string]any{"enabled": true, "mapping_revision": 0, "config_revision": config.GetInt("revision") - 1, "bot_ref": "synthetic-other"}
	crewWrite(t, a, true, "webhook.startup.update", id, rev, enable, 409)
	enable["config_revision"] = config.GetInt("revision")
	enable["bot_ref"] = "synthetic-bot" // The dispatcher's recipient cannot be taken.
	crewWrite(t, a, true, "webhook.startup.update", id, rev, enable, 409)
	r := apiWebhookRecord(t, a, "agents", id)
	if r.GetInt("revision") != rev || r.GetString("instructions") != "Identity stays intact." {
		t.Fatal("failed operation modified agent")
	}
	enable["bot_ref"] = "synthetic-other"
	updated := crewWrite(t, a, true, "webhook.startup.update", id, rev, enable, 200)
	if updated["instructions"] != "Identity stays intact." || updated["webhook_active"] != true {
		t.Fatal(updated)
	}
}
