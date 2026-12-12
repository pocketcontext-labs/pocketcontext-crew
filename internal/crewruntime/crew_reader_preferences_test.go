package crewruntime

import (
	"strings"
	"testing"
)

// Reader preferences on crew_settings (language and instance line), written with settings.update.
func TestReaderPreferencesSetting(t *testing.T) {
	a := newTestApp(t)
	read := a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"settings"}`, 200)
	s := read["items"].([]any)[0].(map[string]any)
	if s["language"] != "" {
		t.Fatal("default reader preferences", s)
	}
	if _, hasRetired := s["agent_tap"]; hasRetired {
		t.Fatal("retired agent_tap still present", s)
	}
	id, rev := s["id"].(string), int(s["revision"].(float64))

	for _, data := range []map[string]any{
		{},
		{"instance_line_visible": "true"},
		{"instance_line_color": 123},
		{"instance_line_color": "red"},
		{"language": "fr"},
		{"language": 1},
		{"agent_tap": map[string]any{"all": "open_agent"}},
	} {
		crewWrite(t, a, false, "settings.update", id, rev, data, 400)
	}

	updated := crewWrite(t, a, false, "settings.update", id, rev, map[string]any{"language": "de"}, 200)
	if updated["language"] != "de" || updated["revision"] != float64(rev+1) {
		t.Fatal("settings.update", updated)
	}
	// Work clients share the operation (an owner-asked language change).
	again := crewWrite(t, a, true, "settings.update", id, rev+1, map[string]any{"language": ""}, 200)
	if again["language"] != "" {
		t.Fatal("language reset failed", again)
	}
	events := eventsOf(t, a, id, "settings.update")
	if len(events) != 2 || !strings.Contains(events[0].GetString("changes"), "language") {
		t.Fatal("settings.update events", len(events))
	}
	doc := capabilitiesItem(t, a, `{"collection":"capabilities"}`)
	op := doc["operations"].(map[string]any)["settings.update"].(map[string]any)
	props := op["data_schema"].(map[string]any)["properties"].(map[string]any)
	if props["language"] == nil {
		t.Fatal("settings.update schema", props)
	}
}

func TestInstanceLineSettings(t *testing.T) {
	a := newTestApp(t)
	read := func() map[string]any {
		return a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"settings"}`, 200)["items"].([]any)[0].(map[string]any)
	}
	s := read()
	if s["instance_line_visible"] != false || s["instance_line_color"] != "" {
		t.Fatal("initial line settings", s)
	}
	id, rev := s["id"].(string), int(s["revision"].(float64))
	crewWrite(t, a, false, "settings.update", id, rev, map[string]any{"instance_line_visible": true, "instance_line_color": "#ABCDEF"}, 200)
	if got := read(); got["instance_line_visible"] != true || got["instance_line_color"] != "#abcdef" {
		t.Fatal("persisted line settings", got)
	}
	crewWrite(t, a, false, "settings.update", id, rev, map[string]any{"instance_line_visible": false}, 409)
	crewWrite(t, a, false, "settings.update", id, rev+1, map[string]any{"instance_line_visible": false}, 200)
	if got := read(); got["instance_line_visible"] != false || got["instance_line_color"] != "#abcdef" {
		t.Fatal("hiding must retain the selected color", got)
	}
}
