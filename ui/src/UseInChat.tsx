import { useState } from "react";
import { Check, Copy, MessageSquare, Sparkles } from "lucide-react";
import { t } from "./i18n";
import { copyText } from "./projectAgents";
import { viewHashes } from "./itemLink";
import { Button } from "./components/ui/primitives";

export function ephemeralPhrase(name: string) {
  return t("Work as {name}", { name });
}

export function permanentPhrase(name: string) {
  return t(
    "You are {name} in PocketContext Crew. At the start of each conversation, read your identity and tasks from Crew.",
    { name },
  );
}

export function agentStarterExamples() {
  return [
    {
      label: t("Research"),
      instructions: t(
        "You research topics, compare sources, and summarize what matters.\n\n- Check existing notes before starting.\n- Cite every important claim with its source and flag what is uncertain.\n- Save useful, lasting findings as notes in your bucket.\n- Submit summaries for approval when asked.",
      ),
    },
    {
      label: t("Content & posts"),
      instructions: t(
        "You draft posts, emails and announcements in our voice.\n\n- Confirm the audience, channel and goal before drafting.\n- Offer 2 clear options when the direction is open.\n- Save paste-ready text in the task draft and request approval.\n- Never publish or send anything yourself.",
      ),
    },
    {
      label: t("Sales & outreach"),
      instructions: t(
        "You prepare thoughtful outreach and follow-ups.\n\n- Read account notes and recent history first.\n- Pick one clear reason to reach out and one specific ask.\n- Keep messages short, human and direct.\n- Put drafts up for approval; never send messages yourself.",
      ),
    },
    {
      label: t("Product & code"),
      instructions: t(
        "You plan and implement product and code changes.\n\n- Read the task, comments, attachments and repository guidelines first.\n- Propose a short plan before making big changes.\n- Run the required tests and record what changed on the task.\n- Ask for explicit confirmation before pushing, releasing or deploying.",
      ),
    },
  ];
}

function PhraseRow({
  icon,
  title,
  hint,
  phrase,
}: {
  icon: "new" | "permanent";
  title: string;
  hint: string;
  phrase: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await copyText(phrase);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };
  return (
    <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/60 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pc-text)]">
            {icon === "new" ? (
              <MessageSquare size={13} className="text-[var(--pc-accent)] shrink-0" />
            ) : (
              <Sparkles size={13} className="text-[var(--pc-accent)] shrink-0" />
            )}
            <span>{title}</span>
          </div>
          <p className="text-[11px] text-[var(--pc-text-muted)] mt-0.5 mb-0 leading-relaxed">
            {hint}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0 !h-7 !px-2 text-xs"
          onClick={() => void copy()}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? t("Copied") : t("Copy")}</span>
        </Button>
      </div>
      <div className="rounded-md bg-[var(--pc-surface)] border border-[var(--pc-border)] px-2.5 py-2 text-xs font-medium text-[var(--pc-text)] select-all break-words">
        {phrase}
      </div>
    </div>
  );
}

/**
 * Plain-language guide showing how to activate a Crew agent in a connected AI
 * chat without ever copying its full instructions out of Crew.
 */
export default function UseInChat({
  name,
  connected,
  compact = false,
}: {
  name: string;
  /** True when at least one MCP app is connected, false when known disconnected, undefined when unknown/local. */
  connected?: boolean;
  compact?: boolean;
}) {
  const displayName = name.trim() || "Learn";
  return (
    <section
      className={compact ? "space-y-2.5" : "space-y-3"}
      aria-label={t("Use in chat")}
    >
      <div>
        <h3 className="text-sm font-semibold text-[var(--pc-text)] m-0">
          {t("Use {name} in a chat", { name: displayName })}
        </h3>
        <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0 leading-relaxed">
          {t(
            "You never need to copy these instructions. Once your AI app is connected to Crew, it reads them directly.",
          )}
        </p>
      </div>

      {connected === false && (
        <div className="rounded-lg border border-[var(--pc-accent)]/35 bg-[var(--pc-accent-soft)]/40 px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs text-[var(--pc-text)] m-0">
            {t("Connect your AI app to Crew first so it can read this agent.")}
          </p>
          <a
            href={viewHashes.connect}
            className="text-xs font-semibold text-[var(--pc-accent)] hover:underline shrink-0"
          >
            {t("Connect an AI app")}
          </a>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5">
        <PhraseRow
          icon="new"
          title={t("In a new chat")}
          hint={t(
            "For temporary chats (ChatGPT, Claude, Gemini). Just say this whenever you start a new chat:",
          )}
          phrase={ephemeralPhrase(displayName)}
        />
        <PhraseRow
          icon="permanent"
          title={t("In a permanent chat, Project or Bot")}
          hint={t(
            "For Claude Projects, Gemini Gems, Custom GPTs or bots. Set this once in its setup — updates you save in Crew take effect automatically:",
          )}
          phrase={permanentPhrase(displayName)}
        />
      </div>
    </section>
  );
}
