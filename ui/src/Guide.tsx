import { useContext, useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { HelpModeContext } from "./Help";
import {
  glossaryTopics,
  guideAnchor,
  guideTopicFromHash,
  helpContent,
  pageTopics,
  textFor,
  type HelpMode,
  type HelpPageTopic,
  type HelpTopic,
} from "./helpContent";
import { t } from "./i18n";
import { viewHashes, type View } from "./itemLink";

const pageViews: Record<HelpPageTopic, View> = {
  home: "home",
  board: "board",
  memory: "memory",
  approvals: "reviews",
  shared: "shared",
  agents: "agents",
  archive: "archive",
  connect: "connect",
  search: "search",
};

const flow = (): { title: string; detail: string }[] => [
  {
    title: t("Connect once"),
    detail: t(
      "Add Crew’s MCP address to Claude, Codex, Antigravity, ChatGPT, or Grok.",
    ),
  },
  {
    title: t("Assign a Ready task"),
    detail: t(
      "Describe the work on the Tasks board, assign an agent, and mark it Ready.",
    ),
  },
  {
    title: t("Your agent works"),
    detail: t(
      "Either talk to it in chat, let Local Watcher wake your computer, or let Grok wake your bot.",
    ),
  },
  {
    title: t("Approve & remember"),
    detail: t(
      "Review the draft, approve or ask for changes, and keep learnings in Notes.",
    ),
  },
];

const connectFirst = (mode: HelpMode): string =>
  ({
    mcp: t(
      "Add this Crew's address to your agent platform from Connect an agent.",
    ),
    local: t(
      "Install the skill for your coding agent from Connect an agent. This Crew has no domain, so there is no address to add.",
    ),
    other: t("Connect an agent shows the steps for this Crew."),
  })[mode];

function Entry({
  topic,
  current,
  children,
}: {
  topic: HelpTopic;
  current: HelpTopic | null;
  children?: ReactNode;
}) {
  const mode = useContext(HelpModeContext);
  const entry = helpContent[topic];
  return (
    <div
      id={guideAnchor(topic)}
      className={`pc-card p-4 space-y-1.5 transition-colors ${
        topic === current
          ? "current border-[var(--pc-accent)] bg-[var(--pc-accent-soft)]/35"
          : ""
      }`}
    >
      <h3 className="text-sm font-semibold text-[var(--pc-text)] m-0">
        {entry.name}
      </h3>
      <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0 leading-relaxed">
        {textFor(entry.what, mode)}
      </p>
      <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] m-0 leading-relaxed">
        {textFor(entry.action, mode)}
      </p>
      {children}
    </div>
  );
}

