import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ExternalLink, Plus, Share2 } from "lucide-react";
import { CopyControl } from "./CopyFeedback";
import { crewApi, val, list, type ArtifactLink, type Row } from "./crewApi";
import {
  itemPath,
  sharedFilters,
  sharedFilterFromHash,
  sharedHash,
  type SharedFilter,
} from "./itemLink";
import MarkdownField from "./MarkdownField";
import NewSharedPage from "./NewSharedPage";
import ColumnSwitcher from "./ColumnSwitcher";
import { usePhone } from "./usePhone";
import AutoTextarea from "./AutoTextarea";
import PagePreview, { isStandaloneDisplay } from "./PagePreview";
import { ListNavCluster } from "./DialogHeader";
import { copyText } from "./projectAgents";
import { t, tc, tn } from "./i18n";
import { listKeyStep, type Step } from "./swipe";
import { parseInstant, RelativeTime, type Instant } from "./relativeTime";
import { Button } from "./components/ui/primitives";
import "./shared.css";

export const PUBLISH_RISK =
  "Anyone with this link can view it until you revoke it or it expires.";
const publishRisk = () =>
  t("Anyone with this link can view it until you revoke it or it expires.");

function filterLabel(f: SharedFilter): string {
  if (f === "drafts") return t("Drafts");
  if (f === "live") return t("Live");
  if (f === "ended") return tc("shared", "Revoked");
  return t("Archived");
}

export function defaultSharedFilter(
  counts: Record<SharedFilter, number>,
  focused?: SharedFilter,
): SharedFilter {
  if (focused) return focused;
  if (counts.live) return "live";
  return sharedFilters.find((f) => counts[f] > 0) ?? "live";
}

type State = "draft" | "published" | "expired" | "revoked" | "archived";

export function artifactState(row: Row): State {
  const state = val(row, "state");
  if (["draft", "published", "expired", "revoked", "archived"].includes(state))
    return state as State;
  if (row.archived === true) return "archived";
  const status = val(row, "status");
  return status === "published" || status === "revoked" ? status : "draft";
}

function filterOf(state: State): SharedFilter {
  return state === "draft"
    ? "drafts"
    : state === "published"
      ? "live"
      : state === "archived"
        ? "archived"
        : "ended";
}

type Props = {
  header?: HTMLElement | null;
  notes: Row[];
  tasks: Row[];
  focus?: string;
  Prose: ComponentType<{ children: string }>;
};

export function artifactUrl(link: ArtifactLink | undefined): string {
  if (!link) return "";
  return link.link || `${location.origin}${link.link_path}`;
}

const at = (prefix: string, value: unknown) =>
  parseInstant(value as Instant) ? (
    <RelativeTime value={value as Instant} prefix={prefix} />
  ) : (
    prefix.trim()
  );

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function expiryFrom(
  choice: string,
  date: string,
  now = Date.now(),
): string {
  if (choice === "7" || choice === "30")
    return new Date(now + Number(choice) * 86400000).toISOString();
  if (choice === "date" && date) {
    const [y, m, d] = date.split("-").map(Number);
    return new Date(y, m - 1, d, 23, 59, 59).toISOString();
  }
  return "";
}

