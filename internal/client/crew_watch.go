package client

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
)

const watchWakePath = "/.well-known/drop/wake"

// watchConfig is an optional JSON configuration file for multi-agent setups.
type watchConfig struct {
	URL       string                       `json:"url,omitempty"`
	WakeToken string                       `json:"wake_token,omitempty"`
	Default   watchAgentTarget             `json:"default,omitempty"`
	Agents    map[string]watchAgentTarget  `json:"agents,omitempty"`
}

type watchAgentTarget struct {
	Topic           string `json:"topic,omitempty"`            // opaque agent ID for selective SSE wake routing
	Runner          string `json:"runner,omitempty"`           // agy, claude, codex, exec, tmux
	Cmd             string `json:"cmd,omitempty"`              // shell command template for runner=exec
	Cwd             string `json:"cwd,omitempty"`              // working directory
	AgyProject      string `json:"agy_project,omitempty"`      // --project for agy or projectId for ConversationService
	AgyConversation string `json:"agy_conversation,omitempty"` // --resume <id> for persistent agy CLI
	AgyMode         string `json:"agy_mode,omitempty"`         // auto, accept-edits, plan (optional)
	AgyModel        string `json:"agy_model,omitempty"`        // model alias/ID for ConversationService (default flash)
	AgyLSAddress    string `json:"agy_ls_address,omitempty"`   // running agy --remote-control LS host:port for live browser visibility
	AgyCSRFToken    string `json:"agy_csrf_token,omitempty"`   // CSRF token for ConversationService
	AgyMCP          string `json:"agy_mcp,omitempty"`          // MCP server name to allow in headless agy (e.g. crew-dev)
	AgyAllowAll     bool   `json:"agy_allow_all,omitempty"`    // pass --dangerously-skip-permissions to agy
	ClaudeMCP       string `json:"claude_mcp,omitempty"`       // MCP server name to allow in headless claude (e.g. crew-dev)
	ClaudeAllowAll  bool   `json:"claude_allow_all,omitempty"` // pass --dangerously-skip-permissions to claude
	CodexThread     string `json:"codex_thread,omitempty"`     // persistent Codex app-server thread UUID or name (uses `codex queue --resume`)
	CodexApprove    bool   `json:"codex_approve,omitempty"`    // pass --approve-for-me to codex exec
	MCPServer       string `json:"mcp_server,omitempty"`       // optional MCP server name hint for prompt + headless allowlists
	TmuxTarget      string `json:"tmux_target,omitempty"`      // tmux target pane for runner=tmux (e.g. claude --remote-control pane)
}

type watchOptions struct {
	base            string
	db              string
	wakeToken       string
	apiClient       *Client
	streamHTTP      *http.Client
	topics          []string
	topicToAgent    map[string]string // opaque topic (agent ID) -> configured agent name
	agentsFilter    map[string]bool
	defaultTarget   watchAgentTarget
	agentTargets    map[string]watchAgentTarget
	dryRun          bool
	noInitialSync   bool
	once            bool
	out             io.Writer
}

type watchTask struct {
	ID             string
	Title          string
	AssignedAgent  string
	Status         string
	Readiness      string
	WakeGeneration int
	ClaimState     string
}

type watchJob struct {
	AgentName      string
	TaskID         string
	Title          string
	WakeGeneration int
	DoorbellOnly   bool
	EventSeq       string
}

func runWatchLocal(p *appserver.Project, a *args) error {
	c, err := New(p)
	if err != nil {
		return err
	}
	opts, err := buildWatchOptions(a, c.Base, p.DB, c)
	if err != nil {
		return err
	}
	if opts.wakeToken == "" {
		raw, err := c.Must("POST", "/api/crew/wake-token", map[string]any{})
		if err != nil {
			return fmt.Errorf("minting wake token: %w", err)
		}
		tok, _ := dig(raw, "token").(string)
		if tok == "" {
			return fail(1, "server returned no wake token")
		}
		opts.wakeToken = tok
	}
	// Copy client transport with Timeout=0 for long-lived SSE streaming.
	streamClient := *c.http
	streamClient.Timeout = 0
	opts.streamHTTP = &streamClient
	return runWatchLoop(opts)
}

// normalizeWatchURL accepts either a public https:// Crew origin (Drop or
// hosted) or a loopback http://127.0.0.1:PORT / http://localhost:PORT origin.
func normalizeWatchURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "http://") {
		return normalizeURL(trimmed)
	}
	bad := fail(2, "--url for watch must be https://HOST or http://127.0.0.1:PORT")
	u, err := url.Parse(trimmed)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.Opaque != "" {
		return "", bad
	}
	if u.Path != "" && u.Path != "/" {
		return "", bad
	}
	host := strings.ToLower(u.Hostname())
	if port := u.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 || strconv.Itoa(n) != port {
			return "", bad
		}
		return "https://" + host + ":" + port, nil
	}
	return "https://" + host, nil
}

