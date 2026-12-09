import { useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  FileText,
  Kanban,
  Loader2,
  MoreHorizontal,
  Plus,
  Sparkles,
} from "lucide-react";
import { CopyGlyph, useCopyFeedback } from "./CopyFeedback";
import { PopoverMenu, type MenuItem } from "./MobileChrome";
import { ConnectionPending, skillCommand } from "./Connect";
import Help from "./Help";
import { RelativeTime } from "./relativeTime";
import { t, tn } from "./i18n";
import { useReaderSettings } from "./sessionGuide";
import HideHelp, { helpIds, useHelpShown } from "./HideHelp";
import { resolveAgentTap, type AgentTap } from "./agentTap";
import { val, type ConnectionState, type Row } from "./crewApi";
import { canStartChat } from "./projectAgents";
import { isClosed } from "./closedTasks";
import {
  homeAgents,
  homeRecent,
  homeStuckTasks,
  type ListSource,
} from "./listSource";
import {
  agentInitials,
  agentMenuItems,
  chatMenuItems,
  useSessionStart,
  type SessionStart,
} from "./StartSession";
export { longHolds } from "./boardFilters";
import {
  boardAgentHash,
  boardHeldHash,
  viewHashes,
  type ItemKind,
} from "./itemLink";
import { Button } from "./components/ui/primitives";

type Data = Record<string, Row[]>;
const connectedKey = "pocketcontext.crew.agent_connected";

