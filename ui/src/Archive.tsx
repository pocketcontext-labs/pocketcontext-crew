import { useEffect, useMemo, useState } from "react";
import { Archive as ArchiveIcon, RotateCcw, Search } from "lucide-react";
import { list, val, type Row } from "./crewApi";
import { t, tn } from "./i18n";
import { RelativeTime } from "./relativeTime";
import { Button } from "./components/ui/primitives";

export const archiveTabs = ["tasks", "notes", "buckets", "agents"] as const;
export type ArchiveTab = (typeof archiveTabs)[number];
export type ArchiveCollection = ArchiveTab;
type ArchiveSort = "archived" | "title";
export type ArchiveState = {
  tab: ArchiveTab;
  query: string;
  sort: ArchiveSort;
  filter: string;
};
export const archivePageSize = 50;

const tabLabels: Record<ArchiveTab, string> = {
  tasks: "Tasks",
  notes: "Notes",
  buckets: "Buckets",
  agents: "Inactive agents",
};

function tabTexts(tab: ArchiveTab) {
  switch (tab) {
    case "tasks":
      return {
        search: t("Search archived tasks by title"),
        noQuery: (q: string) => t("No archived tasks match “{q}”.", { q }),
        noFilter: t("No archived tasks match this filter."),
        empty: t(
          "No archived tasks. Anything you archive appears here and can be restored.",
        ),
      };
    case "notes":
      return {
        search: t("Search archived notes by title"),
        noQuery: (q: string) => t("No archived notes match “{q}”.", { q }),
        noFilter: t("No archived notes match this filter."),
        empty: t(
          "No archived notes. Anything you archive appears here and can be restored.",
        ),
      };
    case "buckets":
      return {
        search: t("Search archived buckets by title"),
        noQuery: (q: string) => t("No archived buckets match “{q}”.", { q }),
        noFilter: t("No archived buckets match this filter."),
        empty: t(
          "No archived buckets. Anything you archive appears here and can be restored.",
        ),
      };
    case "agents":
      return {
        search: t("Search inactive agents by title"),
        noQuery: (q: string) => t("No inactive agents match “{q}”.", { q }),
        noFilter: t("No inactive agents match this filter."),
        empty: t("No inactive agents. Deactivated agents appear here."),
      };
  }
}

const defaultState: ArchiveState = {
  tab: "tasks",
  query: "",
  sort: "archived",
  filter: "",
};

export function archiveStateFromHash(hash: string): ArchiveState {
  const query = /^#\/archive\?(.*)$/.exec(hash)?.[1];
  if (query === undefined) return defaultState;
  const params = new URLSearchParams(query);
  const tab = params.get("tab") as ArchiveTab | null;
  return {
    tab: tab && archiveTabs.includes(tab) ? tab : "tasks",
    query: (params.get("q") ?? "").slice(0, 200),
    sort: params.get("sort") === "title" ? "title" : "archived",
    filter: (params.get("filter") ?? "").slice(0, 200),
  };
}

export function archiveStateHash(state: ArchiveState): string {
  const params = new URLSearchParams();
  if (state.tab !== "tasks") params.set("tab", state.tab);
  if (state.query) params.set("q", state.query);
  if (state.sort !== "archived") params.set("sort", state.sort);
  if (state.filter && (state.tab === "tasks" || state.tab === "notes"))
    params.set("filter", state.filter);
  const query = params.toString();
  return "#/archive" + (query ? `?${query}` : "");
}

const title = (row: Row) => val(row, "title") || val(row, "name");
const archivedTime = (row: Row) => Date.parse(val(row, "archived_at")) || 0;

function ArchivedLine({ row }: { row: Row }) {
  const at = archivedTime(row);
  const by = val(row, "archived_by");
  if (!at)
    return (
      <>
        {by
          ? t("Archived by {by}", { by })
          : t("Revision {n}", { n: String(row.revision) })}
      </>
    );
  return (
    <>
      <RelativeTime value={at} prefix={t("Archived ")} />
      {by ? t(" by {by}", { by }) : ""}
    </>
  );
}

export type RestoreItem = { collection: ArchiveCollection; row: Row };

