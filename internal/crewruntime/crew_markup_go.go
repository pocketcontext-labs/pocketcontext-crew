package crewruntime

import (
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

var (
	reviewMarkupChannels      = []string{"linkedin", "x", "email", "whatsapp", "slack", "generic"}
	reviewMarkupDefaultLimits = map[string]int{"linkedin": 3000, "x": 280}
	reviewMarkupNames         = []string{"variant", "copy", "note"}
	reviewMarkupCodes         = []string{
		"review_markup_unknown_directive",
		"review_markup_invalid_attribute",
		"review_markup_nesting",
		"review_markup_duplicate_channel",
		"review_markup_unclosed",
	}
)

const (
	reviewMarkupLabelMax = 80
	reviewMarkupLimitMax = 100000
)

var (
	reBlankLine    = regexp.MustCompile(`^[ \t]*$`)
	reFenceOpen    = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
	reFenceClose   = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})[ \t]*$")
	reColonClose   = regexp.MustCompile(`^ {0,3}(:{3,})[ \t]*$`)
	reColonOpen    = regexp.MustCompile(`^ {0,3}(:{3,})`)
	reTitledCopy   = regexp.MustCompile(`^ {0,3}(:{3,})copy[ \t]+(.+)$`)
	reLimitDigits  = regexp.MustCompile(`^[0-9]{1,6}$`)
	reLineSplitter = regexp.MustCompile(`\r\n|\r|\n`)
)

func markupIsPunct(r rune) bool {
	return unicode.IsPunct(r) || unicode.IsSymbol(r)
}

func markupIsSpace(r rune) bool {
	return unicode.IsSpace(r)
}

type markupFence struct {
	ch    byte
	len   int
	depth int
}

func markupFenceOpen(line string) *markupFence {
	m := reFenceOpen.FindStringSubmatch(line)
	if m == nil {
		return nil
	}
	if m[1][0] == '`' && strings.ContainsRune(m[2], '`') {
		return nil
	}
	return &markupFence{ch: m[1][0], len: len(m[1])}
}

func markupFenceClose(line string, f *markupFence) bool {
	m := reFenceClose.FindStringSubmatch(line)
	return m != nil && m[1][0] == f.ch && len(m[1]) >= f.len
}

func markupCloses(line string, size int) bool {
	m := reColonClose.FindStringSubmatch(line)
	return m != nil && len(m[1]) >= size
}

func markupReadName(cs []rune, i int) (string, int, bool) {
	if i >= len(cs) || markupIsSpace(cs[i]) || markupIsPunct(cs[i]) {
		return "", 0, false
	}
	j := i + 1
	for j < len(cs) && !markupIsSpace(cs[j]) && !(markupIsPunct(cs[j]) && cs[j] != '-' && cs[j] != '_') {
		j++
	}
	if cs[j-1] == '-' || cs[j-1] == '_' {
		return "", 0, false
	}
	return string(cs[i:j]), j, true
}

func markupReadLabel(cs []rune, i int) (string, int, bool) {
	j := i + 1
	balance := 0
	size := 0
	for j < len(cs) {
		c := cs[j]
		if size > 999 {
			return "", 0, false
		}
		if c == '\\' && j+1 < len(cs) && (cs[j+1] == '[' || cs[j+1] == '\\' || cs[j+1] == ']') {
			j += 2
			size += 2
			continue
		}
		if c == '[' {
			balance++
			if balance > 32 {
				return "", 0, false
			}
		}
		if c == ']' {
			if balance == 0 {
				return string(cs[i+1 : j]), j + 1, true
			}
			balance--
		}
		j++
		size++
	}
	return "", 0, false
}

type markupAttr struct {
	key   string
	value string
}

func markupIsInert(r rune) bool {
	return r == '"' || r == '\'' || r == '<' || r == '=' || r == '>' || r == '`'
}

