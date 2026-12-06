// Package workspacecopy also implements Drop platform backup and restore using
// the universal portable ZIP format (drop-backup/v1: manifest.json + local/ + s3/).
// Legacy crew-content/v1 archives remain accepted on restore for backwards compatibility.
package workspacecopy

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
	"github.com/pocketcontext-labs/pocketcontext-crew/internal/buildinfo"
)

const portableFormat = "crew-content/v1"
const MaxPlatformArchive = 90 << 20
const HardMaxPlatformArchive int64 = 5 << 30

var ErrPlatformArchiveLimit = errors.New("platform backup exceeds archive size limit")

// ClampPlatformArchiveLimit resolves an optional per-request backup ceiling.
// Zero or negative values fall back to the historical 90 MiB default.
func ClampPlatformArchiveLimit(limit int64) int64 {
	if limit <= 0 {
		return MaxPlatformArchive
	}
	if limit > HardMaxPlatformArchive {
		return HardMaxPlatformArchive
	}
	return limit
}

// Legacy content tables kept solely for restoring pre-cutover crew-content/v1 archives.
var contentTables = []string{"crew_agents", "crew_buckets", "crew_notes", "crew_note_revisions", "crew_tasks", "crew_events", "crew_reviews", "crew_artifacts", "crew_settings", "crew_session_revisions", "crew_attachments"}

type Platform struct {
	Root, Live, Project, AppID, OwnerEmail string
	Objects                                Objects
}

func (p Platform) scratch() (string, error) { return os.MkdirTemp(p.Root, ".platform-backup-") }

func sqliteSnapshot(ctx context.Context, live, dest string) error {
	db, err := openCopy(live, false)
	if err != nil {
		return err
	}
	defer db.Close()
	_, err = db.ExecContext(ctx, "VACUUM INTO ?", dest)
	return err
}

