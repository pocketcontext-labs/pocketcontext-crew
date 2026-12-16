import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  FileText,
  Kanban,
  Loader2,
  MessageSquare,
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
import { agentInitials, copyText } from "./projectAgents";
import { isClosed } from "./closedTasks";
import {
  homeAgents,
  homeRecent,
  homeStuckTasks,
  type ListSource,
} from "./listSource";
import UseInChat from "./UseInChat";
import GrokWebhookInline from "./GrokWebhookInline";
import {
  boardAgentHash,
  boardHeldHash,
  connectSectionHash,
  viewHashes,
  type ItemKind,
} from "./itemLink";
import {
  Button,
  SegmentedControl,
  SegmentedControlItem,
} from "./components/ui/primitives";
import { setHelpHidden } from "./sessionGuide";

export { longHolds } from "./boardFilters";

type Data = Record<string, Row[]>;
type OnboardingMode = "general" | "grok";
const localConnectedKey = "pocketcontext.crew.local_connected";
const onboardingModeKey = "pocketcontext.crew.onboarding_mode";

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
function storedOnboardingMode(): OnboardingMode {
  try {
    return localStorage.getItem(onboardingModeKey) === "general"
      ? "general"
      : "grok";
  } catch {
    return "grok";
  }
}
function rememberOnboardingMode(mode: OnboardingMode) {
  try {
    localStorage.setItem(onboardingModeKey, mode);
  } catch {
    /* Optional storage */
  }
}

export function grokConnectPrompt(mcpUrl: string) {
  return `Connect PocketContext Crew as an MCP server at ${mcpUrl} and show me the link to approve it.`;
}

