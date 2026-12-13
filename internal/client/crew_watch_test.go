package client

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConsumeWakeSSEAndDispatch(t *testing.T) {
	var gotAuth, gotLastID, gotTopics string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != watchWakePath {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		gotAuth = r.Header.Get("X-Drop-Wake-Token")
		gotLastID = r.Header.Get("Last-Event-ID")
		gotTopics = r.URL.Query().Get("topics")
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		fmt.Fprint(w, ": connected q1:0\n\n")
		fmt.Fprint(w, "id: q1:1\nevent: wake\ndata: {\"queue_id\":\"q1\",\"seq\":1,\"topic\":\"agent123\"}\n\n")
	}))
	defer srv.Close()

	var events []string
	opts := &watchOptions{
		base:       srv.URL,
		wakeToken:  "pcw1.test.sig",
		topics:     []string{"agent123"},
		streamHTTP: srv.Client(),
		once:       true,
		out:        &bytes.Buffer{},
	}
	nextID, err := consumeWakeSSE(context.Background(), opts, "q1:0", func(name, id, topic string) {
		events = append(events, name+":"+id+":"+topic)
	})
	if err != nil {
		t.Fatalf("consumeWakeSSE: %v", err)
	}
	if gotAuth != "pcw1.test.sig" {
		t.Fatalf("unexpected X-Drop-Wake-Token header: %q", gotAuth)
	}
	if gotLastID != "q1:0" {
		t.Fatalf("unexpected Last-Event-ID header: %q", gotLastID)
	}
	if gotTopics != "agent123" {
		t.Fatalf("unexpected topics query: %q", gotTopics)
	}
	if nextID != "q1:1" {
		t.Fatalf("unexpected nextID: %q", nextID)
	}
	if strings.Join(events, ",") != "connected:q1:0:,wake:q1:1:agent123" {
		t.Fatalf("unexpected events: %v", events)
	}
}

func TestExpandWatchTemplateAndAgyCommand(t *testing.T) {
	opts := &watchOptions{
		base:          "https://mycrew.pocketcontext.store",
		defaultTarget: watchAgentTarget{Runner: "agy", AgyProject: "proj1", AgyMCP: "crew-dev"},
		out:           &bytes.Buffer{},
	}
	runner := newWatchRunner(opts)
	job := watchJob{AgentName: "Build", TaskID: "tsk123", Title: "Ship wake", WakeGeneration: 3}

	cmd, summary := runner.buildCommand(context.Background(), opts.defaultTarget, job)
	if !strings.HasPrefix(summary, "agy --project proj1 --settings ") || !strings.Contains(summary, "mcp(crew-dev/*)") {
		t.Fatalf("unexpected agy summary: %q", summary)
	}
	if len(cmd.Args) < 6 || cmd.Args[0] != "agy" {
		t.Fatalf("unexpected agy args: %v", cmd.Args)
	}

	claudeTarget := watchAgentTarget{Runner: "claude", ClaudeMCP: "crew-dev"}
	claudeCmd, claudeSummary := runner.buildCommand(context.Background(), claudeTarget, job)
	if claudeSummary != "claude -p <prompt> --allowedTools mcp__crew-dev__*" {
		t.Fatalf("unexpected claude summary: %q", claudeSummary)
	}
	if len(claudeCmd.Args) != 5 || claudeCmd.Args[1] != "-p" || claudeCmd.Args[3] != "--allowedTools" {
		t.Fatalf("unexpected claude arg order: %v", claudeCmd.Args)
	}

	codexThreadTarget := watchAgentTarget{Runner: "codex", CodexThread: "01a26e5c-8cf3-7122-b331-de34fc32d5db"}
	codexCmd, codexSummary := runner.buildCommand(context.Background(), codexThreadTarget, job)
	if codexSummary != "codex queue --thread 01a26e5c-8cf3-7122-b331-de34fc32d5db --resume --message <prompt>" {
		t.Fatalf("unexpected codex queue summary: %q", codexSummary)
	}
	if len(codexCmd.Args) != 7 || codexCmd.Args[1] != "queue" || codexCmd.Args[4] != "--resume" {
		t.Fatalf("unexpected codex queue args: %v", codexCmd.Args)
	}

	// Verify AGY ConversationService HTTP dispatch.
	var gotCSRF, gotPath string
	agySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotCSRF = r.Header.Get("x-antigravity-csrf-token")
		gotPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"conversation":{"id":"conv-live-123"}}`)
	}))
	defer agySrv.Close()
	if err := runner.executeAgyConversation(context.Background(), watchAgentTarget{Runner: "agy", AgyModel: "flash"}, job, agySrv.Listener.Addr().String(), "csrf-secret", "proj-1"); err != nil {
		t.Fatalf("executeAgyConversation: %v", err)
	}
	if gotCSRF != "csrf-secret" || gotPath != "/product.v1.ConversationService/CreateConversation" {
		t.Fatalf("unexpected AGY request: path=%q csrf=%q", gotPath, gotCSRF)
	}

	expanded := expandWatchTemplate("echo {{agent}} {{task_id}} {{wake_generation}}", opts, job)
	if expanded != "echo Build tsk123 3" {
		t.Fatalf("unexpected template expansion: %q", expanded)
	}
}

func TestNormalizeWatchURL(t *testing.T) {
	good := map[string]string{
		"https://crew-demo.example.test":  "https://crew-demo.example.test",
		"https://crew-demo.example.test/": "https://crew-demo.example.test",
		"https://Crew.Example.com:8443":   "https://crew.example.com:8443",
		"http://127.0.0.1:8099":                   "http://127.0.0.1:8099",
		"http://localhost:8099/":                  "http://localhost:8099",
	}
	for in, want := range good {
		got, err := normalizeWatchURL(in)
		if err != nil || got != want {
			t.Errorf("normalizeWatchURL(%q) = (%q, %v), want (%q, nil)", in, got, err, want)
		}
	}
	for _, bad := range []string{"http://example.com", "https://example.com/mcp", "https://user:pass@example.com", "ftp://example.com"} {
		if got, err := normalizeWatchURL(bad); err == nil {
			t.Errorf("normalizeWatchURL(%q) unexpectedly succeeded: %q", bad, got)
		}
	}
}
