import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Cloud,
  Loader2,
  Send,
} from "lucide-react";
import { crewApi, val, type Row } from "./crewApi";
import { t } from "./i18n";
import { connectSectionHash, viewHashes } from "./itemLink";
import { Button } from "./components/ui/primitives";

type Blocker = { code: string; message: string };
type Setup = {
  can_enable?: boolean;
  blockers?: Blocker[];
};

function cleanWebhookSecret(raw: string) {
  return raw.trim().replace(/^Bearer\s+/i, "").trim();
}

function describeDeliveryError(code: string) {
  if (code === "http_401" || code === "http_403") {
    return t(
      "Webhook rejected ({code} — Unauthorized). Double-check Build's webhook URL and secret below (paste only the secret, without \"Bearer \") and save again.",
      { code: code.toUpperCase().replace("_", " ") },
    );
  }
  if (code === "http_404") {
    return t(
      "Webhook URL not found (HTTP 404). Copy the current webhook URL from Build's routine in Grok and save again.",
    );
  }
  return t(
    "Webhook delivery failed ({code}). Check Build's webhook URL and secret below and try again.",
    { code: code || t("unknown error") },
  );
}

function describeWriteError(failure: unknown) {
  const conflict =
    typeof failure === "object" &&
    failure !== null &&
    "status" in failure &&
    failure.status === 409;
  const reason =
    (
      failure as {
        response?: { data?: { reason?: { code?: string } } };
        data?: { reason?: { code?: string } };
      }
    )?.response?.data?.reason?.code ||
    (failure as { data?: { reason?: { code?: string } } })?.data?.reason?.code;
  const guidance: Record<string, string> = {
    instructions_mismatch: t(
      "The saved routine's managed block does not match Crew. Re-run the Step 3 prompt in Grok.",
    ),
    instructions_not_applied: t(
      "Apply the current dispatcher instructions in Grok (Step 3) before enabling.",
    ),
    dispatcher_missing: t(
      "Run the Step 3 prompt in Grok so Build is selected as the dispatcher.",
    ),
    dispatcher_mapping_missing: t(
      "Run the Step 3 prompt in Grok so your bots are mapped first.",
    ),
  };
  return (
    (reason && guidance[reason]) ||
    (conflict
      ? t("This configuration changed elsewhere. Refreshing latest settings…")
      : t(
          "Could not save this change. Check the values and try again. Credentials are never included in this message.",
        ))
  );
}

