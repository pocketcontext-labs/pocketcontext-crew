import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Search as SearchIcon, X } from "lucide-react";
import { statuses, val, type Row } from "./crewApi";
import { t } from "./i18n";
import { markdownExcerpt } from "./markdownText";
import { ExcerptContent } from "./ExcerptContent";
import {
  failureText,
  matchNames,
  maxOffset,
  parseExcerpt,
  problemText,
  queryProblem,
  searchFailure,
  searchHash,
  serverQuery,
  type SearchFailure,
  type SearchHit,
  type SearchRequest,
  type SearchResult,
  searchCrew,
} from "./searchApi";
import { Button } from "./components/ui/primitives";

export const searchApi: {
  search: (
    request: SearchRequest,
    signal?: AbortSignal,
  ) => Promise<SearchResult>;
} = { search: searchCrew };

export const searchDebounceMs = 250;
const popupLimit = 10;
const groupLimit = 5;
const pageSize = 20;

type SourceForHit = (hit: SearchHit) => Row | undefined;

function SearchExcerpt({
  hit,
  sourceForHit,
}: {
  hit: SearchHit;
  sourceForHit: SourceForHit;
}) {
  const source = sourceForHit(hit);
  if (!source || source.revision !== hit.revision) return null;
  const parts = parseExcerpt(hit.excerpt);
  const fragment = parts
    .map((part) => part.text)
    .join("")
    .replace(/^…|…$/g, "");
  const fields = hit.collection === "tasks" ? ["description", "draft"] : ["body"];
  for (const field of fields) {
    const body = val(source, field);
    if (!body.includes(":::") || !body.includes(fragment)) continue;
    const excerpt = markdownExcerpt(body, 240);
    if (excerpt.structured)
      return (
        <span className="crew-excerpt flex flex-col gap-1.5 mt-1 text-xs leading-relaxed text-[var(--pc-text-muted)]">
          {excerpt.blocks.length > 0 && (
            <ExcerptContent excerpt={{ ...excerpt, text: "" }} />
          )}
          {excerpt.text && (
            <span className="line-clamp-2">{excerpt.text}</span>
          )}
        </span>
      );
  }
  if (!parts.length) return null;
  return (
    <span className="crew-excerpt block text-xs leading-relaxed text-[var(--pc-text-muted)] line-clamp-2 mt-0.5">
      {parts.map((part, index) =>
        part.mark ? <mark key={index}>{part.text}</mark> : part.text,
      )}
    </span>
  );
}

const statusLabel = (status?: string) => {
  const label = statuses.find(([key]) => key === status)?.[1];
  return label ? t(label) : t("Task");
};

export function hitMeta(hit: SearchHit): string {
  if (hit.collection === "notes") return hit.bucket_name || t("Note");
  return [statusLabel(hit.status), hit.assigned_agent_name]
    .filter(Boolean)
    .join(" · ");
}

function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement)
    return ![
      "button",
      "checkbox",
      "radio",
      "submit",
      "reset",
      "range",
      "color",
      "file",
      "image",
    ].includes(target.type);
  return false;
}

type Option =
  | { key: string; kind: "task" | "note"; hit: SearchHit }
  | { key: string; kind: "agent" | "bucket"; row: Row }
  | { key: string; kind: "all" };

type Live = {
  text: string;
  status: "idle" | "loading" | "done" | "error";
  hits: SearchHit[];
  failure?: Exclude<SearchFailure, "aborted">;
};