func runWatchRemote(base string, a *args) error {
	var apiClient *Client
	if strings.HasPrefix(base, "http://") {
		if _, err := loadSession(base); err == nil {
			if c, err := NewRemote(base); err == nil {
				apiClient = c
			}
		}
	}
	opts, err := buildWatchOptions(a, base, "", apiClient)
	if err != nil {
		return err
	}
	if opts.wakeToken == "" && apiClient != nil {
		raw, err := apiClient.Must("POST", "/api/crew/wake-token", map[string]any{})
		if err == nil {
			opts.wakeToken, _ = dig(raw, "token").(string)
		}
	}
	if opts.wakeToken == "" {
		return fail(2, "watch with --url needs --wake-token TOKEN (or POCKETCONTEXT_WAKE_TOKEN / config wake_token), copied from Crew → Connect")
	}
	opts.streamHTTP = &http.Client{
		Timeout:       0,
		CheckRedirect: noRedirect,
	}
	return runWatchLoop(opts)
}

func buildWatchOptions(a *args, base, db string, apiClient *Client) (*watchOptions, error) {
	if err := a.need(0, "watch [--db PATH | --url URL] [--wake-token TOKEN] [--config FILE] [--agent NAME]... [--runner agy|claude|codex|exec|tmux] [--cmd CMD] [--cwd DIR] [--agy-project PROJ] [--agy-conversation ID] [--agy-mode auto] [--tmux-target PANE] [--dry-run]"); err != nil {
		return nil, err
	}
	var cfg watchConfig
	if cfgPath := a.flags["config"]; cfgPath != "" {
		raw, err := os.ReadFile(cfgPath)
		if err != nil {
			return nil, fail(2, "reading --config %s: %v", cfgPath, err)
		}
		if err := json.Unmarshal(raw, &cfg); err != nil {
			return nil, fail(2, "parsing --config %s: %v", cfgPath, err)
		}
	}
	if base == "" && cfg.URL != "" {
		var err error
		base, err = normalizeWatchURL(cfg.URL)
		if err != nil {
			return nil, err
		}
	}
	token := strings.TrimSpace(a.flags["wake-token"])
	if token == "" {
		token = strings.TrimSpace(os.Getenv("POCKETCONTEXT_WAKE_TOKEN"))
	}
	if token == "" {
		token = strings.TrimSpace(cfg.WakeToken)
	}

	def := cfg.Default
	if v := strings.TrimSpace(a.flags["runner"]); v != "" {
		def.Runner = v
	}
	if v := strings.TrimSpace(a.flags["cmd"]); v != "" {
		def.Cmd = v
		if def.Runner == "" {
			def.Runner = "exec"
		}
	}
	if v := strings.TrimSpace(a.flags["cwd"]); v != "" {
		def.Cwd = v
	}
	if v := strings.TrimSpace(a.flags["agy-project"]); v != "" {
		def.AgyProject = v
	}
	if v := strings.TrimSpace(a.flags["agy-conversation"]); v != "" {
		def.AgyConversation = v
	}
	if v := strings.TrimSpace(a.flags["agy-mode"]); v != "" {
		def.AgyMode = v
	}
	if v := strings.TrimSpace(a.flags["agy-model"]); v != "" {
		def.AgyModel = v
	}
	if v := strings.TrimSpace(a.flags["agy-ls"]); v != "" {
		def.AgyLSAddress = v
	}
	if v := strings.TrimSpace(a.flags["agy-csrf"]); v != "" {
		def.AgyCSRFToken = v
	}
	if v := strings.TrimSpace(a.flags["codex-thread"]); v != "" {
		def.CodexThread = v
	}
	if v := strings.TrimSpace(a.flags["mcp-server"]); v != "" {
		def.MCPServer = v
	}
	if v := strings.TrimSpace(a.flags["agy-mcp"]); v != "" {
		def.AgyMCP = v
	}
	if def.AgyMCP == "" && def.MCPServer != "" {
		def.AgyMCP = def.MCPServer
	}
	if a.bools["agy-allow-all"] {
		def.AgyAllowAll = true
	}
	if v := strings.TrimSpace(a.flags["claude-mcp"]); v != "" {
		def.ClaudeMCP = v
	}
	if def.ClaudeMCP == "" && def.MCPServer != "" {
		def.ClaudeMCP = def.MCPServer
	}
	if a.bools["claude-allow-all"] {
		def.ClaudeAllowAll = true
	}
	if a.bools["codex-approve"] {
		def.CodexApprove = true
	}
	if v := strings.TrimSpace(a.flags["tmux-target"]); v != "" {
		def.TmuxTarget = v
		if def.Runner == "" {
			def.Runner = "tmux"
		}
	}
	if def.Runner == "" {
		def.Runner = "agy"
	}
	if err := validateWatchTarget(def); err != nil {
		return nil, err
	}

	targets := map[string]watchAgentTarget{}
	topicToAgent := map[string]string{}
	topicSet := map[string]bool{}
	var topics []string
	addTopic := func(t string) {
		t = strings.TrimSpace(t)
		if t == "" || topicSet[t] {
			return
		}
		topicSet[t] = true
		topics = append(topics, t)
	}
	for _, raw := range a.lists["topic"] {
		for _, part := range strings.Split(raw, ",") {
			addTopic(part)
		}
	}
	for name, t := range cfg.Agents {
		merged := mergeWatchTarget(def, t)
		if err := validateWatchTarget(merged); err != nil {
			return nil, fmt.Errorf("config agents.%s: %w", name, err)
		}
		cleanName := strings.TrimSpace(name)
		targets[strings.ToLower(cleanName)] = merged
		if merged.Topic != "" {
			addTopic(merged.Topic)
			topicToAgent[merged.Topic] = cleanName
		}
	}

	filter := map[string]bool{}
	var filterNames []string
	for _, name := range a.lists["agent"] {
		clean := strings.TrimSpace(name)
		if clean != "" {
			filter[strings.ToLower(clean)] = true
			filterNames = append(filterNames, clean)
		}
	}
	if len(topics) == 1 && len(filterNames) == 1 {
		if _, exists := topicToAgent[topics[0]]; !exists {
			topicToAgent[topics[0]] = filterNames[0]
		}
	}

	return &watchOptions{
		base:          strings.TrimRight(base, "/"),
		db:            db,
		wakeToken:     token,
		apiClient:     apiClient,
		topics:        topics,
		topicToAgent:  topicToAgent,
		agentsFilter:  filter,
		defaultTarget: def,
		agentTargets:  targets,
		dryRun:        a.bools["dry-run"],
		noInitialSync: a.bools["no-initial-sync"],
		once:          a.bools["once"],
		out:           os.Stdout,
	}, nil
}