func markupReadAttributes(cs []rune, i int) ([]markupAttr, int, bool) {
	var attrs []markupAttr
	j := i + 1
	for {
		for j < len(cs) && (cs[j] == ' ' || cs[j] == '\t') {
			j++
		}
		if j >= len(cs) {
			return nil, 0, false
		}
		c := cs[j]
		if c == '#' || c == '.' {
			k := j + 1
			if k >= len(cs) || markupIsInert(cs[k]) || cs[k] == '#' || cs[k] == '.' || cs[k] == '}' || markupIsSpace(cs[k]) {
				return nil, 0, false
			}
			for k < len(cs) && cs[k] != '#' && cs[k] != '.' && cs[k] != '}' && !markupIsSpace(cs[k]) {
				if markupIsInert(cs[k]) {
					return nil, 0, false
				}
				k++
			}
			attrs = append(attrs, markupAttr{key: string(c), value: string(cs[j+1 : k])})
			j = k
			continue
		}
		if markupIsSpace(c) || (markupIsPunct(c) && c != '-' && c != '_') {
			if c != '}' {
				return nil, 0, false
			}
			return attrs, j + 1, true
		}
		k := j + 1
		for k < len(cs) && !markupIsSpace(cs[k]) && !(markupIsPunct(cs[k]) && cs[k] != '-' && cs[k] != '.' && cs[k] != ':' && cs[k] != '_') {
			k++
		}
		key := string(cs[j:k])
		for k < len(cs) && (cs[k] == ' ' || cs[k] == '\t') {
			k++
		}
		if k >= len(cs) || cs[k] != '=' {
			attrs = append(attrs, markupAttr{key: key, value: ""})
			j = k
			continue
		}
		k++
		for k < len(cs) && (cs[k] == ' ' || cs[k] == '\t') {
			k++
		}
		if k >= len(cs) || cs[k] == '<' || cs[k] == '=' || cs[k] == '>' || cs[k] == '`' || cs[k] == '}' {
			return nil, 0, false
		}
		if cs[k] == '"' || cs[k] == '\'' {
			quote := cs[k]
			q := k + 1
			for q < len(cs) && cs[q] != quote {
				q++
			}
			if q >= len(cs) {
				return nil, 0, false
			}
			attrs = append(attrs, markupAttr{key: key, value: string(cs[k+1 : q])})
			q++
			if q < len(cs) && cs[q] != '}' && !markupIsSpace(cs[q]) {
				return nil, 0, false
			}
			j = q
			continue
		}
		q := k
		for q < len(cs) && cs[q] != '}' && !markupIsSpace(cs[q]) {
			if markupIsInert(cs[q]) {
				return nil, 0, false
			}
			q++
		}
		attrs = append(attrs, markupAttr{key: key, value: string(cs[k:q])})
		j = q
	}
}

type markupOpener struct {
	size     int
	name     string
	hasLabel bool
	label    string
	attrs    []markupAttr
}

func markupParseOpener(line string) *markupOpener {
	m := reColonOpen.FindStringSubmatch(line)
	if m == nil {
		return nil
	}
	if tc := reTitledCopy.FindStringSubmatch(line); tc != nil && strings.TrimSpace(tc[2]) != "" {
		return &markupOpener{
			size:  len(tc[1]),
			name:  "copy",
			attrs: []markupAttr{{key: "label", value: strings.TrimSpace(tc[2])}},
		}
	}
	cs := []rune(line)
	start := len([]rune(m[0]))
	name, j, ok := markupReadName(cs, start)
	if !ok {
		return nil
	}
	var hasLabel bool
	var label string
	var attrs []markupAttr
	if j < len(cs) && cs[j] == '[' {
		l, end, ok := markupReadLabel(cs, j)
		if !ok {
			return nil
		}
		hasLabel = true
		label = l
		j = end
	}
	if j < len(cs) && cs[j] == '{' {
		a, end, ok := markupReadAttributes(cs, j)
		if !ok {
			return nil
		}
		attrs = a
		j = end
	}
	if !reBlankLine.MatchString(string(cs[j:])) {
		return nil
	}
	return &markupOpener{size: len(m[1]), name: name, hasLabel: hasLabel, label: label, attrs: attrs}
}

type markupInterp struct {
	code    string
	message string
	kind    string
	target  string
	limit   *int
	label   string
}