export default function Shared({ header, notes, tasks, focus, Prose }: Props) {
  const phone = usePhone();
  const [creating, setCreating] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [links, setLinks] = useState<Record<string, ArtifactLink>>({});
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<SharedFilter | null>(() =>
    sharedFilterFromHash(location.hash),
  );

  const load = useCallback(async () => {
    try {
      const [active, archived, published] = await Promise.all([
        crewApi.read("artifacts"),
        crewApi.read("artifacts", { archived: true }),
        crewApi.artifactLinks(),
      ]);
      setRows([...active, ...archived]);
      setLinks(Object.fromEntries(published.map((l) => [l.id, l])));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Could not load artifacts."));
      setRows((r) => r ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!focus || !rows) return;
    document
      .getElementById(`artifact-${focus}`)
      ?.scrollIntoView?.({ block: "start" });
  }, [focus, rows]);

  const counts = Object.fromEntries(
    sharedFilters.map((f) => [
      f,
      (rows ?? []).filter((r) => filterOf(artifactState(r)) === f).length,
    ]),
  ) as Record<SharedFilter, number>;

  const focusedRow = focus ? rows?.find((r) => r.id === focus) : undefined;
  const filter =
    chosen ??
    defaultSharedFilter(
      counts,
      focusedRow ? filterOf(artifactState(focusedRow)) : undefined,
    );
  const shown = (rows ?? []).filter(
    (r) => r.id === focus || filterOf(artifactState(r)) === filter,
  );
  const shownIds = shown.map((r) => r.id);
  const focusIndex = focus ? shownIds.indexOf(focus) : -1;
  const stepTo = (step: Step) => {
    const id = focusIndex >= 0 ? shownIds[focusIndex + step] : undefined;
    if (id) location.hash = `#/shared/${id}`;
  };
  const stepRef = useRef(stepTo);
  stepRef.current = stepTo;
  useEffect(() => {
    if (focusIndex < 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open], .crew-page-preview")) return;
      const step = listKeyStep(e, document.body);
      if (!step) return;
      e.preventDefault();
      stepRef.current(step);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [focusIndex]);

  const select = (next: SharedFilter) => {
    setChosen(next);
    if (!focus)
      history.replaceState(
        null,
        "",
        location.pathname + location.search + sharedHash(next),
      );
  };

  if (!rows)
    return (
      <p className="text-sm text-[var(--pc-text-muted)]">
        {t("Loading artifacts…")}
      </p>
    );

  const newDraftButton = phone ? (
    <Button
      variant="primary"
      size="icon"
      className="crew-micon crew-madd"
      aria-label={t("New draft")}
      title={t("New draft")}
      onClick={() => setCreating(true)}
    >
      <Plus size={16} />
    </Button>
  ) : (
    <Button
      variant="primary"
      aria-label={t("＋ New draft")}
      onClick={() => setCreating(true)}
    >
      <Plus size={15} aria-hidden="true" />
      <span>{t("＋ New draft").replace(/^＋\s*/, "")}</span>
    </Button>
  );

  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

  return (
    <section
      className="space-y-5"
      aria-label={t("Shared artifacts")}
    >
      {rows.length > 0 &&
        (header ? (
          createPortal(newDraftButton, header)
        ) : (
          <div className="flex justify-end">{newDraftButton}</div>
        ))}

      {rows.length > 0 && !phone && (
        <div
          className="crew-shared-status-row pc-tabs-list crew-agent-row"
          role="group"
          aria-label={t("Filter by status")}
        >
          {sharedFilters.map((f) => (
            <button
              key={f}
              type="button"
              className="pc-tabs-tab crew-agent-chip"
              aria-pressed={filter === f}
              data-selected={filter === f ? "" : undefined}
              aria-label={tn(
                counts[f],
                "{name}, {n} shared page",
                "{name}, {n} shared pages",
                { name: filterLabel(f) },
              )}
              title={f === "ended" ? t("Revoked or expired") : undefined}
              onClick={() => select(f)}
            >
              {filterLabel(f)}
              <span className="crew-agent-chip-count ml-1.5 px-1.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] tabular-nums">
                {counts[f]}
              </span>
            </button>
          ))}
        </div>
      )}

      {rows.length > 0 && phone && (
        <ColumnSwitcher
          className="crew-shared-switcher"
          item="status"
          pickerLabel="Show artifacts"
          noun={["shared page", "shared pages"]}
          columns={sharedFilters.map((f) => ({
            status: f,
            label: filterLabel(f),
            count: counts[f],
            hint: f === "ended" ? t("Revoked or expired") : undefined,
          }))}
          current={filter}
          onSelect={(f) => select(f as SharedFilter)}
        />
      )}

      {error && (
        <p role="alert" className="crew-alert">
          {error}
        </p>
      )}

      {!rows.length && !error && (
        <section
          className="pc-card p-12 text-center space-y-3"
          aria-labelledby="crew-first-shared"
        >
          <div
            className="mx-auto w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center"
            aria-hidden="true"
          >
            <Share2 size={22} />
          </div>
          <h2 id="crew-first-shared" className="text-lg font-semibold m-0">
            {t("Nothing shared yet")}
          </h2>
          <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
            {t("Start a draft. You can publish it when it’s ready.")}
          </p>
          <div className="pt-2">
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={15} />
              {t("Create draft")}
            </Button>
          </div>
        </section>
      )}

      {creating && (
        <NewSharedPage
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setChosen("drafts");
            location.hash = "#/shared/" + id;
            void load();
          }}
        />
      )}

      {rows.length > 0 && !shown.length && (
        <div className="pc-card p-10 text-center text-sm text-[var(--pc-text-muted)]">
          {t("No artifacts with this status.")}
        </div>
      )}

      <ol className="crew-shared-list space-y-4 m-0 p-0 list-none">
        {shown.map((row) => (
          <ArtifactCard
            key={`${row.id}-${row.revision}`}
            row={row}
            link={links[row.id]}
            target={byId[val(row, "merged_into") || val(row, "replaces")]}
            focused={row.id === focus}
            listNav={
              row.id === focus && focusIndex >= 0 ? (
                <ListNavCluster
                  noun="shared page"
                  index={focusIndex}
                  count={shownIds.length}
                  previous={focusIndex > 0 ? () => stepTo(-1) : undefined}
                  next={
                    focusIndex < shownIds.length - 1
                      ? () => stepTo(1)
                      : undefined
                  }
                />
              ) : undefined
            }
            notes={notes}
            tasks={tasks}
            Prose={Prose}
            reload={load}
          />
        ))}
      </ol>
    </section>
  );
}