export default function GrokWebhookInline({
  config,
  agents,
  mappings,
  onChanged,
  onHideGuide,
}: {
  config: Row | null;
  agents: Row[];
  mappings: Row[];
  onChanged: () => Promise<void>;
  onHideGuide: () => void;
}) {
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [replaceCreds, setReplaceCreds] = useState(false);
  const [helloRecipient, setHelloRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendingTask, setSendingTask] = useState(false);
  const [createdTask, setCreatedTask] = useState<Row | null>(null);
  const [taskDelivery, setTaskDelivery] = useState<Row | null>(null);
  const [liveTaskStatus, setLiveTaskStatus] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const retryKeys = useRef(new Map<string, string>());

  const credsConfigured =
    config?.url_configured === true && config?.secret_configured === true;
  const enabled = config?.enabled === true;
  const setup = config?.setup as Setup | undefined;
  const canEnable = setup?.can_enable === true;
  const receiverHost = val(config ?? undefined, "receiver_host");

  const mappedAgents = agents.filter((a) =>
    mappings.some((m) => m.agent === a.id && val(m, "bot_ref")),
  );
  const recipientChoices = mappedAgents.length > 0 ? mappedAgents : agents;
  const selectedRecipient =
    recipientChoices.find((a) => a.id === helloRecipient) ||
    recipientChoices.find((a) => a.id !== config?.agent) ||
    recipientChoices[0];

  const deliveryState = val(taskDelivery ?? undefined, "state");
  const deliveryError = val(taskDelivery ?? undefined, "last_error");
  const shouldPollTask =
    !!createdTask &&
    deliveryState !== "failed" &&
    liveTaskStatus !== "done" &&
    liveTaskStatus !== "needs_review";

  useEffect(() => {
    if (!createdTask || !shouldPollTask) return;
    let active = true;
    const poll = async () => {
      try {
        const [deliveries, tasks] = await Promise.all([
          crewApi.read("webhook_deliveries").catch(() => []),
          crewApi.read("tasks", { id: createdTask.id }).catch(() => []),
        ]);
        if (!active) return;
        const latest = deliveries
          .filter((d) => val(d, "task") === createdTask.id)
          .sort((a, b) => val(b, "created").localeCompare(val(a, "created")))[0];
        if (latest) {
          setTaskDelivery(latest);
          if (
            val(latest, "state") === "failed" &&
            ["http_401", "http_403", "http_404"].includes(
              val(latest, "last_error"),
            )
          ) {
            setReplaceCreds(true);
          }
        }
        const taskRow = tasks[0];
        if (taskRow) {
          setLiveTaskStatus(val(taskRow, "status"));
        }
      } catch {
        /* ignore transient poll failures */
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [createdTask, shouldPollTask]);

  async function sendOp(
    action: string,
    data: Record<string, unknown>,
    target: Row,
  ) {
    const opKey = `${action}:${target.id}:${target.revision ?? ""}:${JSON.stringify(data)}`;
    const idempotencyKey = retryKeys.current.get(opKey) || crypto.randomUUID();
    retryKeys.current.set(opKey, idempotencyKey);
    const updated = await crewApi.write(action, data, target, "", {
      idempotency_key: idempotencyKey,
    });
    retryKeys.current.delete(opKey);
    return updated;
  }

  async function handleSaveAndEnable(event: FormEvent) {
    event.preventDefault();
    const cleanedSecret = cleanWebhookSecret(secret);
    if (!config || busy || !url.trim() || !cleanedSecret) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await sendOp(
        "webhook.credentials.update",
        { url: url.trim(), secret: cleanedSecret },
        config,
      );
      setUrl("");
      setSecret("");
      setReplaceCreds(false);
      setCreatedTask(null);
      setTaskDelivery(null);
      setLiveTaskStatus("");
      await sendOp("webhook.enable", {}, saved);
      setNotice("");
      await onChanged();
    } catch (failure) {
      setError(describeWriteError(failure));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleEnableOnly() {
    if (!config || busy || !canEnable) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await sendOp("webhook.enable", {}, config);
      await onChanged();
    } catch (failure) {
      setError(describeWriteError(failure));
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function handleSendHelloTask() {
    if (!selectedRecipient || sendingTask) return;
    setSendingTask(true);
    setError("");
    setTaskDelivery(null);
    setLiveTaskStatus("todo");
    try {
      const name = val(selectedRecipient, "name");
      const task = await crewApi.write("task.create", {
        title: t("Say hello from Crew ({name})", { name }),
        description: t(
          "Reply with one short hello comment on this task and mark it Done so I can confirm automatic wake-ups are working.",
        ),
        assigned_agent: selectedRecipient.id,
        readiness: "ready",
      });
      setCreatedTask(task);
      await onChanged();
    } catch (failure) {
      setError(describeWriteError(failure));
    } finally {
      setSendingTask(false);
    }
  }

  if (!config) {
    return (
      <div className="space-y-3 mt-2">
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          {t("Loading webhook settings…")}
        </p>
      </div>
    );
  }

  const remainingBlockers = (setup?.blockers ?? []).filter(
    (b) => b.code !== "credentials_missing",
  );
  const recipientName = val(selectedRecipient, "name");

  return (
    <div className="space-y-3 mt-2">
      {!enabled && (
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          {t(
            "Paste your dispatcher's webhook URL and secret from Grok right here to turn on automatic wake-ups.",
          )}
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="text-xs sm:text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] m-0"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="text-xs sm:text-sm rounded-lg px-3 py-2 bg-[var(--pc-accent-soft)] text-[var(--pc-text)] m-0"
        >
          {notice}
        </p>
      )}

      {enabled && (
        <div className="rounded-lg border border-[var(--pc-accent)]/35 bg-[var(--pc-accent-soft)]/50 px-3 py-3 sm:px-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-[var(--pc-text)]">
              <span className="w-5 h-5 rounded-full bg-[var(--pc-accent)] text-[var(--pc-accent-text)] grid place-items-center shrink-0">
                <Check size={12} />
              </span>
              <span>{t("Automatic wake-ups are ON!")}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="!h-7 !px-2 text-xs"
              onClick={() => setReplaceCreds((v) => !v)}
            >
              {replaceCreds ? t("Cancel") : t("Replace credentials")}
            </Button>
          </div>
          <p className="text-xs text-[var(--pc-text-muted)] m-0 leading-relaxed">
            {t(
              "Whenever you create or mark a task Ready, Crew wakes Build and hands it off to the assigned Grok Bot automatically. Try it now with a real task:",
            )}
          </p>

          {!createdTask ? (
            <div className="flex items-center gap-2.5 flex-wrap">
              {recipientChoices.length > 0 && (
                <select
                  aria-label={t("Assign hello task to")}
                  value={selectedRecipient?.id || ""}
                  disabled={sendingTask}
                  onChange={(e) => setHelloRecipient(e.target.value)}
                  className="max-w-full rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--pc-text)]"
                >
                  {recipientChoices.map((a) => (
                    <option key={a.id} value={a.id}>
                      {val(a, "name")}
                      {a.id === config.agent ? ` ${t("(dispatcher)")}` : ""}
                    </option>
                  ))}
                </select>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="w-full sm:w-auto"
                disabled={sendingTask || !selectedRecipient}
                onClick={() => void handleSendHelloTask()}
              >
                {sendingTask ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={14} />
                )}
                {selectedRecipient
                  ? t("Send a hello task to {name}", {
                      name: recipientName,
                    })
                  : t("Send a hello task")}
              </Button>
            </div>
          ) : deliveryState === "failed" ? (
            <div
              role="alert"
              className="rounded-lg bg-[var(--pc-danger-soft)] text-[var(--pc-danger)] px-3 py-2.5 space-y-2"
            >
              <div className="flex items-start gap-2 text-xs font-medium leading-relaxed">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{describeDeliveryError(deliveryError)}</span>
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCreatedTask(null);
                    setTaskDelivery(null);
                    setLiveTaskStatus("");
                  }}
                >
                  {t("Try again")}
                </Button>
                <a
                  href={viewHashes.board}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-current hover:underline"
                >
                  <span>{t("Open Tasks board")}</span>
                  <ArrowUpRight size={13} />
                </a>
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-[var(--pc-surface)] border border-[var(--pc-border)] px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2.5 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--pc-text)]">
                  {liveTaskStatus === "done" ||
                  liveTaskStatus === "needs_review" ? (
                    <>
                      <span className="w-4 h-4 rounded-full bg-[var(--pc-accent)] text-[var(--pc-accent-text)] grid place-items-center shrink-0">
                        <Check size={10} />
                      </span>
                      <span>
                        {t("{name} completed the hello task!", {
                          name: recipientName,
                        })}
                      </span>
                    </>
                  ) : (
                    <>
                      <Loader2
                        size={13}
                        className="animate-spin text-[var(--pc-accent)] shrink-0"
                      />
                      <span>
                        {liveTaskStatus === "in_progress"
                          ? t("{name} is working on the task now…", {
                              name: recipientName,
                            })
                          : deliveryState === "accepted"
                            ? t(
                                "Wake-up accepted by Build — waiting for {name} to pick up the task…",
                                { name: recipientName },
                              )
                            : t("Sending wake-up to Build…")}
                      </span>
                    </>
                  )}
                </div>
                <a
                  href={viewHashes.board}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--pc-accent)] hover:underline shrink-0"
                >
                  <span>{t("Open Tasks board")}</span>
                  <ArrowUpRight size={13} />
                </a>
              </div>
              <p className="text-[11px] text-[var(--pc-text-muted)] m-0 leading-relaxed">
                {t(
                  "Open the Tasks board to watch the card move automatically from To do → In progress → Done. Check Grok to see Build wake up and notify {name}.",
                  { name: recipientName },
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Webhook credentials form (collapsed once enabled unless replacing) */}
      {(!enabled || replaceCreds) && (
        <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface)] px-3 py-3 sm:px-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--pc-text)]">
              {credsConfigured && (
                <span className="w-4 h-4 rounded-full bg-[var(--pc-accent)] text-[var(--pc-accent-text)] grid place-items-center shrink-0">
                  <Check size={10} />
                </span>
              )}
              <span>
                {credsConfigured
                  ? t("Webhook credentials saved ({host})", {
                      host: receiverHost || t("configured"),
                    })
                  : t("Webhook URL & secret")}
              </span>
            </div>
            {credsConfigured && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="!h-7 !px-2 text-xs"
                onClick={() => setReplaceCreds((v) => !v)}
              >
                {replaceCreds ? t("Cancel") : t("Replace")}
              </Button>
            )}
          </div>

          {(!credsConfigured || replaceCreds) && (
            <form
              onSubmit={(e) => void handleSaveAndEnable(e)}
              autoComplete="off"
              data-private="true"
              className="space-y-2.5"
            >
              <label className="block space-y-1">
                <span className="block text-xs font-medium text-[var(--pc-text)]">
                  {t("Webhook URL")}
                </span>
                <input
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://…"
                  disabled={busy}
                  className="w-full rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-1.5 text-xs sm:text-sm text-[var(--pc-text)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="block text-xs font-medium text-[var(--pc-text)]">
                  {t("Webhook secret")}
                </span>
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  autoComplete="new-password"
                  spellCheck={false}
                  disabled={busy}
                  className="w-full rounded-lg border border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)] px-3 py-1.5 text-xs sm:text-sm text-[var(--pc-text)]"
                />
              </label>
              {remainingBlockers.length > 0 && (
                <ul className="m-0 pl-4 text-xs text-[var(--pc-text-muted)] space-y-1">
                  {remainingBlockers.map((b) => (
                    <li key={b.code}>{b.message}</li>
                  ))}
                </ul>
              )}
              <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                <span className="text-[11px] text-[var(--pc-text-muted)]">
                  {t(
                    "Copy directly from Build's webhook routine in Grok. Never paste secrets into chat.",
                  )}
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  className="w-full sm:w-auto"
                  disabled={busy || !url.trim() || !cleanWebhookSecret(secret)}
                >
                  {busy ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Cloud size={14} />
                  )}
                  {t("Save & turn on automatic wake-ups")}
                </Button>
              </div>
            </form>
          )}

          {credsConfigured && !replaceCreds && !enabled && (
            <div className="space-y-2.5">
              {remainingBlockers.length > 0 && (
                <ul className="m-0 pl-4 text-xs text-[var(--pc-text-muted)] space-y-1">
                  {remainingBlockers.map((b) => (
                    <li key={b.code}>{b.message}</li>
                  ))}
                </ul>
              )}
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="w-full sm:w-auto"
                disabled={busy || !canEnable}
                onClick={() => void handleEnableOnly()}
              >
                {busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Cloud size={14} />
                )}
                {t("Turn on automatic wake-ups")}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap pt-0.5">
        <a
          href={connectSectionHash("integration")}
          className="text-xs font-medium text-[var(--pc-text-muted)] hover:text-[var(--pc-accent)] hover:underline"
        >
          {t("Open full Grok settings")}
        </a>
        <Button variant="secondary" size="sm" onClick={onHideGuide}>
          {enabled ? t("Done, hide this guide") : t("Got it, hide this guide")}
        </Button>
      </div>
    </div>
  );
}