func markupInterpret(o *markupOpener) markupInterp {
	invalid := func(message string) markupInterp {
		return markupInterp{code: "review_markup_invalid_attribute", message: message}
	}
	if !slices.Contains(reviewMarkupNames, o.name) {
		return markupInterp{
			code:    "review_markup_unknown_directive",
			message: "Unknown directive :::" + o.name + "; only variant, copy and note are interpreted (this block shows as text)",
		}
	}
	if o.hasLabel {
		return invalid("Directive labels in [brackets] are not supported")
	}
	seen := map[string]string{}
	var keys []string
	for _, a := range o.attrs {
		if a.key == "#" || a.key == "." {
			return invalid("#id and .class attributes are not supported")
		}
		if prev, exists := seen[a.key]; exists && prev != "" {
			// Matches JS `if (seen[a.key])` — wait: check if duplicate empty key
			return invalid("Attribute " + a.key + " appears twice")
		}
		if _, exists := seen[a.key]; !exists {
			keys = append(keys, a.key)
		}
		seen[a.key] = a.value
	}
	allowedMap := map[string][]string{
		"variant": {"channel", "limit"},
		"copy":    {"label"},
		"note":    {},
	}
	allowed := allowedMap[o.name]
	for _, k := range keys {
		if !slices.Contains(allowed, k) {
			suffix := ""
			if len(allowed) > 0 {
				suffix = " (allowed: " + strings.Join(allowed, ", ") + ")"
			}
			return invalid("Attribute " + k + " is not allowed on :::" + o.name + suffix)
		}
	}
	if o.name == "variant" {
		ch, hasCh := seen["channel"]
		if !hasCh || !slices.Contains(reviewMarkupChannels, ch) {
			if !hasCh {
				return invalid("variant needs channel=" + strings.Join(reviewMarkupChannels, "|"))
			}
			return invalid("Unknown channel " + ch + "; use one of " + strings.Join(reviewMarkupChannels, ", "))
		}
		var limit *int
		if def, ok := reviewMarkupDefaultLimits[ch]; ok {
			v := def
			limit = &v
		}
		if rawLim, hasLim := seen["limit"]; hasLim {
			if !reLimitDigits.MatchString(rawLim) {
				return invalid(fmt.Sprintf("limit must be an integer from 1 to %d", reviewMarkupLimitMax))
			}
			n, err := strconv.Atoi(rawLim)
			if err != nil || n < 1 || n > reviewMarkupLimitMax {
				return invalid(fmt.Sprintf("limit must be an integer from 1 to %d", reviewMarkupLimitMax))
			}
			limit = &n
		}
		return markupInterp{kind: "variant", target: ch, limit: limit}
	}
	if o.name == "copy" {
		label, hasLabel := seen["label"]
		if !hasLabel || strings.TrimSpace(label) == "" || len([]rune(label)) > reviewMarkupLabelMax {
			return invalid(fmt.Sprintf(`copy needs label="..." of 1 to %d characters`, reviewMarkupLabelMax))
		}
		return markupInterp{kind: "copy", label: label}
	}
	return markupInterp{kind: "note", target: ""}
}

func markupExcerpt(line string) string {
	cs := []rune(strings.TrimSpace(line))
	if len(cs) > 200 {
		return string(cs[:200]) + "…"
	}
	return string(cs)
}

type markupBlock struct {
	Kind   string `json:"kind"`
	Target string `json:"target"`
	Limit  *int   `json:"limit,omitempty"`
	Label  string `json:"label,omitempty"`
	Line   int    `json:"line"`
}

type markupError struct {
	Code    string `json:"code"`
	Line    int    `json:"line"`
	Opener  string `json:"opener"`
	Message string `json:"message"`
}

type markupParseResult struct {
	Blocks []markupBlock
	Errors []markupError
}

