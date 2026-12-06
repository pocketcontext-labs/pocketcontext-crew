package crewruntime

import (
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode"

	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

var (
	reWebURL        = regexp.MustCompile(`(?i)https?://[^\s<>"'` + "`" + `]+`)
	reLocalFilePath = regexp.MustCompile(`(?i)(?:file://|[A-Za-z]:[\\/]|\\\\|~/|\.{1,2}[\\/]|/)[^\n\r<>"'` + "`" + `]*?\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic|pdf|docx?|xlsx?|pptx?|txt|md|csv|json|mp[34]|wav|ogg|mov|webm)`)
	reOptionKey     = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	reNewline       = regexp.MustCompile(`[\r\n]`)
)

func reviewOnlyKeys(value any, allowed []string) (map[string]any, error) {
	m, ok := asMap(value)
	if !ok {
		return nil, badRequestErr("Invalid review option fields")
	}
	for k := range m {
		if !slices.Contains(allowed, k) {
			return nil, badRequestErr("Invalid review option fields")
		}
	}
	return m, nil
}

func isLocalPathPrevDelim(r rune) bool {
	return unicode.IsSpace(r) || r == '(' || r == '<' || r == '[' || r == '"' || r == '\'' || r == '`'
}

func isLocalPathNextDelim(r rune) bool {
	return unicode.IsSpace(r) || r == ')' || r == ']' || r == '>' || r == '"' || r == '\'' || r == '`' || r == ',' || r == ';' || r == ':' || r == '!' || r == '?' || r == '.'
}

func reviewLocalFilePaths(text string) []string {
	clean := reWebURL.ReplaceAllString(text, "")
	var out []string
	seen := map[string]bool{}
	pos := 0
	for pos < len(clean) {
		loc := reLocalFilePath.FindStringIndex(clean[pos:])
		if loc == nil {
			break
		}
		start := pos + loc[0]
		end := pos + loc[1]
		// Check preceding boundary
		prevOK := start == 0
		if !prevOK {
			prevRune := []rune(clean[:start])
			prevOK = isLocalPathPrevDelim(prevRune[len(prevRune)-1])
		}
		// Check following boundary
		nextOK := end == len(clean)
		if !nextOK {
			nextRunes := []rune(clean[end:])
			nextOK = isLocalPathNextDelim(nextRunes[0])
		}
		if prevOK && nextOK {
			match := clean[start:end]
			if !seen[match] {
				seen[match] = true
				out = append(out, match)
			}
			pos = end
		} else {
			pos = start + 1
		}
	}
	return out
}

type reviewOption struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Body  string `json:"body"`
}

func reviewOptionsValidate(input any, present bool) ([]reviewOption, error) {
	if !present {
		return []reviewOption{}, nil
	}
	arr, ok := asSlice(input)
	if !ok || len(arr) > 20 {
		return nil, badRequestErr("options must be an array of at most 20 choices")
	}
	keys := map[string]bool{}
	total := 0
	out := make([]reviewOption, 0, len(arr))
	for _, raw := range arr {
		o, err := reviewOnlyKeys(raw, []string{"key", "label", "body"})
		if err != nil {
			return nil, err
		}
		key, ok := asString(o["key"])
		if !ok || !reOptionKey.MatchString(key) || keys[key] {
			return nil, badRequestErr("Option keys must be unique, 1-64 letters, digits, underscores or hyphens")
		}
		label, ok := asString(o["label"])
		if !ok || strings.TrimSpace(label) == "" || len(label) > 200 {
			return nil, badRequestErr("Each option needs a label of at most 200 characters")
		}
		body, ok := asString(o["body"])
		if !ok || strings.TrimSpace(body) == "" || len(body) > 100000 {
			return nil, badRequestErr("Each option needs a body of at most 100000 characters")
		}
		total += len(body)
		if total > 200000 {
			return nil, badRequestErr("Option bodies exceed 200000 characters")
		}
		keys[key] = true
		out = append(out, reviewOption{Key: key, Label: strings.TrimSpace(label), Body: body})
	}
	return out, nil
}

func reviewStoredOptions(record *core.Record, field string) ([]reviewOption, error) {
	raw := strings.TrimSpace(record.GetString(field))
	if raw == "" || raw == "null" {
		return []reviewOption{}, nil
	}
	var parsed any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return nil, err
	}
	if parsed == nil {
		return []reviewOption{}, nil
	}
	return reviewOptionsValidate(parsed, true)
}

