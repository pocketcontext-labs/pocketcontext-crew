const capabilities = require(`${__hooks}/crew_capabilities.js`);
const webhooks = require(`${__hooks}/crew_webhooks.js`);
const execution = require(`${__hooks}/crew_execution.js`);
const attachments = require(`${__hooks}/crew_attachments.js`);
const artifacts = require(`${__hooks}/crew_artifacts.js`);
const session = require(`${__hooks}/crew_session.js`);
const reviewChoices = require(`${__hooks}/crew_review.js`);
const markup = require(`${__hooks}/crew_markup.js`);
const names = [
  ...webhooks.collections,
  ...execution.collections,
  ...attachments.collections,
  ...artifacts.collections,
  "agents",
  "buckets",
  "notes",
  "note_revisions",
  "session_revisions",
  "tasks",
  "events",
  "reviews",
];
const fields = {
  agents: ["name", "brief", "archived", "kind"],
  buckets: ["name", "purpose", "responsible_agent", "archived"],
  notes: ["title", "body", "links", "archived"],
  tasks: [
    "title",
    "description",
    "assigned_agent",
    "labels",
    "status",
    "draft",
    "draft_options",
    "draft_selection",
    "draft_recipient",
    "links",
    "archived",
    "readiness",
    "waiting_reason",
    "review_mode",
    "approved_by",
  ],
};
function bad(m) {
  throw new BadRequestError(m);
}
// Crew 0.23.0 removed the task release field; releases are labels now.
// Name the replacement instead of the generic unsupported-field error.
const RELEASE_REMOVED =
  "Tasks have no release field since Crew 0.23.0 (release_field_removed); use a label such as release-0.23.0";
