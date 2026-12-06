package crewruntime

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

const (
	attachMaxActive          = 20
	attachMaxFileBytes       = 20971520
	attachMaxRequestBytes    = 94371840
	attachDefaultStorageLim  = int64(5368709120)
	attachMinStorageLim      = int64(1048576)
	attachMaxStorageLim      = int64(1099511627776)
	attachMaxFailedUploads   = 5
	attachMaxTapAgents       = 200
	attachMaxHiddenHelp      = 100
	attachLowerAlnumAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
)

var (
	attachCollections = []string{"attachments", "upload_links", "settings"}
	attachFileActions = []string{
		"attachment.add",
		"task.create",
		"note.create",
		"task.comment",
		"artifact.create",
	}
	attachActions = []string{
		"attachment.add",
		"attachment.archive",
		"attachment.restore",
		"upload_link.create",
		"upload_link.revoke",
		"storage.update",
		"settings.update",
		"mcp.redirect_exceptions.update",
	}
	attachTextFields = map[string][]string{
		"task":     {"description", "draft"},
		"note":     {"body"},
		"artifact": {"body"},
	}
	attachSettingsFields = []string{
		"session_guide_off",
		"language",
		"agent_tap",
		"hidden_help",
		"instance_line_visible",
		"instance_line_color",
	}
	attachLanguages = []string{"", "en", "de", "it"}
	attachTapAgent  = []string{"open_agent", "show_tasks", "copy_prompt"}
	attachParentCol = map[string]string{
		"task":     "crew_tasks",
		"note":     "crew_notes",
		"artifact": "crew_artifacts",
	}

	reUploadToken     = regexp.MustCompile(`^[A-Za-z0-9]{43}$`)
	reHelpID          = regexp.MustCompile(`^[a-z0-9_.-]{1,64}$`)
	reHexColor        = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	reAttachPlacehold = regexp.MustCompile(`attachment:new-(\d+)`)
)

type attachmentCtx struct {
	b          map[string]any
	actor      string
	isAgent    bool
	ownerTouch bool
	link       *core.Record
}

type attachmentReviewHooks struct {
	pending    func(app core.App, taskID string) []*core.Record
	withdraw   func(app core.App, task *core.Record, b map[string]any, actor string) error
	ownerTouch func(task *core.Record)
}

func attachOnlyKeys(o map[string]any, allowed []string) error {
	for k := range o {
		if !slices.Contains(allowed, k) {
			return badRequestErr("Unsupported field: " + k)
		}
	}
	return nil
}

func attachValidateAgentTap(app core.App, value any) (map[string]any, error) {
	if value == nil {
		return map[string]any{}, nil
	}
	m, ok := asMap(value)
	if !ok {
		return nil, badRequestErr("agent_tap must be an object {all, agents}")
	}
	if err := attachOnlyKeys(m, []string{"all", "agents"}); err != nil {
		return nil, err
	}
	out := map[string]any{}
	if hasKey(m, "all") {
		allVal, ok := asString(m["all"])
		if !ok || !slices.Contains(attachTapAgent, allVal) {
			return nil, badRequestErr("agent_tap.all must be open_agent, show_tasks or copy_prompt")
		}
		out["all"] = allVal
	}
	if hasKey(m, "agents") {
		agents, ok := asMap(m["agents"])
		if !ok {
			return nil, badRequestErr("agent_tap.agents must be an object of agent id to action")
		}
		if len(agents) > attachMaxTapAgents {
			return nil, badRequestErr(fmt.Sprintf("agent_tap.agents has more than %d agents", attachMaxTapAgents))
		}
		outAgents := map[string]any{}
		for id, v := range agents {
			act, ok := asString(v)
			if !ok || !slices.Contains(attachTapAgent, act) {
				return nil, badRequestErr("agent_tap.agents values must be open_agent, show_tasks or copy_prompt")
			}
			if !reCrewRecordID.MatchString(id) || findRecordOrNil(app, "crew_agents", id) == nil {
				return nil, badRequestErr("Unknown agent in agent_tap: " + id)
			}
			outAgents[id] = act
		}
		out["agents"] = outAgents
	}
	return out, nil
}

