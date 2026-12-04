import { useEffect, useState, type ReactNode } from "react";
import {
  crewApi,
  type ConnectedApp,
  type ConnectionState,
  type Row,
} from "./crewApi";
import FileSettings, { fileSettingsId } from "./FileSettings";
import Help from "./Help";
import { t } from "./i18n";
import { viewHashes, type ConnectSection } from "./itemLink";
import { RelativeTime } from "./relativeTime";
import WebhookStatus from "./WebhookStatus";

export const skillCommand = "./pocketcontext-crew skill";

export function ConnectionPending({
  connection,
}: {
  connection: ConnectionState;
}) {
  if (connection.kind === "checking")
    return <p role="status">{t("Checking how this Crew is set up…")}</p>;
  if (connection.kind === "unknown")
    return (
      <p role="alert">
        {t("Could not check how this Crew is set up. Refresh to try again.")}
      </p>
    );
  return null;
}

function BriefLink() {
  return <a href={viewHashes.agents}>{t("Open agent briefs")}</a>;
}

function ConnectedApps() {
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = () =>
    crewApi
      .connectedApps()
      .then((list) => {
        setApps(list);
        setError("");
      })
      .catch(() => setError(t("Could not load connected apps. Refresh to try again.")));
  useEffect(() => {
    void load();
  }, []);
  const revoke = async (app: ConnectedApp) => {
    if (!window.confirm(
        t("Disconnect {name}? It loses access right away.", { name: app.name }),
      ))
      return;
    setBusy(app.id);
    try {
      await crewApi.revokeConnectedApp(app.id);
      await load();
    } catch {
      setError(t("Could not disconnect {name}. Try again.", { name: app.name }));
    } finally {
      setBusy("");
    }
  };
  return (
    <section className="crew-connected-apps" aria-label={t("Connected apps")}>
      <h2>{t("Connected apps")}</h2>
      <p>
        {t(
          "These apps can read and change notes and tasks, and request your review. They decide a review only when you ask them to in the conversation.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {apps && !apps.length && !error && <p>{t("No apps connected yet.")}</p>}
      <ul>
        {apps?.map((app) => (
          <li key={app.id}>
            <div>
              <strong>{app.name}</strong>
              <small>
                <RelativeTime value={app.created * 1000} prefix={t("Connected ")} />
              </small>
            </div>
            <button disabled={busy === app.id} onClick={() => void revoke(app)}>
              {t("Disconnect")}
            </button>
          </li>
        ))}
      </ul>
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

  const toggleCursor = () => {
    const next = cursorEnabled
      ? uris.filter((u) => u !== CURSOR_CALLBACK_URI)
      : [...uris, CURSOR_CALLBACK_URI];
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
      className="crew-connected-apps"
      aria-label={t("Native desktop clients")}
    >
      <h2>{t("Native desktop clients")}</h2>
      <p>
        {t(
          "Some desktop apps use a private callback URI instead of localhost or HTTPS. Turn on only the clients you use.",
        )}
      </p>
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          margin: "0.75rem 0",
          cursor: busy ? "wait" : "pointer",
        }}
      >
        <input
          type="checkbox"
          checked={cursorEnabled}
          disabled={busy}
          onChange={toggleCursor}
        />
        <span>{t("Allow Cursor desktop")}</span>
      </label>
      <details>
        <summary>{t("Custom callback URIs")}</summary>
        <div
          style={{
            display: "flex",
            gap: "0.5rem",
            marginTop: "0.5rem",
            flexWrap: "wrap",
          }}
        >
          <input
            type="text"
            value={customInput}
            disabled={busy}
            placeholder="client://host/oauth/callback"
            aria-label={t("Custom callback URI")}
            onChange={(e) => setCustomInput(e.target.value)}
            style={{ flex: "1 1 220px" }}
          />
          <button
            type="button"
            disabled={busy || !customInput.trim()}
            onClick={addCustom}
          >
            {t("Add")}
          </button>
        </div>
        {customUris.length > 0 && (
          <ul>
            {customUris.map((uri) => (
              <li key={uri}>
                <code>{uri}</code>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => removeUri(uri)}
                >
                  {t("Remove")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </details>
      {error && <p role="alert">{error}</p>}
      {savedNotice && <p role="status">{savedNotice}</p>}
    </section>
  );
}

function RemoteSteps({
  url,
  copyEndpoint,
}: {
  url: string;
  copyEndpoint: ReactNode;
}) {
  return (
    <>
      <ol>
        <li>
          <div className="crew-title-row">
            <h2>{t("Add this address to your agent platform")}</h2>
            <Help topic="mcp" />
          </div>
          <p>{t("Use it wherever your platform asks for an MCP server.")}</p>
          <div className="crew-connect-address">
            <code>{url}</code>
            {copyEndpoint}
          </div>
        </li>
        <li>
          <h2>{t("Approve the connection")}</h2>
          <p>
            {t(
              "Your platform sends you here to sign in. Approve it with your owner account.",
            )}
          </p>
        </li>
        <li>
          <h2>{t("Give each agent its brief")}</h2>
          <p>
            {t(
              "Paste each brief into your platform. Crew doesn't run agents: scheduling and execution stay on your platform.",
            )}
          </p>
          <BriefLink />
        </li>
      </ol>
      <ConnectedApps />
      <MCPRedirectExceptions />
    </>
  );
}

function LocalSteps() {
  return (
    <>
      <ol>
        <li>
          <h2>{t("Install the Crew skill for your coding agent")}</h2>
          <p>
            {t(
              "Run this once in your Crew folder. It sets up Claude Code, Codex and Antigravity on this computer.",
            )}
          </p>
          <code>{skillCommand}</code>
          <p>{t("On Windows, the program is pocketcontext-crew.exe.")}</p>
        </li>
        <li>
          <h2>{t("Ask your agent to use Crew")}</h2>
          <p>
            {t(
              "There is no address to add. Your agent uses Crew with your owner access. It decides a review only when you ask it to in the conversation.",
            )}
          </p>
        </li>
        <li>
          <h2>{t("Give each agent its brief")}</h2>
          <p>
            {t(
              "Paste each brief into your coding agent. Crew doesn't run agents: you start them yourself.",
            )}
          </p>
          <BriefLink />
        </li>
      </ol>
      <details>
        <summary>{t("Use Crew from another computer")}</summary>
        <p>
          {t(
            "On the computer with Crew, keep the first command running. Run the second, then paste what it prints into the agent on the other computer.",
          )}
        </p>
        <code>./pocketcontext-crew tunnel serve</code>
        <code>./pocketcontext-crew tunnel invite</code>
      </details>
      <p>
        {t(
          "Cloud assistants such as Grok, ChatGPT or Gemini on the web can't reach Crew without a domain.",
        )}
      </p>
    </>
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
  /** A section to scroll to and focus once (from `#/connect?section=`). */
  section?: ConnectSection | null;
  onSectionShown?: () => void;
}) {
  const local = connection.kind === "local";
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
    <>
      <section className="crew-connect">
        <ConnectionPending connection={connection} />
        {connection.kind === "mcp" && (
          <RemoteSteps url={connection.url} copyEndpoint={copyEndpoint} />
        )}
        {local && <LocalSteps />}
      </section>
      <div className="crew-title-row crew-connect-optional">
        <h2>{t("Optional: wake agents automatically")}</h2>
        <Help topic="wake-ups" />
      </div>
      <p className="crew-connect-optional-text">
        {local
          ? t(
              "Wake-ups are meant for cloud bots. Without a domain, a woken cloud bot can't answer.",
            )
          : t(
              "Without this, agents only act when your platform runs them. With it, Crew tells them when work is ready.",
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
      <FileSettings tasks={tasks} notes={notes} />
    </>
  );
}