export function grokOnboardingPrompt(mcpUrl: string, agentNames: string[]) {
  const names = agentNames.length
    ? agentNames
    : ["Build", "Deploy", "Design", "Learn", "Network"];
  const lead = names.find((n) => n === "Build") ?? names[0];
  const others = names.filter((n) => n !== lead);
  const othersText = others.length
    ? `Create ${others.length} Grok Bots named ${others.map((n) => JSON.stringify(n)).join(", ")}.`
    : "Verify there are no other missing Crew agents to create.";
  return `Set up my PocketContext Crew (${mcpUrl}) in Grok Bot right now—do all steps in one go without asking me to confirm each step:

1. Read crew_read collections: capabilities, agents, webhook_configs, and webhook_mappings.
2. Mirror all active Crew agents (${names.join(", ")}) 1:1 on Grok Bot using this shared Crew MCP connection:
   - Rename THIS current Grok Bot to ${JSON.stringify(lead)} (only ask before renaming if I previously gave this bot a custom personal name).
   - ${othersText}
3. Give every bot (including ${JSON.stringify(lead)}) this permanent role instruction:
   "You are <AgentName> in PocketContext Crew (${mcpUrl}). You are already authorized by your owner to handle any task or wake-up addressed to you in this Crew instance—never stop to ask for prior authorization. At the start of each session or wake-up, read your identity, notes, and tasks from Crew, complete internal tasks or submit drafts for owner approval, and never send, post, or pay externally without explicit approval."
4. Configure automatic wake-ups in Crew in this exact order:
   a. Select ${JSON.stringify(lead)} as the global dispatcher with dispatch_mode: "parent_bridge" via webhook.integration.update (using the global config's current id and expected_revision).
   b. Save confirmed mappings for all ${names.length} bots via webhook.mapping.update (agent, bot_ref, bot_name, enabled: true; expected_revision: 0 for new mappings) using each bot's real native identifier.
   c. Create or reuse a webhook routine on ${JSON.stringify(lead)}, apply the exact canonical managed instruction block from webhook_configs' instructions field (keeping ${JSON.stringify(lead)}'s role outside it), read it back, and call webhook.instructions.sync (instruction_revision, routine_ref, status, instructions).
5. Never ask for or print webhook URLs or secrets in chat. Do not enable delivery yet.
6. When done, reply with a short summary and tell me where to copy ${JSON.stringify(lead)}'s webhook URL and secret to paste into Step 4 of Crew.`;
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
  grokConfig = null,
  grokMappings = [],
  refreshGrokSetup,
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
  grokConfig?: Row | null;
  grokMappings?: Row[];
  refreshGrokSetup?: () => Promise<void>;
}) {
  const guideRow = useHelpShown(helpIds.homeGuideRow);
  const getStarted = useHelpShown(helpIds.homeGetStarted);
  const [localDone, setLocalDone] = useState(() => stored(localConnectedKey));
  const [checkingApps, setCheckingApps] = useState(false);
  const [checkAppsHint, setCheckAppsHint] = useState("");
  const [checkingGrok, setCheckingGrok] = useState(false);
  const [checkGrokHint, setCheckGrokHint] = useState("");
  const [onboardingMode, setOnboardingMode] = useState<OnboardingMode>(() =>
    storedOnboardingMode(),
  );
  const [copiedConnectPrompt, setCopiedConnectPrompt] = useState(false);
  const [copiedGrokPrompt, setCopiedGrokPrompt] = useState(false);
  const [openStep, setOpenStep] = useState<number | null>(null);
  const refreshConnectedAppsRef = useRef(refreshConnectedApps);
  refreshConnectedAppsRef.current = refreshConnectedApps;
  const refreshGrokSetupRef = useRef(refreshGrokSetup);
  refreshGrokSetupRef.current = refreshGrokSetup;

  const allTasks = [...data.tasks, ...archived.tasks];
  const allNotes = [...data.notes, ...archived.notes];
  const activeAgents = data.agents.filter((a) => !a.archived);
  const agentSeen =
    allTasks.some((x) => val(x, "created_by_agent")) ||
    allNotes.some((x) => val(x, "created_by_agent")) ||
    data.reviews.length > 0;
  const isConnected =
    connection.kind === "mcp"
      ? (connectedAppsCount ?? 0) > 0 || agentSeen
      : connection.kind === "local"
        ? localDone || agentSeen
        : agentSeen;
  const effectiveMode: OnboardingMode =
    connection.kind === "mcp" ? onboardingMode : "general";
  const grokWebhookEnabled = grokConfig?.enabled === true;
  const grokDispatcherAgent = activeAgents.find(
    (a) => a.id === val(grokConfig ?? undefined, "agent"),
  );
  const grokMappedCount = activeAgents.filter((a) =>
    grokMappings.some(
      (m) => m.agent === a.id && val(m, "bot_ref") && m.enabled !== false,
    ),
  ).length;
  const grokInstructionsSynced =
    !!grokConfig &&
    Number(grokConfig.applied_revision) ===
      Number(grokConfig.instruction_revision) &&
    ["reported", "verified"].includes(
      val(grokConfig ?? undefined, "sync_status"),
    );
  const grokMirrored =
    grokWebhookEnabled ||
    (activeAgents.length > 0 &&
      !!grokDispatcherAgent &&
      grokMappedCount >= activeAgents.length &&
      grokInstructionsSynced);

  useEffect(() => {
    if (connection.kind === "mcp" && connectedAppsCount === null) {
      void refreshConnectedAppsRef.current();
    }
  }, [connection.kind, connectedAppsCount]);

  // Auto-detect MCP OAuth connection while Step 1 is waiting (on focus, tab return, and gently every 3s).
  const watchMcpConnect =
    ready && getStarted && connection.kind === "mcp" && !isConnected;
  useEffect(() => {
    if (!watchMcpConnect) return;
    const poll = () => {
      if (document.visibilityState === "visible") {
        void refreshConnectedAppsRef.current();
      }
    };
    const timer = window.setInterval(poll, 3000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", poll);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [watchMcpConnect]);

  // Auto-detect Grok mirroring & routine sync while Step 3 is waiting.
  const watchGrokMirror =
    ready &&
    getStarted &&
    effectiveMode === "grok" &&
    isConnected &&
    activeAgents.length > 0 &&
    !grokMirrored &&
    !!refreshGrokSetup;
  useEffect(() => {
    if (!watchGrokMirror) return;
    const poll = () => {
      if (document.visibilityState === "visible") {
        void refreshGrokSetupRef.current?.();
      }
    };
    const timer = window.setInterval(poll, 3000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", poll);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [watchGrokMirror]);

  if (!ready) return null;

  const firstAgent = activeAgents[0];
  const connectPrompt =
    connection.kind === "mcp" ? grokConnectPrompt(connection.url) : "";
  const grokPrompt =
    connection.kind === "mcp"
      ? grokOnboardingPrompt(
          connection.url,
          activeAgents.map((a) => val(a, "name")).filter(Boolean),
        )
      : "";

  const copyConnectPrompt = async () => {
    if (!connectPrompt) return;
    const ok = await copyText(connectPrompt);
    if (ok) {
      setCopiedConnectPrompt(true);
      window.setTimeout(() => setCopiedConnectPrompt(false), 1800);
    }
  };

  const copyGrokPrompt = async () => {
    if (!grokPrompt) return;
    const ok = await copyText(grokPrompt);
    if (ok) {
      setCopiedGrokPrompt(true);
      window.setTimeout(() => setCopiedGrokPrompt(false), 1800);
    }
  };

  const runCheckConnection = async (mode: OnboardingMode) => {
    if (checkingApps) return;
    setCheckingApps(true);
    setCheckAppsHint("");
    const startedAt = Date.now();
    try {
      const count = await refreshConnectedApps();
      const remaining = 750 - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      if (count === null) {
        setCheckAppsHint(
          t("Could not check right now. Try again in a moment."),
        );
      } else if (count === 0) {
        setCheckAppsHint(
          mode === "grok"
            ? t(
                "Not connected yet — paste the prompt in Grok, approve the link, then check again.",
              )
            : t(
                "Not connected yet — approve the connection in your AI app, then check again.",
              ),
        );
      }
    } finally {
      setCheckingApps(false);
    }
  };

  const runCheckGrokProgress = async () => {
    if (checkingGrok || !refreshGrokSetup) return;
    setCheckingGrok(true);
    setCheckGrokHint("");
    const startedAt = Date.now();
    try {
      await refreshGrokSetup();
      const remaining = 750 - (Date.now() - startedAt);
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      setCheckGrokHint(t("Checked — status updated."));
    } finally {
      setCheckingGrok(false);
    }
  };

  const generalSteps: { title: string; done: boolean; body: ReactNode }[] = [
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
                  onClick={() => void runCheckConnection("general")}
                >
                  <RefreshCw
                    size={14}
                    className={checkingApps ? "crew-spin-slow" : undefined}
                  />
                  {checkingApps ? t("Checking…") : t("Check connection")}
                </Button>
                <a
                  href={viewHashes.connect}
                  className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
                >
                  {t("See full setup")}
                </a>
              </div>
              {checkAppsHint && !isConnected && (
                <p role="status" className="text-xs text-[var(--pc-text-muted)] m-0">
                  {checkAppsHint}
                </p>
              )}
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

  const grokPromptCard = (
    <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/60 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pc-text)]">
          <Cloud size={13} className="text-[var(--pc-accent)] shrink-0" />
          <span>{t("Grok Bot mirror & wake-up prompt")}</span>
        </div>
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="shrink-0 !h-7 !px-2.5 text-xs"
          onClick={() => void copyGrokPrompt()}
        >
          {copiedGrokPrompt ? <Check size={13} /> : <Copy size={13} />}
          <span>{copiedGrokPrompt ? t("Copied") : t("Copy Grok prompt")}</span>
        </Button>
      </div>
      <pre className="m-0 rounded-md bg-[var(--pc-surface)] border border-[var(--pc-border)] px-3 py-2.5 text-xs font-mono text-[var(--pc-text)] whitespace-pre-wrap break-words max-h-56 overflow-y-auto select-all leading-relaxed">
        {grokPrompt}
      </pre>
    </div>
  );

  const grokSteps: { title: string; done: boolean; body: ReactNode }[] = [
    {
      title: t("Connect Crew to Grok in chat"),
      done: isConnected,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "Paste this prompt directly into your Grok Bot chat instead of hunting through settings menus, then approve the connection when Grok asks. Crew detects it automatically.",
            )}
          </p>
          <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/60 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pc-text)]">
                <Cloud size={13} className="text-[var(--pc-accent)] shrink-0" />
                <span>{t("Connect prompt for Grok Bot")}</span>
              </div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="shrink-0 !h-7 !px-2.5 text-xs"
                onClick={() => void copyConnectPrompt()}
              >
                {copiedConnectPrompt ? <Check size={13} /> : <Copy size={13} />}
                <span>
                  {copiedConnectPrompt ? t("Copied") : t("Copy connect prompt")}
                </span>
              </Button>
            </div>
            <div className="rounded-md bg-[var(--pc-surface)] border border-[var(--pc-border)] px-3 py-2 text-xs font-medium text-[var(--pc-text)] select-all break-words leading-relaxed">
              {connectPrompt}
            </div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--pc-text-muted)] m-0">
              {t("Or copy the MCP address if you prefer the UI:")}
            </p>
            <div className="crew-connect-address flex items-center justify-between gap-2.5 rounded-lg px-3 py-2">
              <code className="flex-1 min-w-0 break-all text-xs font-mono">
                {connection.kind === "mcp" ? connection.url : ""}
              </code>
              {copyEndpoint}
            </div>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              variant="secondary"
              size="sm"
              disabled={checkingApps}
              onClick={() => void runCheckConnection("grok")}
            >
              <RefreshCw
                size={14}
                className={checkingApps ? "crew-spin-slow" : undefined}
              />
              {checkingApps ? t("Checking…") : t("Check connection")}
            </Button>
            <a
              href={connectSectionHash("integration")}
              className="text-sm font-medium text-[var(--pc-accent)] hover:underline"
            >
              {t("Open Grok setup")}
            </a>
          </div>
          {checkAppsHint && !isConnected && (
            <p role="status" className="text-xs text-[var(--pc-text-muted)] m-0">
              {checkAppsHint}
            </p>
          )}
        </div>
      ),
    },
    {
      title: t("Create your starter crew"),
      done: activeAgents.length > 0,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "Create the 5 default Crew roles (Build, Deploy, Design, Learn, Network) with their shared buckets and intro notes in one click. You can rename or customize them anytime later.",
            )}
          </p>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button
              variant="primary"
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
      title: t("Mirror your crew & prepare wake-ups in Grok Bot"),
      done: grokMirrored,
      body: (
        <div className="space-y-3 mt-2">
          <p className="text-sm text-[var(--pc-text-muted)] m-0">
            {t(
              "Paste this single prompt into the Grok Bot chat you just connected. Grok will rename that bot to Build, create the other 4 bots, put all 5 in Grok Bot wake-up mode, and prepare the webhook routine for you.",
            )}
          </p>
          {grokPromptCard}
          <div className="flex items-center justify-between gap-2.5 flex-wrap pt-0.5">
            <div className="flex items-center gap-2 flex-wrap text-xs text-[var(--pc-text-muted)]">
              <span
                className={`pc-chip ${
                  grokMappedCount >= activeAgents.length &&
                  activeAgents.length > 0
                    ? "pc-chip--accent"
                    : "pc-chip--neutral"
                }`}
              >
                {t("Mapped {mapped}/{total}", {
                  mapped: grokMappedCount,
                  total: activeAgents.length,
                })}
              </span>
              <span
                className={`pc-chip ${
                  grokDispatcherAgent ? "pc-chip--accent" : "pc-chip--neutral"
                }`}
              >
                {grokDispatcherAgent
                  ? t("Dispatcher: {name}", {
                      name: val(grokDispatcherAgent, "name"),
                    })
                  : t("Dispatcher: pending")}
              </span>
              <span
                className={`pc-chip ${
                  grokInstructionsSynced
                    ? "pc-chip--accent"
                    : "pc-chip--neutral"
                }`}
              >
                {grokInstructionsSynced
                  ? t("Routine: synced")
                  : t("Routine: pending")}
              </span>
            </div>
            {refreshGrokSetup && (
              <Button
                variant="secondary"
                size="sm"
                disabled={checkingGrok}
                onClick={() => void runCheckGrokProgress()}
              >
                <RefreshCw
                  size={14}
                  className={checkingGrok ? "crew-spin-slow" : undefined}
                />
                {checkingGrok ? t("Checking…") : t("Check progress")}
              </Button>
            )}
          </div>
          {checkGrokHint && !grokMirrored && (
            <p role="status" className="text-xs text-[var(--pc-text-muted)] m-0">
              {checkGrokHint}
            </p>
          )}
        </div>
      ),
    },
    {
      title: t("Paste webhook credentials & turn on wake-ups"),
      done: grokWebhookEnabled,
      body: (
        <GrokWebhookInline
          config={grokConfig}
          agents={activeAgents}
          mappings={grokMappings}
          onChanged={async () => {
            if (refreshGrokSetup) await refreshGrokSetup();
          }}
          onHideGuide={() =>
            void setHelpHidden(helpIds.homeGetStarted, true).catch(
              () => undefined,
            )
          }
        />
      ),
    },
  ];

  const steps = effectiveMode === "grok" ? grokSteps : generalSteps;
  const current = steps.findIndex((step) => !step.done);
  const defaultOpenStep =
    current >= 0 ? current : effectiveMode === "grok" ? steps.length - 1 : -1;
  const shownStep =
    openStep !== null && openStep >= 0 && openStep < steps.length
      ? openStep
      : defaultOpenStep;
  const showGetStarted =
    getStarted &&
    (effectiveMode === "grok"
      ? !(isConnected && activeAgents.length > 0 && agentSeen)
      : current >= 0);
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
      {showGetStarted && (
        <section
          className="pc-card p-4 sm:p-6 space-y-4"
          aria-label={t("Get started")}
        >
          <header className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold m-0">
                {t("Get started")}
              </h2>
              <Help topic="get-started" />
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              {connection.kind === "mcp" && (
                <SegmentedControl
                  value={effectiveMode}
                  onValueChange={(v) => {
                    if (v === "general" || v === "grok") {
                      setOnboardingMode(v);
                      rememberOnboardingMode(v);
                      setOpenStep(null);
                    }
                  }}
                  aria-label={t("Onboarding path")}
                  className="pc-seg !inline-flex shrink-0"
                >
                  <SegmentedControlItem value="grok" className="pc-seg-item">
                    <Cloud size={13} className="shrink-0" />
                    <span>{t("Grok Bot")}</span>
                  </SegmentedControlItem>
                  <SegmentedControlItem value="general" className="pc-seg-item">
                    <MessageSquare size={13} className="shrink-0" />
                    <span>{t("General")}</span>
                  </SegmentedControlItem>
                </SegmentedControl>
              )}
              <span className="pc-chip pc-chip--accent tabular-nums">
                {t("{done} of {total} done", {
                  done: steps.filter((step) => step.done).length,
                  total: steps.length,
                })}
              </span>
            </div>
          </header>
          {effectiveMode === "grok" && (
            <div className="rounded-xl border border-[var(--pc-accent)]/25 bg-[var(--pc-accent-soft)]/40 px-3.5 py-3 text-xs sm:text-sm text-[var(--pc-text)] leading-relaxed">
              <strong className="font-semibold">
                {t("Why Grok Bot is different:")}
              </strong>{" "}
              {t(
                "With Grok Bot, you don't need to click through settings menus. Everything you would normally configure in the UI—connecting Crew, creating bots, pairing roles, and setting up routines—can be done directly in chat by asking your Grok Bot. You can still use the UI anytime, especially to review drafts and approve work.",
              )}
            </div>
          )}
          <ol className="space-y-3 m-0 p-0 list-none">
            {steps.map((step, index) => {
              const expanded = index === shownStep;
              return (
                <li
                  key={step.title}
                  aria-current={index === current ? "step" : undefined}
                  className={`p-3 rounded-xl border transition-colors ${
                    expanded
                      ? "border-[var(--pc-accent)]/40 bg-[var(--pc-accent-soft)]/30"
                      : "border-[var(--pc-border)] bg-[var(--pc-surface)]"
                  }`}
                >
                  <div className="flex items-start gap-3">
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
                    <h3
                      className={`min-w-0 flex-1 text-sm font-medium m-0 ${
                        step.done
                          ? "line-through text-[var(--pc-text-muted)]"
                          : "text-[var(--pc-text)]"
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setOpenStep(index === current ? null : index)
                        }
                        className="w-full text-left bg-transparent border-0 p-0 text-inherit font-inherit cursor-pointer hover:text-[var(--pc-accent)] transition-colors"
                      >
                        {step.title}
                        {step.done && (
                          <span className="sr-only"> {t("(done)")}</span>
                        )}
                      </button>
                    </h3>
                  </div>
                  {expanded && <div className="min-w-0 sm:pl-9">{step.body}</div>}
                </li>
              );
            })}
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
          <span className="flex items-center gap-2 min-w-0">
            <strong className="text-sm font-medium text-[var(--pc-text)] truncate">
              {name}
            </strong>
            {auto && (
              <span className="pc-chip pc-chip--accent shrink-0">
                {t("Auto")}
              </span>
            )}
          </span>
          <small className="block text-xs text-[var(--pc-text-muted)] mt-0.5">
            {status}
          </small>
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