func mergeWatchTarget(base, override watchAgentTarget) watchAgentTarget {
	out := base
	if override.Topic != "" {
		out.Topic = override.Topic
	}
	if override.Runner != "" {
		out.Runner = override.Runner
	}
	if override.Cmd != "" {
		out.Cmd = override.Cmd
	}
	if override.Cwd != "" {
		out.Cwd = override.Cwd
	}
	if override.AgyProject != "" {
		out.AgyProject = override.AgyProject
	}
	if override.AgyConversation != "" {
		out.AgyConversation = override.AgyConversation
	}
	if override.AgyMode != "" {
		out.AgyMode = override.AgyMode
	}
	if override.AgyModel != "" {
		out.AgyModel = override.AgyModel
	}
	if override.AgyLSAddress != "" {
		out.AgyLSAddress = override.AgyLSAddress
	}
	if override.AgyCSRFToken != "" {
		out.AgyCSRFToken = override.AgyCSRFToken
	}
	if override.CodexThread != "" {
		out.CodexThread = override.CodexThread
	}
	if override.AgyMCP != "" {
		out.AgyMCP = override.AgyMCP
	}
	if override.AgyAllowAll {
		out.AgyAllowAll = true
	}
	if override.ClaudeMCP != "" {
		out.ClaudeMCP = override.ClaudeMCP
	}
	if override.ClaudeAllowAll {
		out.ClaudeAllowAll = true
	}
	if override.CodexApprove {
		out.CodexApprove = true
	}
	if override.MCPServer != "" {
		out.MCPServer = override.MCPServer
	}
	if override.TmuxTarget != "" {
		out.TmuxTarget = override.TmuxTarget
	}
	return out
}

func validateWatchTarget(t watchAgentTarget) error {
	switch t.Runner {
	case "agy", "claude", "codex":
		return nil
	case "exec":
		if strings.TrimSpace(t.Cmd) == "" {
			return fail(2, "--runner exec requires --cmd COMMAND")
		}
		return nil
	case "tmux":
		if strings.TrimSpace(t.TmuxTarget) == "" {
			return fail(2, "--runner tmux requires --tmux-target PANE")
		}
		return nil
	default:
		return fail(2, "unknown --runner %q (use agy, claude, codex, exec or tmux)", t.Runner)
	}
}

