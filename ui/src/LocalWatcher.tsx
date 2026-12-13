import { useEffect, useState } from "react";
import { BellRing, Check, Copy, Radio, RefreshCw } from "lucide-react";
import {
  crewApi,
  val,
  type ConnectionState,
  type Row,
  type WakeStatus,
} from "./crewApi";
import { t } from "./i18n";
import { Button } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

type RunnerPreset = "claude" | "codex" | "agy" | "tmux" | "exec";

interface WakeTokenInfo {
  token: string;
  wake_path: string;
  mode: "direct" | "drop";
  rotatable: boolean;
  topics?: string[];
  queue_id: string;
  seq: number;
  subscribers: number;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export default function LocalWatcher({
  connection,
  agents = [],
  embedded = false,
  fixedAgent,
}: {
  connection: ConnectionState;
  agents?: Row[];
  embedded?: boolean;
  /** Lock the watcher generator to one specific agent (used inside Agent details). */
  fixedAgent?: Row;
}) {
  const activeAgents = fixedAgent
    ? [fixedAgent]
    : agents.filter((a) => !a.archived);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(
    fixedAgent ? fixedAgent.id : "",
  );
  const [info, setInfo] = useState<WakeTokenInfo | null>(null);
  const [status, setStatus] = useState<WakeStatus | null>(null);
  const [runner, setRunner] = useState<RunnerPreset>("claude");
  const [mcpServer, setMcpServer] = useState("crew");
  const [codexThread, setCodexThread] = useState("");
  const [tmuxTarget, setTmuxTarget] = useState("crew:0");
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState("");
  const [error, setError] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    if (fixedAgent) setSelectedAgentId(fixedAgent.id);
  }, [fixedAgent]);

  const loadStatus = () => {
    void crewApi
      .wakeStatus()
      .then((s) => setStatus(s))
      .catch(() => undefined);
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const selectedAgent =
    fixedAgent ?? activeAgents.find((a) => a.id === selectedAgentId) ?? null;
  const selectedAgentName = selectedAgent ? val(selectedAgent, "name") : "";
  const selectedIsGrok = Boolean(selectedAgent?.webhook_active);

  const isListening = (() => {
    if (info) return info.subscribers > 0;
    if (!status) return false;
    if (selectedAgent) {
      return (
        status.wildcard_subscribers > 0 ||
        status.connected_topics.includes(selectedAgent.id)
      );
    }
    return status.subscribers_total > 0;
  })();

  const origin =
    connection.kind === "mcp"
      ? connection.url.replace(/\/mcp\/?$/, "")
      : typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "http://127.0.0.1:8099";

  const fetchToken = async (
    rotate: boolean,
    targetAgentId = selectedAgentId,
  ) => {
    if (
      rotate &&
      !window.confirm(
        t(
          "Rotate wake key? All existing local watchers will need new tokens.",
        ),
      )
    ) {
      return;
    }
    setLoading(true);
    setError("");
    setTestResult("");
    try {
      const topics = targetAgentId ? [targetAgentId] : [];
      const next = await crewApi.wakeToken(rotate, topics);
      setInfo(next);
      loadStatus();
      if (rotate) {
        toast({ title: t("Wake key rotated") });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Could not load wake token."),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAgentChange = (nextId: string) => {
    setSelectedAgentId(nextId);
    setTestResult("");
    if (info) {
      void fetchToken(false, nextId);
    }
  };

  const sendTestWake = async () => {
    setTesting(true);
    setError("");
    try {
      const res = await crewApi.wakeTest(selectedAgentId);
      setInfo((prev) =>
        prev
          ? { ...prev, seq: res.seq, subscribers: res.subscribers }
          : prev,
      );
      loadStatus();
      const scopeLabel = selectedAgentName
        ? ` for ${selectedAgentName}`
        : "";
      setTestResult(
        res.subscribers > 0
          ? t("Test wake delivered to {n} connected watcher(s).", {
              n: res.subscribers,
            })
          : t("Test wake sent{scope}, but no watcher is connected yet.", {
              scope: scopeLabel,
            }),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("Could not send test wake."),
      );
    } finally {
      setTesting(false);
    }
  };

  const copyText = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast({ title: `${label} copied` });
      window.setTimeout(() => setCopiedKey(""), 1800);
    } catch {
      toast({ title: `Could not copy ${label.toLowerCase()}` });
    }
  };

  const cleanServer = mcpServer.trim() || "crew";
  const serverFlag =
    cleanServer === "crew" ? "" : ` --mcp-server ${shellQuote(cleanServer)}`;

  const runnerFlags: Record<RunnerPreset, string> = {
    claude: `--runner claude${serverFlag}`,
    codex: codexThread.trim()
      ? `--runner codex --codex-thread ${shellQuote(codexThread.trim())}${serverFlag}`
      : `--runner codex${serverFlag}`,
    agy: `--runner agy${serverFlag}`,
    tmux: `--runner tmux --tmux-target ${shellQuote(tmuxTarget.trim() || "crew:0")}${serverFlag}`,
    exec: `--runner exec --cmd 'echo "Wake {{agent}} -> {{task_id}} ({{title}})"'`,
  };

  const scopeFlags = selectedAgent
    ? ` --topic ${shellQuote(selectedAgent.id)} --agent ${shellQuote(selectedAgentName)}`
    : "";

  const watchCommand = info
    ? connection.kind === "local"
      ? `./pocketcontext-crew watch --db PATH_TO_DB --wake-token ${shellQuote(info.token)}${scopeFlags} ${runnerFlags[runner]}`
      : `./pocketcontext-crew watch --url ${shellQuote(origin)} --wake-token ${shellQuote(info.token)}${scopeFlags} ${runnerFlags[runner]}`
    : "";

  const multiAgentConfig =
    info && !selectedAgent && activeAgents.length > 0
      ? JSON.stringify(
          {
            url: origin,
            wake_token: info.token,
            default: { mcp_server: cleanServer },
            agents: Object.fromEntries(
              activeAgents
                .filter((a) => !a.webhook_active)
                .map((a) => [
                  val(a, "name") || a.id,
                  {
                    topic: a.id,
                    runner,
                    cwd: ".",
                  },
                ]),
            ),
          },
          null,
          2,
        )
      : "";

  const runnerHints: Record<RunnerPreset, string> = {
    claude: t(
      "Runs Claude Code automatically when a Ready task arrives. Requires Crew connected via MCP.",
    ),
    codex: t(
      "Runs Codex automatically (or appends to an open chat thread if you set a thread ID in Advanced options).",
    ),
    agy: t(
      "Creates a live visible chat inside your running Antigravity session whenever a Ready task arrives.",
    ),
    tmux: t(
      "Sends tasks into a persistent tmux pane — ideal for Claude Remote Control on iPhone or Herder.",
    ),
    exec: t("Runs any custom shell command when a Ready task arrives."),
  };

  const body = (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {!embedded && (
            <div className="flex items-center gap-2">
              <Radio size={16} className="text-[var(--pc-accent)] shrink-0" />
              <h2 className="text-base font-semibold m-0">
                {t("Run agents on your computer")}
              </h2>
            </div>
          )}
          <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0">
            {fixedAgent
              ? t(
                  "Start one lightweight command on your Mac or Linux computer so {name} picks up Ready tasks automatically.",
                  { name: selectedAgentName },
                )
              : t(
                  "Automatically run tasks on your Mac or Linux computer using Claude Code, Codex, or Antigravity.",
                )}
          </p>
        </div>

        {!fixedAgent && (
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium shrink-0 ${
              isListening
                ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                : "bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full ${
                isListening
                  ? "bg-[var(--pc-accent)]"
                  : "bg-[var(--pc-text-muted)]/50"
              }`}
            />
            {isListening ? t("Watcher connected") : t("Not connected yet")}
          </span>
        )}
      </div>

      {/* Step A: Which agent & which app */}
      <div className={fixedAgent ? "space-y-1.5" : "grid grid-cols-1 sm:grid-cols-2 gap-3"}>
        {!fixedAgent && activeAgents.length > 0 && (
          <label className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--pc-text)]">
              {t("1. Agent")}
            </span>
            <select
              id="local-watcher-agent"
              value={selectedAgentId}
              onChange={(e) => handleAgentChange(e.target.value)}
              className="pc-input w-full text-xs sm:text-sm"
            >
              <option value="">{t("All local agents")}</option>
              {activeAgents.map((a) => {
                const name = val(a, "name") || a.id;
                const grokTag = a.webhook_active ? ` (${t("Grok Bot")})` : "";
                return (
                  <option key={a.id} value={a.id}>
                    {name}
                    {grokTag}
                  </option>
                );
              })}
            </select>
          </label>
        )}

        <div className="space-y-1.5 text-xs">
          <span className="block font-medium text-[var(--pc-text)]">
            {fixedAgent ? t("AI app") : t("2. AI app")}
          </span>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label={t("Runner preset")}
          >
            {(
              [
                ["claude", "Claude Code"],
                ["codex", "Codex"],
                ["agy", "Antigravity"],
                ["tmux", "Claude iPhone / tmux"],
                ["exec", "Custom"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRunner(id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium border cursor-pointer transition-colors ${
                  runner === id
                    ? "bg-[var(--pc-accent)] text-[var(--pc-accent-text)] border-[var(--pc-accent)]"
                    : "bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] border-[var(--pc-border)] hover:text-[var(--pc-text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0">
        {runnerHints[runner]}
      </p>

      {selectedIsGrok && (
        <p className="text-xs rounded-lg px-3 py-2 bg-[var(--pc-surface-subtle)] border border-[var(--pc-border)] text-[var(--pc-text-muted)] m-0">
          <strong>{selectedAgentName}</strong>{" "}
          {t(
            "is currently set to wake via Grok Bot. Turn off its Grok mapping if you want your computer to run it instead (an agent never wakes both).",
          )}
        </p>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={info ? "secondary" : "primary"}
          size="sm"
          disabled={loading}
          onClick={() => void fetchToken(false)}
        >
          {info ? <RefreshCw size={14} /> : <Radio size={14} />}
          {info ? t("Refresh status") : t("Get start command")}
        </Button>

        {(info || isListening) && (
          <Button
            variant="secondary"
            size="sm"
            disabled={testing}
            onClick={() => void sendTestWake()}
          >
            <BellRing size={14} />
            {selectedAgentName
              ? t("Test wake ({name})", { name: selectedAgentName })
              : t("Send test wake")}
          </Button>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
        >
          {error}
        </p>
      )}

      {info && (
        <div className="flex flex-col gap-3 pt-1">
          <div className="flex flex-col gap-1.5">
            <span className="block text-xs font-medium text-[var(--pc-text)]">
              {t("Paste and keep running in your terminal:")}
            </span>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
              <code className="flex-1 min-w-0 break-all text-xs font-mono text-[var(--pc-text)]">
                {watchCommand}
              </code>
              <Button
                variant="secondary"
                size="sm"
                className="self-start sm:self-auto"
                onClick={() =>
                  void copyText("cmd", watchCommand, "Watch command")
                }
              >
                {copiedKey === "cmd" ? (
                  <Check size={14} />
                ) : (
                  <Copy size={14} />
                )}
                {copiedKey === "cmd" ? t("Copied") : t("Copy")}
              </Button>
            </div>
          </div>

          {testResult && (
            <p
              role="status"
              className="text-xs text-[var(--pc-accent)] font-medium m-0"
            >
              {testResult}
            </p>
          )}

          <details className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface)] px-3 py-2 space-y-3">
            <summary className="text-xs font-medium cursor-pointer select-none text-[var(--pc-text)]">
              {t("Advanced options (MCP name, live thread, multi-agent config, rotate key)")}
            </summary>

            <div className="pt-2 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="block font-medium text-[var(--pc-text)]">
                    {t("MCP server name")}
                  </span>
                  <input
                    type="text"
                    value={mcpServer}
                    onChange={(e) => setMcpServer(e.target.value)}
                    placeholder="crew"
                    className="pc-input w-full text-xs font-mono"
                  />
                </label>

                {runner === "codex" && (
                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--pc-text)]">
                      {t("Codex thread ID (optional, for visible chat)")}
                    </span>
                    <input
                      type="text"
                      value={codexThread}
                      onChange={(e) => setCodexThread(e.target.value)}
                      placeholder="01a2..."
                      className="pc-input w-full text-xs font-mono"
                    />
                  </label>
                )}

                {runner === "tmux" && (
                  <label className="space-y-1 text-xs">
                    <span className="block font-medium text-[var(--pc-text)]">
                      {t("tmux session / pane target")}
                    </span>
                    <input
                      type="text"
                      value={tmuxTarget}
                      onChange={(e) => setTmuxTarget(e.target.value)}
                      placeholder="crew:0"
                      className="pc-input w-full text-xs font-mono"
                    />
                  </label>
                )}
              </div>

              {multiAgentConfig && (
                <div className="space-y-2 pt-2 border-t border-[var(--pc-border)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--pc-text)]">
                      {t("Multi-agent config (watch.json)")}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void copyText("cfg", multiAgentConfig, "watch.json")
                      }
                    >
                      {copiedKey === "cfg" ? (
                        <Check size={14} />
                      ) : (
                        <Copy size={14} />
                      )}
                      {copiedKey === "cfg" ? t("Copied") : t("Copy watch.json")}
                    </Button>
                  </div>
                  <pre className="text-xs font-mono overflow-x-auto m-0 p-2 rounded bg-[var(--pc-surface-subtle)] text-[var(--pc-text)]">
                    {multiAgentConfig}
                  </pre>
                </div>
              )}

              {info.rotatable && (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--pc-border)]">
                  <span className="text-xs text-[var(--pc-text-muted)]">
                    {t(
                      "Revoke all existing local watcher tokens and generate a fresh key.",
                    )}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={loading}
                    onClick={() => void fetchToken(true)}
                  >
                    {t("Rotate key")}
                  </Button>
                </div>
              )}
            </div>
          </details>
        </div>
      )}
    </div>
  );

  if (embedded) return body;

  return (
    <section className="pc-card p-4 sm:p-6" aria-label={t("Local watcher")}>
      {body}
    </section>
  );
}