export function GlobalSearch({
  sourceForHit,
  agents,
  buckets,
  pageText,
  disabled,
  onOpenHit,
  onOpenAgent,
  onOpenBucket,
}: {
  sourceForHit: SourceForHit;
  agents: Row[];
  buckets: Row[];
  pageText: string | null;
  disabled: boolean;
  onOpenHit: (hit: SearchHit) => void;
  onOpenAgent: (row: Row) => void;
  onOpenBucket: (row: Row) => void;
}) {
  const id = useId();
  const listId = `${id}-results`;
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState(pageText ?? "");
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [active, setActive] = useState(-1);
  const [live, setLive] = useState<Live>({
    text: "",
    status: "idle",
    hits: [],
  });
  const ticket = useRef(0);

  useEffect(() => {
    if (pageText !== null) {
      setText(pageText);
      setOpen(false);
    }
  }, [pageText]);

  useEffect(() => {
    const mine = ++ticket.current;
    if (!open || queryProblem(text)) {
      setLive({ text, status: "idle", hits: [] });
      return;
    }
    setLive((current) => ({ ...current, status: "loading" }));
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchApi
        .search(
          { query: serverQuery(text), limit: popupLimit },
          controller.signal,
        )
        .then(
          (result) => {
            if (mine === ticket.current)
              setLive({ text, status: "done", hits: result.items });
          },
          (error) => {
            const failure = searchFailure(error);
            if (failure === "aborted" || mine !== ticket.current) return;
            setLive({ text, status: "error", hits: [], failure });
          },
        );
    }, searchDebounceMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, open]);

  useEffect(() => {
    if (!focusTick) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusTick]);

  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || e.defaultPrevented || e.altKey) return;
      const shortcut =
        (e.key === "/" && !e.metaKey && !e.ctrlKey) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k");
      if (!shortcut || typingIn(e.target)) return;
      e.preventDefault();
      setExpanded(true);
      setFocusTick((tick) => tick + 1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [disabled]);

  const problem = queryProblem(text);
  const agentMatches = useMemo(
    () => (problem ? [] : matchNames(agents, text).slice(0, groupLimit)),
    [agents, text, problem],
  );
  const bucketMatches = useMemo(
    () => (problem ? [] : matchNames(buckets, text).slice(0, groupLimit)),
    [buckets, text, problem],
  );
  const hits = problem ? [] : live.hits;
  const groups: { label: string; options: Option[] }[] = [
    {
      label: "Tasks",
      options: hits
        .filter((hit) => hit.collection === "tasks")
        .slice(0, groupLimit)
        .map((hit) => ({ key: `task-${hit.id}`, kind: "task", hit })),
    },
    {
      label: "Notes",
      options: hits
        .filter((hit) => hit.collection === "notes")
        .slice(0, groupLimit)
        .map((hit) => ({ key: `note-${hit.id}`, kind: "note", hit })),
    },
    {
      label: "Agents",
      options: agentMatches.map((row) => ({
        key: `agent-${row.id}`,
        kind: "agent",
        row,
      })),
    },
    {
      label: "Buckets",
      options: bucketMatches.map((row) => ({
        key: `bucket-${row.id}`,
        kind: "bucket",
        row,
      })),
    },
  ];
  const options: Option[] = [
    ...groups.flatMap((group) => group.options),
    ...(problem ? [] : [{ key: "all", kind: "all" } as Option]),
  ];
  const optionKeys = options.map((option) => option.key).join("|");
  useEffect(() => setActive(-1), [optionKeys]);
  const optionId = (index: number) => `${id}-option-${index}`;
  useEffect(() => {
    if (active < 0) return;
    document
      .getElementById(optionId(active))
      ?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const showPopup = open && text.trim() !== "";
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const seeAll = () => {
    close();
    setExpanded(false);
    const target = searchHash(text);
    if (location.hash !== target) location.hash = target;
  };
  const choose = (option: Option) => {
    if (option.kind === "all") return seeAll();
    close();
    setExpanded(false);
    if ("hit" in option) onOpenHit(option.hit);
    else if (option.kind === "agent") onOpenAgent(option.row);
    else onOpenBucket(option.row);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!showPopup) {
        if (text.trim()) setOpen(true);
        return;
      }
      if (!options.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((index) =>
        index < 0
          ? step > 0
            ? 0
            : options.length - 1
          : (index + step + options.length) % options.length,
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (showPopup && active >= 0 && options[active]) choose(options[active]);
      else if (!problem) seeAll();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (showPopup) close();
      else if (expanded) {
        setExpanded(false);
        toggleRef.current?.focus();
      }
    } else if (e.key === "Tab") close();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    close();
    if (!text.trim()) setExpanded(false);
  };

  const status = problem
    ? problem === "empty"
      ? ""
      : problemText(problem)
    : live.status === "error" && live.failure
      ? failureText(live.failure)
      : live.status === "loading" && !hits.length
        ? t("Searching…")
        : live.status === "done" && options.length === 1
          ? t("No tasks, notes, agents or buckets match “{q}”.", {
              q: text.trim(),
            })
          : "";

  let index = -1;
  const renderOption = (option: Option) => {
    index += 1;
    const mine = index;
    const isActive = mine === active;
    const props = {
      id: optionId(mine),
      role: "option" as const,
      "aria-selected": isActive,
      className: `px-3 py-2 rounded-lg cursor-pointer transition-colors ${
        isActive
          ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
          : "hover:bg-[var(--pc-surface-subtle)] text-[var(--pc-text)]"
      }`,
      onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
      onClick: () => choose(option),
      onMouseMove: () => {
        if (active !== mine) setActive(mine);
      },
    };
    if (option.kind === "all")
      return (
        <div
          key={option.key}
          className="border-t border-[var(--pc-border)] mt-1 pt-1"
        >
          <div
            {...props}
            className={`${props.className} text-xs font-semibold`}
          >
            {t("See all results for “{q}”", { q: text.trim() })}
          </div>
        </div>
      );
    if ("row" in option)
      return (
        <div key={option.key} {...props}>
          <strong className="block text-sm font-medium truncate">
            {val(option.row, "name")}
          </strong>
          <small className="block text-xs text-[var(--pc-text-muted)] truncate">
            {option.kind === "agent"
              ? t("Agent")
              : markdownExcerpt(val(option.row, "purpose"), undefined, String)
                  .text || t("Bucket")}
          </small>
        </div>
      );
    return (
      <div key={option.key} {...props}>
        <strong className="block text-sm font-medium truncate">
          {option.hit.title || t("Untitled")}
        </strong>
        <small className="block text-xs text-[var(--pc-text-muted)]">
          {hitMeta(option.hit)}
        </small>
        <SearchExcerpt hit={option.hit} sourceForHit={sourceForHit} />
      </div>
    );
  };

  return (
    <div
      className={`relative crew-global-search${expanded ? " expanded" : ""}`}
      onBlur={onBlur}
    >
      {/* Mobile icon toggle */}
      <button
        ref={toggleRef}
        type="button"
        className="md:hidden pc-btn pc-btn--ghost pc-btn--icon"
        aria-label={t("Search")}
        title={t("Search")}
        aria-expanded={expanded}
        onClick={() => {
          setExpanded(true);
          setFocusTick((tick) => tick + 1);
        }}
      >
        <SearchIcon size={16} />
      </button>

      {/* Mobile backdrop when expanded */}
      {expanded && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/25"
          aria-hidden="true"
          onClick={() => {
            close();
            setExpanded(false);
          }}
        />
      )}

      {/* Search field + results popup (always shown on md+, full-width overlay when expanded on mobile) */}
      <div
        className={
          expanded
            ? "fixed md:static inset-x-0 top-0 z-50 md:z-auto p-2.5 md:p-0 bg-[var(--pc-surface)] md:bg-transparent border-b border-[var(--pc-border)] md:border-0"
            : "hidden md:block relative w-full"
        }
      >
        <div className="crew-global-field relative flex items-center w-full">
          <SearchIcon
            size={14}
            className="absolute left-3 text-[var(--pc-text-muted)] pointer-events-none"
          />
          <input
            ref={inputRef}
            type="search"
            role="combobox"
            aria-label={t("Search Crew")}
            aria-autocomplete="list"
            aria-expanded={showPopup}
            aria-controls={listId}
            aria-activedescendant={
              showPopup && active >= 0 ? optionId(active) : undefined
            }
            aria-keyshortcuts="/ Control+K Meta+K"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            placeholder={t("Search tasks, notes, agents…")}
            value={text}
            className="crew-search-input pc-input pl-8 pr-9 !py-1.5 text-base md:text-sm"
            onChange={(e) => {
              setText(e.target.value);
              setOpen(true);
            }}
            onKeyDown={onKeyDown}
          />
          {!text && (
            <kbd
              aria-hidden="true"
              className="hidden md:inline-block absolute right-2.5 px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] pointer-events-none"
            >
              /
            </kbd>
          )}
          {text && !expanded && (
            <button
              type="button"
              className="hidden md:inline-flex items-center justify-center absolute right-1.5 w-6 h-6 rounded-md border-0 bg-transparent text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] hover:bg-[var(--pc-surface-subtle)] cursor-pointer"
              aria-label={t("Clear search")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setText("");
                close();
                inputRef.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
          {expanded && (
            <button
              type="button"
              className="md:hidden absolute right-1.5 pc-btn pc-btn--ghost pc-btn--icon"
              aria-label={t("Close search")}
              onClick={() => {
                close();
                setExpanded(false);
                toggleRef.current?.focus();
              }}
            >
              <X size={15} />
            </button>
          )}

          <div className="crew-search-popup" hidden={!showPopup}>
            <p
              role="status"
              className="text-xs text-[var(--pc-text-muted)] px-3 py-2 m-0"
              hidden={!status}
            >
              {showPopup ? status : ""}
            </p>
            <div id={listId} role="listbox" aria-label={t("Search results")}>
              {showPopup &&
                groups.map(
                  (group) =>
                    group.options.length > 0 && (
                      <div
                        key={group.label}
                        role="group"
                        aria-labelledby={`${id}-${group.label}`}
                        className="py-1"
                      >
                        <div
                          id={`${id}-${group.label}`}
                          role="presentation"
                          className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--pc-text-muted)]"
                        >
                          {t(group.label)}
                        </div>
                        {group.options.map(renderOption)}
                      </div>
                    ),
                )}
              {showPopup && !problem && renderOption(options[options.length - 1])}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type Paged = {
  status: "idle" | "loading" | "ready" | "error";
  items: SearchHit[];
  next: number | null;
  generation: string;
  capped: boolean;
  restarted: boolean;
  loadingMore: boolean;
  failure?: Exclude<SearchFailure, "aborted">;
  moreFailure?: Exclude<SearchFailure, "aborted">;
};
const idle: Paged = {
  status: "idle",
  items: [],
  next: null,
  generation: "",
  capped: false,
  restarted: false,
  loadingMore: false,
};

function nextOf(result: SearchResult, offset: number) {
  const next =
    result.hasMore && result.nextOffset !== null && result.nextOffset > offset
      ? result.nextOffset
      : null;
  return {
    next: next !== null && next <= maxOffset ? next : null,
    capped: next !== null && next > maxOffset,
  };
}

export function usePagedSearch(
  text: string | null,
  archived: boolean,
  enabled: boolean,
  refreshKey: number,
) {
  const [state, setState] = useState<Paged>(idle);
  const ticket = useRef(0);
  const start = useCallback(
    (restarted: boolean) => {
      const mine = ++ticket.current;
      if (!enabled || text === null || queryProblem(text)) {
        setState(idle);
        return;
      }
      setState({ ...idle, status: "loading", restarted });
      searchApi
        .search({ query: serverQuery(text), limit: pageSize, archived })
        .then(
          (result) => {
            if (mine !== ticket.current) return;
            setState({
              ...idle,
              status: "ready",
              items: result.items,
              generation: result.generation,
              restarted,
              ...nextOf(result, 0),
            });
          },
          (error) => {
            if (mine !== ticket.current) return;
            const failure = searchFailure(error);
            setState({
              ...idle,
              status: "error",
              failure: failure === "aborted" ? "failed" : failure,
            });
          },
        );
    },
    [text, archived, enabled],
  );
  useEffect(() => {
    start(false);
    return () => {
      ticket.current++;
    };
  }, [start, refreshKey]);
  const more = () => {
    if (state.status !== "ready" || state.next === null || state.loadingMore)
      return;
    const mine = ++ticket.current;
    const offset = state.next;
    setState((current) => ({
      ...current,
      loadingMore: true,
      moreFailure: undefined,
    }));
    searchApi
      .search({
        query: serverQuery(text ?? ""),
        limit: pageSize,
        offset,
        archived,
        generation: state.generation,
      })
      .then(
        (result) => {
          if (mine !== ticket.current) return;
          setState((current) => {
            const seen = new Set(current.items.map((hit) => hit.id));
            return {
              ...current,
              items: [
                ...current.items,
                ...result.items.filter((hit) => !seen.has(hit.id)),
              ],
              generation: result.generation || current.generation,
              restarted: false,
              loadingMore: false,
              ...nextOf(result, offset),
            };
          });
        },
        (error) => {
          if (mine !== ticket.current) return;
          const failure = searchFailure(error);
          if (failure === "changed") return start(true);
          setState((current) => ({
            ...current,
            loadingMore: false,
            moreFailure: failure === "aborted" ? "failed" : failure,
          }));
        },
      );
  };
  return { state, more, retry: () => start(false) };
}

function ResultList({
  sourceForHit,
  label,
  archived,
  paged,
  onOpenHit,
}: {
  sourceForHit: SourceForHit;
  label: string;
  archived: boolean;
  paged: ReturnType<typeof usePagedSearch>;
  onOpenHit: (hit: SearchHit, archived: boolean) => void;
}) {
  const { state, more, retry } = paged;
  if (state.status === "loading")
    return (
      <p role="status" className="text-sm text-[var(--pc-text-muted)]">
        {t("Searching…")}
      </p>
    );
  if (state.status === "error")
    return (
      <div
        className="crew-alert flex items-center justify-between gap-2 flex-wrap"
        role="alert"
      >
        <span>{failureText(state.failure ?? "failed")}</span>
        <Button variant="secondary" size="sm" onClick={retry}>
          {t("Try again")}
        </Button>
      </div>
    );
  if (state.status !== "ready") return null;
  return (
    <div className="space-y-3">
      {state.restarted && (
        <p className="crew-notice" role="status">
          {t(
            "Crew changed while you were looking, so the results started again from the top.",
          )}
        </p>
      )}
      {!state.items.length ? (
        <p className="text-sm text-[var(--pc-text-muted)]">
          {archived
            ? t("No archived tasks or notes match.")
            : t("No tasks or notes match. Try fewer or different words.")}
        </p>
      ) : (
        <ol
          className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden"
          aria-label={label}
        >
          {state.items.map((hit) => (
            <li key={hit.id}>
              <button
                type="button"
                onClick={() => onOpenHit(hit, archived)}
                className="w-full px-4 py-3.5 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors flex flex-col gap-1"
              >
                <div className="flex items-center gap-2 min-w-0 w-full">
                  <span className="pc-chip pc-chip--draft shrink-0">
                    {hit.collection === "tasks" ? t("Task") : t("Note")}
                  </span>
                  <strong className="text-sm font-semibold text-[var(--pc-text)] truncate min-w-0">
                    {hit.title || t("Untitled")}
                  </strong>
                </div>
                <small className="block text-xs text-[var(--pc-text-muted)]">
                  {hitMeta(hit)}
                </small>
                <SearchExcerpt hit={hit} sourceForHit={sourceForHit} />
              </button>
            </li>
          ))}
        </ol>
      )}
      {state.moreFailure && (
        <div className="crew-alert" role="alert">
          {failureText(state.moreFailure)}
        </div>
      )}
      {state.next !== null && (
        <Button
          variant="secondary"
          disabled={state.loadingMore}
          onClick={more}
        >
          {state.loadingMore ? t("Loading more…") : t("Show more results")}
        </Button>
      )}
      {state.capped && (
        <p className="text-xs text-[var(--pc-text-muted)]">
          {t("That's as far as search goes. Add words to narrow it down.")}
        </p>
      )}
    </div>
  );
}

function fillStrong(text: string, query: string) {
  const at = text.indexOf("{q}");
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <strong>{query}</strong>
      {text.slice(at + 3)}
    </>
  );
}

export type SearchEntry = {
  kind: "task" | "note" | "agent" | "bucket";
  id: string;
  archived?: boolean;
};

export function SearchPage({
  sourceForHit,
  text,
  agents,
  buckets,
  refreshKey,
  onOpenHit,
  onOpenAgent,
  onOpenBucket,
  onResults,
}: {
  sourceForHit: SourceForHit;
  text: string | null;
  agents: Row[];
  buckets: Row[];
  refreshKey: number;
  onOpenHit: (hit: SearchHit, archived: boolean) => void;
  onOpenAgent: (row: Row) => void;
  onOpenBucket: (row: Row) => void;
  onResults?: (entries: SearchEntry[]) => void;
}) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const problem = text === null ? "invalid" : queryProblem(text);
  const current = usePagedSearch(text, false, !problem, refreshKey);
  const old = usePagedSearch(
    text,
    true,
    !problem && includeArchived,
    refreshKey,
  );
  const hitsOf = (paged: typeof current, archived: boolean): SearchEntry[] =>
    paged.state.status === "ready"
      ? paged.state.items.map((hit) => ({
          kind: hit.collection === "tasks" ? "task" : "note",
          id: hit.id,
          archived,
        }))
      : [];
  const shown: SearchEntry[] = problem
    ? []
    : [
        ...matchNames(agents, text ?? "").map((row) => ({
          kind: "agent" as const,
          id: row.id,
        })),
        ...matchNames(buckets, text ?? "").map((row) => ({
          kind: "bucket" as const,
          id: row.id,
        })),
        ...hitsOf(current, false),
        ...(includeArchived ? hitsOf(old, true) : []),
      ];
  const shownKey = JSON.stringify(shown);
  useEffect(() => {
    onResults?.(JSON.parse(shownKey) as SearchEntry[]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey]);

  if (problem)
    return (
      <div className="pc-card p-8 text-center">
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          {text === null
            ? t(
                "This search address isn't complete. Type what you're looking for in the search box at the top.",
              )
            : problem === "empty"
              ? t(
                  "Type what you're looking for in the search box at the top. Crew searches task and note text, and agent and bucket names.",
                )
              : problemText(problem)}
        </p>
      </div>
    );

  const query = text ?? "";
  const agentMatches = matchNames(agents, query);
  const bucketMatches = matchNames(buckets, query);

  return (
    <div className="space-y-6">
      <div className="pc-card p-4 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm m-0">
          {fillStrong(t("Results for {q}"), `“${query.trim()}”`)}
        </p>
        <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
          <input
            type="checkbox"
            checked={includeArchived}
            className="accent-[var(--pc-accent)] w-4 h-4"
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          {t("Include archived")}
        </label>
      </div>

      {agentMatches.length > 0 && (
        <section className="space-y-2.5" aria-labelledby="search-agents">
          <h2 id="search-agents" className="text-base font-semibold m-0">
            {t("Agents")}
          </h2>
          <ul className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden">
            {agentMatches.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onOpenAgent(row)}
                  className="w-full px-4 py-3 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 flex items-center justify-between gap-2"
                >
                  <strong className="text-sm font-medium">
                    {val(row, "name")}
                  </strong>
                  <span className="pc-chip pc-chip--draft">{t("Agent")}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {bucketMatches.length > 0 && (
        <section className="space-y-2.5" aria-labelledby="search-buckets">
          <h2 id="search-buckets" className="text-base font-semibold m-0">
            {t("Buckets")}
          </h2>
          <ul className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden">
            {bucketMatches.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onOpenBucket(row)}
                  className="w-full px-4 py-3 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 block"
                >
                  <strong className="block text-sm font-medium">
                    {val(row, "name")}
                  </strong>
                  <small className="text-xs text-[var(--pc-text-muted)]">
                    {markdownExcerpt(val(row, "purpose"), undefined, String)
                      .text || t("Bucket")}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2.5" aria-labelledby="search-items">
        <h2 id="search-items" className="text-base font-semibold m-0">
          {t("Tasks and notes")}
        </h2>
        <ResultList
          sourceForHit={sourceForHit}
          label={t("Tasks and notes")}
          archived={false}
          paged={current}
          onOpenHit={onOpenHit}
        />
      </section>

      {includeArchived && (
        <section className="space-y-2.5" aria-labelledby="search-archived">
          <h2 id="search-archived" className="text-base font-semibold m-0">
            {t("Archived tasks and notes")}
          </h2>
          <ResultList
            sourceForHit={sourceForHit}
            label={t("Archived tasks and notes")}
            archived
            paged={old}
            onOpenHit={onOpenHit}
          />
        </section>
      )}
    </div>
  );
}