type watchRunner struct {
	opts *watchOptions

	mu      sync.Mutex
	seen    map[string]int // taskID -> highest dispatched wake_generation
	queues  map[string]chan watchJob
	workers sync.WaitGroup
}

func newWatchRunner(opts *watchOptions) *watchRunner {
	return &watchRunner{
		opts:   opts,
		seen:   map[string]int{},
		queues: map[string]chan watchJob{},
	}
}

func (w *watchRunner) logf(format string, args ...any) {
	ts := time.Now().Format("15:04:05")
	fmt.Fprintf(w.opts.out, "[%s] %s\n", ts, fmt.Sprintf(format, args...))
}

func (w *watchRunner) enqueue(ctx context.Context, job watchJob) {
	key := strings.ToLower(strings.TrimSpace(job.AgentName))
	if key == "" {
		key = "_default"
	}
	w.mu.Lock()
	ch, ok := w.queues[key]
	if !ok {
		ch = make(chan watchJob, 64)
		w.queues[key] = ch
		w.workers.Add(1)
		go func(agentKey string, queue chan watchJob) {
			defer w.workers.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case item, open := <-queue:
					if !open {
						return
					}
					w.execute(ctx, item)
				}
			}
		}(key, ch)
	}
	w.mu.Unlock()
	select {
	case ch <- job:
	default:
		w.logf("queue full for agent %q; dropping duplicate wake for %s", key, job.TaskID)
	}
}

func (w *watchRunner) targetFor(agentName string) watchAgentTarget {
	key := strings.ToLower(strings.TrimSpace(agentName))
	if t, ok := w.opts.agentTargets[key]; ok {
		return t
	}
	return w.opts.defaultTarget
}

func (w *watchRunner) allowedAgent(agentName string) bool {
	if len(w.opts.agentsFilter) == 0 {
		return true
	}
	return w.opts.agentsFilter[strings.ToLower(strings.TrimSpace(agentName))]
}

func (w *watchRunner) syncAndDispatch(ctx context.Context, reason, eventID, topic string) {
	if w.opts.apiClient == nil {
		// Pure doorbell mode: route directly by opaque topic -> agent target
		// when available so multi-agent watchers wake ONLY the matching harness.
		if topic != "" {
			if mappedAgent, ok := w.opts.topicToAgent[topic]; ok {
				w.enqueue(ctx, watchJob{
					AgentName:    mappedAgent,
					DoorbellOnly: true,
					EventSeq:     eventID,
				})
				return
			}
			// If this watcher is configured with explicit topic bindings and
			// receives an unmapped topic, ignore it cleanly.
			if len(w.opts.topicToAgent) > 0 {
				w.logf("ignoring unmapped wake topic %q (%s)", topic, eventID)
				return
			}
		}
		// Broadcast wake or resync: dispatch each configured agent target once.
		if len(w.opts.topicToAgent) > 0 {
			dispatched := map[string]bool{}
			for _, name := range w.opts.topicToAgent {
				if dispatched[name] {
					continue
				}
				dispatched[name] = true
				w.enqueue(ctx, watchJob{
					AgentName:    name,
					DoorbellOnly: true,
					EventSeq:     eventID,
				})
			}
			return
		}
		agent := ""
		if len(w.opts.agentsFilter) == 1 {
			for k := range w.opts.agentsFilter {
				agent = k
			}
		}
		w.enqueue(ctx, watchJob{
			AgentName:    agent,
			DoorbellOnly: true,
			EventSeq:     eventID,
		})
		return
	}

	agents, err := w.fetchAgentNames()
	if err != nil {
		w.logf("sync (%s): could not read agents: %v", reason, err)
		return
	}
	tasks, err := w.fetchReadyTasks()
	if err != nil {
		w.logf("sync (%s): could not read tasks: %v", reason, err)
		return
	}
	dispatched := 0
	for _, task := range tasks {
		if task.Status != "todo" && task.Status != "in_progress" {
			continue
		}
		if task.ClaimState == "live" {
			continue
		}
		agentName := agents[task.AssignedAgent]
		if agentName == "" {
			agentName = task.AssignedAgent
		}
		if agentName == "" || !w.allowedAgent(agentName) {
			continue
		}
		w.mu.Lock()
		prevGen, seen := w.seen[task.ID]
		if seen && prevGen >= task.WakeGeneration {
			w.mu.Unlock()
			continue
		}
		w.seen[task.ID] = task.WakeGeneration
		w.mu.Unlock()

		dispatched++
		w.logf("dispatch (%s): agent=%s task=%s gen=%d title=%q", reason, agentName, task.ID, task.WakeGeneration, task.Title)
		w.enqueue(ctx, watchJob{
			AgentName:      agentName,
			TaskID:         task.ID,
			Title:          task.Title,
			WakeGeneration: task.WakeGeneration,
			EventSeq:       eventID,
		})
	}
	if dispatched == 0 && reason != "initial" {
		w.logf("wake (%s %s): no new unclaimed Ready tasks matching filter", reason, eventID)
	}
}