const stateLabels: Record<State, string> = {
  draft: "Draft",
  published: "Published",
  expired: "Expired",
  revoked: "Revoked",
  archived: "Archived",
};

const stateChipClass: Record<State, string> = {
  published: "pc-chip--published",
  draft: "pc-chip--draft",
  expired: "pc-chip--archived",
  revoked: "pc-chip--archived",
  archived: "pc-chip--archived",
};

function ArtifactCard({
  row,
  link,
  target,
  focused,
  listNav,
  notes,
  tasks,
  Prose,
  reload,
}: {
  row: Row;
  link?: ArtifactLink;
  target?: Row;
  focused: boolean;
  listNav?: ReactNode;
  notes: Row[];
  tasks: Row[];
  Prose: ComponentType<{ children: string }>;
  reload: () => Promise<void>;
}) {
  const state = artifactState(row);
  const pending = row.pending_changes === true;
  const updates = val(row, "replaces");
  const mergedInto = val(row, "merged_into");
  const targetLive = !!target && artifactState(target) === "published";
  const [editing, setEditing] = useState(
    () => focused && state === "draft" && !val(row, "body"),
  );
  const [choosing, setChoosing] = useState(false);
  const [expiring, setExpiring] = useState(false);
  const [expiryChoice, setExpiryChoice] = useState("none");
  const [expiryDate, setExpiryDate] = useState("");
  const [preview, setPreview] = useState(focused && state === "draft");
  const [title, setTitle] = useState(val(row, "title"));
  const [body, setBody] = useState(val(row, "body"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const url = state === "published" ? artifactUrl(link) : "";

  const run = async (action: string, data: Record<string, unknown> = {}) => {
    setBusy(true);
    setError("");
    try {
      await crewApi.write(action, data, row);
      setEditing(false);
      setChoosing(false);
      setExpiring(false);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("That did not work."));
    } finally {
      setBusy(false);
    }
  };

  const sources = list(row, "sources").map((id) => {
    const note = notes.find((n) => n.id === id);
    const task = note ? undefined : tasks.find((t) => t.id === id);
    const item = note || task;
    return {
      id,
      title: item ? val(item, "title") : t("Unavailable item"),
      href: item ? itemPath(note ? "note" : "task", item) : "",
    };
  });
  const views = Number(row.view_count) || 0;
  const everPublished = Number(row.published_revision) > 0;
  const expires = val(row, "expires_at");

  return (
    <li
      id={`artifact-${row.id}`}
      className={`crew-artifact pc-card p-4 sm:p-5 flex flex-col gap-3.5 transition-colors ${
        focused ? "crew-artifact-focused border-[var(--pc-accent)] ring-1 ring-[var(--pc-accent)]/30" : ""
      }`}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <h3 className="text-base font-semibold leading-snug m-0 break-words">
            <a
              className="text-[var(--pc-text)] hover:text-[var(--pc-accent)] no-underline"
              href={`#/shared/${row.id}`}
            >
              {val(row, "title")}
            </a>
          </h3>
          <span className={`pc-chip ${stateChipClass[state]}`}>
            {t(stateLabels[state])}
          </span>
          {pending && (
            <span className="pc-chip pc-chip--warn">
              {t("Changes not live")}
            </span>
          )}
        </div>
        {listNav}
      </header>

      {mergedInto && (
        <div className="text-xs text-[var(--pc-text-muted)] space-y-1">
          <p className="m-0">
            {t("Merged into")}{" "}
            {target ? (
              <a
                href={`#/shared/${target.id}`}
                className="text-[var(--pc-accent)] font-medium hover:underline"
              >
                {val(target, "title")}
              </a>
            ) : (
              t("an unavailable artifact")
            )}
            {val(row, "merged_at") ? (
              <>
                {" "}
                <RelativeTime value={val(row, "merged_at")} />
              </>
            ) : (
              ""
            )}
          </p>
          <p className="m-0">
            {targetLive ? t("Its content is live in that link.") + " " : ""}
            {t("Restore brings back this draft only; the link does not change.")}
          </p>
        </div>
      )}

      {updates && !mergedInto && (
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          {t("Update of:")}{" "}
          {target ? (
            <a
              href={`#/shared/${target.id}`}
              className="text-[var(--pc-accent)] font-medium hover:underline"
            >
              {val(target, "title")}
            </a>
          ) : (
            t("an unavailable artifact")
          )}
          {target && !targetLive ? t(" (its link no longer works)") : ""}
        </p>
      )}

      <p className="text-xs text-[var(--pc-text-muted)] m-0">
        {[
          state === "published" && val(row, "published_at")
            ? at(t("Published "), row.published_at)
            : "",
          Number(row.published_revision) > 1
            ? t("revision {n}", { n: String(row.published_revision) })
            : "",
          state === "published"
            ? expires
              ? at(t("expires "), expires)
              : t("no expiry")
            : "",
          state === "expired" ? at(t("Expired "), expires) : "",
          state === "revoked" ? at(t("Revoked "), row.revoked_at) : "",
          state === "archived" ? at(t("Archived "), row.archived_at) : "",
          everPublished ? tn(views, "{n} view", "{n} views") : "",
          everPublished
            ? row.last_viewed_at
              ? at(t("last opened "), row.last_viewed_at)
              : t("never opened")
            : "",
          val(row, "created_by_agent")
            ? t("drafted by {agent}", { agent: val(row, "created_by_agent") })
            : "",
        ]
          .filter(Boolean)
          .map((part, i) => (
            <Fragment key={i}>
              {i > 0 && " · "}
              {part}
            </Fragment>
          ))}
      </p>

      {url && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] px-2.5 sm:px-3 py-1.5">
            <input
              readOnly
              aria-label={t("Link to {title}", { title: val(row, "title") })}
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 bg-transparent border-0 text-xs font-mono text-[var(--pc-text)] py-1 focus:outline-none truncate"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <CopyControl
                className="!w-8 !h-8 !rounded-lg !bg-[var(--pc-surface)] !border-[var(--pc-border-strong)] hover:!bg-[var(--pc-surface-subtle)] [--copy-glyph-size:15px]"
                copy={() => copyText(url)}
                label={t("Copy link")}
                successLabel={t("Link copied")}
                onResult={(ok) => setCopyFailed(!ok)}
              />
              <a
                className="pc-btn pc-btn--secondary !w-8 !h-8 !p-0"
                title={t("Open")}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("Open {title} in a new tab", {
                  title: val(row, "title"),
                })}
                onClick={(e) => {
                  if (!isStandaloneDisplay()) return;
                  e.preventDefault();
                  setPreviewing(true);
                }}
              >
                <ExternalLink size={15} />
              </a>
            </div>
            {previewing && (
              <PagePreview
                url={url}
                title={val(row, "published_title") || val(row, "title")}
                backLabel={t("Back to Shared")}
                onClose={() => setPreviewing(false)}
              />
            )}
          </div>
          {copyFailed && (
            <span role="alert" className="block text-xs text-[var(--pc-danger)]">
              {t("Could not copy automatically. Copy it from the box.")}
            </span>
          )}
        </div>
      )}

      {(state === "expired" || state === "revoked") && (
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          {t(
            "The link no longer works: visitors see “This link is no longer available”. Publishing again gives a new link.",
          )}
        </p>
      )}

      {sources.length > 0 && (
        <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0">
          <span className="font-medium text-[var(--pc-text)]">{t("Sources:")}</span>{" "}
          {sources.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ", "}
              {s.href ? (
                <a
                  href={s.href}
                  className="text-[var(--pc-accent)] hover:underline"
                >
                  {s.title}
                </a>
              ) : (
                s.title
              )}
            </span>
          ))}
        </p>
      )}

      {pending && (
        <p className="text-xs text-[var(--pc-warn)] m-0">
          {t(
            "The draft differs from the published page. Update content to put it live under the same link.",
          )}
        </p>
      )}

      {editing ? (
        <form
          className="space-y-4 pt-2 border-t border-[var(--pc-border)]"
          onSubmit={(e) => {
            e.preventDefault();
            const data: Record<string, unknown> = {};
            if (title !== val(row, "title")) data.title = title;
            if (body !== val(row, "body")) data.body = body;
            if (!Object.keys(data).length) setEditing(false);
            else void run("artifact.update", data);
          }}
        >
          <label className="crew-field">
            <span>{t("Title")}</span>
            <AutoTextarea
              aria-label={t("Artifact title")}
              value={title}
              maxLength={300}
              required
              onValue={setTitle}
            />
          </label>
          <MarkdownField label={t("Page")} value={body} onChange={setBody} />
          <div className="flex items-center gap-2 flex-wrap">
            <Button type="submit" variant="primary" size="sm" disabled={busy}>
              {t("Save draft")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => {
                setTitle(val(row, "title"));
                setBody(val(row, "body"));
                setEditing(false);
              }}
            >
              {t("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {preview && (
            <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/50 p-4">
              {val(row, "body").trim() ? (
                <Prose>{val(row, "body")}</Prose>
              ) : (
                <p className="text-sm text-[var(--pc-text-muted)] m-0">
                  {t("Nothing written yet.")}
                </p>
              )}
            </div>
          )}

          {choosing && (
            <div
              className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/60 p-4 space-y-3"
              role="group"
              aria-label={t("How to publish this update")}
            >
              <p className="text-sm font-medium m-0">
                {t("This draft updates “{title}”.", {
                  title: target ? val(target, "title") : "",
                })}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy || !targetLive}
                  onClick={() =>
                    void run("artifact.publish", { mode: "replace" })
                  }
                >
                  {t("Replace the existing link's content")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run("artifact.publish", { mode: "new" })}
                >
                  {t("Publish as a new link")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setChoosing(false)}
                >
                  {t("Cancel")}
                </Button>
              </div>
              <small className="block text-xs text-[var(--pc-text-muted)]">
                {targetLive
                  ? t(
                      "Replace keeps the same link and shows this draft from now on; the earlier version stays in history and this draft is archived.",
                    )
                  : t(
                      "The link this draft updates no longer works, so it can only be published as a new link.",
                    )}
              </small>
            </div>
          )}

          {expiring && (
            <form
              className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/60 p-3.5 flex flex-wrap items-end gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                void run("artifact.set_expiry", {
                  expires_at: expiryFrom(expiryChoice, expiryDate),
                });
              }}
            >
              <label className="space-y-1 text-xs font-medium">
                <span>{t("Link expires")}</span>
                <select
                  aria-label={t("Link expires")}
                  value={expiryChoice}
                  className="pc-select !w-auto text-xs"
                  onChange={(e) => setExpiryChoice(e.target.value)}
                >
                  <option value="none">{t("Never")}</option>
                  <option value="7">{t("In 7 days")}</option>
                  <option value="30">{t("In 30 days")}</option>
                  <option value="date">{t("On a date…")}</option>
                </select>
              </label>
              {expiryChoice === "date" && (
                <input
                  type="date"
                  aria-label={t("Expiry date")}
                  required
                  value={expiryDate}
                  min={localDate(new Date())}
                  className="pc-input !w-auto text-xs"
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              )}
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
                {t("Save expiry")}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setExpiring(false)}
              >
                {t("Cancel")}
              </Button>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--pc-border)]">
            {state !== "published" && state !== "archived" && !choosing && (
              <div className="w-full flex flex-wrap items-center gap-2.5 pb-1">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    updates && state === "draft"
                      ? setChoosing(true)
                      : void run("artifact.publish")
                  }
                >
                  {state === "draft"
                    ? t("Publish")
                    : t("Publish again with a new link")}
                </Button>
                <small className="text-xs text-[var(--pc-text-muted)]">
                  {publishRisk()}
                  {state !== "draft"
                    ? " " + t("The old link never works again.")
                    : ""}
                </small>
              </div>
            )}
            {state === "published" && pending && (
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void run("artifact.replace")}
              >
                {t("Update content (same link)")}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => setPreview((p) => !p)}
            >
              {preview ? t("Hide draft") : t("Show draft")}
            </Button>
            {state !== "archived" && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setEditing(true)}
              >
                {t("Edit draft")}
              </Button>
            )}
            {state === "published" && !expiring && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setExpiryChoice(expires ? "date" : "none");
                  setExpiryDate(
                    expires ? localDate(new Date(Date.parse(expires))) : "",
                  );
                  setExpiring(true);
                }}
              >
                {t("Set expiry")}
              </Button>
            )}
            {state === "published" && (
              <Button
                variant="ghost"
                size="sm"
                className="sm:ml-auto !border !border-[var(--pc-danger)]/25 bg-[var(--pc-danger-soft)]/40 text-[var(--pc-danger)] hover:!bg-[var(--pc-danger-soft)] hover:!text-[var(--pc-danger)]"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      t(
                        "Revoke this link? It stops working at once for everyone who has it.",
                      ),
                    )
                  )
                    void run("artifact.revoke");
                }}
              >
                {t("Revoke")}
              </Button>
            )}
            {state === "draft" && (
              <Button
                variant="ghost"
                size="sm"
                className="sm:ml-auto !border !border-[var(--pc-danger)]/25 bg-[var(--pc-danger-soft)]/40 text-[var(--pc-danger)] hover:!bg-[var(--pc-danger-soft)] hover:!text-[var(--pc-danger)]"
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      t(
                        "Discard this draft? It moves to Archived, where you can restore it.",
                      ),
                    )
                  )
                    void run("artifact.archive");
                }}
              >
                {t("Discard")}
              </Button>
            )}
            {(state === "expired" || state === "revoked") && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void run("artifact.archive")}
              >
                {t("Archive")}
              </Button>
            )}
            {state === "archived" && (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void run("artifact.restore")}
              >
                {t("Restore")}
              </Button>
            )}
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="crew-alert">
          {error}
        </p>
      )}
    </li>
  );
}
