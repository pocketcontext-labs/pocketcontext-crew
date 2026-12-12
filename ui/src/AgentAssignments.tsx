import { useEffect, useState } from "react";
import { crewApi, statuses, val, type Row } from "./crewApi";
import { claimOf } from "./projectAgents";
import { itemPath, itemTabPath } from "./itemLink";
import { followLink } from "./trail";
import { t } from "./i18n";
import { useNow } from "./relativeTime";
import { isClosed } from "./closedTasks";

const fields = [
  "title",
  "status",
  "readiness",
  "claim_state",
  "claimed_by",
  "claim_until",
  "webhook_holder",
  "last_saved_step",
];

export default function AgentAssignments({
  agent,
  workspaceTasks = [],
}: {
  agent: Row;
  workspaceTasks?: Row[];
}) {
  const now = useNow().getTime();
  const revisions = workspaceTasks
    .filter((task) => task.assigned_agent === agent.id)
    .map((task) => task.id + ":" + task.revision)
    .join(",");
  const [tasks, setTasks] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setFailed(false);
    crewApi.read("tasks", { assigned_agent: agent.id, fields }).then(
      (rows) => {
        if (current) {
          setTasks(
            [...rows].sort((a, b) => Number(isClosed(a)) - Number(isClosed(b))),
          );
          setLoaded(true);
        }
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [agent.id, retry, revisions]);

  const groups = new Map<string, Row[]>();
  for (const task of tasks) {
    const claim = claimOf(task, now);
    const key = claim.state === "live" ? claim.by : "";
    const group = groups.get(key);
    if (group) group.push(task);
    else groups.set(key, [task]);
  }
  const orderedGroups = [...groups].filter(([name]) => name);
  const remaining = groups.get("");
  if (remaining) orderedGroups.push(["", remaining]);

  if (loaded && !tasks.length)
    return (
      <p className="crew-agent-no-tasks text-sm text-[var(--pc-text-muted)]">
        {t("No assigned tasks")}
      </p>
    );

  return (
    <section className="crew-agent-assignments">
      {failed ? (
        <button type="button" onClick={() => setRetry(retry + 1)}>
          {t("Retry")}
        </button>
      ) : !loaded ? (
        <p>{t("Loading assigned tasks…")}</p>
      ) : null}
      {orderedGroups.map(([session, rows]) => (
        <section key={session} className="crew-assignment-group">
          {session ? (
            <h4>{t("Claimed by {by}", { by: session })}</h4>
          ) : (
            groups.size > 1 && <h4>{t("Other assigned tasks")}</h4>
          )}
          {rows.map((task) => {
            const holder = val(task, "webhook_holder");
            const ready = task.readiness === "ready";
            const path = itemTabPath(itemPath("task", task), "comments");
            return (
              <article key={task.id}>
                <a href={path} onClick={(e) => followLink(e, path)}>
                  {val(task, "title")}
                </a>
                <small>
                  <span className="crew-assignment-status">
                    {t(
                      statuses.find(([key]) => key === task.status)?.[1] ??
                        "Task",
                    )}
                  </span>
                  {!isClosed(task) && (ready ? t("Ready") : t("On hold"))}
                  {holder &&
                    holder !== session &&
                    " · " + t("Claimed by {by}", { by: holder })}
                </small>
                {task.last_saved_step ? (
                  <p className="crew-assignment-preview">
                    {val(task, "last_saved_step")}
                  </p>
                ) : null}
              </article>
            );
          })}
        </section>
      ))}
    </section>
  );
}
