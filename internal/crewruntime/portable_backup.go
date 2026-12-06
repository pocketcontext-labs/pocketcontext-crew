package crewruntime

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
	"github.com/pocketcontext-labs/pocketcontext-core/sqliteuri"
	"github.com/pocketcontext-labs/pocketcontext-crew/internal/buildinfo"
)

const (
	portableBackupProjectStore = "crew.portable.project"
	portableBackupExtraHook    = "crew.portable.extraAttachments"
)

// ExtraAttachmentProvider optionally supplies attachment originals that live
// remotely (for example in Drop S3) and are not yet cached on local disk.
type ExtraAttachmentProvider func(ctx context.Context, app core.App, liveDB, projectDir string) ([]portablebackup.ExtraFile, func(), error)

// SetPortableBackupExtraAttachments registers an optional provider used during
// portable backup creation so S3-backed deployments include every attachment.
func SetPortableBackupExtraAttachments(app core.App, fn ExtraAttachmentProvider) {
	if fn != nil {
		app.Store().Set(portableBackupExtraHook, fn)
	}
}

func mcpRedirectExceptions(app core.App) ([]string, error) {
	r, err := app.FindFirstRecordByFilter("crew_settings", "singleton = 'settings'")
	if err != nil {
		return nil, nil
	}
	raw := strings.TrimSpace(r.GetString("mcp_redirect_exceptions"))
	if raw == "" || raw == "null" {
		return nil, nil
	}
	var uris []string
	if err := json.Unmarshal([]byte(raw), &uris); err != nil {
		return nil, nil
	}
	return appserver.ValidateOAuthRedirectExceptions(uris)
}

func validateMCPRedirectExceptions(raw any) map[string]any {
	if raw == nil {
		return map[string]any{"redirects": []string{}}
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		return map[string]any{"error": "mcp_redirect_exceptions must be an array of exact private callback URIs"}
	}
	var uris []string
	if err := json.Unmarshal(encoded, &uris); err != nil || uris == nil {
		return map[string]any{"error": "mcp_redirect_exceptions must be an array of exact private callback URIs"}
	}
	valid, err := appserver.ValidateOAuthRedirectExceptions(uris)
	if err != nil {
		return map[string]any{"error": err.Error()}
	}
	return map[string]any{"redirects": valid}
}

var portableBackupExportMu sync.Mutex