func attachValidateHiddenHelp(value any) ([]string, error) {
	if value == nil {
		return []string{}, nil
	}
	arr, ok := asSlice(value)
	if !ok {
		return nil, badRequestErr("hidden_help must be an array of help ids")
	}
	if len(arr) > attachMaxHiddenHelp {
		return nil, badRequestErr(fmt.Sprintf("hidden_help has more than %d ids", attachMaxHiddenHelp))
	}
	out := []string{}
	for _, raw := range arr {
		id, ok := asString(raw)
		if !ok || !reHelpID.MatchString(id) {
			return nil, badRequestErr("hidden_help ids are 1-64 characters of a-z, 0-9, _, . and -")
		}
		if !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	return out, nil
}

func attachStoredHelp(s *core.Record) []any {
	return recordJSONSlice(s, "hidden_help")
}

func attachStoredMCPRedirectExceptions(s *core.Record) []any {
	return recordJSONSlice(s, "mcp_redirect_exceptions")
}

func attachStoredTap(s *core.Record) map[string]any {
	return recordJSONMap(s, "agent_tap")
}

func attachGet(app core.App, collection string, id any) (*core.Record, error) {
	s, ok := asString(id)
	if !ok || !reCrewRecordID.MatchString(s) {
		return nil, notFoundErr("Record not found")
	}
	r, err := app.FindRecordById(collection, s)
	if err != nil {
		return nil, notFoundErr("Record not found")
	}
	return r, nil
}

func attachCheckRev(r *core.Record, b map[string]any) error {
	exp, ok := asInt(b["expected_revision"])
	if !ok || exp != r.GetInt("revision") {
		return apis.NewApiError(http.StatusConflict, "Revision conflict; reread and reassess", map[string]any{})
	}
	return nil
}

func attachFormatMiB(bytes int64) string {
	val := math.Round((float64(bytes)/1048576.0)*10.0) / 10.0
	return strconv.FormatFloat(val, 'f', -1, 64) + " MiB"
}

func attachFailFiles(message string, results []map[string]any) error {
	data := map[string]any{}
	for _, r := range results {
		if !boolField(r, "ok") {
			idx, _ := asInt(r["index"])
			errMap, _ := asMap(r["error"])
			data[fmt.Sprintf("files.%d", idx)] = validation.NewError(strField(errMap, "code"), strField(errMap, "message"))
		}
	}
	return apis.NewApiError(http.StatusBadRequest, message, data)
}

func attachFailure(f map[string]any, code, message string) map[string]any {
	return map[string]any{
		"index": f["index"],
		"name":  strField(f, "name"),
		"ok":    false,
		"error": map[string]any{"code": code, "message": message},
	}
}

func attachSettings(app core.App) (*core.Record, error) {
	return app.FindFirstRecordByFilter("crew_settings", "singleton='settings'")
}

func attachStorageLimit(app core.App) int64 {
	s, err := attachSettings(app)
	if err != nil || s == nil {
		return attachDefaultStorageLim
	}
	v := int64(s.GetInt("storage_limit_bytes"))
	if v == 0 {
		return attachDefaultStorageLim
	}
	return v
}

func attachStorageUsed(app core.App) int64 {
	var row struct {
		Total int64 `db:"total"`
	}
	_ = app.DB().NewQuery("SELECT COALESCE(SUM(size),0) AS total FROM crew_attachments").One(&row)
	return row.Total
}

func attachActive(app core.App, parent string) []*core.Record {
	rows, err := app.FindRecordsByFilter("crew_attachments", "parent={:p} && archived=false", "position", 0, 0, dbx.Params{"p": parent})
	if err != nil {
		return nil
	}
	return rows
}

func attachNextPosition(app core.App, parent string) int {
	var row struct {
		Position int `db:"position"`
	}
	_ = app.DB().NewQuery("SELECT COALESCE(MAX(position),0) AS position FROM crew_attachments WHERE parent={:p}").
		Bind(dbx.Params{"p": parent}).One(&row)
	return row.Position + 1
}

func attachParentRecord(app core.App, kind string, id any) (*core.Record, error) {
	col, ok := attachParentCol[kind]
	if !ok {
		return nil, badRequestErr("Unknown parent kind: " + kind)
	}
	return attachGet(app, col, id)
}

func attachParentOf(app core.App, d map[string]any) (string, *core.Record, error) {
	var kinds []string
	for _, k := range []string{"task", "note", "artifact"} {
		if hasKey(d, k) {
			kinds = append(kinds, k)
		}
	}
	if len(kinds) != 1 {
		if !hasKey(d, "artifact") {
			return "", nil, badRequestErr("Name exactly one of task or note")
		}
		return "", nil, badRequestErr("Name exactly one of task, note or artifact")
	}
	kind := kinds[0]
	rec, err := attachParentRecord(app, kind, d[kind])
	if err != nil {
		return "", nil, err
	}
	return kind, rec, nil
}

func attachParentActive(app core.App, kind string, r *core.Record) bool {
	if kind == "artifact" {
		return true
	}
	if r.GetBool("archived") {
		return false
	}
	if kind == "note" {
		b := findRecordOrNil(app, "crew_buckets", r.GetString("bucket"))
		return b != nil && !b.GetBool("archived")
	}
	return true
}

func attachRequireActiveParent(app core.App, kind string, r *core.Record) error {
	if !attachParentActive(app, kind, r) {
		if kind == "note" && !r.GetBool("archived") {
			return badRequestErr("Restore the bucket first")
		}
		return badRequestErr("Restore the " + kind + " first")
	}
	return nil
}

func attachAudit(app core.App, parent, action string, ctx attachmentCtx, changes map[string]any) error {
	col, err := app.FindCollectionByNameOrId("crew_events")
	if err != nil {
		return err
	}
	ev := core.NewRecord(col)
	ev.Set("parent", parent)
	ev.Set("action", action)
	ev.Set("body", "")
	ev.Set("actor", ctx.actor)
	ev.Set("reported_agent", strField(ctx.b, "reported_agent"))
	ev.Set("reason", strField(ctx.b, "reason"))
	ev.Set("changes", changes)
	ev.Set("revision", 1)
	return app.Save(ev)
}

func attachDescribe(r *core.Record) map[string]any {
	out := map[string]any{
		"attachment": r.Id,
		"name":       r.GetString("name"),
		"size":       r.GetInt("size"),
		"media_type": r.GetString("media_type"),
		"image":      r.GetBool("image"),
		"sha256":     r.GetString("sha256"),
	}
	if via := r.GetString("via_upload_link"); via != "" {
		out["via_upload_link"] = via
	}
	return out
}

func attachmentsCollect(e *core.RequestEvent, b map[string]any) ([]map[string]any, error) {
	d, _ := asMap(b["data"])
	action := strField(b, "action")
	var list []any
	if d != nil && hasKey(d, "files") {
		if !slices.Contains(attachFileActions, action) {
			return nil, badRequestErr("Files are accepted only by attachment.add, task.create, note.create, task.comment and artifact.create")
		}
		arr, ok := asSlice(d["files"])
		if !ok {
			return nil, badRequestErr("data.files must be an array of {name, content_base64}")
		}
		list = arr
		delete(d, "files")
	}
	res, err := prepareDropUpload(e, crewAttachmentFiles(e, list))
	if err != nil {
		return nil, err
	}
	if errStr := strField(res, "error"); errStr != "" {
		return nil, badRequestErr(errStr)
	}
	files, _ := res["files"].([]map[string]any)
	if len(files) > 0 && !slices.Contains(attachFileActions, action) {
		return nil, badRequestErr("Files are accepted only by attachment.add, task.create, note.create, task.comment and artifact.create")
	}
	return files, nil
}

func attachDigests(files []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(files))
	for _, f := range files {
		sz, _ := asInt64(f["size"])
		out = append(out, map[string]any{
			"name":   strField(f, "name"),
			"sha256": strField(f, "sha256"),
			"size":   sz,
			"error":  strField(f, "error_code"),
		})
	}
	return out
}

