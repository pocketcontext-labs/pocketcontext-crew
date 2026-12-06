package workspacecopy

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
)

type memObjects map[string][]byte

func (m memObjects) Put(_ context.Context, key string, _ int64, r io.ReadSeeker) error {
	b, err := io.ReadAll(r)
	if err != nil {
		return err
	}
	m[key] = b
	return nil
}

func (m memObjects) Get(_ context.Context, key string) (io.ReadCloser, error) {
	b, ok := m[key]
	if !ok {
		return nil, os.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(b)), nil
}

func TestClampPlatformArchiveLimit(t *testing.T) {
	if got := ClampPlatformArchiveLimit(0); got != MaxPlatformArchive {
		t.Fatalf("limit(0) = %d, want %d", got, MaxPlatformArchive)
	}
	if got := ClampPlatformArchiveLimit(-10); got != MaxPlatformArchive {
		t.Fatalf("limit(-10) = %d, want %d", got, MaxPlatformArchive)
	}
	if got := ClampPlatformArchiveLimit(256 << 20); got != 256<<20 {
		t.Fatalf("limit(256MiB) = %d, want %d", got, 256<<20)
	}
	if got := ClampPlatformArchiveLimit(10 << 30); got != HardMaxPlatformArchive {
		t.Fatalf("limit(10GiB) = %d, want %d", got, HardMaxPlatformArchive)
	}
}

func seedCrewDB(t *testing.T, dbPath, ownerEmail, dropAppID string, attachments []struct {
	id, file string
	data     []byte
}) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(dbPath), 0700); err != nil {
		t.Fatal(err)
	}
	db, err := openCopy(dbPath, false)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := `
CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE _params (id TEXT PRIMARY KEY, value TEXT NOT NULL, created TEXT, updated TEXT);
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE crew_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL);
CREATE TABLE crew_settings (id TEXT PRIMARY KEY, singleton TEXT NOT NULL, mcp_redirect_exceptions TEXT);
CREATE TABLE crew_attachments (id TEXT PRIMARY KEY, file TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL);
CREATE TABLE crew_upload_links (id TEXT PRIMARY KEY);
INSERT INTO _collections(id, name) VALUES ('colattach000001', 'crew_attachments');
INSERT INTO _params(id, value, created, updated) VALUES ('hosted_owner_id', '"oldowner0000001"', '2026-01-01', '2026-01-01');
INSERT INTO users(id, email, created) VALUES ('usr000000000001', ?, '2026-01-01');
INSERT INTO crew_notes(id, title) VALUES ('note00000000001', 'Migrated Note');
INSERT INTO crew_settings(id, singleton, mcp_redirect_exceptions) VALUES ('set000000000001', 'settings', '["cursor://anysphere.cursor-mcp/oauth/callback"]');
INSERT INTO crew_upload_links(id) VALUES ('upl000000000001');
`
	if _, err := db.Exec(schema, ownerEmail); err != nil {
		t.Fatal(err)
	}
	if dropAppID != "" {
		if _, err := db.Exec("CREATE TABLE _crew_drop_identity (app_id TEXT PRIMARY KEY NOT NULL); INSERT INTO _crew_drop_identity VALUES (?)", dropAppID); err != nil {
			t.Fatal(err)
		}
	}
	for _, a := range attachments {
		sum := sha256.Sum256(a.data)
		if _, err := db.Exec("INSERT INTO crew_attachments(id, file, sha256, size) VALUES (?, ?, ?, ?)", a.id, a.file, hex.EncodeToString(sum[:]), len(a.data)); err != nil {
			t.Fatal(err)
		}
	}
}

