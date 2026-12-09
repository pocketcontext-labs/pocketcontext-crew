import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { t, tn } from "./i18n";
import { Button } from "./components/ui/primitives";

export type SwitcherColumn = {
  status: string;
  label: string;
  count: number;
  hint?: string;
};

export default function ColumnSwitcher({
  columns,
  current,
  onSelect,
  item = "column",
  pickerLabel = "Columns",
  noun = ["task", "tasks"],
  className = "",
}: {
  columns: SwitcherColumn[];
  current: string;
  onSelect: (status: string) => void;
  item?: string;
  pickerLabel?: string;
  noun?: [string, string];
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const index = Math.max(
    0,
    columns.findIndex((c) => c.status === current),
  );
  const column = columns[index];
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  if (!column) return null;

  const bucket = item === "bucket";
  const status = item === "status";
  const previous = bucket
    ? t("Previous bucket")
    : status
      ? t("Previous status")
      : t("Previous column");
  const next = bucket
    ? t("Next bucket")
    : status
      ? t("Next status")
      : t("Next column");
  const count =
    noun[0] === "note"
      ? tn(column.count, "{n} note", "{n} notes")
      : noun[0] === "shared page"
        ? tn(column.count, "{n} shared page", "{n} shared pages")
        : tn(column.count, "{n} task", "{n} tasks");
  const where = { name: column.label, count, i: index + 1, total: columns.length };
  const nameLabel = bucket
    ? t("Bucket {name}, {count}, {i} of {total}. Choose a bucket", where)
    : status
      ? t("Status {name}, {count}, {i} of {total}. Choose a status", where)
      : t("Column {name}, {count}, {i} of {total}. Choose a column", where);
  const go = (to: number) => {
    const nextCol = columns[to];
    if (nextCol) onSelect(nextCol.status);
  };

  return (
    <div
      className={`crew-column-switcher sticky top-[56px] z-20 pc-card p-1.5 flex items-center justify-between gap-1 ${className}`.trim()}
      ref={root}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={previous}
        title={previous}
        disabled={index === 0}
        onClick={() => go(index - 1)}
      >
        <ChevronLeft size={16} />
      </Button>

      <button
        type="button"
        ref={toggle}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? `${id}-picker` : undefined}
        aria-label={nameLabel}
        title={column.hint}
        onClick={() => setOpen((value) => !value)}
        className="crew-switch-name flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg bg-transparent border-0 text-sm cursor-pointer hover:bg-[var(--pc-surface-subtle)] transition-colors"
      >
        <strong className="font-semibold text-[var(--pc-text)] truncate">
          {column.label}
        </strong>
        <span className="crew-switch-count text-xs font-semibold text-[var(--pc-accent)] tabular-nums">
          · {column.count}
        </span>
        <span className="text-xs text-[var(--pc-text-muted)] tabular-nums">
          {t("({i} of {total})", { i: index + 1, total: columns.length })}
        </span>
        <ChevronDown size={14} className="text-[var(--pc-text-muted)] shrink-0" />
      </button>

      <Button
        variant="ghost"
        size="icon"
        aria-label={next}
        title={next}
        disabled={index === columns.length - 1}
        onClick={() => go(index + 1)}
      >
        <ChevronRight size={16} />
      </Button>

      {open && (
        <div
          id={`${id}-picker`}
          role="group"
          aria-label={t(pickerLabel)}
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 pc-card p-1.5 shadow-lg max-h-[60dvh] overflow-y-auto space-y-0.5"
        >
          {columns.map((c) => {
            const active = c.status === column.status;
            return (
              <button
                type="button"
                key={c.status}
                aria-current={active ? "true" : undefined}
                onClick={() => {
                  setOpen(false);
                  onSelect(c.status);
                  toggle.current?.focus();
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm text-left border-0 cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] font-medium"
                    : "bg-transparent text-[var(--pc-text)] hover:bg-[var(--pc-surface-subtle)]"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{c.label}</div>
                  {c.hint && (
                    <div className="text-xs text-[var(--pc-text-muted)] truncate">
                      {c.hint}
                    </div>
                  )}
                </div>
                <span className="text-xs font-semibold tabular-nums opacity-80">
                  {c.count}
                </span>
                <span className="w-4 text-right font-semibold" aria-hidden="true">
                  {active ? "✓" : ""}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