func attachmentsFingerprint(b map[string]any, files []map[string]any) map[string]any {
	copied := make(map[string]any, len(b))
	for k, v := range b {
		copied[k] = v
	}
	d, _ := asMap(b["data"])
	newD := make(map[string]any, len(d)+1)
	for k, v := range d {
		newD[k] = v
	}
	newD["files"] = attachDigests(files)
	copied["data"] = newD
	return copied
}

func attachIdempotentFiles(app core.App, b map[string]any, files []map[string]any, fn func() (map[string]any, error)) (map[string]any, error) {
	if strField(b, "idempotency_key") == "" {
		return fn()
	}
	return whIdempotent(app, attachmentsFingerprint(b, files), fn, false)
}

func attachAddFiles(app core.App, kind string, parent *core.Record, files []map[string]any, ctx attachmentCtx) ([]*core.Record, []map[string]any, error) {
	results := make([]map[string]any, 0, len(files))
	saved := make([]*core.Record, 0, len(files))
	count := len(attachActive(app, parent.Id))
	used := attachStorageUsed(app)
	position := attachNextPosition(app, parent.Id)
	limit := attachStorageLimit(app)
	col, err := app.FindCollectionByNameOrId("crew_attachments")
	if err != nil {
		return nil, nil, err
	}
	for _, f := range files {
		if ec := strField(f, "error_code"); ec != "" {
			results = append(results, attachFailure(f, ec, strField(f, "error_message")))
			continue
		}
		if count >= attachMaxActive {
			article := "A "
			if kind == "artifact" {
				article = "An "
			}
			results = append(results, attachFailure(f, "attachment_limit", article+kind+" holds at most 20 active attachments; archive one first"))
			continue
		}
		fSize, _ := asInt64(f["size"])
		if used+fSize > limit {
			results = append(results, attachFailure(f, "storage_limit",
				"Storage limit reached ("+attachFormatMiB(used)+" of "+attachFormatMiB(limit)+" used); the owner can raise it in Settings"))
			continue
		}
		r := core.NewRecord(col)
		r.Set("parent_kind", kind)
		r.Set("parent", parent.Id)
		r.Set("file", f["file"])
		r.Set("name", strField(f, "name"))
		r.Set("media_type", strField(f, "media_type"))
		r.Set("image", boolField(f, "image"))
		w, _ := asInt(f["width"])
		ht, _ := asInt(f["height"])
		r.Set("width", w)
		r.Set("height", ht)
		r.Set("size", fSize)
		r.Set("sha256", strField(f, "sha256"))
		r.Set("position", position)
		position++
		r.Set("actor", ctx.actor)
		r.Set("reported_agent", strField(ctx.b, "reported_agent"))
		via := ""
		if ctx.link != nil {
			via = ctx.link.Id
		}
		r.Set("via_upload_link", via)
		r.Set("revision", 1)
		if err := app.Save(r); err != nil {
			return nil, nil, err
		}
		count++
		used += fSize
		saved = append(saved, r)
		results = append(results, map[string]any{"index": f["index"], "name": strField(f, "name"), "ok": true, "id": r.Id})
	}
	return saved, results, nil
}

func attachWithdrawForChange(app core.App, kind string, t *core.Record, ctx attachmentCtx, h attachmentReviewHooks) (bool, error) {
	if kind != "task" || len(h.pending(app, t.Id)) == 0 {
		return false, nil
	}
	oldTask := whState(app, t)
	if err := h.withdraw(app, t, ctx.b, ctx.actor); err != nil {
		return false, err
	}
	wasReady := t.GetString("readiness") == "ready"
	t.Set("readiness", "waiting")
	t.Set("waiting_reason", "Review withdrawn")
	if t.GetString("status") == "needs_review" {
		t.Set("status", "in_progress")
	}
	if ctx.ownerTouch {
		h.ownerTouch(t)
	}
	t.Set("revision", t.GetInt("revision")+1)
	if err := app.Save(t); err != nil {
		return false, err
	}
	if err := whTransition(app, t, oldTask, whTransitionOpts{autoWithdraw: true}); err != nil {
		return false, err
	}
	if wasReady {
		if _, err := execCancelForHold(app, t, ctx.b, ctx.actor); err != nil {
			return false, err
		}
	}
	execInvalidateStale(app, t, ctx.b, ctx.actor)
	return true, nil
}

