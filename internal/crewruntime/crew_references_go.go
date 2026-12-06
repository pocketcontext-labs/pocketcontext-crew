package crewruntime

import (
	"fmt"
	"regexp"
	"slices"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const crewReferencesMaxIDs = 100

var reCrewRecordID = regexp.MustCompile(`^[a-z0-9]{15}$`)

func refByIDs(app core.App, collection string, ids []string) []*core.Record {
	if len(ids) == 0 {
		return nil
	}
	recs, err := app.FindRecordsByIds("crew_"+collection, ids)
	if err != nil {
		return nil
	}
	return recs
}

func refOne(app core.App, collection, id string) *core.Record {
	return findRecordOrNil(app, "crew_"+collection, id)
}

func refWithBase(app core.App, path string) string {
	base := webhookInstanceURL(app)
	if base != "" {
		return base + "/" + path
	}
	return ""
}

func refResult(app core.App, id, collection, title, path string, extra map[string]any) map[string]any {
	out := map[string]any{
		"id":         id,
		"collection": collection,
		"title":      title,
		"path":       path,
	}
	if u := refWithBase(app, path); u != "" {
		out["url"] = u
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func refNoteArchived(app core.App, n *core.Record) bool {
	if n.GetBool("archived") {
		return true
	}
	b := refOne(app, "buckets", n.GetString("bucket"))
	return b != nil && b.GetBool("archived")
}

type refParentInfo struct {
	kind   string
	record *core.Record
	title  string
	path   string
}

func refParentItem(app core.App, id string) *refParentInfo {
	if t := refOne(app, "tasks", id); t != nil {
		return &refParentInfo{
			kind:   "task",
			record: t,
			title:  t.GetString("title"),
			path:   crewRecordLinkMust(app, "tasks", t.Id, t.GetString("title"))["path"],
		}
	}
	if n := refOne(app, "notes", id); n != nil {
		return &refParentInfo{
			kind:   "note",
			record: n,
			title:  n.GetString("title"),
			path:   crewRecordLinkMust(app, "notes", n.Id, n.GetString("title"))["path"],
		}
	}
	return nil
}

func refPlainPath(p string) string {
	if i := strings.IndexByte(p, '?'); i >= 0 {
		return p[:i]
	}
	return p
}

func referencesResolve(app core.App, input any) (map[string]any, error) {
	raw, ok := asSlice(input)
	if !ok {
		return nil, badRequestErr("ids must be an array of record ids")
	}
	if len(raw) > crewReferencesMaxIDs {
		return nil, badRequestErr(fmt.Sprintf("ids takes at most %d ids", crewReferencesMaxIDs))
	}
	ids := make([]string, 0, len(raw))
	for _, item := range raw {
		id, ok := asString(item)
		if !ok || !reCrewRecordID.MatchString(id) {
			return nil, badRequestErr("ids must be 15-character record ids")
		}
		if !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	found := map[string]map[string]any{}
	left := append([]string(nil), ids...)
	take := func(collection string, fn func(*core.Record) map[string]any) {
		if len(left) == 0 {
			return
		}
		for _, r := range refByIDs(app, collection, left) {
			if out := fn(r); out != nil {
				found[r.Id] = out
			}
		}
		next := left[:0]
		for _, id := range left {
			if _, ok := found[id]; !ok {
				next = append(next, id)
			}
		}
		left = next
	}

	take("tasks", func(r *core.Record) map[string]any {
		return refResult(app, r.Id, "tasks", r.GetString("title"),
			crewRecordLinkMust(app, "tasks", r.Id, r.GetString("title"))["path"],
			map[string]any{"archived": r.GetBool("archived"), "state": r.GetString("status")})
	})
	take("notes", func(r *core.Record) map[string]any {
		return refResult(app, r.Id, "notes", r.GetString("title"),
			crewRecordLinkMust(app, "notes", r.Id, r.GetString("title"))["path"],
			map[string]any{"archived": refNoteArchived(app, r)})
	})
	take("reviews", func(r *core.Record) map[string]any {
		t := refOne(app, "tasks", r.GetString("task"))
		title := "task"
		if t != nil {
			title = t.GetString("title")
		}
		return refResult(app, r.Id, "reviews", "Review: "+title, "#/approvals/"+r.Id,
			map[string]any{"state": r.GetString("status")})
	})
	take("buckets", func(r *core.Record) map[string]any {
		return refResult(app, r.Id, "buckets", r.GetString("name"),
			crewRecordLinkMust(app, "buckets", r.Id, r.GetString("name"))["path"],
			map[string]any{"archived": r.GetBool("archived")})
	})
	take("agents", func(r *core.Record) map[string]any {
		return refResult(app, r.Id, "agents", r.GetString("name"),
			crewRecordLinkMust(app, "agents", r.Id, r.GetString("name"))["path"],
			map[string]any{"archived": r.GetBool("archived")})
	})
	take("artifacts", func(r *core.Record) map[string]any {
		title := r.GetString("title")
		if title == "" {
			title = r.GetString("published_title")
		}
		if title == "" {
			title = "Artifact"
		}
		return refResult(app, r.Id, "artifacts", title, "#/shared/"+r.Id,
			map[string]any{"archived": r.GetBool("archived")})
	})
	take("attachments", func(r *core.Record) map[string]any {
		kind := r.GetString("parent_kind")
		parentID := r.GetString("parent")
		extra := map[string]any{"archived": r.GetBool("archived"), "parent": parentID}
		if kind == "artifact" {
			if refOne(app, "artifacts", parentID) != nil {
				return refResult(app, r.Id, "attachments", r.GetString("name"), "#/shared/"+parentID, extra)
			}
			return nil
		}
		p := refParentItem(app, parentID)
		if p == nil {
			return nil
		}
		return refResult(app, r.Id, "attachments", r.GetString("name"), p.path+"?file="+r.Id, extra)
	})
	take("events", func(r *core.Record) map[string]any {
		p := refParentItem(app, r.GetString("parent"))
		if p == nil {
			return nil
		}
		action := r.GetString("action")
		isComment := action == "task.comment" && r.GetString("body") != ""
		if p.kind == "task" {
			col := "events"
			prefix := "Activity on "
			suffix := "?tab=activity"
			if isComment {
				col = "comments"
				prefix = "Comment on "
				suffix = "?comment=" + r.Id
			}
			return refResult(app, r.Id, col, prefix+p.title, p.path+suffix, map[string]any{"parent": p.record.Id})
		}
		return refResult(app, r.Id, "events", "Activity on "+p.title, refPlainPath(p.path), map[string]any{"parent": p.record.Id})
	})
	take("note_revisions", func(r *core.Record) map[string]any {
		n := refOne(app, "notes", r.GetString("note"))
		if n == nil {
			return nil
		}
		return refResult(app, r.Id, "note_revisions",
			fmt.Sprintf("Revision %d of %s", r.GetInt("revision"), n.GetString("title")),
			crewRecordLinkMust(app, "notes", n.Id, n.GetString("title"))["path"],
			map[string]any{"parent": n.Id})
	})
	take("session_revisions", func(r *core.Record) map[string]any {
		a := refOne(app, "agents", r.GetString("agent"))
		if a == nil {
			return nil
		}
		return refResult(app, r.Id, "session_revisions",
			fmt.Sprintf("Session instructions revision %d for %s", r.GetInt("revision"), a.GetString("name")),
			crewRecordLinkMust(app, "agents", a.Id, a.GetString("name"))["path"],
			map[string]any{"parent": a.Id})
	})

	items := make([]map[string]any, 0, len(found))
	for _, id := range ids {
		if item, ok := found[id]; ok {
			items = append(items, item)
		}
	}
	return map[string]any{"items": items}, nil
}