// Advisory task claims (0.18.0). A claim records the claiming session's
// reported name (attribution only) and a lease; it never wakes anyone.
function claimUntil() {
  return new Date(Date.now() + session.LEASE_MS).toISOString();
}
function claimer(b) {
  const name = (b.reported_agent || "").trim();
  if (!name) bad("reported_agent (your session name) is required to claim");
  return name;
}
// Claim refusals are answered as HTTP 409 with data.reason.code plus the
// current claim, so the loser can name the winner.
function claimRefusal(t, code, message) {
  return {
    status: 409,
    message,
    data: {
      reason: { code, message },
      claimed_by: t.getString("claimed_by"),
      claim_until: t.getString("claim_until"),
    },
  };
}
// A write by the live claimer renews its lease (the caller saves the record).
function renewByClaimer(t, b) {
  if (
    webhooks.claimState(t) !== "live" ||
    !(b.reported_agent || "").trim() ||
    (b.reported_agent || "").trim() !== t.getString("claimed_by")
  )
    return false;
  t.set("claim_until", claimUntil());
  return true;
}
// Attachment writes on a claimed task renew the claimer's lease.
function renewAfterAttachment(app, b) {
  const d = b.data || {};
  let id = "";
  if (b.action === "attachment.add")
    id = typeof d.task === "string" ? d.task : "";
  else if (["attachment.archive", "attachment.restore"].includes(b.action)) {
    try {
      const a = app.findRecordById("crew_attachments", b.id);
      if (a.getString("parent_kind") === "task") id = a.getString("parent");
    } catch (_) {}
  }
  if (!/^[a-z0-9]{15}$/.test(id)) return;
  let t;
  try {
    t = app.findRecordById("crew_tasks", id);
  } catch (_) {
    return;
  }
  if (renewByClaimer(t, b)) app.save(t);
}
function only(o, allowed) {
  for (const k of Object.keys(o))
    if (!allowed.includes(k)) bad("Unsupported field: " + k);
}
function get(app, col, id) {
  if (!/^[a-z0-9]{15}$/.test(id || ""))
    throw new NotFoundError("Record not found");
  return app.findRecordById("crew_" + col, id);
}
function check(r, b) {
  if (
    !Number.isInteger(b.expected_revision) ||
    b.expected_revision !== r.getInt("revision")
  )
    throw new ApiError(409, "Revision conflict; reread and reassess", {});
}
function event(app, r, action, b, actor, changes) {
  const ev = new Record(app.findCollectionByNameOrId("crew_events"));
  ev.set("parent", r.id);
  ev.set("action", action);
  ev.set("body", (b.data && b.data.body) || "");
  ev.set("actor", actor);
  ev.set("reported_agent", b.reported_agent || "");
  ev.set("reason", b.reason || "");
  ev.set("changes", changes || b.data || {});
  ev.set("revision", 1);
  app.save(ev);
  return ev;
}
// Any reader write to a task ends a run of consecutive work-client handoffs.
function ownerTouch(t) {
  t.set("bot_handoffs", 0);
  t.set("handoff_limited", false);
}
function active(app, col, id) {
  if (!id) return;
  const r = get(app, col, id);
  if (r.getBool("archived")) bad("Restore the " + col + " record first");
  return r;
}
// IDs take precedence; exact names must be unique, including inactive records.
function resolveAgent(app, ref) {
  if (ref === null || ref === "") return "";
  if (typeof ref !== "string" || ref.length > 200)
    bad("Agent must be an ID, exact name, null or empty string");
  if (/^[a-z0-9]{15}$/.test(ref)) {
    const ids = app.findRecordsByFilter("crew_agents", "id={:id}", "", 1, 0, {
      id: ref,
    });
    if (ids.length) return ids[0].id;
  }
  const rows = app.findRecordsByFilter(
    "crew_agents",
    "name={:name}",
    "",
    2,
    0,
    { name: ref },
  );
  if (!rows.length) bad("Agent not found");
  if (rows.length > 1) bad("Agent name is ambiguous; use an agent ID");
  return rows[0].id;
}
function bucketExport(app, r) {
  const result = r.publicExport();
  const id = r.getString("responsible_agent");
  const agent = id ? get(app, "agents", id) : null;
  result.responsible_agent_details = agent
    ? { id: agent.id, name: agent.getString("name") }
    : null;
  return result;
}
function validateData(app, col, d, r) {
  if (d.archived !== undefined && typeof d.archived !== "boolean")
    bad("archived must be boolean");
  for (const k of ["labels", "links"])
    if (
      d[k] !== undefined &&
      (!Array.isArray(d[k]) ||
        d[k].length > 100 ||
        d[k].some((x) => typeof x !== "string" || x.length > 500))
    )
      bad(k + " must contain at most 100 short strings");
  if (d.kind !== undefined && !webhooks.AGENT_KINDS.includes(d.kind))
    bad("kind must be bot, external or human");
  if (d.readiness !== undefined && !["waiting", "ready"].includes(d.readiness))
    bad("readiness must be ready, or on_hold (stored as waiting)");
  if (
    d.waiting_reason !== undefined &&
    (typeof d.waiting_reason !== "string" || d.waiting_reason.length > 2000)
  )
    bad("Invalid waiting_reason");
  if (d.status === "needs_review")
    bad("Use review.request to enter Needs review");
  if (d.labels && d.labels.some((x) => x.toLowerCase() === "human"))
    bad("Human is derived from pending reviews");
  if (
    d.responsible_agent &&
    d.responsible_agent !== r.getString("responsible_agent")
  )
    active(app, "agents", d.responsible_agent);
  if (d.assigned_agent && d.assigned_agent !== r.getString("assigned_agent"))
    active(app, "agents", d.assigned_agent);
  if (d.links) validateLinks(app, r, d.links);
}
// Links (0.24.0) name tasks or notes, on tasks and notes alike. An unknown or
// malformed id is a 400 naming that id; a record cannot link to itself.
function validateLinks(app, r, links) {
  for (const id of links) {
    if (!/^[a-z0-9]{15}$/.test(id))
      bad("Link " + JSON.stringify(id) + " is not a task or note ID (unknown_link)");
    if (r && r.id === id) bad("A record cannot link to itself (self_link)");
    if (!linkTarget(app, id))
      bad("Link " + id + " is not a task or note (unknown_link)");
  }
}
function linkTarget(app, id) {
  for (const col of ["tasks", "notes"]) {
    try {
      app.findRecordById("crew_" + col, id);
      return col;
    } catch (_) {}
  }
  return "";
}
// In-session approval (0.19.0). review_mode in_session records
// that the owner approved the work in a coding session instead of a Crew
// review; it is valid only on a Done task. The server stamps approved_at;
// approved_by is a reported name (attribution only, never identity) that
// defaults to "owner". Leaving Done clears review_mode and the approval.
function trimmedText(values, k, max) {
  if (values[k] === undefined) return;
  if (typeof values[k] !== "string") bad(k + " must be a string");
  const v = values[k].trim();
  if (v.length > max || /[\u0000-\u001f\u007f]/.test(v))
    bad(k + " must be at most " + max + " characters on one line");
  values[k] = v;
}
function hasApproval(r) {
  return !!(
    r.getString("review_mode") ||
    r.getString("approved_by") ||
    r.getString("approved_at")
  );
}
function taskApproval(r, values, op) {
  const out = { ...values };
  trimmedText(out, "approved_by", 100);
  if (
    out.review_mode !== undefined &&
    !["", "crew", "in_session"].includes(out.review_mode)
  )
    bad("review_mode must be crew, in_session or an empty string");
  const fresh = op === "create",
    oldStatus = fresh ? "" : r.getString("status"),
    oldMode = fresh ? "" : r.getString("review_mode"),
    status = out.status !== undefined ? out.status : fresh ? "todo" : oldStatus;
  // Leaving Done (by any task operation) clears review_mode and approval.
  if (
    out.review_mode === undefined &&
    !fresh &&
    status !== "done" &&
    (oldStatus === "done" || oldMode === "in_session") &&
    hasApproval(r)
  ) {
    if (out.approved_by) bad("approved_by needs review_mode in_session");
    return {
      values: { ...out, review_mode: "", approved_by: "", approved_at: "" },
      cleared: true,
    };
  }
  const mode = out.review_mode !== undefined ? out.review_mode : oldMode;
  if (mode !== "in_session") {
    if (out.approved_by) bad("approved_by needs review_mode in_session");
    if (oldMode === "in_session")
      return {
        values: { ...out, approved_by: "", approved_at: "" },
        cleared: true,
      };
    return { values: out };
  }
  if (status !== "done") bad("review_mode in_session requires status done");
  const already = oldMode === "in_session" && oldStatus === "done";
  if (!already) out.approved_at = new Date().toISOString();
  const by =
    out.approved_by !== undefined
      ? out.approved_by
      : fresh
        ? ""
        : r.getString("approved_by");
  if (!by) out.approved_by = "owner";
  return { values: out, stamped: !already };
}
function snapshot(app, n, b, actor) {
  const r = new Record(app.findCollectionByNameOrId("crew_note_revisions"));
  for (const k of ["title", "body", "links", "revision"]) r.set(k, n.get(k));
  r.set("note", n.id);
  r.set("actor", actor);
  r.set("reported_agent", b.reported_agent || "");
  r.set("reason", b.reason || "");
  app.save(r);
}
function pending(app, task) {
  return app.findRecordsByFilter(
    "crew_reviews",
    'task={:task} && status="pending"',
    "",
    100,
    0,
    { task },
  );
}
// Withdraws the task's pending reviews for the write b (a draft edit, an
// archive or an attachment change). The event keeps that write's data as its
// changes: review.restore relies on it to recognize a withdrawal made by
// archiving the task (changes.archived === true).
function withdraw(app, t, b, actor) {
  for (const r of pending(app, t.id)) {
    r.set("status", "withdrawn");
    r.set("revision", r.getInt("revision") + 1);
    app.save(r);
    // Undo must restore a completed task with its review still pending.
    const completedArchive = b.data && b.data.archived === true &&
      (b.data.status || t.getString("status")) === "done";
    const changes = completedArchive ? { ...b.data, task_was_done: true } : undefined;
    event(app, r, "review.withdraw", b, actor, changes);
  }
}
// The record written last. rowid is insertion order and Crew never deletes
// history, so neither two records in the same millisecond nor a clock that
// stepped back can reorder them.
function latest(app, col, filter, params) {
  const rows = app.findRecordsByFilter(
    "crew_" + col,
    filter,
    "-@rowid",
    1,
    0,
    params,
  );
  return rows.length ? rows[0] : null;
}
// A decision or a restore covers exactly what the review froze: the draft, its
// options, the selection mode and the recipient still saved on the task.
function draftMatches(t, r) {
  return (
    t.getString("draft") === r.getString("draft") &&
    (t.getString("draft_selection") || "any") ===
      (r.getString("selection") || "any") &&
    t.getString("draft_recipient") === r.getString("recipient") &&
    JSON.stringify(reviewChoices.storedOptions(t, "draft_options")) ===
      JSON.stringify(reviewChoices.storedOptions(r, "options"))
  );
}
// review.restore refusals: HTTP 409 with data.reason.code review_not_restorable
// and a message naming the condition that failed. Nothing is changed.
function notRestorable(why) {
  const message = "This review cannot be restored: " + why;
  throw new ApiError(409, message, {
    reason: new ValidationError("review_not_restorable", message),
  });
}
// Fields that a projection may name, beyond the collection's non-hidden schema
// fields. Projection only subsets the normal export, so redacted values such as
// webhook URLs and secrets can never be selected.
const derivedFields = {
  agents: ["chat_start"],
  buckets: ["responsible_agent_details"],
  webhook_configs: [
    "secret_configured",
    "url_configured",
    "receiver_host",
    "setup",
  ],
  webhook_executions: ["waiting_overdue", "lease_expired"],
  webhook_bridges: ["overdue"],
  tasks: ["path", "url", "claim_state", "last_saved_step", "webhook_holder", "delegation_reply"],
  notes: ["path", "url"],
  reviews: ["path", "url"],
  session_revisions: ["edited_by"],
  upload_links: ["state"],
  artifacts: ["pending_changes", "state", "expired", "path", "merged_into", "merged_at"],
  settings: ["storage_used_bytes", "max_file_bytes", "max_active_attachments"],
};
const redactedFields = ["url", "secret", "secret_ciphertext"];
const taskStatuses = ["todo", "in_progress", "needs_review", "done", "wont_do"];
function projectable(app, col) {
  const out = ["collectionId", "collectionName"];
  const collection = app.findCollectionByNameOrId("crew_" + col);
  for (const f of collection.fields)
    if (!f.getHidden() && !redactedFields.includes(f.getName()))
      out.push(f.getName());
  return out.concat(derivedFields[col] || []);
}
function projection(app, col, requested) {
  if (requested === undefined) return null;
  if (
    !Array.isArray(requested) ||
    !requested.length ||
    requested.length > 50 ||
    requested.some((x) => typeof x !== "string" || !x)
  )
    bad("fields must be a non-empty array of at most 50 field names");
  const allowed = projectable(app, col);
  for (const f of requested)
    if (!allowed.includes(f))
      bad("Unknown or unavailable field for " + col + ": " + f);
  const keep = ["id", "revision"];
  for (const f of requested) if (!keep.includes(f)) keep.push(f);
  return keep;
}
function pick(value, keep) {
  const out = {};
  for (const k of keep) if (value[k] !== undefined) out[k] = value[k];
  return out;
}
function sinceFilter(value) {
  if (typeof value !== "string" || value.length > 64)
    bad("Invalid changed_since");
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  )
    bad("changed_since must be an RFC3339 timestamp");
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) bad("changed_since must be an RFC3339 timestamp");
  // PocketBase stores UTC autodates as "YYYY-MM-DD HH:MM:SS.mmmZ".
  return new Date(ms).toISOString().replace("T", " ");
}
function actionableOverdue(app, r) {
  if (!require(`${__hooks}/crew_bridge.js`).exported(r).overdue) return false;
  let t;
  try {
    t = get(app, "tasks", r.getString("task_id"));
  } catch (_) {
    return false;
  }
  if (
    t.getBool("archived") ||
    webhooks.terminal(t.getString("status")) ||
    t.getInt("wake_generation") !== r.getInt("generation")
  )
    return false;
  const created = t.getString("created_by_agent"),
    recipient = r.getString("recipient_agent");
  if (created && recipient) {
    try {
      if (get(app, "agents", recipient).getString("name") === created)
        return false;
    } catch (_) {}
  }
  return true;
}
function delegationReply(app, task) {
  if (!task.getString("delegation_parent")) return null;
  const rows = app.findRecordsByFilter("crew_events", "parent={:id} && action='task.reply'", "-created", 1, 0, {id: task.id});
  if (!rows.length) return null;
  const ev = rows[0];
  return {event_id: ev.id, body: ev.getString("body"), agent: JSON.parse(ev.getString("changes")).agent,
    reported_agent: ev.getString("reported_agent"), created: ev.getString("created")};
}
// Fetch handoff context only on explicit projection.
function addChatContext(app, task, value, fields) {
  if (!fields) return;
  if (fields.includes("delegation_reply")) value.delegation_reply = delegationReply(app, task);
  if (fields.includes("webhook_holder")) {
    const holder = execution.chatHolder(app, task);
    value.webhook_holder = holder ? holder.name : "";
  }
  if (fields.includes("last_saved_step")) {
    const step = new DynamicModel({ body: "" });
    app.db().newQuery(
      "SELECT COALESCE((SELECT json_extract(changes,'$.body') FROM crew_events WHERE parent={:task} AND action='task.comment' ORDER BY created DESC, rowid DESC LIMIT 1), '') AS body",
    ).bind({ task: task.id }).one(step);
    value.last_saved_step = step.body;
  }
}
function read(e) {
  const b = e.requestInfo().body;
  if (b && b.release !== undefined) bad(RELEASE_REMOVED);
  only(b, [
    "collection",
    "id",
    "parent",
    "query",
    "archived",
    "offset",
    "responsible_agent",
    "limit",
    "fields",
    "assigned_agent",
    "status",
    "readiness",
    "label",
    "changed_since",
    "overdue",
    "agent",
    "claim_state",
    "ids",
  ]);
  if (b.ids !== undefined && b.collection !== "references")
    bad("ids is only supported for the references collection");
  // Titles and reader paths for ids written in prose (0.29.0).
  if (b.collection === "references") {
    only(b, ["collection", "ids"]);
    return e.json(
      200,
      require(`${__hooks}/crew_references.js`).resolve(e.app, b.ids),
    );
  }
  if (b.collection === "capabilities")
    return e.json(200, capabilities.describe(b.id));
  if (b.agent !== undefined && b.collection !== "session")
    bad("agent is only supported for the session collection");
  // One object: the agent, the short prompt the reader copies and the full
  // session instructions.
  if (b.collection === "session")
    return e.json(200, session.describe(e.app, b.agent));
  if (!names.includes(b.collection)) bad("Unknown collection");
  const col = b.collection,
    params = {},
    clauses = [],
    // Parallel raw SQL for task reads with a label filter: PocketBase filters
    // cannot match one exact element of a JSON array.
    sql = [];
  if (b.responsible_agent !== undefined) {
    if (col !== "buckets")
      bad("Responsible agent filter is only supported for buckets");
    params.agent = resolveAgent(e.app, b.responsible_agent);
    clauses.push("responsible_agent={:agent}");
  }
  for (const k of [
    "assigned_agent",
    "status",
    "readiness",
    "label",
    "claim_state",
  ])
    if (b[k] !== undefined && col !== "tasks")
      bad(k + " filter is only supported for tasks");
  if (b.assigned_agent !== undefined) {
    params.assigned = resolveAgent(e.app, b.assigned_agent);
    clauses.push("assigned_agent={:assigned}");
    sql.push("COALESCE([[assigned_agent]],'')={:assigned}");
  }
  if (b.status !== undefined) {
    const statuses = Array.isArray(b.status) ? b.status : [b.status];
    if (
      !statuses.length ||
      statuses.length > taskStatuses.length ||
      statuses.some((x) => !taskStatuses.includes(x))
    )
      bad("status must be one or more of " + taskStatuses.join(", "));
    const keys = statuses.map((x, i) => {
      params["status" + i] = x;
      return "{:status" + i + "}";
    });
    clauses.push("(" + keys.map((k) => "status=" + k).join(" || ") + ")");
    sql.push("[[status]] IN (" + keys.join(",") + ")");
  }
  if (b.readiness !== undefined) {
    if (!["waiting", "on_hold", "ready"].includes(b.readiness))
      bad("readiness must be on_hold (waiting) or ready");
    params.readiness = b.readiness === "on_hold" ? "waiting" : b.readiness;
    clauses.push("readiness={:readiness}");
    sql.push("[[readiness]]={:readiness}");
  }
  if (b.label !== undefined) {
    if (typeof b.label !== "string" || !b.label || b.label.length > 500)
      bad("label must be a non-empty string");
    params.label = b.label;
    sql.push(
      "EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid([[labels]]) AND json_type([[labels]])='array' THEN [[labels]] ELSE '[]' END) AS label WHERE label.type='text' AND label.value={:label})",
    );
  }
  if (b.claim_state !== undefined) {
    // claim_until is an ISO UTC timestamp, so text order is time order.
    params.now = new Date().toISOString();
    if (b.claim_state === "live") {
      clauses.push("claim_until>{:now}");
      sql.push("COALESCE([[claim_until]],'')>{:now}");
    } else if (b.claim_state === "expired") {
      clauses.push(
        "((claimed_by!='' || claim_until!='') && claim_until<={:now})",
      );
      sql.push(
        "((COALESCE([[claimed_by]],'')!='' OR COALESCE([[claim_until]],'')!='') AND COALESCE([[claim_until]],'')<={:now})",
      );
    } else if (b.claim_state === "") {
      clauses.push("claimed_by='' && claim_until=''");
      sql.push(
        "COALESCE([[claimed_by]],'')='' AND COALESCE([[claim_until]],'')=''",
      );
    } else bad("claim_state must be live, expired or an empty string");
  }
  if (b.changed_since !== undefined) {
    params.since = sinceFilter(b.changed_since);
    clauses.push("updated>={:since}");
    sql.push("[[updated]]>={:since}");
  }
  let limit = 100;
  if (b.limit !== undefined) {
    if (!Number.isInteger(b.limit) || b.limit < 1 || b.limit > 100)
      bad("limit must be an integer from 1 to 100");
    limit = b.limit;
  }
  const keep = projection(e.app, col, b.fields);
  if (b.id) {
    clauses.push("id={:id}");
    sql.push("[[id]]={:id}");
    params.id = b.id;
  }
  if (b.parent) {
    const key =
      col === "tasks" ? "delegation_parent" : col === "notes"
        ? "bucket"
        : col === "note_revisions"
          ? "note"
          : col === "session_revisions"
            ? "agent"
            : col === "reviews"
              ? "task"
              : col === "webhook_executions"
                ? "task"
                : ["webhook_deliveries", "webhook_bridges"].includes(col)
                  ? "config"
                  : col === "webhook_attempts"
                    ? "delivery"
                    : "parent";
    if (
      ![
        "tasks",
        "notes",
        "note_revisions",
        "session_revisions",
        "reviews",
        "events",
        "webhook_deliveries",
        "webhook_bridges",
        "webhook_attempts",
        "webhook_executions",
        "attachments",
        "upload_links",
      ].includes(col)
    )
      bad("Invalid parent filter");
    clauses.push(key + "={:parent}");
    if (col === "tasks") sql.push("[[delegation_parent]]={:parent}");
    // Session revisions take the agent by ID or exact name, like session.
    params.parent =
      col === "session_revisions"
        ? session.findAgent(e.app, b.parent).id
        : b.parent;
  }
  if (
    ["agents", "buckets", "tasks", "attachments", "artifacts"].includes(col)
  ) {
    clauses.push(b.archived ? "archived=true" : "archived=false");
    sql.push(b.archived ? "[[archived]]=TRUE" : "[[archived]]=FALSE");
  }
  if (col === "notes")
    clauses.push(
      b.archived
        ? "(archived=true || bucket.archived=true)"
        : "(archived=false && bucket.archived=false)",
    );
  if (b.query) {
    params.q = b.query;
    const searchFields =
      col === "notes"
        ? ["title", "body"]
        : col === "tasks"
          ? ["title", "description", "draft"]
          : ["agents", "buckets", "attachments"].includes(col)
            ? ["name"]
            : col === "artifacts"
              ? ["title", "body"]
              : [];
    if (!searchFields.length) bad("Search not supported here");
    clauses.push(
      "(" + searchFields.map((k) => k + " ~ {:q}").join(" || ") + ")",
    );
    // Same contains semantics as the PocketBase ~ operator.
    const text = String(b.query);
    params.qlike = text.includes("%")
      ? text
      : "%" + text.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    sql.push(
      "(" +
        searchFields
          .map((k) => "[[" + k + "]] LIKE {:qlike} ESCAPE '\\'")
          .join(" OR ") +
        ")",
    );
  }
  const offset = Number.isInteger(b.offset) && b.offset >= 0 ? b.offset : 0;
  if (b.overdue !== undefined) {
    if (col !== "webhook_bridges")
      bad("overdue filter is only supported for webhook_bridges");
    if (b.overdue !== true) bad("overdue must be true");
    // Unresolved task wakes past their deadline, newest first, for tasks the
    // owner can still act on: the bridge is the task's current wake
    // generation, the task is active and not done, and the recipient did not
    // create it for itself. Rows are history; nothing here retries a wake.
    clauses.push(
      "event_type='task.wake' && recipient_received_at='' && parent_received_at='' && (state='wake_prepared' || state='send_prepared')",
    );
  }
  let rows;
  if (b.overdue !== undefined) {
    const all = e.app
      .findRecordsByFilter(
        "crew_webhook_bridges",
        clauses.join(" && "),
        "-created",
        0,
        0,
        params,
      )
      .filter((r) => actionableOverdue(e.app, r));
    rows = all.slice(offset, offset + limit + 1);
  } else if (col === "tasks" && b.label !== undefined) {
    rows = arrayOf(new Record());
    let query = e.app.recordQuery("crew_tasks");
    for (const clause of sql) query = query.andWhere($dbx.exp(clause, params));
    query
      .orderBy("created DESC", "id DESC")
      .limit(limit + 1)
      .offset(offset)
      .all(rows);
  } else
    rows = e.app.findRecordsByFilter(
      "crew_" + col,
      clauses.join(" && "),
      col === "note_revisions" || col === "session_revisions"
        ? "-revision"
        : col === "attachments"
          ? "position"
          : "-created",
      limit + 1,
      offset,
      params,
    );
  const showStart = col === "agents" && (!keep || keep.includes("chat_start"));
  const automatic = showStart ? webhooks.automaticAgents(e.app) : null;
  return e.json(200, {
    items: rows.slice(0, limit).map((r) => {
      if (showStart) {
        const value = r.publicExport();
        const kind = webhooks.agentKind(r);
        value.chat_start = value.archived || kind === "human" ? "" :
          kind === "bot" && !r.getBool("startup_disabled") && automatic.has(r.id) ? "webhook" : "manual";
        return keep ? pick(value, keep) : value;
      }
      const value =
        col === "buckets"
          ? bucketExport(e.app, r)
          : webhooks.collections.includes(col)
            ? webhooks.exported(r, e.app)
            : execution.collections.includes(col)
              ? execution.exported(r)
              : attachments.collections.includes(col)
                ? attachments.exported(r, e.app)
                : col === "artifacts"
                  ? artifacts.exported(r, e.app)
                  : col === "tasks" || col === "notes"
                    ? webhooks.linkedExport(e.app, col, r)
                    : col === "reviews"
                      ? webhooks.reviewExport(e.app, r)
                      : col === "session_revisions"
                        ? session.exportRevision(e.app, r)
                        : keep
                          ? r.publicExport()
                          : r;
      if (col === "tasks") addChatContext(e.app, r, value, keep);
      return keep ? pick(value, keep) : value;
    }),
    has_more: rows.length > limit,
    next_offset: rows.length > limit ? offset + limit : null,
  });
}
function write(e, isAgent) {
  // The route allows 90 MiB for multipart files; JSON keeps PocketBase's
  // default 32 MiB so a large JSON body is never decoded in memory.
  const type = String(e.request.header.get("Content-Type") || "").toLowerCase();
  if (
    !type.startsWith("multipart/form-data") &&
    e.request.contentLength > 33554432
  )
    throw new ApiError(
      413,
      "JSON writes are limited to 32 MiB; send files as multipart",
      {},
    );
  const b = capabilities.normalizeEnvelope(e.requestInfo().body);
  only(b, [
    "action",
    "id",
    "expected_revision",
    "reported_agent",
    "reason",
    "data",
    "idempotency_key",
    "execution",
  ]);
  if (
    typeof b.action !== "string" ||
    typeof (b.reported_agent || "") !== "string" ||
    (b.reported_agent || "").length > 200 ||
    typeof (b.reason || "") !== "string" ||
    (b.reason || "").length > 2000
  )
    bad("Invalid attribution");
  const d = b.data || {};
  if (typeof d !== "object" || Array.isArray(d)) bad("data must be an object");
  // Owner-browser-only, like webhook credentials: refused before idempotency.
  if (isAgent && b.action === "upload_link.create")
    throw new ForbiddenError("Create upload links in the owner UI");
  if (isAgent && b.action === "mcp.redirect_exceptions.update")
    throw new ForbiddenError("Change MCP callback settings in the owner UI");
  // Bots draft artifacts; only the owner's browser publishes, replaces or
  // revokes them (the outbound gate), also refused before idempotency.
  if (isAgent && artifacts.OWNER_ACTIONS.includes(b.action))
    throw new ForbiddenError(artifacts.OWNER_ONLY_MESSAGE);
  const files = attachments.collect(e, b);
  const actor = (isAgent ? "mcp:" : "owner:") + e.auth.id;
  let result, refusal;
  const apply = (app, b, delegationParent) => {
    const d = b.data || {};
    if (attachments.ACTIONS.includes(b.action)) {
      result = attachments.handle(app, e, b, actor, isAgent, files, helpers);
      renewAfterAttachment(app, b);
      return;
    }
    if (artifacts.ACTIONS.includes(b.action)) {
      result = artifacts.handle(app, b, actor, isAgent, files);
      return;
    }
    if (b.action.startsWith("execution.")) {
      result = execution.handle(app, b, actor);
      return;
    }
    if (b.action === "agent.ensure" || b.action.startsWith("webhook.")) {
      result = webhooks.handle(app, b, actor, isAgent);
      return;
    }
    // Editable session instructions (0.21.0): shared by the reader and work
    // clients, revision-checked against the agent's latest revision.
    if (b.action === "session.update") {
      result = session.update(app, b, actor, event);
      return;
    }
    const parts = b.action.split("."),
      kind = parts[0],
      op = parts[1];
    if (parts.length !== 2) bad("Unknown action");
    const col = {
      agent: "agents",
      bucket: "buckets",
      note: "notes",
      task: "tasks",
    }[kind];
    if (
      col &&
      [
        "create",
        "update",
        "restore",
        "claim",
        "claim_renew",
        "release",
        "comment",
        "assign",
      ].includes(op)
    ) {
      if (
        (op === "restore" && kind !== "note") ||
        (op === "assign" && kind !== "bucket") ||
        (["claim", "claim_renew", "release", "comment"].includes(op) &&
          kind !== "task")
      )
        bad("Unsupported operation");
      // On hold is the reader's name for waiting; it is stored as waiting.
      if (kind === "task" && d.readiness === "on_hold") d.readiness = "waiting";
      if (kind === "task" && d.release !== undefined) bad(RELEASE_REMOVED);
      let r =
        op === "create"
          ? new Record(app.findCollectionByNameOrId("crew_" + col))
          : get(app, col, b.id);
      // A live claim answers before the revision check, so the loser of
      // two simultaneous claims learns who won instead of rereading.
      if (
        kind === "task" &&
        op === "claim" &&
        webhooks.claimState(r) === "live"
      ) {
        refusal = claimRefusal(
          r,
          "already_claimed",
          "Task is already claimed by " +
            r.getString("claimed_by") +
            " until " +
            r.getString("claim_until"),
        );
        return;
      }
      // Only an authenticated execution assigning an unassigned triage task
      // can use its own webhook lease here. All chat entry points compete.
      const triageClaim = kind === "task" && op === "claim" &&
        !r.getString("assigned_agent") && isAgent && b.execution;
      if (kind === "task" && op === "claim" && !triageClaim)
        execution.guardChatClaim(app, r);
      if (op !== "create") check(r, b);
      // Any caller may put a task on hold during a live execution, without
      // proof, when the write changes nothing else; the execution is
      // cancelled below in the same transaction.
      const holdOnly =
        kind === "task" &&
        ["update", "release"].includes(op) &&
        d.readiness === "waiting" &&
        Object.keys(d).every((k) =>
          ["readiness", "waiting_reason"].includes(k),
        );
      if (kind === "task" && op !== "create")
        execution.guardTaskWrite(app, r, b, isAgent, { hold: holdOnly });
      const oldTask =
        kind === "task" && op !== "create" ? webhooks.state(app, r) : null;
      let autoWithdraw = false;
      if (
        op !== "create" &&
        r.getBool("archived") &&
        d.archived !== false &&
        op !== "restore"
      )
        bad("Restore the record first");
      if (kind === "note")
        active(
          app,
          "buckets",
          op === "create" ? d.bucket : r.getString("bucket"),
        );
      if (op === "comment") {
        only(d, ["body"]);
        if (
          typeof d.body !== "string" ||
          !d.body.trim() ||
          d.body.length > 20000
        )
          bad("Comment required");
        // Review markup is checked in warn mode: reported, never refused.
        const commentWarnings = markup.warnings(d.body, "", "body");
        // Files become attachments of the task (all or nothing), and
        // attachment:new-N in the body becomes their IDs before it is stored.
        const commentFiles = (app2) => {
          const out = attachments.stageComment(
            app2,
            r,
            d,
            files,
            {
              b,
              actor,
              isAgent,
              ownerTouch: !isAgent,
              link: null,
            },
            helpers,
          );
          const changes = { body: d.body };
          if (out.saved.length)
            changes.attachments = out.saved.map((a) => a.id);
          const ev = event(app2, r, b.action, b, actor, changes);
          // The live claimer's comment renews its lease (no revision change,
          // like every comment).
          if (renewByClaimer(r, b)) app2.save(r);
          return { ev, saved: out.saved, withdrawn: out.withdrawn };
        };
        const withFiles = (value, staged) => {
          if (staged.saved.length) {
            value.attachments = staged.saved.map((a) => a.publicExport());
            value.review_withdrawn = staged.withdrawn;
          }
          return value;
        };
        if (b.execution) {
          // Links are added after the idempotent step so the stored result
          // stays free of them and a replay reflects the current title.
          result = webhooks.withLinks(
            app,
            "tasks",
            webhooks.idempotent(
              app,
              files.length ? attachments.fingerprint(b, files) : b,
              () => {
                const staged = commentFiles(app);
                return withFiles(r.publicExport(), staged);
              },
              true,
            ),
            r.getString("title"),
          );
        } else {
          const staged = commentFiles(app),
            comment = staged.ev;
          // Loop prevention, not a privilege: only reader comments wake.
          // Work-client comments never wake, so bots cannot ping-pong.
          if (!isAgent) {
            ownerTouch(r);
            app.save(r);
            webhooks.ownerComment(app, r, comment.id);
            execution.invalidateStale(app, r, b, actor);
          }
          result = withFiles(webhooks.linkedExport(app, "tasks", r), staged);
        }
        if (commentWarnings.length) result.warnings = commentWarnings;
        return;
      }
      let values = d;
      if (op === "assign") {
        only(d, ["agent"]);
        if (d.agent === undefined)
          bad("agent is required; use null or empty string to clear");
        values = { responsible_agent: d.agent };
      } else if (op === "restore") {
        only(d, ["revision_id"]);
        const old = get(app, "note_revisions", d.revision_id);
        if (old.getString("note") !== r.id)
          bad("Revision belongs to another note");
        values = {
          title: old.getString("title"),
          body: old.getString("body"),
          links: JSON.parse(old.getString("links") || "[]") || [],
          archived: false,
        };
      } else if (op === "claim") {
        only(d, ["assigned_agent", "expected_generation"]);
        if (
          d.expected_generation !== undefined &&
          (!Number.isInteger(d.expected_generation) ||
            r.getInt("wake_generation") !== d.expected_generation ||
            !webhooks.eligible(webhooks.state(app, r)))
        )
          throw new ApiError(
            409,
            "Task is no longer ready at the requested generation",
            {},
          );
        if (!d.assigned_agent) bad("Agent required");
        const assignee = r.getString("assigned_agent");
        if (assignee) {
          // The assigned agent claims its own task: Ready and To do, or
          // In progress with an empty or expired claim.
          if (resolveAgent(app, d.assigned_agent) !== assignee)
            throw new ApiError(409, "Task is already assigned", {});
          if (!webhooks.eligible(oldTask))
            throw new ApiError(
              409,
              "Only Ready tasks that are To do or In progress and have no pending review can be claimed",
              {
                reason: new ValidationError(
                  "not_claimable",
                  "Only Ready tasks that are To do or In progress and have no pending review can be claimed",
                ),
              },
            );
          values = {
            status: "in_progress",
            claimed_by: claimer(b),
            claimed_at: new Date().toISOString(),
            claim_until: claimUntil(),
          };
        } else {
          const id = resolveAgent(app, d.assigned_agent);
          values = { assigned_agent: id, status: "in_progress" };
          // Fenced triage assigns work to the next webhook generation. All
          // other claims start a manual lease under the reported name.
          if (!triageClaim) {
            values.claimed_by = (b.reported_agent || "").trim() || get(app, "agents", id).getString("name");
            values.claimed_at = new Date().toISOString();
            values.claim_until = claimUntil();
          } else {
            values.claimed_by = "";
            values.claimed_at = "";
            values.claim_until = "";
          }
        }
      } else if (op === "claim_renew") {
        only(d, []);
        const name = claimer(b);
        if (webhooks.claimState(r) !== "live") {
          refusal = claimRefusal(
            r,
            "claim_expired",
            "No live claim to renew; claim the task again",
          );
          return;
        }
        if (r.getString("claimed_by") !== name) {
          refusal = claimRefusal(
            r,
            "not_claimer",
            "Task is claimed by " + r.getString("claimed_by"),
          );
          return;
        }
        values = { claim_until: claimUntil() };
      } else if (op === "release") {
        only(d, ["readiness", "waiting_reason"]);
        // The claimer, the owner (reader) or anyone once the claim expired.
        if (
          isAgent &&
          webhooks.claimState(r) === "live" &&
          (b.reported_agent || "").trim() !== r.getString("claimed_by")
        ) {
          refusal = claimRefusal(
            r,
            "not_claimer",
            "Task is claimed by " +
              r.getString("claimed_by") +
              " until " +
              r.getString("claim_until"),
          );
          return;
        }
        values = { claimed_by: "", claim_until: "", claimed_at: "" };
        if (r.getString("status") === "in_progress") values.status = "todo";
        if (d.readiness !== undefined) values.readiness = d.readiness;
        if (d.waiting_reason !== undefined)
          values.waiting_reason = d.waiting_reason;
      } else
        only(
          d,
          fields[col].concat(
            op === "create" && kind === "note" ? ["bucket"] : [],
          ),
        );
      const oldAgent = r.getString("responsible_agent");
      if (kind === "bucket" && values.responsible_agent !== undefined)
        values = {
          ...values,
          responsible_agent: resolveAgent(app, values.responsible_agent),
        };
      if (kind === "task" && values.assigned_agent)
        values = {
          ...values,
          assigned_agent: resolveAgent(app, values.assigned_agent),
        };
      validateData(app, col, values, r);
      let approved = null;
      if (kind === "task") {
        approved = taskApproval(r, values, op);
        values = approved.values;
      }
      let reviewDraftChanged = false;
      if (kind === "task" && (op === "create" || op === "update")) {
        const { draft_options, draft_selection, draft_recipient, ...other } = values;
        if (
          (typeof values.draft === "string" && values.draft !== r.getString("draft")) ||
          draft_options !== undefined ||
          draft_selection !== undefined ||
          draft_recipient !== undefined
        ) {
          const edits = reviewChoices.draftChanges(r, values);
          reviewDraftChanged = Object.keys(edits).length > 0;
          values = { ...other, ...edits };
        }
      }
      let staged = [];
      if (op === "create" && files.length)
        staged = attachments.stageCreate(app, kind, r, values, files, {
          b,
          actor,
          isAgent,
          ownerTouch: !isAgent,
          link: null,
        });
      // Resolved attachment IDs can be longer than their upload placeholders.
      if (staged.length && values.draft_options) reviewChoices.options(values.draft_options);
      if (kind === "task" || kind === "note")
        attachments.checkRefs(app, kind, r, values, op);
      if (op === "create") {
        r.set("revision", 1);
        if (kind === "task") {
          r.set("status", "todo");
          r.set("readiness", "waiting");
          if (delegationParent) {
            r.set("delegation_parent", delegationParent.id);
            r.set("bot_handoffs", delegationParent.getInt("bot_handoffs"));
          }
          r.set("draft_options", []);
          r.set("draft_selection", "any");
          r.set("created_by_agent", b.reported_agent || "");
        }
      } else r.set("revision", r.getInt("revision") + 1);
      if (kind === "task" && op === "update") {
        // Done or Won't do ends the claim; otherwise the live claimer's
        // update renews it.
        if (
          webhooks.terminal(values.status) &&
          (r.getString("claimed_by") || r.getString("claim_until"))
        )
          values = {
            ...values,
            claimed_by: "",
            claim_until: "",
            claimed_at: "",
          };
        else if (!webhooks.terminal(values.status) && renewByClaimer(r, b))
          values = { ...values, claim_until: r.getString("claim_until") };
      }
      if (kind === "agent" && op === "create" && values.kind === undefined)
        values = { ...values, kind: "bot" };
      const oldKind =
        kind === "agent" && op !== "create" ? r.getString("kind") || "bot" : "";
      if (kind === "task" && op !== "create") {
        if (values.status !== undefined && values.status !== "done" && pending(app, r.id).length)
          bad(
            "While a review is pending, the task can only be marked Done",
          );
        const draftEdited = reviewDraftChanged ||
          (values.draft !== undefined && values.draft !== r.getString("draft"));
        if (draftEdited || values.archived === true) {
          autoWithdraw = draftEdited && pending(app, r.id).length > 0;
          withdraw(app, r, b, actor);
          if (autoWithdraw)
            values = {
              ...values,
              readiness: "waiting",
              waiting_reason:
                values.waiting_reason !== undefined
                  ? values.waiting_reason
                  : "Draft edited",
            };
          if (
            r.getString("status") === "needs_review" &&
            values.status === undefined
          )
            r.set("status", "in_progress");
        }
      }
      let hopStop = null;
      // Reader writes end a run of work-client handoffs. A work client may set
      // a hop-limited task Ready, but that does not reset the counter or the
      // marker, so the next work-client reassignment stops it again.
      if (kind === "task" && !isAgent) ownerTouch(r);
      else if (kind === "task") {
        const before = op === "create" ? "" : r.getString("assigned_agent");
        if (
          values.assigned_agent !== undefined &&
          (values.assigned_agent || "") !== before
        ) {
          const count = r.getInt("bot_handoffs") + 1,
            max = webhooks.maxBotHandoffs(app);
          r.set("bot_handoffs", count);
          if (count > max) {
            // The write applies, but the loop stops for owner review: Waiting
            // emits no wake and invalidates any current execution authority.
            values = {
              ...values,
              readiness: "waiting",
              waiting_reason: "Bot hand-off limit reached",
            };
            r.set("handoff_limited", true);
            hopStop = { bot_handoffs: count, max_bot_handoffs: max };
          }
        }
      }
      // A hold reason describes the current hold only: going Ready clears it
      // unless the same write sets one.
      if (
        kind === "task" &&
        values.readiness === "ready" &&
        (op === "create" || r.getString("readiness") !== "ready") &&
        values.waiting_reason === undefined
      )
        values = { ...values, waiting_reason: "" };
      for (const k of Object.keys(values)) r.set(k, values[k]);
      if (values.archived !== undefined) {
        r.set("archived_at", values.archived ? new Date().toISOString() : "");
        r.set("archived_by", values.archived ? actor : "");
      }
      app.save(r);
      const selfStarted =
        kind === "task" &&
        webhooks.transition(app, r, oldTask, {
          autoWithdraw,
          selfStartAgent:
            isAgent && op === "create" ? b.reported_agent || "" : "",
        });
      // Setting Waiting releases execution governance for every caller.
      if (
        kind === "task" &&
        ["update", "release"].includes(op) &&
        d.readiness === "waiting"
      ) {
        r.set("execution_required_generation", 0);
        app.save(r);
      }
      // Going on hold (from Ready, by any route or automatically) cancels
      // every unfinished execution and makes queued wakes stale.
      let holdCancelled = [];
      if (
        kind === "task" &&
        oldTask &&
        oldTask.readiness === "ready" &&
        r.getString("readiness") === "waiting"
      ) {
        if (r.getInt("wake_generation") === oldTask.generation)
          webhooks.advanceGeneration(app, r);
        holdCancelled = execution.cancelForHold(app, r, b, actor);
      }
      if (kind === "task") execution.invalidateStale(app, r, b, actor);
      if (kind === "agent" && values.archived === true)
        webhooks.deactivate(app, r.id, b, actor);
      // An agent that stops being a bot can no longer be woken: its queued
      // wakes are cancelled and, as dispatcher, the integration is disabled.
      else if (
        kind === "agent" &&
        oldKind === "bot" &&
        values.kind !== undefined &&
        values.kind !== "bot" &&
        !r.getBool("archived")
      )
        webhooks.deactivate(app, r.id, b, actor);
      if (kind === "note") snapshot(app, r, b, actor);
      const changes = { ...d };
      // A create with files records the resolved text, never the request's
      // attachment:new-N placeholders (values may be a copy of d).
      if (staged.length)
        for (const f of ["description", "draft", "body"])
          if (typeof d[f] === "string" && typeof values[f] === "string")
            changes[f] = values[f];
      if (kind === "task") {
        for (const field of ["draft", "draft_options", "draft_selection", "draft_recipient"])
          if (values[field] !== undefined) changes[field] = values[field];
        changes.readiness = r.getString("readiness");
        changes.wake_generation = r.getInt("wake_generation");
        if (
          r.getString("readiness") === "waiting" &&
          values.waiting_reason !== undefined
        )
          changes.waiting_reason = r.getString("waiting_reason");
        if (holdCancelled.length) changes.cancelled_executions = holdCancelled;
        if (["claim", "claim_renew", "release"].includes(op)) {
          changes.status = r.getString("status");
          changes.claimed_by = r.getString("claimed_by");
          changes.claimed_at = r.getString("claimed_at");
          changes.claim_until = r.getString("claim_until");
        } else if (
          values.claim_until !== undefined &&
          values.claim_until !== ""
        )
          changes.claim_until = r.getString("claim_until");
        else if (values.claimed_by === "") changes.claim_cleared = true;
        if (d.approved_by !== undefined)
          changes.approved_by = r.getString("approved_by");
        if (approved.stamped) {
          changes.review_mode = "in_session";
          changes.approved_by = r.getString("approved_by");
          changes.approved_at = r.getString("approved_at");
        } else if (approved.cleared) {
          changes.review_mode = r.getString("review_mode");
          changes.approval_cleared = true;
        }
      }
      if (kind === "agent" && values.kind !== undefined)
        changes.kind = r.getString("kind");
      if (kind === "bucket" && values.responsible_agent !== undefined)
        changes.responsible_agent = {
          old: oldAgent,
          new: r.getString("responsible_agent"),
        };
      event(app, r, b.action, b, actor, changes);
      if (staged.length)
        attachments.recordCreated(app, kind, r, staged, { b, actor });
      if (selfStarted)
        event(
          app,
          r,
          "task.self_started",
          { reason: "created", reported_agent: b.reported_agent, data: {} },
          actor,
          { assignee: r.getString("assigned_agent"), reason: "created" },
        );
      if (hopStop)
        event(
          app,
          r,
          "task.hop_limit",
          { reason: "hop_limit", reported_agent: b.reported_agent, data: {} },
          actor,
          { ...hopStop, readiness: "waiting" },
        );
      result =
        kind === "bucket"
          ? bucketExport(app, r)
          : kind === "task" || kind === "note"
            ? webhooks.linkedExport(app, col, r)
            : r;
      if (staged.length)
        result.attachments = staged.map((a) => a.publicExport());
      // Review markup in note bodies, task descriptions and drafts is checked
      // in warn mode: reported in the result, never refused.
      if (
        (kind === "note" || kind === "task") &&
        ["create", "update"].includes(op)
      ) {
        const found = (kind === "note" ? ["body"] : ["description", "draft"])
          .filter((f) => typeof values[f] === "string")
          .flatMap((f) => markup.warnings(values[f], "", f));
        if (values.draft_options)
          for (const option of values.draft_options)
            found.push(...markup.warnings(option.body, option.key, "body"));
        if (found.length) result.warnings = found;
      }
      return;
    }
    if (kind === "review" && op === "request") {
      only(d, ["options", "selection", "recipient"]);
      const t = active(app, "tasks", b.id);
      check(t, b);
      execution.guardTaskWrite(app, t, b, isAgent);
      const oldTask = webhooks.state(app, t);
      const edits = reviewChoices.draftChanges(t, {
        draft_options: d.options,
        draft_selection: d.selection,
        draft_recipient: d.recipient,
      });
      for (const field of Object.keys(edits)) t.set(field, edits[field]);
      const choices = reviewChoices.storedOptions(t, "draft_options");
      if (!choices.length && !t.getString("draft").trim())
        bad("Add a draft first");
      reviewChoices.evidence(app, t, t.getString("draft"), choices);
      const markupWarnings = reviewChoices.markupWarnings(
        t.getString("draft"),
        choices,
      );
      if (pending(app, t.id).length)
        throw new ApiError(409, "A review is already pending", {});
      const r = new Record(app.findCollectionByNameOrId("crew_reviews"));
      r.set("task", t.id);
      r.set("draft", t.getString("draft"));
      r.set("attachments", attachments.snapshot(app, t.id));
      r.set("options", choices);
      r.set("selection", t.getString("draft_selection") || "any");
      r.set("recipient", t.getString("draft_recipient"));
      r.set("option_decisions", []);
      r.set("status", "pending");
      r.set("revision", 1);
      r.set("requested_by", actor);
      r.set("reported_agent", b.reported_agent || "");
      app.save(r);
      if (!isAgent) ownerTouch(t);
      // A review request leaves Done, which clears an in-session approval.
      const approvalCleared =
        t.getString("status") === "done" && hasApproval(t);
      if (approvalCleared) {
        t.set("review_mode", "");
        t.set("approved_by", "");
        t.set("approved_at", "");
      }
      t.set("status", "needs_review");
      t.set("revision", t.getInt("revision") + 1);
      app.save(t);
      webhooks.transition(app, t, oldTask, {});
      // The holder's own review request completes its execution
      // (outcome review_requested) instead of invalidating it.
      const finished = isAgent
        ? execution.completeForReview(app, t, b, actor)
        : null;
      execution.invalidateStale(app, t, b, actor);
      const changes = {
        ...d,
        readiness: t.getString("readiness"),
        wake_generation: t.getInt("wake_generation"),
      };
      if (finished) changes.execution_completed = finished.id;
      if (approvalCleared) changes.approval_cleared = true;
      event(app, t, b.action, b, actor, changes);
      result = webhooks.reviewExport(app, r);
      if (markupWarnings.length) result.warnings = markupWarnings;
      if (finished)
        result.execution_completed = {
          id: finished.id,
          revision: finished.getInt("revision"),
          state: finished.getString("state"),
          outcome_code: finished.getString("outcome_code"),
        };
      return;
    }
    if (kind === "review" && ["decide", "withdraw"].includes(op)) {
      only(d, op === "decide" ? ["decision", "note", "option_decisions"] : []);
      const r = get(app, "reviews", b.id);
      check(r, b);
      if (r.getString("status") !== "pending") bad("Review already closed");
      const t = active(app, "tasks", r.getString("task"));
      execution.guardTaskWrite(app, t, b, isAgent);
      const oldTask = webhooks.state(app, t);
      if (op === "decide") {
        if (!["approved", "changes_requested", "rejected"].includes(d.decision))
          bad("Invalid decision");
        const choices = reviewChoices.storedOptions(r, "options");
        if (!draftMatches(t, r)) bad("Draft changed; request a new review");
        if (!attachments.snapshotMatches(app, r))
          bad("Attachments changed; request a new review");
        const decisions = reviewChoices.decisions(
          choices,
          d.option_decisions,
          d.decision,
          r.getString("selection"),
        );
        r.set("option_decisions", decisions);
        if (choices.length) {
          d.option_decisions = decisions;
          d.options = choices;
        }
        r.set("status", d.decision);
        r.set("decision_note", d.note || "");
        r.set("decided_by", actor);
        r.set("decided_at", new Date().toISOString());
      } else r.set("status", "withdrawn");
      r.set("revision", r.getInt("revision") + 1);
      app.save(r);
      if (!isAgent) ownerTouch(t);
      // Review the frozen draft independently of completed internal work.
      // Only requested changes give a completed task more work to do.
      if (t.getString("status") !== "done" || d.decision === "changes_requested") {
        const transition = taskApproval(t, { status: "in_progress" }, "update");
        for (const field of Object.keys(transition.values)) t.set(field, transition.values[field]);
      }
      // Request changes hands the work back: the task is Ready (any earlier
      // hold reason is stale) so the assignee wakes with review_outcome. A
      // withdrawal, approval or rejection keeps the readiness it had, and a
      // work client cannot lift a bot hand-off limit stop this way.
      if (
        op === "decide" &&
        d.decision === "changes_requested" &&
        !t.getBool("handoff_limited")
      ) {
        t.set("readiness", "ready");
        t.set("waiting_reason", "");
      }
      t.set("revision", t.getInt("revision") + 1);
      app.save(t);
      webhooks.transition(app, t, oldTask, {
        outcome: r.getString("status"),
        review: r.id,
      });
      execution.invalidateStale(app, t, b, actor);
      event(app, r, b.action, b, actor);
      event(app, t, b.action, b, actor, {
        ...d,
        readiness: t.getString("readiness"),
        wake_generation: t.getInt("wake_generation"),
      });
      result = webhooks.reviewExport(app, r);
      return;
    }
    // review.restore is the Undo of an archive that withdrew a pending review:
    // one transaction un-archives the task and makes that same review pending
    // again. Two writes could not do it, because a plain un-archive of a Ready
    // task wakes its bot (reopened) in between.
    if (kind === "review" && op === "restore") {
      only(d, []);
      const r = get(app, "reviews", b.id);
      check(r, b);
      const status = r.getString("status");
      if (status !== "withdrawn")
        notRestorable(
          status === "pending"
            ? "it is already pending"
            : "it is decided (" + status + "), not withdrawn",
        );
      // Not active(): the task has to be archived.
      const t = get(app, "tasks", r.getString("task"));
      if (!t.getBool("archived")) notRestorable("its task is not archived");
      execution.guardTaskWrite(app, t, b, isAgent);
      const oldTask = webhooks.state(app, t);
      // The review's last event is the withdrawal an archive recorded (see
      // withdraw): a manual withdrawal, a draft edit or an attachment change
      // has no archived:true, and a restore leaves review.restore here.
      const last = latest(app, "events", "parent={:parent}", { parent: r.id });
      const changes = last ? webhooks.json(last, "changes", null) : null;
      if (
        !last ||
        last.getString("action") !== "review.withdraw" ||
        !changes ||
        changes.archived !== true
      )
        notRestorable("it was not withdrawn by archiving its task");
      const newest = latest(app, "reviews", "task={:task}", { task: t.id });
      if (!newest || newest.id !== r.id)
        notRestorable("its task has a newer review");
      if (oldTask.review) notRestorable("its task has a pending review");
      // Archiving leaves a Needs review task In progress, and a decision on
      // the restored review must still match its snapshot.
      const completedArchive = changes.task_was_done === true;
      if (t.getString("status") !== (completedArchive ? "done" : "in_progress"))
        notRestorable(
          "its task is no longer " + (completedArchive ? "Done" : "In progress") + " (" + t.getString("status") + ")",
        );
      if (!draftMatches(t, r))
        notRestorable("the task draft changed after the review was requested");
      if (!attachments.snapshotMatches(app, r))
        notRestorable(
          "the task attachments changed after the review was requested",
        );
      r.set("status", "pending");
      r.set("revision", r.getInt("revision") + 1);
      app.save(r);
      if (!isAgent) ownerTouch(t);
      t.set("archived", false);
      t.set("archived_at", "");
      t.set("archived_by", "");
      if (!completedArchive) t.set("status", "needs_review");
      t.set("revision", t.getInt("revision") + 1);
      app.save(t);
      // The pending review makes the task ineligible, so this never wakes: it
      // only advances the wake generation, like review.request.
      webhooks.transition(app, t, oldTask, {});
      execution.invalidateStale(app, t, b, actor);
      event(app, r, b.action, b, actor, { status: "pending" });
      event(app, t, b.action, b, actor, {
        archived: false,
        status: t.getString("status"),
        readiness: t.getString("readiness"),
        wake_generation: t.getInt("wake_generation"),
      });
      result = webhooks.reviewExport(app, r);
      return;
    }
    bad("Unknown action");
  };
  e.app.runInTransaction((app) => {
    if (!["task.delegate", "task.reply"].includes(b.action)) return apply(app, b);
    const task = get(app, "tasks", b.id);
    const reporter = claimer(b);
    execution.guardTaskWrite(app, task, b, isAgent);
    const delegate = b.action === "task.delegate";
    only(d, delegate ? ["assigned_agent", "title", "description", "labels"] : ["body"]);
    const receipt = webhooks.idempotent(app, {...b, data: {...d, reporter}}, () => {
      check(task, b);
      if (task.getBool("archived") || webhooks.terminal(task.getString("status")) ||
          task.getString("readiness") !== "ready") bad("An active Ready task is required");
      if (!(isAgent && b.execution) &&
          (webhooks.claimState(task) !== "live" || task.getString("claimed_by") !== reporter)) {
        const holder = task.getString("claimed_by");
        throw new ApiError(409, "Claim this task before delegating or replying" + (holder ? ". Current or last holder: " + holder : ""), {});
      }
      if (delegate) {
        if (task.getString("delegation_parent")) bad("Delegate from the coordinating task");
        if (!d.assigned_agent || !d.title) bad("assigned_agent and title are required");
        apply(app, {...b, action: "task.create", id: "", data: {...d, readiness: "ready", links: [task.id]}}, task);
        event(app, task, b.action, b, actor, {child: result.id, assigned_agent: result.assigned_agent});
        if (renewByClaimer(task, b)) app.save(task);
        return {id: result.id};
      }
      if (!task.getString("delegation_parent")) bad("Reply to a delegated task");
      if (typeof d.body !== "string" || !d.body.trim() || d.body.length > 20000) bad("A reply of 1–20000 characters is required");
      if (delegationReply(app, task)) throw new ApiError(409, "This delegation already has a reply", {});
      event(app, task, b.action, b, actor, {agent: task.getString("assigned_agent")});
      if (renewByClaimer(task, b)) app.save(task);
      return {id: task.id};
    }, true);
    result = delegate ? webhooks.linkedExport(app, "tasks", get(app, "tasks", receipt.id)) : delegationReply(app, task);
  });
  if (refusal) return e.json(409, refusal);
  return e.json(200, result);
}
// Shared with attachment operations so a review withdrawal is recorded the
// same way as a draft edit's.
const helpers = { pending, withdraw, ownerTouch };
function uploadInfo(e) {
  return attachments.uploadInfo(e);
}
function uploadFiles(e) {
  return attachments.uploadFiles(e, helpers);
}
module.exports = { read, write, uploadInfo, uploadFiles };