func TestPlatformPortableBackupAndExternalImport(t *testing.T) {
	ctx := context.Background()
	srcRoot := t.TempDir()
	srcLive := filepath.Join(srcRoot, "private", "live", "data.db")
	srcProject := filepath.Join(srcRoot, "project", "crew.db")
	localBytes := []byte("local-attachment-bytes")
	remoteBytes := []byte("s3-only-attachment-bytes")
	remoteSum := sha256.Sum256(remoteBytes)
	objects := memObjects{hex.EncodeToString(remoteSum[:]): remoteBytes}

	seedCrewDB(t, srcLive, "source@example.com", "d-source000000001", []struct {
		id, file string
		data     []byte
	}{
		{id: "attlocal0000001", file: "hello.txt", data: localBytes},
		{id: "attremote000002", file: "remote.bin", data: remoteBytes},
	})
	localStorage := filepath.Join(srcRoot, "project", "storage", "colattach000001", "attlocal0000001", "hello.txt")
	if err := os.MkdirAll(filepath.Dir(localStorage), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(localStorage, localBytes, 0600); err != nil {
		t.Fatal(err)
	}
	webhookKey := []byte("0123456789abcdef0123456789abcdef")
	if err := os.WriteFile(filepath.Join(srcRoot, "private", "crew-webhook.key"), webhookKey, 0600); err != nil {
		t.Fatal(err)
	}

	srcPlat := Platform{
		Root:    srcRoot,
		Live:    srcLive,
		Project: srcProject,
		AppID:   "d-source000000001",
		Objects: objects,
	}

	var exported bytes.Buffer
	if err := srcPlat.WithArchiveLimit(ctx, MaxPlatformArchive, func(f *os.File) error {
		_, err := io.Copy(&exported, f)
		return err
	}); err != nil {
		t.Fatalf("WithArchiveLimit: %v", err)
	}

	// Verify exported archive is drop-backup/v1 and contains local + S3-hydrated attachments + webhook key.
	exportedZip := filepath.Join(t.TempDir(), "exported.zip")
	if err := os.WriteFile(exportedZip, exported.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	m, err := portablebackup.ReadManifest(exportedZip)
	if err != nil {
		t.Fatalf("ReadManifest: %v", err)
	}
	if m.Format != portablebackup.FormatV1 || m.App != "crew" {
		t.Fatalf("unexpected manifest: %+v", m)
	}
	zr, err := zip.OpenReader(exportedZip)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
	}
	zr.Close()
	for _, want := range []string{
		"manifest.json",
		"local/data.db",
		"local/storage/colattach000001/attlocal0000001/hello.txt",
		"local/storage/colattach000001/attremote000002/remote.bin",
		"local/private/crew-webhook.key",
	} {
		if !names[want] {
			t.Fatalf("exported zip missing %s (entries: %v)", want, names)
		}
	}

	// Now create a self-hosted backup (no _crew_drop_identity) and import it into a fresh Drop destination.
	shDir := t.TempDir()
	shLive := filepath.Join(shDir, "live", "data.db")
	shProj := filepath.Join(shDir, "project")
	shFileBytes := []byte("from-self-hosted-crew")
	seedCrewDB(t, shLive, "selfhosted@example.com", "", []struct {
		id, file string
		data     []byte
	}{
		{id: "attsh0000000001", file: "doc.txt", data: shFileBytes},
	})
	// Simulate an upgraded pre-0.2 workspace carrying a _crew_legacy_archive anchor.
	shDB, err := openCopy(shLive, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := shDB.Exec("CREATE TABLE _crew_legacy_archive (id INTEGER PRIMARY KEY CHECK(id=1), archive TEXT NOT NULL, manifest_sha256 TEXT NOT NULL); INSERT INTO _crew_legacy_archive VALUES (1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')"); err != nil {
		shDB.Close()
		t.Fatal(err)
	}
	shDB.Close()
	shAttach := filepath.Join(shProj, "storage", "colattach000001", "attsh0000000001", "doc.txt")
	if err := os.MkdirAll(filepath.Dir(shAttach), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(shAttach, shFileBytes, 0600); err != nil {
		t.Fatal(err)
	}
	shKey := filepath.Join(shDir, "crew-webhook.key")
	if err := os.WriteFile(shKey, webhookKey, 0600); err != nil {
		t.Fatal(err)
	}
	shZip := filepath.Join(shDir, "selfhosted.zip")
	if err := portablebackup.Create(ctx, shZip, portablebackup.CreateOptions{
		App:      "crew",
		Version:  "0.45.5",
		LiveDB:   shLive,
		LocalDir: shProj,
		ExtraLocal: []portablebackup.ExtraFile{
			{ZipPath: "private/crew-webhook.key", SourcePath: shKey},
		},
	}); err != nil {
		t.Fatalf("create self-hosted zip: %v", err)
	}

	dstRoot := t.TempDir()
	dstLive := filepath.Join(dstRoot, "private", "live", "data.db")
	dstProject := filepath.Join(dstRoot, "project", "crew.db")
	seedCrewDB(t, dstLive, "drop-owner@example.com", "d-dest00000000001", nil)
	dstPlat := Platform{
		Root:       dstRoot,
		Live:       dstLive,
		Project:    dstProject,
		AppID:      "d-dest00000000001",
		OwnerEmail: "Drop-Owner@Example.COM",
	}

	shZipBytes, err := os.ReadFile(shZip)
	if err != nil {
		t.Fatal(err)
	}
	if err := dstPlat.StagePlatformLimit(ctx, "job-import-1", "d-external0000000", bytes.NewReader(shZipBytes), MaxPlatformArchive); err != nil {
		t.Fatalf("StagePlatformLimit(self-hosted): %v", err)
	}

	stagedDB := filepath.Join(dstRoot, "owner-restore", "data.db")
	db, err := openCopy(stagedDB, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var appID, email, hostedOwner, noteTitle, redirects, pendingID, receiptJob string
	var uploadLinks int
	if err := db.QueryRow("SELECT app_id FROM _crew_drop_identity").Scan(&appID); err != nil || appID != "d-dest00000000001" {
		t.Fatalf("identity = %q, err = %v", appID, err)
	}
	if err := db.QueryRow("SELECT email FROM users WHERE id='usr000000000001'").Scan(&email); err != nil || email != "drop-owner@example.com" {
		t.Fatalf("owner email = %q, err = %v", email, err)
	}
	if err := db.QueryRow("SELECT value FROM _params WHERE id='contextHostedOwnerID'").Scan(&hostedOwner); err != nil || hostedOwner != `"usr000000000001"` {
		t.Fatalf("contextHostedOwnerID = %q, err = %v", hostedOwner, err)
	}
	if err := db.QueryRow("SELECT title FROM crew_notes WHERE id='note00000000001'").Scan(&noteTitle); err != nil || noteTitle != "Migrated Note" {
		t.Fatalf("note = %q, err = %v", noteTitle, err)
	}
	if err := db.QueryRow("SELECT mcp_redirect_exceptions FROM crew_settings WHERE singleton='settings'").Scan(&redirects); err != nil || redirects != `["cursor://anysphere.cursor-mcp/oauth/callback"]` {
		t.Fatalf("redirects = %q, err = %v", redirects, err)
	}
	if err := db.QueryRow("SELECT count(*) FROM crew_upload_links").Scan(&uploadLinks); err != nil || uploadLinks != 0 {
		t.Fatalf("uploadLinks = %d, err = %v", uploadLinks, err)
	}
	var legacyTable int
	if err := db.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='_crew_legacy_archive'").Scan(&legacyTable); err != nil || legacyTable != 0 {
		t.Fatalf("expected _crew_legacy_archive to be dropped on portable restore, got count=%d err=%v", legacyTable, err)
	}
	if err := db.QueryRow("SELECT id FROM _crew_drop_pending_files").Scan(&pendingID); err != nil || pendingID != "attsh0000000001" {
		t.Fatalf("pending file = %q, err = %v", pendingID, err)
	}
	if err := db.QueryRow("SELECT job FROM _crew_drop_restore_receipts").Scan(&receiptJob); err != nil || receiptJob != "job-import-1" {
		t.Fatalf("receipt = %q, err = %v", receiptJob, err)
	}

	gotAttach, err := os.ReadFile(filepath.Join(dstRoot, "project", "storage", "colattach000001", "attsh0000000001", "doc.txt"))
	if err != nil || !bytes.Equal(gotAttach, shFileBytes) {
		t.Fatalf("restored attachment = %q, err = %v", gotAttach, err)
	}
	gotKey, err := os.ReadFile(filepath.Join(dstRoot, "private", "crew-webhook.key"))
	if err != nil || !bytes.Equal(gotKey, webhookKey) {
		t.Fatalf("restored webhook key = %q, err = %v", gotKey, err)
	}
}

func TestPlatformRejectsWrongAppAndSizeLimit(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	srcLive := filepath.Join(dir, "src.db")
	seedCrewDB(t, srcLive, "a@example.com", "", nil)
	badZip := filepath.Join(dir, "atlas.zip")
	if err := portablebackup.Create(ctx, badZip, portablebackup.CreateOptions{
		App:    "atlas",
		LiveDB: srcLive,
	}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(badZip)
	if err != nil {
		t.Fatal(err)
	}

	dstRoot := t.TempDir()
	dstLive := filepath.Join(dstRoot, "private", "live", "data.db")
	seedCrewDB(t, dstLive, "b@example.com", "d-dest00000000001", nil)
	plat := Platform{
		Root:       dstRoot,
		Live:       dstLive,
		Project:    filepath.Join(dstRoot, "project", "crew.db"),
		AppID:      "d-dest00000000001",
		OwnerEmail: "b@example.com",
	}

	if err := plat.StagePlatformLimit(ctx, "job-wrong-app", "external", bytes.NewReader(raw), MaxPlatformArchive); err == nil {
		t.Fatal("expected StagePlatformLimit to reject app=atlas")
	}
	if err := plat.StagePlatformLimit(ctx, "job-too-big", "external", bytes.NewReader(raw), 16); !errors.Is(err, ErrPlatformArchiveLimit) {
		t.Fatalf("expected ErrPlatformArchiveLimit, got %v", err)
	}
}
