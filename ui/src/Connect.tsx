import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  Cloud,
  Copy,
  Laptop,
  MessageSquare,
  Plug,
  RefreshCw,
  Terminal,
} from "lucide-react";
import {
  crewApi,
  val,
  type ConnectedApp,
  type ConnectionState,
  type Row,
} from "./crewApi";
import Help from "./Help";
import { t } from "./i18n";
import { viewHashes, type ConnectSection } from "./itemLink";
import LocalWatcher from "./LocalWatcher";
import { RelativeTime } from "./relativeTime";
import SharedWakeRules from "./SharedWakeRules";
import UseInChat from "./UseInChat";
import WebhookStatus from "./WebhookStatus";
import {
  Button,
  SegmentedControl,
  SegmentedControlItem,
} from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

export const skillCommand = "./pocketcontext-crew skill";

type RunChannel = "chat" | "local" | "grok";

function CopyBox({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast({ title: `${label} copied` });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: `Could not copy ${label.toLowerCase()}` });
    }
  };

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
      <code className="flex-1 min-w-0 break-all text-xs sm:text-sm font-mono text-[var(--pc-text)]">
        {value}
      </code>
      <Button
        variant="secondary"
        size="sm"
        className="self-start sm:self-auto"
        onClick={() => void handleCopy()}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? t("Copied") : t("Copy")}
      </Button>
    </div>
  );
}

export function ConnectionPending({
  connection,
}: {
  connection: ConnectionState;
}) {
  if (connection.kind === "checking")
    return (
      <section className="pc-card p-6">
        <p role="status" className="text-sm text-[var(--pc-text-muted)] m-0">
          {t("Checking how this Crew is set up…")}
        </p>
      </section>
    );
  if (connection.kind === "unknown")
    return (
      <section className="pc-card p-6">
        <p role="alert" className="text-sm text-[var(--pc-danger)] m-0">
          {t("Could not check how this Crew is set up. Refresh to try again.")}
        </p>
      </section>
    );
  return null;
}