function stored(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function remember(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {
    /* Optional storage: the choice lasts until reload. */
  }
}

export default function Home({
  data,
  archived,
  pending,
  ready,
  busy,
  seeding = false,
  seed,
  starterCrewBanner,
  newTask,
  openItem,
  openReview,
  invalidAssignment,
  connection,
  copyEndpoint,
  onStartSession,
}: {
  data: Data;
  archived: Data;
  pending: Row[];
  ready: boolean;
  busy: boolean;
  seeding?: boolean;
  seed: () => void;
  starterCrewBanner: ReactNode;
  newTask: () => void;
  openItem: (kind: ItemKind, row: Row, source?: ListSource) => void;
  openReview: (review: Row) => void;
  invalidAssignment: (task: Row) => boolean;
  connection: ConnectionState;
  copyEndpoint: ReactNode;
  onStartSession: (start: SessionStart) => void;
}) {
  const guideRow = useHelpShown(helpIds.homeGuideRow);
  const [confirmedAgents, setConfirmedAgents] = useState<string[]>([]);
  const [pastedFor, setPastedFor] = useState("");
  const getStarted = useHelpShown(helpIds.homeGetStarted);
  const { agentTap } = useReaderSettings();
  if (!ready) return null;

  const allTasks = [...data.tasks, ...archived.tasks];
  const activeAgents = data.agents.filter(canStartChat);
  const connected = activeAgents.some(
    ({ id }) =>
      confirmedAgents.includes(id) || stored(connectedKey + "." + id),
  );
  const agentSeen =
    allTasks.some((x) => val(x, "created_by_agent")) ||
    data.reviews.length > 0;
  const reviewed = data.reviews.some((review) =>
    ["approved", "changes_requested", "rejected"].includes(
      val(review, "status"),
    ),
  );
  const readyTasks = data.tasks.filter(
    (task) =>
      task.readiness === "ready" &&
      activeAgents.some((agent) => agent.id === task.assigned_agent),
  );
  const firstTask =
    readyTasks.find((task) => task.status === "todo") ?? readyTasks[0];
  const assignee = activeAgents.find(
    (agent) => agent.id === firstTask?.assigned_agent,
  );
  const pasteKey = "pocketcontext.crew.prompt_pasted." + assignee?.id;

  const steps: { title: string; done: boolean; body: ReactNode }[] = [
    {
      title: t("Create your crew"),
      done: data.agents.length > 0,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "Agents are the AI workers on your team. Each one gets a brief and a place to keep what it learns. Start with five ready-made roles and edit them later.",
            )}
          </p>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            aria-busy={seeding || undefined}
            onClick={seed}
          >
            {seeding ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {t("Set up starter crew")}
          </Button>
        </div>
      ),
    },
    {
      title: t("Connect your first agent"),
      done: activeAgents.length > 0 && (connected || agentSeen),
      body: (
        <div className="space-y-3 mt-2">
          <ConnectionPending connection={connection} />
          {connection.kind === "mcp" && (
            <>
              <p className="text-sm text-[var(--pc-text-muted)] m-0">
                {t(
                  "Copy this MCP server address into your agent platform, then approve the connection in Crew.",
                )}
              </p>
              <div className="crew-connect-address flex items-center justify-between gap-2.5 rounded-lg px-3 py-2">
                <code className="flex-1 min-w-0 break-all text-xs font-mono">
                  {connection.url}
                </code>
                {copyEndpoint}
              </div>
            </>
          )}
          {connection.kind === "local" && (
            <>
              <p className="text-sm text-[var(--pc-text-muted)] m-0">
                {t(
                  "Crew doesn't run agents itself. Your coding agent uses Crew through a skill. Run this once in your Crew folder.",
                )}
              </p>
              <div className="rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
                <code className="text-xs font-mono">{skillCommand}</code>
              </div>
            </>
          )}
          <div className="flex items-center gap-3 flex-wrap">
            {(connection.kind === "mcp" || connection.kind === "local") && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  const ids = activeAgents.map(({ id }) => id);
                  ids.forEach((id) => remember(connectedKey + "." + id));
                  setConfirmedAgents(ids);
                }}
              >
                {t("I've connected it")}
              </Button>
            )}
            <a
              href={viewHashes.connect}
              className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
            >
              {t("See full setup")}
            </a>
          </div>
        </div>
      ),
    },
    {
      title: t("Give your crew a first task"),
      done: reviewed || Boolean(firstTask),
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "Create a task or open an existing one. Assign it to an agent, set readiness to Ready, and save.",
            )}
          </p>
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              variant="primary"
              size="sm"
              aria-label={t("＋ New task")}
              onClick={newTask}
            >
              <Plus size={14} aria-hidden="true" />
              <span>{t("＋ New task").replace(/^＋\s*/, "")}</span>
            </Button>
            {data.tasks.length > 0 && (
              <a
                href={viewHashes.board}
                className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
              >
                {t("Open Tasks")}
              </a>
            )}
          </div>
        </div>
      ),
    },
    {
      title: t("Start the agent in a chat"),
      done:
        reviewed ||
        Boolean(assignee && (pastedFor === assignee.id || stored(pasteKey))),
      body: assignee && firstTask && (
        <PromptHandoff
          key={assignee.id}
          agent={assignee}
          task={firstTask}
          notify={onStartSession}
          confirm={() => {
            remember(pasteKey);
            setPastedFor(assignee.id);
          }}
        />
      ),
    },
    {
      title: t("Review the first draft"),
      done: reviewed,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "When an agent finishes a draft it asks for your approval. Approving never sends or publishes anything.",
            )}
          </p>
          <a className="pc-btn pc-btn--primary pc-btn--sm" href={viewHashes.reviews}>
            {t("Open Approvals")}
          </a>
        </div>
      ),
    },
  ];

  const current = steps.findIndex((step) => !step.done);
  const taskTitle = (review: Row) =>
    val(
      allTasks.find((x) => x.id === val(review, "task")),
      "title",
    ) || t("Untitled draft");
  const stuck = homeStuckTasks(data.tasks, invalidAssignment);
  const open = data.tasks.filter((x) => !isClosed(x) && !x.archived);
  const held = open.filter((x) => val(x, "readiness") !== "ready").length;
  const agents = homeAgents(data.agents);
  const recent = homeRecent(data.tasks, data.notes);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {!getStarted && starterCrewBanner}

      {/* Guide callout banner */}
      {guideRow && (
        <div className="crew-home-guide pc-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[var(--pc-accent-soft)]/50 border-[var(--pc-accent)]/25">
          <a
            href={viewHashes.guide}
            className="flex items-center gap-2.5 text-sm text-[var(--pc-text)] no-underline hover:text-[var(--pc-accent)]"
          >
            <BookOpen size={16} className="text-[var(--pc-accent)] shrink-0" />
            <span>
              <strong className="font-semibold">{t("New to Crew?")}</strong>{" "}
              {t("Read how it works")}
            </span>
          </a>
          <HideHelp id={helpIds.homeGuideRow} />
        </div>
      )}

      {/* Summary stat cards (Forms HomeView style) */}
      <section aria-label={t("Needs you")} className="space-y-4">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight m-0">
            {t("Needs you")}
          </h2>
          <Help topic="needs-you" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <a
            href={viewHashes.reviews}
            aria-label={tn(
              pending.length,
              "{n} approval waiting, open Approvals",
              "{n} approvals waiting, open Approvals",
            )}
            className="pc-card p-4 sm:p-5 text-left no-underline transition-colors hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 group block"
          >
            <div className="flex items-center justify-between gap-1 text-xs font-medium uppercase tracking-wider text-[var(--pc-text-muted)]">
              <span>{t("Approvals waiting")}</span>
              <ArrowUpRight
                size={14}
                className="opacity-60 group-hover:opacity-100 group-hover:text-[var(--pc-accent)] transition-opacity shrink-0"
              />
            </div>
            <div className="text-3xl font-semibold mt-1.5 tabular-nums text-[var(--pc-text)]">
              {pending.length}
            </div>
            <div className="text-xs text-[var(--pc-text-muted)] mt-1">
              {pending.length > 0
                ? t("Needs review")
                : t("Nothing waiting for your review")}
            </div>
          </a>

          <a
            href={boardHeldHash}
            aria-label={tn(
              held,
              "{n} task on hold, show on the Tasks board",
              "{n} tasks on hold, show on the Tasks board",
            )}
            className="pc-card p-4 sm:p-5 text-left no-underline transition-colors hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 group block"
          >
            <div className="flex items-center justify-between gap-1 text-xs font-medium uppercase tracking-wider text-[var(--pc-text-muted)]">
              <span>{t("Tasks on hold")}</span>
              <ArrowUpRight
                size={14}
                className="opacity-60 group-hover:opacity-100 group-hover:text-[var(--pc-accent)] transition-opacity shrink-0"
              />
            </div>
            <div className="text-3xl font-semibold mt-1.5 tabular-nums text-[var(--pc-text)]">
              {held}
            </div>
            <div className="text-xs text-[var(--pc-text-muted)] mt-1">
              {tn(open.length, "{n} open task", "{n} open tasks")}
            </div>
          </a>

          <a
            href={viewHashes.agents}
            className="pc-card p-4 sm:p-5 text-left no-underline transition-colors hover:border-[var(--pc-accent)] hover:bg-[var(--pc-surface-subtle)]/40 group block"
          >
            <div className="flex items-center justify-between gap-1 text-xs font-medium uppercase tracking-wider text-[var(--pc-text-muted)]">
              <span>{t("Agents")}</span>
              <ArrowUpRight
                size={14}
                className="opacity-60 group-hover:opacity-100 group-hover:text-[var(--pc-accent)] transition-opacity shrink-0"
              />
            </div>
            <div className="text-3xl font-semibold mt-1.5 tabular-nums text-[var(--pc-text)]">
              {agents.length}
            </div>
            <div className="text-xs text-[var(--pc-text-muted)] mt-1">
              {tn(data.notes.length, "{n} note", "{n} notes")} ·{" "}
              {tn(data.buckets.length, "{n} bucket", "{n} buckets")}
            </div>
          </a>
        </div>

        {(pending.length > 0 || stuck.length > 0) && (
          <div className="crew-home-list pc-card divide-y divide-[var(--pc-border)] overflow-hidden">
            {pending.map((review) => (
              <button
                key={review.id}
                type="button"
                onClick={() => openReview(review)}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
              >
                <div className="min-w-0">
                  <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                    {taskTitle(review)}
                  </strong>
                  <small className="text-xs text-[var(--pc-accent)] font-medium">
                    {t("Draft waiting for your approval")}
                  </small>
                </div>
                <ChevronRight
                  size={15}
                  className="text-[var(--pc-text-muted)] shrink-0"
                />
              </button>
            ))}
            {stuck.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => openItem("task", task, "home:tasks")}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
              >
                <div className="min-w-0">
                  <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                    {val(task, "title")}
                  </strong>
                  <small className="text-xs text-[var(--pc-danger)] font-medium">
                    {task.handoff_limited === true
                      ? t("Stopped after too many agent handoffs")
                      : t("Assigned agent is unavailable")}
                  </small>
                </div>
                <ChevronRight
                  size={15}
                  className="text-[var(--pc-text-muted)] shrink-0"
                />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Onboarding stepper card */}
      {current >= 0 && getStarted && (
        <section
          className="pc-card p-5 sm:p-6 space-y-4"
          aria-label={t("Get started")}
        >
          <header className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold m-0">
                {t("Get started")}
              </h2>
              <Help topic="get-started" />
            </div>
            <span className="pc-chip pc-chip--accent tabular-nums">
              {t("{done} of {total} done", {
                done: steps.filter((step) => step.done).length,
                total: steps.length,
              })}
            </span>
          </header>
          <ol className="space-y-3 m-0 p-0 list-none">
            {steps.map((step, index) => (
              <li
                key={step.title}
                aria-current={index === current ? "step" : undefined}
                className={`flex items-start gap-3 p-3 rounded-xl border transition-colors ${
                  index === current
                    ? "border-[var(--pc-accent)]/40 bg-[var(--pc-accent-soft)]/30"
                    : "border-[var(--pc-border)] bg-[var(--pc-surface)]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-6 h-6 rounded-full grid place-items-center text-xs font-semibold shrink-0 mt-0.5 ${
                    step.done
                      ? "bg-[var(--pc-accent)] text-[var(--pc-accent-text)]"
                      : index === current
                        ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] border border-[var(--pc-accent)]"
                        : "bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)]"
                  }`}
                >
                  {step.done ? <Check size={13} /> : index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <h3
                    className={`text-sm font-medium m-0 ${
                      step.done
                        ? "line-through text-[var(--pc-text-muted)]"
                        : "text-[var(--pc-text)]"
                    }`}
                  >
                    {step.title}
                    {step.done && (
                      <span className="sr-only"> {t("(done)")}</span>
                    )}
                  </h3>
                  {index === current && step.body}
                </div>
              </li>
            ))}
          </ol>
          <div className="pt-1">
            <HideHelp id={helpIds.homeGetStarted} />
          </div>
        </section>
      )}

      {/* Agents list */}
      {agents.length > 0 && (
        <section className="space-y-3" aria-label={t("Agents")}>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight m-0">
              {t("Agents")}
            </h2>
            <Help topic="tapping-an-agent" />
          </div>
          <ul className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden">
            {agents.map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                agents={data.agents}
                status={agentStatus(agent, open)}
                tap={agentTap}
                openItem={openItem}
                onStartSession={onStartSession}
              />
            ))}
          </ul>
        </section>
      )}

      {/* Recent items */}
      {recent.length > 0 && (
        <section className="space-y-3" aria-label={t("Recent")}>
          <h2 className="text-base font-semibold tracking-tight m-0">
            {t("Recent")}
          </h2>
          <div className="crew-home-list pc-card divide-y divide-[var(--pc-border)] overflow-hidden">
            {recent.map(({ kind, row }) => (
              <button
                key={row.id}
                type="button"
                onClick={() => openItem(kind, row, "home:recent")}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] grid place-items-center shrink-0">
                    {kind === "task" ? (
                      <Kanban size={14} />
                    ) : (
                      <FileText size={14} />
                    )}
                  </span>
                  <div className="min-w-0">
                    <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
                      {val(row, "title")}
                    </strong>
                    <small className="text-xs text-[var(--pc-text-muted)]">
                      {kind === "task" ? t("Task") : t("Note")}
                      {val(row, "updated") && (
                        <>
                          {" · "}
                          <RelativeTime value={val(row, "updated")} />
                        </>
                      )}
                    </small>
                  </div>
                </div>
                <ChevronRight
                  size={15}
                  className="text-[var(--pc-text-muted)] shrink-0"
                />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function PromptHandoff({
  agent,
  task,
  notify,
  confirm,
}: {
  agent: Row;
  task: Row;
  notify: (start: SessionStart) => void;
  confirm: () => void;
}) {
  const session = useSessionStart(agent, notify);
  return (
    <div className="space-y-3 mt-2">
      <p className="text-sm text-[var(--pc-text-muted)] m-0">
        {t(
          "Copy the prompt for {name}, paste it into a chat connected to Crew, and send it. Then ask the agent to work on “{task}”.",
          { name: val(agent, "name"), task: val(task, "title") },
        )}
      </p>
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          variant="primary"
          size="sm"
          disabled={session.loading}
          onClick={() => void session.start()}
        >
          {t("Copy startup prompt")}
        </Button>
        <Button variant="secondary" size="sm" onClick={confirm}>
          {t("I've pasted and sent the prompt")}
        </Button>
      </div>
      {session.guide}
    </div>
  );
}

export function agentStatus(agent: Row, open: Row[]) {
  const mine = open.filter((x) => val(x, "assigned_agent") === agent.id);
  const count = (match: (task: Row) => boolean) => mine.filter(match).length;
  const parts = (
    [
      [
        count((x) => val(x, "status") === "needs_review"),
        (n: number) => t("{n} in review", { n }),
      ],
      [
        count((x) => val(x, "status") === "in_progress"),
        (n: number) => t("{n} in progress", { n }),
      ],
      [
        count(
          (x) => val(x, "status") === "todo" && val(x, "readiness") !== "ready",
        ),
        (n: number) => t("{n} on hold", { n }),
      ],
      [
        count(
          (x) => val(x, "status") === "todo" && val(x, "readiness") === "ready",
        ),
        (n: number) => t("{n} to do", { n }),
      ],
    ] as [number, (n: number) => string][]
  )
    .filter(([n]) => n > 0)
    .slice(0, 2)
    .map(([n, label]) => label(n));
  return parts.length ? parts.join(" · ") : t("No open tasks");
}

type AgentRowProps = {
  agent: Row;
  agents: Row[];
  status: string;
  tap: AgentTap;
  openItem: (kind: ItemKind, row: Row, source?: ListSource) => void;
  onStartSession: (start: SessionStart) => void;
};

function SessionAgentRow(props: AgentRowProps) {
  const session = useSessionStart(props.agent, props.onStartSession);
  const rowCopy = useCopyFeedback();
  const menuCopy = useCopyFeedback();
  return (
    <AgentRowView
      {...props}
      preparing={session.loading}
      copyPrompt={() => void rowCopy.run(session.start)}
      copyIcon={<CopyGlyph state={rowCopy.state} />}
      moreIcon={<CopyGlyph state={menuCopy.state} idle="more" />}
      extra={chatMenuItems(
        session.loading,
        <CopyGlyph state={menuCopy.state} />,
        () => void menuCopy.run(session.start),
        session.openGuide,
      )}
    >
      {session.guide}
    </AgentRowView>
  );
}

function AgentRow(props: AgentRowProps) {
  return canStartChat(props.agent) ? (
    <SessionAgentRow {...props} />
  ) : (
    <AgentRowView {...props} extra={[]} />
  );
}

function AgentRowView({
  agent,
  agents,
  status,
  tap,
  openItem,
  preparing = false,
  copyPrompt,
  copyIcon,
  moreIcon,
  extra,
  children,
}: AgentRowProps & {
  preparing?: boolean;
  copyPrompt?: () => void;
  copyIcon?: ReactNode;
  moreIcon?: ReactNode;
  extra: MenuItem[];
  children?: ReactNode;
}) {
  const name = val(agent, "name");
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const open = () => openItem("agent", agent, "home:agents");
  const showTasks = () => {
    location.hash = boardAgentHash(agent.id);
  };
  const startup = copyPrompt
    ? agent.chat_start === "webhook"
      ? "webhook"
      : "manual"
    : "person";
  const action = resolveAgentTap(tap, agent);
  const run = () => {
    if (action === "copy_prompt" && copyPrompt) copyPrompt();
    else if (action === "show_tasks") showTasks();
    else open();
  };
  return (
    <li className="flex items-center gap-2 px-4 py-3 hover:bg-[var(--pc-surface-subtle)]/50 transition-colors">
      <button
        type="button"
        onClick={run}
        className="crew-home-agent flex-1 min-w-0 flex items-center gap-3 text-left bg-transparent border-0 p-0 cursor-pointer"
      >
        <span className="crew-avatar" aria-hidden="true">
          {agentInitials(name, agents)}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block text-sm font-medium text-[var(--pc-text)] truncate">
            {name}
          </strong>
          <span className="flex flex-wrap items-center gap-1.5 mt-0.5">
            <span
              className={`crew-home-startup-badge pc-chip ${
                startup === "webhook"
                  ? "pc-chip--accent"
                  : "pc-chip--neutral"
              }`}
              data-start={startup}
            >
              {startup === "person"
                ? t("Person")
                : startup === "webhook"
                  ? t("Automatic startup")
                  : t("Manual start")}
            </span>
            <small className="text-xs text-[var(--pc-text-muted)]">
              {status}
            </small>
          </span>
        </span>
      </button>
      {copyPrompt && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("Copy startup prompt for {name}", { name })}
          title={t("Copy startup prompt for {name}", { name })}
          disabled={preparing}
          onClick={copyPrompt}
        >
          {copyIcon}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="crew-home-agent-more"
        aria-label={t("More for {name}", { name })}
        title={t("More")}
        aria-haspopup="dialog"
        aria-expanded={!!menu}
        onClick={(e) => setMenu(e.currentTarget as HTMLElement)}
      >
        {moreIcon ?? <MoreHorizontal size={16} />}
      </Button>
      {menu && (
        <PopoverMenu
          label={name}
          anchor={menu}
          onClose={() => setMenu(null)}
          items={agentMenuItems(open, showTasks, extra)}
        />
      )}
      {children}
    </li>
  );
}
