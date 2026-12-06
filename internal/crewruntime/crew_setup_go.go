package crewruntime

import (
	"net/http"
	"strings"

	"ganigeorgiev.com/pocketbase/pocketbase/tools/security"
)

const (
	crewDispatchBegin = "<!-- crew-dispatch:begin -->"
	crewDispatchEnd   = "<!-- crew-dispatch:end -->"
)

var crewDefaultInstructions = migrationCanonicalInstructions["1802900000_crew_internal_completion.js"]

func setupError(code, message string, status ...int) error {
	st := http.StatusConflict
	if len(status) > 0 && status[0] != 0 {
		st = status[0]
	}
	return apiReasonErr(st, code, message)
}

func setupManaged(text string) (string, error) {
	if len(text) > 80000 {
		return "", setupError("instructions_mismatch", "Routine text is missing or too long")
	}
	start := strings.Index(text, crewDispatchBegin)
	finish := strings.Index(text, crewDispatchEnd)
	if start < 0 ||
		finish < start ||
		strings.Index(text[start+len(crewDispatchBegin):], crewDispatchBegin) >= 0 ||
		strings.Index(text[finish+len(crewDispatchEnd):], crewDispatchEnd) >= 0 {
		return "", setupError("instructions_mismatch", "Routine must contain exactly one complete Crew managed instruction block")
	}
	return text[start : finish+len(crewDispatchEnd)], nil
}

func setupManagedValue(v any) (string, error) {
	text, ok := v.(string)
	if !ok {
		return "", setupError("instructions_mismatch", "Routine text is missing or too long")
	}
	return setupManaged(text)
}

func setupHash(text string) (string, error) {
	block, err := setupManaged(text)
	if err != nil {
		return "", err
	}
	return security.SHA256(block), nil
}

func setupHashValue(v any) (string, error) {
	block, err := setupManagedValue(v)
	if err != nil {
		return "", err
	}
	return security.SHA256(block), nil
}