func attachRecordAdded(app core.App, kind string, parent *core.Record, saved []*core.Record, ctx attachmentCtx, h attachmentReviewHooks) (bool, error) {
	withdrawn, err := attachWithdrawForChange(app, kind, parent, ctx, h)
	if err != nil {
		return false, err
	}
	for _, r := range saved {
		ch := attachDescribe(r)
		if withdrawn {
			ch["review_withdrawn"] = true
		}
		if err := attachAudit(app, parent.Id, "attachment.add", ctx, ch); err != nil {
			return false, err
		}
	}
	return withdrawn, nil
}

func attachLinkState(r *core.Record) string {
	if r.GetString("revoked_at") != "" {
		return "revoked"
	}
	if r.GetString("used_at") != "" {
		return "used"
	}
	exp, ok := parseTimeISO(r.GetString("expires_at"))
	if !ok || !exp.After(time.Now().UTC()) {
		return "expired"
	}
	return "active"
}

func attachmentsExported(r *core.Record, app core.App) map[string]any {
	out := r.PublicExport()
	name := r.Collection().Name
	if name == "crew_upload_links" {
		out["state"] = attachLinkState(r)
	}
	if name == "crew_settings" {
		out["storage_used_bytes"] = attachStorageUsed(app)
		out["max_file_bytes"] = attachMaxFileBytes
		out["max_active_attachments"] = attachMaxActive
	}
	return out
}

func attachmentsSnapshot(app core.App, taskID string) []map[string]any {
	rows := attachActive(app, taskID)
	out := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		out = append(out, map[string]any{
			"id":     r.Id,
			"sha256": r.GetString("sha256"),
		})
	}
	return out
}

func attachmentsSnapshotMatches(app core.App, review *core.Record) bool {
	raw := strings.TrimSpace(review.GetString("attachments"))
	if raw == "" || raw == "null" {
		return true
	}
	var saved any
	if err := json.Unmarshal([]byte(raw), &saved); err != nil {
		return false
	}
	savedCanon, _ := marshalNoEscape(saved)
	curCanon, _ := marshalNoEscape(attachmentsSnapshot(app, review.GetString("task")))
	return savedCanon == curCanon
}

type parsedMarkdown struct {
	refs      []string
	dataImage bool
}

func attachmentsMarkdown(text string) parsedMarkdown {
	res := crewMarkdownRefs(text)
	var refs []string
	switch v := res["refs"].(type) {
	case []string:
		refs = v
	case []any:
		for _, item := range v {
			refs = append(refs, fmt.Sprint(item))
		}
	}
	return parsedMarkdown{
		refs:      refs,
		dataImage: boolField(res, "data_image"),
	}
}

