import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  Archive as ArchiveIcon,
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  FileText,
  Folder,
  HardDriveDownload,
  Home as HomeIcon,
  Kanban,
  Loader2,
  LogOut,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Settings as SettingsIcon,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { BackupsDialog } from "./features/BackupsDialog";
import { Button } from "./components/ui/primitives";
import { useColorScheme } from "./theme";
import { CopyControl } from "./CopyFeedback";
import { Icon } from "./Icon";
import Brand from "./Brand";
import { api } from "./api";
import {
  crewApi,
  val,
  list,
  statuses,
  boardStatuses,
  lineDiff,
  type ConnectionState,
  type Row,
  type WakeStatus,
} from "./crewApi";
import Connect from "./Connect";
import Guide from "./Guide";
import Help, {
  HelpField,
  HelpModeContext,
  helpIsOpenIn,
  helpMode,
} from "./Help";
import type { HelpTopic } from "./helpContent";
import Home from "./Home";
import Settings from "./Settings";
import { useReaderSettings } from "./sessionGuide";
import LabelsInput from "./LabelsInput";
import { markdownExcerpt, markdownText } from "./markdownText";
import { taskBrief } from "./reviewMarkup";
import { blockName } from "./ReviewBlocks";
import { ExcerptContent } from "./ExcerptContent";
import { ReviewChoices, ReviewContent, ReviewDecision } from "./Review";
import MarkdownField from "./MarkdownField";
import { ReadTitle, ReadField } from "./ReadFields";
import TaskDraft, { draftFields, makeEditorOptions, savedOptions, updateOption, removeOption, type WorkingDraft } from "./TaskDraft";
import { decisionSummary, objects, reviewOptions } from "./reviews";
import { strandedWakes } from "./wakes";
import {
  approvalLine,
  doneColumn,
  isClosed,
} from "./closedTasks";
import AgentActivation, { agentChannelStatus } from "./AgentActivation";
import AgentAssignments from "./AgentAssignments";
import { agentStarterExamples } from "./UseInChat";
import UndoToast, { messageToastMs } from "./UndoToast";
import {
  clearedBoard,
  commitBoardSearch,
  filterChips,
  heldDuration,
  heldSince,
  isLongHeld,
  knownLabels,
  labelMatches,
  longHolds,
  parseBoardSearch,
  statusMatches,
  tokensMatch,
} from "./boardFilters";
import {
  agentInitials,
  claimAgent,
  claimOf,
  claimLabel,
  claimTitle,
  copyText,
} from "./projectAgents";
import { GlobalSearch, SearchPage, type SearchEntry } from "./Search";
import { searchHash, searchTextFromHash, type SearchHit } from "./searchApi";
import "./crew.css";
import "./fields.css";
import type { ServerVersion } from "./crewApi";
import {
  AttachmentsProvider,
  AttachmentsSection,
  CardThumbnail,
  eventSummary,
  fileInputHandlers,
  fileReference,
  isFileEvent,
  namePasted,
  filesOf,
  useItemAttachments,
  useStagedFiles,
  withdrawnNoticeText,
} from "./Attachments";
import {
  attachmentsApi,
  checkFiles,
  isImage,
  replaceUploadPlaceholder,
  uploadPlaceholder,
  useFileToken,
  type CardThumb,
  type FileRefusal,
} from "./attachmentsApi";
import {
  boardColumnFromHash,
  connectSectionFromHash,
  bucketSorts,
  holdFilters,
  isItemHash,
  itemPath,
  itemShareUrl,
  itemTabPath,
  taskTabs,
  type TaskTab,
  legacyRedirect,
  noteSorts,
  parseItemHash,
  type BucketSort,
  type HoldFilter,
  type ItemKind,
  type NoteSort,
  type View,
  type ViewState,
  viewFromHash,
  viewHashes,
  viewStateFromHash,
  viewStateHash,
  reviewFocusFromHash,
  reviewHash,
  sharedFocusFromHash,
} from "./itemLink";
import Shared from "./Shared";
import Prose from "./Prose";
import DialogHeader, {
  DialogMenuContext,
  ListNavCluster,
  NavCluster,
  menuIsOpenIn,
  useDialogMenu,
  type MenuItem,
} from "./DialogHeader";
import {
  followLink,
  followTrail,
  listDepth,
  pushFromList,
  resetTrail,
  stepTrail,
  useTrail,
} from "./trail";
import {
  listKeyStep,
  swipeFeedback,
  type Step,
  type StepResult,
} from "./swipe";
import Archive, { type RestoreItem } from "./Archive";
import AutoTextarea, { AutoTextField } from "./AutoTextarea";
import ClaimBanner from "./ClaimBanner";
import HoldReasonField from "./HoldReasonField";
import PlainRefs from "./PlainRefs";
import { RelativeTime, useNow, type Instant } from "./relativeTime";
import { usePhone } from "./usePhone";
import {
  icons,
  MobileTabBar,
  MobileTopBar,
  PopoverMenu,
  Sheet,
  type MenuItem as PopoverItem,
  type PageAction,
} from "./MobileChrome";
import NewSharedPage from "./NewSharedPage";
import {
  currentListSource,
  homeList,
  listSourceNoun,
  type ListSource,
} from "./listSource";
import ColumnSwitcher from "./ColumnSwitcher";
import { NoteRows, NotesFilterSheet } from "./NotesMobile";
import { t, tn } from "./i18n";
// Page names, eyebrows and sort and filter labels below stay English in their
// tables and are translated where they render: t(label).
const nav: [View, string, ReactNode][] = [
  ["home", "Home", <HomeIcon size={16} />],
  ["board", "Tasks", <Kanban size={16} />],
  ["memory", "Notes", <FileText size={16} />],
  ["reviews", "Approvals", <CheckCircle2 size={16} />],
  ["shared", "Shared", <Share2 size={16} />],
  ["agents", "Agents", <Bot size={16} />],
  ["archive", "Archive", <ArchiveIcon size={16} />],
];
const secondaryNav: [View, string, ReactNode][] = [
  ["connect", "Connect an agent", <Plug size={16} />],
  ["guide", "Guide", <BookOpen size={16} />],
  ["settings", "Settings", <SettingsIcon size={16} />],
];
const pages: [View, string, ReactNode][] = [
  ...nav,
  ...secondaryNav,
  ["search", "Search", <SearchIcon size={16} />],
];
const eyebrows: Record<View, string> = {
  home: "START HERE",
  board: "BOARD",
  memory: "BUCKETS AND NOTES",
  reviews: "YOUR FINAL SAY",
  agents: "YOUR TEAM",
  archive: "NOTHING IS DELETED",
  connect: "ONE CONNECTION FOR ALL YOUR AGENTS",
  guide: "HOW IT WORKS",
  search: "FIND ANYTHING",
  shared: "PAGES YOU SHARE BY LINK",
  settings: "YOUR PREFERENCES",
};
const viewHelp: Partial<Record<View, HelpTopic>> = {
  home: "home",
  board: "board",
  memory: "memory",
  reviews: "approvals",
  shared: "shared",
  agents: "agents",
  archive: "archive",
  connect: "connect",
  search: "search",
};
const statusHelp: Record<(typeof boardStatuses)[number][0], HelpTopic> = {
  todo: "todo",
  in_progress: "in-progress",
  needs_review: "needs-review",
  done: "done",
};
type Kind = "task" | "note" | "bucket" | "agent" | "review";
type Data = Record<string, Row[]>;
type LoadOutcome = "ok" | "failed" | "stale";
type RefreshStatus = { ok: boolean; text: string };
/**
 * Never fires hashchange, so writing the address cannot open a dialog. The
 * entry keeps its state: its place in a link trail (trail.ts).
 */
const setAddress = (hash: string) =>
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + hash,
  );
/** Replaces an old page address with its current form, adding no history entry. */
const redirectLegacyAddress = () => {
  const next = legacyRedirect(location.hash);
  if (next) setAddress(next);
};
/** A plain history entry; it starts a new link trail (see trail.ts). */
const pushAddress = (hash: string) => {
  if (location.hash !== hash) {
    history.pushState(null, "", location.pathname + location.search + hash);
    resetTrail();
  }
};
/**
 * Where the owner lands after Archive task on an Approval detail (0.40.0).
 *
 * The approved mockup: the next approval in the list the detail was opened
 * from (the Approvals page or Home's approvals waiting), in that list's
 * order. `list` and `index` are the dialog's list and the archived approval's
 * place in it before the archive; `pending` is the reviews still pending after
 * it. With none left after it, the detail closes and the list shows.
 *
 * To return to the list every time instead, as Approve does, return undefined.
 */
function approvalAfterArchive(
  list: readonly { kind: Kind; row: Row }[] | null,
  index: number,
  pending: readonly Row[],
): Row | undefined {
  if (!list || index < 0) return undefined;
  for (const { kind, row } of list.slice(index + 1)) {
    const next =
      kind === "review" ? pending.find((x) => x.id === row.id) : undefined;
    if (next) return next;
  }
  return undefined;
}
const noteSortLabels: Record<NoteSort, string> = {
  updated: "Sort: Last updated",
  created: "Sort: Newest first",
  title: "Sort: Title A–Z",
  bucket: "Sort: Bucket",
};
const bucketSortLabels: Record<BucketSort, string> = {
  name: "Sort: Name",
  notes: "Sort: Most notes",
  activity: "Sort: Last activity",
};
const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
/** Newest first; timestamps share one format, and missing ones sort last. */
const byNewest = (a: unknown, b: unknown) =>
  String(b || "").localeCompare(String(a || ""));
/** All, unassigned, invalid, or an active agent's id. */
const validAssignment = (value: string, agents: Row[]) =>
  value === "all" ||
  value === "unassigned" ||
  value === "invalid" ||
  agents.some((x) => x.id === value);
/** Whether a task shows under the board's assignment filter. */
function assignmentMatches(
  filter: string,
  task: Row,
  invalid: (task: Row) => boolean,
) {
  if (filter === "all") return true;
  // Unassigned and invalid are queues of open work.
  if (filter === "unassigned")
    return !isClosed(task) && !val(task, "assigned_agent");
  if (filter === "invalid")
    return !isClosed(task) && invalid(task);
  return val(task, "assigned_agent") === filter;
}
const holdFilterLabels: Record<HoldFilter, string> = {
  all: "On hold and Ready",
  on_hold: "On hold",
  ready: "Ready",
};
/** Whether a task shows under the board's hold filter; Done and Won't do have no hold. */
function holdMatches(filter: HoldFilter, task: Row) {
  if (filter === "all") return true;
  if (isClosed(task)) return false;
  return (val(task, "readiness") === "ready") === (filter === "ready");
}
/** Readiness as the reader names it: the API keeps `waiting` for On hold. */
const onHold = (task: Row) => val(task, "readiness") !== "ready";
/** A record date as relative text with the exact time on hover (RelativeTime). */
const when = (raw: unknown) => (
  <RelativeTime value={raw as Instant} fallback={t("just now")} />
);
/**
 * On hold (with its reason on hover) or Ready; not shown for Done tasks.
 * With `onFilter` (board cards) the chip is a button that filters the board
 * by that readiness, like a label chip.
 */
function HoldChip({
  task,
  onFilter,
}: {
  task: Row;
  onFilter?: (hold: "ready" | "on_hold") => void;
}) {
  if (!onHold(task)) {
    if (val(task, "status") !== "todo") return null;
    return onFilter ? (
      <FilterChipButton
        className="crew-ready-chip"
        label={t("Filter by readiness Ready")}
        onFilter={() => onFilter("ready")}
      >
        {t("Ready")}
      </FilterChipButton>
    ) : (
      <span className="crew-ready-chip">{t("Ready")}</span>
    );
  }
  const reason = val(task, "waiting_reason").trim();
  const content = (
    <>
      {heldDuration(task) ? t("On hold {duration}", { duration: heldDuration(task) }) : t("On hold")}
      {reason && <span className="sr-only">: {reason}</span>}
    </>
  );
  return onFilter ? (
    <FilterChipButton
      className="crew-hold-chip"
      label={t("Filter by readiness On hold")}
      title={reason || undefined}
      onFilter={() => onFilter("on_hold")}
    >
      {content}
    </FilterChipButton>
  ) : (
    <span className="crew-hold-chip" title={reason || undefined}>
      {content}
    </span>
  );
}
/**
 * A card chip that filters the board: it never opens the card under it
 * (click, Enter and Space stop at the chip) and shares one hover and focus
 * style with every other filter chip.
 */