func (w *watchRunner) fetchAgentNames() (map[string]string, error) {
	raw, err := w.opts.apiClient.Must("POST", "/api/crew/read", map[string]any{
		"collection": "agents",
		"fields":     []string{"name"},
		"limit":      100,
	})
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	items, _ := dig(raw, "items").([]any)
	for _, entry := range items {
		m, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		id, _ := m["id"].(string)
		name, _ := m["name"].(string)
		if id != "" && name != "" {
			names[id] = name
		}
	}
	return names, nil
}

func (w *watchRunner) fetchReadyTasks() ([]watchTask, error) {
	raw, err := w.opts.apiClient.Must("POST", "/api/crew/read", map[string]any{
		"collection": "tasks",
		"readiness":  "ready",
		"fields":     []string{"title", "assigned_agent", "status", "readiness", "wake_generation", "claim_state"},
		"limit":      100,
	})
	if err != nil {
		return nil, err
	}
	var out []watchTask
	items, _ := dig(raw, "items").([]any)
	for _, entry := range items {
		m, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		gen := 0
		switch v := m["wake_generation"].(type) {
		case json.Number:
			if n, err := v.Int64(); err == nil {
				gen = int(n)
			}
		case float64:
			gen = int(v)
		}
		out = append(out, watchTask{
			ID:             stringField(m, "id"),
			Title:          stringField(m, "title"),
			AssignedAgent:  stringField(m, "assigned_agent"),
			Status:         stringField(m, "status"),
			Readiness:      stringField(m, "readiness"),
			WakeGeneration: gen,
			ClaimState:     stringField(m, "claim_state"),
		})
	}
	return out, nil
}

func stringField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}

func (w *watchRunner) buildPrompt(target watchAgentTarget, job watchJob) string {
	mcpHint := ""
	srv := target.MCPServer
	if srv == "" {
		switch target.Runner {
		case "agy":
			srv = target.AgyMCP
		case "claude":
			srv = target.ClaudeMCP
		}
	}
	if srv != "" {
		mcpHint = fmt.Sprintf("Use ONLY the %q MCP server (do not use any other Crew MCP server). ", srv)
	}
	if job.DoorbellOnly {
		taskFilter := `{"collection":"tasks","readiness":"ready","status":["todo","in_progress"],"claim_state":"","fields":["title","description","assigned_agent","status","readiness","draft","draft_options"],"limit":10}`
		if job.AgentName != "" {
			taskFilter = fmt.Sprintf(`{"collection":"tasks","assigned_agent":%q,"readiness":"ready","status":["todo","in_progress"],"claim_state":"","fields":["title","description","assigned_agent","status","readiness","draft","draft_options"],"limit":10}`, job.AgentName)
		}
		return mcpHint + fmt.Sprintf(
			`First call crew_read %s. If no unclaimed Ready tasks are returned, stop immediately. Otherwise pick the task, read its assigned agent identity with crew_read {"collection":"agents","id":"<assigned_agent>"}, its bucket with crew_read {"collection":"buckets","responsible_agent":"<assigned_agent>"}, and any reviews with crew_read {"collection":"reviews","parent":"<task_id>","limit":5}. `+
				`Check the most recent review status: `+
				`(1) If the latest review is "approved": do NOT submit a new review; read its option_decisions and decision_note, save durable learnings or owner preferences as a note in the agent's bucket (create/update a note), leave a short task.comment noting what you learned, and update the task to readiness "on_hold" with waiting_reason "Approved — feedback recorded; awaiting owner action" (never mark done unless explicitly instructed). `+
				`(2) If the latest review is "rejected": do NOT submit a new review; read its option_decisions and decision_note, save what to avoid as a note in the agent's bucket, leave a short task.comment, and update the task to readiness "on_hold" with waiting_reason "Rejected — feedback recorded". `+
				`(3) Otherwise (no review yet, or latest review is "changes_requested"): adopt the agent role, claim the task (task.claim), execute it (incorporating any requested changes), save the result in draft (or draft_options if multiple options were requested), submit for human review (review.request), and release your claim (task.release).`,
			taskFilter,
		)
	}
	base := mcpHint + fmt.Sprintf(
		"Work as %s on PocketContext Crew task %s (%q). Read your agent instructions, your bucket, the task, and any prior reviews from Crew. If the latest review is approved or rejected, record durable learnings from option_decisions/decision_note in your bucket notes, comment briefly, and set the task on_hold without submitting a duplicate review. Otherwise claim the task (task.claim), execute it, submit for human review (review.request), and release your claim (task.release).",
		job.AgentName, job.TaskID, job.Title,
	)
	if w.opts.db != "" {
		bin, _ := os.Executable()
		if bin == "" {
			bin = "pocketcontext-crew"
		}
		base += fmt.Sprintf(" Use `%s --db %s read|write` (or your configured Crew MCP connection) to interact with Crew.", bin, w.opts.db)
	}
	return base
}