func attachmentsCheckRefs(app core.App, kind string, r *core.Record, values map[string]any, op string) error {
	for _, field := range attachTextFields[kind] {
		if text, ok := asString(values[field]); ok {
			prev := ""
			if op != "create" {
				prev = r.GetString(field)
			}
			if err := attachCheckTextRefs(app, r, text, prev, field, op); err != nil {
				return err
			}
		}
	}
	if kind == "task" && hasKey(values, "draft_options") {
		savedOpts, _ := reviewStoredOptions(r, "draft_options")
		savedByKey := map[string]string{}
		for _, c := range savedOpts {
			savedByKey[c.Key] = c.Body
		}
		if opts, ok := values["draft_options"].([]reviewOption); ok {
			for _, opt := range opts {
				if err := attachCheckTextRefs(app, r, opt.Body, savedByKey[opt.Key], "draft_options", op); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func attachCheckTextRefs(app core.App, r *core.Record, text, previous, field, op string) error {
	before := map[string]bool{}
	if previous != "" {
		for _, ref := range attachmentsMarkdown(previous).refs {
			before[ref] = true
		}
	}
	parsed := attachmentsMarkdown(text)
	if parsed.dataImage || reHTMLDataImg.MatchString(text) {
		return badRequestErr(field + " embeds a data: image; attach the file and reference it as ![alt](attachment:ID)")
	}
	for _, ref := range parsed.refs {
		if reAttachmentNewPh.MatchString(ref) {
			return badRequestErr("attachment:" + ref + " placeholders work only in task.create, note.create or task.comment with files")
		}
		var a *core.Record
		if reCrewRecordID.MatchString(ref) {
			a = findRecordOrNil(app, "crew_attachments", ref)
		}
		if a == nil {
			return badRequestErr("Unknown attachment reference attachment:" + ref)
		}
		if a.GetString("parent") != r.Id {
			return badRequestErr("attachment:" + ref + " belongs to another task or note; attach the file here first")
		}
		if a.GetBool("archived") && !before[ref] && op != "restore" {
			return badRequestErr("attachment:" + ref + " is archived; restore it before referencing it")
		}
	}
	return nil
}

func attachResolvePlaceholders(text string, ids []string) (string, error) {
	var firstErr error
	out := reAttachPlacehold.ReplaceAllStringFunc(text, func(all string) string {
		if firstErr != nil {
			return all
		}
		m := reAttachPlacehold.FindStringSubmatch(all)
		if len(m) < 2 {
			return all
		}
		n, err := strconv.Atoi(m[1])
		if err != nil || n < 1 || n > len(ids) {
			firstErr = badRequestErr(fmt.Sprintf("%s does not match an uploaded file (1 to %d)", all, len(ids)))
			return all
		}
		return "attachment:" + ids[n-1]
	})
	return out, firstErr
}

func attachmentsStageCreate(app core.App, kind string, r *core.Record, values map[string]any, files []map[string]any, ctx attachmentCtx) ([]*core.Record, error) {
	hasErr := false
	for _, f := range files {
		if strField(f, "error_code") != "" {
			hasErr = true
			break
		}
	}
	if hasErr {
		res := make([]map[string]any, 0, len(files))
		for _, f := range files {
			if ec := strField(f, "error_code"); ec != "" {
				res = append(res, attachFailure(f, ec, strField(f, "error_message")))
			} else {
				res = append(res, map[string]any{"index": f["index"], "name": strField(f, "name"), "ok": true})
			}
		}
		return nil, attachFailFiles("No "+kind+" was created: a file was refused", res)
	}
	r.Set("id", security.RandomStringWithAlphabet(15, attachLowerAlnumAlphabet))
	saved, results, err := attachAddFiles(app, kind, r, files, ctx)
	if err != nil {
		return nil, err
	}
	if len(saved) != len(files) {
		return nil, attachFailFiles("No "+kind+" was created: a file was refused", results)
	}
	ids := make([]string, 0, len(saved))
	for _, x := range saved {
		ids = append(ids, x.Id)
	}
	for _, f := range attachTextFields[kind] {
		if s, ok := asString(values[f]); ok {
			resolved, err := attachResolvePlaceholders(s, ids)
			if err != nil {
				return nil, err
			}
			values[f] = resolved
		}
	}
	if opts, ok := values["draft_options"].([]reviewOption); ok {
		for i := range opts {
			resolved, err := attachResolvePlaceholders(opts[i].Body, ids)
			if err != nil {
				return nil, err
			}
			opts[i].Body = resolved
		}
		values["draft_options"] = opts
	}
	return saved, nil
}

func attachmentsStageComment(app core.App, task *core.Record, d map[string]any, files []map[string]any, ctx attachmentCtx, h attachmentReviewHooks) ([]*core.Record, bool, error) {
	var saved []*core.Record
	withdrawn := false
	if len(files) > 0 {
		if err := attachRequireActiveParent(app, "task", task); err != nil {
			return nil, false, err
		}
		hasErr := false
		for _, f := range files {
			if strField(f, "error_code") != "" {
				hasErr = true
				break
			}
		}
		if hasErr {
			res := make([]map[string]any, 0, len(files))
			for _, f := range files {
				if ec := strField(f, "error_code"); ec != "" {
					res = append(res, attachFailure(f, ec, strField(f, "error_message")))
				} else {
					res = append(res, map[string]any{"index": f["index"], "name": strField(f, "name"), "ok": true})
				}
			}
			return nil, false, attachFailFiles("No comment was added: a file was refused", res)
		}
		var results []map[string]any
		var err error
		saved, results, err = attachAddFiles(app, "task", task, files, ctx)
		if err != nil {
			return nil, false, err
		}
		if len(saved) != len(files) {
			return nil, false, attachFailFiles("No comment was added: a file was refused", results)
		}
		ids := make([]string, 0, len(saved))
		for _, x := range saved {
			ids = append(ids, x.Id)
		}
		resolved, err := attachResolvePlaceholders(strField(d, "body"), ids)
		if err != nil {
			return nil, false, err
		}
		d["body"] = resolved
	}
	if err := attachCheckCommentRefs(app, task, strField(d, "body")); err != nil {
		return nil, false, err
	}
	if len(saved) > 0 {
		var err error
		withdrawn, err = attachRecordAdded(app, "task", task, saved, ctx, h)
		if err != nil {
			return nil, false, err
		}
	}
	return saved, withdrawn, nil
}

func attachCheckCommentRefs(app core.App, task *core.Record, text string) error {
	parsed := attachmentsMarkdown(text)
	if parsed.dataImage || reHTMLDataImg.MatchString(text) {
		return badRequestErr("Comment embeds a data: image; attach the file and reference it as ![alt](attachment:ID)")
	}
	for _, ref := range parsed.refs {
		if reAttachmentNewPh.MatchString(ref) {
			return badRequestErr("attachment:" + ref + " does not match a file sent with this comment")
		}
		var a *core.Record
		if reCrewRecordID.MatchString(ref) {
			a = findRecordOrNil(app, "crew_attachments", ref)
		}
		if a == nil {
			return badRequestErr("Unknown attachment reference attachment:" + ref)
		}
		if a.GetString("parent") != task.Id {
			return badRequestErr("attachment:" + ref + " belongs to another task or note; attach the file here first")
		}
		if a.GetBool("archived") {
			return badRequestErr("attachment:" + ref + " is archived; restore it before referencing it")
		}
	}
	return nil
}

func attachmentsRecordCreated(app core.App, kind string, r *core.Record, saved []*core.Record, ctx attachmentCtx) error {
	for _, a := range saved {
		if err := attachAudit(app, r.Id, "attachment.add", ctx, attachDescribe(a)); err != nil {
			return err
		}
	}
	return nil
}

func attachmentsHandle(app core.App, e *core.RequestEvent, b map[string]any, actor string, isAgent bool, files []map[string]any, h attachmentReviewHooks) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if d == nil {
		d = map[string]any{}
	}
	ctx := attachmentCtx{b: b, actor: actor, isAgent: isAgent, ownerTouch: !isAgent}
	action := strField(b, "action")

	switch action {
	case "attachment.add":
		if err := attachOnlyKeys(d, []string{"task", "note", "artifact"}); err != nil {
			return nil, err
		}
		if len(files) == 0 {
			return nil, badRequestErr("Add at least one file (multipart parts named files, or data.files)")
		}
		kind, parent, err := attachParentOf(app, d)
		if err != nil {
			return nil, err
		}
		if err := attachRequireActiveParent(app, kind, parent); err != nil {
			return nil, err
		}
		if kind == "task" {
			if err := execGuardTaskWrite(app, parent, b, isAgent, false); err != nil {
				return nil, err
			}
		}
		return attachIdempotentFiles(app, b, files, func() (map[string]any, error) {
			saved, results, err := attachAddFiles(app, kind, parent, files, ctx)
			if err != nil {
				return nil, err
			}
			if len(saved) == 0 {
				return nil, attachFailFiles("No file was attached", results)
			}
			withdrawn, err := attachRecordAdded(app, kind, parent, saved, ctx, h)
			if err != nil {
				return nil, err
			}
			exportedList := make([]map[string]any, 0, len(saved))
			for _, r := range saved {
				exportedList = append(exportedList, r.PublicExport())
			}
			return map[string]any{
				"attachments":      exportedList,
				"results":          results,
				"review_withdrawn": withdrawn,
			}, nil
		})

	case "attachment.archive", "attachment.restore":
		if err := attachOnlyKeys(d, nil); err != nil {
			return nil, err
		}
		r, err := attachGet(app, "crew_attachments", b["id"])
		if err != nil {
			return nil, err
		}
		kind := r.GetString("parent_kind")
		parent, err := attachParentRecord(app, kind, r.GetString("parent"))
		if err != nil {
			return nil, err
		}
		if err := attachRequireActiveParent(app, kind, parent); err != nil {
			return nil, err
		}
		if kind == "task" {
			if err := execGuardTaskWrite(app, parent, b, isAgent, false); err != nil {
				return nil, err
			}
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := attachCheckRev(r, b); err != nil {
				return nil, err
			}
			archive := action == "attachment.archive"
			if archive == r.GetBool("archived") {
				if archive {
					return nil, badRequestErr("Attachment is already archived")
				}
				return nil, badRequestErr("Attachment is not archived")
			}
			if !archive && len(attachActive(app, parent.Id)) >= attachMaxActive {
				article := "A "
				if kind == "artifact" {
					article = "An "
				}
				return nil, badRequestErr(article + kind + " holds at most 20 active attachments; archive one first")
			}
			r.Set("archived", archive)
			if archive {
				r.Set("archived_at", nowISO())
				r.Set("archived_by", actor)
			} else {
				r.Set("archived_at", "")
				r.Set("archived_by", "")
			}
			r.Set("revision", r.GetInt("revision")+1)
			if err := app.Save(r); err != nil {
				return nil, err
			}
			withdrawn, err := attachWithdrawForChange(app, kind, parent, ctx, h)
			if err != nil {
				return nil, err
			}
			changes := map[string]any{"attachment": r.Id, "name": r.GetString("name")}
			if withdrawn {
				changes["review_withdrawn"] = true
			}
			if err := attachAudit(app, parent.Id, action, ctx, changes); err != nil {
				return nil, err
			}
			out := r.PublicExport()
			out["review_withdrawn"] = withdrawn
			return out, nil
		}, false)

	case "upload_link.create":
		if strField(b, "idempotency_key") != "" {
			return nil, badRequestErr("upload_link.create does not take idempotency_key; its token is shown once")
		}
		if err := attachOnlyKeys(d, []string{"task", "note", "expires_in_minutes", "max_files"}); err != nil {
			return nil, err
		}
		kind, parent, err := attachParentOf(app, d)
		if err != nil {
			return nil, err
		}
		if err := attachRequireActiveParent(app, kind, parent); err != nil {
			return nil, err
		}
		minutes := 15
		if hasKey(d, "expires_in_minutes") {
			m, ok := asInt(d["expires_in_minutes"])
			if !ok || m < 1 || m > 1440 {
				return nil, badRequestErr("expires_in_minutes must be an integer from 1 to 1440")
			}
			minutes = m
		}
		maxFiles := 10
		if hasKey(d, "max_files") {
			mf, ok := asInt(d["max_files"])
			if !ok || mf < 1 || mf > attachMaxActive {
				return nil, badRequestErr("max_files must be an integer from 1 to 20")
			}
			maxFiles = mf
		}
		token := security.RandomStringWithAlphabet(43, artifactTokenAlnum)
		col, err := app.FindCollectionByNameOrId("crew_upload_links")
		if err != nil {
			return nil, err
		}
		r := core.NewRecord(col)
		r.Set("parent_kind", kind)
		r.Set("parent", parent.Id)
		r.Set("token_hash", security.SHA256(token))
		r.Set("created_by", actor)
		r.Set("expires_at", formatTimeISO(time.Now().UTC().Add(time.Duration(minutes)*time.Minute)))
		r.Set("max_files", maxFiles)
		r.Set("files_added", 0)
		r.Set("failed_uploads", 0)
		r.Set("revision", 1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := attachAudit(app, parent.Id, action, ctx, map[string]any{
			"upload_link": r.Id,
			"expires_at":  r.GetString("expires_at"),
			"max_files":   maxFiles,
		}); err != nil {
			return nil, err
		}
		out := attachmentsExported(r, app)
		out["token"] = token
		out["path"] = "#/upload/" + token
		if base := webhookInstanceURL(app); base != "" {
			out["url"] = base + "/" + strField(out, "path")
		}
		return out, nil

	case "upload_link.revoke":
		if err := attachOnlyKeys(d, nil); err != nil {
			return nil, err
		}
		r, err := attachGet(app, "crew_upload_links", b["id"])
		if err != nil {
			return nil, err
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := attachCheckRev(r, b); err != nil {
				return nil, err
			}
			if r.GetString("revoked_at") != "" {
				return nil, badRequestErr("Upload link is already revoked")
			}
			r.Set("revoked_at", nowISO())
			r.Set("revoked_by", actor)
			r.Set("revision", r.GetInt("revision")+1)
			if err := app.Save(r); err != nil {
				return nil, err
			}
			if err := attachAudit(app, r.GetString("parent"), action, ctx, map[string]any{"upload_link": r.Id}); err != nil {
				return nil, err
			}
			return attachmentsExported(r, app), nil
		}, false)

	case "storage.update":
		if err := attachOnlyKeys(d, []string{"storage_limit_bytes"}); err != nil {
			return nil, err
		}
		s, err := attachGet(app, "crew_settings", b["id"])
		if err != nil {
			return nil, err
		}
		val, ok := asInt64(d["storage_limit_bytes"])
		if !ok || val < attachMinStorageLim || val > attachMaxStorageLim {
			return nil, badRequestErr("storage_limit_bytes must be an integer from 1048576 (1 MiB) to 1099511627776 (1 TiB)")
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := attachCheckRev(s, b); err != nil {
				return nil, err
			}
			old := s.GetInt("storage_limit_bytes")
			s.Set("storage_limit_bytes", val)
			s.Set("revision", s.GetInt("revision")+1)
			if err := app.Save(s); err != nil {
				return nil, err
			}
			if err := attachAudit(app, s.Id, action, ctx, map[string]any{
				"storage_limit_bytes": map[string]any{"old": old, "new": val},
			}); err != nil {
				return nil, err
			}
			return attachmentsExported(s, app), nil
		}, false)

	case "settings.update":
		if err := attachOnlyKeys(d, attachSettingsFields); err != nil {
			return nil, err
		}
		s, err := attachGet(app, "crew_settings", b["id"])
		if err != nil {
			return nil, err
		}
		hasAny := false
		for _, k := range attachSettingsFields {
			if hasKey(d, k) {
				hasAny = true
				break
			}
		}
		if !hasAny {
			return nil, badRequestErr("Send at least one reader preference")
		}
		if hasKey(d, "session_guide_off") {
			if _, ok := asBool(d["session_guide_off"]); !ok {
				return nil, badRequestErr("session_guide_off must be true or false")
			}
		}
		if hasKey(d, "instance_line_visible") {
			if _, ok := asBool(d["instance_line_visible"]); !ok {
				return nil, badRequestErr("instance_line_visible must be true or false")
			}
		}
		if hasKey(d, "instance_line_color") {
			c, ok := asString(d["instance_line_color"])
			if !ok || !reHexColor.MatchString(c) {
				return nil, badRequestErr("instance_line_color must be a six-digit hex color starting with #")
			}
		}
		if hasKey(d, "language") {
			lang, ok := asString(d["language"])
			if !ok || !slices.Contains(attachLanguages, lang) {
				return nil, badRequestErr(`language must be "", "en", "de" or "it"`)
			}
		}
		var tap map[string]any
		if hasKey(d, "agent_tap") {
			tap, err = attachValidateAgentTap(app, d["agent_tap"])
			if err != nil {
				return nil, err
			}
		}
		var help []string
		if hasKey(d, "hidden_help") {
			help, err = attachValidateHiddenHelp(d["hidden_help"])
			if err != nil {
				return nil, err
			}
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := attachCheckRev(s, b); err != nil {
				return nil, err
			}
			changes := map[string]any{}
			if hasKey(d, "session_guide_off") {
				v := boolField(d, "session_guide_off")
				changes["session_guide_off"] = map[string]any{"old": s.GetBool("session_guide_off"), "new": v}
				s.Set("session_guide_off", v)
			}
			if hasKey(d, "instance_line_visible") {
				v := boolField(d, "instance_line_visible")
				changes["instance_line_visible"] = map[string]any{"old": s.GetBool("instance_line_visible"), "new": v}
				s.Set("instance_line_visible", v)
			}
			if hasKey(d, "instance_line_color") {
				color := strings.ToLower(strField(d, "instance_line_color"))
				changes["instance_line_color"] = map[string]any{"old": s.GetString("instance_line_color"), "new": color}
				s.Set("instance_line_color", color)
			}
			if hasKey(d, "language") {
				lang := strField(d, "language")
				changes["language"] = map[string]any{"old": s.GetString("language"), "new": lang}
				s.Set("language", lang)
			}
			if hasKey(d, "agent_tap") {
				changes["agent_tap"] = map[string]any{"old": attachStoredTap(s), "new": tap}
				s.Set("agent_tap", tap)
			}
			if hasKey(d, "hidden_help") {
				changes["hidden_help"] = map[string]any{"old": attachStoredHelp(s), "new": help}
				s.Set("hidden_help", help)
			}
			s.Set("revision", s.GetInt("revision")+1)
			if err := app.Save(s); err != nil {
				return nil, err
			}
			if err := attachAudit(app, s.Id, action, ctx, changes); err != nil {
				return nil, err
			}
			return attachmentsExported(s, app), nil
		}, false)

	case "mcp.redirect_exceptions.update":
		if err := attachOnlyKeys(d, []string{"mcp_redirect_exceptions"}); err != nil {
			return nil, err
		}
		if !hasKey(d, "mcp_redirect_exceptions") {
			return nil, badRequestErr("Send mcp_redirect_exceptions (an array of exact private callback URIs)")
		}
		checked := validateMCPRedirectExceptions(d["mcp_redirect_exceptions"])
		if errStr := strField(checked, "error"); errStr != "" {
			return nil, badRequestErr(errStr)
		}
		next := []string{}
		if v, ok := checked["redirects"].([]string); ok {
			next = v
		}
		s, err := attachGet(app, "crew_settings", b["id"])
		if err != nil {
			return nil, err
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := attachCheckRev(s, b); err != nil {
				return nil, err
			}
			old := attachStoredMCPRedirectExceptions(s)
			s.Set("mcp_redirect_exceptions", next)
			s.Set("revision", s.GetInt("revision")+1)
			if err := app.Save(s); err != nil {
				return nil, err
			}
			if err := attachAudit(app, s.Id, action, ctx, map[string]any{
				"mcp_redirect_exceptions": map[string]any{"old_count": len(old), "new_count": len(next)},
			}); err != nil {
				return nil, err
			}
			return attachmentsExported(s, app), nil
		}, false)
	}
	return nil, badRequestErr("Unknown action")
}