func tableExists(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, name string) (bool, error) {
	var n int
	if err := q.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name=?", name).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

// WithArchive supplies the finished file while its temporary directory exists.
func (p Platform) WithArchive(ctx context.Context, send func(*os.File) error) error {
	return p.WithArchiveLimit(ctx, MaxPlatformArchive, send)
}

// WithArchiveLimit builds the universal drop-backup/v1 portable ZIP up to
// maxBytes (clamped to HardMaxPlatformArchive).
func (p Platform) WithArchiveLimit(ctx context.Context, maxBytes int64, send func(*os.File) error) error {
	maxBytes = ClampPlatformArchiveLimit(maxBytes)
	dir, err := p.scratch()
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)

	// Verify live database belongs to this Drop app and collect attachment metadata.
	liveDB, err := openCopy(p.Live, false)
	if err != nil {
		return err
	}
	conn, err := liveDB.Conn(ctx)
	if err != nil {
		liveDB.Close()
		return err
	}
	var source string
	if err := conn.QueryRowContext(ctx, "SELECT app_id FROM _crew_drop_identity").Scan(&source); err != nil || source != p.AppID {
		conn.Close()
		liveDB.Close()
		return errors.New("source database identity mismatch")
	}
	var collection string
	var files []File
	hasAttachments, err := tableExists(ctx, conn, "crew_attachments")
	if err != nil {
		conn.Close()
		liveDB.Close()
		return err
	}
	if hasAttachments {
		if err := conn.QueryRowContext(ctx, "SELECT id FROM _collections WHERE name='crew_attachments'").Scan(&collection); err != nil {
			conn.Close()
			liveDB.Close()
			return err
		}
		files, err = attachmentList(ctx, conn)
		if err != nil {
			conn.Close()
			liveDB.Close()
			return err
		}
	}
	conn.Close()
	liveDB.Close()

	projectDir := filepath.Dir(p.Project)
	excludeLocal := []string{"pocketcontext.db", "crew.db", "legacy-knowledge"}
	var extraLocal []portablebackup.ExtraFile

	// Hydrate any S3-only attachments that are not yet cached under projectDir/storage.
	remoteDir := filepath.Join(dir, "remote")
	for _, f := range files {
		rel := "storage/" + collection + "/" + f.Path
		localPath := filepath.Join(projectDir, filepath.FromSlash(rel))
		needRemote := false
		if local, err := os.Open(localPath); err == nil {
			verifyErr := verifiedFile(io.Discard, local, f.Size, f.SHA256)
			local.Close()
			if verifyErr != nil {
				// Avoid walking a corrupted local cache entry; pull verified copy from S3.
				excludeLocal = append(excludeLocal, rel)
				needRemote = true
			}
		} else if errors.Is(err, os.ErrNotExist) {
			needRemote = true
		} else {
			return err
		}
		if !needRemote {
			continue
		}
		if p.Objects == nil {
			return fmt.Errorf("missing local attachment %s and object store unavailable", f.Path)
		}
		if err := os.MkdirAll(remoteDir, 0700); err != nil {
			return err
		}
		reader, err := p.Objects.Get(ctx, f.SHA256)
		if err != nil {
			return err
		}
		dstPath := filepath.Join(remoteDir, strings.ReplaceAll(f.Path, "/", "-"))
		dst, err := os.OpenFile(dstPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			reader.Close()
			return err
		}
		verifyErr := verifiedFile(dst, reader, f.Size, f.SHA256)
		closeErr := errors.Join(reader.Close(), dst.Close())
		if verifyErr != nil || closeErr != nil {
			return errors.Join(verifyErr, closeErr)
		}
		extraLocal = append(extraLocal, portablebackup.ExtraFile{
			ZipPath:    rel,
			SourcePath: dstPath,
			StoreOnly:  true,
		})
	}

	// Preserve the webhook sealing key if present so credentials survive migration.
	keyPath := filepath.Join(p.Root, "private", "crew-webhook.key")
	if st, err := os.Lstat(keyPath); err == nil && st.Mode().IsRegular() {
		extraLocal = append(extraLocal, portablebackup.ExtraFile{
			ZipPath:    "private/crew-webhook.key",
			SourcePath: keyPath,
		})
	}

	outPath := filepath.Join(dir, "backup.zip")
	if err := portablebackup.Create(ctx, outPath, portablebackup.CreateOptions{
		App:                "crew",
		Version:            buildinfo.Version,
		LiveDB:             p.Live,
		LocalDir:           projectDir,
		ExcludeLocal:       excludeLocal,
		StoreLocalPrefixes: []string{"storage"},
		ExtraLocal:         extraLocal,
		MaxBytes:           maxBytes,
		TempDir:            dir,
		SanitizeDB:         sanitizeCrewExportDB,
	}); err != nil {
		if errors.Is(err, portablebackup.ErrArchiveTooLarge) {
			return ErrPlatformArchiveLimit
		}
		return err
	}

	out, err := os.Open(outPath)
	if err != nil {
		return err
	}
	defer out.Close()
	return send(out)
}

func attachmentList(ctx context.Context, conn *sql.Conn) ([]File, error) {
	rows, err := conn.QueryContext(ctx, "SELECT id,file,sha256,size FROM crew_attachments ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []File
	for rows.Next() {
		var id, name string
		var f File
		if err = rows.Scan(&id, &name, &f.SHA256, &f.Size); err != nil {
			return nil, err
		}
		if !checkedPath(id) || !checkedPath(name) || strings.Contains(id+name, "/") || !digestID.MatchString(f.SHA256) || f.Size < 0 {
			return nil, errors.New("invalid attachment metadata")
		}
		f.Path = id + "/" + name
		result = append(result, f)
	}
	return result, rows.Err()
}

func platformID(job string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(job)))[:32] }

// The staging directory becomes visible to the supervisor only after all originals
// and the replacement SQLite database have passed verification.
func (p Platform) StagePlatform(ctx context.Context, job, source string, body io.Reader) error {
	return p.StagePlatformLimit(ctx, job, source, body, MaxPlatformArchive)
}