func (w *watchRunner) buildCommand(ctx context.Context, target watchAgentTarget, job watchJob) (*exec.Cmd, string) {
	prompt := w.buildPrompt(target, job)
	var cmd *exec.Cmd
	var summary string

	switch target.Runner {
	case "agy":
		args := []string{}
		if target.AgyConversation != "" {
			args = append(args, "--resume", target.AgyConversation)
		} else if target.AgyProject != "" {
			args = append(args, "--project", target.AgyProject)
		}
		if target.AgyMode != "" {
			args = append(args, "--mode", target.AgyMode)
		}
		if target.AgyAllowAll {
			args = append(args, "--dangerously-skip-permissions")
		} else if target.AgyMCP != "" {
			allowJSON, _ := json.Marshal(map[string]any{
				"permissions": map[string]any{
					"allow": []string{
						"mcp(" + target.AgyMCP + "/*)",
						"mcp(" + target.AgyMCP + ")",
					},
				},
			})
			args = append(args, "--settings", string(allowJSON))
		}
		args = append(args, "-p", prompt)
		cmd = exec.CommandContext(ctx, "agy", args...)
		summary = "agy " + strings.Join(args[:len(args)-1], " ") + " <prompt>"

	case "claude":
		// Put -p <prompt> before variadic --allowedTools so Claude Code never
		// consumes the prompt as an additional tool name.
		args := []string{"-p", prompt}
		if target.ClaudeAllowAll {
			args = append(args, "--dangerously-skip-permissions")
		} else if target.ClaudeMCP != "" {
			args = append(args, "--allowedTools", "mcp__"+target.ClaudeMCP+"__*")
		}
		cmd = exec.CommandContext(ctx, "claude", args...)
		if target.ClaudeAllowAll {
			summary = "claude -p <prompt> --dangerously-skip-permissions"
		} else if target.ClaudeMCP != "" {
			summary = "claude -p <prompt> --allowedTools mcp__" + target.ClaudeMCP + "__*"
		} else {
			summary = "claude -p <prompt>"
		}

	case "codex":
		if target.CodexThread != "" {
			args := []string{"queue", "--thread", target.CodexThread, "--resume", "--message", prompt}
			cmd = exec.CommandContext(ctx, "codex", args...)
			summary = fmt.Sprintf("codex queue --thread %s --resume --message <prompt>", target.CodexThread)
		} else {
			args := []string{"exec"}
			if target.CodexApprove {
				args = append(args, "--approve-for-me")
			}
			args = append(args, prompt)
			cmd = exec.CommandContext(ctx, "codex", args...)
			summary = "codex " + strings.Join(args[:len(args)-1], " ") + " <prompt>"
		}

	case "tmux":
		nudge := prompt
		args := []string{"send-keys", "-t", target.TmuxTarget, "-l", nudge}
		cmd = exec.CommandContext(ctx, "tmux", args...)
		summary = fmt.Sprintf("tmux send-keys -t %s <prompt>", target.TmuxTarget)

	case "exec":
		expanded := expandWatchTemplate(target.Cmd, w.opts, job)
		if runtime.GOOS == "windows" {
			cmd = exec.CommandContext(ctx, "cmd", "/C", expanded)
		} else {
			cmd = exec.CommandContext(ctx, "sh", "-c", expanded)
		}
		summary = expanded
	}

	if target.Cwd != "" {
		cmd.Dir = target.Cwd
	}
	cmd.Env = append(os.Environ(),
		"CREW_URL="+w.opts.base,
		"CREW_DB="+w.opts.db,
		"CREW_AGENT="+job.AgentName,
		"CREW_TASK_ID="+job.TaskID,
		"CREW_TASK_TITLE="+job.Title,
		fmt.Sprintf("CREW_WAKE_GENERATION=%d", job.WakeGeneration),
		"CREW_WAKE_EVENT="+job.EventSeq,
	)
	return cmd, summary
}

