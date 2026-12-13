import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { crewApi } from "./crewApi";
import { t } from "./i18n";
import { Button, Switch } from "./components/ui/primitives";

const CURSOR_CALLBACK_URI = "cursor://anysphere.cursor-mcp/oauth/callback";

export default function MCPRedirectExceptions() {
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
      className="pc-card p-5 sm:p-6 space-y-4"
      aria-label={t("Native desktop clients")}
    >
      <div>
        <h2 className="text-base font-semibold m-0">
          {t("Native desktop clients")}
        </h2>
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
