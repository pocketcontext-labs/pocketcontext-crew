import { useState } from "react";
import { Cloud, Laptop, MessageSquare } from "lucide-react";
import AgentStartupSettings from "./AgentStartupSettings";
import {
  val,
  type ConnectionState,
  type Row,
  type WakeStatus,
} from "./crewApi";
import { t } from "./i18n";
import LocalWatcher from "./LocalWatcher";
import UseInChat from "./UseInChat";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "./components/ui/primitives";

type ModeTab = "chat" | "local" | "grok";

export function agentChannelStatus(
  agent: Row,
  wakeStatus: WakeStatus | null,
  grokMapped = false,
): {
  kind: "grok" | "grok_pending" | "local_live" | "manual";
  label: string;
} {
  if (agent.webhook_active === true) {
    return { kind: "grok", label: t("Grok bot") };
  }
  if (grokMapped) {
    return { kind: "grok_pending", label: t("Grok bot · Finish webhook") };
  }
  if (
    wakeStatus &&
    (wakeStatus.wildcard_subscribers > 0 ||
      wakeStatus.connected_topics.includes(agent.id))
  ) {
    return { kind: "local_live", label: t("Local watcher · Live") };
  }
  return { kind: "manual", label: t("Manual chat") };
}

export default function AgentActivation({
  agent,
  name,
  connection,
  wakeStatus,
  grokMapped = false,
  onConfigured,
}: {
  agent: Row;
  name: string;
  connection: ConnectionState;
  wakeStatus: WakeStatus | null;
  grokMapped?: boolean;
  onConfigured: (updated: Row) => void;
}) {
  const status = agentChannelStatus(agent, wakeStatus, grokMapped);
  const [tab, setTab] = useState<ModeTab>(
    status.kind === "grok" || status.kind === "grok_pending"
      ? "grok"
      : status.kind === "local_live"
        ? "local"
        : "chat",
  );
  const displayName = name || val(agent, "name");
  const mcpConnected = connection.kind === "mcp";

  return (
    <section
      className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)]/35 p-4 flex flex-col gap-4"
      aria-label={t("How {name} runs", { name: displayName })}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-[var(--pc-text)] m-0">
              {t("How {name} runs", { name: displayName })}
            </h3>
            <span
              className={`pc-chip shrink-0 ${
                status.kind === "manual" ? "pc-chip--neutral" : "pc-chip--accent"
              }`}
            >
              {status.label}
            </span>
          </div>
          <p className="text-xs text-[var(--pc-text-muted)] m-0">
            {status.kind === "grok"
              ? t("Woken automatically by Grok when a Ready task arrives.")
              : status.kind === "grok_pending"
                ? t(
                    "Mapped to your Grok Bot. Finish the webhook wizard in Connect an agent to turn on automatic wake-ups.",
                  )
                : status.kind === "local_live"
                  ? t(
                      "A local watcher on your computer is listening for Ready tasks.",
                    )
                  : t(
                      "Use this agent manually in any connected AI chat, or connect a watcher / Grok bot below.",
                    )}
          </p>
        </div>

        <SegmentedControl
          value={tab}
          onValueChange={(v) => {
            if (v === "chat" || v === "local" || v === "grok") setTab(v);
          }}
          className="pc-seg !grid grid-cols-3 w-full sm:!inline-flex sm:w-auto shrink-0"
        >
          <SegmentedControlItem value="chat" className="pc-seg-item">
            <MessageSquare size={12} className="shrink-0" />
            <span>{t("In chat")}</span>
          </SegmentedControlItem>
          <SegmentedControlItem value="local" className="pc-seg-item">
            <Laptop size={12} className="shrink-0" />
            <span>{t("Local")}</span>
          </SegmentedControlItem>
          <SegmentedControlItem value="grok" className="pc-seg-item">
            <Cloud size={12} className="shrink-0" />
            <span>{t("Grok")}</span>
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      {tab === "chat" && (
        <UseInChat name={displayName} connected={mcpConnected} compact />
      )}

      {tab === "local" && (
        <LocalWatcher
          connection={connection}
          agents={[agent]}
          fixedAgent={agent}
          embedded
        />
      )}

      {tab === "grok" && (
        <AgentStartupSettings
          agent={agent}
          onConfigured={onConfigured}
          showWhenUnconfigured
        />
      )}
    </section>
  );
}
