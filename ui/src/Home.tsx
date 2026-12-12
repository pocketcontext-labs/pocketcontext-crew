import { useEffect, useState, type ReactNode } from "react";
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
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { icons, PopoverMenu } from "./MobileChrome";
import { ConnectionPending, skillCommand } from "./Connect";
import Help from "./Help";
import { RelativeTime } from "./relativeTime";
import { t, tn } from "./i18n";
import HideHelp, { helpIds, useHelpShown } from "./HideHelp";
import { crewApi, val, type ConnectionState, type Row } from "./crewApi";
import { agentInitials } from "./projectAgents";
import { isClosed } from "./closedTasks";
import {
  homeAgents,
  homeRecent,
  homeStuckTasks,
  type ListSource,
} from "./listSource";
import UseInChat from "./UseInChat";
import {
  boardAgentHash,
  boardHeldHash,
  viewHashes,
  type ItemKind,
} from "./itemLink";
import { Button } from "./components/ui/primitives";
import { setHelpHidden } from "./sessionGuide";

export { longHolds } from "./boardFilters";

type Data = Record<string, Row[]>;
const localConnectedKey = "pocketcontext.crew.local_connected";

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
    /* Optional storage */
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
  newAgent,
  openItem,
  openReview,
  invalidAssignment,
  connection,
  copyEndpoint,
  connectedAppsCount,
  refreshConnectedApps,
}: {
  data: Data;
  archived: Data;
  pending: Row[];
  ready: boolean;
  busy: boolean;
  seeding?: boolean;
  seed: () => void;
  starterCrewBanner: ReactNode;
  newAgent: () => void;
  openItem: (kind: ItemKind, row: Row, source?: ListSource) => void;
  openReview: (review: Row) => void;
  invalidAssignment: (task: Row) => boolean;
  connection: ConnectionState;
  copyEndpoint: ReactNode;
  connectedAppsCount: number | null;
  refreshConnectedApps: () => Promise<number | null>;
}) {
  const guideRow = useHelpShown(helpIds.homeGuideRow);
  const getStarted = useHelpShown(helpIds.homeGetStarted);
  const [localDone, setLocalDone] = useState(() => stored(localConnectedKey));
  const [checkingApps, setCheckingApps] = useState(false);

  useEffect(() => {
    if (connection.kind === "mcp" && connectedAppsCount === null) {
      void refreshConnectedApps();
    }
  }, [connection.kind, connectedAppsCount, refreshConnectedApps]);

  if (!ready) return null;

  const allTasks = [...data.tasks, ...archived.tasks];
  const activeAgents = data.agents.filter((a) => !a.archived);
  const agentSeen =
    allTasks.some((x) => val(x, "created_by_agent")) || data.reviews.length > 0;
  const isConnected =
    connection.kind === "mcp"
      ? (connectedAppsCount ?? 0) > 0 || agentSeen
      : connection.kind === "local"
        ? localDone || agentSeen
        : agentSeen;

  const firstAgent = activeAgents[0];

  const steps: { title: string; done: boolean; body: ReactNode }[] = [
    {
      title: t("Connect your AI app"),
      done: isConnected,
      body: (
        <div className="space-y-3 mt-2">
          <ConnectionPending connection={connection} />
          {connection.kind === "mcp" && (
            <>
              <p className="text-sm text-[var(--pc-text-muted)] m-0">
                {t(
                  "Copy this address once into Claude, ChatGPT, Gemini or another AI app, then approve the connection. Crew detects it automatically.",
                )}
              </p>
              <div className="crew-connect-address flex items-center justify-between gap-2.5 rounded-lg px-3 py-2">
                <code className="flex-1 min-w-0 break-all text-xs font-mono">
                  {connection.url}
                </code>
                {copyEndpoint}
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={checkingApps}
                  onClick={() => {
                    setCheckingApps(true);
                    void refreshConnectedApps().finally(() =>
                      setCheckingApps(false),
                    );
                  }}
                >
                  <RefreshCw
                    size={14}
                    className={checkingApps ? "animate-spin" : undefined}
                  />
                  {t("Check connection")}
                </Button>
                <a
                  href={viewHashes.connect}
                  className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
                >
                  {t("See full setup")}
                </a>
              </div>
            </>
          )}
          {connection.kind === "local" && (
            <>
              <p className="text-sm text-[var(--pc-text-muted)] m-0">
                {t(
                  "Run this once in your Crew folder to connect Claude Code, Codex or Antigravity on this computer.",
                )}
              </p>
              <div className="rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-2">
                <code className="text-xs font-mono">{skillCommand}</code>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    remember(localConnectedKey);
                    setLocalDone(true);
                  }}
                >
                  {t("I've connected it")}
                </Button>
                <a
                  href={viewHashes.connect}
                  className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
                >
                  {t("See full setup")}
                </a>
              </div>
            </>
          )}
        </div>
      ),
    },
    {
      title: t("Create your first agent"),
      done: activeAgents.length > 0,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "An agent is a role with an identity saved in Crew. Create one of your own or start with five ready-made roles.",
            )}
          </p>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button variant="primary" size="sm" onClick={newAgent}>
              <Plus size={14} aria-hidden="true" />
              {t("New agent")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              aria-busy={seeding || undefined}
              onClick={seed}
            >
              {seeding ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {t("Set up starter crew")}
            </Button>
          </div>
        </div>
      ),
    },
    {
      title: t("Talk to your agent in chat"),
      done: agentSeen,
      body: firstAgent && (
        <div className="space-y-3 mt-2">
          <UseInChat
            name={val(firstAgent, "name")}
            connected={isConnected}
            compact
          />
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void setHelpHidden(helpIds.homeGetStarted, true).catch(
                  () => undefined,
                )
              }
            >
              {t("Got it, hide this guide")}
            </Button>
          </div>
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

      {/* Onboarding stepper card (shown right up top until done or dismissed) */}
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

      {/* Summary stat cards */}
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

      {/* Agents list */}
      {agents.length > 0 && (
        <section className="space-y-3" aria-label={t("Agents")}>
          <h2 className="text-base font-semibold tracking-tight m-0">
            {t("Agents")}
          </h2>
          <ul className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden">
            {agents.map((agent) => (
              <AgentRow
                key={agent.id}
                agent={agent}
                agents={data.agents}
                status={agentStatus(agent, open)}
                openItem={openItem}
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

function AgentRow({
  agent,
  agents,
  status,
  openItem,
}: {
  agent: Row;
  agents: Row[];
  status: string;
  openItem: (kind: ItemKind, row: Row, source?: ListSource) => void;
}) {
  const name = val(agent, "name");
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const open = () => openItem("agent", agent, "home:agents");
  const showTasks = () => {
    location.hash = boardAgentHash(agent.id);
  };
  const auto = agent.webhook_active === true;

  return (
    <li className="flex items-center gap-2 px-4 py-3 hover:bg-[var(--pc-surface-subtle)]/50 transition-colors">
      <button
        type="button"
        onClick={open}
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
            {auto && (
              <span className="pc-chip pc-chip--accent">{t("Auto")}</span>
            )}
            <small className="text-xs text-[var(--pc-text-muted)]">
              {status}
            </small>
          </span>
        </span>
      </button>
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
        <MoreHorizontal size={16} />
      </Button>
      {menu && (
        <PopoverMenu
          label={name}
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: t("Open agent"), icon: icons.agent, onSelect: open },
            { label: t("Show tasks"), icon: icons.tasks, onSelect: showTasks },
          ]}
        />
      )}
    </li>
  );
}