export default function Guide() {
  const mode = useContext(HelpModeContext);
  const [topic, setTopic] = useState(() => guideTopicFromHash(location.hash));
  useEffect(() => {
    const receive = () => setTopic(guideTopicFromHash(location.hash));
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);
  useEffect(() => {
    const target = topic
      ? document.getElementById(guideAnchor(topic))
      : document.querySelector(".crew-app");
    target?.scrollIntoView?.({ block: "start" });
  }, [topic]);

  const openPages = Boolean(
    topic && (pageTopics as readonly string[]).includes(topic),
  );
  const openGlossary = Boolean(
    topic && (glossaryTopics as readonly string[]).includes(topic),
  );

  return (
    <div className="space-y-6">
      <section className="pc-card p-5 sm:p-6 space-y-4" aria-labelledby="guide-how">
        <h2 id="guide-how" className="text-base font-semibold m-0">
          {t("How Crew works")}
        </h2>
        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 m-0 p-0 list-none">
          {flow().map((step, index) => (
            <li
              key={step.title}
              className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/50 p-3.5 space-y-1.5"
            >
              <span
                aria-hidden="true"
                className="w-6 h-6 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-xs font-bold grid place-items-center"
              >
                {index + 1}
              </span>
              <strong className="block text-sm font-semibold text-[var(--pc-text)]">
                {step.title}
              </strong>
              <span className="block text-xs text-[var(--pc-text-muted)] leading-relaxed">
                {step.detail}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="pc-card p-5 sm:p-6 space-y-3"
        aria-labelledby="guide-modes"
      >
        <h2 id="guide-modes" className="text-base font-semibold m-0">
          {t("Three ways to run your agents")}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3.5 space-y-1">
            <strong className="block text-sm font-semibold text-[var(--pc-text)]">
              {t("1. Manual in chat")}
            </strong>
            <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
              {t(
                "Zero extra setup after connecting MCP. Open any chat in Claude, ChatGPT, Codex, or Antigravity and say “Work as <Agent>”.",
              )}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3.5 space-y-1">
            <strong className="block text-sm font-semibold text-[var(--pc-text)]">
              {t("2. On your computer (Local Watcher)")}
            </strong>
            <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
              {t(
                "Keep one tiny command running on your Mac or Linux computer so Claude Code, Codex, or Antigravity wakes up automatically whenever a Ready task arrives.",
              )}
            </p>
          </div>
          <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/40 p-3.5 space-y-1">
            <strong className="block text-sm font-semibold text-[var(--pc-text)]">
              {t("3. In the cloud (Grok Bots)")}
            </strong>
            <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
              {t(
                "Connect one Grok dispatcher bot in 3 steps so your Grok team picks up Ready tasks in the cloud — even when your laptop is closed.",
              )}
            </p>
          </div>
        </div>
        <p className="text-xs text-[var(--pc-text-muted)] m-0">
          <a
            href={viewHashes.connect}
            className="font-medium text-[var(--pc-accent)] hover:underline inline-flex items-center gap-1"
          >
            {t("Set up connections and automatic wake-ups")}
            <ArrowUpRight size={13} />
          </a>
        </p>
      </section>

      <section className="pc-card p-5 sm:p-6 space-y-3" aria-labelledby="guide-know">
        <h2 id="guide-know" className="text-base font-semibold m-0">
          {t("Good to know")}
        </h2>
        <ul className="space-y-2.5 text-sm text-[var(--pc-text-muted)] m-0 pl-5 list-disc">
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Approving never sends or publishes anything.")}
            </strong>{" "}
            {t(
              "It records your decision. Anything outside Crew, you do yourself.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Crew doesn't run agents.")}
            </strong>{" "}
            {t(
              "They run on your own platform or computer; Crew holds their tasks and notes.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Agents must be connected first.")}
            </strong>{" "}
            {connectFirst(mode)}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("History is kept.")}
            </strong>{" "}
            {t(
              "Items are archived rather than deleted, and you can restore them.",
            )}
          </li>
        </ul>
      </section>

      <details
        open={openPages}
        className="pc-card p-4 sm:p-5 space-y-3"
      >
        <summary
          id="guide-pages"
          className="text-base font-semibold cursor-pointer select-none text-[var(--pc-text)]"
        >
          {t("Pages")} ({pageTopics.length})
        </summary>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
          {pageTopics.map((item) => (
            <Entry key={item} topic={item} current={topic}>
              <a
                href={viewHashes[pageViews[item]]}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--pc-accent)] hover:underline pt-1"
              >
                {t("Open {name}", { name: helpContent[item].name })}
                <ArrowUpRight size={13} />
              </a>
            </Entry>
          ))}
        </div>
      </details>

      <details
        open={openGlossary}
        className="pc-card p-4 sm:p-5 space-y-3"
      >
        <summary
          id="guide-words"
          className="text-base font-semibold cursor-pointer select-none text-[var(--pc-text)]"
        >
          {t("Words Crew uses")} ({glossaryTopics.length})
        </summary>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
          {glossaryTopics.map((item) => (
            <Entry key={item} topic={item} current={topic} />
          ))}
        </div>
      </details>
    </div>
  );
}