func reviewDraftChanges(task *core.Record, input map[string]any) (map[string]any, error) {
	changes := map[string]any{}
	before, err := reviewStoredOptions(task, "draft_options")
	if err != nil {
		return nil, err
	}
	draft := task.GetString("draft")
	var mirror *reviewOption
	for i := range before {
		if before[i].Body == draft {
			c := before[i]
			mirror = &c
			break
		}
	}
	after := before
	changed := false
	if hasKey(input, "draft_options") {
		after, err = reviewOptionsValidate(input["draft_options"], true)
		if err != nil {
			return nil, err
		}
		changed = true
	} else if mirror != nil {
		if inDraft, ok := asString(input["draft"]); ok && strings.TrimSpace(inDraft) != "" && inDraft != draft {
			updated := make([]any, 0, len(before))
			for _, choice := range before {
				b := choice.Body
				if choice.Key == mirror.Key {
					b = inDraft
				}
				updated = append(updated, map[string]any{"key": choice.Key, "label": choice.Label, "body": b})
			}
			after, err = reviewOptionsValidate(updated, true)
			if err != nil {
				return nil, err
			}
			changed = true
		}
	}
	if changed {
		beforeJSON, _ := marshalNoEscape(before)
		afterJSON, _ := marshalNoEscape(after)
		if beforeJSON != afterJSON {
			changes["draft_options"] = after
			if mirror != nil && (!hasKey(input, "draft") || strField(input, "draft") == draft) {
				var replacement *reviewOption
				for i := range after {
					if after[i].Key == mirror.Key {
						c := after[i]
						replacement = &c
						break
					}
				}
				if replacement != nil {
					changes["draft"] = replacement.Body
				} else {
					hasMatch := false
					for _, c := range after {
						if c.Body == draft {
							hasMatch = true
							break
						}
					}
					if !hasMatch {
						changes["draft"] = ""
					}
				}
			}
		}
	}

	oldMode := task.GetString("draft_selection")
	if oldMode == "" {
		oldMode = "any"
	}
	var mode any
	if hasKey(input, "draft_selection") {
		mode = input["draft_selection"]
	} else if len(after) > 0 {
		mode = oldMode
	} else {
		mode = "any"
	}
	modeStr, ok := asString(mode)
	if !ok || (modeStr != "one" && modeStr != "any") {
		return nil, badRequestErr("selection must be one or any")
	}
	if modeStr == "one" && len(after) == 0 {
		return nil, badRequestErr("Pick one requires options")
	}
	if modeStr != oldMode {
		changes["draft_selection"] = modeStr
	}

	if hasKey(input, "draft_recipient") {
		recipient, ok := asString(input["draft_recipient"])
		if !ok || len(recipient) > 200 || reNewline.MatchString(recipient) {
			return nil, badRequestErr("recipient must be a single line of at most 200 characters")
		}
		if strings.TrimSpace(recipient) != task.GetString("draft_recipient") {
			changes["draft_recipient"] = strings.TrimSpace(recipient)
		}
	}
	return changes, nil
}

func reviewEvidence(app core.App, task *core.Record, draft string, choices []reviewOption) error {
	texts := make([]string, 0, 1+len(choices))
	texts = append(texts, draft)
	for _, o := range choices {
		texts = append(texts, o.Body)
	}
	var paths []string
	seen := map[string]bool{}
	for _, t := range texts {
		for _, p := range reviewLocalFilePaths(t) {
			if !seen[p] {
				seen[p] = true
				paths = append(paths, p)
			}
		}
	}
	if len(paths) > 0 {
		return apis.NewApiError(
			http.StatusBadRequest,
			"Attach the referenced files to Crew and use attachment:ID before requesting review",
			map[string]any{
				"reason": validation.NewError("draft_references_unattached_files", "Attach files first: "+strings.Join(paths, ", ")),
				"paths":  paths,
			},
		)
	}
	for _, text := range texts {
		if err := attachmentsCheckRefs(app, "task", task, map[string]any{"draft": text}, "create"); err != nil {
			return err
		}
	}
	return nil
}

func reviewMarkupWarnings(draft string, choices []reviewOption) []map[string]any {
	out := markupWarnings(draft, "", "draft")
	for _, o := range choices {
		out = append(out, markupWarnings(o.Body, o.Key, "body")...)
	}
	return out
}

type reviewFeedbackEntry struct {
	Target string `json:"target"`
	Note   string `json:"note"`
}