function ConnectedApps({
  onCount,
}: {
  onCount?: (count: number) => void;
}) {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);

  const load = async (manual = false) => {
    setLoading(true);
    const startedAt = Date.now();
    try {
      const list = await crewApi.connectedApps();
      if (manual) {
        const remaining = 700 - (Date.now() - startedAt);
        if (remaining > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, remaining));
        }
      }
      setApps(list);
      onCount?.(list.length);
      setError("");
    } catch {
      if (manual) {
        const remaining = 700 - (Date.now() - startedAt);
        if (remaining > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, remaining));
        }
      }
      setError(t("Could not load connected apps. Refresh to try again."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const revoke = async (app: ConnectedApp) => {
    if (
      !window.confirm(
        t("Disconnect {name}? It loses access right away.", { name: app.name }),
      )
    )
      return;
    setBusy(app.id);
    try {
      await crewApi.revokeConnectedApp(app.id);
      toast({ title: `${app.name} disconnected` });
      await load();
    } catch {
      setError(
        t("Could not disconnect {name}. Try again.", { name: app.name }),
      );
    } finally {
      setBusy("");
    }
  };

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-label={t("Connected apps")}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold m-0">{t("Connected apps")}</h2>
          <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
            {t(
              "These apps can read your agents, notes and tasks, and send drafts for your approval.",
            )}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void load(true)}
        >
          <RefreshCw
            size={14}
            className={loading ? "crew-spin-slow" : undefined}
          />
          {loading ? t("Refreshing…") : t("Refresh")}
        </Button>
      </div>

      {error && (
        <p
          role="alert"
          className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
        >
          {error}
        </p>
      )}
      {apps && !apps.length && !error && (
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          {t("No apps connected yet.")}
        </p>
      )}
      {apps && apps.length > 0 && (
        <ul className="divide-y divide-[var(--pc-border)] border-t border-[var(--pc-border)] m-0 p-0 list-none">
          {apps.map((app) => (
            <li
              key={app.id}
              className="py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                  {app.name}
                </strong>
                <small className="text-xs text-[var(--pc-text-muted)]">
                  <RelativeTime
                    value={app.created * 1000}
                    prefix={t("Connected ")}
                  />
                </small>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy === app.id}
                onClick={() => void revoke(app)}
              >
                {t("Disconnect")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RemoteSteps({
  url,
  copyEndpoint,
  onConnectedCount,
}: {
  url: string;
  copyEndpoint: ReactNode;
  onConnectedCount: (count: number) => void;
}) {
  return (
    <div className="space-y-6">
      <section className="pc-card p-4 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center shrink-0">
            <Plug size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold m-0">
                {t("Step 1: Connect your AI app")}
              </h2>
              <Help topic="mcp" />
            </div>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
              {t(
                "Add this MCP address once in Claude, ChatGPT, Codex, Antigravity, or Grok, then approve the connection when asked.",
              )}
            </p>
          </div>
        </div>

        <div className="crew-connect-address flex items-center justify-between gap-2.5 rounded-lg px-3 py-2">
          <code className="flex-1 min-w-0 break-all text-xs sm:text-sm font-mono text-[var(--pc-text)]">
            {url}
          </code>
          {copyEndpoint}
        </div>
      </section>

      <ConnectedApps onCount={onConnectedCount} />
    </div>
  );
}

function LocalSteps({ exampleAgent }: { exampleAgent: string }) {
  return (
    <div className="space-y-6">
      <section className="pc-card p-4 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center shrink-0">
            <Terminal size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold m-0">
              {t("Install the Crew skill for your coding agent")}
            </h2>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
              {t(
                "Run this once in your Crew folder. It sets up Claude Code, Codex and Antigravity on this computer.",
              )}
            </p>
          </div>
        </div>

        <CopyBox value={skillCommand} label="Skill command" />

        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          {t("On Windows, the program is pocketcontext-crew.exe.")}
        </p>

        <UseInChat name={exampleAgent} />

        <details className="pt-3 border-t border-[var(--pc-border)] space-y-2">
          <summary className="text-sm font-medium cursor-pointer select-none">
            {t("Use Crew from another computer")}
          </summary>
          <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] pt-2 m-0">
            {t(
              "On the computer with Crew, keep the first command running. Run the second, then paste what it prints into the agent on the other computer.",
            )}
          </p>
          <div className="space-y-2 pt-1">
            <CopyBox
              value="./pocketcontext-crew tunnel serve"
              label="Tunnel serve command"
            />
            <CopyBox
              value="./pocketcontext-crew tunnel invite"
              label="Tunnel invite command"
            />
          </div>
        </details>

        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          {t(
            "Cloud assistants such as Grok, ChatGPT or Gemini on the web can't reach Crew without a domain.",
          )}
        </p>
      </section>
    </div>
  );
}

export default function Connect({
  agents,
  onAgentsChanged,
  tasks,
  connection,
  copyEndpoint,
  section = null,
  onSectionShown,
}: {
  agents: Row[];
  onAgentsChanged?: () => void;
  tasks: Row[];
  notes?: Row[];
  connection: ConnectionState;
  copyEndpoint: ReactNode;
  section?: ConnectSection | null;
  onSectionShown?: () => void;
}) {
  const local = connection.kind === "local";
  const [, setConnectedCount] = useState<number | null>(null);
  const [channel, setChannel] = useState<RunChannel>(
    section === "integration" || !local ? "grok" : "local",
  );
  const [userPickedChannel, setUserPickedChannel] = useState(
    section === "integration",
  );
  const firstActive = agents.find((a) => !a.archived);
  const exampleAgent = val(firstActive, "name") || "Learn";

  useEffect(() => {
    if (section === "integration") {
      setChannel("grok");
      setUserPickedChannel(true);
    }
  }, [section]);

  // If the workspace already has an active/configured Grok integration (or its
  // load failed), default Step 2 to the Grok tab so existing state is visible.
  useEffect(() => {
    if (userPickedChannel) return;
    let alive = true;
    void crewApi
      .read("webhook_configs")
      .then((cs) => {
        if (!alive) return;
        const globalCfg = cs.find((x) => x.scope === "global");
        if (
          globalCfg?.enabled ||
          globalCfg?.url_configured ||
          globalCfg?.secret_configured ||
          val(globalCfg, "agent")
        ) {
          setChannel("grok");
        }
      })
      .catch(() => {
        if (alive) setChannel("grok");
      });
    return () => {
      alive = false;
    };
  }, [userPickedChannel]);

  return (
    <div className="space-y-6">
      <ConnectionPending connection={connection} />
      {connection.kind === "mcp" && (
        <RemoteSteps
          url={connection.url}
          copyEndpoint={copyEndpoint}
          onConnectedCount={setConnectedCount}
        />
      )}
      {local && <LocalSteps exampleAgent={exampleAgent} />}

      <section className="flex flex-col gap-4" aria-labelledby="crew-step2-run">
        <div className="pc-card p-4 sm:p-6 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <h2 id="crew-step2-run" className="text-base font-semibold m-0">
                  {t("Step 2: Run & wake agents")}
                </h2>
                <Help topic="wake-ups" />
              </div>
              <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
                {t(
                  "Mix freely: run some agents in chat, some on your computer, and some in Grok.",
                )}
              </p>
            </div>
            <SegmentedControl
              value={channel}
              onValueChange={(v) => {
                if (v === "chat" || v === "local" || v === "grok") {
                  setUserPickedChannel(true);
                  setChannel(v);
                }
              }}
              className="pc-seg !grid grid-cols-3 w-full sm:!inline-flex sm:w-auto shrink-0"
            >
              <SegmentedControlItem value="grok" className="pc-seg-item">
                <Cloud size={13} className="shrink-0" />
                <span>{t("Grok")}</span>
              </SegmentedControlItem>
              <SegmentedControlItem value="local" className="pc-seg-item">
                <Laptop size={13} className="shrink-0" />
                <span>{t("Local")}</span>
              </SegmentedControlItem>
              <SegmentedControlItem value="chat" className="pc-seg-item">
                <MessageSquare size={13} className="shrink-0" />
                <span>{t("In chat")}</span>
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          {channel === "chat" && (
            <div className="pt-2 border-t border-[var(--pc-border)] space-y-3">
              <UseInChat name={exampleAgent} />
              <p className="text-xs text-[var(--pc-text-muted)] m-0">
                <a
                  href={viewHashes.agents}
                  className="font-medium text-[var(--pc-accent)] hover:underline"
                >
                  {t("Open Agents to view or edit their identities")}
                </a>
              </p>
            </div>
          )}

          {channel === "local" && (
            <div className="pt-2 border-t border-[var(--pc-border)]">
              <LocalWatcher connection={connection} agents={agents} embedded />
            </div>
          )}

          {channel === "grok" && (
            <div className="pt-2 border-t border-[var(--pc-border)] space-y-3">
              {local && (
                <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0">
                  {t(
                    "Grok Bots run in the cloud and need a public Crew domain to connect back.",
                  )}
                </p>
              )}
              <WebhookStatus
                agents={agents}
                onAgentsChanged={onAgentsChanged}
                tasks={tasks}
                collapsible={false}
                hideWakeRules
                focusSetup={section === "integration"}
                onSetupFocused={onSectionShown}
                mcpUrl={connection.kind === "mcp" ? connection.url : null}
              />
            </div>
          )}
        </div>

        <SharedWakeRules agents={agents} />
      </section>
    </div>
  );
}