func (p Platform) StagePlatformLimit(ctx context.Context, job, source string, body io.Reader, maxBytes int64) error {
	maxBytes = ClampPlatformArchiveLimit(maxBytes)
	dir, err := p.scratch()
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	input := filepath.Join(dir, "download.zip")
	f, err := os.Create(input)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, io.LimitReader(body, maxBytes+1))
	err = errors.Join(err, f.Close())
	if err != nil {
		return err
	}
	if n > maxBytes {
		return ErrPlatformArchiveLimit
	}
	if manifest, err := portablebackup.ReadManifest(input); err == nil && manifest.Format == portablebackup.FormatV1 {
		return p.stagePortableV1(ctx, dir, input, job, maxBytes)
	}
	return p.stageLegacyContentV1(ctx, dir, input, job, source)
}

const legacyTrialUploadTriggerDDL = "CREATE TRIGGER _crew_drop_trial_upload AFTER INSERT ON crew_attachments BEGIN INSERT INTO _crew_drop_pending_files(id) VALUES (NEW.id); END"

func sanitizeCrewExportDB(ctx context.Context, dbPath string) error {
	db, err := openCopy(dbPath, false)
	if err != nil {
		return err
	}
	conn, err := db.Conn(ctx)
	if err != nil {
		_ = db.Close()
		return err
	}
	var hasTokenKey int
	_ = conn.QueryRowContext(ctx, "SELECT count(*) FROM pragma_table_info('users') WHERE name='tokenKey'").Scan(&hasTokenKey)
	_ = conn.Close()
	_ = db.Close()
	if hasTokenKey > 0 {
		if err := portablebackup.ScrubPocketBaseAuthSnapshot(ctx, dbPath); err != nil {
			return err
		}
	}
	db, err = openCopy(dbPath, false)
	if err != nil {
		return err
	}
	defer db.Close()
	conn, err = db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "PRAGMA trusted_schema = OFF"); err != nil {
		return err
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "DROP TRIGGER IF EXISTS _crew_drop_trial_upload"); err != nil {
		return err
	}
	if ok, _ := tableExists(ctx, tx, "crew_upload_links"); ok {
		if _, err := tx.ExecContext(ctx, "DELETE FROM crew_upload_links"); err != nil {
			return err
		}
	}
	if ok, _ := tableExists(ctx, tx, "crew_artifacts"); ok {
		if _, err := tx.ExecContext(ctx, "UPDATE crew_artifacts SET token='', status='revoked' WHERE token<>'' OR status='published'"); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	_, err = conn.ExecContext(ctx, "VACUUM")
	return err
}

