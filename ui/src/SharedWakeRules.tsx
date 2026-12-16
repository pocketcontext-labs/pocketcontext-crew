import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { crewApi, list, val, type Row } from "./crewApi";
import Help from "./Help";
import type { HelpTopic } from "./helpContent";
import { t } from "./i18n";
import { Button, Switch } from "./components/ui/primitives";

type WakeRule = {
  reason: string;
  label: string;
  recommended: boolean;
  help: string;
  helpTopic?: HelpTopic;
  group: "standard" | "optional";
};

const sharedWakeRules: WakeRule[] = [
  {
    reason: "created",
    label: "Created ready",
    recommended: true,
    help: "Wakes the assigned agent when a task is created already Ready.",
    group: "standard",
  },
  {
    reason: "ready",
    label: "Marked ready",
    recommended: true,
    help: "Wakes the assigned agent when an on-hold task is set to Ready.",
    group: "standard",
  },
  {
    reason: "assigned",
    label: "Assigned",
    recommended: true,
    help: "Wakes the agent a Ready task is assigned to.",
    group: "standard",
  },
  {
    reason: "reassigned",
    label: "Reassigned",
    recommended: true,
    help: "Wakes the new agent when a Ready task moves from one agent to another.",
    group: "standard",
  },
  {
    reason: "reopened",
    label: "Reopened",
    recommended: true,
    help: "Wakes the assigned agent when a Ready task is reopened from Done or restored.",
    group: "standard",
  },
  {
    reason: "review_outcome",
    label: "Review resolved",
    recommended: true,
    help: "Wakes the assigned agent when you approve, request changes, or reject a draft.",
    group: "standard",
  },
  {
    reason: "comment",
    label: "Owner comment",
    recommended: true,
    help: "Wakes the assigned agent when you comment on a Ready task in the browser. Agent comments never wake.",
    helpTopic: "wake-owner-comment",
    group: "standard",
  },
  {
    reason: "catch_up",
    label: "Manual catch-up",
    recommended: true,
    help: "Lets you or an assistant explicitly request a wake for chosen Ready tasks.",
    helpTopic: "wake-catch-up",
    group: "standard",
  },
  {
    reason: "unassigned",
    label: "Unassigned tasks (triage)",
    recommended: false,
    help: "Wakes a chosen triage agent when a Ready task has no assignee.",
    helpTopic: "wake-triage",
    group: "optional",
  },
];

const standardWakeRules = sharedWakeRules.filter((r) => r.group === "standard");
const triageRule = sharedWakeRules.find((r) => r.reason === "unassigned")!;

const recommendedSubs = sharedWakeRules
  .filter((r) => r.recommended)
  .map((r) => r.reason);