func markupParse(body string) markupParseResult {
	lines := reLineSplitter.Split(body, -1)
	var errs []markupError
	type stackEntry struct {
		size   int
		line   int
		opener string
		closed bool
		nested bool
		result markupInterp
	}
	var top []*stackEntry
	var stack []*stackEntry
	var fence *markupFence
	addErr := func(code string, e *stackEntry, msg string) {
		errs = append(errs, markupError{Code: code, Line: e.line, Opener: e.opener, Message: msg})
	}
	for index, line := range lines {
		at := -1
		for idx, s := range stack {
			if markupCloses(line, s.size) {
				at = idx
				break
			}
		}
		if at >= 0 {
			for _, s := range stack[at:] {
				s.closed = true
			}
			stack = stack[:at]
			if fence != nil && fence.depth > len(stack) {
				fence = nil
			}
			continue
		}
		if fence != nil {
			if markupFenceClose(line, fence) {
				fence = nil
			}
			continue
		}
		if f := markupFenceOpen(line); f != nil {
			f.depth = len(stack)
			fence = f
			continue
		}
		o := markupParseOpener(line)
		if o == nil {
			continue
		}
		entry := &stackEntry{
			size:   o.size,
			line:   index + 1,
			opener: markupExcerpt(line),
		}
		if len(stack) > 0 {
			for _, s := range stack {
				s.nested = true
			}
			addErr("review_markup_nesting", entry, "Directives cannot be nested; close the outer block before opening :::"+o.name)
		} else {
			entry.result = markupInterpret(o)
			top = append(top, entry)
		}
		stack = append(stack, entry)
	}
	var blocks []*stackEntry
	for _, entry := range top {
		if entry.result.code != "" {
			addErr(entry.result.code, entry, entry.result.message)
		} else if !entry.closed {
			addErr("review_markup_unclosed", entry, fmt.Sprintf("Add a closing line of at least %d colons after this block", entry.size))
		} else if !entry.nested {
			blocks = append(blocks, entry)
		}
	}
	count := map[string]int{}
	for _, b := range blocks {
		if b.result.kind == "variant" {
			count[b.result.target]++
		}
	}
	seen := map[string]bool{}
	for _, b := range blocks {
		if b.result.kind == "variant" && count[b.result.target] > 1 {
			if seen[b.result.target] {
				addErr("review_markup_duplicate_channel", b, "A second variant for channel "+b.result.target+"; use one variant per channel in each body")
			}
			seen[b.result.target] = true
		}
	}
	copies := 0
	var out []markupBlock
	for _, b := range blocks {
		r := b.result
		if r.kind == "variant" && count[r.target] > 1 {
			continue
		}
		switch r.kind {
		case "variant":
			out = append(out, markupBlock{Kind: "variant", Target: r.target, Limit: r.limit, Line: b.line})
		case "copy":
			copies++
			out = append(out, markupBlock{Kind: "copy", Target: fmt.Sprintf("copy-%d", copies), Label: r.label, Line: b.line})
		default:
			out = append(out, markupBlock{Kind: "note", Target: "", Line: b.line})
		}
	}
	sort.SliceStable(errs, func(i, j int) bool { return errs[i].Line < errs[j].Line })
	return markupParseResult{Blocks: out, Errors: errs}
}

func markupTargets(body string) []string {
	res := markupParse(body)
	var out []string
	for _, b := range res.Blocks {
		if b.Target != "" {
			out = append(out, b.Target)
		}
	}
	return out
}

func markupWarnings(body, option, field string) []map[string]any {
	if !strings.Contains(body, ":::") {
		return []map[string]any{}
	}
	res := markupParse(body)
	errs := res.Errors
	if field == "description" {
		lines := reLineSplitter.Split(body, -1)
		for _, b := range res.Blocks {
			if b.Kind == "note" {
				continue
			}
			errs = append(errs, markupError{
				Code:    "task_description_contains_draft",
				Line:    b.Line,
				Opener:  markupExcerpt(lines[b.Line-1]),
				Message: "Keep the owner's request in description. Move this paste-ready block to draft or a review option.",
			})
		}
		sort.SliceStable(errs, func(i, j int) bool { return errs[i].Line < errs[j].Line })
	}
	out := make([]map[string]any, 0, len(errs))
	for _, e := range errs {
		out = append(out, map[string]any{
			"code":    e.Code,
			"option":  option,
			"field":   field,
			"line":    e.Line,
			"opener":  e.Opener,
			"message": e.Message,
		})
	}
	return out
}