func (p Platform) stagePortableV1(ctx context.Context, dir, input, job string, maxBytes int64) error {
	extractDir := filepath.Join(dir, "extracted")
	extracted, err := portablebackup.ExtractAndValidate(ctx, input, extractDir, portablebackup.ExtractOptions{
		ExpectedApp: "crew",
		MaxBytes:    maxBytes,
		ValidateDB: func(dbPath string) error {
			return portablebackup.ValidateSafeSQLiteSchema(ctx, dbPath, portablebackup.SafeSchemaOptions{
				AllowedTriggerDDL: map[string]string{
					"_crew_drop_trial_upload": legacyTrialUploadTriggerDDL,
				},
			})
		},
	})
	if err != nil {
		if errors.Is(err, portablebackup.ErrArchiveTooLarge) {
			return ErrPlatformArchiveLimit
		}
		return err
	}

	target := filepath.Join(dir, "data.db")
	if err := os.Rename(extracted.DBPath, target); err != nil {
		return err
	}

	db, err := openCopy(target, false)
	if err != nil {
		return err
	}
	defer db.Close()
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "PRAGMA trusted_schema = OFF"); err != nil {
		return err
	}

	hasCollections, err := tableExists(ctx, conn, "_collections")
	if err != nil || !hasCollections {
		return errors.New("restored database is missing PocketBase schema")
	}
	hasUsers, err := tableExists(ctx, conn, "users")
	if err != nil || !hasUsers {
		return errors.New("restored database is missing users table")
	}

	var priorAppID string
	if hasIdentity, err := tableExists(ctx, conn, "_crew_drop_identity"); err == nil && hasIdentity {
		_ = conn.QueryRowContext(ctx, "SELECT coalesce(min(app_id), '') FROM _crew_drop_identity").Scan(&priorAppID)
	}

	// Verify all crew_attachments originals exist inside the archive before mutating anything on disk.
	hasAttachments, err := tableExists(ctx, conn, "crew_attachments")
	if err != nil {
		return err
	}
	var collection string
	var files []File
	if hasAttachments {
		if err := conn.QueryRowContext(ctx, "SELECT id FROM _collections WHERE name='crew_attachments'").Scan(&collection); err != nil {
			return err
		}
		files, err = attachmentList(ctx, conn)
		if err != nil {
			return err
		}
		if err := verifyStagedAttachments(ctx, filepath.Join(extracted.LocalDir, "storage", collection), files); err != nil {
			return err
		}
	}

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Re-bind database identity to this Drop application.
	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _crew_drop_identity (app_id TEXT PRIMARY KEY NOT NULL); DELETE FROM _crew_drop_identity; INSERT INTO _crew_drop_identity(app_id) VALUES (?)", p.AppID); err != nil {
		return err
	}

	// Reconcile the single workspace owner, remove any extra users/_superusers,
	// and set Core's hosted owner parameter key.
	if email := strings.ToLower(strings.TrimSpace(p.OwnerEmail)); email != "" {
		var ownerID string
		if err := tx.QueryRowContext(ctx, "SELECT id FROM users ORDER BY created ASC, id ASC LIMIT 1").Scan(&ownerID); err == nil && ownerID != "" {
			if _, err := tx.ExecContext(ctx, "DELETE FROM users WHERE id != ?", ownerID); err != nil {
				return fmt.Errorf("prune extra users: %w", err)
			}
			if _, err := tx.ExecContext(ctx, "UPDATE users SET email = ? WHERE id = ?", email, ownerID); err != nil {
				return fmt.Errorf("reconcile owner email: %w", err)
			}
			if hasParams, err := tableExists(ctx, tx, "_params"); err == nil && hasParams {
				encoded, _ := json.Marshal(ownerID)
				if _, err := tx.ExecContext(ctx, "DELETE FROM _params WHERE id = 'hosted_owner_id'"); err != nil {
					return fmt.Errorf("clear legacy hosted owner id: %w", err)
				}
				if _, err := tx.ExecContext(ctx, "INSERT INTO _params(id, value, created, updated) VALUES(?, ?, strftime('%Y-%m-%d %H:%M:%fZ','now'), strftime('%Y-%m-%d %H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET value=excluded.value", appserver.HostedOwnerIDParamKey, string(encoded)); err != nil {
					return fmt.Errorf("reconcile hosted owner id: %w", err)
				}
			}
		}
	}
	if hasSuperusers, err := tableExists(ctx, tx, "_superusers"); err == nil && hasSuperusers {
		if _, err := tx.ExecContext(ctx, "DELETE FROM _superusers"); err != nil {
			return fmt.Errorf("clear superusers: %w", err)
		}
	}
	if hasArtifacts, err := tableExists(ctx, tx, "crew_artifacts"); err == nil && hasArtifacts {
		if _, err := tx.ExecContext(ctx, "UPDATE crew_artifacts SET token='', status='revoked' WHERE token<>'' OR status='published'"); err != nil {
			return fmt.Errorf("revoke published artifacts: %w", err)
		}
	}

	// Clear stale cross-app workspace copy metadata (other app's S3 chunks are unreachable)
	// and pause webhooks so a restored copy on a different app never fires live webhooks.
	if priorAppID != p.AppID {
		if hasCopies, err := tableExists(ctx, tx, "_drop_workspace_copies"); err == nil && hasCopies {
			if _, err := tx.ExecContext(ctx, "DELETE FROM _drop_workspace_copies"); err != nil {
				return err
			}
		}
		if hasRouting, err := tableExists(ctx, tx, "crew_webhook_routing"); err == nil && hasRouting {
			if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_routing SET paused = 1, revision = revision + 1"); err != nil {
				return err
			}
		}
		if hasConfigs, err := tableExists(ctx, tx, "crew_webhook_configs"); err == nil && hasConfigs {
			if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_configs SET enabled = 0, revision = revision + 1"); err != nil {
				return err
			}
		}
		if hasDeliveries, err := tableExists(ctx, tx, "crew_webhook_deliveries"); err == nil && hasDeliveries {
			if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_deliveries SET state = 'cancelled', last_error = 'restored_instance', revision = revision + 1 WHERE state IN ('pending','in_flight')"); err != nil {
				return err
			}
		}
	}

	// Portable backups exclude the pre-0.2 local legacy-knowledge rollback directory,
	// so drop any stale _crew_legacy_archive anchor that would otherwise block boot.
	if _, err := tx.ExecContext(ctx, "DROP TABLE IF EXISTS _crew_legacy_archive"); err != nil {
		return err
	}

	if hasUploadLinks, err := tableExists(ctx, tx, "crew_upload_links"); err == nil && hasUploadLinks {
		if _, err := tx.ExecContext(ctx, "DELETE FROM crew_upload_links"); err != nil {
			return err
		}
	}

	// Queue every attachment for S3 replica backfill on next backend startup.
	if hasAttachments {
		if _, err := tx.ExecContext(ctx, "DROP TRIGGER IF EXISTS _crew_drop_trial_upload; CREATE TABLE IF NOT EXISTS _crew_drop_pending_files(id TEXT PRIMARY KEY); DELETE FROM _crew_drop_pending_files; INSERT INTO _crew_drop_pending_files SELECT id FROM crew_attachments"); err != nil {
			return err
		}
	}

	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _crew_drop_restore_receipts (job TEXT PRIMARY KEY); INSERT OR IGNORE INTO _crew_drop_restore_receipts(job) VALUES(?)", job); err != nil {
		return err
	}

	if err := tx.Commit(); err != nil {
		return err
	}
	if _, err := conn.ExecContext(ctx, "PRAGMA journal_mode=DELETE"); err != nil {
		return err
	}
	conn.Close()
	db.Close()

	// Install only verified attachment originals into projectDir/storage.
	destStorage := filepath.Join(filepath.Dir(p.Project), "storage")
	if hasAttachments && len(files) > 0 {
		srcDir := filepath.Join(extracted.LocalDir, "storage", collection)
		dstDir := filepath.Join(destStorage, collection)
		for _, f := range files {
			src := filepath.Join(srcDir, filepath.FromSlash(f.Path))
			dst := filepath.Join(dstDir, filepath.FromSlash(f.Path))
			if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
				return err
			}
			if err := copyFileAtomic(src, dst, 0600); err != nil {
				return err
			}
		}
	}

	// Restore webhook sealing key if included in the portable archive.
	extractedKey := filepath.Join(extracted.LocalDir, "private", "crew-webhook.key")
	if st, err := os.Lstat(extractedKey); err == nil && st.Mode().IsRegular() {
		destPrivate := filepath.Join(p.Root, "private")
		if err := os.MkdirAll(destPrivate, 0700); err != nil {
			return err
		}
		if err := copyFileAtomic(extractedKey, filepath.Join(destPrivate, "crew-webhook.key"), 0600); err != nil {
			return err
		}
	}

	if err := os.RemoveAll(extractDir); err != nil {
		return err
	}
	if err := os.Remove(input); err != nil {
		return err
	}
	return p.finalizeStagedRestore(dir, target, job)
}