export default function Archive({
  archived,
  buckets,
  busy,
  restore,
}: {
  archived: Record<string, Row[]>;
  buckets: Row[];
  busy: boolean;
  restore: (items: RestoreItem[]) => void;
}) {
  const [state, setState] = useState(() => archiveStateFromHash(location.hash));
  const [shown, setShown] = useState(archivePageSize);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const next = archiveStateHash(state);
    if (location.hash !== next)
      history.replaceState(
        null,
        "",
        location.pathname + location.search + next,
      );
  }, [state]);

  useEffect(() => {
    const receive = () => {
      if (/^#\/archive(?:\?|$)/.test(location.hash))
        setState(archiveStateFromHash(location.hash));
    };
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);

  const update = (changes: Partial<ArchiveState>) => {
    setState((current) => ({ ...current, ...changes }));
    setShown(archivePageSize);
    setSelected(new Set());
  };

  const bucketName = useMemo(() => {
    const names = new Map<string, string>();
    for (const b of [...buckets, ...(archived.buckets ?? [])])
      names.set(b.id, val(b, "name"));
    return (id: string) => names.get(id) ?? t("Unknown bucket");
  }, [buckets, archived.buckets]);

  const archivedBuckets = useMemo(
    () => new Map((archived.buckets ?? []).map((b) => [b.id, b])),
    [archived.buckets],
  );
  const counts = Object.fromEntries(
    archiveTabs.map((tab) => [tab, (archived[tab] ?? []).length]),
  ) as Record<ArchiveTab, number>;

  const rows = archived[state.tab] ?? [];
  const hiddenNotes =
    state.tab === "notes" ? rows.filter((x) => !x.archived) : [];
  const own = state.tab === "notes" ? rows.filter((x) => x.archived) : rows;
  const needle = state.query.trim().toLowerCase();
  const matches = (row: Row) =>
    (!needle || title(row).toLowerCase().includes(needle)) &&
    (!state.filter ||
      (state.tab === "tasks"
        ? list(row, "labels").some(
            (l) => l.toLowerCase() === state.filter.toLowerCase(),
          )
        : state.tab === "notes"
          ? val(row, "bucket") === state.filter
          : true));
  const filtered = own
    .filter(matches)
    .sort((a, b) =>
      state.sort === "title"
        ? title(a).localeCompare(title(b), undefined, { sensitivity: "base" })
        : archivedTime(b) - archivedTime(a) || title(a).localeCompare(title(b)),
    );
  const visible = filtered.slice(0, shown);
  const byBucket = new Map<string, Row[]>();
  for (const note of hiddenNotes.filter(matches)) {
    const id = val(note, "bucket");
    byBucket.set(id, [...(byBucket.get(id) ?? []), note]);
  }
  const groups = [...byBucket.entries()].sort((a, b) =>
    bucketName(a[0]).localeCompare(bucketName(b[0])),
  );

  const filterOptions =
    state.tab === "tasks"
      ? [
          ...new Map(
            own
              .flatMap((x) => list(x, "labels"))
              .map((l) => [l.toLowerCase(), l]),
          ).values(),
        ]
          .sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: "base" }),
          )
          .map((l) => ({ value: l, label: l }))
      : state.tab === "notes"
        ? [...new Set(rows.map((x) => val(x, "bucket")))]
            .map((id) => ({ value: id, label: bucketName(id) }))
            .sort((a, b) => a.label.localeCompare(b.label))
        : [];
  const selectedRows = filtered.filter((x) => selected.has(x.id));
  const allVisibleSelected =
    visible.length > 0 && visible.every((x) => selected.has(x.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const texts = tabTexts(state.tab);

  return (
    <div className="space-y-4">
      {/* Tabs (Forms & Links underline tab style) */}
      <div
        className="pc-tabs-list"
        role="tablist"
        aria-label={t("Archive categories")}
      >
        {archiveTabs.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`crew-archive-tab-${tab}`}
            aria-selected={state.tab === tab}
            aria-controls="crew-archive-panel"
            className="pc-tabs-tab"
            onClick={() => update({ tab, filter: "" })}
          >
            {t(tabLabels[tab])}{" "}
            <span className="text-xs opacity-70 tabular-nums">
              ({counts[tab]})
            </span>
          </button>
        ))}
      </div>

      <div
        id="crew-archive-panel"
        role="tabpanel"
        aria-labelledby={`crew-archive-tab-${state.tab}`}
        className="space-y-4"
      >
        {/* Filter toolbar card */}
        <div className="pc-card p-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--pc-text-muted)] pointer-events-none"
            />
            <input
              type="search"
              aria-label={texts.search}
              placeholder={t("Search by title")}
              value={state.query}
              onChange={(e) => update({ query: e.target.value })}
              className="pc-input h-9 pl-8 text-sm"
            />
          </div>
          {filterOptions.length > 0 && (
            <select
              aria-label={
                state.tab === "tasks"
                  ? t("Filter by label")
                  : t("Filter by bucket")
              }
              value={state.filter}
              onChange={(e) => update({ filter: e.target.value })}
              className="pc-select !w-auto h-9 text-sm"
            >
              <option value="">
                {state.tab === "tasks" ? t("All labels") : t("All buckets")}
              </option>
              {filterOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label={t("Sort archive")}
            value={state.sort}
            onChange={(e) => update({ sort: e.target.value as ArchiveSort })}
            className="pc-select !w-auto h-9 text-sm"
          >
            <option value="archived">{t("Archived, newest first")}</option>
            <option value="title">{t("Title, A to Z")}</option>
          </select>
        </div>

        {/* Bulk action bar */}
        {filtered.length > 0 && (
          <div className="flex items-center justify-between gap-3 flex-wrap px-1">
            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  className="accent-[var(--pc-accent)] w-4 h-4"
                  onChange={(e) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      for (const x of visible)
                        if (e.target.checked) next.add(x.id);
                        else next.delete(x.id);
                      return next;
                    })
                  }
                />
                {t("Select shown")}
              </label>
              <span
                role="status"
                className="text-[var(--pc-text-muted)] tabular-nums"
              >
                {tn(filtered.length, "{n} item", "{n} items")}
                {selectedRows.length
                  ? t(" · {n} selected", { n: selectedRows.length })
                  : ""}
              </span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || !selectedRows.length}
              onClick={() => {
                restore(
                  selectedRows.map((row) => ({ collection: state.tab, row })),
                );
                setSelected(new Set());
              }}
            >
              <RotateCcw size={13} />
              {selectedRows.length
                ? t("Restore selected ({n})", { n: selectedRows.length })
                : t("Restore selected")}
            </Button>
          </div>
        )}

        {/* Hidden notes grouped by archived bucket */}
        {groups.map(([bucketId, notes]) => {
          const bucket = archivedBuckets.get(bucketId);
          const open = openGroups.has(bucketId);
          return (
            <div
              className="pc-card p-4 space-y-2.5 bg-[var(--pc-surface-subtle)]/50"
              key={bucketId}
            >
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="space-y-1">
                  <strong className="block text-sm font-medium">
                    {tn(
                      notes.length,
                      "{n} note hidden by archived bucket {bucket}",
                      "{n} notes hidden by archived bucket {bucket}",
                      { bucket: bucketName(bucketId) },
                    )}
                  </strong>
                  <button
                    type="button"
                    className="text-xs font-medium text-[var(--pc-accent)] hover:underline bg-transparent border-0 p-0 cursor-pointer"
                    aria-expanded={open}
                    onClick={() =>
                      setOpenGroups((current) => {
                        const next = new Set(current);
                        if (open) next.delete(bucketId);
                        else next.add(bucketId);
                        return next;
                      })
                    }
                  >
                    {open ? t("Hide notes") : t("Show notes")}
                  </button>
                </div>
                {bucket && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      restore([{ collection: "buckets", row: bucket }])
                    }
                  >
                    <RotateCcw size={13} />
                    {t("Restore bucket")}
                  </Button>
                )}
              </div>
              {open && (
                <ul className="space-y-1 text-xs text-[var(--pc-text-muted)] pl-4 list-disc m-0">
                  {notes.map((note) => (
                    <li key={note.id}>{title(note)}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}

        {!filtered.length && !groups.length && (
          <div className="pc-card p-12 text-center space-y-2.5">
            <ArchiveIcon
              size={24}
              className="mx-auto text-[var(--pc-text-muted)]"
            />
            <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
              {needle
                ? texts.noQuery(state.query.trim())
                : state.filter
                  ? texts.noFilter
                  : texts.empty}
            </p>
          </div>
        )}

        {visible.length > 0 && (
          <ul
            className="crew-archive-list pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden"
            aria-label={t(tabLabels[state.tab])}
          >
            {visible.map((x) => (
              <li
                className="crew-archive-row flex items-center gap-3 px-4 py-3 hover:bg-[var(--pc-surface-subtle)]/50 transition-colors"
                key={x.id}
              >
                <input
                  type="checkbox"
                  aria-label={t("Select {title}", { title: title(x) })}
                  checked={selected.has(x.id)}
                  className="accent-[var(--pc-accent)] w-4 h-4 shrink-0"
                  onChange={(e) => toggle(x.id, e.target.checked)}
                />
                <div className="min-w-0 flex-1">
                  <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                    {title(x)}
                  </strong>
                  <small className="text-xs text-[var(--pc-text-muted)]">
                    <ArchivedLine row={x} />
                    {state.tab === "notes"
                      ? ` · ${bucketName(val(x, "bucket"))}`
                      : ""}
                  </small>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  aria-label={t("Restore {title}", { title: title(x) })}
                  onClick={() => restore([{ collection: state.tab, row: x }])}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{t("Restore")}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}

        {filtered.length > visible.length && (
          <div className="flex justify-center">
            <Button
              variant="secondary"
              onClick={() => setShown((n) => n + archivePageSize)}
            >
              {t("Show more ({n} left)", {
                n: filtered.length - visible.length,
              })}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
