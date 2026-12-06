package crewruntime

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	validation "ganigeorgiev.com/pocketbase/ozzo-validation/v4"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

func badRequestErr(msg string) error {
	return apis.NewBadRequestError(msg, nil)
}

func notFoundErr(msg string) error {
	return apis.NewNotFoundError(msg, nil)
}

func forbiddenErr(msg string) error {
	return apis.NewForbiddenError(msg, nil)
}

func apiReasonErr(status int, code, msg string) error {
	return apis.NewApiError(status, msg, map[string]any{
		"reason": validation.NewError(code, msg),
	})
}

func apiReasonExtraErr(status int, code, msg string, extra map[string]any) error {
	data := map[string]any{
		"reason": validation.NewError(code, msg),
	}
	for k, v := range extra {
		data[k] = v
	}
	return apis.NewApiError(status, msg, data)
}

func conflictReasonErr(code, msg string) error {
	return apiReasonErr(http.StatusConflict, code, msg)
}

func nowISO() string {
	return time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
}

func formatTimeISO(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func parseTimeISO(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, false
	}
	for _, layout := range []string{
		time.RFC3339Nano,
		time.RFC3339,
		"2006-01-02 15:04:05.000Z",
		"2006-01-02 15:04:05Z",
		"2006-01-02 15:04:05.000",
		"2006-01-02 15:04:05",
	} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

func hasKey(m map[string]any, k string) bool {
	if m == nil {
		return false
	}
	_, ok := m[k]
	return ok
}

func asString(v any) (string, bool) {
	s, ok := v.(string)
	return s, ok
}

func asBool(v any) (bool, bool) {
	b, ok := v.(bool)
	return b, ok
}

func asInt(v any) (int, bool) {
	switch n := v.(type) {
	case int:
		return n, true
	case int64:
		return int(n), true
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) || math.Trunc(n) != n {
			return 0, false
		}
		return int(n), true
	case json.Number:
		i, err := n.Int64()
		if err == nil {
			return int(i), true
		}
		f, err := n.Float64()
		if err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) && math.Trunc(f) == f {
			return int(f), true
		}
		return 0, false
	default:
		return 0, false
	}
}

func asInt64(v any) (int64, bool) {
	switch n := v.(type) {
	case int:
		return int64(n), true
	case int64:
		return n, true
	case float64:
		if math.IsNaN(n) || math.IsInf(n, 0) || math.Trunc(n) != n {
			return 0, false
		}
		return int64(n), true
	case json.Number:
		i, err := n.Int64()
		if err == nil {
			return i, true
		}
		f, err := n.Float64()
		if err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) && math.Trunc(f) == f {
			return int64(f), true
		}
		return 0, false
	default:
		return 0, false
	}
}

func asMap(v any) (map[string]any, bool) {
	m, ok := v.(map[string]any)
	return m, ok && m != nil
}

func asSlice(v any) ([]any, bool) {
	s, ok := v.([]any)
	return s, ok && s != nil
}

func strField(m map[string]any, k string) string {
	if m == nil {
		return ""
	}
	s, _ := m[k].(string)
	return s
}

func boolField(m map[string]any, k string) bool {
	if m == nil {
		return false
	}
	b, _ := m[k].(bool)
	return b
}

func isPlainObject(v any) bool {
	m, ok := v.(map[string]any)
	return ok && m != nil
}

// marshalNoEscape serializes v to compact JSON without HTML-escaping <, >, &.
func marshalNoEscape(v any) (string, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buf.String(), "\n"), nil
}

// canonicalJSON returns deterministic JSON matching JS canonical() (sorted keys,
// no HTML escaping, undefined/nil handled cleanly).
func canonicalJSON(v any) string {
	var buf bytes.Buffer
	writeCanonical(&buf, v)
	return buf.String()
}

func writeCanonical(buf *bytes.Buffer, v any) {
	if v == nil {
		buf.WriteString("null")
		return
	}
	switch x := v.(type) {
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			ks, _ := marshalNoEscape(k)
			buf.WriteString(ks)
			buf.WriteByte(':')
			writeCanonical(buf, x[k])
		}
		buf.WriteByte('}')
	case []any:
		buf.WriteByte('[')
		for i, item := range x {
			if i > 0 {
				buf.WriteByte(',')
			}
			writeCanonical(buf, item)
		}
		buf.WriteByte(']')
	case []string:
		buf.WriteByte('[')
		for i, item := range x {
			if i > 0 {
				buf.WriteByte(',')
			}
			s, _ := marshalNoEscape(item)
			buf.WriteString(s)
		}
		buf.WriteByte(']')
	default:
		// Re-marshal structs/typed slices through JSON into generic interface so
		// key ordering is always canonical.
		raw, err := marshalNoEscape(v)
		if err != nil {
			buf.WriteString("null")
			return
		}
		if len(raw) > 0 && (raw[0] == '{' || raw[0] == '[') {
			var generic any
			if err := json.Unmarshal([]byte(raw), &generic); err == nil {
				writeCanonical(buf, generic)
				return
			}
		}
		buf.WriteString(raw)
	}
}

func canonicalSHA256(v any) string {
	return security.SHA256(canonicalJSON(v))
}

func recordJSONAny(r *core.Record, field string) any {
	raw := strings.TrimSpace(r.GetString(field))
	if raw == "" || raw == "null" {
		return nil
	}
	var out any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

func recordJSONSlice(r *core.Record, field string) []any {
	v := recordJSONAny(r, field)
	if s, ok := v.([]any); ok {
		return s
	}
	return []any{}
}

func recordJSONStringSlice(r *core.Record, field string) []string {
	raw := recordJSONSlice(r, field)
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func recordJSONMap(r *core.Record, field string) map[string]any {
	v := recordJSONAny(r, field)
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func findRecordOrNil(app core.App, collection, id string) *core.Record {
	if id == "" {
		return nil
	}
	r, err := app.FindRecordById(collection, id)
	if err != nil {
		return nil
	}
	return r
}

func findFirstByFilterOrNil(app core.App, collection, filter string, params map[string]any) *core.Record {
	r, err := app.FindFirstRecordByFilter(collection, filter, params)
	if err != nil {
		return nil
	}
	return r
}

func actorFromEvent(e *core.RequestEvent) string {
	if e != nil && e.Auth != nil {
		if email := e.Auth.GetString("email"); email != "" {
			return email
		}
		return e.Auth.Id
	}
	return "owner"
}

func requestBodyMap(e *core.RequestEvent) (map[string]any, error) {
	info, err := e.RequestInfo()
	if err != nil {
		return nil, badRequestErr("Invalid request payload")
	}
	if info.Body == nil {
		return map[string]any{}, nil
	}
	return info.Body, nil
}

func isUniqueConstraintErr(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "UNIQUE") || strings.Contains(msg, "unique")
}

func crewRecordLinkMust(app core.App, collection, id, title string) map[string]string {
	lnk, err := crewRecordLink(app, collection, id, title)
	if err != nil || lnk == nil {
		return map[string]string{}
	}
	return lnk
}

func formatInt(n int) string {
	return fmt.Sprintf("%d", n)
}