func (p Platform) stageLegacyContentV1(ctx context.Context, dir, input, job, source string) error {
	z, err := zip.OpenReader(input)
	if err != nil {
		return err
	}
	defer z.Close()
	entries := map[string]*zip.File{}
	for _, item := range z.File {
		if item.Method != zip.Store || !checkedPath(item.Name) || entries[item.Name] != nil {
			return errors.New("unexpected portable archive entry")
		}
		entries[item.Name] = item
	}
	item := entries["content.db"]
	if item == nil {
		return errors.New("missing content database")
	}
	content := filepath.Join(dir, "content.db")
	r, err := item.Open()
	if err != nil {
		return err
	}
	out, err := os.Create(content)
	if err != nil {
		r.Close()
		return err
	}
	_, err = io.Copy(out, r)
	err = errors.Join(err, r.Close(), out.Close())
	if err != nil {
		return err
	}

	target := filepath.Join(dir, "data.db")
	if err = sqliteSnapshot(ctx, p.Live, target); err != nil {
		return err
	}
	db, err := openCopy(target, false)
	if err != nil {
		return err
	}
	defer db.Close()
	conn, err := db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err = conn.ExecContext(ctx, "PRAGMA trusted_schema=OFF"); err != nil {
		return err
	}
	if _, err = conn.ExecContext(ctx, "ATTACH DATABASE ? AS incoming", content); err != nil {
		return err
	}
	// Only inert SQLite tables are accepted. Never install the incoming schema.
	var unsafe int
	if err = conn.QueryRowContext(ctx, "SELECT count(*) FROM incoming.sqlite_schema WHERE type<>'table' OR upper(sql) LIKE '%VIRTUAL TABLE%'").Scan(&unsafe); err != nil || unsafe != 0 {
		return errors.New("unexpected portable database schema")
	}
	var format, origin, collection, targetApp string
	if err = conn.QueryRowContext(ctx, "SELECT format,app FROM incoming.origin").Scan(&format, &origin); err != nil || format != portableFormat || origin != source {
		return errors.New("unexpected portable archive identity")
	}
	if err = conn.QueryRowContext(ctx, "SELECT app_id FROM main._crew_drop_identity").Scan(&targetApp); err != nil || targetApp != p.AppID {
		return errors.New("unexpected destination identity")
	}
	if err = conn.QueryRowContext(ctx, "SELECT id FROM main._collections WHERE name='crew_attachments'").Scan(&collection); err != nil {
		return err
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DROP TRIGGER IF EXISTS _crew_drop_trial_upload; CREATE TABLE IF NOT EXISTS _crew_drop_pending_files(id TEXT PRIMARY KEY); DELETE FROM _crew_drop_pending_files; DELETE FROM crew_upload_links"); err != nil {
		return err
	}
	for _, name := range contentTables {
		if _, err = tx.ExecContext(ctx, "DELETE FROM main."+name); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO main."+name+" SELECT * FROM incoming."+name); err != nil {
			return err
		}
	}
	if _, err = tx.ExecContext(ctx, "UPDATE crew_artifacts SET token='', status='revoked' WHERE token<>'' OR status='published'; INSERT INTO _crew_drop_pending_files SELECT id FROM crew_attachments"); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS _crew_drop_restore_receipts (job TEXT PRIMARY KEY); INSERT OR IGNORE INTO _crew_drop_restore_receipts(job) VALUES(?)", job); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	if _, err = conn.ExecContext(ctx, "DETACH incoming"); err != nil {
		return err
	}
	files, err := attachmentList(ctx, conn)
	if err != nil {
		return err
	}
	if len(files)+1 != len(entries) {
		return errors.New("attachment inventory differs from archive")
	}
	for _, f := range files {
		entry := entries["originals/"+f.Path]
		if entry == nil {
			return errors.New("missing original")
		}
		dest := filepath.Join(filepath.Dir(p.Project), "storage", collection, f.Path)
		folder := filepath.Dir(dest)
		if err = os.MkdirAll(folder, 0700); err != nil {
			return err
		}
		// An existing immutable original can be shared only when its digest matches.
		if local, e := os.Open(dest); e == nil {
			e = verifiedFile(io.Discard, local, f.Size, f.SHA256)
			local.Close()
			if e != nil {
				return errors.New("attachment conflicts with existing original")
			}
		} else if !errors.Is(e, os.ErrNotExist) {
			return e
		}
		if err = installOriginal(entry, f, folder, dest); err != nil {
			return err
		}
	}
	if _, err = conn.ExecContext(ctx, "PRAGMA journal_mode=DELETE"); err != nil {
		return err
	}
	conn.Close()
	db.Close()
	z.Close()
	if err = os.Remove(content); err != nil {
		return err
	}
	if err = os.Remove(input); err != nil {
		return err
	}
	return p.finalizeStagedRestore(dir, target, job)
}