func expandWatchTemplate(tpl string, opts *watchOptions, job watchJob) string {
	r := strings.NewReplacer(
		"{{task_id}}", job.TaskID,
		"{{agent}}", job.AgentName,
		"{{title}}", job.Title,
		"{{wake_generation}}", fmt.Sprintf("%d", job.WakeGeneration),
		"{{url}}", opts.base,
		"{{db}}", opts.db,
	)
	return r.Replace(tpl)
}

func (w *watchRunner) agyLiveEndpoint(target watchAgentTarget) (addr, csrf, projectID string) {
	addr = strings.TrimSpace(target.AgyLSAddress)
	if addr == "" {
		addr = strings.TrimSpace(os.Getenv("ANTIGRAVITY_LS_ADDRESS"))
	}
	csrf = strings.TrimSpace(target.AgyCSRFToken)
	if csrf == "" {
		csrf = strings.TrimSpace(os.Getenv("ANTIGRAVITY_CSRF_TOKEN"))
	}
	projectID = strings.TrimSpace(target.AgyProject)
	if projectID == "" {
		projectID = strings.TrimSpace(os.Getenv("ANTIGRAVITY_PROJECT_ID"))
	}
	return addr, csrf, projectID
}

func (w *watchRunner) executeAgyConversation(ctx context.Context, target watchAgentTarget, job watchJob, addr, csrf, projectID string) error {
	prompt := w.buildPrompt(target, job)
	title := "Crew Wake"
	if job.AgentName != "" && job.Title != "" {
		title = fmt.Sprintf("Crew [%s]: %s", job.AgentName, job.Title)
	} else if job.AgentName != "" {
		title = fmt.Sprintf("Crew [%s]", job.AgentName)
	} else if job.Title != "" {
		title = fmt.Sprintf("Crew: %s", job.Title)
	}
	body := map[string]any{
		"title":  title,
		"tags":   []string{"crew-watch"},
		"prompt": []map[string]string{{"text": prompt}},
	}
	if projectID != "" {
		body["projectId"] = projectID
	}
	if target.AgyModel != "" {
		body["model"] = target.AgyModel
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	endpoint := "http://" + strings.TrimPrefix(strings.TrimPrefix(addr, "http://"), "https://") + "/product.v1.ConversationService/CreateConversation"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connect-Protocol-Version", "1")
	req.Header.Set("x-antigravity-csrf-token", csrf)
	httpClient := &http.Client{Timeout: 15 * time.Second}
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("ConversationService HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	var parsed struct {
		Conversation struct {
			ID string `json:"id"`
		} `json:"conversation"`
	}
	_ = json.Unmarshal(respBody, &parsed)
	if parsed.Conversation.ID != "" {
		w.logf("created live AGY conversation %s (%q)", parsed.Conversation.ID, title)
	}
	return nil
}

func (w *watchRunner) execute(ctx context.Context, job watchJob) {
	target := w.targetFor(job.AgentName)
	if target.Runner == "agy" && target.AgyConversation == "" {
		if addr, csrf, projectID := w.agyLiveEndpoint(target); addr != "" && csrf != "" {
			if w.opts.dryRun {
				w.logf("[dry-run] would create live AGY conversation on %s (project=%s)", addr, projectID)
				return
			}
			start := time.Now()
			w.logf("creating live AGY conversation on %s (agent=%s)", addr, job.AgentName)
			if err := w.executeAgyConversation(ctx, target, job, addr, csrf, projectID); err != nil {
				w.logf("runner failed (agy ConversationService, %s): %v", time.Since(start).Round(100*time.Millisecond), err)
				return
			}
			w.logf("runner dispatched (agy ConversationService, %s)", time.Since(start).Round(100*time.Millisecond))
			return
		}
	}
	cmd, summary := w.buildCommand(ctx, target, job)
	if w.opts.dryRun {
		w.logf("[dry-run] would run (%s): %s", target.Runner, summary)
		return
	}
	start := time.Now()
	w.logf("running (%s): %s", target.Runner, summary)
	cmd.Stdout = w.opts.out
	cmd.Stderr = os.Stderr
	err := cmd.Run()
	if err == nil && target.Runner == "tmux" {
		// Brief settle pause so interactive TUIs (e.g. claude --remote-control)
		// finish pasting literal keys before receiving Enter.
		select {
		case <-ctx.Done():
			return
		case <-time.After(300 * time.Millisecond):
		}
		_ = exec.CommandContext(ctx, "tmux", "send-keys", "-t", target.TmuxTarget, "Enter").Run()
	}
	elapsed := time.Since(start).Round(100 * time.Millisecond)
	if err != nil {
		w.logf("runner failed (%s, %s): %v", target.Runner, elapsed, err)
		return
	}
	w.logf("runner finished (%s, %s)", target.Runner, elapsed)
}

func runWatchLoop(opts *watchOptions) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	runner := newWatchRunner(opts)
	defer runner.workers.Wait()

	runner.logf("watching %s%s (runner=%s, dry_run=%v)", opts.base, watchWakePath, opts.defaultTarget.Runner, opts.dryRun)
	if opts.db != "" {
		runner.logf("local db: %s", filepath.Clean(opts.db))
	}
	if !opts.noInitialSync && opts.apiClient != nil {
		runner.syncAndDispatch(ctx, "initial", "", "")
	}

	var lastEventID string
	backoff := 500 * time.Millisecond

	for {
		if ctx.Err() != nil {
			runner.logf("stopping watcher")
			return nil
		}
		connectedAt := time.Now()
		nextID, err := consumeWakeSSE(ctx, opts, lastEventID, func(eventName, id, topic string) {
			if id != "" {
				lastEventID = id
			}
			switch eventName {
			case "connected":
				if len(opts.topics) > 0 {
					runner.logf("SSE connected (%s, topics=%s) — waiting silently for Ready tasks", id, strings.Join(opts.topics, ","))
				} else {
					runner.logf("SSE connected (%s) — waiting silently for Ready tasks", id)
				}
			case "wake":
				if topic != "" {
					runner.logf("doorbell wake received (%s, topic=%s)", id, topic)
				} else {
					runner.logf("doorbell wake received (%s)", id)
				}
				runner.syncAndDispatch(ctx, "wake", id, topic)
			case "resync":
				runner.logf("resync requested (%s) — running single catch-up read", id)
				runner.syncAndDispatch(ctx, "resync", id, "")
			}
		})
		if nextID != "" {
			lastEventID = nextID
		}
		if ctx.Err() != nil {
			runner.logf("stopping watcher")
			return nil
		}
		if opts.once && err == nil {
			return nil
		}
		if time.Since(connectedAt) >= 30*time.Second {
			backoff = 500 * time.Millisecond
		}
		runner.logf("SSE disconnected (%v); reconnecting in %s", err, backoff)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(backoff):
		}
		if backoff < 15*time.Second {
			backoff *= 2
			if backoff > 15*time.Second {
				backoff = 15 * time.Second
			}
		}
	}
}