const recommendedLimit = 4;

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export default function SharedWakeRules({ agents }: { agents: Row[] }) {
  const [config, setConfig] = useState<Row>();
  const [routing, setRouting] = useState<Row>();
  const [subscriptions, setSubscriptions] = useState<string[]>(recommendedSubs);
  const [triageAgentId, setTriageAgentId] = useState("");
  const [handoffLimit, setHandoffLimit] = useState(String(recommendedLimit));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const activeAgents = agents.filter((a) => !a.archived);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cs, rs] = await Promise.all([
        crewApi.read("webhook_configs"),
        crewApi.read("webhook_routing"),
      ]);
      const globalCfg = cs.find((x) => x.scope === "global");
      const rt = rs[0];
      setConfig(globalCfg);
      setRouting(rt);
      if (globalCfg) {
        const subs = list(globalCfg, "subscriptions");
        setSubscriptions(subs.length ? subs : recommendedSubs);
      }
      if (rt) {
        setTriageAgentId(val(rt, "triage_agent"));
        setHandoffLimit(String(Number(rt.max_bot_handoffs) || recommendedLimit));
      }
      setError("");
    } catch {
      setError(t("Could not load wake rules."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || !config) return null;

  const savedSubs = list(config, "subscriptions");
  const savedTriage = val(routing, "triage_agent");
  const savedLimit = Number(routing?.max_bot_handoffs) || recommendedLimit;

  const subsChanged = !sameSet(subscriptions, savedSubs);
  const triageChanged = !!routing && triageAgentId !== savedTriage;
  const limitValid =
    /^\d+$/.test(handoffLimit) &&
    Number(handoffLimit) >= 1 &&
    Number(handoffLimit) <= 20;
  const limitChanged =
    !!routing && limitValid && Number(handoffLimit) !== savedLimit;

  const atRecommended =
    sameSet(subscriptions, recommendedSubs) &&
    (!routing || handoffLimit === String(recommendedLimit)) &&
    (!routing || triageAgentId === "");
  const canSave =
    !busy &&
    subscriptions.length > 0 &&
    (!routing || limitValid) &&
    (subsChanged || triageChanged || limitChanged);

  const triageEnabled = subscriptions.includes("unassigned");
  const triageAgent = activeAgents.find((a) => a.id === savedTriage);
  const summaryParts = [
    sameSet(savedSubs, recommendedSubs)
      ? t("Using recommended defaults")
      : t("{n} triggers enabled", { n: savedSubs.length }),
    t("Handoff limit: {n}", { n: savedLimit }),
  ];
  if (triageAgent) {
    summaryParts.push(t("Triage: {name}", { name: val(triageAgent, "name") }));
  }

  const toggleRule = (reason: string, checked: boolean) => {
    setSubscriptions((xs) =>
      checked
        ? xs.includes(reason)
          ? xs
          : [...xs, reason]
        : xs.filter((x) => x !== reason),
    );
  };

  const resetRecommended = () => {
    setSubscriptions(recommendedSubs);
    if (routing) {
      setHandoffLimit(String(recommendedLimit));
      setTriageAgentId("");
    }
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    if (
      subsChanged &&
      config.enabled &&
      !window.confirm(
        t(
          "Saving changed wake rules turns Grok delivery off temporarily. Turn it back on afterwards. Continue?",
        ),
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (routing && (triageChanged || limitChanged)) {
        const patch: Record<string, unknown> = {};
        if (limitChanged) patch.max_bot_handoffs = Number(handoffLimit);
        if (triageChanged) patch.triage_agent = triageAgentId || null;
        await crewApi.write("webhook.routing.update", patch, routing, "", {
          idempotency_key: crypto.randomUUID(),
        });
      }
      if (subsChanged) {
        await crewApi.write(
          "webhook.integration.update",
          {
            subscriptions: sharedWakeRules
              .map((r) => r.reason)
              .filter((r) => subscriptions.includes(r)),
          },
          config,
          "",
          { idempotency_key: crypto.randomUUID() },
        );
      }
      setMessage(
        subsChanged && config.enabled
          ? t("Wake rules saved. Turn Grok delivery back on when ready.")
          : t("Wake rules saved. Applies to both Local Watcher and Grok."),
      );
      await load();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t("Could not save wake rules."),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="pc-card p-4 sm:p-6"
      aria-labelledby="crew-shared-wake-rules"
    >
      <details className="group space-y-4">
        <summary className="cursor-pointer select-none list-none flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] grid place-items-center shrink-0">
              <SlidersHorizontal size={17} />
            </div>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <h2
                  id="crew-shared-wake-rules"
                  className="text-base font-semibold m-0"
                >
                  {t("When agents wake up")}
                </h2>
                <span
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                >
                  <Help topic="wake-rules" />
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-0.5 mb-0">
                {t("Shared by Local Watcher and Grok.")}{" "}
                <span className="font-medium text-[var(--pc-text)]">
                  {summaryParts.join(" · ")}
                </span>
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--pc-accent)] shrink-0 pt-1">
            {t("Customize")}
            <ChevronDown
              size={14}
              className="transition-transform group-open:rotate-180"
            />
          </span>
        </summary>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex flex-col gap-5 pt-4 border-t border-[var(--pc-border)]"
          aria-label={t("Shared wake rules")}
        >
          {error && (
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
            >
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="text-xs text-[var(--pc-accent)] m-0">
              {message}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs text-[var(--pc-text-muted)] m-0">
              {t(
                "Only open Ready tasks that aren't waiting for your approval can wake an agent.",
              )}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || atRecommended}
              onClick={resetRecommended}
            >
              {t("Reset to defaults")}
            </Button>
          </div>

          {/* Standard triggers (recommended ON) */}
          <fieldset className="space-y-2 border-0 p-0 m-0">
            <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] mb-2">
              {t("Standard triggers (on by default)")}
            </legend>
            <div className="rounded-xl border border-[var(--pc-border)] divide-y divide-[var(--pc-border)] bg-[var(--pc-surface)] overflow-hidden">
              {standardWakeRules.map((rule) => {
                const checked = subscriptions.includes(rule.reason);
                return (
                  <div
                    key={rule.reason}
                    className="flex items-center justify-between gap-4 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-xs sm:text-sm font-medium text-[var(--pc-text)]">
                          {t(rule.label)}
                        </span>
                        {rule.helpTopic && <Help topic={rule.helpTopic} />}
                      </div>
                      <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0 leading-relaxed">
                        {t(rule.help)}
                      </p>
                    </div>
                    <Switch
                      checked={checked}
                      disabled={busy}
                      aria-label={t(rule.label)}
                      onCheckedChange={(v) => toggleRule(rule.reason, v)}
                    />
                  </div>
                );
              })}
            </div>
          </fieldset>

          {/* Optional triggers + integrated Triage agent */}
          <fieldset className="space-y-2 border-0 p-0 m-0">
            <legend className="text-xs font-semibold uppercase tracking-wider text-[var(--pc-text-muted)] mb-2">
              {t("Optional")}
            </legend>
            <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] px-3.5 py-3 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-xs sm:text-sm font-medium text-[var(--pc-text)]">
                      {t(triageRule.label)}
                    </span>
                    <Help topic="wake-triage" />
                  </div>
                  <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0 leading-relaxed">
                    {t(triageRule.help)}
                  </p>
                </div>
                <Switch
                  checked={triageEnabled}
                  disabled={busy}
                  aria-label={t(triageRule.label)}
                  onCheckedChange={(v) => toggleRule("unassigned", v)}
                />
              </div>

              {routing && (triageEnabled || triageAgentId !== "") && (
                <div className="pt-2.5 border-t border-[var(--pc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <label
                      htmlFor="crew-triage-agent"
                      className="block text-xs font-medium text-[var(--pc-text)]"
                    >
                      {t("Triage agent")}
                    </label>
                    <p className="text-[11px] text-[var(--pc-text-muted)] mt-0.5 mb-0">
                      {triageEnabled && !triageAgentId
                        ? t(
                            "Pick an agent so unassigned Ready tasks have somewhere to go.",
                          )
                        : t(
                            "Receives unassigned Ready tasks and assigns them to the right teammate.",
                          )}
                    </p>
                  </div>
                  <select
                    id="crew-triage-agent"
                    value={triageAgentId}
                    disabled={busy}
                    onChange={(e) => setTriageAgentId(e.target.value)}
                    className="pc-input sm:w-56 text-sm h-9 shrink-0"
                  >
                    <option value="">{t("None (wait for you)")}</option>
                    {activeAgents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {val(a, "name")}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </fieldset>

          {/* Loop protection */}
          {routing && (
            <div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5">
                  <label
                    htmlFor="crew-handoff-limit"
                    className="text-xs sm:text-sm font-medium text-[var(--pc-text)]"
                  >
                    {t("Agent handoff limit")}
                  </label>
                  <Help topic="handoff-limit" />
                </div>
                <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0 leading-relaxed">
                  {t(
                    "Max consecutive bot-to-bot handoffs (1–20, default 4) before Crew pauses the task for you.",
                  )}
                </p>
              </div>
              <input
                id="crew-handoff-limit"
                type="number"
                min={1}
                max={20}
                value={handoffLimit}
                disabled={busy}
                onChange={(e) => setHandoffLimit(e.target.value)}
                className="pc-input w-24 text-sm h-9 text-center tabular-nums shrink-0"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
            <Button type="submit" variant="primary" size="sm" disabled={!canSave}>
              {t("Save wake rules")}
            </Button>
            {subsChanged && Boolean(config.enabled) && (
              <span className="text-xs text-[var(--pc-text-muted)]">
                {t(
                  "Changing triggers pauses Grok delivery briefly — re-enable it right after saving.",
                )}
              </span>
            )}
          </div>
        </form>
      </details>
    </section>
  );
}