function FilterChipButton({
  className,
  label,
  title,
  onFilter,
  children,
}: {
  className: string;
  label: string;
  title?: string;
  onFilter: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`crew-chip-filter ${className}`}
      aria-label={label}
      title={title ?? label}
      onClick={(e) => {
        e.stopPropagation();
        onFilter();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </button>
  );
}
/** A coding session's claim: time left (exact times on hover), or expired. */
function ClaimChip({ task }: { task: Row }) {
  const now = useNow().getTime();
  const claim = claimOf(task, now);
  if (!claim.state) return null;
  const title = claimTitle(claim);
  const warning = claim.state === "expired" || Date.parse(claim.until) - now < 15 * 60000;
  return (
    <span className={warning ? "crew-claim-expired" : "crew-claim-chip"} title={title}>
      {claimLabel(claim, now)}
    </span>
  );
}
function CardClaimHolder({ task }: { task: Row }) {
  const claim = claimOf(task, useNow().getTime());
  return claim.state === "live" && claim.by
    ? <small className="crew-card-claim-holder">{t("Claimed by {by}", { by: claim.by })}</small>
    : null;
}
const wakeMissingTitle = () =>
  t("Crew woke the assigned bot but it never confirmed receiving the wake. Check the bot's conversation, then set the task On hold and Ready again if it should run.");
function WakeMissingChip() {
  return (
    <span className="crew-human" title={wakeMissingTitle()}>
      {t("Wake not received")}
    </span>
  );
}
function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: HelpTopic;
  children: ReactNode;
}) {
  if (help)
    return (
      <HelpField label={label} topic={help}>
        {children as ReactElement<{ id?: string }>}
      </HelpField>
    );
  return (
    <label className="crew-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
function Empty({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="pc-card p-10 sm:p-12 text-center space-y-3">
      <div
        aria-hidden="true"
        className="mx-auto w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center"
      >
        <Sparkles size={20} />
      </div>
      <h3 className="text-base font-semibold text-[var(--pc-text)] m-0">
        {title}
      </h3>
      <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
        {children}
      </p>
      {action && <div className="pt-2 flex justify-center">{action}</div>}
    </div>
  );
}
function CopyLink({
  target,
  label = t("Copy link"),
  copiedLabel = t("Link copied"),
}: {
  target: string;
  label?: string;
  copiedLabel?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="crew-copy-link">
      <CopyControl
        copy={() => copyText(target)}
        label={label}
        successLabel={copiedLabel}
        onResult={(ok) => setFailed(!ok)}
      />
      {failed && (
        <span role="alert" className="crew-copy-error">
          {t("Could not copy automatically. Copy it from here:")} <code>{target}</code>
        </span>
      )}
    </span>
  );
}
/** Creates a draft artifact prefilled from a note; publishing is on Shared. */
async function shareAsArtifact(note: Row) {
  const created = await crewApi.write(
    "artifact.create",
    {
      title: val(note, "title"),
      body: val(note, "body"),
      sources: [note.id],
    },
    undefined,
    "Share as artifact",
  );
  return created.id as string;
}
type Related = { id: string; kind: ItemKind; row?: Row };
/**
 * Links (0.24.0) name tasks or notes. `linked` are this record's own links in
 * order; `linkedFrom` are other records that link here and aren't linked back,
 * so a relationship shows on both sides without writing it twice.
 */
function relatedItems(
  data: Data,
  currentId: string | undefined,
  links: string[],
): { linked: Related[]; linkedFrom: Related[] } {
  const find = (id: string): Related => {
    const task = (data.tasks || []).find((x) => x.id === id);
    if (task) return { id, kind: "task", row: task };
    const note = (data.notes || []).find((x) => x.id === id);
    return { id, kind: "note", row: note };
  };
  const linked = links.map(find);
  const linkedFrom: Related[] = [];
  if (currentId)
    for (const kind of ["task", "note"] as const)
      for (const row of data[`${kind}s`] || [])
        if (
          row.id !== currentId &&
          !links.includes(row.id) &&
          list(row, "links").includes(currentId)
        )
          linkedFrom.push({ id: row.id, kind, row });
  return { linked, linkedFrom };
}
/** A past review's status as the reader names it; unknown values show as stored. */
const reviewStatusLabel = (status: string) =>
  ({
    pending: t("pending"),
    approved: t("approved"),
    changes_requested: t("changes requested"),
    rejected: t("rejected"),
    withdrawn: t("withdrawn"),
  })[status] ?? status.replaceAll("_", " ");
const kindName = (kind: ItemKind) => (kind === "task" ? t("Task") : t("Note"));
/**
 * A related task or note by title, linking to its permanent address. A click
 * is the next step of the link trail, like a reference in text, so Back
 * returns here; unsaved changes are confirmed by the hashchange handler.
 */
function RelatedLink({ item }: { item: Related }) {
  const { row, kind } = item;
  if (!row) return <span className="crew-related-missing">{t("Unavailable item")}</span>;
  const title = val(row, "title") || t("Untitled");
  return (
    <span className="crew-related-item">
      <span className="crew-related-kind">{kindName(kind)}</span>
      <a
        href={itemPath(kind, row)}
        onClick={(e) => followLink(e, itemPath(kind, row))}
      >
        {title}
      </a>
      {row.archived ? <span className="crew-related-archived">{t("archived")}</span> : null}
    </span>
  );
}
/**
 * Related, the same on tasks and notes (Read and Edit): links with Remove,
 * Linked from, and the search that adds a link. Read-only hides the controls.
 */
function RelatedItems({
  data,
  currentId,
  links,
  setLinks,
  readOnly,
}: {
  data: Data;
  currentId?: string;
  links: string;
  setLinks: (next: string) => void;
  readOnly: boolean;
}) {
  const [query, setQuery] = useState("");
  const ids = links.split("\n").filter(Boolean);
  const { linked, linkedFrom } = relatedItems(data, currentId, ids);
  const candidates: Related[] = [
    ...(data.tasks || []).map((row) => ({ id: row.id, kind: "task" as const, row })),
    ...(data.notes || []).map((row) => ({ id: row.id, kind: "note" as const, row })),
  ].filter((x) => x.id !== currentId && !x.row.archived);
  const needle = query.trim().toLowerCase();
  const results = needle
    ? candidates
        .filter(
          (x) =>
            !ids.includes(x.id) &&
            val(x.row, "title").toLowerCase().includes(needle),
        )
        .slice(0, 8)
    : [];
  return (
    <fieldset className="crew-related" aria-label={t("Related")}>
      <legend>
        <span>{t("Related")}</span>
        {!readOnly && <Help topic="related-memory" />}
      </legend>
      {!linked.length && !linkedFrom.length && (
        <p className="crew-related-empty">{t("No related items")}</p>
      )}
      {linked.length > 0 && (
        <ul className="crew-related-linked" aria-label={t("Links")}>
          {linked.map((item) => (
            <li key={item.id}>
              <RelatedLink item={item} />
              {!readOnly && (
                <button
                  type="button"
                  className="crew-related-remove"
                  aria-label={t("Remove {title}", {
                    title: item.row ? val(item.row, "title") : t("unavailable item"),
                  })}
                  title={t("Remove link")}
                  onClick={() =>
                    setLinks(ids.filter((x) => x !== item.id).join("\n"))
                  }
                >
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {linkedFrom.length > 0 && (
        <>
          <h4 className="crew-related-heading">{t("Linked from")}</h4>
          <ul className="crew-related-linked" aria-label={t("Linked from")}>
            {linkedFrom.map((item) => (
              <li key={item.id}>
                <RelatedLink item={item} />
              </li>
            ))}
          </ul>
        </>
      )}
      {!readOnly && candidates.length > 0 && (
        <label className="crew-field crew-related-search">
          <span>{t("Link a task or note")}</span>
          <input
            type="search"
            placeholder={t("Search tasks and notes")}
            value={query}
            // Searching is not an edit to the record.
            onChange={(e) => {
              e.stopPropagation();
              setQuery(e.target.value);
            }}
          />
        </label>
      )}
      {results.length > 0 && (
        <ul className="crew-related-results">
          {results.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => {
                  setLinks([...ids, x.id].join("\n"));
                  setQuery("");
                }}
              >
                <span className="crew-related-kind">{kindName(x.kind)}</span>{" "}
                {val(x.row, "title")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {needle && !results.length && <p>{t("No matching tasks or notes.")}</p>}
    </fieldset>
  );
}
/**
 * Back and forward through records opened from links in text (0.29.0). The
 * two buttons stay in place, disabled when there is nowhere to go, and use
 * the browser's own history, so browser Back and Forward agree with them.
 */
function TrailNav() {
  const trail = useTrail();
  return (
    <NavCluster
      back={trail.back ? () => history.back() : undefined}
      forward={trail.forward ? () => history.forward() : undefined}
    />
  );
}
/**
 * The list a record dialog was opened from (0.31.0; buttons and "x of y"
 * since 0.32.0): the header's previous/next and J/K step through it.
 * Inactive when the list does not hold the item (its slot stays, hidden);
 * previous/next are false at the ends. index is zero-based.
 */
type ListNav = {
  noun: string;
  active: boolean;
  previous: boolean;
  next: boolean;
  index: number;
  count: number;
  go: (step: Step) => StepResult;
};
function Modal({
  title,
  nav,
  listNav,
  actions,
  menu = [],
  hideEmptyMenu = false,
  record = false,
  toast,
  children,
  close,
  onEdit,
}: {
  /** A record dialog keeps one size, whatever it shows. */
  record?: boolean;
  /**
   * The workspace toast while this dialog is open: everything outside an open
   * modal dialog is inert, so the toast is shown inside it.
   */
  toast?: ReactNode;
  title: string;
  /** Shown before the title, so it never moves when the title changes. */
  nav?: ReactNode;
  /** Stepping through the source list, with its header cluster. */
  listNav?: ListNav;
  /** Icon buttons in the header pill. */
  actions?: ReactNode;
  /** The More menu's own items; the body can add more through context. */
  menu?: MenuItem[];
  hideEmptyMenu?: boolean;
  children: ReactNode;
  close: () => void;
  onEdit: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [bodyMenu, setBodyMenu] = useState<MenuItem[]>([]);
  // One handler for the header buttons and J/K.
  const step = (direction: Step) => {
    if (!listNav?.active) return;
    const result = listNav.go(direction);
    swipeFeedback(ref.current, result, direction);
    // The next item replaces the body, and a button at the end turns
    // disabled: keep focus in the dialog so J/K keep working.
    if (result === "moved")
      requestAnimationFrame(() => {
        const dialog = ref.current;
        if (dialog && !dialog.contains(document.activeElement))
          dialog.focus({ preventScroll: true });
      });
  };
  const pressedBackdrop = useRef(false);
  const helpWasOpen = useRef(false);
  // A native file picker opened from inside the dialog: while it is open, and
  // briefly after it closes, a stray Escape, cancel or backdrop click comes from
  // dismissing the picker, not from the owner closing this dialog.
  const pickerOpen = useRef(false);
  const pickerClosedAt = useRef(0);
  const pickerBusy = () =>
    pickerOpen.current || Date.now() - pickerClosedAt.current < 600;
  const openedPicker = (target: EventTarget) => {
    if (!(target instanceof HTMLInputElement) || target.type !== "file") return;
    pickerOpen.current = true;
    const done = () => {
      if (!pickerOpen.current) return;
      pickerOpen.current = false;
      pickerClosedAt.current = Date.now();
      window.removeEventListener("focus", done);
      target.removeEventListener("cancel", done);
      target.removeEventListener("change", done);
    };
    window.addEventListener("focus", done);
    target.addEventListener("cancel", done);
    target.addEventListener("change", done);
  };
  // Backdrop clicks target the dialog itself, as do its scrollbars, so use position.
  const onBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target !== ref.current) return false;
    const box = ref.current.getBoundingClientRect();
    return (
      e.clientX < box.left ||
      e.clientX > box.right ||
      e.clientY < box.top ||
      e.clientY > box.bottom
    );
  };
  // A layout effect: the dialog is focused in the commit that shows it.
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement;
    ref.current?.showModal?.();
    // showModal focuses the first control; the dialog itself takes focus so
    // nothing is highlighted on open and Tab still starts at the first control.
    ref.current?.focus({ preventScroll: true });
    return () => previous?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      open={
        typeof HTMLDialogElement.prototype.showModal !== "function"
          ? true
          : undefined
      }
      className={`crew-dialog${record ? " crew-record-dialog" : ""}`}
      tabIndex={-1}
      onChange={onEdit}
      onKeyDown={(e) => {
        const direction = listNav?.active ? listKeyStep(e, ref.current) : 0;
        if (!direction) return;
        e.preventDefault();
        step(direction);
      }}
      // Runs before Help's own listener, so it still sees the popover. The first
      // click outside an open popover only dismisses the popover.
      onPointerDown={() => {
        helpWasOpen.current =
          helpIsOpenIn(ref.current) || menuIsOpenIn(ref.current);
      }}
      onScroll={(e) =>
        e.currentTarget.classList.toggle(
          "crew-scrolled",
          e.currentTarget.scrollTop > 0,
        )
      }
      onMouseDown={(e) => {
        pressedBackdrop.current =
          onBackdrop(e) && !helpWasOpen.current && !pickerBusy();
      }}
      onClickCapture={(e) => openedPicker(e.target)}
      onClick={(e) => {
        // A drag that starts inside, such as selecting text, must not close it.
        if (pressedBackdrop.current && onBackdrop(e) && !pickerBusy()) close();
        pressedBackdrop.current = false;
      }}
      onCancel={(e) => {
        // A file input fires a bubbling cancel when its picker is dismissed;
        // only a cancel aimed at the dialog itself (Escape) closes it.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (pickerBusy()) return;
        close();
      }}
      aria-label={title}
    >
      <DialogHeader
        title={title}
        nav={nav}
        listNav={
          listNav && (
            <ListNavCluster
              noun={listNav.noun}
              index={listNav.index}
              count={listNav.count}
              previous={listNav.previous ? () => step(-1) : undefined}
              next={listNav.next ? () => step(1) : undefined}
              hidden={!listNav.active}
            />
          )
        }
        actions={actions}
        menu={[...menu, ...bodyMenu]}
        hideEmptyMenu={hideEmptyMenu}
        close={close}
      />
      <DialogMenuContext.Provider value={setBodyMenu}>
        {children}
      </DialogMenuContext.Provider>
      {toast && <div className="crew-dialog-toast">{toast}</div>}
    </dialog>
  );
}
export default function CrewWorkspace() {
  const [sharedMobileHeader, setSharedMobileHeader] = useState<HTMLSpanElement | null>(null);
  const [sharedHeader, setSharedHeader] = useState<HTMLDivElement | null>(null);
  // Phones get the slim top bar, bottom tabs and one board column at a time.
  const phone = usePhone();
  const [view, setView] = useState<View>(() => {
      redirectLegacyAddress();
      return viewFromHash(location.hash);
    }),
    [data, setData] = useState<Data>({
      agents: [],
      buckets: [],
      notes: [],
      tasks: [],
      reviews: [],
    }),
    [archived, setArchived] = useState<Data>({
      agents: [],
      buckets: [],
      notes: [],
      tasks: [],
    });
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [query, setQuery] = useState(""),
    // Tasks and Notes filters and sorts, kept in the address
    // (#/tasks?agent=…, #/notes?bucket=…&sort=…).
    [viewState, setViewState] = useState<ViewState>(() =>
      viewStateFromHash(location.hash),
    ),
    // The Search page's query, from its address; null for an invalid address.
    [searchText, setSearchText] = useState(() =>
      searchTextFromHash(location.hash),
    ),
    // Bumped after each save, so search results show the change.
    [saves, setSaves] = useState(0),
    // The first image of each task and note, for card thumbnails.
    [thumbs, setThumbs] = useState<Record<string, CardThumb>>({}),
    // Wake bridges, for "Wake not received" on tasks whose wake is overdue.
    [bridges, setBridges] = useState<Row[]>([]),
    // Optional Grok webhook config & mappings for onboarding progress and agent badges.
    [grokConfig, setGrokConfig] = useState<Row | null>(null),
    [grokMappings, setGrokMappings] = useState<Row[]>([]),
    // The records the Search page shows, for stepping through them.
    [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);
  const thumbToken = useFileToken(Object.keys(thumbs).length > 0);
  // "Saved." confirms an action; it should not linger on other pages.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [serverVersion, setServerVersion] = useState<ServerVersion | null>();
  const [scheme, setScheme] = useColorScheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  // The owner's reader settings (0.36.0: the language) apply on load.
  const { instanceLineVisible, instanceLineColor } = useReaderSettings();
  useLayoutEffect(() => {
    if (!instanceLineVisible) return;
    // Preview dialogs can be portaled directly into document.body.
    const root = document.documentElement.style;
    root.setProperty("--crew-instance-line-color", instanceLineColor);
    return () => { root.removeProperty("--crew-instance-line-color"); };
  }, [instanceLineVisible, instanceLineColor]);
  const [connection, setConnection] = useState<ConnectionState>({
    kind: "checking",
  });
  const [connectedAppsCount, setConnectedAppsCount] = useState<number | null>(
    null,
  );
  const [wakeStatus, setWakeStatus] = useState<WakeStatus | null>(null);
  const refreshWakeStatus = useCallback(() => {
    void crewApi
      .wakeStatus()
      .then((s) => setWakeStatus(s))
      .catch(() => undefined);
  }, []);
  const refreshConnectedApps = useCallback(async () => {
    try {
      const apps = await crewApi.connectedApps();
      setConnectedAppsCount(apps.length);
      return apps.length;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    let alive = true;
    void crewApi
      .connection()
      .catch((): ConnectionState => ({ kind: "unknown" }))
      .then((next) => {
        if (!alive) return;
        setConnection(next);
        if (next.kind === "mcp") {
          void crewApi.connectedApps().then(
            (apps) => {
              if (alive) setConnectedAppsCount(apps.length);
            },
            () => undefined,
          );
        }
      });
    return () => {
      alive = false;
    };
  }, []);
  const copyEndpoint =
    connection.kind === "mcp" ? (
      <CopyLink
        target={connection.url}
        label={t("Copy address")}
        copiedLabel={t("Address copied")}
      />
    ) : null;
  const [dialog, setDialog] = useState<{
      kind: Kind;
      firstTask?: boolean;
      row?: Row;
      /** A task tab asked for by the address, with a counter to repeat it. */
      tab?: TaskTab;
      tabAsk?: number;
      /** A file (`?file=`) or comment (`?comment=`) the address points at. */
      file?: string;
      comment?: string;
      /** The Home section it was opened from, whose list previous/next walk. */
      source?: ListSource;
    } | null>(null),
    // Archive failures stay visible inside the current dialog.
    [toast, setToast] = useState<{
      id: number;
      tone: "status" | "alert";
      text: string;
      ms: number;
      left: { current: number };
    } | null>(null),
    // Set per hash navigation and consumed once, so data refreshes never open a dialog.
    [pendingLink, setPendingLink] = useState(() =>
      parseItemHash(location.hash),
    ),
    // A review an Approvals link (#/approvals/<id>) opens; consumed once, like
    // pendingLink, after the data has loaded.
    [pendingReview, setPendingReview] = useState(() =>
      reviewFocusFromHash(location.hash),
    ),
    // A status column a Home tile asked the board to show; consumed once, like
    // pendingLink, after the data has loaded.
    [pendingColumn, setPendingColumn] = useState(() =>
      boardColumnFromHash(location.hash),
    ),
    // A Connect page section (#/connect?section=files) to show once.
    [pendingSection, setPendingSection] = useState(() =>
      connectSectionFromHash(location.hash),
    ),
    [highlightColumn, setHighlightColumn] = useState(""),
    // The one board column a phone shows; a Home tile's column picks it.
    [phoneColumn, setPhoneColumn] = useState(
      () => boardColumnFromHash(location.hash) ?? "todo",
    ),
    // The phone's on-demand Tasks and Notes filter sheets, and the Notes
    // sheet's search and responsible agent (not kept in the address).
    [boardSheet, setBoardSheet] = useState(false),
    [notesSheet, setNotesSheet] = useState(false),
    // Home's create menu (anchored to the + that opened it) and its Shared page form.
    [createAnchor, setCreateAnchor] = useState<HTMLElement | null>(null),
    [newShared, setNewShared] = useState(false),
    [noteSearch, setNoteSearch] = useState(""),
    [noteAgent, setNoteAgent] = useState(""),
    columnRefs = useRef<Record<string, HTMLElement | null>>({}),
    [ready, setReady] = useState(false),
    generation = useRef(0),
    edited = useRef(0),
    busyRef = useRef(false),
    loadsInFlight = useRef(0),
    loadFailed = useRef(false),
    // The records of the last successful load, for code that continues right
    // after awaiting it (the state is still a render behind).
    loaded = useRef<Data | null>(null),
    toastSeq = useRef(0);
  const discardOk = () =>
    !edited.current || window.confirm(t("Discard your unsaved changes?"));
  // The open dialog, for the hashchange listener registered once below.
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  const showToast = (next: Omit<NonNullable<typeof toast>, "id" | "left">) =>
    setToast({ ...next, id: ++toastSeq.current, left: { current: next.ms } });
  const dismissToast = useCallback(() => setToast(null), []);
  // A layout effect, so the reset precedes any edit to the newly shown dialog;
  // a deferred effect could run after the first change and erase it.
  useLayoutEffect(() => {
    edited.current = 0;
  }, [dialog?.kind, dialog?.row?.id]);
  const refreshGrokSetup = useCallback(async () => {
    await Promise.all([
      crewApi
        .read("webhook_configs")
        .then((rows) => {
          const next = rows.find((r) => r.scope === "global") ?? null;
          setGrokConfig((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          );
        })
        .catch(() => undefined),
      crewApi
        .read("webhook_mappings")
        .then((next) => {
          setGrokMappings((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          );
        })
        .catch(() => undefined),
    ]);
  }, []);
  const mappedGrokAgentIds = new Set(
    grokMappings
      .filter((m) => val(m, "bot_ref") && m.enabled !== false)
      .map((m) => val(m, "agent")),
  );
  // A silent load is the background refresh: it changes data only when the data
  // changed, and a failure leaves the page as it is until the next attempt.
  // It resolves to the outcome, or "stale" when a newer load superseded it.
  const load = useCallback(async ({ silent = false } = {}): Promise<LoadOutcome> => {
    const ticket = ++generation.current;
    loadsInFlight.current++;
    void refreshGrokSetup();
    void crewApi
      .serverVersion()
      .then((version) => {
        if (ticket === generation.current) setServerVersion(version);
      })
      .catch(() => {
        if (!silent && ticket === generation.current) setServerVersion(null);
      });
    // One query for every card thumbnail; a failure only hides thumbnails.
    void attachmentsApi
      .cardThumbnails()
      .then((next) => {
        if (ticket !== generation.current) return;
        setThumbs((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
      })
      .catch(() => undefined);
    // Wake evidence is optional: a failure only hides "Wake not received".
    void crewApi
      .read("webhook_bridges", { overdue: true })
      .then((next) => {
        if (ticket !== generation.current) return;
        setBridges((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
      })
      .catch(() => undefined);
    try {
      const result = await Promise.all(
        ["agents", "buckets", "notes", "tasks", "reviews"].map(
          async (c) => [c, await crewApi.read(c)] as const,
        ),
      );
      const old = await Promise.all(
        ["agents", "buckets", "notes", "tasks"].map(
          async (c) => [c, await crewApi.read(c, { archived: true })] as const,
        ),
      );
      if (ticket !== generation.current) return "stale";
      const keep = (next: Data) => (current: Data) =>
        JSON.stringify(current) === JSON.stringify(next) ? current : next;
      const fresh: Data = Object.fromEntries(result);
      loaded.current = fresh;
      setData(keep(fresh));
      setArchived(keep(Object.fromEntries(old)));
      setReady(true);
      // A background success only clears a failed load, never a save error.
      if (!silent || loadFailed.current) {
        setError("");
        loadFailed.current = false;
      }
      return "ok";
    } catch (e) {
      if (ticket !== generation.current) return "stale";
      if (!silent) {
        loadFailed.current = true;
        setError(e instanceof Error ? e.message : t("Could not load workspace."));
      }
      return "failed";
    } finally {
      loadsInFlight.current--;
      if (ticket === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);
  // The header Refresh: one request at a time, a spinning icon while it runs
  // and a short status when it ends, so a tap on a phone visibly registers.
  const [refreshing, setRefreshing] = useState(false),
    [refreshStatus, setRefreshStatus] = useState<RefreshStatus | null>(null),
    refreshingRef = useRef(false);
  const refreshNow = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setRefreshStatus(null);
    const startedAt = Date.now();
    try {
      const [outcome] = await Promise.all([
        load(),
        connection.kind === "mcp"
          ? refreshConnectedApps().catch(() => null)
          : Promise.resolve(null),
      ]);
      const remaining = 700 - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      if (outcome === "ok") setRefreshStatus({ ok: true, text: t("Updated.") });
      else if (outcome === "failed")
        setRefreshStatus({
          ok: false,
          text: t("Couldn't refresh. Check your connection and try again."),
        });
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  };
  useEffect(() => {
    if (!refreshStatus) return;
    const timer = setTimeout(
      () => setRefreshStatus(null),
      refreshStatus.ok ? 2500 : 6000,
    );
    return () => clearTimeout(timer);
  }, [refreshStatus]);
  useEffect(() => {
    const refresh = () => {
      if (document.hidden || busyRef.current || loadsInFlight.current) return;
      void load({ silent: true });
    };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  useEffect(() => {
    const receive = () => {
      redirectLegacyAddress();
      // Following a link to another record from a dialog with unsaved changes
      // asks first; declining steps back to where the dialog was.
      const link = parseItemHash(location.hash);
      const open = dialogRef.current;
      if (
        link &&
        open &&
        !(open.kind === link.kind && open.row?.id === link.id) &&
        !discardOk()
      ) {
        history.back();
        return;
      }
      setPendingLink(link);
      setPendingReview(reviewFocusFromHash(location.hash));
      setPendingColumn(boardColumnFromHash(location.hash));
      setPendingSection(connectSectionFromHash(location.hash));
      if (isItemHash(location.hash)) return;
      // A review opened from a link in an open dialog replaces that dialog and
      // keeps the page underneath, like any other record on the trail.
      if (reviewFocusFromHash(location.hash) && dialogRef.current) {
        if (
          !(dialogRef.current.kind === "review" &&
            dialogRef.current.row?.id === reviewFocusFromHash(location.hash)) &&
          !discardOk()
        ) {
          setPendingReview("");
          history.back();
        }
        return;
      }
      if (!discardOk()) {
        history.forward();
        return;
      }
      setView(viewFromHash(location.hash));
      setViewState(viewStateFromHash(location.hash));
      setSearchText(searchTextFromHash(location.hash));
      setQuery("");
      setDialog(null);
    };
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);
  // The address follows the page state; replacing it adds no history entry and
  // fires no hashchange. An open item keeps its own address.
  useEffect(() => {
    if ((view !== "board" && view !== "memory") || isItemHash(location.hash))
      return;
    setAddress(viewStateHash(view, viewState));
  }, [view, viewState]);
  // An address naming a bucket or agent that isn't active falls back to all.
  useEffect(() => {
    if (
      ready &&
      viewState.bucket &&
      !data.buckets.some((x) => x.id === viewState.bucket)
    )
      setViewState((state) => ({ ...state, bucket: "" }));
  }, [ready, data.buckets, viewState.bucket]);
  useEffect(() => {
    if (ready && !validAssignment(viewState.assignment, data.agents))
      setViewState((state) => ({ ...state, assignment: "all" }));
  }, [ready, data.agents, viewState.assignment]);
  const assignmentFilter = validAssignment(viewState.assignment, data.agents)
    ? viewState.assignment
    : "all";
  const updateBoard = (changes: Partial<ViewState>) => {
    const next = { ...viewState, ...changes };
    pushAddress(viewStateHash("board", next));
    setViewState(next);
  };
  const setAssignmentFilter = (value: string) => updateBoard({ assignment: value });
  const holdFilter = viewState.hold;
  const setHoldFilter = (value: HoldFilter) => updateBoard({ hold: value, heldOver: "" });
  // Panel filters show as chips under the toolbar; the Filters button counts them.
  const chips = filterChips(viewState);
  const boardFiltered = assignmentFilter !== "all" || chips.length > 0;
  // `label:`, `agent:` and `status:` in the search act as filters.
  const boardSearch = parseBoardSearch(query);
  const agentNames = data.agents.map((agent) => ({ id: agent.id, name: val(agent, "name") }));
  const clearBoard = () => {
    setQuery("");
    updateBoard(clearedBoard);
  };
  // The Filters panel: closes on Escape (back to its button) or a click outside.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);
  const filtersButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!filtersOpen) return;
    const outside = (e: Event) => {
      if (!filtersRef.current?.contains(e.target as Node)) setFiltersOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [filtersOpen]);
  useEffect(() => {
    if (view !== "board") setFiltersOpen(false);
  }, [view]);
  // Older closed tasks stay folded until asked for; not part of the address.
  const [showOlderDone, setShowOlderDone] = useState(false);
  const bucket = data.buckets.some((x) => x.id === viewState.bucket)
    ? viewState.bucket
    : "";
  const selectedBucket = data.buckets.find((x) => x.id === bucket);
  const setBucket = (id: string) =>
    setViewState((state) => ({ ...state, bucket: id }));
  const openTitle =
    dialog?.row && (dialog.kind === "task" || dialog.kind === "note")
      ? val(dialog.row, "title")
      : "";
  const pageTitle = openTitle || t(pages.find(([key]) => key === view)?.[1] ?? "");
  useLayoutEffect(() => {
    document.title = `${pageTitle} · PocketContext Crew`;
    return () => {
      document.title = "PocketContext Crew";
    };
  }, [pageTitle]);
  useEffect(() => {
    if (!pendingLink || !ready) return;
    setPendingLink(null);
    const { kind, id, tab, file, comment } = pendingLink;
    const collection = `${kind}s`;
    const show = (row: Row) => {
      // Tasks and notes keep their server path (with its slug) in the
      // address; buckets and agents, and file or comment links, keep the
      // address they were opened with.
      if (!file && !comment && (kind === "task" || kind === "note"))
        setAddress(itemTabPath(itemPath(kind, row), tab));
      // Navigating to the open item must not disturb its in-progress edits; a
      // tab in the address still switches to it.
      setDialog((open) =>
        open?.kind === kind && open.row?.id === id
          ? tab
            ? { ...open, tab, tabAsk: (open.tabAsk || 0) + 1, comment }
            : open
          : { kind, row, tab, file, comment, source: currentListSource() },
      );
    };
    const row = [...(data[collection] ?? []), ...(archived[collection] ?? [])].find(
      (x) => x.id === id,
    );
    if (row) return show(row);
    // A record newer than the last load is read by id; one that doesn't
    // exist leaves a short notice.
    const hash = location.hash;
    void Promise.all([
      crewApi.read(collection, { id }),
      crewApi.read(collection, { id, archived: true }),
    ])
      .then(([a, b]) => [...a, ...b])
      .catch(() => [] as Row[])
      .then(([fresh]) => {
        if (location.hash !== hash) return;
        if (fresh?.id === id) return show(fresh);
        setNotice(
          {
            task: t("That task wasn't found."),
            note: t("That note wasn't found."),
            bucket: t("That bucket wasn't found."),
            agent: t("That agent wasn't found."),
          }[kind],
        );
      });
  }, [pendingLink, ready, data, archived]);
  // An Approvals link opens that review's dialog over the Approvals page; a
  // review newer than the last load is read by id. An unknown id stays on
  // the page with a notice.
  useEffect(() => {
    if (!pendingReview || !ready) return;
    setPendingReview("");
    const id = pendingReview;
    const open = (row: Row) =>
      setDialog((current) =>
        current?.kind === "review" && current.row?.id === id
          ? current
          : { kind: "review", row, source: currentListSource() },
      );
    const row = data.reviews.find((x) => x.id === id);
    if (row) return open(row);
    void crewApi
      .read("reviews", { id })
      .catch(() => [] as Row[])
      .then(([fresh]) => {
        if (reviewFocusFromHash(location.hash) !== id) return;
        if (fresh?.id === id) return open(fresh);
        setAddress(viewHashes.reviews);
        setNotice(t("Review not found."));
      });
  }, [pendingReview, ready, data.reviews]);
  // The section query is consumed once: drop it from the address so a refresh
  // or Back does not scroll again. Storage/files moved into Settings.
  useEffect(() => {
    if (pendingSection === "files" && view === "connect") {
      setView("settings");
      setAddress(viewHashes.settings);
      return;
    }
    if (pendingSection && view === "connect") setAddress(viewHashes.connect);
  }, [pendingSection, view]);
  useEffect(() => {
    if (view === "agents" || view === "connect") {
      refreshWakeStatus();
    }
  }, [view, saves, refreshWakeStatus]);
  const sectionShown = useCallback(() => setPendingSection(null), []);
  // Bring the asked-for column into view, focus it and highlight it briefly.
  // The address effect above has already dropped `column` from the address, so
  // a refresh or Back does not repeat this.
  useEffect(() => {
    if (!pendingColumn || !ready) return;
    // A phone shows one column: show the asked-for one first, then focus it.
    setPhoneColumn(pendingColumn);
    if (phone && phoneColumn !== pendingColumn) return;
    setPendingColumn(null);
    const column = columnRefs.current[pendingColumn];
    if (view !== "board" || !column) return;
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    column.scrollIntoView?.({
      behavior: reduce ? "auto" : "smooth",
      block: "nearest",
      inline: "nearest",
    });
    column.focus({ preventScroll: true });
    setHighlightColumn(pendingColumn);
  }, [pendingColumn, ready, view, phone, phoneColumn]);
  useEffect(() => {
    if (!highlightColumn) return;
    const timer = setTimeout(() => setHighlightColumn(""), 1200);
    return () => clearTimeout(timer);
  }, [highlightColumn]);
  // A source names the list when the page alone does not (a Home section).
  const openItem = (kind: ItemKind, row: Row, source?: ListSource) => {
    pushFromList(itemPath(kind, row), source);
    setDialog({ kind, row, source });
  };
  // Clicking an Approvals card puts its shareable link in the address.
  const openReviewCard = (row: Row, source?: ListSource) => {
    pushFromList(reviewHash(row.id), source);
    setDialog({ kind: "review", row, source });
  };
  // Share as artifact from a note's header or menu opens the new draft.
  const sharedArtifact = (id: string) => {
    setDialog(null);
    location.hash = `${viewHashes.shared}/${id}`;
  };
  const closeDialog = () => {
    // Opened from a list: go back to the list's own entry (0.32.0), so the
    // address is the list, its scroll and filters stay, and Back does not
    // reopen the item. The hashchange that follows shows the page.
    const depth = listDepth();
    if (depth > 0) {
      // Saved or confirmed already: the hashchange may arrive before the
      // closed dialog's render resets this, and must not ask again.
      edited.current = 0;
      setDialog(null);
      history.go(-depth);
      return;
    }
    // Replace, so Back never reopens the review. A review reached from a link
    // over another page returns to that page, like an item.
    if (reviewFocusFromHash(location.hash)) {
      if (view === "reviews") setAddress(viewHashes.reviews);
      else
        pushAddress(
          view === "search" && searchText
            ? searchHash(searchText)
            : viewStateHash(view, viewState),
        );
    }
    if (isItemHash(location.hash))
      pushAddress(
        view === "search" && searchText
          ? searchHash(searchText)
          : viewStateHash(view, viewState),
      );
    setDialog(null);
  };
  // A hit is compact, so open the loaded record; one newer than the last load
  // is read by id first.
  const openHit = async (hit: SearchHit, inArchive = false) => {
    const kind: ItemKind = hit.collection === "tasks" ? "task" : "note";
    const row = [...data[hit.collection], ...archived[hit.collection]].find(
      (x) => x.id === hit.id,
    );
    if (row) return openItem(kind, row);
    try {
      const [fresh] = await crewApi.read(hit.collection, {
        id: hit.id,
        archived: inArchive,
      });
      if (!fresh) throw new Error("missing");
      openItem(kind, fresh);
      void load({ silent: true });
    } catch {
      setNotice(
        kind === "task"
          ? t("That task couldn't be opened. It may have just changed; try again.")
          : t("That note couldn't be opened. It may have just changed; try again."),
      );
    }
  };
  const perform = async (
    work: () => Promise<unknown>,
    message: string | (() => string) = t("Saved."),
  ) => {
    setBusy(true);
    busyRef.current = true;
    loadFailed.current = false;
    setError("");
    setNotice("");
    try {
      await work();
      await load();
      setSaves((n) => n + 1);
      setNotice(typeof message === "function" ? message() : message);
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t("Could not save. Refresh and try again."),
      );
      return false;
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };
  // Archive restores (one row, a bucket or a selection) run one at a time;
  // failures are reported by title and the rest still restore.
  const restoreArchived = (items: RestoreItem[]) => {
    const failed: string[] = [];
    let reason = "";
    return perform(
      async () => {
        for (const { collection, row } of items) {
          try {
            await crewApi.write(
              `${collection === "buckets" ? "bucket" : collection === "agents" ? "agent" : collection === "tasks" ? "task" : "note"}.update`,
              { archived: false },
              row,
            );
          } catch (e) {
            failed.push(val(row, "title") || val(row, "name"));
            reason ||= e instanceof Error ? e.message : "";
          }
        }
        if (failed.length === items.length)
          throw new Error(
            t("Could not restore {names}.", { names: failed.join(", ") }) +
              (reason ? ` ${reason}` : ""),
          );
      },
      () =>
        failed.length
          ? t("Restored {done} of {total}. Could not restore {names}.", {
              done: items.length - failed.length,
              total: items.length,
              names: failed.join(", "),
            }) + (reason ? ` ${reason}` : "")
          : items.length === 1
            ? t("Restored. Prior approvals were not reactivated.")
            : t("Restored {n} items. Prior approvals were not reactivated.", {
                n: items.length,
              }),
    );
  };
  const save = async (
    action: string,
    fields: Record<string, unknown>,
    row?: Row,
    reason = "",
    keepOpen: boolean | "requestApproval" = false,
  ) => {
    const editsAtSave = edited.current;
    // A changed draft withdraws a pending approval; say so, as file changes do.
    const withdraws =
      action === "task.update" &&
      !!row &&
      ((typeof fields.draft === "string" && fields.draft !== val(row, "draft")) ||
        ["draft_options", "draft_selection", "draft_recipient"].some(key => key in fields)) &&
      data.reviews.some(
        (x) => val(x, "task") === row.id && val(x, "status") === "pending",
      );
    const saved = await perform(
      async () => {
        const updated = await crewApi.write(action, fields, row, reason);
        if (keepOpen) {
          // A keystroke after Save still needs the dialog's discard prompt.
          if (edited.current === editsAtSave) edited.current = 0;
          setDialog((open) =>
            open?.row?.id === updated.id ? { ...open, row: updated } : open,
          );
        }
        if (keepOpen === "requestApproval") {
          try {
            await crewApi.write("review.request", {}, updated, "");
          } catch (error) {
            throw new Error(t("Task saved. Approval request failed.") + " " + (error instanceof Error ? error.message : ""));
          }
        }
      },
      keepOpen === "requestApproval" ? t("Approval requested.") : withdraws ? `${t("Saved.")} ${withdrawnNoticeText()}` : t("Saved."),
    );
    if (saved && keepOpen !== true) closeDialog();
  };
  // After a file change withdrew an approval the task has a new revision; the
  // open form takes it so its next save does not conflict.
  const refreshDialogRow = async (kind: ItemKind, id: string) => {
    try {
      const [fresh] = await crewApi.read(kind === "task" ? "tasks" : "notes", {
        id,
      });
      if (fresh)
        setDialog((open) =>
          open && open.kind === kind && open.row?.id === id
            ? { ...open, row: fresh }
            : open,
        );
    } catch {
      /* The next save reports a conflict instead. */
    }
  };
  const name = (id: string, c = "agents") =>
    val(
      [...data[c], ...(archived[c] || [])].find((x) => x.id === id),
      "name",
    ) || (id ? t("Unavailable agent") : t("Unassigned"));
  const invalidAssignment = (task: Row) => {
    const id = val(task, "assigned_agent");
    return !!id && !data.agents.some((agent) => agent.id === id);
  };
  const openTasks = data.tasks.filter((task) => !isClosed(task));
  const unassignedCount = openTasks.filter(
    (task) => !val(task, "assigned_agent"),
  ).length;
  const invalidCount = openTasks.filter(invalidAssignment).length;
  const onHoldCount = openTasks.filter(onHold).length;
  const wakeMissing = new Set(
    strandedWakes(bridges, data.tasks, data.agents).map((x) => x.task.id),
  );
  // One filter option per active agent; its count is the cards it shows.
  const agentOptions = [...data.agents]
    .sort((a, b) => byName(val(a, "name"), val(b, "name")))
    .map((agent) => ({
      agent,
      count: data.tasks.filter((x) => val(x, "assigned_agent") === agent.id)
        .length,
    }));
  const labelsAvailable = knownLabels(data.tasks);
  const pending = data.reviews.filter((x) => val(x, "status") === "pending");
  const matches = (x: Row) =>
    [
      val(x, "title"),
      val(x, "description"),
      val(x, "body"),
      ...list(x, "labels"),
    ]
      .join(" ")
      .toLowerCase()
      .includes(boardSearch.text.toLowerCase()) &&
    tokensMatch(boardSearch.tokens, x, agentNames);
  // Every filter but the column; the columns split these by status.
  const boardTasks = data.tasks.filter(
    (x) =>
      matches(x) &&
      assignmentMatches(assignmentFilter, x, invalidAssignment) &&
      holdMatches(holdFilter, x) &&
      labelMatches(viewState.label, x) &&
      statusMatches(viewState.status, x) &&
      (!viewState.heldOver || isLongHeld(x)),
  );
  const boardSearched = boardSearch.text !== "" || boardSearch.tokens.length > 0;
  const emptyBoard = view === "board" && ready && !data.tasks.length &&
    !boardFiltered && !boardSearched;
  const showBoard = view === "board" && ready && !emptyBoard;
  // A label chosen (filter or search) shows its older closed tasks too, so a
  // release-0.21.0 label finds that release's work.
  const labelChosen =
    viewState.label !== "" || boardSearch.tokens.some((t) => t.key === "label");
  // Note count and latest note update per bucket, for the cards and their sorts.
  const bucketStats = new Map<string, { count: number; latest: string }>();
  for (const note of data.notes) {
    const id = val(note, "bucket");
    const stats = bucketStats.get(id) ?? { count: 0, latest: "" };
    stats.count++;
    if (String(note.updated || "") > stats.latest)
      stats.latest = String(note.updated || "");
    bucketStats.set(id, stats);
  }
  const bucketCounts = new Map(
    [...bucketStats].map(([id, stats]) => [id, stats.count]),
  );
  const sortedBuckets = [...data.buckets].sort((a, b) => {
    const [sa, sb] = [bucketStats.get(a.id), bucketStats.get(b.id)];
    const order =
      viewState.bucketSort === "notes"
        ? (sb?.count ?? 0) - (sa?.count ?? 0)
        : viewState.bucketSort === "activity"
          ? byNewest(sa?.latest, sb?.latest)
          : 0;
    return order || byName(val(a, "name"), val(b, "name"));
  });
  // The phone sheet's search and responsible agent narrow the list too.
  const noteText = phone ? noteSearch.trim().toLowerCase() : "";
  const noteAgentShown = phone && data.agents.some((x) => x.id === noteAgent) ? noteAgent : "";
  const shownNotes = data.notes
    .filter((x) => !bucket || val(x, "bucket") === bucket)
    .filter(
      (x) =>
        !noteAgentShown ||
        val(data.buckets.find((b) => b.id === val(x, "bucket")), "responsible_agent") === noteAgentShown,
    )
    .filter(
      (x) =>
        !noteText ||
        `${val(x, "title")} ${val(x, "body")}`.toLowerCase().includes(noteText),
    )
    .sort((a, b) => {
      const sort = viewState.noteSort;
      const order =
        sort === "title"
          ? byName(val(a, "title"), val(b, "title"))
          : sort === "created"
            ? byNewest(a.created, b.created)
            : sort === "bucket"
              ? byName(
                  name(val(a, "bucket"), "buckets"),
                  name(val(b, "bucket"), "buckets"),
                )
              : 0;
      return (
        order ||
        byNewest(a.updated, b.updated) ||
        byName(val(a, "title"), val(b, "title"))
      );
    });
  // The board's columns as shown, so a task dialog steps in card order.
  const boardColumns = boardStatuses.map(([status, label]) => {
    // The Done column holds every closed task: Done and Won't do.
    const tasks = boardTasks.filter((x) =>
      status === "done" ? isClosed(x) : val(x, "status") === status,
    );
    tasks.sort((a, b) => viewState.taskSort === "held"
      ? (onHold(a) && !isClosed(a) ? heldSince(a) || Infinity : Infinity) - (onHold(b) && !isClosed(b) ? heldSince(b) || Infinity : Infinity)
      : val(b, "updated").localeCompare(val(a, "updated")));
    // Older closed tasks fold away unless a label is chosen or the owner
    // asks for them.
    const done =
      status === "done"
        ? doneColumn(tasks, showOlderDone || labelChosen || viewState.status === "done" || viewState.status === "wont_do")
        : null;
    return { status, label, tasks, done, shown: done ? done.tasks : tasks };
  });
  const shownColumn = boardColumns.some((c) => c.status === phoneColumn)
    ? phoneColumn
    : "todo";
  // The list under the open record dialog, as the page shows it (0.31.0):
  // the board's cards, the Notes page's notes or bucket cards, the agents,
  // pending reviews or past decisions, or the Search page's results. Since
  // 0.35.0 every record dialog has a list: the Home section it was opened
  // from (its source), else the page's list for its kind, else the kind's
  // natural list (a link to another kind, a review over Search). An item its
  // list is hiding does not step; the capsule keeps its slot, hidden.
  const as = (kind: Kind) => (row: Row) => ({ kind, row });
  // A phone shows one board column: the shown one, or the task's own.
  const taskColumns = (id: string) => {
    if (!phone) return boardColumns;
    const shown = boardColumns.find((c) => c.status === shownColumn);
    if (shown?.shown.some((x) => x.id === id)) return [shown];
    return boardColumns.filter((c) => c.shown.some((x) => x.id === id));
  };
  // Pending reviews, or past decisions, as the Approvals page lists them.
  const reviewList = (row: Row) => {
    const status = val(data.reviews.find((x) => x.id === row.id) ?? row, "status");
    return data.reviews
      .filter((x) => (val(x, "status") === "pending") === (status === "pending"))
      .map(as("review"));
  };
  const pageList = (kind: Kind, row: Row): { kind: Kind; row: Row }[] | null => {
    switch (`${view}:${kind}`) {
      case "board:task":
        return taskColumns(row.id).flatMap((c) => c.shown).map(as("task"));
      case "memory:note":
        return shownNotes.map(as("note"));
      case "memory:bucket":
        return sortedBuckets.map(as("bucket"));
      case "agents:agent":
        return data.agents.map(as("agent"));
      case "reviews:review":
        return reviewList(row);
    }
    if (view !== "search" || kind === "review") return null;
    // Records not loaded here are skipped, as an inaccessible item is.
    const rows: Record<SearchEntry["kind"], Row[]> = {
      task: [...data.tasks, ...archived.tasks],
      note: [...data.notes, ...archived.notes],
      agent: data.agents,
      bucket: data.buckets,
    };
    return searchEntries.flatMap(({ kind, id }) => {
      const row = rows[kind].find((x) => x.id === id);
      return row ? [{ kind, row }] : [];
    });
  };
  // A record with no list on this page: its collection's own list.
  const naturalList = (kind: Kind, row: Row): { kind: Kind; row: Row }[] => {
    switch (kind) {
      case "task":
        return taskColumns(row.id).flatMap((c) => c.shown).map(as("task"));
      case "note":
        return [...data.notes]
          .sort((a, b) => byNewest(a.updated, b.updated))
          .map(as("note"));
      case "bucket":
        return sortedBuckets.map(as("bucket"));
      case "agent":
        return data.agents.map(as("agent"));
      case "review":
        return reviewList(row);
    }
  };
  const dialogList = ((): { kind: Kind; row: Row }[] | null => {
    if (!dialog?.row) return null;
    if (dialog.source)
      return homeList(dialog.source, {
        tasks: data.tasks,
        notes: data.notes,
        agents: data.agents,
        pending,
        invalidAssignment,
      });
    return pageList(dialog.kind, dialog.row) ?? naturalList(dialog.kind, dialog.row);
  })();
  const dialogIndex =
    dialogList?.findIndex(
      (x) => x.kind === dialog?.kind && x.row.id === dialog?.row?.id,
    ) ?? -1;
  // Moves the open dialog to the item `step` away in its list, without
  // wrapping. Unsaved changes ask first (staying adds no history); a move
  // pushes one history entry with the new item's link (0.32.0), so Back and
  // Forward retrace the items moved through. The list's source stays.
  const stepDialog = (step: Step): StepResult => {
    const target = dialogIndex >= 0 ? dialogList?.[dialogIndex + step] : undefined;
    if (!target) return "end";
    if (busy || !discardOk()) return "stayed";
    const { kind, row } = target;
    stepTrail(kind === "review" ? reviewHash(row.id) : itemPath(kind, row));
    setDialog({ kind, row, source: dialog?.source });
    return "moved";
  };
  // Archive task from the Approval detail's ⋯ menu (0.40.0): the work is no
  // longer needed, where Reject says the draft is not good. One write: the
  // server archives the task and withdraws its pending review together. No
  // confirmation, no "Saved." and no inline error: a failed archive shows an alert.
  const archiveFromApproval = async (review: Row, task: Row) => {
    if (busyRef.current) return;
    // The list and the place in it, before the archive shortens the list.
    const list = dialogList,
      index = dialogIndex,
      source = dialog?.source;
    setBusy(true);
    busyRef.current = true;
    loadFailed.current = false;
    setError("");
    setNotice("");
    try {
      let reloaded = false;
      try {
        await crewApi.write("task.update", { archived: true }, task);
      } catch {
        // The reload gives a retry the task's current revision. It also tells
        // a write that did not happen from one whose answer was lost: only a
        // fresh load in which the task is archived and the review no longer
        // pending counts as archived.
        const fresh =
          (await load({ silent: true })) === "ok" ? loaded.current : null;
        if (
          !fresh ||
          fresh.tasks.some((x) => x.id === task.id) ||
          !fresh.reviews.some(
            (x) => x.id === review.id && val(x, "status") !== "pending",
          )
        ) {
          // Nothing was archived: the approval stays as it is, with what the
          // owner typed.
          showToast({
            tone: "alert",
            text: t("Couldn't archive the task. Try again."),
            ms: messageToastMs,
          });
          return;
        }
        reloaded = true;
      }
      if (!reloaded) await load();
      setSaves((n) => n + 1);
      const open = dialogRef.current;
      if (open?.kind === "review" && open.row?.id === review.id) {
        const pendingNow = (loaded.current?.reviews ?? data.reviews).filter(
          (x) => val(x, "status") === "pending" && val(x, "task") !== task.id,
        );
        const next = approvalAfterArchive(list, index, pendingNow);
        if (next) {
          // Replaces the archived approval's entry and keeps its state: Back
          // never returns to it, and closing still goes to the list's own entry.
          setAddress(reviewHash(next.id));
          setDialog({ kind: "review", row: next, source });
        } else closeDialog();
      }
      setToast(null);
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };
  const listNoun = dialog?.source
    ? listSourceNoun(dialog.source)
    : view === "search" && dialog?.kind !== "review"
      ? "result"
      : dialog?.kind ?? "item";
  const [seeding, setSeeding] = useState(false);
  const seed = async () => {
    setSeeding(true);
    try {
      await perform(async () => {
        await crewApi.write("starter.setup", {});
      }, t("Your five starter agents and their buckets are ready."));
    } finally {
      setSeeding(false);
    }
  };
  const starterCrewBanner = !loading && !data.agents.length && (
    <div className="pc-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[var(--pc-accent-soft)]/50 border-[var(--pc-accent)]/30">
      <div className="space-y-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--pc-accent)]">
          {t("START WITH A SMALL CREW")}
        </span>
        <h2 className="text-base font-semibold tracking-tight m-0">
          {t("A shared identity for every agent.")}
        </h2>
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          {t("Create Build, Deploy, Design, Learn and Network with a bucket each. Edit their identities to fit your work.")}
        </p>
      </div>
      <Button
        variant="primary"
        disabled={busy}
        aria-busy={seeding || undefined}
        onClick={() => void seed()}
      >
        {seeding ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
        {t("Set up starter crew")}
      </Button>
    </div>
  );
  const archivedRow =
    dialog?.row && (dialog.kind === "task" || dialog.kind === "note")
      ? archived[`${dialog.kind}s`].find((x) => x.id === dialog.row?.id)
      : undefined;
  const archiveNotice = !archivedRow
    ? ""
    : dialog?.kind === "note" && !archivedRow.archived
      ? t("This note is read-only because its bucket is archived. Restore the bucket from the Archive view to make changes.")
      : dialog?.kind === "note"
        ? t("This note is archived and read-only. Restore it from the Archive view to make changes.")
        : t("This task is archived and read-only. Restore it from the Archive view to make changes.");
  const descriptions = {
    home: t("Where you and your AI agents share tasks and notes. Agents do the work; you decide what's approved."),
    board: t("Follow each task from request to finished work. Agents draft; you decide what's approved."),
    memory: t("Decisions, preferences and findings every agent can find."),
    reviews:
      t("Review the exact draft. Approval never sends or publishes anything."),
    agents:
      t("Give each agent a name and an identity saved in Crew. Connected AI chats read it directly."),
    archive: t("Restore notes, tasks and buckets without losing their history."),
    connect: t("Connect your AI app once via MCP, then ask it to work as any agent in Crew."),
    guide: t("What Crew does, what each page is for, and the words it uses."),
    search: t("Every task, note, agent and bucket that matches your words."),
    shared:
      t("Frozen copies of notes, shared by a secret link with no sign-in. Agents draft them; only you publish, update, expire, revoke or archive them. Editing a source note never changes a published page."),
    settings: t("Language, appearance, help, backups, your account and the server version."),
  };
  // The board's controls: one toolbar row on a desktop, the filter sheet on a phone.
  const boardSearchField = (
    <div className="crew-search relative flex-1 min-w-[200px]">
      <SearchIcon
        size={14}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--pc-text-muted)] pointer-events-none"
      />
      <input
        type="search"
        aria-label={t("Search tasks")}
        placeholder={t("Search tasks, or label:bug…")}
        title={t("Search titles, descriptions and labels. label:, agent: and status: filter; Enter turns them into filter chips.")}
        value={query}
        className="pc-input h-9 pl-8 text-sm"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const { text, changes } = commitBoardSearch(query, agentNames);
          if (!Object.keys(changes).length) return;
          e.preventDefault();
          setQuery(text);
          updateBoard(changes);
        }}
      />
    </div>
  );
  const assignmentSelect = (
    <select
      aria-label={t("Filter by assignment")}
      value={assignmentFilter}
      className={phone ? "pc-select h-9 text-sm" : "pc-select !w-auto h-9 text-sm"}
      onChange={(e) => setAssignmentFilter(e.target.value)}
    >
      <option value="all">{t("All tasks")}</option>
      <option value="unassigned">
        {t("Unassigned")} ({unassignedCount})
      </option>
      <option value="invalid">
        {t("Invalid assignments")} ({invalidCount})
      </option>
      {agentOptions.length > 0 && (
        <optgroup label={t("By agent")}>
          {agentOptions.map(({ agent, count }) => (
            <option key={agent.id} value={agent.id}>
              {val(agent, "name")} ({count})
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
  const sortControl = (
    <select
      aria-label={t("Sort tasks")}
      title={t("Sort tasks")}
      value={viewState.taskSort}
      className={phone ? "pc-select h-9 text-sm" : "pc-select !w-auto h-9 text-sm"}
      onChange={(e) =>
        updateBoard({ taskSort: e.target.value as ViewState["taskSort"] })
      }
    >
      <option value="updated">{t("Last updated")}</option>
      <option value="held">{t("Oldest hold first")}</option>
    </select>
  );
  const filterFields = (
    <>
      <label className="crew-field">
        <span>{t("Readiness")}</span>
        <select
          aria-label={t("Filter by hold")}
          value={holdFilter}
          onChange={(e) => setHoldFilter(e.target.value as HoldFilter)}
        >
          {holdFilters.map((key) => (
            <option key={key} value={key}>
              {t(holdFilterLabels[key])}
              {key === "on_hold"
                ? ` (${onHoldCount})`
                : key === "ready"
                  ? ` (${openTasks.length - onHoldCount})`
                  : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="crew-filters-check">
        <input
          type="checkbox"
          checked={!!viewState.heldOver}
          onChange={(e) =>
            updateBoard(
              e.target.checked
                ? { hold: "on_hold", heldOver: "3d" }
                : { heldOver: "" },
            )
          }
        />
        {t("On hold over 3 days")} ({longHolds(data.tasks).length})
      </label>
      <label className="crew-field">
        <span>{t("Label")}</span>
        <select
          aria-label={t("Filter by label")}
          value={viewState.label.toLowerCase()}
          onChange={(e) => updateBoard({ label: e.target.value })}
        >
          <option value="">{t("All labels")}</option>
          {viewState.label &&
            !labelsAvailable.some(
              (x) => x.label.toLowerCase() === viewState.label.toLowerCase(),
            ) && (
              <option value={viewState.label.toLowerCase()}>
                {viewState.label} (0)
              </option>
            )}
          {labelsAvailable.map(({ label, count }) => (
            <option key={label.toLowerCase()} value={label.toLowerCase()}>
              {label} ({count})
            </option>
          ))}
        </select>
      </label>
      <label className="crew-field">
        <span>{t("Status")}</span>
        <select
          aria-label={t("Filter by status")}
          value={viewState.status}
          onChange={(e) => updateBoard({ status: e.target.value })}
        >
          <option value="">{t("All statuses")}</option>
          {statuses.map(([value, label]) => (
            <option key={value} value={value}>
              {t(label)}
            </option>
          ))}
        </select>
      </label>
    </>
  );
  const agentRow = (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label={t("Filter by agent")}
    >
      <button
        type="button"
        aria-pressed={assignmentFilter === "all"}
        aria-label={t("All agents, {n} open", { n: openTasks.length })}
        onClick={() => setAssignmentFilter("all")}
        className={`crew-agent-chip min-h-8 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors ${
          assignmentFilter === "all"
            ? "border-[var(--pc-accent)] bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
            : "border-[var(--pc-border)] bg-[var(--pc-surface)] text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] hover:border-[var(--pc-border-strong)]"
        }`}
      >
        <span>{t("All")}</span>
        <span className="tabular-nums opacity-75" aria-hidden="true">
          {openTasks.length}
        </span>
      </button>
      {agentOptions.map(({ agent }) => {
        const agentName = val(agent, "name");
        const count = openTasks.filter(
          (x) => val(x, "assigned_agent") === agent.id,
        ).length;
        const selected = assignmentFilter === agent.id;
        return (
          <button
            type="button"
            key={agent.id}
            aria-pressed={selected}
            aria-label={t("{name}, {n} open", { name: agentName, n: count })}
            title={
              selected
                ? t("Show all agents")
                : t("Filter by agent {name}", { name: agentName })
            }
            onClick={() => setAssignmentFilter(selected ? "all" : agent.id)}
            className={`crew-agent-chip min-h-8 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer transition-colors ${
              selected
                ? "border-[var(--pc-accent)] bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                : "border-[var(--pc-border)] bg-[var(--pc-surface)] text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] hover:border-[var(--pc-border-strong)]"
            }`}
          >
            <span
              className="w-5 h-5 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-[10px] font-bold grid place-items-center"
              aria-hidden="true"
            >
              {agentInitials(agentName, data.agents)}
            </span>
            <span>{agentName}</span>
            <span className="tabular-nums opacity-75" aria-hidden="true">
              {count}
            </span>
          </button>
        );
      })}
      {unassignedCount > 0 && (
        <button
          type="button"
          aria-pressed={assignmentFilter === "unassigned"}
          aria-label={t("Unassigned, {n} open", { n: unassignedCount })}
          onClick={() =>
            setAssignmentFilter(
              assignmentFilter === "unassigned" ? "all" : "unassigned",
            )
          }
          className={`crew-agent-chip min-h-8 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors ${
            assignmentFilter === "unassigned"
              ? "border-[var(--pc-accent)] bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
              : "border-[var(--pc-border)] bg-[var(--pc-surface)] text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] hover:border-[var(--pc-border-strong)]"
          }`}
        >
          <span>{t("Unassigned")}</span>
          <span className="tabular-nums opacity-75" aria-hidden="true">
            {unassignedCount}
          </span>
        </button>
      )}
    </div>
  );
  const titleHelp = viewHelp[view];
  // Phones: the page's filter icon counts every active filter, search included.
  const assignmentLabel =
    assignmentFilter === "unassigned"
      ? t("Unassigned")
      : assignmentFilter === "invalid"
        ? t("Invalid assignments")
        : t("Agent: {name}", { name: name(assignmentFilter) });
  const boardFilterCount =
    chips.length + (assignmentFilter !== "all" ? 1 : 0) + (boardSearched ? 1 : 0);
  const noteFilterCount =
    (bucket ? 1 : 0) + (noteText ? 1 : 0) + (noteAgentShown ? 1 : 0);
  // Home's + (0.34.0) opens a menu of everything the owner can create.
  const createItems: PopoverItem[] = [
    { label: t("Task"), icon: icons.tasks, onSelect: () => setDialog({ kind: "task" }) },
    {
      label: t("Note"),
      icon: icons.notes,
      disabled: !data.buckets.length,
      onSelect: () => setDialog({ kind: "note" }),
    },
    { label: t("Bucket"), icon: icons.bucket, onSelect: () => setDialog({ kind: "bucket" }) },
    { label: t("Agent"), icon: icons.agent, onSelect: () => setDialog({ kind: "agent" }) },
    { label: t("Shared page"), icon: icons.shared, onSelect: () => setNewShared(true) },
  ];
  const emptyMemory = view === "memory" && ready && !data.notes.length &&
    !data.buckets.length && !noteText && !noteAgentShown;
  const showMemory = view === "memory" && ready && !emptyMemory;
  const phoneAdd: PageAction | undefined =
    view === "home"
      ? {
          label: t("Create"),
          menu: { open: !!createAnchor },
          onClick: (anchor) => setCreateAnchor(anchor ?? null),
        }
      : showBoard
      ? { label: t("New task"), onClick: () => setDialog({ kind: "task" }) }
      : showMemory
        ? {
            label: t("New note"),
            disabled: !data.buckets.length,
            onClick: () => setDialog({ kind: "note" }),
          }
        : view === "agents"
          ? { label: t("New agent"), onClick: () => setDialog({ kind: "agent" }) }
          : undefined;
  const phoneActions: PageAction[] =
    showMemory
      ? [
          { label: t("New bucket"), onClick: () => setDialog({ kind: "bucket" }) },
          ...(selectedBucket
            ? [
                {
                  label: t("Edit bucket {name}", { name: val(selectedBucket, "name") }),
                  onClick: () => openItem("bucket", selectedBucket),
                },
              ]
            : []),
        ]
      : view === "board" && (boardFiltered || boardSearched)
        ? [{ label: t("Clear all filters"), onClick: clearBoard }]
        : [];
  const sourceForHit = (hit: SearchHit) =>
    data[hit.collection].find((row) => row.id === hit.id) ??
    archived[hit.collection].find((row) => row.id === hit.id);
  // Shown over the page, or inside the open record dialog (see Modal).
  const actionToast = toast && (
    <UndoToast
      key={toast.id}
      text={toast.text}
      tone={toast.tone}
      ms={toast.ms}
      left={toast.left}
      busy={busy}
      dismiss={dismissToast}
    />
  );
  const globalSearch = (
    <GlobalSearch
      sourceForHit={sourceForHit}
      agents={data.agents}
      buckets={data.buckets}
      pageText={view === "search" ? searchText : null}
      disabled={dialog !== null}
      onOpenHit={(hit) => void openHit(hit)}
      onOpenAgent={(row) => openItem("agent", row)}
      onOpenBucket={(row) => openItem("bucket", row)}
    />
  );
  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="p-4 flex items-center justify-between border-b border-[var(--pc-border)]">
        <a
          href={viewHashes.home}
          aria-label={t("Crew, go to Home")}
          onClick={() => setDrawerOpen(false)}
          className="crew-logo text-left no-underline rounded-lg hover:opacity-85 transition-opacity focus-visible:outline-2 focus-visible:outline-[var(--pc-accent)] focus-visible:outline-offset-2"
        >
          <Brand />
        </a>
        <button
          type="button"
          className="md:hidden pc-btn pc-btn--ghost pc-btn--icon"
          aria-label="Close navigation"
          onClick={() => setDrawerOpen(false)}
        >
          <X size={16} />
        </button>
      </div>

      <div className="p-3 space-y-1 flex-1 overflow-y-auto">
        <Button
          variant="primary"
          className="w-full mb-2.5"
          aria-haspopup="dialog"
          aria-expanded={!!createAnchor}
          onClick={(e) => {
            setDrawerOpen(false);
            setCreateAnchor(e.currentTarget as HTMLElement);
          }}
        >
          <Plus size={16} />
          {t("New")}
        </Button>

        <nav aria-label={t("Workspace")} className="space-y-0.5">
          {nav.map(([key, label, icon]) => {
            const active = view === key;
            return (
              <a
                key={key}
                href={viewHashes[key]}
                aria-current={active ? "page" : undefined}
                onClick={() => setDrawerOpen(false)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                  active
                    ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                    : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
                }`}
              >
                <span aria-hidden="true" className="shrink-0 inline-flex">
                  {icon}
                </span>
                <span className="flex-1 text-left truncate">{t(label)}</span>
                {key === "reviews" && pending.length > 0 && (
                  <b className="px-1.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-[var(--pc-accent)] text-[var(--pc-accent-text)]">
                    {pending.length}
                  </b>
                )}
              </a>
            );
          })}
        </nav>

        <div className="crew-sidebar-bottom pt-3 mt-3 border-t border-[var(--pc-border)] space-y-0.5">
          {secondaryNav.map(([key, label, icon]) => {
            const active = view === key;
            return (
              <a
                key={key}
                href={viewHashes[key]}
                aria-current={active ? "page" : undefined}
                onClick={() => setDrawerOpen(false)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium no-underline transition-colors ${
                  active
                    ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                    : "text-[var(--pc-text-muted)] hover:bg-[var(--pc-surface-subtle)] hover:text-[var(--pc-text)]"
                }`}
              >
                <span aria-hidden="true" className="shrink-0 inline-flex">
                  {icon}
                </span>
                <span className="flex-1 text-left truncate">{t(label)}</span>
              </a>
            );
          })}
        </div>
      </div>

      <div className="p-3 border-t border-[var(--pc-border)] flex items-center justify-between gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setDrawerOpen(false);
            setBackupsOpen(true);
          }}
          title={t("Backup")}
        >
          <HardDriveDownload size={15} />
          {t("Backup")}
        </Button>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle color theme"
            onClick={() => setScheme(scheme === "light" ? "dark" : "light")}
          >
            {scheme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Sign out")}
            title={t("Sign out")}
            onClick={() => api.logout()}
          >
            <LogOut size={15} />
          </Button>
        </div>
      </div>
    </div>
  );

  const statusDotClass: Record<string, string> = {
    todo: "bg-[var(--pc-text-muted)]",
    in_progress: "bg-[var(--pc-info)]",
    needs_review: "bg-[var(--pc-warn)]",
    done: "bg-[var(--pc-accent)]",
  };

  const pageWidthClass =
    view === "settings" || view === "connect"
      ? "max-w-3xl mx-auto"
      : view === "reviews" || view === "shared" || view === "guide" || view === "search"
        ? "max-w-4xl mx-auto"
        : view === "board"
          ? "max-w-7xl mx-auto"
          : "max-w-5xl mx-auto";

  return (
    <HelpModeContext.Provider value={helpMode(connection)}>
    <div className={`min-h-dvh flex bg-[var(--pc-bg)] text-[var(--pc-text)] crew-app${phone ? " crew-phone" : ""}`}>
      {instanceLineVisible && (
        <div className="crew-instance-line" aria-hidden="true" />
      )}

      {/* Desktop sidebar (Forms & Links parity) */}
      <aside className="crew-sidebar hidden md:block w-[248px] shrink-0 border-r border-[var(--pc-border)] bg-[var(--pc-surface)] sticky top-0 h-dvh">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer (Forms & Links parity) */}
      {drawerOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-[264px] bg-[var(--pc-surface)] h-full shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {serverVersion?.localOnly && (
          <aside
            role="status"
            className="px-4 py-2 text-xs font-medium bg-[var(--pc-warn-soft)] text-[var(--pc-warn)] border-b border-[var(--pc-border)] text-center"
          >
            {t("Not backed up: data lives only on this app’s disk.")}
          </aside>
        )}

        {phone ? (
          <MobileTopBar
            title={t(pages.find((x) => x[0] === view)?.[1] ?? "")}
            view={view}
            search={globalSearch}
            onOpenDrawer={() => setDrawerOpen(true)}
            filter={
              showBoard
                ? {
                    label: t("Filters"),
                    count: boardFilterCount,
                    open: boardSheet,
                    onOpen: () => setBoardSheet(true),
                  }
                : showMemory
                  ? {
                      label: t("Filter and sort"),
                      count: noteFilterCount,
                      open: notesSheet,
                      onOpen: () => setNotesSheet(true),
                    }
                  : undefined
            }
            add={phoneAdd}
            addSlot={view === "shared" && <span ref={setSharedMobileHeader} className="contents" />}
            description={descriptions[view]}
            help={titleHelp}
            actions={phoneActions}
            refresh={{
              busy: refreshing,
              disabled: busy || loading || refreshing,
              run: () => void refreshNow(),
            }}
          />
        ) : (
          <header className="hidden md:block px-6 lg:px-8 py-2.5 border-b border-[var(--pc-border)] bg-[var(--pc-surface)] sticky top-0 z-20">
            <div className={`${pageWidthClass} flex items-center justify-between gap-4`}>
              <div className="flex-1 max-w-md min-w-0">{globalSearch}</div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  className={refreshing ? "is-refreshing" : ""}
                  aria-label={t("Refresh")}
                  title={refreshing ? t("Refreshing…") : t("Refresh")}
                  aria-busy={refreshing || undefined}
                  disabled={busy || loading || refreshing}
                  onClick={() => void refreshNow()}
                >
                  <span className="crew-refresh-icon inline-flex" aria-hidden="true">
                    <RefreshCw size={15} />
                  </span>
                </Button>
              </div>
            </div>
          </header>
        )}

        {refreshStatus && (
          <div className="px-4 sm:px-6 md:px-8 pt-3">
            <p
              className={`${pageWidthClass} px-3.5 py-2 rounded-lg text-xs font-medium m-0 ${
                refreshStatus.ok
                  ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                  : "bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
              }`}
              role={refreshStatus.ok ? "status" : "alert"}
            >
              {refreshStatus.text}
            </p>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 md:p-8 min-w-0">
          <div className={`${pageWidthClass} space-y-6`}>
          {!phone && (
            <div
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              ref={view === "shared" ? setSharedHeader : undefined}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-2xl font-semibold tracking-tight m-0">
                    {t(pages.find((x) => x[0] === view)?.[1] ?? "")}
                  </h1>
                  {titleHelp && <Help topic={titleHelp} />}
                </div>
                <p className="text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
                  {descriptions[view]}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {view === "home" && (
                  <Button
                    variant="primary"
                    aria-label={t("＋ New")}
                    aria-haspopup="dialog"
                    aria-expanded={!!createAnchor}
                    onClick={(e) => setCreateAnchor(e.currentTarget as HTMLElement)}
                  >
                    <Plus size={15} aria-hidden="true" />
                    <span>{t("＋ New").replace(/^＋\s*/, "")}</span>
                  </Button>
                )}
                {showBoard && (
                  <Button
                    variant="primary"
                    aria-label={t("＋ New task")}
                    onClick={() => setDialog({ kind: "task" })}
                  >
                    <Plus size={15} aria-hidden="true" />
                    <span>{t("＋ New task").replace(/^＋\s*/, "")}</span>
                  </Button>
                )}
                {showMemory && (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => setDialog({ kind: "bucket" })}
                    >
                      <Folder size={15} aria-hidden="true" />
                      {t("New bucket")}
                    </Button>
                    <Button
                      variant="primary"
                      aria-label={t("＋ New note")}
                      disabled={!data.buckets.length}
                      onClick={() => setDialog({ kind: "note" })}
                    >
                      <Plus size={15} aria-hidden="true" />
                      <span>{t("＋ New note").replace(/^＋\s*/, "")}</span>
                    </Button>
                  </>
                )}
                {view === "agents" && (
                  <Button
                    variant="primary"
                    aria-label={t("＋ New agent")}
                    onClick={() => setDialog({ kind: "agent" })}
                  >
                    <Plus size={15} aria-hidden="true" />
                    <span>{t("＋ New agent").replace(/^＋\s*/, "")}</span>
                  </Button>
                )}
              </div>
            </div>
          )}

          {error && (
            <div
              className="crew-alert flex items-center justify-between gap-3 flex-wrap"
              role="alert"
            >
              <span>{error}</span>
              <Button variant="secondary" size="sm" onClick={() => void load()}>
                {t("Reload workspace")}
              </Button>
            </div>
          )}
          {notice && (
            <p className="crew-notice" role="status">
              {notice}
            </p>
          )}
          {loading && view !== "guide" && (
            <p
              className="text-sm text-[var(--pc-text-muted)]"
              role="status"
            >
              {t("Loading your workspace…")}
            </p>
          )}
          {view !== "home" && starterCrewBanner}

          {/* Tasks filter toolbar (Links-style filter bar) */}
          {showBoard && !phone && (
            <div className="crew-toolbar pc-card p-3 flex flex-wrap items-center gap-2.5">
              {boardSearchField}
              {assignmentSelect}
              {sortControl}
              <div
                className="relative"
                ref={filtersRef}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || !filtersOpen) return;
                  e.stopPropagation();
                  setFiltersOpen(false);
                  filtersButton.current?.focus();
                }}
              >
                <button
                  type="button"
                  ref={filtersButton}
                  aria-expanded={filtersOpen}
                  aria-controls="crew-filters-panel"
                  onClick={() => setFiltersOpen((open) => !open)}
                  className={`pc-btn h-9 !py-0 px-3 text-sm ${
                    chips.length ? "pc-btn--primary" : "pc-btn--secondary"
                  }`}
                >
                  <SlidersHorizontal size={14} />
                  {t("Filters")}
                  {chips.length ? ` · ${chips.length}` : ""}
                </button>
                {filtersOpen && (
                  <div
                    id="crew-filters-panel"
                    className="absolute right-0 top-[calc(100%+6px)] z-30 w-72 pc-card p-4 shadow-xl space-y-3"
                    role="group"
                    aria-label={t("Task filters")}
                  >
                    <div className="space-y-3">{filterFields}</div>
                    <div className="pt-2 border-t border-[var(--pc-border)] flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setFiltersOpen(false);
                          filtersButton.current?.focus();
                        }}
                      >
                        {t("Done")}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          {showBoard && !phone && data.agents.length > 0 && agentRow}
          {showBoard && phone && boardSheet && (
            <Sheet
              title={t("Filters")}
              className="crew-filter-sheet"
              onClose={() => setBoardSheet(false)}
            >
              {boardSearchField}
              <div className="crew-sheet-section crew-sheet-field">
                <h3>{t("Scope")}</h3>
                {assignmentSelect}
              </div>
              <div className="crew-sheet-section crew-sheet-field">
                <h3>{t("Sort")}</h3>
                {sortControl}
              </div>
              {data.agents.length > 0 && (
                <div className="crew-sheet-section">
                  <h3>{t("Agents")}</h3>
                  {agentRow}
                </div>
              )}
              <div className="crew-sheet-section space-y-3">
                <h3>{t("More filters")}</h3>
                {filterFields}
              </div>
            </Sheet>
          )}
          {view === "board" && (boardFiltered || boardSearched) && (
            <div
              className="flex flex-wrap items-center gap-2"
              role="group"
              aria-label={t("Active filters")}
            >
              {phone && boardSearched && (
                <span className="crew-chip">
                  “{query}”
                  <button
                    type="button"
                    aria-label={t("Remove filter search")}
                    onClick={() => setQuery("")}
                  >
                    ×
                  </button>
                </span>
              )}
              {phone && assignmentFilter !== "all" && (
                <span className="crew-chip">
                  {assignmentLabel}
                  <button
                    type="button"
                    aria-label={t("Remove filter {name}", {
                      name: assignmentLabel,
                    })}
                    onClick={() => setAssignmentFilter("all")}
                  >
                    ×
                  </button>
                </span>
              )}
              {chips.map((chip) => (
                <span className="crew-chip" key={chip.key}>
                  {chip.label}
                  <button
                    type="button"
                    aria-label={t("Remove filter {name}", { name: chip.label })}
                    onClick={() => updateBoard(chip.clear)}
                  >
                    ×
                  </button>
                </span>
              ))}
              <span
                className="crew-filter-count text-xs text-[var(--pc-text-muted)] tabular-nums"
                role="status"
              >
                {tn(boardTasks.length, "{n} task", "{n} tasks")}
              </span>
              <button
                type="button"
                className="text-xs font-medium text-[var(--pc-accent)] hover:underline bg-transparent border-0 p-0 cursor-pointer"
                onClick={clearBoard}
              >
                {t("Clear all")}
              </button>
            </div>
          )}
          {showBoard && phone && (
            <ColumnSwitcher
              columns={boardColumns.map(({ status, label, tasks }) => ({
                status,
                label: t(label),
                count: tasks.length,
              }))}
              current={shownColumn}
              onSelect={(status) => {
                setPhoneColumn(status);
                if (window.scrollY > 0) window.scrollTo(0, 0);
              }}
            />
          )}

          {view === "home" && (
            <Home
              starterCrewBanner={starterCrewBanner}
              data={data}
              archived={archived}
              pending={pending}
              ready={ready}
              busy={busy}
              seeding={seeding}
              seed={() => void seed()}
              newAgent={() => setDialog({ kind: "agent" })}
              openItem={openItem}
              openReview={(row) => openReviewCard(row, "home:approvals")}
              invalidAssignment={invalidAssignment}
              connection={connection}
              copyEndpoint={copyEndpoint}
              connectedAppsCount={connectedAppsCount}
              refreshConnectedApps={refreshConnectedApps}
              grokConfig={grokConfig}
              grokMappings={grokMappings}
              refreshGrokSetup={async () => {
                await refreshGrokSetup();
                await load({ silent: true });
              }}
            />
          )}
          {createAnchor && (
            <PopoverMenu
              label={t("Create")}
              anchor={createAnchor}
              items={createItems}
              onClose={() => setCreateAnchor(null)}
            />
          )}
          {newShared && (
            <NewSharedPage
              onClose={() => setNewShared(false)}
              onCreated={(id) => {
                setNewShared(false);
                sharedArtifact(id);
              }}
            />
          )}
          {view === "guide" && <Guide />}
          {view === "settings" && (
            <Settings
              agents={data.agents}
              tasks={[...data.tasks, ...archived.tasks]}
              notes={[...data.notes, ...archived.notes]}
              connection={connection}
              focusFiles={pendingSection === "files"}
              onFilesFocused={sectionShown}
              serverVersion={serverVersion}
              onSignOut={() => api.logout()}
            />
          )}
          {view === "shared" && (
            <Shared
              header={sharedMobileHeader ?? sharedHeader}
              notes={[...data.notes, ...archived.notes]}
              tasks={[...data.tasks, ...archived.tasks]}
              focus={sharedFocusFromHash(location.hash)}
              Prose={Prose}
            />
          )}
          {view === "search" && (
            <SearchPage
              sourceForHit={sourceForHit}
              text={searchText}
              agents={data.agents}
              buckets={data.buckets}
              refreshKey={saves}
              onOpenHit={(hit, inArchive) => void openHit(hit, inArchive)}
              onOpenAgent={(row) => openItem("agent", row)}
              onOpenBucket={(row) => openItem("bucket", row)}
              onResults={setSearchEntries}
            />
          )}
          {view === "connect" && (
            <Connect
              onAgentsChanged={() => void load({ silent: true })}
              agents={[...data.agents, ...archived.agents]}
              tasks={[...data.tasks, ...archived.tasks]}
              notes={[...data.notes, ...archived.notes]}
              connection={connection}
              copyEndpoint={copyEndpoint}
              section={pendingSection}
              onSectionShown={sectionShown}
            />
          )}

          {emptyBoard && (
            <section
              className="pc-card p-12 text-center space-y-3 max-w-2xl mx-auto"
              aria-labelledby="crew-first-task"
            >
              <div
                className="mx-auto w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center"
                aria-hidden="true"
              >
                <Kanban size={22} />
              </div>
              <h2 id="crew-first-task" className="text-lg font-semibold m-0">
                {archived.tasks.length ? t("No active tasks") : t("No tasks yet")}
              </h2>
              <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
                {t("Start with a title. You can assign the task to an agent later.")}
              </p>
              <div className="pt-2">
                <Button
                  variant="primary"
                  onClick={() => setDialog({ kind: "task" })}
                >
                  <Plus size={16} />
                  {archived.tasks.length
                    ? t("New task")
                    : t("Create your first task")}
                </Button>
              </div>
            </section>
          )}

          {showBoard && (
            <div
              className={
                phone
                  ? "space-y-3"
                  : "grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4 items-start"
              }
            >
              {boardColumns
                .filter((c) => !phone || c.status === shownColumn)
                .map(({ status, label, tasks, done, shown }) => {
                  const card = (x: Row) => (
                    <div
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (
                          e.target === e.currentTarget &&
                          (e.key === "Enter" || e.key === " ")
                        ) {
                          e.preventDefault();
                          openItem("task", x);
                        }
                      }}
                      key={x.id}
                      onClick={() => openItem("task", x)}
                      className="crew-task-card pc-card p-3.5 space-y-2.5 cursor-pointer hover:border-[var(--pc-accent)]/60 hover:shadow-xs transition-all text-left focus-visible:outline-2 focus-visible:outline-[var(--pc-accent)]"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        {val(x, "status") === "wont_do" && (
                          <FilterChipButton
                            className="crew-wont-do"
                            label={t("Filter by status Won't do")}
                            onFilter={() => updateBoard({ status: "wont_do" })}
                          >
                            {t("Won't do")}
                          </FilterChipButton>
                        )}
                        {!isClosed(x) && (
                          <HoldChip
                            task={x}
                            onFilter={(hold) =>
                              updateBoard({ hold, heldOver: "" })
                            }
                          />
                        )}
                        <ClaimChip task={x} />
                        {wakeMissing.has(x.id) && <WakeMissingChip />}
                        {pending.some((r) => val(r, "task") === x.id) && (
                          <span className="crew-human">{t("Human")}</span>
                        )}
                        {x.handoff_limited === true && (
                          <span
                            className="crew-human"
                            title={t(
                              "Stopped after too many consecutive agent reassignments. Review it, then set Ready.",
                            )}
                          >
                            {t("Handoff limit")}
                          </span>
                        )}
                        {Number(x.comment_wake_generation) > 0 &&
                          Number(x.comment_wake_generation) ===
                            Number(x.wake_generation) && (
                            <span
                              className="pc-chip pc-chip--info"
                              title={t(
                                "Your comment wakes the assignee when the current execution finishes.",
                              )}
                            >
                              {t("Comment wake pending")}
                            </span>
                          )}
                        {list(x, "labels")
                          .filter(
                            (l) =>
                              !val(x, "assigned_agent") ||
                              l.toLowerCase() !==
                                name(val(x, "assigned_agent")).toLowerCase(),
                          )
                          .map((l) => (
                            <FilterChipButton
                              className="crew-chip"
                              key={l}
                              label={t("Filter by label {label}", { label: l })}
                              onFilter={() => updateBoard({ label: l })}
                            >
                              {l}
                            </FilterChipButton>
                          ))}
                      </div>
                      {thumbs[x.id] && (
                        <CardThumbnail
                          thumb={thumbs[x.id]}
                          token={thumbToken}
                        />
                      )}
                      <h3 className="text-sm font-semibold text-[var(--pc-text)] leading-snug m-0 line-clamp-2">
                        {val(x, "title")}
                      </h3>
                      {!phone && (
                        <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0 line-clamp-3">
                          <ExcerptContent
                            excerpt={markdownExcerpt(
                              taskBrief(val(x, "description")),
                              150,
                            )}
                          />
                        </p>
                      )}
                      {invalidAssignment(x) && (
                        <p className="text-xs text-[var(--pc-danger)] font-medium m-0">
                          {t(
                            "Assigned agent is inactive or unavailable. Reassign this task.",
                          )}
                        </p>
                      )}
                      <footer className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--pc-border)]/70 text-xs text-[var(--pc-text-muted)]">
                        {val(x, "assigned_agent") && !invalidAssignment(x) ? (
                          <FilterChipButton
                            className="inline-flex items-center gap-1.5 bg-transparent border-0 p-0 text-xs font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-text)]"
                            label={t("Filter by agent {name}", {
                              name: name(val(x, "assigned_agent")),
                            })}
                            onFilter={() =>
                              setAssignmentFilter(val(x, "assigned_agent"))
                            }
                          >
                            <span
                              className="w-5 h-5 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-[10px] font-bold grid place-items-center"
                              aria-hidden="true"
                            >
                              {name(val(x, "assigned_agent")).slice(0, 1)}
                            </span>
                            <span className="truncate">
                              {name(val(x, "assigned_agent"))}
                            </span>
                          </FilterChipButton>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-5 h-5 rounded-full bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] text-[10px] font-bold grid place-items-center">
                              {name(val(x, "assigned_agent")).slice(0, 1)}
                            </span>
                            <span>{name(val(x, "assigned_agent"))}</span>
                          </span>
                        )}
                        {val(x, "claimed_by") && <CardClaimHolder task={x} />}
                      </footer>
                    </div>
                  );
                  return (
                    <section
                      className={`crew-column rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/55 p-3 space-y-2.5 min-w-0 ${
                        highlightColumn === status ? "crew-column-highlight" : ""
                      }`}
                      key={status}
                      ref={(el) => {
                        columnRefs.current[status] = el;
                      }}
                      tabIndex={-1}
                      aria-labelledby={`crew-column-${status}`}
                    >
                      <div className="flex items-center justify-between gap-2 px-1">
                        <h2
                          id={`crew-column-${status}`}
                          className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] m-0"
                        >
                          <i
                            className={`${status} w-2 h-2 rounded-full inline-block ${
                              statusDotClass[status] ?? "bg-[var(--pc-text-muted)]"
                            }`}
                          />
                          {t(label)}
                          <span className="px-1.5 py-0.5 rounded-full bg-[var(--pc-surface)] border border-[var(--pc-border)] text-[11px] tabular-nums text-[var(--pc-text)]">
                            {tasks.length}
                          </span>
                        </h2>
                        <Help topic={statusHelp[status]} />
                      </div>
                      <div className="space-y-2.5">{shown.map(card)}</div>
                      {done && done.older > 0 && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full"
                          onClick={() => setShowOlderDone(true)}
                          title={t(
                            "Closed tasks not changed in the last 7 days",
                          )}
                        >
                          {t("Show older ({n})", { n: done.older })}
                        </Button>
                      )}
                      {!tasks.length && (
                        <div className="rounded-lg border border-dashed border-[var(--pc-border-strong)] p-5 text-center text-xs text-[var(--pc-text-muted)] space-y-2">
                          {boardSearched || boardFiltered ? (
                            <p className="m-0">{t("No matching tasks")}</p>
                          ) : status === "todo" ? (
                            <>
                              <p className="m-0">{t("New tasks start here.")}</p>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setDialog({ kind: "task" })}
                              >
                                <Plus size={13} />
                                {t("＋ Add a task")}
                              </Button>
                            </>
                          ) : status === "in_progress" ? (
                            <p className="m-0">
                              {t("Tasks being worked on appear here.")}
                            </p>
                          ) : status === "needs_review" ? (
                            <p className="m-0">
                              {t("Drafts sent for your approval appear here.")}
                            </p>
                          ) : (
                            <p className="m-0">
                              {t("Finished tasks appear here.")}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
            </div>
          )}

          {emptyMemory && (
            <section
              className="pc-card p-12 text-center space-y-3 max-w-2xl mx-auto"
              aria-labelledby="crew-first-bucket"
            >
              <div
                className="mx-auto w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center"
                aria-hidden="true"
              >
                <FileText size={22} />
              </div>
              <h2 id="crew-first-bucket" className="text-lg font-semibold m-0">
                {t("No notes yet")}
              </h2>
              <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
                {t(
                  "Notes live in buckets. Create a bucket first, then add notes to it.",
                )}
              </p>
              <div className="pt-2">
                <Button
                  variant="primary"
                  onClick={() => setDialog({ kind: "bucket" })}
                >
                  <Folder size={15} />
                  {t("New bucket")}
                </Button>
              </div>
            </section>
          )}

          {showMemory && phone && (
            <div className="space-y-3">
              <ColumnSwitcher
                className="crew-bucket-switcher"
                item="bucket"
                pickerLabel={t("Buckets")}
                noun={["note", "notes"]}
                columns={[
                  { status: "", label: t("All"), count: data.notes.length },
                  ...[...data.buckets]
                    .sort((a, b) => byName(val(a, "name"), val(b, "name")))
                    .map((row) => ({
                      status: row.id,
                      label: val(row, "name"),
                      count: bucketCounts.get(row.id) ?? 0,
                    })),
                ]}
                current={bucket}
                onSelect={(id) => {
                  setBucket(id);
                  if (window.scrollY > 0) window.scrollTo(0, 0);
                }}
              />
              <NoteRows
                notes={shownNotes}
                bucketName={(id) => name(id, "buckets")}
                onOpen={(note) => openItem("note", note)}
              />
              {!shownNotes.length && (
                <Empty
                  title={
                    bucket || noteText || noteAgentShown
                      ? t("No matching notes")
                      : t("No notes yet")
                  }
                  action={
                    bucket || noteText || noteAgentShown ? (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setBucket("");
                          setNoteSearch("");
                          setNoteAgent("");
                        }}
                      >
                        {t("Show all notes")}
                      </Button>
                    ) : data.buckets.length ? (
                      <Button
                        variant="primary"
                        onClick={() => setDialog({ kind: "note" })}
                      >
                        {t("Add your first note")}
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => setDialog({ kind: "bucket" })}
                      >
                        {t("New bucket")}
                      </Button>
                    )
                  }
                >
                  {data.buckets.length
                    ? t(
                        "Notes hold decisions, preferences and findings your agents should remember.",
                      )
                    : t(
                        "Notes live in buckets. Create a bucket first, then add notes to it.",
                      )}
                </Empty>
              )}
              {notesSheet && (
                <NotesFilterSheet
                  onClose={() => setNotesSheet(false)}
                  search={noteSearch}
                  onSearch={setNoteSearch}
                  sort={viewState.noteSort}
                  onSort={(noteSort) =>
                    setViewState((state) => ({ ...state, noteSort }))
                  }
                  agents={data.agents}
                  agent={noteAgentShown}
                  onAgent={setNoteAgent}
                  buckets={sortedBuckets}
                  counts={bucketCounts}
                  total={data.notes.length}
                  selected={bucket}
                  onSelect={setBucket}
                />
              )}
            </div>
          )}

          {showMemory && !phone && (
            <div className="space-y-6">
              {/* Buckets section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold m-0">
                      {t("Buckets")}
                    </h2>
                    <Help topic="bucket" />
                    <span className="text-xs text-[var(--pc-text-muted)]">
                      {t("Groups of notes")}
                    </span>
                  </div>
                  <select
                    aria-label={t("Sort buckets")}
                    value={viewState.bucketSort}
                    className="pc-select !w-auto h-9 text-sm"
                    onChange={(e) =>
                      setViewState((state) => ({
                        ...state,
                        bucketSort: e.target.value as BucketSort,
                      }))
                    }
                  >
                    {bucketSorts.map((key) => (
                      <option key={key} value={key}>
                        {t(bucketSortLabels[key])}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="crew-buckets grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                  {sortedBuckets.map((x) => {
                    const selected = x.id === bucket;
                    const count = bucketStats.get(x.id)?.count ?? 0;
                    return (
                      <div
                        className={`crew-bucket-card relative pc-card p-3.5 transition-colors ${
                          selected
                            ? "selected border-[var(--pc-accent)] bg-[var(--pc-accent-soft)]/50"
                            : "hover:border-[var(--pc-border-strong)] hover:bg-[var(--pc-surface-subtle)]/35"
                        }`}
                        key={x.id}
                      >
                        <button
                          type="button"
                          aria-pressed={selected}
                          title={
                            markdownExcerpt(val(x, "purpose"), undefined, String)
                              .text || undefined
                          }
                          onClick={() => setBucket(selected ? "" : x.id)}
                          className="w-full text-left bg-transparent border-0 p-0 cursor-pointer space-y-1.5 after:content-[''] after:absolute after:inset-0 rounded-lg"
                        >
                          <div className="flex items-center gap-2 pr-11">
                            <Folder
                              size={15}
                              className="text-[var(--pc-accent)] shrink-0"
                            />
                            <h2 className="text-sm font-semibold text-[var(--pc-text)] truncate m-0">
                              {val(x, "name")}
                            </h2>
                          </div>
                          <small className="block text-xs text-[var(--pc-text-muted)] truncate">
                            {t("{name} · responsible agent", {
                              name: name(val(x, "responsible_agent")),
                            })}
                          </small>
                          <small className="block text-xs font-medium text-[var(--pc-accent)] tabular-nums pt-0.5">
                            {tn(count, "{n} note", "{n} notes")}
                          </small>
                        </button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="absolute top-2 right-2 z-10 !px-2 !py-1 text-xs"
                          aria-label={t("Edit bucket {name}", {
                            name: val(x, "name"),
                          })}
                          onClick={() => openItem("bucket", x)}
                        >
                          {t("Edit")}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Notes section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold m-0">
                      {t("Notes")}
                    </h2>
                    <Help topic="note" />
                    <span className="text-xs text-[var(--pc-text-muted)]">
                      {t("Useful context, with a history")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      aria-label={t("Filter by bucket")}
                      value={bucket}
                      className="pc-select !w-auto h-9 text-sm"
                      onChange={(e) => setBucket(e.target.value)}
                    >
                      <option value="">{t("All buckets")}</option>
                      {data.buckets.map((x) => (
                        <option key={x.id} value={x.id}>
                          {val(x, "name")}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={t("Sort notes")}
                      value={viewState.noteSort}
                      className="pc-select !w-auto h-9 text-sm"
                      onChange={(e) =>
                        setViewState((state) => ({
                          ...state,
                          noteSort: e.target.value as NoteSort,
                        }))
                      }
                    >
                      {noteSorts.map((key) => (
                        <option key={key} value={key}>
                          {t(noteSortLabels[key])}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {shownNotes.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {shownNotes.map((x) => (
                      <button
                        type="button"
                        className="crew-note-card pc-card p-4 text-left flex flex-col gap-2 cursor-pointer hover:border-[var(--pc-accent)]/60 transition-colors"
                        key={x.id}
                        onClick={() => openItem("note", x)}
                      >
                        <span className="crew-eyebrow pc-chip pc-chip--accent w-fit uppercase tracking-wide">
                          {name(val(x, "bucket"), "buckets")}
                        </span>
                        {thumbs[x.id] && (
                          <CardThumbnail
                            thumb={thumbs[x.id]}
                            token={thumbToken}
                          />
                        )}
                        <h3 className="text-sm font-semibold text-[var(--pc-text)] m-0 line-clamp-2">
                          {val(x, "title")}
                        </h3>
                        <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed m-0 line-clamp-3 flex-1">
                          <ExcerptContent
                            excerpt={markdownExcerpt(val(x, "body"), 180)}
                          />
                        </p>
                        <small className="text-[11px] text-[var(--pc-text-muted)] pt-1.5 border-t border-[var(--pc-border)]/70">
                          {t("Revision {n}", { n: String(x.revision) })} ·{" "}
                          {when(x.updated)}
                        </small>
                      </button>
                    ))}
                  </div>
                )}

                {!shownNotes.length && (
                  <Empty
                    title={
                      bucket ? t("No notes in this bucket") : t("No notes yet")
                    }
                    action={
                      bucket ? (
                        <Button
                          variant="secondary"
                          onClick={() => setBucket("")}
                        >
                          {t("Show all buckets")}
                        </Button>
                      ) : data.buckets.length ? (
                        <Button
                          variant="primary"
                          onClick={() => setDialog({ kind: "note" })}
                        >
                          {t("Add your first note")}
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => setDialog({ kind: "bucket" })}
                        >
                          {t("New bucket")}
                        </Button>
                      )
                    }
                  >
                    {bucket
                      ? t(
                          "Add one with New note, or show the notes in every bucket.",
                        )
                      : data.buckets.length
                        ? t(
                            "Notes hold decisions, preferences and findings your agents should remember.",
                          )
                        : t(
                            "Notes live in buckets. Create a bucket first, then add notes to it.",
                          )}
                  </Empty>
                )}
              </div>
            </div>
          )}

          {view === "reviews" && (
            <div className="space-y-5">
              {pending.length > 0 && (
                <div className="space-y-3">
                  {pending.map((x) => {
                    const title =
                      val(
                        data.tasks.find((t) => t.id === val(x, "task")),
                        "title",
                      ) || t("Task draft");
                    const preview = markdownExcerpt(
                      reviewOptions(x)[0]?.body ?? val(x, "draft"),
                      600,
                    );
                    const hasPreview =
                      preview.blocks.length > 0 || Boolean(preview.text);
                    return (
                      <button
                        type="button"
                        key={x.id}
                        aria-label={t("Review draft: {title}", { title })}
                        aria-describedby={
                          hasPreview ? `review-preview-${x.id}` : undefined
                        }
                        onClick={() => openReviewCard(x)}
                        className="crew-review-card pc-card w-full p-4 sm:p-5 text-left flex flex-col gap-2 cursor-pointer hover:border-[var(--pc-accent)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--pc-accent)]"
                      >
                        <div className="w-full flex items-center justify-between gap-2">
                          <span className="pc-chip pc-chip--warn">
                            {t("Needs review")}
                          </span>
                          <small className="text-xs text-[var(--pc-text-muted)]">
                            {when(x.created)}
                          </small>
                        </div>
                        <h2 className="text-base font-semibold leading-snug text-[var(--pc-text)] m-0">
                          {title}
                        </h2>
                        {hasPreview && (
                          <div
                            className="w-full space-y-2"
                            id={`review-preview-${x.id}`}
                          >
                            {preview.blocks.length > 0 && (
                              <div className="crew-tags">
                                {preview.blocks.map((block) => (
                                  <span
                                    className="crew-chip"
                                    key={block.target}
                                  >
                                    {blockName(block)}
                                  </span>
                                ))}
                              </div>
                            )}
                            {preview.text && (
                              <p className="text-sm text-[var(--pc-text-muted)] leading-relaxed m-0 line-clamp-3">
                                {preview.text}
                              </p>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {ready && !pending.length && (
                <section
                  className="pc-card p-12 text-center space-y-3"
                  aria-labelledby="crew-no-approvals"
                >
                  <div
                    className="mx-auto w-11 h-11 rounded-xl bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] grid place-items-center"
                    aria-hidden="true"
                  >
                    <CheckCircle2 size={22} />
                  </div>
                  <h2
                    id="crew-no-approvals"
                    className="text-lg font-semibold m-0"
                  >
                    {t("Nothing waiting for your review")}
                  </h2>
                  <p className="text-sm text-[var(--pc-text-muted)] max-w-md mx-auto m-0">
                    {t("Drafts sent for approval will appear here.")}
                  </p>
                  <div className="pt-2">
                    <a
                      className="pc-btn pc-btn--primary"
                      href={viewHashes.board}
                    >
                      {t("Go to Tasks")}
                    </a>
                  </div>
                </section>
              )}

              {data.reviews.length > pending.length && (
                <details className="pc-card p-4 space-y-2">
                  <summary className="text-sm font-semibold cursor-pointer select-none">
                    {t("Past decisions ({n})", {
                      n: data.reviews.length - pending.length,
                    })}
                  </summary>
                  <div className="pt-2 divide-y divide-[var(--pc-border)]">
                    {data.reviews
                      .filter((x) => val(x, "status") !== "pending")
                      .map((x) => {
                        const st = val(x, "status");
                        return (
                          <button
                            key={x.id}
                            type="button"
                            onClick={() => openReviewCard(x)}
                            className="w-full flex items-center justify-between gap-3 py-2.5 text-left bg-transparent border-0 cursor-pointer hover:text-[var(--pc-accent)] text-sm"
                          >
                            <span className="truncate font-medium">
                              {val(
                                data.tasks.find((t) => t.id === val(x, "task")),
                                "title",
                              ) || t("Task draft")}
                            </span>
                            <span
                              className={`pc-chip ${
                                st === "approved"
                                  ? "pc-chip--published"
                                  : st === "rejected"
                                    ? "pc-chip--archived"
                                    : "pc-chip--draft"
                              }`}
                            >
                              {reviewStatusLabel(st)}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </details>
              )}
            </div>
          )}

          {view === "agents" && (
            <div className="space-y-5">
              <div className="crew-callout">
                {t(
                  "Each agent’s identity lives in Crew. Connect your AI app once, then ask any chat to work as that agent.",
                )}
              </div>

              {!data.agents.length && !!data.buckets.length && (
                <Empty
                  title={t("No agents yet")}
                  action={
                    <Button
                      variant="primary"
                      onClick={() => setDialog({ kind: "agent" })}
                    >
                      <Plus size={15} />
                      {t("Add your first agent")}
                    </Button>
                  }
                >
                  {t(
                    "An agent is a role with an identity saved in Crew.",
                  )}
                </Empty>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {data.agents.map((x) => {
                  const openTasks = data.tasks.filter(
                    (task) => !isClosed(task) && !task.archived && val(task, "assigned_agent") === x.id,
                  );
                  const openCount = openTasks.length;
                  const reviewCount = openTasks.filter((task) => val(task, "status") === "needs_review").length;
                  const summary = reviewCount
                    ? t("{n} in review", { n: reviewCount })
                    : openCount
                      ? tn(openCount, "{n} open task", "{n} open tasks")
                      : t("No open tasks");
                  const preview = markdownExcerpt(
                    val(x, "instructions"),
                    undefined,
                    markdownText,
                  );
                  const channel = agentChannelStatus(
                    x,
                    wakeStatus,
                    mappedGrokAgentIds.has(x.id),
                  );
                  return (
                    <div
                      className="crew-agent-tile pc-card p-4 flex flex-col justify-between hover:border-[var(--pc-border-strong)] transition-colors"
                      key={x.id}
                    >
                      <button
                        type="button"
                        onClick={() => openItem("agent", x)}
                        className="crew-agent-card text-left bg-transparent border-0 p-0 cursor-pointer space-y-2.5 flex-1"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="crew-avatar">
                            {agentInitials(val(x, "name"), data.agents)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <h2 className="text-sm font-semibold text-[var(--pc-text)] truncate m-0">
                                {val(x, "name")}
                              </h2>
                              <span
                                className={`pc-chip shrink-0 ${
                                  channel.kind === "manual"
                                    ? "pc-chip--neutral"
                                    : "pc-chip--accent"
                                }`}
                              >
                                {channel.label}
                              </span>
                            </div>
                            <small className="block text-[11px] text-[var(--pc-text-muted)]">
                              {summary}
                            </small>
                          </div>
                        </div>
                        <p
                          className="text-xs text-[var(--pc-text-muted)] leading-relaxed line-clamp-3 m-0"
                          title={preview.text || undefined}
                        >
                          <ExcerptContent excerpt={preview} />
                        </p>
                      </button>
                    </div>
                  );
                })}
              </div>

              <div>
                <a
                  className="pc-btn pc-btn--primary"
                  href={viewHashes.connect}
                  aria-label={t("Connect your AI app →")}
                >
                  <span>
                    {t("Connect your AI app →").replace(/\s*→$/, "")}
                  </span>
                  <ArrowRight size={15} aria-hidden="true" />
                </a>
              </div>
            </div>
          )}

          {view === "archive" && (
            <div className="space-y-4">
              <Archive
                archived={archived}
                buckets={data.buckets}
                busy={busy}
                restore={(items) => void restoreArchived(items)}
              />
              <p className="text-xs text-[var(--pc-text-muted)]">
                {t(
                  "Archived records remain in history and backups. Permanent deletion is not available.",
                )}
              </p>
            </div>
          )}
          </div>
        </main>
      </div>

      <BackupsDialog
        open={backupsOpen}
        onOpenChange={setBackupsOpen}
        showWorkspaceCopies={Boolean(serverVersion?.workspaceCopies)}
      />
      {!dialog && actionToast}
      {dialog && (
        <Modal
          record={!!dialog.row}
          toast={actionToast}
          nav={dialog.row ? <TrailNav /> : <NavCluster />}
          listNav={
            dialog.row
              ? {
                  noun: listNoun,
                  active: dialogIndex >= 0,
                  previous: dialogIndex > 0,
                  next: !!dialogList && dialogIndex >= 0 && dialogIndex < dialogList.length - 1,
                  index: dialogIndex,
                  count: dialogList?.length ?? 0,
                  go: stepDialog,
                }
              : undefined
          }
          title={
            dialog.kind === "review"
              ? t("Approval")
              : archiveNotice
                ? dialog.kind === "note"
                  ? t("Archived note")
                  : t("Archived task")
                : dialog.row && dialog.kind === "note"
                  ? t("Note")
                  : dialog.row
                    ? {
                        task: t("Task"),
                        note: t("Edit note"),
                        bucket: t("Edit bucket"),
                        agent: t("Agent"),
                      }[dialog.kind]
                    : {
                        task: t("New task"),
                        note: t("New note"),
                        bucket: t("New bucket"),
                        agent: t("New agent"),
                      }[dialog.kind]
          }
          menu={
            // Copy link and Share live in the More menu (0.32.0); a review's
            // own menu comes from its body.
            dialog.row && dialog.kind !== "review"
              ? [
                  {
                    label: t("Copy link"),
                    icon: "link",
                    copy: {
                      text: itemShareUrl(dialog.kind as ItemKind, dialog.row),
                      onResult: (ok, url) => {
                        if (ok) setNotice(t("Link copied."));
                        else setError(t("Could not copy automatically. Copy it from here: {url}", { url }));
                      },
                    },
                  },
                  ...(dialog.kind === "note" && !archiveNotice
                    ? [
                        {
                          label: t("Share as artifact"),
                          icon: "share" as const,
                          onSelect: () =>
                            void shareAsArtifact(dialog.row!).then(
                              sharedArtifact,
                              () => setError(t("Could not create the artifact.")),
                            ),
                        },
                      ]
                    : []),
                ]
              : []
          }
          onEdit={() => {
            edited.current++;
          }}
          close={() => {
            if (!busy && discardOk()) closeDialog();
          }}
        >
          <Editor
            key={`${dialog.kind}-${dialog.row?.id || "new"}`}
            {...dialog}
            data={{
              ...data,
              agents: [...data.agents, ...archived.agents],
              buckets: [...data.buckets, ...archived.buckets],
              notes: [...data.notes, ...archived.notes],
              tasks: [...data.tasks, ...archived.tasks],
            }}
            archiveNotice={archiveNotice}
            onEdit={() => {
              edited.current++;
            }}
            wakeMissing={
              dialog.kind === "task" && !!dialog.row && wakeMissing.has(dialog.row.id)
            }
            busy={busy}
            error={error}
            save={save}
            perform={perform}
            archiveReviewTask={(review, task) =>
              void archiveFromApproval(review, task)
            }
            close={closeDialog}
            connection={connection}
            wakeStatus={wakeStatus}
            mappedGrokAgentIds={mappedGrokAgentIds}
            mcpConnected={
              connection.kind === "mcp"
                ? connectedAppsCount === null
                  ? undefined
                  : connectedAppsCount > 0
                : undefined
            }
            onAgentConfigured={(updated) => {
              setDialog((open) => open?.kind === "agent" && open.row?.id === updated.id
                ? { ...open, row: updated } : open);
              void load({ silent: true });
            }}
            refresh={() => void load({ silent: true })}
            onWithdrawn={(kind, id) => void refreshDialogRow(kind, id)}
            refreshRow={() => {
              if (dialog.row && (dialog.kind === "task" || dialog.kind === "note"))
                void refreshDialogRow(dialog.kind, dialog.row.id);
            }}
          />
        </Modal>
      )}
    </div>
    </HelpModeContext.Provider>
  );
}
/** The archive action's name; an agent is deactivated instead. */
const archiveLabel = (kind: Kind) =>
  kind === "agent"
    ? t("Deactivate agent")
    : kind === "task"
      ? t("Archive task")
      : kind === "note"
        ? t("Archive note")
        : t("Archive bucket");
type EditorProps = {
  firstTask?: boolean;
  kind: Kind;
  row?: Row;
  /** The task tab the address asked for, and a counter to switch again. */
  tab?: TaskTab;
  tabAsk?: number;
  /** A file to open in the viewer, or a comment to show, from the address. */
  file?: string;
  comment?: string;
  data: Data;
  archiveNotice?: string;
  onEdit: () => void;
  /** An overdue wake for this task was never received. */
  wakeMissing?: boolean;
  busy: boolean;
  error: string;
  save: (
    action: string,
    fields: Record<string, unknown>,
    row?: Row,
    reason?: string,
    keepOpen?: boolean | "requestApproval",
  ) => Promise<void>;
  perform: (work: () => Promise<unknown>, message?: string) => Promise<boolean>;
  /** Archive task from a pending review's More menu (0.40.0). */
  archiveReviewTask?: (review: Row, task: Row) => void;
  close: () => void;
  connection: ConnectionState;
  wakeStatus: WakeStatus | null;
  mappedGrokAgentIds: ReadonlySet<string>;
  mcpConnected?: boolean;
  onAgentConfigured: (agent: Row) => void;
  /** Background reload after a file change (card thumbnails, task status). */
  refresh?: () => void;
  /** A file change withdrew this item's pending approval. */
  onWithdrawn?: (kind: ItemKind, id: string) => void;
  /** Rereads the open record after a change made outside the form. */
  refreshRow?: () => void;
};
/** The form's field values for a record (or a new one). */
function formValues(kind: Kind, row: Row | undefined, data: Data) {
  return {
    title: val(row, "title") || val(row, "name"),
    body: val(
      row,
      kind === "agent"
        ? "instructions"
        : kind === "bucket"
          ? "purpose"
          : kind === "task"
            ? "description"
            : "body",
    ),
    ...draftFields(row),
    links: list(row, "links").join("\n"),
    selection:
      val(
        row,
        kind === "note"
          ? "bucket"
          : kind === "bucket"
            ? "responsible_agent"
            : "assigned_agent",
      ) || (kind === "note" ? data.buckets[0]?.id || "" : ""),
    status: val(row, "status") || "todo",
    // On hold is `waiting` in the API (`on_hold` is only a write alias).
    readiness: val(row, "readiness") === "ready" ? "ready" : "waiting",
    waitingReason: val(row, "waiting_reason"),
    // JSON, so the form compares and restores the exact chips.
    labels: JSON.stringify(list(row, "labels")),
  };
}

function AgentHistory({
  agent,
  busy,
  onRestore,
}: {
  agent: Row;
  busy: boolean;
  onRestore: (revision: Row) => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    setRows(null);
    setError("");
    crewApi
      .read("agent_revisions", { parent: agent.id })
      .then(
        (items) => {
          if (alive) setRows(items);
        },
        () => {
          if (alive) setError(t("Could not load history."));
        },
      );
    return () => {
      alive = false;
    };
  }, [agent.id, agent.revision]);

  if (error) return <p role="alert" className="crew-alert">{error}</p>;
  if (rows === null) return <p className="text-sm text-[var(--pc-text-muted)]">{t("Loading history…")}</p>;
  if (!rows.length) return <p className="text-sm text-[var(--pc-text-muted)]">{t("No earlier versions yet.")}</p>;

  return (
    <section aria-label={t("Revision history")} className="space-y-3">
      <p className="text-xs text-[var(--pc-text-muted)] m-0">
        {t("Restoring creates a new version and keeps every earlier one.")}
      </p>
      <ol className="space-y-2.5 m-0 p-0 list-none">
        {rows.map((rev) => (
          <li
            key={rev.id}
            className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <strong className="text-xs font-semibold text-[var(--pc-text)]">
                  {t("Revision {n}", { n: String(rev.revision) })}
                  {rev.revision === agent.revision ? t(" · current") : ""}
                </strong>
                <div className="text-[11px] text-[var(--pc-text-muted)]">
                  {val(rev, "edited_by") || val(rev, "reported_agent") || t("owner")}
                  {val(rev, "created") && (
                    <>
                      {" · "}
                      <RelativeTime value={val(rev, "created")} />
                    </>
                  )}
                </div>
                {val(rev, "reason") && (
                  <p className="text-xs text-[var(--pc-text-muted)] mt-1 mb-0">
                    {val(rev, "reason")}
                  </p>
                )}
              </div>
              {rev.revision !== agent.revision && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => onRestore(rev)}
                >
                  {t("Restore")}
                </Button>
              )}
            </div>
            <details>
              <summary className="text-xs font-medium cursor-pointer text-[var(--pc-accent)] select-none">
                {t("Show saved identity")}
              </summary>
              <div className="pt-2 text-xs">
                <Prose>{val(rev, "instructions") || t("(Empty)")}</Prose>
              </div>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Editor({
  firstTask = false,
  kind,
  row,
  tab: askedTab,
  tabAsk = 0,
  file: askedFile = "",
  comment: askedComment = "",
  data,
  archiveNotice = "",
  onEdit,
  wakeMissing = false,
  busy,
  error,
  save,
  perform,
  archiveReviewTask,
  close,
  refresh,
  onWithdrawn,
  refreshRow,
  onAgentConfigured,
  connection,
  wakeStatus,
  mappedGrokAgentIds,
}: EditorProps) {
  const readOnly = !!archiveNotice;
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTabState] = useState<string>(
      kind === "note" && row ? "read" : kind === "task" && row && askedTab ? askedTab : "edit",
    ),
    [history, setHistory] = useState<Row[]>([]),
    [events, setEvents] = useState<Row[]>([]),
    [relatedError, setRelatedError] = useState("");
  const comments = events.filter(
    (x) => val(x, "action") === "task.comment" && val(x, "body"),
  );
  // A task's tab follows into its address (`?tab=comments`), so Copy link and
  // a reload keep it; the address changes only while it names this task.
  const setTab = (next: string) => {
    setTabState(next);
    if (kind !== "task" || !row) return;
    const link = parseItemHash(location.hash);
    if (link?.kind === "task" && link.id === row.id)
      setAddress(itemTabPath(location.hash, next));
  };
  useEffect(() => {
    if (kind === "task" && row && askedTab && tabAsk) setTabState(askedTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabAsk]);
  // A comment link (`?comment=<id>`) scrolls to that comment once it loads.
  const shownComment = useRef("");
  const commentLoaded = comments.some((x) => x.id === askedComment);
  useEffect(() => {
    if (!askedComment || !commentLoaded || shownComment.current === askedComment)
      return;
    shownComment.current = askedComment;
    document
      .getElementById(`crew-comment-${askedComment}`)
      ?.scrollIntoView?.({ block: "center" });
  }, [askedComment, commentLoaded, tab]);
  const reviewPending = kind === "task" && row
    ? data.reviews.find((review) => val(review, "task") === row.id && val(review, "status") === "pending")
    : undefined;
  const pendingReviewId = reviewPending?.id;
  // The header's More menu: a note's History and Archive (Deactivate for an
  // agent). They call through a ref, so the menu always runs the latest save.
  const setMenu = useDialogMenu();
  const menuActions = useRef({ history: () => {}, archive: () => {} });
  useEffect(() => {
    // A review's body (ReviewDecision) sets its own menu.
    if (!setMenu || kind === "review") return;
    const items: MenuItem[] = [];
    if (row && kind === "note")
      items.push({
        label: t("History"),
        icon: "history",
        onSelect: () => menuActions.current.history(),
      });
    if (pendingReviewId && !readOnly)
      items.push({
        label: t("Review the draft"),
        icon: "check",
        onSelect: () => followTrail(reviewHash(pendingReviewId)),
      });
    if (row && !readOnly)
      items.push({
        label: archiveLabel(kind),
        icon: kind === "agent" ? "person" : "archive",
        destructive: true,
        disabled: busy,
        onSelect: () => menuActions.current.archive(),
      });
    setMenu(items);
    return () => setMenu([]);
  }, [setMenu, row, kind, readOnly, busy, pendingReviewId]);
  const [start] = useState(() => {
    const values = formValues(kind, row, data);
    if (!firstTask || row || kind !== "task") return values;
    const agents = data.agents.filter((a) => !a.archived);
    return {
      ...values,
      title: t("Draft a welcome message for the crew"),
      body: t("Write a two-sentence welcome message for a new teammate explaining how to give the crew its first task. Save the message in Draft for review and use review.request to submit it for my approval. Leave the task in Needs review and wait for my decision."),
      readiness: "ready",
      selection: agents.length === 1 ? agents[0].id : "",
    };
  });
  const [title, setTitle] = useState(start.title),
    [body, setBody] = useState(start.body),
    [reason, setReason] = useState(""),
    [comment, setComment] = useState(""),
    [links, setLinks] = useState(start.links);
  const [workingDraft, setWorkingDraft] = useState<WorkingDraft>(() => ({
    draft: start.draft,
    options: makeEditorOptions(JSON.parse(start.draftOptions)),
  }));
  const { draft, options } = workingDraft;
  const [draftSelection, setDraftSelection] = useState(start.draftSelection);
  const [draftRecipient, setDraftRecipient] = useState(start.draftRecipient);
  const setDraft = (update: SetStateAction<string>) => setWorkingDraft(current => ({
    ...current, mirrorId: undefined, draft: typeof update === "function" ? update(current.draft) : update,
  }));
  const editOption = (id: string, edit: Parameters<typeof updateOption>[2]) =>
    setWorkingDraft(current => updateOption(current, id, edit));
  const [selection, setSelection] = useState(start.selection),
    [status, setStatus] = useState(start.status),
    [readiness, setReadiness] = useState(start.readiness),
    [waitingReason, setWaitingReason] = useState(start.waitingReason),
    [labels, setLabels] = useState(start.labels);
  const [agentTab, setAgentTab] = useState<"identity" | "tasks" | "history">("identity");
  // Files: an existing task or note's attachments, or files staged for a new one.
  const itemKind = kind === "task" || kind === "note" ? kind : null;
  const parent =
    itemKind && row
      ? { kind: itemKind, id: row.id }
      : kind === "review" && row && val(row, "task")
        ? { kind: "task" as const, id: val(row, "task") }
        : undefined;
  const reloadEvents = () => {
    if (row && itemKind)
      void crewApi
        .read("events", { parent: row.id })
        .then(setEvents, () => undefined);
  };
  const item = useItemAttachments({
    parent,
    onChanged: () => {
      reloadEvents();
      refresh?.();
    },
    onWithdrawn: () => {
      if (row && itemKind) onWithdrawn?.(itemKind, row.id);
    },
  });
  const staged = useStagedFiles();
  const [inlineErrors, setInlineErrors] = useState<Record<string, string>>({});
  // Inline uploads still running: Save waits so no "⏳ Uploading" text is saved.
  const [inlineUploads, setInlineUploads] = useState(0);
  const uploadTokens = useRef(0);
  const commentBox = useRef<HTMLTextAreaElement>(null);
  const commentFiles = useRef<HTMLInputElement>(null);
  const takenNames = () => [
    ...item.attachments.map((a) => a.name),
    ...staged.staged.map((s) => s.file.name),
  ];
  /**
   * Pasted or dropped files in a Markdown field: an existing item uploads each
   * and replaces its "⏳ Uploading…" placeholder (found by a unique token) with
   * its reference; a new item stages them and inserts `attachment:new-K`
   * placeholders. Files over a limit are refused with a message. Returns the
   * inserted text.
   */
  const insertFiles =
    (
      field: string,
      setText: (update: (text: string) => string) => void,
    ) =>
    (incoming: File[], [from, to]: [number, number], pasted: boolean) => {
      if (readOnly || !itemKind) return;
      const named = pasted ? namePasted(incoming, takenNames()) : incoming;
      onEdit();
      const splice = (text: string) =>
        setText((value) => value.slice(0, from) + text + value.slice(to));
      const report = (refused: FileRefusal[]) =>
        setInlineErrors(({ [field]: _gone, ...rest }) =>
          refused.length
            ? { ...rest, [field]: refused.map((r) => r.message).join(" ") }
            : rest,
        );
      if (!row) {
        const { entries, refused } = staged.stage(named);
        report(refused);
        const text = entries
          .map((e) => fileReference(e.file.name, `new-${e.key}`, e.image))
          .join("\n");
        splice(text);
        return text;
      }
      const { accepted: files, refused } = checkFiles(named, {
        existing: item.used() + inlineUploads,
      });
      report(refused);
      if (!files.length) return "";
      const tokens = files.map(
        () =>
          `${++uploadTokens.current}-${Math.random().toString(36).slice(2, 6)}`,
      );
      const text = files
        .map((f, i) => uploadPlaceholder(f.name, tokens[i]))
        .join("\n");
      splice(text);
      setInlineUploads((n) => n + files.length);
      files.forEach((file, i) => {
        item
          .upload(file)
          .then(
            (a) =>
              setText((value) =>
                replaceUploadPlaceholder(
                  value,
                  tokens[i],
                  fileReference(a.name, a.id, isImage(a)),
                ),
              ),
            (e) => {
              setText((value) => replaceUploadPlaceholder(value, tokens[i], ""));
              setInlineErrors((all) => ({
                ...all,
                [field]: t("Could not attach {name}: {reason}", {
                  name: file.name,
                  reason: e instanceof Error ? e.message : t("upload failed"),
                }),
              }));
            },
          )
          .finally(() => setInlineUploads((n) => n - 1));
      });
      return text;
    };
  const inlineStatus = (field: string) =>
    inlineErrors[field] ? (
      <p className="crew-alert crew-inline-upload-error" role="alert">
        {inlineErrors[field]}
      </p>
    ) : null;
  /** Staged files leave the text too, so no placeholder points at nothing. */
  const unstage = (key: number) => {
    const ref = new RegExp(`!?\\[(?:[^\\]\\\\]|\\\\.)*\\]\\(attachment:new-${key}\\)\\n?`, "g");
    setBody((text) => text.replace(ref, ""));
    setWorkingDraft(current => ({
      ...current,
      draft: current.draft.replace(ref, ""),
      options: current.options.map(option => ({ ...option, body: option.body.replace(ref, "") })),
    }));
    staged.unstage(key);
  };
  // A newer revision of the open record (after a file change withdrew its
  // approval) replaces the fields the owner has not changed.
  const baseRow = useRef(row);
  const initialRef = useRef(start);
  const hintId = useId();
  useEffect(() => {
    let alive = true;
    if (row && (kind === "note" || kind === "task"))
      void Promise.all([
        crewApi.read(kind === "note" ? "note_revisions" : "reviews", {
          parent: row.id,
        }),
        crewApi.read("events", { parent: row.id }),
      ])
        .then(([h, e]) => {
          if (alive) {
            setHistory(h);
            setEvents(e);
          }
        })
        .catch((e) => {
          if (alive)
            setRelatedError(
              e instanceof Error ? e.message : t("Could not load history."),
            );
        });
    return () => {
      alive = false;
    };
  }, [row?.id, kind]);
  useEffect(() => {
    // A new view starts at its top; focus stays in the dialog when its control goes.
    const dialog = root.current?.closest("dialog");
    dialog?.scrollTo?.(0, 0);
    if (dialog && !dialog.contains(document.activeElement))
      dialog.focus({ preventScroll: true });
  }, [tab]);
  const current = {
    title,
    body,
    draft,
    draftOptions: JSON.stringify(savedOptions(options)),
    draftSelection,
    draftRecipient: draftRecipient.trim(),
    links,
    selection,
    status,
    readiness,
    waitingReason,
    labels,
  };
  const setters: Record<keyof typeof current, (v: string) => void> = {
    title: setTitle,
    body: setBody,
    draft: setDraft,
    draftOptions: raw => setWorkingDraft(current => ({
      ...current, mirrorId: undefined, options: makeEditorOptions(JSON.parse(raw), current.options),
    })),
    draftSelection: setDraftSelection,
    draftRecipient: setDraftRecipient,
    links: setLinks,
    selection: setSelection,
    status: setStatus,
    readiness: setReadiness,
    waitingReason: setWaitingReason,
    labels: setLabels,
  };
  useEffect(() => {
    const before = baseRow.current;
    baseRow.current = row;
    if (!row || !before || before.revision === row.revision) return;
    const next = formValues(kind, row, data);
    for (const key of Object.keys(current) as (keyof typeof current)[])
      if (current[key] === initialRef.current[key]) setters[key](next[key]);
    initialRef.current = next;
    // Runs only when the record itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row]);
  const initial = initialRef.current;
  const changed = (Object.keys(current) as (keyof typeof current)[]).filter(
    (key) => current[key] !== initial[key],
  );
  const dirty = changed.length > 0;
  const reviewSettingsChanged = current.draftOptions !== initial.draftOptions ||
    draftSelection !== initial.draftSelection || current.draftRecipient !== initial.draftRecipient;
  const reviewChanged = draft !== initial.draft || reviewSettingsChanged;
  const onlyLinksChanged = changed.length === 1 && changed[0] === "links";
  const submit = (e: FormEvent, requestReview = false) => {
    e.preventDefault();
    if (readOnly || inlineUploads > 0) return;
    const fields =
      kind === "note"
        ? {
            title,
            body,
            ...(row ? {} : { bucket: selection }),
            links: links
              .split("\n")
              .map((x) => x.trim())
              .filter(Boolean),
          }
        : kind === "task"
          ? {
              title,
              ...(!row || body !== initial.body ? { description: body } : {}),
              ...(!row || draft !== initial.draft ? { draft } : {}),
              ...(current.draftOptions !== initial.draftOptions ? { draft_options: savedOptions(options) } : {}),
              ...(draftSelection !== initial.draftSelection ? { draft_selection: draftSelection } : {}),
              ...(current.draftRecipient !== initial.draftRecipient ? { draft_recipient: current.draftRecipient } : {}),
              assigned_agent: selection,
              readiness,
              waiting_reason: readiness !== "ready" ? waitingReason : "",
              ...(status === "needs_review" ? {} : { status }),
              labels: JSON.parse(labels) as string[],
              links: links
                .split("\n")
                .map((x) => x.trim())
                .filter(Boolean),
            }
          : kind === "bucket"
            ? { name: title, purpose: body, responsible_agent: selection }
            : {
                name: title,
                instructions: body,
              };
    if (!row && itemKind && staged.staged.length) {
      // One atomic request: the item, its files and resolved placeholders.
      const prepared = staged.prepare();
      const textKeys = itemKind === "task" ? ["description", "draft"] : ["body"];
      const withFiles: Record<string, unknown> = { ...fields };
      for (const key of textKeys)
        if (typeof withFiles[key] === "string")
          withFiles[key] = prepared.renumber(withFiles[key] as string);
      if (kind === "task" && options.length)
        withFiles.draft_options = savedOptions(options).map(option => ({ ...option, body: prepared.renumber(option.body) }));
      void perform(async () => {
        try {
          await attachmentsApi.createWithFiles(itemKind, withFiles, prepared.files, {
            reason,
          });
        } catch (e) {
          prepared.fail(e);
          throw e;
        }
      }).then((ok) => {
        if (ok) close();
      });
      return;
    }
    const keepOpen = kind === "task" && !!row && (options.length > 0 || !!draftRecipient.trim() || reviewSettingsChanged);
    void save(`${kind}.${row ? "update" : "create"}`, fields, row, reason, requestReview ? "requestApproval" : keepOpen);
  };
  if (kind === "review" && row)
    return <ReviewDecision row={row} task={data.tasks.find(task => task.id === val(row, "task"))} busy={busy} error={error}
      attachments={item.attachments} loaded={item.loaded} Prose={Prose}
      when={when} save={save} archiveTask={archiveReviewTask} />;
  const bar = (action?: ReactNode) =>
    action || error ? (
      <div className="crew-save-bar">
        {error && (
          <p className="crew-alert" role="alert">
            {error}
          </p>
        )}
        {action}
      </div>
    ) : null;
  menuActions.current = {
    history: () => setTab("history"),
    archive: () => {
      if (row) void save(`${kind}.update`, { archived: true }, row, reason);
    },
  };
  // One quiet line: these are rarely needed and must not look like next steps.
  const more = row && (
    <p className="crew-meta-row">
      <span>{t("Revision {n}", { n: String(row.revision) })}</span>
      {kind === "note" && (
        <button
          type="button"
          className="crew-quiet"
          onClick={() => setTab("history")}
        >
          {t("History")}
        </button>
      )}
      {!readOnly && (
        <button
          type="button"
          className="crew-quiet"
          disabled={busy}
          onClick={() =>
            void save(`${kind}.update`, { archived: true }, row, reason)
          }
        >
          {archiveLabel(kind)}
        </button>
      )}
    </p>
  );
  const backToNote = (
    <button
      type="button"
      className="crew-quiet crew-back"
      onClick={() => setTab("read")}
    >
      {t("← Back to note")}
    </button>
  );
  const brief = kind === "task" ? taskBrief(body) : undefined;
  const whyBlocked = !draft.trim() && !options.length ? t("Write a draft or add a review option first.") : "";
  const requestApproval = row && !readOnly && !reviewPending && (
    <div className="crew-review-actions">
      <button type="button" className="crew-review-submit crew-primary"
        disabled={busy || inlineUploads > 0 || !!whyBlocked}
        aria-describedby={whyBlocked ? `${hintId}-request` : undefined}
        onClick={(event) => {
          if (!dirty) void save("review.request", {}, row);
          else if (event.currentTarget.form?.reportValidity()) submit(event, true);
        }}>
        {dirty ? t("Save and request approval") : t("Request approval")}
      </button>
      <Help topic="send-for-approval" />
      {whyBlocked && <span id={`${hintId}-request`} className="crew-review-hint">{whyBlocked}</span>}
    </div>
  );
  const buckets = data.buckets.find((x) => x.id === val(row, "bucket"));
  // A coding session's claim; the owner may always release it (In progress goes back to To do).
  const claim = claimOf(row);
  const releaseClaim = async () => {
    if (!row) return;
    if (
      claim.state === "live" &&
      !window.confirm(t("A session is working on this. Release its claim?"))
    )
      return;
    if (
      await perform(
        () => crewApi.write("task.release", {}, row),
        val(row, "status") === "in_progress"
          ? t("Claim released. The task is To do.")
          : t("Claim released."),
      )
    )
      refreshRow?.();
  };
  // Controls inside a disabled fieldset can't open, so read-only forms have no help.
  const help = (topic: HelpTopic) => (readOnly ? undefined : topic);
  // Labels already used on other tasks, offered while typing a new one.
  const labelSuggestions = [
    ...new Set(data.tasks.flatMap((x) => list(x, "labels"))),
  ];
  const filesSection = itemKind && (
    <AttachmentsSection
      parent={parent}
      item={row ? item : undefined}
      staged={row ? undefined : staged}
      readOnly={readOnly}
      onStage={(files) => {
        onEdit();
        staged.stage(files);
      }}
      onUnstage={unstage}
    />
  );
  // Files pasted or dropped anywhere else in the dialog are added to the item.
  const addToItem = (files: File[], pasted: boolean) => {
    if (readOnly || !itemKind || !files.length) return;
    const named = pasted ? namePasted(files, takenNames()) : files;
    if (row) item.addFiles(named);
    else {
      onEdit();
      staged.stage(named);
    }
  };
  if (kind === "agent") {
    const formId = `${hintId}-agent-profile`;
    const examples = agentStarterExamples();
    return (
      <div className="crew-dialog-body crew-agent-editor" ref={root}>
        {readOnly && <p className="crew-notice" role="status">{archiveNotice}</p>}
        {row && (
          <div className="crew-tabs" role="tablist" aria-label={t("Agent views")}>
            {(["identity", "tasks", "history"] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={agentTab === key}
                onClick={() => setAgentTab(key)}
              >
                {{
                  identity: t("Identity"),
                  tasks: t("Tasks"),
                  history: t("History"),
                }[key]}
              </button>
            ))}
          </div>
        )}

        {(!row || agentTab === "identity") && (
          <div className="space-y-5">
            <form id={formId} onSubmit={submit}>
              <div className="crew-agent-profile">
                <fieldset className="crew-form-fields" disabled={readOnly}>
                  <AutoTextField label={t("Name")} required maxLength={200} value={title} onValue={setTitle} />
                </fieldset>
                {!row && (
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--pc-text-muted)]">
                      {t("Optional: start from an example")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {examples.map((ex) => (
                        <button
                          key={ex.label}
                          type="button"
                          className="pc-chip pc-chip--neutral cursor-pointer hover:border-[var(--pc-accent)] hover:text-[var(--pc-accent)] transition-colors"
                          onClick={() => {
                            setBody(ex.instructions);
                            onEdit();
                          }}
                        >
                          {ex.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <fieldset className="crew-form-fields" disabled={readOnly}>
                  <MarkdownField
                    label={t("Identity & instructions")}
                    className="crew-long-text"
                    value={body}
                    help={!readOnly ? <Help topic="brief" /> : undefined}
                    onChange={setBody}
                  />
                </fieldset>
                {row && !readOnly && dirty && (
                  <Field label={t("Reason for change")} help="reason">
                    <AutoTextarea
                      value={reason}
                      onValue={setReason}
                      placeholder={t("Optional: what changed and why?")}
                    />
                  </Field>
                )}
              </div>
            </form>

            {row && !readOnly && (
              <div
                className="pt-3 border-t border-[var(--pc-border)]"
                onChange={(event) => event.stopPropagation()}
              >
                <AgentActivation
                  agent={row}
                  name={title || val(row, "name")}
                  connection={connection}
                  wakeStatus={wakeStatus}
                  grokMapped={mappedGrokAgentIds.has(row.id)}
                  onConfigured={onAgentConfigured}
                />
              </div>
            )}
          </div>
        )}

        {row && agentTab === "tasks" && (
          <div onChange={(event) => event.stopPropagation()}>
            <AgentAssignments key={row.id} agent={row} workspaceTasks={data.tasks} />
          </div>
        )}

        {row && agentTab === "history" && (
          <AgentHistory
            agent={row}
            busy={busy}
            onRestore={(rev) =>
              void save(
                "agent.restore",
                { revision_id: rev.id },
                row,
                `Restore revision ${rev.revision}`,
                true,
              ).then(() => setAgentTab("identity"))
            }
          />
        )}

        {more}
        {bar(
          !readOnly &&
            (!row || agentTab === "identity") && (
              <button
                className="crew-primary"
                type="submit"
                form={formId}
                disabled={busy || !title.trim() || (!!row && !dirty)}
              >
                {t("Save agent")}
              </button>
            ),
        )}
      </div>
    );
  }
  const approval = approvalLine(row);
  return (
    <AttachmentsProvider
      attachments={item.attachments}
      staged={staged.staged}
      initialOpen={askedFile}
    >
    <div
      className={`crew-dialog-body${row && (kind === "note" || kind === "task") ? " crew-switching-views" : ""}`}
      ref={root}
      onPaste={(e) => {
        if (e.defaultPrevented) return;
        const files = filesOf(e.clipboardData);
        if (!files.length || !itemKind || readOnly) return;
        e.preventDefault();
        addToItem(files, true);
      }}
      onDragOver={(e) => {
        if (itemKind && !readOnly && Array.from(e.dataTransfer.types).includes("Files"))
          e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.defaultPrevented) return;
        const files = filesOf(e.dataTransfer);
        if (!files.length || !itemKind || readOnly) return;
        e.preventDefault();
        addToItem(files, false);
      }}
    >
      {readOnly && (
        <p className="crew-notice" role="status">
          {archiveNotice}
        </p>
      )}
      {row && kind === "task" && (
        <div className="crew-tabs" role="tablist" aria-label={t("Record views")}>
          {taskTabs.map((key) => (
            <button
              key={key}
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
            >
              {readOnly && key === "edit"
                ? t("Details")
                : {
                    edit: t("Edit"),
                    comments: t("Comments"),
                    activity: t("Activity"),
                    reviews: t("Reviews"),
                  }[key]}
              {key === "comments" && (
                <span className="crew-tab-count" aria-label={`, ${comments.length}`}>
                  {comments.length}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {row && kind === "note" && !readOnly && tab !== "history" && (
        <div
          className="crew-md-tabs crew-note-tabs"
          role="tablist"
          aria-label={t("Note view")}
        >
          {["read", "edit"].map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
            >
              {key === "read" ? t("Read") : t("Edit")}
            </button>
          ))}
        </div>
      )}
      {relatedError && <p className="crew-alert">{relatedError}</p>}
      {tab === "read" && row && (
        <div className="crew-read">
          <article>
            {buckets && (
              <span className="crew-note-bucket">{val(buckets, "name")}</span>
            )}
            {/* Same labels and boxes as Edit, so switching views keeps everything in place. */}
            <ReadTitle title={title} />
            <ReadField label={t("Note")}>
              {body.trim() ? <Prose>{body}</Prose> : <p>{t("Nothing written yet.")}</p>}
            </ReadField>
            <RelatedItems
              data={data}
              currentId={row.id}
              links={links}
              readOnly={readOnly}
              setLinks={(next) => {
                setLinks(next);
                onEdit();
              }}
            />
          </article>
          {filesSection}
          {more}
          {bar(
            dirty &&
              (onlyLinksChanged ? (
                // Linking from Read saves here, like Remove and add on a task.
                <button
                  className="crew-primary"
                  disabled={busy || readOnly}
                  onClick={(e) => submit(e)}
                >
                  {t("Save note")}
                </button>
              ) : (
                <button className="crew-primary" onClick={() => setTab("edit")}>
                  {t("Continue editing to save")}
                </button>
              )),
          )}
        </div>
      )}
      {tab === "edit" && (
        <form className="crew-editor-form" onSubmit={submit}>
          {kind === "note" && row && buckets && (
            <span className="crew-note-bucket">{val(buckets, "name")}</span>
          )}
          <fieldset className="crew-form-fields" disabled={readOnly}>
            <AutoTextField
              label={kind === "note" || kind === "task" ? t("Title") : t("Name")}
              required
              maxLength={200}
              value={title}
              onValue={setTitle}
            />
            {!(kind === "note" && row) &&
              (kind === "note" || kind === "bucket" || kind === "task") && (
              <Field
                label={
                  kind === "note"
                    ? t("Bucket")
                    : kind === "bucket"
                      ? t("Responsible agent")
                      : t("Assigned agent")
                }
                help={help(
                  kind === "note"
                    ? "bucket"
                    : kind === "bucket"
                      ? "responsible-agent"
                      : "assigned-agent",
                )}
              >
                <select
                  value={selection}
                  required={kind === "note" || firstTask}
                  ref={(el) => { el?.setCustomValidity(firstTask && !data.agents.some(agent => agent.id === selection && !agent.archived) ? t("Assign the first task to an active agent.") : ""); }}
                  onChange={(e) => setSelection(e.target.value)}
                >
                  <option value="">
                    {kind === "note" ? t("Choose a bucket") : t("Unassigned")}
                  </option>
                  {kind === "task" &&
                    selection &&
                    !data.agents.some((x) => x.id === selection) && (
                      <option value={selection} disabled>
                        {t("Unavailable agent")}
                      </option>
                    )}
                  {data[kind === "note" ? "buckets" : "agents"]
                    .filter(
                      (x) =>
                        !x.archived ||
                        x.id ===
                          val(
                            row,
                            kind === "note"
                              ? "bucket"
                              : kind === "bucket"
                                ? "responsible_agent"
                                : "assigned_agent",
                          ),
                    )
                    .map((x) => (
                      <option key={x.id} value={x.id} disabled={!!x.archived}>
                        {val(x, "name")}
                        {x.archived ? ` ${t("(inactive)")}` : ""}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            {kind === "note" || kind === "task" ? (
              <MarkdownField
                label={kind === "note" ? t("Note") : t("Description")}
                required={kind === "note"}
                className={kind === "note" ? "crew-note-text" : ""}
                value={body}
                onChange={setBody}
                preview={brief}
                hint={kind === "task" ? (brief === body
                  ? t("The owner’s request, sources and constraints.")
                  : t("Edit to see the full description, including saved draft blocks.")) : undefined}
                tabs={kind === "task"}
                onFiles={insertFiles("body", setBody)}
                status={inlineStatus("body")}
              />
            ) : (
              <MarkdownField label={t("Purpose")} value={body} onChange={setBody} />
            )}
            {kind === "task" && (
              <>
                {row && claim.state && (
                  <ClaimBanner
                    claim={claim}
                    agent={claimAgent(claim)}
                    readOnly={readOnly}
                    busy={busy}
                    onRelease={() => void releaseClaim()}
                  />
                )}
                <div className="crew-form-grid">
                  <div className="crew-status-field">
                    <Field label={t("Status")} help={help("status")}>
                      <select
                        value={status}
                        aria-describedby={`${hintId}-status`}
                        onChange={(e) => setStatus(e.target.value)}
                      >
                        {statuses.map(([key, label]) => (
                          <option
                            key={key}
                            value={key}
                            disabled={key === "needs_review"}
                          >
                            {t(label)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {/* Native options can't explain themselves: the hint shows on
                        focus, and always while a review is pending. */}
                    <p
                      id={`${hintId}-status`}
                      className={reviewPending ? "crew-status-hint is-pending" : "crew-status-hint"}
                    >
                      {reviewPending
                        ? t("A draft is waiting for your decision in Approvals, even if this task is Done.")
                        : t("Needs review is set by requesting approval for a saved draft, not by hand.")}
                    </p>
                  </div>
                  <LabelsInput
                    value={JSON.parse(labels) as string[]}
                    disabled={readOnly}
                    suggestions={labelSuggestions}
                    onChange={(next) => {
                      setLabels(JSON.stringify(next));
                      onEdit();
                    }}
                  />
                </div>
                {approval && (
                  <p className="crew-approval-line" role="note">
                    {approval.text}
                    {approval.at && <>, <RelativeTime value={approval.at} /></>}
                  </p>
                )}
                <div className="crew-form-grid">
                  <Field label={t("Hold")} help={help("readiness")}>
                    <select
                      value={readiness === "ready" ? "ready" : "waiting"}
                      ref={(el) => { el?.setCustomValidity(firstTask && readiness !== "ready" ? t("Set the first task to Ready.") : ""); }}
                      onChange={(e) => setReadiness(e.target.value)}
                    >
                      <option value="waiting">{t("On hold")}</option>
                      <option value="ready">{t("Ready")}</option>
                    </select>
                  </Field>
                  {readiness !== "ready" && (
                    <HoldReasonField
                      value={waitingReason}
                      onValue={setWaitingReason}
                      readOnly={readOnly}
                    />
                  )}
                </div>
                <p className="crew-footnote crew-hold-explainer">
                  {t("On hold: nobody is woken; a person decides. Ready: the assigned bot may act.")}
                </p>
                {wakeMissing && (
                  <p className="crew-wake-missing" role="note">
                    <WakeMissingChip /> {wakeMissingTitle()}
                  </p>
                )}
                <TaskDraft
                  {...workingDraft}
                  recipient={draftRecipient}
                  selection={draftSelection}
                  setRecipient={setDraftRecipient}
                  setSelection={setDraftSelection}
                  readOnly={readOnly}
                  pending={!!reviewPending}
                  dirtyReview={reviewChanged}
                  help={!readOnly && <Help topic="draft" />}
                  request={requestApproval}
                  onDraft={setDraft}
                  onOption={editOption}
                  onAdd={() => {
                    onEdit();
                    setWorkingDraft(current => {
                      const keys = new Set(current.options.map(option => option.key));
                      let n = 1;
                      while (keys.has(`option-${n}`)) n++;
                      const [added] = makeEditorOptions([{ key: `option-${n}`, label: "", body: "" }]);
                      return { ...current, options: [...current.options, added] };
                    });
                  }}
                  onRemove={id => {
                    onEdit();
                    if (options.length === 1) setDraftSelection("any");
                    setWorkingDraft(current => removeOption(current, id));
                  }}
                  files={id => {
                    const field = id ? `option-${id}` : "draft";
                    return {
                      status: inlineStatus(field),
                      onFiles: insertFiles(field, id ? body => editOption(id, { body }) : setDraft),
                    };
                  }}
                />
              </>
            )}
            {(kind === "note" || kind === "task") && (
              <RelatedItems
                data={data}
                currentId={row?.id}
                links={links}
                readOnly={readOnly}
                setLinks={(next) => {
                  setLinks(next);
                  onEdit();
                }}
              />
            )}
            {row && !readOnly && dirty && (
              <Field label={t("Reason for change")} help="reason">
                <AutoTextarea
                  value={reason}
                  onValue={setReason}
                  placeholder={t("Optional: what changed and why?")}
                />
              </Field>
            )}
            {kind === "bucket" && (
              <p className="crew-footnote">
                {t("Responsibility is a convention, not a permission. Archiving this bucket hides its notes and stops writes until restored.")}
              </p>
            )}
          </fieldset>
          {filesSection}
          {kind !== "note" && more}
          {bar(
            !readOnly && (
              // Always visible in Edit, so there is no guessing how to save.
              <button
                className="crew-primary"
                disabled={busy || inlineUploads > 0 || (Boolean(row) && !dirty)}
                title={row && !dirty ? t("Change something to save") : undefined}
              >
                {inlineUploads > 0
                  ? t("Waiting for uploads…")
                  : {
                      task: t("Save task"),
                      note: t("Save note"),
                      bucket: t("Save bucket"),
                      review: t("Save review"),
                    }[kind]}
              </button>
            ),
          )}
        </form>
      )}
      {tab === "history" && (
        <>
          {backToNote}
          <p>
            {t("Restoring creates a new revision and keeps every previous version.")}
          </p>
          {!history.length && <p>{t("No earlier revisions available.")}</p>}
          {events.some(isFileEvent) && (
            <details className="crew-version">
              <summary>{t("File activity")}</summary>
              <ol className="crew-timeline">
                {events.filter(isFileEvent).map((x) => {
                  const summary = eventSummary(x);
                  return (
                    <li key={x.id}>
                      <strong>{summary.title}</strong>
                      <small>
                        {when(x.created)} · {summary.by}
                      </small>
                    </li>
                  );
                })}
              </ol>
            </details>
          )}
          {[...history]
            .sort((a, b) => b.revision - a.revision)
            .map((x) => {
              const diff = lineDiff(val(x, "body"), val(row, "body"));
              return (
                <details className="crew-version" key={x.id}>
                  <summary>
                    {t("Revision {n}", { n: String(x.revision) })} · {when(x.created)}
                  </summary>
                  <p className="crew-footnote">
                    {val(x, "reported_agent") ||
                      val(x, "actor") ||
                      t("Owner / connection")}
                    {val(x, "reason") ? (
                      <>
                        {" · "}
                        <PlainRefs text={val(x, "reason")} />
                      </>
                    ) : null}
                  </p>
                  <h3>{val(x, "title")}</h3>
                  <Prose>{val(x, "body")}</Prose>
                  <details>
                    <summary>{t("Changed section compared with current")}</summary>
                    <p className="crew-footnote">
                      {t("The ordered section replaced between this revision and the current version.")}
                    </p>
                    <pre className="crew-diff">
                      {diff.removed.map((l, i) => (
                        <span className="removed" key={`r${i}`}>
                          − {l}
                          {"\n"}
                        </span>
                      ))}
                      {diff.added.map((l, i) => (
                        <span className="added" key={`a${i}`}>
                          ＋ {l}
                          {"\n"}
                        </span>
                      ))}
                    </pre>
                  </details>
                  {!readOnly && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void save(
                          "note.restore",
                          { revision_id: x.id },
                          row,
                          `Restore revision ${x.revision}`,
                        )
                      }
                    >
                      {t("Restore as new revision")}
                    </button>
                  )}
                </details>
              );
            })}
        </>
      )}
      {tab === "comments" && (
        <>
          {!readOnly && (
            <form
              className="crew-comment-form"
              onSubmit={(e) => {
                e.preventDefault();
                // Waits for uploads, so no "Uploading" placeholder is posted.
                if (row && inlineUploads === 0)
                  void perform(() =>
                    crewApi.write("task.comment", { body: comment }, row),
                  ).then(async (ok) => {
                    if (ok) {
                      setComment("");
                      setEvents(
                        await crewApi.read("events", { parent: row.id }),
                      );
                    }
                  });
              }}
            >
              <div className="crew-md-field">
                <div className="crew-md-label">
                  <label htmlFor={`comment-${row?.id}`}>{t("Add a comment")}</label>
                  <small>{t("Markdown supported")}</small>
                </div>
                <textarea
                  id={`comment-${row?.id}`}
                  ref={commentBox}
                  required
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={t("Paste or drop screenshots here")}
                  {...fileInputHandlers(insertFiles("comment", setComment))}
                />
                {inlineStatus("comment")}
              </div>
              <div className="crew-comment-actions">
                <input
                  ref={commentFiles}
                  type="file"
                  multiple
                  hidden
                  aria-label={t("Attach files to the comment")}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (!files.length) return;
                    const box = commentBox.current;
                    const end = box?.value.length ?? comment.length;
                    insertFiles("comment", setComment)(
                      files,
                      [box?.selectionStart ?? end, box?.selectionEnd ?? end],
                      false,
                    );
                  }}
                />
                <button
                  type="button"
                  onClick={() => commentFiles.current?.click()}
                >
                  {t("Attach files")}
                </button>
                <button
                  className="crew-primary"
                  disabled={busy || inlineUploads > 0}
                >
                  {inlineUploads > 0 ? t("Waiting for uploads…") : t("Add comment")}
                </button>
              </div>
            </form>
          )}
          {comments.length ? (
            <ol className="crew-timeline crew-comments" aria-label={t("Comments")}>
              {comments.map((x) => (
                <li
                  key={x.id}
                  id={`crew-comment-${x.id}`}
                  className={x.id === askedComment ? "crew-comment-target" : undefined}
                >
                  <small>
                    <strong>{eventSummary(x).by}</strong> · {when(x.created)}
                  </small>
                  {/* Sanitized Markdown: raw HTML is shown as text, never run. */}
                  <div className="crew-comment-body">
                    <Prose>{val(x, "body")}</Prose>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="crew-empty-note">{t("No comments yet.")}</p>
          )}
        </>
      )}
      {tab === "activity" && (
        <>
          <ol className="crew-timeline">
            {events.map((x) => {
              const summary = eventSummary(x);
              return (
                <li key={x.id}>
                  <strong>{summary.title}</strong>
                  <small className="crew-timeline-meta">
                    {" · "}{when(x.created)} · {summary.by}
                  </small>
                  {val(x, "action") === "review.decide" && (() => {
                    const changes = typeof x.changes === "string" ? (() => { try { return JSON.parse(x.changes); } catch { return {}; } })() : (x.changes || {});
                    const choices = objects(changes.option_decisions);
                    const summary = decisionSummary({ id: x.id, revision: x.revision, options: changes.options, option_decisions: choices }, String(changes.decision || changes.status || ""));
                    return summary ? <p>{summary}</p> : null;
                  })()}
                  {summary.by.startsWith(
                    t("via upload link"),
                  ) ? null : val(x, "action") === "task.comment" &&
                    val(x, "body") ? (
                    // Sanitized Markdown: raw HTML is shown as text, never run.
                    <div className="crew-comment-body">
                      <Prose>{val(x, "body")}</Prose>
                    </div>
                  ) : (
                    <p>
                      <PlainRefs text={val(x, "body") || val(x, "reason")} />
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {tab === "reviews" && (
        <>
          {!history.length && (
            <p>{t("No review requests yet. Save a draft and submit it from Edit.")}</p>
          )}
          {history.map((x) => (
            <article className="crew-version" key={x.id}>
              <span className="crew-pill">
                {reviewStatusLabel(val(x, "status"))}
              </span>
              <small>{when(x.created)}</small>
              <ReviewContent row={x} attachments={item.attachments} loaded={item.loaded} Prose={Prose}>
                <ReviewChoices row={x} Prose={Prose} />
              </ReviewContent>
              {decisionSummary(x) && <p>{decisionSummary(x)}</p>}
              {val(x, "decision_note") && (
                <p>
                  <PlainRefs text={val(x, "decision_note")} />
                </p>
              )}
              {val(x, "status") === "pending" && !readOnly && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(
                      () => crewApi.write("review.withdraw", {}, x),
                      t("Review withdrawn."),
                    ).then((ok) => {
                      if (ok) close();
                    })
                  }
                >
                  {t("Withdraw request")}
                </button>
              )}
            </article>
          ))}
        </>
      )}
      {tab !== "read" && tab !== "edit" && error && (
        <p className="crew-alert" role="alert">
          {error}
        </p>
      )}
    </div>
    </AttachmentsProvider>
  );
}
