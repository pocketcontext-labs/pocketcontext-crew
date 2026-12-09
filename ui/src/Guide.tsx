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
    title: t("You create a task"),
    detail: t("Describe the work on the Tasks board and assign an agent."),
  },
  {
    title: t("An agent drafts it"),
    detail: t(
      "A connected agent does the work and sends a draft for approval.",
    ),
  },
  {
    title: t("You approve"),
    detail: t(
      "Read the exact draft, then approve it, ask for changes or reject it.",
    ),
  },
  {
    title: t("The result is saved as a note"),
    detail: t("You or the agent keep what's worth remembering as a note."),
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

      <section
        className="pc-card p-5 sm:p-6 space-y-3"
        aria-labelledby="guide-sessions"
      >
        <h2 id="guide-sessions" className="text-base font-semibold m-0">
          {t("Project agents and coding sessions")}
        </h2>
        <ul className="space-y-2.5 text-sm text-[var(--pc-text-muted)] m-0 pl-5 list-disc">
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("One agent per project.")}
            </strong>{" "}
            {t(
              "Create an agent and name it after the project. You can start it in a connected chat.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Its queue is its Ready tasks.")}
            </strong>{" "}
            {t(
              "Assign tasks to it and set them Ready; those are what its sessions work on.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Start a session from its card.")}
            </strong>{" "}
            {t(
              "Copy the instructions from the agent card and paste them into a chat connected to Crew. Open the card menu to see the steps again.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("Its instructions are saved in Crew.")}
            </strong>{" "}
            {t(
              "Open Show full instructions to edit them by hand, see their history or restore the default. To change more than a line, use Rewrite with an agent: it copies a prompt for an agent conversation that saves only after you approve.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("A session claims one task for 2 hours.")}
            </strong>{" "}
            {t(
              "It renews the claim while it works, and a second session can't take the same task.",
            )}
          </li>
          <li>
            <strong className="text-[var(--pc-text)]">
              {t("An expired claim can be released.")}
            </strong>{" "}
            {t(
              "If a session stops, its task shows Claim expired. Open it and use Release claim to put it back in To do.",
            )}
          </li>
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="guide-pages">
        <h2 id="guide-pages" className="text-base font-semibold m-0">
          {t("Pages")}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
      </section>

      <section className="space-y-3" aria-labelledby="guide-words">
        <h2 id="guide-words" className="text-base font-semibold m-0">
          {t("Words Crew uses")}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {glossaryTopics.map((item) => (
            <Entry key={item} topic={item} current={topic} />
          ))}
        </div>
      </section>
    </div>
  );
}
