import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  Plug,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  crewApi,
  val,
  type ConnectedApp,
  type ConnectionState,
  type Row,
} from "./crewApi";
import FileSettings, { fileSettingsId } from "./FileSettings";
import Help from "./Help";
import { t } from "./i18n";
import { viewHashes, type ConnectSection } from "./itemLink";
import { RelativeTime } from "./relativeTime";
import UseInChat from "./UseInChat";
import WebhookStatus from "./WebhookStatus";
import { Button, Switch } from "./components/ui/primitives";
import { toast } from "./components/ui/toast";

export const skillCommand = "./pocketcontext-crew skill";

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

  const load = () => {
    setLoading(true);
    return crewApi
      .connectedApps()
      .then((list) => {
        setApps(list);
        onCount?.(list.length);
        setError("");
      })
      .catch(() =>
        setError(t("Could not load connected apps. Refresh to try again.")),
      )
      .finally(() => setLoading(false));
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
          onClick={() => void load()}
        >
          <RefreshCw size={14} />
          {t("Refresh")}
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

const CURSOR_CALLBACK_URI = "cursor://anysphere.cursor-mcp/oauth/callback";

function MCPRedirectExceptions() {
  const [settingsId, setSettingsId] = useState("");
  const [revision, setRevision] = useState(0);
  const [uris, setUris] = useState<string[] | null>(null);
  const [customInput, setCustomInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  const load = () =>
    crewApi
      .read("settings")
      .then((items) => {
        const row = items[0];
        if (!row) return;
        setSettingsId(String(row.id || ""));
        setRevision(Number(row.revision || 0));
        const raw = row.mcp_redirect_exceptions;
        const list = Array.isArray(raw)
          ? raw.filter((v): v is string => typeof v === "string")
          : [];
        setUris(list);
        setError("");
      })
      .catch(() => {
        setUris([]);
      });

  useEffect(() => {
    void load();
  }, []);

  const save = async (next: string[]) => {
    if (!settingsId) return;
    setBusy(true);
    setError("");
    setSavedNotice("");
    try {
      const updated = await crewApi.write(
        "mcp.redirect_exceptions.update",
        { mcp_redirect_exceptions: next },
        { id: settingsId, revision },
      );
      setRevision(Number(updated.revision || revision + 1));
      const raw = updated.mcp_redirect_exceptions;
      setUris(
        Array.isArray(raw)
          ? raw.filter((v): v is string => typeof v === "string")
          : next,
      );
      setSavedNotice(t("Saved. Changes apply to new connections right away."));
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("Could not update MCP client settings."),
      );
    } finally {
      setBusy(false);
    }
  };

  if (uris === null) return null;
  const cursorEnabled = uris.includes(CURSOR_CALLBACK_URI);
  const customUris = uris.filter((u) => u !== CURSOR_CALLBACK_URI);

  const toggleCursor = (checked: boolean) => {
    const next = checked
      ? [...uris.filter((u) => u !== CURSOR_CALLBACK_URI), CURSOR_CALLBACK_URI]
      : uris.filter((u) => u !== CURSOR_CALLBACK_URI);
    void save(next);
  };

  const addCustom = () => {
    const trimmed = customInput.trim();
    if (!trimmed) return;
    if (uris.includes(trimmed)) {
      setCustomInput("");
      return;
    }
    void save([...uris, trimmed]).then(() => setCustomInput(""));
  };

  const removeUri = (target: string) => {
    void save(uris.filter((u) => u !== target));
  };

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-label={t("Native desktop clients")}
    >
      <div>
        <h3 className="text-sm font-semibold m-0">
          {t("Native desktop clients")}
        </h3>
        <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0">
          {t(
            "Some desktop apps use a private callback URI instead of localhost or HTTPS. Turn on only the clients you use.",
          )}
        </p>
      </div>

      <div className="flex items-center justify-between gap-4 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/50 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="text-sm font-medium">{t("Allow Cursor desktop")}</div>
          <div className="text-xs text-[var(--pc-text-muted)] font-mono break-words [overflow-wrap:anywhere] mt-0.5">
            {CURSOR_CALLBACK_URI}
          </div>
        </div>
        <Switch
          checked={cursorEnabled}
          disabled={busy}
          aria-label={t("Allow Cursor desktop")}
          onCheckedChange={toggleCursor}
        />
      </div>

      <details className="space-y-3">
        <summary className="text-sm font-medium cursor-pointer text-[var(--pc-text)] select-none">
          {t("Custom callback URIs")}
        </summary>
        <div className="pt-2 space-y-3">
          <div className="flex items-stretch gap-2">
            <input
              type="text"
              value={customInput}
              disabled={busy}
              placeholder="client://host/oauth/callback"
              aria-label={t("Custom callback URI")}
              onChange={(e) => setCustomInput(e.target.value)}
              className="pc-input flex-1 min-w-0 font-mono text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 !h-auto"
              disabled={busy || !customInput.trim()}
              onClick={addCustom}
            >
              <Plus size={14} />
              {t("Add")}
            </Button>
          </div>
          {customUris.length > 0 && (
            <ul className="space-y-2 m-0 p-0 list-none">
              {customUris.map((uri) => (
                <li
                  key={uri}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--pc-border)] px-3 py-2 text-xs"
                >
                  <code className="font-mono break-all">{uri}</code>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label={t("Remove")}
                    onClick={() => removeUri(uri)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      {error && (
        <p
          role="alert"
          className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
        >
          {error}
        </p>
      )}
      {savedNotice && (
        <p role="status" className="text-xs text-[var(--pc-accent)] m-0">
          {savedNotice}
        </p>
      )}
    </section>
  );
}

function RemoteSteps({
  url,
  copyEndpoint,
  exampleAgent,
  onConnectedCount,
}: {
  url: string;
  copyEndpoint: ReactNode;
  exampleAgent: string;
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
                "Add this MCP address once in Claude, ChatGPT, Gemini or another AI app, then approve the connection when asked.",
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

      <section className="pc-card p-4 sm:p-6 space-y-4">
        <UseInChat name={exampleAgent} />
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          <a
            href={viewHashes.agents}
            className="font-medium text-[var(--pc-accent)] hover:underline"
          >
            {t("Open Agents to view or edit their identities")}
          </a>
        </p>
      </section>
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
  notes = [],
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
  const [advancedOpen, setAdvancedOpen] = useState(
    section === "integration" || section === "files",
  );
  const firstActive = agents.find((a) => !a.archived);
  const exampleAgent = val(firstActive, "name") || "Learn";

  useEffect(() => {
    if (section === "integration" || section === "files") {
      setAdvancedOpen(true);
    }
  }, [section]);

  useEffect(() => {
    if (section !== "files") return;
    const target = document.getElementById(fileSettingsId);
    if (!target) return;
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    target.scrollIntoView?.({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
    target.focus({ preventScroll: true });
    onSectionShown?.();
  }, [section, onSectionShown]);

  return (
    <div className="space-y-6">
      <ConnectionPending connection={connection} />
      {connection.kind === "mcp" && (
        <RemoteSteps
          url={connection.url}
          copyEndpoint={copyEndpoint}
          exampleAgent={exampleAgent}
          onConnectedCount={setConnectedCount}
        />
      )}
      {local && <LocalSteps exampleAgent={exampleAgent} />}

      <details
        open={advancedOpen}
        onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
        className="space-y-4"
      >
        <summary className="text-sm font-semibold cursor-pointer select-none text-[var(--pc-text)] px-1">
          {t("Advanced & automation (Webhooks, desktop clients, files)")}
        </summary>

        <div className="space-y-6 pt-2">
          <section className="pc-card p-4 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold m-0">
                {t("Optional: wake agents automatically")}
              </h2>
              <Help topic="wake-ups" />
            </div>
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0">
              {local
                ? t(
                    "Wake-ups are meant for cloud bots. Without a domain, a woken cloud bot can't answer.",
                  )
                : t(
                    "Without this, agents act when you talk to them in chat. With it, Crew wakes your Grok bots automatically when a Ready task arrives.",
                  )}
            </p>
            <WebhookStatus
              agents={agents}
              onAgentsChanged={onAgentsChanged}
              tasks={tasks}
              collapsible
              focusSetup={section === "integration"}
              onSetupFocused={onSectionShown}
              mcpUrl={connection.kind === "mcp" ? connection.url : null}
            />
          </section>

          {connection.kind === "mcp" && <MCPRedirectExceptions />}

          <div className="pc-card p-4 sm:p-6">
            <FileSettings tasks={tasks} notes={notes} />
          </div>
        </div>
      </details>
    </div>
  );
}