func (p Platform) finalizeStagedRestore(dir, target, job string) error {
	if err := synced(target); err != nil {
		return err
	}
	for name, value := range map[string]string{"id": platformID(job), "platform-job": job} {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			return err
		}
		if err := synced(path); err != nil {
			return err
		}
	}
	if err := synced(dir); err != nil {
		return err
	}
	if err := os.Rename(dir, filepath.Join(p.Root, "owner-restore")); err != nil {
		return err
	}
	return synced(p.Root)
}

func installDirectoryTree(srcRoot, dstRoot string) error {
	return filepath.WalkDir(srcRoot, func(cur string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if cur == srcRoot {
			return nil
		}
		rel, err := filepath.Rel(srcRoot, cur)
		if err != nil {
			return err
		}
		dst := filepath.Join(dstRoot, rel)
		if d.IsDir() {
			return os.MkdirAll(dst, 0700)
		}
		if !d.Type().IsRegular() {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0700); err != nil {
			return err
		}
		return copyFileAtomic(cur, dst, 0600)
	})
}

func copyFileAtomic(srcPath, dstPath string, mode os.FileMode) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()
	dir := filepath.Dir(dstPath)
	tmp, err := os.CreateTemp(dir, ".restore-file-")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}
	}()
	if err := tmp.Chmod(mode); err != nil {
		return err
	}
	if _, err := io.Copy(tmp, src); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, dstPath); err != nil {
		return err
	}
	ok = true
	return synced(dir)
}