func reviewFeedbackValidate(choice reviewOption, input any, present bool) ([]reviewFeedbackEntry, error) {
	if !present {
		return nil, nil
	}
	arr, ok := asSlice(input)
	if !ok || len(arr) > 100 {
		return nil, badRequestErr("Option feedback must be an array of at most 100 entries")
	}
	valid := markupTargets(choice.Body)
	seen := map[string]bool{}
	out := make([]reviewFeedbackEntry, 0, len(arr))
	for _, raw := range arr {
		f, ok := asMap(raw)
		if !ok {
			return nil, badRequestErr("Invalid option feedback fields (target, note)")
		}
		for k := range f {
			if k != "target" && k != "note" {
				return nil, badRequestErr("Invalid option feedback fields (target, note)")
			}
		}
		target, ok := asString(f["target"])
		if !ok || !slices.Contains(valid, target) || seen[target] {
			return nil, badRequestErr("Unknown or duplicate feedback target (" + choice.Key + "." + formatAnyStr(f["target"]) + "); targets are the option's variant channels and copy-<n> blocks")
		}
		note, ok := asString(f["note"])
		if !ok || strings.TrimSpace(note) == "" || len(note) > 20000 {
			return nil, badRequestErr("Feedback note must be text of 1 to 20000 characters")
		}
		seen[target] = true
		out = append(out, reviewFeedbackEntry{Target: target, Note: note})
	}
	return out, nil
}

func formatAnyStr(v any) string {
	if v == nil {
		return "undefined"
	}
	if s, ok := v.(string); ok {
		return s
	}
	raw, _ := marshalNoEscape(v)
	return raw
}

func reviewFeedbackText(entries []reviewFeedbackEntry) string {
	if len(entries) == 0 {
		return ""
	}
	parts := make([]string, 0, len(entries))
	for _, f := range entries {
		parts = append(parts, "["+f.Target+"] "+f.Note)
	}
	return strings.Join(parts, "\n")
}

func reviewFeedbackTextFromAny(raw any) string {
	arr, ok := asSlice(raw)
	if !ok || len(arr) == 0 {
		return ""
	}
	parts := make([]string, 0, len(arr))
	for _, item := range arr {
		if m, ok := asMap(item); ok {
			parts = append(parts, "["+strField(m, "target")+"] "+strField(m, "note"))
		}
	}
	return strings.Join(parts, "\n")
}

func reviewDecisionsValidate(choices []reviewOption, input any, present bool, overall, selection string) ([]map[string]any, error) {
	if !present {
		if len(choices) > 0 && overall == "approved" {
			return nil, badRequestErr("Decide every option before approving")
		}
		if overall == "rejected" {
			out := make([]map[string]any, 0, len(choices))
			for _, o := range choices {
				out = append(out, map[string]any{"key": o.Key, "decision": "rejected", "note": ""})
			}
			return out, nil
		}
		return []map[string]any{}, nil
	}
	arr, ok := asSlice(input)
	if !ok || len(arr) > 20 {
		return nil, badRequestErr("option_decisions must be an array of at most 20 choices")
	}
	byKey := map[string]reviewOption{}
	for _, o := range choices {
		byKey[o.Key] = o
	}
	seen := map[string]bool{}
	values := make([]map[string]any, 0, len(arr))
	approvedCount := 0
	allRejected := true
	for _, raw := range arr {
		d, err := reviewOnlyKeys(raw, []string{"key", "decision", "note", "feedback"})
		if err != nil {
			return nil, err
		}
		key, ok := asString(d["key"])
		choice, exists := byKey[key]
		if !ok || !exists || seen[key] {
			return nil, badRequestErr("Unknown or duplicate option decision key")
		}
		decision, ok := asString(d["decision"])
		if !ok || (decision != "approved" && decision != "rejected") {
			return nil, badRequestErr("Option decision must be approved or rejected")
		}
		note := ""
		if hasKey(d, "note") {
			n, ok := asString(d["note"])
			if !ok || len(n) > 20000 {
				return nil, badRequestErr("Option note must be text of at most 20000 characters")
			}
			note = n
		}
		seen[key] = true
		if decision == "approved" {
			approvedCount++
			allRejected = false
		}
		out := map[string]any{"key": key, "decision": decision, "note": note}
		notes, err := reviewFeedbackValidate(choice, d["feedback"], hasKey(d, "feedback"))
		if err != nil {
			return nil, err
		}
		if len(notes) > 0 {
			out["feedback"] = notes
		}
		values = append(values, out)
	}
	if len(choices) > 0 && overall == "approved" && (len(values) != len(choices) || approvedCount == 0) {
		return nil, badRequestErr("Approval requires a decision for every option and at least one approved option")
	}
	if overall == "rejected" && (len(values) != len(choices) || !allRejected) {
		return nil, badRequestErr("Reject requires every option to be rejected")
	}
	if selection == "one" && approvedCount > 1 {
		return nil, badRequestErr("Pick one allows only one approved option")
	}
	return values, nil
}