func registerPortableBackupRoute(e *core.ServeEvent) error {
	e.Router.GET("/api/crew/portable-backup", func(re *core.RequestEvent) error {
		re.Response.Header().Set("Cache-Control", "no-store")
		re.Response.Header().Set("X-Content-Type-Options", "nosniff")
		if !portableBackupExportMu.TryLock() {
			return re.Error(http.StatusTooManyRequests, "A portable backup export is already in progress.", nil)
		}
		defer portableBackupExportMu.Unlock()
		p, _ := re.App.Store().Get(portableBackupProjectStore).(*Project)
		if p == nil {
			return re.Error(http.StatusServiceUnavailable, "Portable backup is unavailable on this server.", nil)
		}
		tmpDir, err := os.MkdirTemp(p.Cache, ".portable-export-")
		if err != nil {
			return re.InternalServerError("Could not prepare portable backup.", err)
		}
		defer os.RemoveAll(tmpDir)
		outPath := filepath.Join(tmpDir, "crew-backup.zip")
		liveDB := appserver.NewStore(p).LivePath()
		if _, err := os.Stat(liveDB); errors.Is(err, os.ErrNotExist) {
			liveDB = filepath.Join(re.App.DataDir(), "data.db")
		}
		var extra []portablebackup.ExtraFile
		var cleanup func()
		if provider, ok := re.App.Store().Get(portableBackupExtraHook).(ExtraAttachmentProvider); ok && provider != nil {
			extra, cleanup, err = provider(re.Request.Context(), re.App, liveDB, filepath.Dir(p.DB))
			if err != nil {
				return re.Error(http.StatusServiceUnavailable, "Could not collect attachment originals for backup.", err)
			}
			if cleanup != nil {
				defer cleanup()
			}
		}
		if err := CreateCrewPortableBackup(re.Request.Context(), outPath, liveDB, filepath.Dir(p.DB), p.Cache, extra, portablebackup.DefaultMaxBytes); err != nil {
			if errors.Is(err, portablebackup.ErrArchiveTooLarge) {
				return re.Error(http.StatusRequestEntityTooLarge, "Backup exceeds the maximum archive size.", err)
			}
			return re.Error(http.StatusServiceUnavailable, "Could not create portable backup.", err)
		}
		f, err := os.Open(outPath)
		if err != nil {
			return re.InternalServerError("Could not read portable backup.", err)
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil {
			return re.InternalServerError("Could not stat portable backup.", err)
		}
		filename := fmt.Sprintf("crew-backup-%s.zip", time.Now().UTC().Format("20060102T150405Z"))
		re.Response.Header().Set("Content-Type", "application/zip")
		re.Response.Header().Set("Content-Length", fmt.Sprintf("%d", st.Size()))
		re.Response.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		_, err = io.Copy(re.Response, f)
		return err
	}).Bind(apis.RequireAuth("users"))
	return nil
}

// CreateCrewPortableBackup creates a universal PocketBase-style portable backup ZIP
// (manifest.json + local/ + s3/) for a Crew workspace.
func CreateCrewPortableBackup(ctx context.Context, dstPath, liveDB, projectDir, cacheDir string, extraLocal []portablebackup.ExtraFile, maxBytes int64) error {
	extra := make([]portablebackup.ExtraFile, 0, len(extraLocal)+1)
	extra = append(extra, extraLocal...)
	if cacheDir != "" {
		keyPath := filepath.Join(cacheDir, "crew-webhook.key")
		if st, err := os.Lstat(keyPath); err == nil && st.Mode().IsRegular() {
			extra = append(extra, portablebackup.ExtraFile{
				ZipPath:    "private/crew-webhook.key",
				SourcePath: keyPath,
			})
		}
	}
	return portablebackup.Create(ctx, dstPath, portablebackup.CreateOptions{
		App:        "crew",
		Version:    buildinfo.Version,
		LiveDB:     liveDB,
		LocalDir:   projectDir,
		ExcludeLocal: []string{
			"pocketcontext.db",
			"crew.db",
			"legacy-knowledge",
		},
		StoreLocalPrefixes: []string{"storage"},
		ExtraLocal:         extra,
		MaxBytes:           maxBytes,
		TempDir:            cacheDir,
		SanitizeDB:         portablebackup.ScrubPocketBaseAuthSnapshot,
	})
}

// ReconcileRestoredOwner updates a restored Crew SQLite database so it matches
// the destination environment's owner identity (either local account or hosted
// owner email), and pauses webhooks safely if the webhook tables exist.
func ReconcileRestoredOwner(ctx context.Context, dbPath, targetEmail string, localMode bool) error {
	u := sqliteuri.File(dbPath)
	u.RawQuery = "_busy_timeout=5000"
	db, err := sql.Open("sqlite3", u.String())
	if err != nil {
		return err
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if targetEmail != "" {
		email := strings.ToLower(strings.TrimSpace(targetEmail))
		var userCount int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='users'").Scan(&userCount); err != nil {
			return err
		}
		if userCount > 0 {
			var ownerID string
			err := tx.QueryRowContext(ctx, "SELECT id FROM users ORDER BY created ASC, id ASC LIMIT 1").Scan(&ownerID)
			if err == nil && ownerID != "" {
				if _, err := tx.ExecContext(ctx, "UPDATE users SET email = ? WHERE id = ?", email, ownerID); err != nil {
					return fmt.Errorf("reconcile owner email: %w", err)
				}
				// Reconcile PocketContext Core's hosted owner binding in _params.
				var paramsExists int
				if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='_params'").Scan(&paramsExists); err == nil && paramsExists > 0 {
					_, _ = tx.ExecContext(ctx, "DELETE FROM _params WHERE id = 'hosted_owner_id'")
					if localMode {
						_, _ = tx.ExecContext(ctx, "DELETE FROM _params WHERE id = ?", appserver.HostedOwnerIDParamKey)
					} else {
						encoded, _ := json.Marshal(ownerID)
						_, _ = tx.ExecContext(ctx, "INSERT INTO _params(id, value, created, updated) VALUES(?, ?, strftime('%Y-%m-%d %H:%M:%fZ','now'), strftime('%Y-%m-%d %H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET value=excluded.value", appserver.HostedOwnerIDParamKey, string(encoded))
					}
				}
			}
		}
	}

	// Safely pause webhooks and cancel stale in-flight deliveries while preserving
	// all webhook configs, URLs, and encrypted credentials.
	var hasRouting int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='crew_webhook_routing'").Scan(&hasRouting); err == nil && hasRouting > 0 {
		if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_routing SET paused = 1, revision = revision + 1"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_configs SET enabled = 0, revision = revision + 1"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "UPDATE crew_webhook_deliveries SET state = 'cancelled', last_error = 'restored_instance', revision = revision + 1 WHERE state IN ('pending','in_flight')"); err != nil {
			return err
		}
	}
	// Portable backups exclude the pre-0.2 local legacy-knowledge rollback
	// directory, so clear any stale _crew_legacy_archive anchor when that
	// directory is absent beside the restored database.
	if _, err := os.Stat(filepath.Join(filepath.Dir(dbPath), "legacy-knowledge")); errors.Is(err, os.ErrNotExist) {
		if _, err := tx.ExecContext(ctx, "DROP TABLE IF EXISTS _crew_legacy_archive"); err != nil {
			return err
		}
	}
	// Remove Drop-internal identity table when restoring into a non-Drop environment.
	if localMode {
		_, _ = tx.ExecContext(ctx, "DROP TABLE IF EXISTS _crew_drop_identity")
		_, _ = tx.ExecContext(ctx, "DROP TABLE IF EXISTS _crew_drop_pending_files")
		_, _ = tx.ExecContext(ctx, "DROP TABLE IF EXISTS _crew_drop_restore_receipts")
		_, _ = tx.ExecContext(ctx, "DROP TRIGGER IF EXISTS _crew_drop_trial_upload")
	}

	return tx.Commit()
}