func (p Platform) Applied(ctx context.Context, job string) (bool, error) {
	db, err := sql.Open("sqlite3", p.Live+"?mode=ro")
	if err != nil {
		return false, err
	}
	defer db.Close()
	var n int
	if err = db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE name='_crew_drop_restore_receipts'").Scan(&n); err != nil || n == 0 {
		return false, err
	}
	err = db.QueryRowContext(ctx, "SELECT count(*) FROM _crew_drop_restore_receipts WHERE job=?", job).Scan(&n)
	return n != 0, err
}

func verifyStagedAttachments(ctx context.Context, baseDir string, files []File) error {
	if len(files) == 0 {
		return nil
	}
	workers := min(max(runtime.NumCPU(), 1), 4, len(files))
	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	jobs := make(chan File, len(files))
	for _, f := range files {
		jobs <- f
	}
	close(jobs)
	var (
		wg       sync.WaitGroup
		errOnce  sync.Once
		firstErr error
	)
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for f := range jobs {
				if workCtx.Err() != nil {
					return
				}
				srcPath := filepath.Join(baseDir, filepath.FromSlash(f.Path))
				srcFile, err := os.Open(srcPath)
				if err != nil {
					errOnce.Do(func() {
						firstErr = fmt.Errorf("missing attachment %s in archive: %w", f.Path, err)
						cancel()
					})
					return
				}
				verifyErr := verifiedFile(io.Discard, srcFile, f.Size, f.SHA256)
				srcFile.Close()
				if verifyErr != nil {
					errOnce.Do(func() {
						firstErr = fmt.Errorf("attachment %s failed verification: %w", f.Path, verifyErr)
						cancel()
					})
					return
				}
			}
		}()
	}
	wg.Wait()
	return firstErr
}