func consumeWakeSSE(ctx context.Context, opts *watchOptions, lastEventID string, onEvent func(eventName, id, topic string)) (string, error) {
	endpoint := opts.base + watchWakePath
	if len(opts.topics) > 0 {
		endpoint += "?topics=" + url.QueryEscape(strings.Join(opts.topics, ","))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return lastEventID, err
	}
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("X-Drop-Wake-Token", opts.wakeToken)
	req.Header.Set("Cache-Control", "no-cache")
	if lastEventID != "" {
		req.Header.Set("Last-Event-ID", lastEventID)
	}
	resp, err := opts.streamHTTP.Do(req)
	if err != nil {
		return lastEventID, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return lastEventID, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 4096), 64*1024)
	var curID, curEvent string
	var dataBuf strings.Builder
	var hasData bool

	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if hasData || curEvent != "" {
				name := curEvent
				if name == "" {
					name = "message"
				}
				if curID != "" {
					lastEventID = curID
				}
				topic := ""
				if dataBuf.Len() > 0 {
					var parsed struct {
						Topic string `json:"topic"`
					}
					if json.Unmarshal([]byte(dataBuf.String()), &parsed) == nil {
						topic = strings.TrimSpace(parsed.Topic)
					}
				}
				onEvent(name, curID, topic)
				if opts.once && (name == "wake" || name == "resync") {
					return lastEventID, nil
				}
			}
			curID, curEvent, hasData = "", "", false
			dataBuf.Reset()
			continue
		}
		if strings.HasPrefix(line, ":") {
			if rest, ok := strings.CutPrefix(line, ": connected "); ok {
				rest = strings.TrimSpace(rest)
				if rest != "" {
					lastEventID = rest
				}
				onEvent("connected", rest, "")
			}
			continue
		}
		if v, ok := strings.CutPrefix(line, "id:"); ok {
			curID = strings.TrimSpace(v)
		} else if v, ok := strings.CutPrefix(line, "event:"); ok {
			curEvent = strings.TrimSpace(v)
		} else if v, ok := strings.CutPrefix(line, "data:"); ok {
			hasData = true
			if dataBuf.Len() > 0 {
				dataBuf.WriteByte('\n')
			}
			dataBuf.WriteString(strings.TrimSpace(v))
		}
	}
	if err := scanner.Err(); err != nil {
		return lastEventID, err
	}
	return lastEventID, errors.New("stream closed by server")
}
