package crewruntime

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
)

func TestMCPRedirectExceptionsOwnerOnlyAndLiveHook(t *testing.T) {
	a := newTestApp(t)
	read := a.request(t, "POST", "/api/crew/read", a.token, `{"collection":"settings"}`, 200)
	s := read["items"].([]any)[0].(map[string]any)
	id, rev := s["id"].(string), int(s["revision"].(float64))

	const cursorURI = "cursor://anysphere.cursor-mcp/oauth/callback"

	// Work clients (/api/crew/agent-write) are refused with 403 before idempotency.
	agentWrite(t, a, "mcp.redirect_exceptions.update", id, rev, map[string]any{
		"mcp_redirect_exceptions": []string{cursorURI},
	}, 403)

	// Invalid URIs are rejected with 400.
	crewWrite(t, a, false, "mcp.redirect_exceptions.update", id, rev, map[string]any{
		"mcp_redirect_exceptions": []string{"javascript:alert(1)"},
	}, 400)
	crewWrite(t, a, false, "mcp.redirect_exceptions.update", id, rev, map[string]any{
		"mcp_redirect_exceptions": []string{"https://example.com/callback"},
	}, 400)

	// Owner browser write succeeds and is immediately visible to the live Core hook.
	updated := crewWrite(t, a, false, "mcp.redirect_exceptions.update", id, rev, map[string]any{
		"mcp_redirect_exceptions": []string{cursorURI, cursorURI},
	}, 200)
	if updated["revision"] != float64(rev+1) {
		t.Fatalf("expected revision %d, got %v", rev+1, updated["revision"])
	}
	got, err := mcpRedirectExceptions(a.app)
	if err != nil {
		t.Fatalf("mcpRedirectExceptions error: %v", err)
	}
	if len(got) != 1 || got[0] != cursorURI {
		t.Fatalf("mcpRedirectExceptions = %v, want [%s]", got, cursorURI)
	}

	// Clearing removes it immediately.
	crewWrite(t, a, false, "mcp.redirect_exceptions.update", id, rev+1, map[string]any{
		"mcp_redirect_exceptions": []string{},
	}, 200)
	got, err = mcpRedirectExceptions(a.app)
	if err != nil || len(got) != 0 {
		t.Fatalf("expected empty exceptions after clear, got %v (%v)", got, err)
	}
}

func TestPortableBackupRouteAndReconcile(t *testing.T) {
	a := newTestApp(t)
	projectDir := t.TempDir()
	cacheDir := t.TempDir()
	proj := &Project{DB: filepath.Join(projectDir, "pocketcontext.db"), Cache: cacheDir}
	a.app.Store().Set(portableBackupProjectStore, proj)
	router, err := apis.NewRouter(a.app)
	if err != nil {
		t.Fatal(err)
	}
	if err := registerPortableBackupRoute(&core.ServeEvent{App: a.app, Router: router}); err != nil {
		t.Fatal(err)
	}
	handler, err := router.BuildMux()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(projectDir, "storage", "col1", "rec1"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projectDir, "storage", "col1", "rec1", "hello.txt"), []byte("attachment-data"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cacheDir, "crew-webhook.key"), []byte("synthetic-webhook-key"), 0600); err != nil {
		t.Fatal(err)
	}

	// Anonymous request must be refused.
	anonReq := httptest.NewRequest("GET", "/api/crew/portable-backup", nil)
	anonRec := httptest.NewRecorder()
	handler.ServeHTTP(anonRec, anonReq)
	if anonRec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous GET /api/crew/portable-backup = %d, want 401", anonRec.Code)
	}

	// Simulate an upgraded pre-0.2 workspace carrying a _crew_legacy_archive
	// anchor while legacy-knowledge/ is excluded from portable backups.
	if _, err := a.app.DB().NewQuery("CREATE TABLE IF NOT EXISTS _crew_legacy_archive (id INTEGER PRIMARY KEY CHECK(id=1), archive TEXT NOT NULL, manifest_sha256 TEXT NOT NULL)").Execute(); err != nil {
		t.Fatal(err)
	}
	if _, err := a.app.DB().NewQuery("INSERT OR REPLACE INTO _crew_legacy_archive (id, archive, manifest_sha256) VALUES (1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')").Execute(); err != nil {
		t.Fatal(err)
	}

	// Signed-in owner receives a valid portable backup ZIP.
	req := httptest.NewRequest("GET", "/api/crew/portable-backup", nil)
	req.Header.Set("Authorization", a.token)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("authed GET /api/crew/portable-backup = %d (%s)", rec.Code, rec.Body.String())
	}
	zipPath := filepath.Join(t.TempDir(), "downloaded.zip")
	if err := os.WriteFile(zipPath, rec.Body.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	ext, err := portablebackup.ExtractAndValidate(context.Background(), zipPath, filepath.Join(t.TempDir(), "ext"), portablebackup.ExtractOptions{
		ExpectedApp: "crew",
	})
	if err != nil {
		t.Fatalf("ExtractAndValidate failed: %v", err)
	}
	gotAttach, err := os.ReadFile(filepath.Join(ext.LocalDir, "storage", "col1", "rec1", "hello.txt"))
	if err != nil || string(gotAttach) != "attachment-data" {
		t.Fatalf("attachment mismatch: %q %v", gotAttach, err)
	}
	gotKey, err := os.ReadFile(filepath.Join(ext.LocalDir, "private", "crew-webhook.key"))
	if err != nil || string(gotKey) != "synthetic-webhook-key" {
		t.Fatalf("webhook key mismatch: %q %v", gotKey, err)
	}

	// Reconcile restored owner email for a different destination host.
	if err := ReconcileRestoredOwner(context.Background(), ext.DBPath, "new-owner@example.com", false); err != nil {
		t.Fatalf("ReconcileRestoredOwner failed: %v", err)
	}
	if err := verifyKnowledgeArchiveTree(ext.LocalDir, ext.DBPath); err != nil {
		t.Fatalf("verifyKnowledgeArchiveTree failed after restore: %v", err)
	}
}