// --- Public upload-link endpoints ---

func attachTokenOf(e *core.RequestEvent) string {
	return e.Request.Header.Get("X-Crew-Upload-Token")
}

func attachFindLink(app core.App, token string) (*core.Record, *core.Record, error) {
	if !reUploadToken.MatchString(token) {
		return nil, nil, notFoundErr("Upload link not found")
	}
	rows, err := app.FindRecordsByFilter("crew_upload_links", "token_hash={:h}", "", 1, 0, dbx.Params{"h": security.SHA256(token)})
	if err != nil || len(rows) == 0 {
		return nil, nil, notFoundErr("Upload link not found")
	}
	link := rows[0]
	state := attachLinkState(link)
	if state != "active" {
		msgMap := map[string]string{
			"used":    "This upload link was already used",
			"revoked": "This upload link was revoked",
			"expired": "This upload link has expired",
		}
		return nil, nil, apis.NewApiError(http.StatusGone, msgMap[state], map[string]any{})
	}
	parent, err := attachParentRecord(app, link.GetString("parent_kind"), link.GetString("parent"))
	if err != nil {
		return nil, nil, err
	}
	if !attachParentActive(app, link.GetString("parent_kind"), parent) {
		return nil, nil, apis.NewApiError(http.StatusGone, "This upload link no longer accepts files", map[string]any{})
	}
	return link, parent, nil
}

