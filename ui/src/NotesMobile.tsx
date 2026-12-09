import { Check, Search } from "lucide-react";
import { ExcerptContent } from "./ExcerptContent";
import { markdownExcerpt } from "./markdownText";
import { val, type Row } from "./crewApi";
import { t } from "./i18n";
import { noteSorts, type NoteSort } from "./itemLink";
import { Sheet } from "./MobileChrome";
import { RelativeTime } from "./relativeTime";

export const phoneNoteSortLabels: Record<NoteSort, string> = {
  updated: "Last updated",
  created: "Newest first",
  title: "Name",
  bucket: "Bucket",
};

export function NoteRows({
  notes,
  bucketName,
  onOpen,
}: {
  notes: Row[];
  bucketName: (id: string) => string;
  onOpen: (note: Row) => void;
}) {
  return (
    <div className="space-y-2.5">
      {notes.map((note) => (
        <button
          type="button"
          key={note.id}
          onClick={() => onOpen(note)}
          className="crew-note-row pc-card w-full p-4 text-left space-y-1 cursor-pointer hover:border-[var(--pc-border-strong)] transition-colors block"
        >
          <h3 className="text-sm font-semibold text-[var(--pc-text)] line-clamp-2 m-0">
            {val(note, "title")}
          </h3>
          <div className="text-xs text-[var(--pc-text-muted)] flex items-center gap-1.5">
            <span className="font-medium text-[var(--pc-accent)]">
              {bucketName(val(note, "bucket"))}
            </span>
            <span aria-hidden="true">·</span>
            <RelativeTime
              value={val(note, "updated")}
              fallback={t("Just now")}
            />
          </div>
          <p className="text-xs text-[var(--pc-text-muted)] truncate m-0">
            <ExcerptContent
              excerpt={markdownExcerpt(val(note, "body"), 180)}
              resolveTitles
            />
          </p>
        </button>
      ))}
    </div>
  );
}

export function NotesFilterSheet({
  onClose,
  search,
  onSearch,
  sort,
  onSort,
  agents,
  agent,
  onAgent,
  buckets,
  counts,
  total,
  selected,
  onSelect,
}: {
  buckets: Row[];
  counts: Map<string, number>;
  total: number;
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  search: string;
  onSearch: (text: string) => void;
  sort: NoteSort;
  onSort: (sort: NoteSort) => void;
  agents: Row[];
  agent: string;
  onAgent: (id: string) => void;
}) {
  return (
    <Sheet
      title={t("Filter and sort")}
      className="crew-filter-sheet"
      onClose={onClose}
    >
      <div className="relative">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--pc-text-muted)]"
        />
        <input
          type="search"
          aria-label={t("Search notes")}
          placeholder={t("Search notes")}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          className="pc-input pl-8"
        />
      </div>

      <fieldset className="crew-sheet-section">
        <legend>{t("Sort")}</legend>
        <div className="divide-y divide-[var(--pc-border)] rounded-xl border border-[var(--pc-border)] overflow-hidden">
          {noteSorts.map((key) => (
            <label
              key={key}
              className="flex items-center justify-between px-3.5 py-2.5 text-sm cursor-pointer bg-[var(--pc-surface)] hover:bg-[var(--pc-surface-subtle)]"
            >
              <input
                type="radio"
                name="crew-note-sort"
                value={key}
                checked={sort === key}
                onChange={() => onSort(key)}
                className="sr-only"
              />
              <span className={sort === key ? "font-medium text-[var(--pc-accent)]" : ""}>
                {t(phoneNoteSortLabels[key])}
              </span>
              {sort === key && (
                <Check size={15} className="text-[var(--pc-accent)]" />
              )}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="crew-sheet-section">
        <h3>{t("Bucket")}</h3>
        <select
          aria-label={t("Filter by bucket")}
          value={selected}
          onChange={(e) => onSelect(e.target.value)}
          className="pc-select"
        >
          <option value="">
            {t("All buckets")} · {total}
          </option>
          {buckets.map((bucket) => (
            <option key={bucket.id} value={bucket.id}>
              {val(bucket, "name")} · {counts.get(bucket.id) ?? 0}
            </option>
          ))}
        </select>
      </div>

      <div className="crew-sheet-section">
        <h3>{t("Agent")}</h3>
        <select
          aria-label={t("Filter by responsible agent")}
          value={agent}
          onChange={(e) => onAgent(e.target.value)}
          className="pc-select"
        >
          <option value="">{t("All agents")}</option>
          {agents.map((x) => (
            <option key={x.id} value={x.id}>
              {val(x, "name")}
            </option>
          ))}
        </select>
      </div>
    </Sheet>
  );
}
