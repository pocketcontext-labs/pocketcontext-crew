package crewruntime

import (
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const crewReleaseRemoved = "Tasks have no release field since Crew 0.23.0 (release_field_removed); use a label such as release-0.23.0"

var (
	crewCollectionNames = func() []string {
		out := []string{}
		out = append(out, whCollections...)
		out = append(out, "webhook_executions")
		out = append(out, attachCollections...)
		out = append(out, artifactCollections...)
		out = append(out,
			"agents",
			"agent_revisions",
			"buckets",
			"notes",
			"note_revisions",
			"tasks",
			"events",
			"reviews",
		)
		return out
	}()

	crewAllowedFields = map[string][]string{
		"agents":  {"name", "instructions", "archived"},
		"buckets": {"name", "purpose", "responsible_agent", "archived"},
		"notes":   {"title", "body", "links", "archived"},
		"tasks": {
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
		},
	}

	crewDerivedFields = map[string][]string{
		"agents":             {"webhook_active"},
		"agent_revisions":    {"edited_by"},
		"buckets":            {"responsible_agent_details"},
		"webhook_configs":    {"secret_configured", "url_configured", "receiver_host", "setup"},
		"webhook_executions": {"waiting_overdue", "lease_expired"},
		"webhook_bridges":    {"overdue"},
		"tasks":              {"path", "url", "claim_state", "last_saved_step", "webhook_holder", "delegation_reply"},
		"notes":              {"path", "url"},
		"reviews":            {"path", "url"},
		"upload_links":       {"state"},
		"artifacts":          {"pending_changes", "state", "expired", "path", "merged_into", "merged_at"},
		"settings":           {"storage_used_bytes", "max_file_bytes", "max_active_attachments"},
	}

	crewRedactedFields = []string{"url", "secret", "secret_ciphertext"}
	crewTaskStatuses   = []string{"todo", "in_progress", "needs_review", "done", "wont_do"}

	reControlChars = regexp.MustCompile("[\x00-\x1f\x7f]")
	reRFC3339Full  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$`)
)

func registerCrewAPI(app core.App) {
	app.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.POST("/api/crew/read", crewReadHandler).Bind(apis.RequireAuth("users"))
		e.Router.POST("/api/crew/write", func(re *core.RequestEvent) error {
			return crewWriteHandler(re, false)
		}).Bind(apis.RequireAuth("users"), apis.BodyLimit(attachMaxRequestBytes))
		e.Router.POST("/api/crew/agent-write", func(re *core.RequestEvent) error {
			return crewWriteHandler(re, true)
		}).Bind(apis.RequireAuth("users"), apis.BodyLimit(attachMaxRequestBytes))
		e.Router.POST("/api/crew/upload-link/info", attachmentsUploadInfo).Bind(apis.BodyLimit(4096))
		e.Router.POST("/api/crew/upload-link/upload", func(re *core.RequestEvent) error {
			return attachmentsUploadFiles(re, crewReviewHelpers())
		}).Bind(apis.BodyLimit(attachMaxRequestBytes))
		e.Router.GET("/api/crew/artifact-links", artifactsLinksRoute).Bind(apis.RequireAuth("users"))
		return e.Next()
	})
}

func crewReviewHelpers() attachmentReviewHooks {
	return attachmentReviewHooks{
		pending:    crewPendingReviews,
		withdraw:   crewWithdrawPending,
		ownerTouch: crewOwnerTouch,
	}
}

func crewClaimUntil() string {
	return formatTimeISO(time.Now().UTC().Add(crewSessionLeaseDur))
}

func crewClaimer(b map[string]any) (string, error) {
	name := strings.TrimSpace(strField(b, "reported_agent"))
	if name == "" {
		return "", badRequestErr("reported_agent (your session name) is required to claim")
	}
	return name, nil
}

func crewClaimRefusal(t *core.Record, code, message string) map[string]any {
	return map[string]any{
		"status":  409,
		"message": message,
		"data": map[string]any{
			"reason":      map[string]any{"code": code, "message": message},
			"claimed_by":  t.GetString("claimed_by"),
			"claim_until": t.GetString("claim_until"),
		},
	}
}

func crewRenewByClaimer(t *core.Record, b map[string]any) bool {
	rep := strings.TrimSpace(strField(b, "reported_agent"))
	if whClaimState(t) != "live" || rep == "" || rep != t.GetString("claimed_by") {
		return false
	}
	t.Set("claim_until", crewClaimUntil())
	return true
}

func crewRenewAfterAttachment(app core.App, b map[string]any) {
	d, _ := asMap(b["data"])
	action := strField(b, "action")
	id := ""
	if action == "attachment.add" {
		id = strField(d, "task")
	} else if action == "attachment.archive" || action == "attachment.restore" {
		if a := findRecordOrNil(app, "crew_attachments", strField(b, "id")); a != nil && a.GetString("parent_kind") == "task" {
			id = a.GetString("parent")
		}
	}
	if !reCrewRecordID.MatchString(id) {
		return
	}
	t := findRecordOrNil(app, "crew_tasks", id)
	if t == nil {
		return
	}
	if crewRenewByClaimer(t, b) {
		_ = app.Save(t)
	}
}

func crewOnlyKeys(o map[string]any, allowed []string) error {
	for k := range o {
		if !slices.Contains(allowed, k) {
			return badRequestErr("Unsupported field: " + k)
		}
	}
	return nil
}

func crewGet(app core.App, col string, id any) (*core.Record, error) {
	s, ok := asString(id)
	if !ok || !reCrewRecordID.MatchString(s) {
		return nil, notFoundErr("Record not found")
	}
	r, err := app.FindRecordById("crew_"+col, s)
	if err != nil {
		return nil, notFoundErr("Record not found")
	}
	return r, nil
}

func crewCheckRev(r *core.Record, b map[string]any) error {
	exp, ok := asInt(b["expected_revision"])
	if !ok || exp != r.GetInt("revision") {
		return apis.NewApiError(http.StatusConflict, "Revision conflict; reread and reassess", map[string]any{})
	}
	return nil
}

func crewRecordEvent(app core.App, r *core.Record, action string, b map[string]any, actor string, changes map[string]any) (*core.Record, error) {
	col, err := app.FindCollectionByNameOrId("crew_events")
	if err != nil {
		return nil, err
	}
	ev := core.NewRecord(col)
	ev.Set("parent", r.Id)
	ev.Set("action", action)
	d, _ := asMap(b["data"])
	ev.Set("body", strField(d, "body"))
	ev.Set("actor", actor)
	ev.Set("reported_agent", strField(b, "reported_agent"))
	ev.Set("reason", strField(b, "reason"))
	if changes != nil {
		ev.Set("changes", changes)
	} else if d != nil {
		ev.Set("changes", d)
	} else {
		ev.Set("changes", map[string]any{})
	}
	ev.Set("revision", 1)
	if err := app.Save(ev); err != nil {
		return nil, err
	}
	return ev, nil
}

func crewOwnerTouch(t *core.Record) {
	t.Set("bot_handoffs", 0)
	t.Set("handoff_limited", false)
}

func crewActive(app core.App, col string, id any) (*core.Record, error) {
	s := ""
	if v, ok := asString(id); ok {
		s = v
	}
	if s == "" {
		return nil, nil
	}
	r, err := crewGet(app, col, s)
	if err != nil {
		return nil, err
	}
	if r.GetBool("archived") {
		return nil, badRequestErr("Restore the " + col + " record first")
	}
	return r, nil
}

func crewResolveAgent(app core.App, ref any) (string, error) {
	if ref == nil {
		return "", nil
	}
	s, ok := asString(ref)
	if !ok || len(s) > 200 {
		return "", badRequestErr("Agent must be an ID, exact name, null or empty string")
	}
	if s == "" {
		return "", nil
	}
	if reCrewRecordID.MatchString(s) {
		ids, err := app.FindRecordsByFilter("crew_agents", "id={:id}", "", 1, 0, dbx.Params{"id": s})
		if err == nil && len(ids) > 0 {
			return ids[0].Id, nil
		}
	}
	rows, err := app.FindRecordsByFilter("crew_agents", "name={:name}", "", 2, 0, dbx.Params{"name": s})
	if err != nil || len(rows) == 0 {
		return "", badRequestErr("Agent not found")
	}
	if len(rows) > 1 {
		return "", badRequestErr("Agent name is ambiguous; use an agent ID")
	}
	return rows[0].Id, nil
}

func crewBucketExport(app core.App, r *core.Record) map[string]any {
	res := r.PublicExport()
	id := r.GetString("responsible_agent")
	if id != "" {
		if a := findRecordOrNil(app, "crew_agents", id); a != nil {
			res["responsible_agent_details"] = map[string]any{"id": a.Id, "name": a.GetString("name")}
			return res
		}
	}
	res["responsible_agent_details"] = nil
	return res
}

func crewLinkTarget(app core.App, id string) string {
	for _, col := range []string{"tasks", "notes"} {
		if findRecordOrNil(app, "crew_"+col, id) != nil {
			return col
		}
	}
	return ""
}

func crewValidateLinks(app core.App, r *core.Record, links []string) error {
	for _, id := range links {
		if !reCrewRecordID.MatchString(id) {
			q, _ := marshalNoEscape(id)
			return badRequestErr("Link " + q + " is not a task or note ID (unknown_link)")
		}
		if r != nil && r.Id == id {
			return badRequestErr("A record cannot link to itself (self_link)")
		}
		if crewLinkTarget(app, id) == "" {
			return badRequestErr("Link " + id + " is not a task or note (unknown_link)")
		}
	}
	return nil
}

func crewValidateData(app core.App, col string, d map[string]any, r *core.Record) error {
	if hasKey(d, "archived") {
		if _, ok := asBool(d["archived"]); !ok {
			return badRequestErr("archived must be boolean")
		}
	}
	for _, k := range []string{"labels", "links"} {
		if !hasKey(d, k) {
			continue
		}
		var strs []string
		switch v := d[k].(type) {
		case []string:
			strs = v
		case []any:
			if len(v) > 100 {
				return badRequestErr(k + " must contain at most 100 short strings")
			}
			for _, item := range v {
				s, ok := asString(item)
				if !ok || len(s) > 500 {
					return badRequestErr(k + " must contain at most 100 short strings")
				}
				strs = append(strs, s)
			}
		default:
			return badRequestErr(k + " must contain at most 100 short strings")
		}
		if len(strs) > 100 {
			return badRequestErr(k + " must contain at most 100 short strings")
		}
		for _, s := range strs {
			if len(s) > 500 {
				return badRequestErr(k + " must contain at most 100 short strings")
			}
		}
		if k == "labels" {
			for _, x := range strs {
				if strings.ToLower(x) == "human" {
					return badRequestErr("Human is derived from pending reviews")
				}
			}
		}
		if k == "links" {
			if err := crewValidateLinks(app, r, strs); err != nil {
				return err
			}
		}
	}
	if hasKey(d, "instructions") {
		ins, ok := asString(d["instructions"])
		if !ok || len(ins) > crewAgentMaxBody {
			return badRequestErr("instructions must be Markdown up to 100000 characters")
		}
	}
	if hasKey(d, "readiness") {
		rd, ok := asString(d["readiness"])
		if !ok || (rd != "waiting" && rd != "ready") {
			return badRequestErr("readiness must be ready, or on_hold (stored as waiting)")
		}
	}
	if hasKey(d, "waiting_reason") {
		wr, ok := asString(d["waiting_reason"])
		if !ok || len(wr) > 2000 {
			return badRequestErr("Invalid waiting_reason")
		}
	}
	if strField(d, "status") == "needs_review" {
		return badRequestErr("Use review.request to enter Needs review")
	}
	if ra := strField(d, "responsible_agent"); ra != "" && ra != r.GetString("responsible_agent") {
		if _, err := crewActive(app, "agents", ra); err != nil {
			return err
		}
	}
	if aa := strField(d, "assigned_agent"); aa != "" && aa != r.GetString("assigned_agent") {
		if _, err := crewActive(app, "agents", aa); err != nil {
			return err
		}
	}
	return nil
}

func crewTrimmedText(values map[string]any, k string, max int) error {
	if !hasKey(values, k) {
		return nil
	}
	s, ok := asString(values[k])
	if !ok {
		return badRequestErr(k + " must be a string")
	}
	v := strings.TrimSpace(s)
	if len(v) > max || reControlChars.MatchString(v) {
		return badRequestErr(k + " must be at most " + formatInt(max) + " characters on one line")
	}
	values[k] = v
	return nil
}

func crewHasApproval(r *core.Record) bool {
	return r.GetString("review_mode") != "" || r.GetString("approved_by") != "" || r.GetString("approved_at") != ""
}

type taskApprovalResult struct {
	values  map[string]any
	stamped bool
	cleared bool
}

func crewTaskApproval(r *core.Record, values map[string]any, op string) (taskApprovalResult, error) {
	out := make(map[string]any, len(values)+3)
	for k, v := range values {
		out[k] = v
	}
	if err := crewTrimmedText(out, "approved_by", 100); err != nil {
		return taskApprovalResult{}, err
	}
	if hasKey(out, "review_mode") {
		rm, ok := asString(out["review_mode"])
		if !ok || (rm != "" && rm != "crew" && rm != "in_session") {
			return taskApprovalResult{}, badRequestErr("review_mode must be crew, in_session or an empty string")
		}
	}
	fresh := op == "create"
	oldStatus := ""
	oldMode := ""
	if !fresh {
		oldStatus = r.GetString("status")
		oldMode = r.GetString("review_mode")
	}
	status := oldStatus
	if fresh {
		status = "todo"
	}
	if hasKey(out, "status") {
		status = strField(out, "status")
	}
	if !hasKey(out, "review_mode") && !fresh && status != "done" && (oldStatus == "done" || oldMode == "in_session") && crewHasApproval(r) {
		if strField(out, "approved_by") != "" {
			return taskApprovalResult{}, badRequestErr("approved_by needs review_mode in_session")
		}
		out["review_mode"] = ""
		out["approved_by"] = ""
		out["approved_at"] = ""
		return taskApprovalResult{values: out, cleared: true}, nil
	}
	mode := oldMode
	if hasKey(out, "review_mode") {
		mode = strField(out, "review_mode")
	}
	if mode != "in_session" {
		if strField(out, "approved_by") != "" {
			return taskApprovalResult{}, badRequestErr("approved_by needs review_mode in_session")
		}
		if oldMode == "in_session" {
			out["approved_by"] = ""
			out["approved_at"] = ""
			return taskApprovalResult{values: out, cleared: true}, nil
		}
		return taskApprovalResult{values: out}, nil
	}
	if status != "done" {
		return taskApprovalResult{}, badRequestErr("review_mode in_session requires status done")
	}
	already := oldMode == "in_session" && oldStatus == "done"
	if !already {
		out["approved_at"] = nowISO()
	}
	by := ""
	if hasKey(out, "approved_by") {
		by = strField(out, "approved_by")
	} else if !fresh {
		by = r.GetString("approved_by")
	}
	if by == "" {
		out["approved_by"] = "owner"
	}
	return taskApprovalResult{values: out, stamped: !already}, nil
}

func crewSnapshotNote(app core.App, n *core.Record, b map[string]any, actor string) error {
	col, err := app.FindCollectionByNameOrId("crew_note_revisions")
	if err != nil {
		return err
	}
	r := core.NewRecord(col)
	for _, k := range []string{"title", "body", "links", "revision"} {
		r.Set(k, n.Get(k))
	}
	r.Set("note", n.Id)
	r.Set("actor", actor)
	r.Set("reported_agent", strField(b, "reported_agent"))
	r.Set("reason", strField(b, "reason"))
	return app.Save(r)
}

func crewSnapshotAgent(app core.App, a *core.Record, b map[string]any, actor string) error {
	col, err := app.FindCollectionByNameOrId("crew_agent_revisions")
	if err != nil {
		return err
	}
	r := core.NewRecord(col)
	r.Set("agent", a.Id)
	r.Set("name", a.GetString("name"))
	r.Set("instructions", a.GetString("instructions"))
	r.Set("revision", a.GetInt("revision"))
	r.Set("actor", actor)
	r.Set("reported_agent", strField(b, "reported_agent"))
	r.Set("reason", strField(b, "reason"))
	return app.Save(r)
}

func crewPendingReviews(app core.App, taskID string) []*core.Record {
	rows, err := app.FindRecordsByFilter("crew_reviews", `task={:task} && status="pending"`, "", 100, 0, dbx.Params{"task": taskID})
	if err != nil {
		return nil
	}
	return rows
}

func crewWithdrawPending(app core.App, t *core.Record, b map[string]any, actor string) error {
	d, _ := asMap(b["data"])
	for _, r := range crewPendingReviews(app, t.Id) {
		r.Set("status", "withdrawn")
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return err
		}
		status := strField(d, "status")
		if status == "" {
			status = t.GetString("status")
		}
		var changes map[string]any
		if d != nil && boolField(d, "archived") && status == "done" {
			changes = make(map[string]any, len(d)+1)
			for k, v := range d {
				changes[k] = v
			}
			changes["task_was_done"] = true
		}
		if _, err := crewRecordEvent(app, r, "review.withdraw", b, actor, changes); err != nil {
			return err
		}
	}
	return nil
}

func crewLatestRecord(app core.App, col, filter string, params dbx.Params) *core.Record {
	rows, err := app.FindRecordsByFilter("crew_"+col, filter, "-@rowid", 1, 0, params)
	if err != nil || len(rows) == 0 {
		return nil
	}
	return rows[0]
}

func crewDraftMatches(t, r *core.Record) bool {
	tSel := t.GetString("draft_selection")
	if tSel == "" {
		tSel = "any"
	}
	rSel := r.GetString("selection")
	if rSel == "" {
		rSel = "any"
	}
	if t.GetString("draft") != r.GetString("draft") || tSel != rSel || t.GetString("draft_recipient") != r.GetString("recipient") {
		return false
	}
	tOpts, err1 := reviewStoredOptions(t, "draft_options")
	rOpts, err2 := reviewStoredOptions(r, "options")
	if err1 != nil || err2 != nil {
		return false
	}
	tJSON, _ := marshalNoEscape(tOpts)
	rJSON, _ := marshalNoEscape(rOpts)
	return tJSON == rJSON
}

func crewNotRestorable(why string) error {
	msg := "This review cannot be restored: " + why
	return apis.NewApiError(http.StatusConflict, msg, map[string]any{
		"reason": validation.NewError("review_not_restorable", msg),
	})
}

func crewProjectableFields(app core.App, col string) ([]string, error) {
	out := []string{"collectionId", "collectionName"}
	collection, err := app.FindCollectionByNameOrId("crew_" + col)
	if err != nil {
		return nil, err
	}
	for _, f := range collection.Fields {
		if !f.GetHidden() && !slices.Contains(crewRedactedFields, f.GetName()) {
			out = append(out, f.GetName())
		}
	}
	out = append(out, crewDerivedFields[col]...)
	return out, nil
}

func crewProjection(app core.App, col string, requested any, present bool) ([]string, error) {
	if !present {
		return nil, nil
	}
	arr, ok := asSlice(requested)
	if !ok || len(arr) == 0 || len(arr) > 50 {
		return nil, badRequestErr("fields must be a non-empty array of at most 50 field names")
	}
	allowed, err := crewProjectableFields(app, col)
	if err != nil {
		return nil, err
	}
	keep := []string{"id", "revision"}
	for _, raw := range arr {
		f, ok := asString(raw)
		if !ok || f == "" {
			return nil, badRequestErr("fields must be a non-empty array of at most 50 field names")
		}
		if !slices.Contains(allowed, f) {
			return nil, badRequestErr("Unknown or unavailable field for " + col + ": " + f)
		}
		if !slices.Contains(keep, f) {
			keep = append(keep, f)
		}
	}
	return keep, nil
}

func crewPick(value map[string]any, keep []string) map[string]any {
	out := make(map[string]any, len(keep))
	for _, k := range keep {
		if v, ok := value[k]; ok {
			out[k] = v
		}
	}
	return out
}

func crewSinceFilter(value any) (string, error) {
	s, ok := asString(value)
	if !ok || len(s) > 64 {
		return "", badRequestErr("Invalid changed_since")
	}
	if !reRFC3339Full.MatchString(s) {
		return "", badRequestErr("changed_since must be an RFC3339 timestamp")
	}
	t, ok := parseTimeISO(s)
	if !ok {
		return "", badRequestErr("changed_since must be an RFC3339 timestamp")
	}
	return strings.Replace(formatTimeISO(t), "T", " ", 1), nil
}

func crewActionableOverdue(app core.App, r *core.Record) bool {
	if !boolField(bridgeExported(r), "overdue") {
		return false
	}
	t, err := crewGet(app, "tasks", r.GetString("task_id"))
	if err != nil {
		return false
	}
	if t.GetBool("archived") || whTerminal(t.GetString("status")) || t.GetInt("wake_generation") != r.GetInt("generation") {
		return false
	}
	created := t.GetString("created_by_agent")
	recipient := r.GetString("recipient_agent")
	if created != "" && recipient != "" {
		if ag, err := crewGet(app, "agents", recipient); err == nil && ag.GetString("name") == created {
			return false
		}
	}
	return true
}

func crewDelegationReply(app core.App, task *core.Record) map[string]any {
	if task.GetString("delegation_parent") == "" {
		return nil
	}
	rows, err := app.FindRecordsByFilter("crew_events", "parent={:id} && action='task.reply'", "-created", 1, 0, dbx.Params{"id": task.Id})
	if err != nil || len(rows) == 0 {
		return nil
	}
	ev := rows[0]
	ch := recordJSONMap(ev, "changes")
	return map[string]any{
		"event_id":       ev.Id,
		"body":           ev.GetString("body"),
		"agent":          ch["agent"],
		"reported_agent": ev.GetString("reported_agent"),
		"created":        ev.GetString("created"),
	}
}

func crewAddChatContext(app core.App, task *core.Record, value map[string]any, keep []string) {
	if keep == nil {
		return
	}
	if slices.Contains(keep, "delegation_reply") {
		if rep := crewDelegationReply(app, task); rep != nil {
			value["delegation_reply"] = rep
		} else {
			value["delegation_reply"] = nil
		}
	}
	if slices.Contains(keep, "webhook_holder") {
		if holder := execChatHolder(app, task); holder != nil {
			value["webhook_holder"] = holder.name
		} else {
			value["webhook_holder"] = ""
		}
	}
	if slices.Contains(keep, "last_saved_step") {
		var step struct {
			Body string `db:"body"`
		}
		_ = app.DB().NewQuery(
			"SELECT COALESCE((SELECT json_extract(changes,'$.body') FROM crew_events WHERE parent={:task} AND action='task.comment' ORDER BY created DESC, rowid DESC LIMIT 1), '') AS body",
		).Bind(dbx.Params{"task": task.Id}).One(&step)
		value["last_saved_step"] = step.Body
	}
}

func crewReadHandler(e *core.RequestEvent) error {
	b, err := requestBodyMap(e)
	if err != nil {
		return err
	}
	if hasKey(b, "release") {
		return badRequestErr(crewReleaseRemoved)
	}
	if err := crewOnlyKeys(b, []string{
		"collection", "id", "parent", "query", "archived", "offset",
		"responsible_agent", "limit", "fields", "assigned_agent",
		"status", "readiness", "label", "changed_since", "overdue",
		"agent", "claim_state", "ids",
	}); err != nil {
		return err
	}
	col := strField(b, "collection")
	if hasKey(b, "ids") && col != "references" {
		return badRequestErr("ids is only supported for the references collection")
	}
	if col == "references" {
		if err := crewOnlyKeys(b, []string{"collection", "ids"}); err != nil {
			return err
		}
		res, err := referencesResolve(e.App, b["ids"])
		if err != nil {
			return err
		}
		return e.JSON(http.StatusOK, res)
	}
	if col == "capabilities" {
		return e.JSON(http.StatusOK, capabilitiesDescribe(strField(b, "id")))
	}
	if col == "custom_domain" {
		return e.JSON(http.StatusOK, map[string]any{
			"hostname":    strings.ToLower(strings.TrimSuffix(strings.TrimSpace(os.Getenv("DROP_CUSTOM_DOMAIN")), ".")),
			"manage_url":  strings.TrimSpace(os.Getenv("DROP_APP_MANAGE_URL")),
			"support_url": strings.TrimSpace(os.Getenv("DROP_APP_SUPPORT_URL")),
		})
	}
	if !slices.Contains(crewCollectionNames, col) {
		return badRequestErr("Unknown collection")
	}

	params := dbx.Params{}
	var clauses []string
	var sqlClauses []string

	if hasKey(b, "responsible_agent") {
		if col != "buckets" {
			return badRequestErr("Responsible agent filter is only supported for buckets")
		}
		ag, err := crewResolveAgent(e.App, b["responsible_agent"])
		if err != nil {
			return err
		}
		params["agent"] = ag
		clauses = append(clauses, "responsible_agent={:agent}")
	}
	for _, k := range []string{"assigned_agent", "status", "readiness", "label", "claim_state"} {
		if hasKey(b, k) && col != "tasks" {
			return badRequestErr(k + " filter is only supported for tasks")
		}
	}
	if hasKey(b, "assigned_agent") {
		ag, err := crewResolveAgent(e.App, b["assigned_agent"])
		if err != nil {
			return err
		}
		params["assigned"] = ag
		clauses = append(clauses, "assigned_agent={:assigned}")
		sqlClauses = append(sqlClauses, "COALESCE([[assigned_agent]],'')={:assigned}")
	}
	if hasKey(b, "status") {
		var statuses []string
		if arr, ok := asSlice(b["status"]); ok {
			for _, item := range arr {
				s, ok := asString(item)
				if !ok || !slices.Contains(crewTaskStatuses, s) {
					return badRequestErr("status must be one or more of " + strings.Join(crewTaskStatuses, ", "))
				}
				statuses = append(statuses, s)
			}
		} else if s, ok := asString(b["status"]); ok && slices.Contains(crewTaskStatuses, s) {
			statuses = []string{s}
		} else {
			return badRequestErr("status must be one or more of " + strings.Join(crewTaskStatuses, ", "))
		}
		if len(statuses) == 0 || len(statuses) > len(crewTaskStatuses) {
			return badRequestErr("status must be one or more of " + strings.Join(crewTaskStatuses, ", "))
		}
		keys := make([]string, len(statuses))
		pbParts := make([]string, len(statuses))
		for i, x := range statuses {
			k := "status" + formatInt(i)
			params[k] = x
			keys[i] = "{:" + k + "}"
			pbParts[i] = "status=" + keys[i]
		}
		clauses = append(clauses, "("+strings.Join(pbParts, " || ")+")")
		sqlClauses = append(sqlClauses, "[[status]] IN ("+strings.Join(keys, ",")+")")
	}
	if hasKey(b, "readiness") {
		rd, ok := asString(b["readiness"])
		if !ok || (rd != "waiting" && rd != "on_hold" && rd != "ready") {
			return badRequestErr("readiness must be on_hold (waiting) or ready")
		}
		if rd == "on_hold" {
			rd = "waiting"
		}
		params["readiness"] = rd
		clauses = append(clauses, "readiness={:readiness}")
		sqlClauses = append(sqlClauses, "[[readiness]]={:readiness}")
	}
	if hasKey(b, "label") {
		lbl, ok := asString(b["label"])
		if !ok || lbl == "" || len(lbl) > 500 {
			return badRequestErr("label must be a non-empty string")
		}
		params["label"] = lbl
		sqlClauses = append(sqlClauses, "EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid([[labels]]) AND json_type([[labels]])='array' THEN [[labels]] ELSE '[]' END) AS label WHERE label.type='text' AND label.value={:label})")
	}
	if hasKey(b, "claim_state") {
		params["now"] = nowISO()
		cs, ok := asString(b["claim_state"])
		if !ok {
			return badRequestErr("claim_state must be live, expired or an empty string")
		}
		switch cs {
		case "live":
			clauses = append(clauses, "claim_until>{:now}")
			sqlClauses = append(sqlClauses, "COALESCE([[claim_until]],'')>{:now}")
		case "expired":
			clauses = append(clauses, "((claimed_by!='' || claim_until!='') && claim_until<={:now})")
			sqlClauses = append(sqlClauses, "((COALESCE([[claimed_by]],'')!='' OR COALESCE([[claim_until]],'')!='') AND COALESCE([[claim_until]],'')<={:now})")
		case "":
			clauses = append(clauses, "claimed_by='' && claim_until=''")
			sqlClauses = append(sqlClauses, "COALESCE([[claimed_by]],'')='' AND COALESCE([[claim_until]],'')=''")
		default:
			return badRequestErr("claim_state must be live, expired or an empty string")
		}
	}
	if hasKey(b, "changed_since") {
		since, err := crewSinceFilter(b["changed_since"])
		if err != nil {
			return err
		}
		params["since"] = since
		clauses = append(clauses, "updated>={:since}")
		sqlClauses = append(sqlClauses, "[[updated]]>={:since}")
	}
	limit := 100
	if hasKey(b, "limit") {
		l, ok := asInt(b["limit"])
		if !ok || l < 1 || l > 100 {
			return badRequestErr("limit must be an integer from 1 to 100")
		}
		limit = l
	}
	keep, err := crewProjection(e.App, col, b["fields"], hasKey(b, "fields"))
	if err != nil {
		return err
	}
	if idVal := strField(b, "id"); idVal != "" {
		resolvedID := idVal
		if col == "agents" && !reCrewRecordID.MatchString(idVal) {
			if ag, err := agentFindByRef(e.App, idVal); err == nil && ag != nil {
				resolvedID = ag.Id
			} else {
				resolvedID = "__no_match__"
			}
		}
		clauses = append(clauses, "id={:id}")
		sqlClauses = append(sqlClauses, "[[id]]={:id}")
		params["id"] = resolvedID
	}
	if parentVal := strField(b, "parent"); parentVal != "" {
		key := "parent"
		switch col {
		case "tasks":
			key = "delegation_parent"
		case "notes":
			key = "bucket"
		case "note_revisions":
			key = "note"
		case "agent_revisions":
			key = "agent"
		case "reviews", "webhook_executions":
			key = "task"
		case "webhook_deliveries", "webhook_bridges":
			key = "config"
		case "webhook_attempts":
			key = "delivery"
		case "events", "attachments", "upload_links":
			key = "parent"
		default:
			return badRequestErr("Invalid parent filter")
		}
		clauses = append(clauses, key+"={:parent}")
		if col == "tasks" {
			sqlClauses = append(sqlClauses, "[[delegation_parent]]={:parent}")
		}
		if col == "agent_revisions" {
			ag, err := agentFindByRef(e.App, parentVal)
			if err != nil {
				return err
			}
			params["parent"] = ag.Id
		} else {
			params["parent"] = parentVal
		}
	}
	archived := boolField(b, "archived")
	if col == "agents" || col == "buckets" || col == "tasks" || col == "attachments" || col == "artifacts" {
		if archived {
			clauses = append(clauses, "archived=true")
			sqlClauses = append(sqlClauses, "[[archived]]=TRUE")
		} else {
			clauses = append(clauses, "archived=false")
			sqlClauses = append(sqlClauses, "[[archived]]=FALSE")
		}
	}
	if col == "notes" {
		if archived {
			clauses = append(clauses, "(archived=true || bucket.archived=true)")
		} else {
			clauses = append(clauses, "(archived=false && bucket.archived=false)")
		}
	}
	if qVal := strField(b, "query"); qVal != "" {
		params["q"] = qVal
		var searchFields []string
		switch col {
		case "notes", "artifacts":
			searchFields = []string{"title", "body"}
		case "tasks":
			searchFields = []string{"title", "description", "draft"}
		case "agents", "buckets", "attachments":
			searchFields = []string{"name"}
		}
		if len(searchFields) == 0 {
			return badRequestErr("Search not supported here")
		}
		pbParts := make([]string, len(searchFields))
		sqlParts := make([]string, len(searchFields))
		for i, k := range searchFields {
			pbParts[i] = k + " ~ {:q}"
			sqlParts[i] = "[[" + k + "]] LIKE {:qlike} ESCAPE '\\'"
		}
		clauses = append(clauses, "("+strings.Join(pbParts, " || ")+")")
		qlike := qVal
		if !strings.Contains(qVal, "%") {
			esc := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(qVal)
			qlike = "%" + esc + "%"
		}
		params["qlike"] = qlike
		sqlClauses = append(sqlClauses, "("+strings.Join(sqlParts, " OR ")+")")
	}
	offset := 0
	if off, ok := asInt(b["offset"]); ok && off >= 0 {
		offset = off
	}
	if hasKey(b, "overdue") {
		if col != "webhook_bridges" {
			return badRequestErr("overdue filter is only supported for webhook_bridges")
		}
		ov, ok := asBool(b["overdue"])
		if !ok || !ov {
			return badRequestErr("overdue must be true")
		}
		clauses = append(clauses, "event_type='task.wake' && recipient_received_at='' && parent_received_at='' && (state='wake_prepared' || state='send_prepared')")
	}

	var rows []*core.Record
	if hasKey(b, "overdue") {
		all, err := e.App.FindRecordsByFilter("crew_webhook_bridges", strings.Join(clauses, " && "), "-created", 0, 0, params)
		if err != nil {
			return err
		}
		var filtered []*core.Record
		for _, r := range all {
			if crewActionableOverdue(e.App, r) {
				filtered = append(filtered, r)
			}
		}
		if offset < len(filtered) {
			end := offset + limit + 1
			if end > len(filtered) {
				end = len(filtered)
			}
			rows = filtered[offset:end]
		}
	} else if col == "tasks" && hasKey(b, "label") {
		q := e.App.RecordQuery("crew_tasks")
		for _, clause := range sqlClauses {
			q = q.AndWhere(dbx.NewExp(clause, params))
		}
		if err := q.OrderBy("created DESC", "id DESC").Limit(int64(limit + 1)).Offset(int64(offset)).All(&rows); err != nil {
			return err
		}
	} else {
		sortExpr := "-created"
		if col == "note_revisions" || col == "agent_revisions" {
			sortExpr = "-revision"
		} else if col == "attachments" {
			sortExpr = "position"
		}
		rows, err = e.App.FindRecordsByFilter("crew_"+col, strings.Join(clauses, " && "), sortExpr, limit+1, offset, params)
		if err != nil {
			return err
		}
	}

	showWebhook := col == "agents" && (keep == nil || slices.Contains(keep, "webhook_active"))
	var automatic map[string]bool
	if showWebhook {
		automatic = whAutomaticAgents(e.App)
	}
	takeCount := len(rows)
	if takeCount > limit {
		takeCount = limit
	}
	items := make([]map[string]any, 0, takeCount)
	for _, r := range rows[:takeCount] {
		if showWebhook {
			val := r.PublicExport()
			val["webhook_active"] = !boolField(val, "archived") && automatic[r.Id]
			if keep != nil {
				items = append(items, crewPick(val, keep))
			} else {
				items = append(items, val)
			}
			continue
		}
		var val map[string]any
		switch {
		case col == "buckets":
			val = crewBucketExport(e.App, r)
		case slices.Contains(whCollections, col):
			val = whExported(r, e.App)
		case col == "webhook_executions":
			val = execExported(r)
		case slices.Contains(attachCollections, col):
			val = attachmentsExported(r, e.App)
		case col == "artifacts":
			val = artifactExported(r, e.App)
		case col == "tasks" || col == "notes":
			val = whLinkedExport(e.App, col, r)
		case col == "reviews":
			val = whReviewExport(e.App, r)
		case col == "agent_revisions":
			val = agentExportRevision(r)
		default:
			val = r.PublicExport()
		}
		if col == "tasks" {
			crewAddChatContext(e.App, r, val, keep)
		}
		if keep != nil {
			items = append(items, crewPick(val, keep))
		} else {
			items = append(items, val)
		}
	}
	var nextOffset any = nil
	if len(rows) > limit {
		nextOffset = offset + limit
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":       items,
		"has_more":    len(rows) > limit,
		"next_offset": nextOffset,
	})
}

func crewWriteHandler(e *core.RequestEvent, isAgent bool) error {
	ct := strings.ToLower(e.Request.Header.Get("Content-Type"))
	if !strings.HasPrefix(ct, "multipart/form-data") && e.Request.ContentLength > 33554432 {
		return apis.NewApiError(http.StatusRequestEntityTooLarge, "JSON writes are limited to 32 MiB; send files as multipart", map[string]any{})
	}
	rawBody, err := requestBodyMap(e)
	if err != nil {
		return err
	}
	b, err := capabilitiesNormalizeEnvelope(rawBody)
	if err != nil {
		return err
	}
	if err := crewOnlyKeys(b, []string{
		"action", "id", "expected_revision", "reported_agent",
		"reason", "data", "idempotency_key", "execution",
	}); err != nil {
		return err
	}
	action, okAct := asString(b["action"])
	repOK := true
	if hasKey(b, "reported_agent") && b["reported_agent"] != nil {
		s, ok := asString(b["reported_agent"])
		repOK = ok && len(s) <= 200
	}
	reasonOK := true
	if hasKey(b, "reason") && b["reason"] != nil {
		s, ok := asString(b["reason"])
		reasonOK = ok && len(s) <= 2000
	}
	if !okAct || !repOK || !reasonOK {
		return badRequestErr("Invalid attribution")
	}
	var d map[string]any
	if hasKey(b, "data") && b["data"] != nil {
		var ok bool
		d, ok = asMap(b["data"])
		if !ok {
			return badRequestErr("data must be an object")
		}
	} else {
		d = map[string]any{}
		b["data"] = d
	}

	if isAgent && action == "upload_link.create" {
		return forbiddenErr("Create upload links in the owner UI")
	}
	if isAgent && action == "mcp.redirect_exceptions.update" {
		return forbiddenErr("Change MCP callback settings in the owner UI")
	}
	if isAgent && action == "starter.setup" {
		return forbiddenErr("Set up the starter crew in the owner UI")
	}
	if isAgent && slices.Contains(artifactOwnerActions, action) {
		return forbiddenErr(artifactOwnerOnlyMessage)
	}
	files, err := attachmentsCollect(e, b)
	if err != nil {
		return err
	}
	prefix := "owner:"
	if isAgent {
		prefix = "mcp:"
	}
	actor := prefix + e.Auth.Id
	helpers := crewReviewHelpers()

	var result map[string]any
	var refusal map[string]any

	var apply func(app core.App, b map[string]any, delegationParent *core.Record) error
	apply = func(app core.App, b map[string]any, delegationParent *core.Record) error {
		d, _ := asMap(b["data"])
		if d == nil {
			d = map[string]any{}
		}
		action := strField(b, "action")
		if slices.Contains(attachActions, action) {
			res, err := attachmentsHandle(app, e, b, actor, isAgent, files, helpers)
			if err != nil {
				return err
			}
			result = res
			crewRenewAfterAttachment(app, b)
			return nil
		}
		if slices.Contains(artifactActions, action) {
			res, err := artifactsHandle(app, b, actor, isAgent, files)
			if err != nil {
				return err
			}
			result = res
			return nil
		}
		if strings.HasPrefix(action, "execution.") {
			res, err := execHandle(app, b, actor)
			if err != nil {
				return err
			}
			result = res
			return nil
		}
		if action == "agent.ensure" || strings.HasPrefix(action, "webhook.") {
			res, err := whHandle(app, b, actor, isAgent)
			if err != nil {
				return err
			}
			result = res
			return nil
		}
		if action == "starter.setup" {
			res, err := crewStarterSetup(app, b, apply, &result)
			if err != nil {
				return err
			}
			result = res
			return nil
		}
		parts := strings.Split(action, ".")
		if len(parts) != 2 {
			return badRequestErr("Unknown action")
		}
		kind, op := parts[0], parts[1]
		colMap := map[string]string{
			"agent":  "agents",
			"bucket": "buckets",
			"note":   "notes",
			"task":   "tasks",
		}
		col, hasCol := colMap[kind]
		validOps := []string{"create", "update", "restore", "claim", "claim_renew", "release", "comment", "assign"}
		if hasCol && slices.Contains(validOps, op) {
			if (op == "restore" && kind != "note" && kind != "agent") ||
				(op == "assign" && kind != "bucket") ||
				((op == "claim" || op == "claim_renew" || op == "release" || op == "comment") && kind != "task") {
				return badRequestErr("Unsupported operation")
			}
			if kind == "task" && strField(d, "readiness") == "on_hold" {
				d["readiness"] = "waiting"
			}
			if kind == "task" && hasKey(d, "release") {
				return badRequestErr(crewReleaseRemoved)
			}
			var r *core.Record
			if op == "create" {
				c, err := app.FindCollectionByNameOrId("crew_" + col)
				if err != nil {
					return err
				}
				r = core.NewRecord(c)
			} else {
				var err error
				r, err = crewGet(app, col, b["id"])
				if err != nil {
					return err
				}
			}
			if kind == "task" && op == "claim" && whClaimState(r) == "live" {
				refusal = crewClaimRefusal(r, "already_claimed",
					"Task is already claimed by "+r.GetString("claimed_by")+" until "+r.GetString("claim_until"))
				return nil
			}
			triageClaim := kind == "task" && op == "claim" && r.GetString("assigned_agent") == "" && isAgent && b["execution"] != nil
			if kind == "task" && op == "claim" && !triageClaim {
				if err := execGuardChatClaim(app, r); err != nil {
					return err
				}
			}
			if op != "create" {
				if err := crewCheckRev(r, b); err != nil {
					return err
				}
			}
			holdOnly := false
			if kind == "task" && (op == "update" || op == "release") && strField(d, "readiness") == "waiting" {
				holdOnly = true
				for k := range d {
					if k != "readiness" && k != "waiting_reason" {
						holdOnly = false
						break
					}
				}
			}
			if kind == "task" && op != "create" {
				if err := execGuardTaskWrite(app, r, b, isAgent, holdOnly); err != nil {
					return err
				}
			}
			var oldTask *whTaskState
			if kind == "task" && op != "create" {
				oldTask = whState(app, r)
			}
			autoWithdraw := false
			if op != "create" && r.GetBool("archived") && (!hasKey(d, "archived") || boolField(d, "archived")) && op != "restore" {
				return badRequestErr("Restore the record first")
			}
			if kind == "note" {
				bucketRef := r.GetString("bucket")
				if op == "create" {
					bucketRef = strField(d, "bucket")
				}
				if _, err := crewActive(app, "buckets", bucketRef); err != nil {
					return err
				}
			}
			if op == "comment" {
				if err := crewOnlyKeys(d, []string{"body"}); err != nil {
					return err
				}
				bodyStr, ok := asString(d["body"])
				if !ok || strings.TrimSpace(bodyStr) == "" || len(bodyStr) > 20000 {
					return badRequestErr("Comment required")
				}
				commentWarnings := markupWarnings(bodyStr, "", "body")
				type stagedComment struct {
					ev        *core.Record
					saved     []*core.Record
					withdrawn bool
				}
				commentFiles := func(app2 core.App) (stagedComment, error) {
					saved, withdrawn, err := attachmentsStageComment(app2, r, d, files, attachmentCtx{
						b: b, actor: actor, isAgent: isAgent, ownerTouch: !isAgent,
					}, helpers)
					if err != nil {
						return stagedComment{}, err
					}
					changes := map[string]any{"body": strField(d, "body")}
					if len(saved) > 0 {
						ids := make([]string, len(saved))
						for i, a := range saved {
							ids[i] = a.Id
						}
						changes["attachments"] = ids
					}
					ev, err := crewRecordEvent(app2, r, action, b, actor, changes)
					if err != nil {
						return stagedComment{}, err
					}
					if crewRenewByClaimer(r, b) {
						if err := app2.Save(r); err != nil {
							return stagedComment{}, err
						}
					}
					return stagedComment{ev: ev, saved: saved, withdrawn: withdrawn}, nil
				}
				withFiles := func(val map[string]any, sc stagedComment) map[string]any {
					if len(sc.saved) > 0 {
						ex := make([]map[string]any, len(sc.saved))
						for i, a := range sc.saved {
							ex[i] = a.PublicExport()
						}
						val["attachments"] = ex
						val["review_withdrawn"] = sc.withdrawn
					}
					return val
				}
				if b["execution"] != nil {
					idemBody := b
					if len(files) > 0 {
						idemBody = attachmentsFingerprint(b, files)
					}
					res, err := whIdempotent(app, idemBody, func() (map[string]any, error) {
						sc, err := commentFiles(app)
						if err != nil {
							return nil, err
						}
						return withFiles(r.PublicExport(), sc), nil
					}, true)
					if err != nil {
						return err
					}
					result = whWithLinks(app, "tasks", res, r.GetString("title"))
				} else {
					sc, err := commentFiles(app)
					if err != nil {
						return err
					}
					if !isAgent {
						crewOwnerTouch(r)
						if err := app.Save(r); err != nil {
							return err
						}
						if _, err := whOwnerComment(app, r, sc.ev.Id); err != nil {
							return err
						}
						execInvalidateStale(app, r, b, actor)
					}
					result = withFiles(whLinkedExport(app, "tasks", r), sc)
				}
				if len(commentWarnings) > 0 {
					result["warnings"] = commentWarnings
				}
				return nil
			}

			values := make(map[string]any, len(d))
			for k, v := range d {
				values[k] = v
			}
			switch op {
			case "assign":
				if err := crewOnlyKeys(d, []string{"agent"}); err != nil {
					return err
				}
				if !hasKey(d, "agent") {
					return badRequestErr("agent is required; use null or empty string to clear")
				}
				values = map[string]any{"responsible_agent": d["agent"]}
			case "restore":
				if err := crewOnlyKeys(d, []string{"revision_id"}); err != nil {
					return err
				}
				if kind == "agent" {
					old, err := crewGet(app, "agent_revisions", d["revision_id"])
					if err != nil {
						return err
					}
					if old.GetString("agent") != r.Id {
						return badRequestErr("Revision belongs to another agent")
					}
					values = map[string]any{
						"name":         old.GetString("name"),
						"instructions": old.GetString("instructions"),
						"archived":     false,
					}
				} else {
					old, err := crewGet(app, "note_revisions", d["revision_id"])
					if err != nil {
						return err
					}
					if old.GetString("note") != r.Id {
						return badRequestErr("Revision belongs to another note")
					}
					var links []any
					if raw := strings.TrimSpace(old.GetString("links")); raw != "" && raw != "null" {
						_ = json.Unmarshal([]byte(raw), &links)
					}
					if links == nil {
						links = []any{}
					}
					values = map[string]any{
						"title":    old.GetString("title"),
						"body":     old.GetString("body"),
						"links":    links,
						"archived": false,
					}
				}
			case "claim":
				if err := crewOnlyKeys(d, []string{"assigned_agent", "expected_generation"}); err != nil {
					return err
				}
				if hasKey(d, "expected_generation") {
					eg, okEG := asInt(d["expected_generation"])
					if !okEG || r.GetInt("wake_generation") != eg || !whEligible(whState(app, r)) {
						return apis.NewApiError(http.StatusConflict, "Task is no longer ready at the requested generation", map[string]any{})
					}
				}
				if strField(d, "assigned_agent") == "" {
					return badRequestErr("Agent required")
				}
				assignee := r.GetString("assigned_agent")
				if assignee != "" {
					resolved, err := crewResolveAgent(app, d["assigned_agent"])
					if err != nil {
						return err
					}
					if resolved != assignee {
						return apis.NewApiError(http.StatusConflict, "Task is already assigned", map[string]any{})
					}
					if !whEligible(oldTask) {
						return apiReasonErr(http.StatusConflict, "not_claimable", "Only Ready tasks that are To do or In progress and have no pending review can be claimed")
					}
					cl, err := crewClaimer(b)
					if err != nil {
						return err
					}
					values = map[string]any{
						"status":      "in_progress",
						"claimed_by":  cl,
						"claimed_at":  nowISO(),
						"claim_until": crewClaimUntil(),
					}
				} else {
					id, err := crewResolveAgent(app, d["assigned_agent"])
					if err != nil {
						return err
					}
					values = map[string]any{"assigned_agent": id, "status": "in_progress"}
					if !triageClaim {
						cb := strings.TrimSpace(strField(b, "reported_agent"))
						if cb == "" {
							ag, err := crewGet(app, "agents", id)
							if err != nil {
								return err
							}
							cb = ag.GetString("name")
						}
						values["claimed_by"] = cb
						values["claimed_at"] = nowISO()
						values["claim_until"] = crewClaimUntil()
					} else {
						values["claimed_by"] = ""
						values["claimed_at"] = ""
						values["claim_until"] = ""
					}
				}
			case "claim_renew":
				if err := crewOnlyKeys(d, nil); err != nil {
					return err
				}
				name, err := crewClaimer(b)
				if err != nil {
					return err
				}
				if whClaimState(r) != "live" {
					refusal = crewClaimRefusal(r, "claim_expired", "No live claim to renew; claim the task again")
					return nil
				}
				if r.GetString("claimed_by") != name {
					refusal = crewClaimRefusal(r, "not_claimer", "Task is claimed by "+r.GetString("claimed_by"))
					return nil
				}
				values = map[string]any{"claim_until": crewClaimUntil()}
			case "release":
				if err := crewOnlyKeys(d, []string{"readiness", "waiting_reason"}); err != nil {
					return err
				}
				if isAgent && whClaimState(r) == "live" && strings.TrimSpace(strField(b, "reported_agent")) != r.GetString("claimed_by") {
					refusal = crewClaimRefusal(r, "not_claimer",
						"Task is claimed by "+r.GetString("claimed_by")+" until "+r.GetString("claim_until"))
					return nil
				}
				values = map[string]any{"claimed_by": "", "claim_until": "", "claimed_at": ""}
				if r.GetString("status") == "in_progress" {
					values["status"] = "todo"
				}
				if hasKey(d, "readiness") {
					values["readiness"] = d["readiness"]
				}
				if hasKey(d, "waiting_reason") {
					values["waiting_reason"] = d["waiting_reason"]
				}
			default:
				allowed := append([]string(nil), crewAllowedFields[col]...)
				if op == "create" && kind == "note" {
					allowed = append(allowed, "bucket")
				}
				if err := crewOnlyKeys(d, allowed); err != nil {
					return err
				}
			}

			oldAgent := r.GetString("responsible_agent")
			if kind == "bucket" && hasKey(values, "responsible_agent") {
				ra, err := crewResolveAgent(app, values["responsible_agent"])
				if err != nil {
					return err
				}
				values["responsible_agent"] = ra
			}
			if kind == "task" && hasKey(values, "assigned_agent") && values["assigned_agent"] != nil && values["assigned_agent"] != "" {
				aa, err := crewResolveAgent(app, values["assigned_agent"])
				if err != nil {
					return err
				}
				values["assigned_agent"] = aa
			}
			if err := crewValidateData(app, col, values, r); err != nil {
				return err
			}
			var approved taskApprovalResult
			if kind == "task" {
				var err error
				approved, err = crewTaskApproval(r, values, op)
				if err != nil {
					return err
				}
				values = approved.values
			}
			reviewDraftChanged := false
			if kind == "task" && (op == "create" || op == "update") {
				draftChanged := false
				if dv, ok := asString(values["draft"]); ok && dv != r.GetString("draft") {
					draftChanged = true
				}
				if draftChanged || hasKey(values, "draft_options") || hasKey(values, "draft_selection") || hasKey(values, "draft_recipient") {
					edits, err := reviewDraftChanges(r, values)
					if err != nil {
						return err
					}
					reviewDraftChanged = len(edits) > 0
					delete(values, "draft_options")
					delete(values, "draft_selection")
					delete(values, "draft_recipient")
					for k, v := range edits {
						values[k] = v
					}
				}
			}
			var staged []*core.Record
			if op == "create" && len(files) > 0 {
				var err error
				staged, err = attachmentsStageCreate(app, kind, r, values, files, attachmentCtx{
					b: b, actor: actor, isAgent: isAgent, ownerTouch: !isAgent,
				})
				if err != nil {
					return err
				}
			}
			if len(staged) > 0 {
				if opts, ok := values["draft_options"].([]reviewOption); ok {
					asAny := make([]any, len(opts))
					for i, o := range opts {
						asAny[i] = map[string]any{"key": o.Key, "label": o.Label, "body": o.Body}
					}
					if _, err := reviewOptionsValidate(asAny, true); err != nil {
						return err
					}
				}
			}
			if kind == "task" || kind == "note" {
				if err := attachmentsCheckRefs(app, kind, r, values, op); err != nil {
					return err
				}
			}
			if op == "create" {
				r.Set("revision", 1)
				if kind == "task" {
					r.Set("status", "todo")
					r.Set("readiness", "waiting")
					if delegationParent != nil {
						r.Set("delegation_parent", delegationParent.Id)
						r.Set("bot_handoffs", delegationParent.GetInt("bot_handoffs"))
					}
					r.Set("draft_options", []reviewOption{})
					r.Set("draft_selection", "any")
					r.Set("created_by_agent", strField(b, "reported_agent"))
				}
			} else {
				r.Set("revision", r.GetInt("revision")+1)
			}
			if kind == "task" && op == "update" {
				if whTerminal(strField(values, "status")) && (r.GetString("claimed_by") != "" || r.GetString("claim_until") != "") {
					values["claimed_by"] = ""
					values["claim_until"] = ""
					values["claimed_at"] = ""
				} else if !whTerminal(strField(values, "status")) && crewRenewByClaimer(r, b) {
					values["claim_until"] = r.GetString("claim_until")
				}
			}
			if kind == "task" && op != "create" {
				if hasKey(values, "status") && strField(values, "status") != "done" && len(crewPendingReviews(app, r.Id)) > 0 {
					return badRequestErr("While a review is pending, the task can only be marked Done")
				}
				draftEdited := reviewDraftChanged || (hasKey(values, "draft") && strField(values, "draft") != r.GetString("draft"))
				if draftEdited || boolField(values, "archived") {
					autoWithdraw = draftEdited && len(crewPendingReviews(app, r.Id)) > 0
					if err := crewWithdrawPending(app, r, b, actor); err != nil {
						return err
					}
					if autoWithdraw {
						values["readiness"] = "waiting"
						if !hasKey(values, "waiting_reason") {
							values["waiting_reason"] = "Draft edited"
						}
					}
					if r.GetString("status") == "needs_review" && !hasKey(values, "status") {
						r.Set("status", "in_progress")
					}
				}
			}
			var hopStop map[string]any
			if kind == "task" && !isAgent {
				crewOwnerTouch(r)
			} else if kind == "task" {
				before := ""
				if op != "create" {
					before = r.GetString("assigned_agent")
				}
				if hasKey(values, "assigned_agent") && strField(values, "assigned_agent") != before {
					count := r.GetInt("bot_handoffs") + 1
					maxHops := whMaxBotHandoffs(app)
					r.Set("bot_handoffs", count)
					if count > maxHops {
						values["readiness"] = "waiting"
						values["waiting_reason"] = "Bot hand-off limit reached"
						r.Set("handoff_limited", true)
						hopStop = map[string]any{"bot_handoffs": count, "max_bot_handoffs": maxHops}
					}
				}
			}
			if kind == "task" && strField(values, "readiness") == "ready" && (op == "create" || r.GetString("readiness") != "ready") && !hasKey(values, "waiting_reason") {
				values["waiting_reason"] = ""
			}
			for k, v := range values {
				r.Set(k, v)
			}
			if hasKey(values, "archived") {
				if boolField(values, "archived") {
					r.Set("archived_at", nowISO())
					r.Set("archived_by", actor)
				} else {
					r.Set("archived_at", "")
					r.Set("archived_by", "")
				}
			}
			if err := app.Save(r); err != nil {
				return err
			}
			selfStarted := false
			if kind == "task" {
				ssAgent := ""
				if isAgent && op == "create" {
					ssAgent = strField(b, "reported_agent")
				}
				var err error
				selfStarted, err = whTransitionResult(app, r, oldTask, whTransitionOpts{
					autoWithdraw:   autoWithdraw,
					selfStartAgent: ssAgent,
				})
				if err != nil {
					return err
				}
			}
			if kind == "task" && (op == "update" || op == "release") && strField(d, "readiness") == "waiting" {
				r.Set("execution_required_generation", 0)
				if err := app.Save(r); err != nil {
					return err
				}
			}
			var holdCancelled []string
			if kind == "task" && oldTask != nil && oldTask.readiness == "ready" && r.GetString("readiness") == "waiting" {
				if r.GetInt("wake_generation") == oldTask.generation {
					if err := whAdvanceGeneration(app, r); err != nil {
						return err
					}
				}
				var err error
				holdCancelled, err = execCancelForHold(app, r, b, actor)
				if err != nil {
					return err
				}
			}
			if kind == "task" {
				execInvalidateStale(app, r, b, actor)
			}
			if kind == "agent" && boolField(values, "archived") {
				whDeactivate(app, r.Id, b, actor)
			}
			if kind == "agent" {
				if err := crewSnapshotAgent(app, r, b, actor); err != nil {
					return err
				}
			}
			if kind == "note" {
				if err := crewSnapshotNote(app, r, b, actor); err != nil {
					return err
				}
			}
			changes := make(map[string]any, len(d)+8)
			for k, v := range d {
				changes[k] = v
			}
			if len(staged) > 0 {
				for _, f := range []string{"description", "draft", "body"} {
					if _, ok1 := asString(d[f]); ok1 {
						if vs, ok2 := asString(values[f]); ok2 {
							changes[f] = vs
						}
					}
				}
			}
			if kind == "task" {
				for _, field := range []string{"draft", "draft_options", "draft_selection", "draft_recipient"} {
					if hasKey(values, field) {
						changes[field] = values[field]
					}
				}
				changes["readiness"] = r.GetString("readiness")
				changes["wake_generation"] = r.GetInt("wake_generation")
				if r.GetString("readiness") == "waiting" && hasKey(values, "waiting_reason") {
					changes["waiting_reason"] = r.GetString("waiting_reason")
				}
				if len(holdCancelled) > 0 {
					changes["cancelled_executions"] = holdCancelled
				}
				if op == "claim" || op == "claim_renew" || op == "release" {
					changes["status"] = r.GetString("status")
					changes["claimed_by"] = r.GetString("claimed_by")
					changes["claimed_at"] = r.GetString("claimed_at")
					changes["claim_until"] = r.GetString("claim_until")
				} else if hasKey(values, "claim_until") && strField(values, "claim_until") != "" {
					changes["claim_until"] = r.GetString("claim_until")
				} else if hasKey(values, "claimed_by") && strField(values, "claimed_by") == "" {
					changes["claim_cleared"] = true
				}
				if hasKey(d, "approved_by") {
					changes["approved_by"] = r.GetString("approved_by")
				}
				if approved.stamped {
					changes["review_mode"] = "in_session"
					changes["approved_by"] = r.GetString("approved_by")
					changes["approved_at"] = r.GetString("approved_at")
				} else if approved.cleared {
					changes["review_mode"] = r.GetString("review_mode")
					changes["approval_cleared"] = true
				}
			}
			if kind == "bucket" && hasKey(values, "responsible_agent") {
				changes["responsible_agent"] = map[string]any{
					"old": oldAgent,
					"new": r.GetString("responsible_agent"),
				}
			}
			if _, err := crewRecordEvent(app, r, action, b, actor, changes); err != nil {
				return err
			}
			if len(staged) > 0 {
				if err := attachmentsRecordCreated(app, kind, r, staged, attachmentCtx{b: b, actor: actor}); err != nil {
					return err
				}
			}
			if selfStarted {
				if _, err := crewRecordEvent(app, r, "task.self_started",
					map[string]any{"reason": "created", "reported_agent": strField(b, "reported_agent"), "data": map[string]any{}},
					actor, map[string]any{"assignee": r.GetString("assigned_agent"), "reason": "created"}); err != nil {
					return err
				}
			}
			if hopStop != nil {
				hs := make(map[string]any, len(hopStop)+1)
				for k, v := range hopStop {
					hs[k] = v
				}
				hs["readiness"] = "waiting"
				if _, err := crewRecordEvent(app, r, "task.hop_limit",
					map[string]any{"reason": "hop_limit", "reported_agent": strField(b, "reported_agent"), "data": map[string]any{}},
					actor, hs); err != nil {
					return err
				}
			}
			switch kind {
			case "agent":
				out := r.PublicExport()
				out["webhook_active"] = !r.GetBool("archived") && whAutomaticAgents(app)[r.Id]
				result = out
			case "bucket":
				result = crewBucketExport(app, r)
			case "task", "note":
				result = whLinkedExport(app, col, r)
			default:
				result = r.PublicExport()
			}
			if len(staged) > 0 {
				ex := make([]map[string]any, len(staged))
				for i, a := range staged {
					ex[i] = a.PublicExport()
				}
				result["attachments"] = ex
			}
			if (kind == "note" || kind == "task") && (op == "create" || op == "update") {
				checkFields := []string{"description", "draft"}
				if kind == "note" {
					checkFields = []string{"body"}
				}
				var found []map[string]any
				for _, f := range checkFields {
					if s, ok := asString(values[f]); ok {
						found = append(found, markupWarnings(s, "", f)...)
					}
				}
				if opts, ok := values["draft_options"].([]reviewOption); ok {
					for _, opt := range opts {
						found = append(found, markupWarnings(opt.Body, opt.Key, "body")...)
					}
				}
				if len(found) > 0 {
					result["warnings"] = found
				}
			}
			return nil
		}

		if kind == "review" && op == "request" {
			if err := crewOnlyKeys(d, []string{"options", "selection", "recipient"}); err != nil {
				return err
			}
			t, err := crewActive(app, "tasks", b["id"])
			if err != nil {
				return err
			}
			if t == nil {
				return notFoundErr("Record not found")
			}
			if err := crewCheckRev(t, b); err != nil {
				return err
			}
			if err := execGuardTaskWrite(app, t, b, isAgent, false); err != nil {
				return err
			}
			oldTask := whState(app, t)
			draftInput := map[string]any{}
			if hasKey(d, "options") {
				draftInput["draft_options"] = d["options"]
			}
			if hasKey(d, "selection") {
				draftInput["draft_selection"] = d["selection"]
			}
			if hasKey(d, "recipient") {
				draftInput["draft_recipient"] = d["recipient"]
			}
			edits, err := reviewDraftChanges(t, draftInput)
			if err != nil {
				return err
			}
			for field, val := range edits {
				t.Set(field, val)
			}
			choices, err := reviewStoredOptions(t, "draft_options")
			if err != nil {
				return err
			}
			if len(choices) == 0 && strings.TrimSpace(t.GetString("draft")) == "" {
				return badRequestErr("Add a draft first")
			}
			if err := reviewEvidence(app, t, t.GetString("draft"), choices); err != nil {
				return err
			}
			mWarnings := reviewMarkupWarnings(t.GetString("draft"), choices)
			if len(crewPendingReviews(app, t.Id)) > 0 {
				return apis.NewApiError(http.StatusConflict, "A review is already pending", map[string]any{})
			}
			revCol, err := app.FindCollectionByNameOrId("crew_reviews")
			if err != nil {
				return err
			}
			r := core.NewRecord(revCol)
			r.Set("task", t.Id)
			r.Set("draft", t.GetString("draft"))
			r.Set("attachments", attachmentsSnapshot(app, t.Id))
			r.Set("options", choices)
			sel := t.GetString("draft_selection")
			if sel == "" {
				sel = "any"
			}
			r.Set("selection", sel)
			r.Set("recipient", t.GetString("draft_recipient"))
			r.Set("option_decisions", []any{})
			r.Set("status", "pending")
			r.Set("revision", 1)
			r.Set("requested_by", actor)
			r.Set("reported_agent", strField(b, "reported_agent"))
			if err := app.Save(r); err != nil {
				return err
			}
			if !isAgent {
				crewOwnerTouch(t)
			}
			approvalCleared := t.GetString("status") == "done" && crewHasApproval(t)
			if approvalCleared {
				t.Set("review_mode", "")
				t.Set("approved_by", "")
				t.Set("approved_at", "")
			}
			t.Set("status", "needs_review")
			t.Set("revision", t.GetInt("revision")+1)
			if err := app.Save(t); err != nil {
				return err
			}
			if err := whTransition(app, t, oldTask, whTransitionOpts{}); err != nil {
				return err
			}
			var finished *core.Record
			if isAgent {
				finished, err = execCompleteForReview(app, t, b, actor)
				if err != nil {
					return err
				}
			}
			execInvalidateStale(app, t, b, actor)
			changes := make(map[string]any, len(d)+4)
			for k, v := range d {
				changes[k] = v
			}
			changes["readiness"] = t.GetString("readiness")
			changes["wake_generation"] = t.GetInt("wake_generation")
			if finished != nil {
				changes["execution_completed"] = finished.Id
			}
			if approvalCleared {
				changes["approval_cleared"] = true
			}
			if _, err := crewRecordEvent(app, t, action, b, actor, changes); err != nil {
				return err
			}
			result = whReviewExport(app, r)
			if len(mWarnings) > 0 {
				result["warnings"] = mWarnings
			}
			if finished != nil {
				result["execution_completed"] = map[string]any{
					"id":           finished.Id,
					"revision":     finished.GetInt("revision"),
					"state":        finished.GetString("state"),
					"outcome_code": finished.GetString("outcome_code"),
				}
			}
			return nil
		}

		if kind == "review" && (op == "decide" || op == "withdraw") {
			var allowed []string
			if op == "decide" {
				allowed = []string{"decision", "note", "option_decisions"}
			}
			if err := crewOnlyKeys(d, allowed); err != nil {
				return err
			}
			r, err := crewGet(app, "reviews", b["id"])
			if err != nil {
				return err
			}
			if err := crewCheckRev(r, b); err != nil {
				return err
			}
			if r.GetString("status") != "pending" {
				return badRequestErr("Review already closed")
			}
			t, err := crewActive(app, "tasks", r.GetString("task"))
			if err != nil {
				return err
			}
			if t == nil {
				return notFoundErr("Record not found")
			}
			if err := execGuardTaskWrite(app, t, b, isAgent, false); err != nil {
				return err
			}
			oldTask := whState(app, t)
			if op == "decide" {
				dec := strField(d, "decision")
				if dec != "approved" && dec != "changes_requested" && dec != "rejected" {
					return badRequestErr("Invalid decision")
				}
				choices, err := reviewStoredOptions(r, "options")
				if err != nil {
					return err
				}
				if !crewDraftMatches(t, r) {
					return badRequestErr("Draft changed; request a new review")
				}
				if !attachmentsSnapshotMatches(app, r) {
					return badRequestErr("Attachments changed; request a new review")
				}
				decs, err := reviewDecisionsValidate(choices, d["option_decisions"], hasKey(d, "option_decisions"), dec, r.GetString("selection"))
				if err != nil {
					return err
				}
				r.Set("option_decisions", decs)
				if len(choices) > 0 {
					d["option_decisions"] = decs
					d["options"] = choices
				}
				r.Set("status", dec)
				r.Set("decision_note", strField(d, "note"))
				r.Set("decided_by", actor)
				r.Set("decided_at", nowISO())
			} else {
				r.Set("status", "withdrawn")
			}
			r.Set("revision", r.GetInt("revision")+1)
			if err := app.Save(r); err != nil {
				return err
			}
			if !isAgent {
				crewOwnerTouch(t)
			}
			if t.GetString("status") != "done" || strField(d, "decision") == "changes_requested" {
				tr, err := crewTaskApproval(t, map[string]any{"status": "in_progress"}, "update")
				if err != nil {
					return err
				}
				for field, val := range tr.values {
					t.Set(field, val)
				}
			}
			if op == "decide" {
				dec := strField(d, "decision")
				if dec == "changes_requested" && !t.GetBool("handoff_limited") {
					t.Set("readiness", "ready")
					t.Set("waiting_reason", "")
				}
				// Clear any leftover session claim from the prior turn on every
				// review decision (approved, changes_requested, rejected) so the
				// woken worker can claim the task immediately for revision or
				// feedback-loop learning.
				if dec == "approved" || dec == "changes_requested" || dec == "rejected" {
					t.Set("claimed_by", "")
					t.Set("claimed_at", "")
					t.Set("claim_until", "")
				}
			}
			t.Set("revision", t.GetInt("revision")+1)
			if err := app.Save(t); err != nil {
				return err
			}
			if err := whTransition(app, t, oldTask, whTransitionOpts{
				outcome: r.GetString("status"),
				review:  r.Id,
			}); err != nil {
				return err
			}
			execInvalidateStale(app, t, b, actor)
			if _, err := crewRecordEvent(app, r, action, b, actor, nil); err != nil {
				return err
			}
			tChanges := make(map[string]any, len(d)+2)
			for k, v := range d {
				tChanges[k] = v
			}
			tChanges["readiness"] = t.GetString("readiness")
			tChanges["wake_generation"] = t.GetInt("wake_generation")
			if _, err := crewRecordEvent(app, t, action, b, actor, tChanges); err != nil {
				return err
			}
			result = whReviewExport(app, r)
			return nil
		}

		if kind == "review" && op == "restore" {
			if err := crewOnlyKeys(d, nil); err != nil {
				return err
			}
			r, err := crewGet(app, "reviews", b["id"])
			if err != nil {
				return err
			}
			if err := crewCheckRev(r, b); err != nil {
				return err
			}
			status := r.GetString("status")
			if status != "withdrawn" {
				if status == "pending" {
					return crewNotRestorable("it is already pending")
				}
				return crewNotRestorable("it is decided (" + status + "), not withdrawn")
			}
			t, err := crewGet(app, "tasks", r.GetString("task"))
			if err != nil {
				return err
			}
			if !t.GetBool("archived") {
				return crewNotRestorable("its task is not archived")
			}
			if err := execGuardTaskWrite(app, t, b, isAgent, false); err != nil {
				return err
			}
			oldTask := whState(app, t)
			last := crewLatestRecord(app, "events", "parent={:parent}", dbx.Params{"parent": r.Id})
			var lastChanges map[string]any
			if last != nil {
				lastChanges = recordJSONMap(last, "changes")
			}
			if last == nil || last.GetString("action") != "review.withdraw" || !boolField(lastChanges, "archived") {
				return crewNotRestorable("it was not withdrawn by archiving its task")
			}
			newest := crewLatestRecord(app, "reviews", "task={:task}", dbx.Params{"task": t.Id})
			if newest == nil || newest.Id != r.Id {
				return crewNotRestorable("its task has a newer review")
			}
			if oldTask.review {
				return crewNotRestorable("its task has a pending review")
			}
			completedArchive := boolField(lastChanges, "task_was_done")
			expectedStatus := "in_progress"
			expectedLabel := "In progress"
			if completedArchive {
				expectedStatus = "done"
				expectedLabel = "Done"
			}
			if t.GetString("status") != expectedStatus {
				return crewNotRestorable("its task is no longer " + expectedLabel + " (" + t.GetString("status") + ")")
			}
			if !crewDraftMatches(t, r) {
				return crewNotRestorable("the task draft changed after the review was requested")
			}
			if !attachmentsSnapshotMatches(app, r) {
				return crewNotRestorable("the task attachments changed after the review was requested")
			}
			r.Set("status", "pending")
			r.Set("revision", r.GetInt("revision")+1)
			if err := app.Save(r); err != nil {
				return err
			}
			if !isAgent {
				crewOwnerTouch(t)
			}
			t.Set("archived", false)
			t.Set("archived_at", "")
			t.Set("archived_by", "")
			if !completedArchive {
				t.Set("status", "needs_review")
			}
			t.Set("revision", t.GetInt("revision")+1)
			if err := app.Save(t); err != nil {
				return err
			}
			if err := whTransition(app, t, oldTask, whTransitionOpts{}); err != nil {
				return err
			}
			execInvalidateStale(app, t, b, actor)
			if _, err := crewRecordEvent(app, r, action, b, actor, map[string]any{"status": "pending"}); err != nil {
				return err
			}
			if _, err := crewRecordEvent(app, t, action, b, actor, map[string]any{
				"archived":        false,
				"status":          t.GetString("status"),
				"readiness":       t.GetString("readiness"),
				"wake_generation": t.GetInt("wake_generation"),
			}); err != nil {
				return err
			}
			result = whReviewExport(app, r)
			return nil
		}

		return badRequestErr("Unknown action")
	}

	err = e.App.RunInTransaction(func(txApp core.App) error {
		if action != "task.delegate" && action != "task.reply" {
			return apply(txApp, b, nil)
		}
		task, err := crewGet(txApp, "tasks", b["id"])
		if err != nil {
			return err
		}
		reporter, err := crewClaimer(b)
		if err != nil {
			return err
		}
		if err := execGuardTaskWrite(txApp, task, b, isAgent, false); err != nil {
			return err
		}
		delegate := action == "task.delegate"
		if delegate {
			if err := crewOnlyKeys(d, []string{"assigned_agent", "title", "description", "labels"}); err != nil {
				return err
			}
		} else {
			if err := crewOnlyKeys(d, []string{"body"}); err != nil {
				return err
			}
		}
		idemData := make(map[string]any, len(d)+1)
		for k, v := range d {
			idemData[k] = v
		}
		idemData["reporter"] = reporter
		idemBody := make(map[string]any, len(b))
		for k, v := range b {
			idemBody[k] = v
		}
		idemBody["data"] = idemData
		receipt, err := whIdempotent(txApp, idemBody, func() (map[string]any, error) {
			if err := crewCheckRev(task, b); err != nil {
				return nil, err
			}
			if task.GetBool("archived") || whTerminal(task.GetString("status")) || task.GetString("readiness") != "ready" {
				return nil, badRequestErr("An active Ready task is required")
			}
			if !(isAgent && b["execution"] != nil) && (whClaimState(task) != "live" || task.GetString("claimed_by") != reporter) {
				holder := task.GetString("claimed_by")
				msg := "Claim this task before delegating or replying"
				if holder != "" {
					msg += ". Current or last holder: " + holder
				}
				return nil, apis.NewApiError(http.StatusConflict, msg, map[string]any{})
			}
			if delegate {
				if task.GetString("delegation_parent") != "" {
					return nil, badRequestErr("Delegate from the coordinating task")
				}
				if strField(d, "assigned_agent") == "" || strField(d, "title") == "" {
					return nil, badRequestErr("assigned_agent and title are required")
				}
				childData := make(map[string]any, len(d)+2)
				for k, v := range d {
					childData[k] = v
				}
				childData["readiness"] = "ready"
				childData["links"] = []any{task.Id}
				childBody := make(map[string]any, len(b))
				for k, v := range b {
					childBody[k] = v
				}
				childBody["action"] = "task.create"
				childBody["id"] = ""
				childBody["data"] = childData
				if err := apply(txApp, childBody, task); err != nil {
					return nil, err
				}
				if _, err := crewRecordEvent(txApp, task, action, b, actor, map[string]any{
					"child":          result["id"],
					"assigned_agent": result["assigned_agent"],
				}); err != nil {
					return nil, err
				}
				if crewRenewByClaimer(task, b) {
					if err := txApp.Save(task); err != nil {
						return nil, err
					}
				}
				return map[string]any{"id": result["id"]}, nil
			}
			if task.GetString("delegation_parent") == "" {
				return nil, badRequestErr("Reply to a delegated task")
			}
			bodyStr, ok := asString(d["body"])
			if !ok || strings.TrimSpace(bodyStr) == "" || len(bodyStr) > 20000 {
				return nil, badRequestErr("A reply of 1–20000 characters is required")
			}
			if crewDelegationReply(txApp, task) != nil {
				return nil, apis.NewApiError(http.StatusConflict, "This delegation already has a reply", map[string]any{})
			}
			if _, err := crewRecordEvent(txApp, task, action, b, actor, map[string]any{"agent": task.GetString("assigned_agent")}); err != nil {
				return nil, err
			}
			if crewRenewByClaimer(task, b) {
				if err := txApp.Save(task); err != nil {
					return nil, err
				}
			}
			return map[string]any{"id": task.Id}, nil
		}, true)
		if err != nil {
			return err
		}
		if delegate {
			child, err := crewGet(txApp, "tasks", receipt["id"])
			if err != nil {
				return err
			}
			result = whLinkedExport(txApp, "tasks", child)
		} else {
			result = crewDelegationReply(txApp, task)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if refusal != nil {
		return e.JSON(http.StatusConflict, refusal)
	}
	return e.JSON(http.StatusOK, result)
}