func attachmentsUploadInfo(e *core.RequestEvent) error {
	link, parent, err := attachFindLink(e.App, attachTokenOf(e))
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{
		"parent_kind":       link.GetString("parent_kind"),
		"title":             parent.GetString("title"),
		"expires_at":        link.GetString("expires_at"),
		"max_files":         link.GetInt("max_files"),
		"max_file_bytes":    attachMaxFileBytes,
		"max_request_bytes": attachMaxRequestBytes - 1048576,
	})
}

func attachmentsUploadFiles(e *core.RequestEvent, h attachmentReviewHooks) error {
	token := attachTokenOf(e)
	link, _, err := attachFindLink(e.App, token)
	if err != nil {
		return err
	}
	maxFiles := link.GetInt("max_files")
	res, err := prepareDropUpload(e, crewUploadLinkFiles(e))
	if err != nil {
		return err
	}
	if errStr := strField(res, "error"); errStr != "" {
		return badRequestErr(errStr)
	}
	files, _ := res["files"].([]map[string]any)
	if len(files) == 0 {
		return badRequestErr("Add at least one file")
	}
	if len(files) > maxFiles {
		return badRequestErr(fmt.Sprintf("This link accepts at most %d files", maxFiles))
	}
	status := http.StatusOK
	var body map[string]any
	err = e.App.RunInTransaction(func(txApp core.App) error {
		txLink, txParent, err := attachFindLink(txApp, token)
		if err != nil {
			return err
		}
		if len(files) > txLink.GetInt("max_files") {
			return badRequestErr(fmt.Sprintf("This link accepts at most %d files", txLink.GetInt("max_files")))
		}
		kind := txLink.GetString("parent_kind")
		ctx := attachmentCtx{
			b:          map[string]any{"reported_agent": "", "reason": "via upload link " + txLink.Id, "data": map[string]any{}},
			actor:      "upload_link:" + txLink.Id,
			isAgent:    false,
			ownerTouch: false,
			link:       txLink,
		}
		saved, rawResults, err := attachAddFiles(txApp, kind, txParent, files, ctx)
		if err != nil {
			return err
		}
		results := make([]map[string]any, 0, len(rawResults))
		for _, r := range rawResults {
			x := map[string]any{"index": r["index"], "name": r["name"], "ok": r["ok"]}
			if hasKey(r, "error") {
				x["error"] = r["error"]
			}
			results = append(results, x)
		}
		if len(saved) == 0 {
			txLink.Set("failed_uploads", txLink.GetInt("failed_uploads")+1)
			if txLink.GetInt("failed_uploads") >= attachMaxFailedUploads {
				txLink.Set("revoked_at", nowISO())
				txLink.Set("revoked_by", "system:failed_uploads")
			}
			txLink.Set("revision", txLink.GetInt("revision")+1)
			if err := txApp.Save(txLink); err != nil {
				return err
			}
			status = http.StatusBadRequest
			body = map[string]any{"status": 400, "message": "No file was added", "data": map[string]any{}, "results": results}
			return nil
		}
		if _, err := attachRecordAdded(txApp, kind, txParent, saved, ctx, h); err != nil {
			return err
		}
		txLink.Set("files_added", len(saved))
		txLink.Set("used_at", nowISO())
		txLink.Set("revision", txLink.GetInt("revision")+1)
		if err := txApp.Save(txLink); err != nil {
			return err
		}
		body = map[string]any{"added": len(saved), "results": results}
		return nil
	})
	if err != nil {
		return err
	}
	return e.JSON(status, body)
}
