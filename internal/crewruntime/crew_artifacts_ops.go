package crewruntime

import (
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

const (
	artifactTokenAlnum  = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	artifactTokenLength = 32
	artifactMaxSources  = 50
	artifactMaxTitle    = 300
	artifactMaxBody     = 200000
)

var (
	artifactCollections = []string{"artifacts"}
	artifactActions     = []string{
		"artifact.create",
		"artifact.update",
		"artifact.publish",
		"artifact.replace",
		"artifact.revoke",
		"artifact.set_expiry",
		"artifact.archive",
		"artifact.restore",
	}
	artifactOwnerActions = []string{
		"artifact.publish",
		"artifact.replace",
		"artifact.revoke",
		"artifact.set_expiry",
		"artifact.archive",
		"artifact.restore",
	}
	artifactOwnerOnlyMessage = "Publishing, replacing, revoking, expiry, archiving and restoring artifacts happen only in the owner's browser; work clients create and edit drafts"

	reRFC3339Prefix   = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T`)
	reHTMLDataImg     = regexp.MustCompile(`(?i)<img\b[^>]*\bsrc\s*=\s*["']?\s*data:`)
	reAttachmentNewPh = regexp.MustCompile(`(?i)^new-\d+$`)
)

type artifactCtx struct {
	b       map[string]any
	actor   string
	isAgent bool
}

func artifactOnlyKeys(o map[string]any, allowed []string) error {
	for k := range o {
		if !slices.Contains(allowed, k) {
			return badRequestErr("Unsupported field: " + k)
		}
	}
	return nil
}

func artifactGet(app core.App, id any) (*core.Record, error) {
	s, ok := asString(id)
	if !ok || !reCrewRecordID.MatchString(s) {
		return nil, notFoundErr("Artifact not found")
	}
	r, err := app.FindRecordById("crew_artifacts", s)
	if err != nil {
		return nil, notFoundErr("Artifact not found")
	}
	return r, nil
}

func artifactCheckRev(r *core.Record, b map[string]any) error {
	exp, ok := asInt(b["expected_revision"])
	if !ok || exp != r.GetInt("revision") {
		return apis.NewApiError(http.StatusConflict, "Revision conflict; reread and reassess", map[string]any{})
	}
	return nil
}

func artifactJSONList(r *core.Record, field string) []any {
	return recordJSONSlice(r, field)
}

func artifactAudit(app core.App, r *core.Record, action string, ctx artifactCtx, changes map[string]any) error {
	col, err := app.FindCollectionByNameOrId("crew_events")
	if err != nil {
		return err
	}
	ev := core.NewRecord(col)
	ev.Set("parent", r.Id)
	ev.Set("action", action)
	ev.Set("body", "")
	ev.Set("actor", ctx.actor)
	ev.Set("reported_agent", strField(ctx.b, "reported_agent"))
	ev.Set("reason", strField(ctx.b, "reason"))
	ev.Set("changes", changes)
	ev.Set("revision", 1)
	return app.Save(ev)
}

func artifactRecordExpired(r *core.Record, now time.Time) bool {
	at := r.GetString("expires_at")
	if r.GetString("status") != "published" || at == "" {
		return false
	}
	t, ok := parseTimeISO(at)
	if !ok {
		return true
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return !t.After(now)
}

func artifactState(r *core.Record) string {
	if r.GetBool("archived") {
		return "archived"
	}
	if artifactRecordExpired(r, time.Now().UTC()) {
		return "expired"
	}
	return r.GetString("status")
}

func artifactPendingChanges(r *core.Record) bool {
	return artifactState(r) == "published" &&
		(r.GetString("title") != r.GetString("published_title") ||
			r.GetString("body") != r.GetString("published_body"))
}

func artifactMerged(app core.App, r *core.Record) (string, string) {
	if app == nil || !r.GetBool("archived") || r.GetString("replaces") == "" {
		return "", ""
	}
	var row struct {
		Action  string `db:"action"`
		Mode    string `db:"mode"`
		IntoID  string `db:"into_id"`
		Created string `db:"created"`
	}
	err := app.DB().NewQuery(
		"SELECT action, COALESCE(json_extract(changes,'$.mode'),'') AS mode, COALESCE(json_extract(changes,'$.into'),'') AS into_id, created FROM crew_events WHERE parent={:id} AND action IN ('artifact.publish','artifact.archive','artifact.restore') ORDER BY created DESC, rowid DESC LIMIT 1",
	).Bind(dbx.Params{"id": r.Id}).One(&row)
	if err != nil {
		return "", ""
	}
	if row.Action != "artifact.publish" || row.Mode != "replace" || row.IntoID == "" {
		return "", ""
	}
	return row.IntoID, row.Created
}

func artifactExported(r *core.Record, app core.App) map[string]any {
	out := r.PublicExport()
	delete(out, "token")
	st := artifactState(r)
	out["pending_changes"] = artifactPendingChanges(r)
	out["state"] = st
	out["expired"] = st == "expired"
	out["path"] = "#/shared/" + r.Id
	into, at := artifactMerged(app, r)
	out["merged_into"] = into
	out["merged_at"] = at
	return out
}

func artifactWithLink(app core.App, r *core.Record) map[string]any {
	out := artifactExported(r, app)
	token := r.GetString("token")
	if token == "" || out["state"] != "published" {
		return out
	}
	out["token"] = token
	linkPath := "/a/" + token
	out["link_path"] = linkPath
	if base := webhookInstanceURL(app); base != "" {
		out["link"] = base + linkPath
	}
	return out
}

func artifactValidateTitle(value any) (string, error) {
	s, ok := asString(value)
	if !ok {
		return "", badRequestErr("title must be a string")
	}
	t := strings.TrimSpace(s)
	if t == "" {
		return "", badRequestErr("title is required")
	}
	if len(t) > artifactMaxTitle {
		return "", badRequestErr("title is at most 300 characters")
	}
	return t, nil
}

func artifactValidateBody(value any) (string, error) {
	s, ok := asString(value)
	if !ok {
		return "", badRequestErr("body must be a string")
	}
	if len(s) > artifactMaxBody {
		return "", badRequestErr("body is at most 200000 characters")
	}
	return s, nil
}

func artifactValidateSources(app core.App, value any) ([]string, error) {
	arr, ok := asSlice(value)
	if !ok {
		return nil, badRequestErr("sources must be an array of note or task IDs")
	}
	if len(arr) > artifactMaxSources {
		return nil, badRequestErr("sources holds at most 50 IDs")
	}
	out := make([]string, 0, len(arr))
	for _, raw := range arr {
		id, ok := asString(raw)
		if !ok || !reCrewRecordID.MatchString(id) {
			return nil, badRequestErr("sources must contain note or task IDs")
		}
		if slices.Contains(out, id) {
			continue
		}
		found := findRecordOrNil(app, "crew_notes", id) != nil || findRecordOrNil(app, "crew_tasks", id) != nil
		if !found {
			return nil, badRequestErr("Unknown source " + id + "; name a note or task ID")
		}
		out = append(out, id)
	}
	return out, nil
}

func artifactValidateReplaces(app core.App, r *core.Record, value any) (string, error) {
	if value == nil {
		return "", nil
	}
	s, ok := asString(value)
	if !ok {
		return "", badRequestErr("replaces must be an artifact ID or empty")
	}
	if s == "" {
		return "", nil
	}
	if !reCrewRecordID.MatchString(s) {
		return "", badRequestErr("replaces must be an artifact ID or empty")
	}
	if r != nil && r.Id == s {
		return "", badRequestErr("An artifact cannot replace itself")
	}
	target := findRecordOrNil(app, "crew_artifacts", s)
	if target == nil {
		return "", badRequestErr("Unknown artifact " + s + " in replaces")
	}
	if target.GetBool("archived") {
		return "", badRequestErr("replaces names an archived artifact; restore it first")
	}
	if target.GetString("replaces") != "" {
		return "", badRequestErr("replaces names an update draft; name the artifact it updates")
	}
	return target.Id, nil
}

func artifactValidateExpiry(value any) (string, error) {
	if value == nil {
		return "", nil
	}
	s, ok := asString(value)
	if !ok {
		return "", badRequestErr("expires_at must be an RFC 3339 time or empty")
	}
	if s == "" {
		return "", nil
	}
	if !reRFC3339Prefix.MatchString(s) {
		return "", badRequestErr("expires_at must be an RFC 3339 time or empty")
	}
	t, ok := parseTimeISO(s)
	if !ok {
		return "", badRequestErr("expires_at must be an RFC 3339 time or empty")
	}
	if !t.After(time.Now().UTC()) {
		return "", badRequestErr("expires_at must be in the future")
	}
	return formatTimeISO(t), nil
}

func artifactNotArchived(r *core.Record) error {
	if r.GetBool("archived") {
		return badRequestErr("Artifact is archived; restore it before changing it")
	}
	return nil
}

func artifactMarkArchived(r *core.Record, actor string) {
	r.Set("archived", true)
	r.Set("archived_at", nowISO())
	r.Set("archived_by", actor)
}

func artifactSnapshotOf(r *core.Record) map[string]any {
	return map[string]any{
		"published_revision": r.GetInt("published_revision"),
		"title":              r.GetString("published_title"),
		"body":               r.GetString("published_body"),
		"files":              artifactJSONList(r, "published_files"),
	}
}

func artifactFindAttachment(app core.App, ref string) (*core.Record, error) {
	if reCrewRecordID.MatchString(ref) {
		if a := findRecordOrNil(app, "crew_attachments", ref); a != nil {
			return a, nil
		}
	}
	return nil, badRequestErr("Unknown attachment reference attachment:" + ref)
}

func artifactCheckBody(app core.App, r *core.Record, text, op string) error {
	parsed := attachmentsMarkdown(text)
	if parsed.dataImage || reHTMLDataImg.MatchString(text) {
		return badRequestErr("body embeds a data: image; attach the file and reference it as ![alt](attachment:ID)")
	}
	before := map[string]bool{}
	if op != "create" {
		for _, id := range attachmentsMarkdown(r.GetString("body")).refs {
			before[id] = true
		}
	}
	for _, ref := range parsed.refs {
		if reAttachmentNewPh.MatchString(ref) {
			return badRequestErr("attachment:" + ref + " placeholders work only in artifact.create with files")
		}
		a, err := artifactFindAttachment(app, ref)
		if err != nil {
			return err
		}
		if !a.GetBool("image") {
			return badRequestErr("attachment:" + ref + " is not an image; artifacts show PNG, JPEG, GIF and WebP images only")
		}
		if a.GetBool("archived") && !before[ref] {
			return badRequestErr("attachment:" + ref + " is archived; restore it before referencing it")
		}
	}
	return nil
}

func artifactSnapshot(app core.App, r *core.Record, ctx artifactCtx) ([]string, error) {
	t := strings.TrimSpace(r.GetString("title"))
	if t == "" {
		return nil, badRequestErr("Give the artifact a title before publishing")
	}
	files := []string{}
	for _, ref := range attachmentsMarkdown(r.GetString("body")).refs {
		a, err := artifactFindAttachment(app, ref)
		if err != nil {
			return nil, err
		}
		if !a.GetBool("image") {
			return nil, badRequestErr("attachment:" + ref + " is not an image; remove it before publishing")
		}
		if a.GetBool("archived") {
			return nil, badRequestErr("attachment:" + ref + " is archived; restore it or remove the reference before publishing")
		}
		if !slices.Contains(files, a.Id) {
			files = append(files, a.Id)
		}
	}
	r.Set("published_title", t)
	r.Set("published_body", r.GetString("body"))
	r.Set("published_files", files)
	r.Set("published_at", nowISO())
	r.Set("published_by", ctx.actor)
	r.Set("published_revision", r.GetInt("published_revision")+1)
	return files, nil
}

func artifactReplaceInto(app core.App, draft *core.Record, targetID, at string, ctx artifactCtx) (map[string]any, error) {
	target := findRecordOrNil(app, "crew_artifacts", targetID)
	if target == nil {
		return nil, badRequestErr("The artifact this draft updates no longer exists; publish as new")
	}
	if artifactState(target) != "published" {
		return nil, badRequestErr("The link this draft updates is no longer live; publish it as a new link")
	}
	previous := artifactSnapshotOf(target)
	target.Set("title", draft.GetString("title"))
	target.Set("body", draft.GetString("body"))
	target.Set("sources", artifactJSONList(draft, "sources"))
	files, err := artifactSnapshot(app, target, ctx)
	if err != nil {
		return nil, err
	}
	if at != "" {
		target.Set("expires_at", at)
	}
	target.Set("revision", target.GetInt("revision")+1)
	if err := app.Save(target); err != nil {
		return nil, err
	}
	logged := map[string]any{
		"published_revision": target.GetInt("published_revision"),
		"files":              len(files),
		"snapshot":           artifactSnapshotOf(target),
		"previous":           previous,
		"from":               draft.Id,
	}
	if at != "" {
		logged["expires_at"] = at
	}
	if err := artifactAudit(app, target, "artifact.replace", ctx, logged); err != nil {
		return nil, err
	}
	artifactMarkArchived(draft, ctx.actor)
	draft.Set("revision", draft.GetInt("revision")+1)
	if err := app.Save(draft); err != nil {
		return nil, err
	}
	if err := artifactAudit(app, draft, "artifact.publish", ctx, map[string]any{
		"mode": "replace",
		"into": target.Id,
	}); err != nil {
		return nil, err
	}
	return artifactWithLink(app, target), nil
}

func artifactsHandle(app core.App, b map[string]any, actor string, isAgent bool, files []map[string]any) (map[string]any, error) {
	d, _ := asMap(b["data"])
	if d == nil {
		d = map[string]any{}
	}
	ctx := artifactCtx{b: b, actor: actor, isAgent: isAgent}
	action := strField(b, "action")

	if action == "artifact.create" {
		if err := artifactOnlyKeys(d, []string{"title", "body", "sources", "replaces"}); err != nil {
			return nil, err
		}
		create := func() (map[string]any, error) {
			col, err := app.FindCollectionByNameOrId("crew_artifacts")
			if err != nil {
				return nil, err
			}
			r := core.NewRecord(col)
			t, err := artifactValidateTitle(d["title"])
			if err != nil {
				return nil, err
			}
			bodyVal := ""
			if hasKey(d, "body") {
				bodyVal, err = artifactValidateBody(d["body"])
				if err != nil {
					return nil, err
				}
			}
			sourcesVal := []string{}
			if hasKey(d, "sources") {
				sourcesVal, err = artifactValidateSources(app, d["sources"])
				if err != nil {
					return nil, err
				}
			}
			replacesVal := ""
			if hasKey(d, "replaces") {
				replacesVal, err = artifactValidateReplaces(app, nil, d["replaces"])
				if err != nil {
					return nil, err
				}
			}
			values := map[string]any{
				"title":    t,
				"body":     bodyVal,
				"sources":  sourcesVal,
				"replaces": replacesVal,
			}
			var saved []*core.Record
			if len(files) > 0 {
				saved, err = attachmentsStageCreate(app, "artifact", r, values, files, attachmentCtx{b: b, actor: actor})
				if err != nil {
					return nil, err
				}
			}
			bodyStr := strField(values, "body")
			if err := artifactCheckBody(app, r, bodyStr, "create"); err != nil {
				return nil, err
			}
			r.Set("title", values["title"])
			r.Set("body", bodyStr)
			r.Set("sources", values["sources"])
			r.Set("replaces", values["replaces"])
			r.Set("status", "draft")
			r.Set("published_files", []string{})
			r.Set("published_revision", 0)
			r.Set("view_count", 0)
			r.Set("created_by_agent", strings.TrimSpace(strField(b, "reported_agent")))
			r.Set("actor", actor)
			r.Set("revision", 1)
			if err := app.Save(r); err != nil {
				return nil, err
			}
			if err := attachmentsRecordCreated(app, "artifact", r, saved, attachmentCtx{b: b, actor: actor}); err != nil {
				return nil, err
			}
			logged := map[string]any{
				"title":   values["title"],
				"sources": values["sources"],
				"files":   len(saved),
			}
			if replacesVal != "" {
				logged["replaces"] = replacesVal
			}
			if err := artifactAudit(app, r, action, ctx, logged); err != nil {
				return nil, err
			}
			return artifactExported(r, app), nil
		}
		idemBody := b
		if len(files) > 0 {
			idemBody = attachmentsFingerprint(b, files)
		}
		return whIdempotent(app, idemBody, create, false)
	}

	if action == "artifact.update" {
		if err := artifactOnlyKeys(d, []string{"title", "body", "sources", "replaces"}); err != nil {
			return nil, err
		}
		if len(d) == 0 {
			return nil, badRequestErr("Change at least one of title, body, sources or replaces")
		}
		r, err := artifactGet(app, b["id"])
		if err != nil {
			return nil, err
		}
		return whIdempotent(app, b, func() (map[string]any, error) {
			if err := artifactCheckRev(r, b); err != nil {
				return nil, err
			}
			if err := artifactNotArchived(r); err != nil {
				return nil, err
			}
			changes := map[string]any{}
			if hasKey(d, "replaces") {
				if r.GetString("status") != "draft" {
					return nil, badRequestErr("Only a draft that was never published can update another artifact's link")
				}
				rep, err := artifactValidateReplaces(app, r, d["replaces"])
				if err != nil {
					return nil, err
				}
				changes["replaces"] = rep
			}
			if hasKey(d, "title") {
				t, err := artifactValidateTitle(d["title"])
				if err != nil {
					return nil, err
				}
				changes["title"] = t
			}
			if hasKey(d, "body") {
				bv, err := artifactValidateBody(d["body"])
				if err != nil {
					return nil, err
				}
				if err := artifactCheckBody(app, r, bv, "update"); err != nil {
					return nil, err
				}
				changes["body"] = bv
			}
			if hasKey(d, "sources") {
				sv, err := artifactValidateSources(app, d["sources"])
				if err != nil {
					return nil, err
				}
				changes["sources"] = sv
			}
			for k, v := range changes {
				r.Set(k, v)
			}
			r.Set("revision", r.GetInt("revision")+1)
			if err := app.Save(r); err != nil {
				return nil, err
			}
			logged := make(map[string]any, len(changes)+1)
			for k, v := range changes {
				logged[k] = v
			}
			if hasKey(logged, "body") {
				logged["body"] = "(edited)"
			}
			if artifactPendingChanges(r) {
				logged["pending_changes"] = true
			}
			if err := artifactAudit(app, r, action, ctx, logged); err != nil {
				return nil, err
			}
			return artifactExported(r, app), nil
		}, false)
	}

	if strField(b, "idempotency_key") != "" {
		return nil, badRequestErr(action + " does not take idempotency_key; its result carries the link")
	}
	var allowedFields []string
	switch action {
	case "artifact.publish":
		allowedFields = []string{"expires_at", "mode"}
	case "artifact.set_expiry":
		allowedFields = []string{"expires_at"}
	}
	if err := artifactOnlyKeys(d, allowedFields); err != nil {
		return nil, err
	}
	r, err := artifactGet(app, b["id"])
	if err != nil {
		return nil, err
	}
	if err := artifactCheckRev(r, b); err != nil {
		return nil, err
	}
	status := r.GetString("status")
	current := artifactState(r)

	if action == "artifact.restore" {
		if current != "archived" {
			return nil, badRequestErr("Only an archived artifact can be restored")
		}
		r.Set("archived", false)
		r.Set("archived_at", "")
		r.Set("archived_by", "")
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := artifactAudit(app, r, action, ctx, map[string]any{}); err != nil {
			return nil, err
		}
		return artifactExported(r, app), nil
	}
	if current == "archived" {
		return nil, badRequestErr("Artifact is archived; restore it before changing it")
	}
	if action == "artifact.archive" {
		if current == "published" {
			return nil, badRequestErr("Revoke the link before archiving the artifact")
		}
		logged := map[string]any{"state": current}
		if r.GetString("token") != "" {
			r.Set("token", "")
		}
		artifactMarkArchived(r, actor)
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := artifactAudit(app, r, action, ctx, logged); err != nil {
			return nil, err
		}
		return artifactExported(r, app), nil
	}
	if action == "artifact.set_expiry" {
		if current != "published" {
			return nil, badRequestErr("Only a live link can get an expiry; publish again for a new link")
		}
		if !hasKey(d, "expires_at") {
			return nil, badRequestErr("expires_at is required (empty never expires)")
		}
		at, err := artifactValidateExpiry(d["expires_at"])
		if err != nil {
			return nil, err
		}
		r.Set("expires_at", at)
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := artifactAudit(app, r, action, ctx, map[string]any{"expires_at": at}); err != nil {
			return nil, err
		}
		return artifactWithLink(app, r), nil
	}
	if action == "artifact.publish" {
		if current == "published" {
			return nil, badRequestErr("Artifact is already published; use artifact.replace to update it")
		}
		at := ""
		if hasKey(d, "expires_at") {
			at, err = artifactValidateExpiry(d["expires_at"])
			if err != nil {
				return nil, err
			}
		}
		target := r.GetString("replaces")
		if hasKey(d, "mode") {
			ms, ok := asString(d["mode"])
			if !ok || (ms != "replace" && ms != "new") {
				return nil, badRequestErr("mode must be replace or new")
			}
			if target == "" {
				return nil, badRequestErr("mode applies only to a draft that updates another artifact")
			}
		}
		if target != "" && status == "draft" {
			if !hasKey(d, "mode") {
				return nil, badRequestErr("This draft updates another artifact: choose mode replace (same link, new content) or new (a new link)")
			}
			if strField(d, "mode") == "replace" {
				return artifactReplaceInto(app, r, target, at, ctx)
			}
			r.Set("replaces", "")
		}
		var previous map[string]any
		if r.GetInt("published_revision") != 0 {
			previous = artifactSnapshotOf(r)
		}
		pubFiles, err := artifactSnapshot(app, r, ctx)
		if err != nil {
			return nil, err
		}
		r.Set("token", security.RandomStringWithAlphabet(artifactTokenLength, artifactTokenAlnum))
		r.Set("status", "published")
		r.Set("expires_at", at)
		r.Set("revoked_at", "")
		r.Set("revoked_by", "")
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		logged := map[string]any{
			"published_revision": r.GetInt("published_revision"),
			"files":              len(pubFiles),
			"snapshot":           artifactSnapshotOf(r),
		}
		if previous != nil {
			logged["previous"] = previous
		}
		if at != "" {
			logged["expires_at"] = at
		}
		if target != "" {
			logged["mode"] = "new"
		}
		if err := artifactAudit(app, r, action, ctx, logged); err != nil {
			return nil, err
		}
		return artifactWithLink(app, r), nil
	}
	if action == "artifact.replace" {
		if current == "expired" {
			return nil, badRequestErr("The link has expired; publish again for a new link")
		}
		if status != "published" {
			return nil, badRequestErr("Only a published artifact can have its content replaced")
		}
		previous := artifactSnapshotOf(r)
		pubFiles, err := artifactSnapshot(app, r, ctx)
		if err != nil {
			return nil, err
		}
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := artifactAudit(app, r, action, ctx, map[string]any{
			"published_revision": r.GetInt("published_revision"),
			"files":              len(pubFiles),
			"snapshot":           artifactSnapshotOf(r),
			"previous":           previous,
		}); err != nil {
			return nil, err
		}
		return artifactWithLink(app, r), nil
	}
	if action == "artifact.revoke" {
		if status != "published" {
			return nil, badRequestErr("Only a published artifact can be revoked")
		}
		r.Set("status", "revoked")
		r.Set("token", "")
		r.Set("revoked_at", nowISO())
		r.Set("revoked_by", actor)
		r.Set("revision", r.GetInt("revision")+1)
		if err := app.Save(r); err != nil {
			return nil, err
		}
		if err := artifactAudit(app, r, action, ctx, map[string]any{}); err != nil {
			return nil, err
		}
		return artifactExported(r, app), nil
	}
	return nil, badRequestErr("Unknown action")
}

func artifactsLinksRoute(e *core.RequestEvent) error {
	e.Response.Header().Set("Cache-Control", "no-store")
	rows, err := e.App.FindRecordsByFilter("crew_artifacts", "status='published' && token!='' && archived=false", "-published_at", 0, 0)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	items := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		if artifactRecordExpired(r, now) {
			continue
		}
		out := artifactWithLink(e.App, r)
		items = append(items, map[string]any{
			"id":        r.Id,
			"token":     out["token"],
			"link_path": out["link_path"],
			"link":      strField(out, "link"),
		})
	}
	return e.JSON(http.StatusOK, map[string]any{"items": items})
}
