import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { crewApi, list, val, type Row } from "./crewApi";
import Help from "./Help";
import { t } from "./i18n";
import { Button } from "./components/ui/primitives";

type WakeRule = {
  reason: string;
  label: string;
  recommended: boolean;
  help: string;
};

const sharedWakeRules: WakeRule[] = [
  {
    reason: "created",
    label: "Created ready",
    recommended: true,
    help: "Wakes the assigned agent when a task is created already Ready.",
  },
  {
    reason: "assigned",
    label: "Assigned",
    recommended: true,
    help: "Wakes the agent a Ready task is assigned to.",
  },
  {
    reason: "reassigned",
    label: "Reassigned",
    recommended: true,
    help: "Wakes the new agent when a Ready task moves from one agent to another.",
  },
  {
    reason: "ready",
    label: "Marked ready",
    recommended: true,
    help: "Wakes the assigned agent when a task on hold is set Ready.",
  },
  {
    reason: "reopened",
    label: "Reopened",
    recommended: true,
    help: "Wakes the assigned agent when a Ready task is reopened from Done or restored.",
  },
  {
    reason: "review_outcome",
    label: "Review resolved",
    recommended: true,
    help: "Wakes the assigned agent when you approve, request changes, or reject a review.",
  },
  {
    reason: "unassigned",
    label: "Unassigned (triage)",
    recommended: false,
    help: "Wakes the triage agent below when a Ready task has no assignee.",
  },
  {
    reason: "catch_up",
    label: "Explicit catch-up",
    recommended: true,
    help: "Lets you or your assistant request a catch-up wake on chosen Ready tasks.",
  },
  {
    reason: "comment",
    label: "Owner comment",
    recommended: false,
    help: "Wakes the assigned agent when you comment on a Ready task in the browser.",
  },
];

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
    (!routing || handoffLimit === String(recommendedLimit));
  const canSave =
    !busy &&
    subscriptions.length > 0 &&
    (!routing || limitValid) &&
    (subsChanged || triageChanged || limitChanged);

  const triageAgent = activeAgents.find((a) => a.id === savedTriage);
  const summaryParts = [
    sameSet(savedSubs, recommendedSubs)
      ? t("Using recommended triggers")
      : t("{n} triggers enabled", { n: savedSubs.length }),
    t("Handoff limit: {n}", { n: savedLimit }),
  ];
  if (triageAgent) {
    summaryParts.push(t("Triage: {name}", { name: val(triageAgent, "name") }));
  }

  const resetRecommended = () => {
    setSubscriptions(recommendedSubs);
    if (routing) setHandoffLimit(String(recommendedLimit));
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
              <h2
                id="crew-shared-wake-rules"
                className="text-base font-semibold m-0"
              >
                {t("When agents wake up")}
              </h2>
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
          className="flex flex-col gap-4 pt-3 border-t border-[var(--pc-border)]"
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
                "A task must be Ready, open, and not waiting for approval before any rule wakes an agent.",
              )}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || atRecommended}
              onClick={resetRecommended}
            >
              {t("Reset to recommended")}
            </Button>
          </div>

          <fieldset className="space-y-2 border-0 p-0 m-0">
            <legend className="text-xs font-semibold text-[var(--pc-text)] mb-1.5">
              {t("Wake an agent when")}
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {sharedWakeRules.map((rule) => (
                <label
                  key={rule.reason}
                  className="flex items-start gap-2.5 rounded-lg border border-[var(--pc-border)] px-3 py-2 text-xs cursor-pointer hover:bg-[var(--pc-surface-subtle)]/50"
                >
                  <input
                    type="checkbox"
                    checked={subscriptions.includes(rule.reason)}
                    disabled={busy}
                    onChange={(e) =>
                      setSubscriptions((xs) =>
                        e.target.checked
                          ? [...xs, rule.reason]
                          : xs.filter((x) => x !== rule.reason),
                      )
                    }
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="font-medium text-[var(--pc-text)] block">
                      {t(rule.label)}{" "}
                      <span className="font-normal text-[var(--pc-text-muted)]">
                        (
                        {rule.recommended
                          ? t("Recommended: on")
                          : t("Recommended: off")}
                        )
                      </span>
                    </span>
                    <span className="text-[var(--pc-text-muted)] block mt-0.5">
                      {t(rule.help)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {routing && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="space-y-1.5 text-xs">
                <span className="block font-medium text-[var(--pc-text)]">
                  {t("Triage agent (unassigned Ready tasks)")}
                </span>
                <select
                  value={triageAgentId}
                  disabled={busy}
                  onChange={(e) => setTriageAgentId(e.target.value)}
                  className="pc-input w-full text-sm h-9"
                >
                  <option value="">{t("None (wait for you)")}</option>
                  {activeAgents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {val(a, "name")}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--pc-text)]">
                  {t("Agent handoff limit")}
                  <Help topic="handoff-limit" />
                </span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  value={handoffLimit}
                  disabled={busy}
                  onChange={(e) => setHandoffLimit(e.target.value)}
                  className="pc-input w-full text-sm h-9"
                />
                <span className="block text-[11px] text-[var(--pc-text-muted)]">
                  {t(
                    "Max consecutive handoffs (1–20, recommended 4) before holding the task.",
                  )}
                </span>
              </label>
            </div>
          )}

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={!canSave}>
              {t("Save wake rules")}
            </Button>
            {!subscriptions.length && (
              <span className="text-xs text-[var(--pc-danger)]">
                {t("Choose at least one rule.")}
              </span>
            )}
          </div>
        </form>
      </details>
    </section>
  );
}
