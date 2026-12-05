//go:build linux && crew_drop

package crewruntime

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"ganigeorgiev.com/pocketbase/dbx"
	"ganigeorgiev.com/pocketbase/pocketbase/apis"
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketcontext-labs/pocketcontext-core/portablebackup"
	"github.com/pocketcontext-labs/pocketcontext-crew/internal/dropfiles"
	"golang.org/x/sync/singleflight"
)

const dropFileStore = "crew.drop.attachmentStore"

type dropAttachmentStore struct {
	objects dropfiles.Objects
	repairs singleflight.Group
}

func addDropVersionFields(result map[string]any) {
	if os.Getenv("CREW_DROP_APP_ID") != "" {
		result["workspaceCopies"] = true
	}
	if dropfiles.LocalOnly() {
		result["localOnly"] = true
	}
}

func configureDropFiles(app core.App) error {
	objects, err := dropfiles.FromEnvironment()
	if err != nil {
		return err
	}
	if objects != nil {
		bindDropFiles(app, objects)
	}
	return nil
}

// prepareDropUpload is called by the existing JS file collection step, after
// owner or upload-link authentication and before the SQLite writer transaction.
func prepareDropUpload(e *core.RequestEvent, result map[string]any) (map[string]any, error) {
	store, ok := e.App.Store().Get(dropFileStore).(*dropAttachmentStore)
	if !ok || result["error"] != nil {
		return result, nil
	}
	identity, ok := store.objects.(interface{ Prepare(context.Context) error })
	if !ok {
		return result, nil
	}
	files, _ := result["files"].([]map[string]any)
	for _, entry := range files {
		if entry["file"] != nil {
			ctx, cancel := context.WithTimeout(e.Request.Context(), time.Minute)
			defer cancel()
			if err := identity.Prepare(ctx); err != nil {
				return nil, e.Error(http.StatusServiceUnavailable, "Crew file storage is unavailable; retry the upload", nil)
			}
			break
		}
	}
	return result, nil
}

func bindDropFiles(app core.App, objects dropfiles.Objects) {
	store := &dropAttachmentStore{objects: objects}
	app.Store().Set(dropFileStore, store)
	SetPortableBackupExtraAttachments(app, func(ctx context.Context, app core.App, _, projectDir string) ([]portablebackup.ExtraFile, func(), error) {
		return collectRemoteAttachmentsForBackup(ctx, app, objects, projectDir)
	})
	// All supported file-carrying routes eventually create one crew_attachments
	// record per original. This hook runs after validation, before the DB insert.
	app.OnRecordCreateExecute("crew_attachments").BindFunc(func(e *core.RecordEvent) error {
		if e.App.Settings().S3.Enabled {
			return errors.New("Drop requires local PocketBase file storage")
		}
		files := e.Record.GetUnsavedFiles("file")
		if len(files) != 1 || files[0].Size != e.Record.GetInt64("size") {
			return errors.New("Drop attachment requires an original matching its recorded size")
		}
		r, err := files[0].Reader.Open()
		if err != nil {
			return err
		}
		defer r.Close()
		ctx, cancel := context.WithTimeout(e.Context, time.Minute)
		defer cancel()
		if err := store.objects.Put(ctx, e.Record.GetString("sha256"), files[0].Size, r); err != nil {
			return apis.NewApiError(http.StatusServiceUnavailable, "Crew could not durably store the attachment. Retry the upload.", nil)
		}
		return e.Next()
	})
}

// attachmentFilesystem is called only after the existing route has authorized
// this attachment. Thumbnails remain derived local files; the original is what
// ties an acknowledged upload, archived reference or published snapshot to S3.
func attachmentFilesystem(re *core.RequestEvent, rec *core.Record) (*filesystem.System, error) {
	fsys, err := re.App.NewFilesystem()
	if err != nil {
		return nil, re.InternalServerError("Storage unavailable", nil)
	}
	store, ok := re.App.Store().Get(dropFileStore).(*dropAttachmentStore)
	if !ok {
		return fsys, nil
	}
	if re.App.Settings().S3.Enabled {
		fsys.Close()
		return nil, re.InternalServerError("Storage unavailable", nil)
	}
	key := rec.BaseFilesPath() + "/" + rec.GetString("file")
	digest, size := rec.GetString("sha256"), rec.GetInt64("size")
	ctx, cancel := context.WithTimeout(re.Request.Context(), time.Minute)
	defer cancel()
	_, err, _ = store.repairs.Do(key, func() (any, error) {
		return nil, store.materialize(ctx, fsys, key, digest, size)
	})
	if err != nil {
		fsys.Close()
		return nil, re.Error(http.StatusServiceUnavailable, "Crew attachment storage unavailable. Retry the request.", nil)
	}
	fsys.SetContext(re.Request.Context())
	return fsys, nil
}

func (s *dropAttachmentStore) materialize(ctx context.Context, fsys *filesystem.System, key, digest string, size int64) error {
	fsys.SetContext(ctx)
	local, err := fsys.GetReader(key)
	if err == nil {
		err = dropfiles.Verify(io.Discard, local, digest, size)
		local.Close()
		if err == nil {
			return nil
		}
	}
	remote, err := s.objects.Get(ctx, digest)
	if err != nil {
		return err
	}
	defer remote.Close()
	// Stage outside PocketBase's visible file tree. Verification must finish before
	// even the first byte is made available to range reads or preview generation.
	staging, err := os.CreateTemp("", "crew-attachment-*")
	if err != nil {
		return err
	}
	defer os.Remove(staging.Name())
	err = dropfiles.Verify(staging, remote, digest, size)
	closeErr := staging.Close()
	if err != nil || closeErr != nil {
		return errors.Join(err, closeErr)
	}
	file, err := filesystem.NewFileFromPath(staging.Name())
	if err != nil {
		return err
	}
	return fsys.UploadFile(file, key)
}

// Keep each trial upload in the same SQLite transaction as its attachment.
func PrepareTrialAttachments(ctx context.Context, app core.App) error {
	if dropfiles.LocalOnly() {
		return app.RunInTransaction(func(tx core.App) error {
			if _, err := tx.DB().NewQuery("CREATE TABLE IF NOT EXISTS _crew_drop_pending_files (id TEXT PRIMARY KEY)").Execute(); err != nil {
				return err
			}
			_, err := tx.DB().NewQuery("CREATE TRIGGER IF NOT EXISTS _crew_drop_trial_upload AFTER INSERT ON crew_attachments BEGIN INSERT INTO _crew_drop_pending_files(id) VALUES (NEW.id); END").Execute()
			return err
		})
	}
	var exists int
	if err := app.DB().NewQuery("SELECT count(*) FROM sqlite_master WHERE name='_crew_drop_pending_files' AND type='table'").Row(&exists); err != nil || exists == 0 {
		return err
	}
	if _, err := app.DB().NewQuery("DROP TRIGGER IF EXISTS _crew_drop_trial_upload").Execute(); err != nil {
		return err
	}
	objects, err := dropfiles.FromEnvironment()
	if err != nil {
		return err
	}
	if objects == nil {
		return errors.New("attachment replica is unavailable")
	}
	const promoteBatchSize = 16
	const promoteWorkers = 4
	const promoteFreeBurst = 80
	if prep, ok := objects.(interface{ Prepare(context.Context) error }); ok {
		if err := prep.Prepare(ctx); err != nil {
			return err
		}
	}
	var root *os.Root
	defer func() {
		if root != nil {
			_ = root.Close()
		}
	}()
	// Stay comfortably below the host S3 proxy's steady-state per-app RPS limit
	// (20 req/s, burst 200) after an initial fast burst.
	pace := time.NewTicker(65 * time.Millisecond)
	defer pace.Stop()
	var totalUploads int
	uploaded := make(map[string]struct{})
	if lister, ok := objects.(interface {
		Existing(context.Context) (map[string]struct{}, error)
	}); ok {
		if existing, err := lister.Existing(ctx); err == nil {
			uploaded = existing
		}
	}
	for {
		var ids []string
		if err := app.DB().NewQuery("SELECT id FROM _crew_drop_pending_files ORDER BY id LIMIT {:limit}").Bind(dbx.Params{"limit": promoteBatchSize}).Column(&ids); err != nil {
			return err
		}
		if len(ids) == 0 {
			return nil
		}
		if root == nil {
			var err error
			root, err = os.OpenRoot(filepath.Join(app.DataDir(), "storage"))
			if err != nil {
				return err
			}
		}
		type item struct {
			idx        int
			id         string
			relPath    string
			size       int64
			hash       string
			needUpload bool
			paced      bool
		}
		batch := make([]item, 0, len(ids))
		batchHashes := make(map[string]struct{}, len(ids))
		for i, id := range ids {
			record, err := app.FindRecordById("crew_attachments", id)
			if err != nil {
				return err
			}
			hash := record.GetString("sha256")
			_, seenPrev := uploaded[hash]
			_, seenNow := batchHashes[hash]
			needUpload := !seenPrev && !seenNow
			batchHashes[hash] = struct{}{}
			paced := false
			if needUpload {
				totalUploads++
				paced = totalUploads > promoteFreeBurst
			}
			batch = append(batch, item{
				idx:        i,
				id:         id,
				relPath:    filepath.Join(record.BaseFilesPath(), record.GetString("file")),
				size:       record.GetInt64("size"),
				hash:       hash,
				needUpload: needUpload,
				paced:      paced,
			})
		}

		workers := min(promoteWorkers, len(batch))
		workCtx, cancel := context.WithCancel(ctx)
		jobs := make(chan item, len(batch))
		for _, it := range batch {
			jobs <- it
		}
		close(jobs)

		succeeded := make([]bool, len(batch))
		var (
			wg       sync.WaitGroup
			errOnce  sync.Once
			firstErr error
		)
		for range workers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for it := range jobs {
					if workCtx.Err() != nil {
						return
					}
					if it.paced {
						select {
						case <-workCtx.Done():
							return
						case <-pace.C:
						}
					}
					if err := promoteTrialFile(workCtx, root, objects, it.relPath, it.hash, it.size, it.needUpload); err != nil {
						errOnce.Do(func() {
							firstErr = fmt.Errorf("replicate trial attachment %s: %w", it.id, err)
							cancel()
						})
						return
					}
					succeeded[it.idx] = true
				}
			}()
		}
		wg.Wait()
		cancel()

		for _, it := range batch {
			if it.needUpload && succeeded[it.idx] {
				uploaded[it.hash] = struct{}{}
			}
		}
		// Persist progress for every attachment whose content is now verified in S3
		// even if another item in the batch failed, so retries never redo completed uploads.
		doneIDs := make([]string, 0, len(batch))
		for _, it := range batch {
			if !succeeded[it.idx] {
				continue
			}
			if _, ok := uploaded[it.hash]; ok {
				doneIDs = append(doneIDs, it.id)
			}
		}
		if len(doneIDs) > 0 {
			if err := app.RunInTransaction(func(tx core.App) error {
				for _, id := range doneIDs {
					if _, err := tx.DB().NewQuery("DELETE FROM _crew_drop_pending_files WHERE id={:id}").Bind(dbx.Params{"id": id}).Execute(); err != nil {
						return err
					}
				}
				return nil
			}); err != nil {
				return err
			}
		}
		if firstErr != nil {
			return firstErr
		}
	}
}

func promoteTrialFile(ctx context.Context, root *os.Root, objects dropfiles.Objects, relPath, hash string, size int64, needUpload bool) error {
	f, err := root.Open(relPath)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := dropfiles.Verify(io.Discard, f, hash, size); err != nil {
		return err
	}
	if !needUpload {
		return nil
	}
	backoffs := []time.Duration{
		300 * time.Millisecond,
		600 * time.Millisecond,
		1200 * time.Millisecond,
		2400 * time.Millisecond,
		4 * time.Second,
	}
	var lastErr error
	for attempt := range len(backoffs) + 1 {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		upload, cancel := context.WithTimeout(ctx, time.Minute)
		lastErr = objects.Put(upload, hash, size, f)
		cancel()
		if lastErr == nil || ctx.Err() != nil || attempt == len(backoffs) {
			return lastErr
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoffs[attempt]):
		}
	}
	return lastErr
}

// collectRemoteAttachmentsForBackup downloads any crew_attachments originals
// that exist only in Drop S3 (not yet cached under projectDir/storage) into a
// temporary directory so portablebackup.Create embeds every attachment.
func collectRemoteAttachmentsForBackup(ctx context.Context, app core.App, objects dropfiles.Objects, projectDir string) ([]portablebackup.ExtraFile, func(), error) {
	if objects == nil {
		return nil, nil, nil
	}
	col, err := app.FindCollectionByNameOrId("crew_attachments")
	if err != nil {
		return nil, nil, nil
	}
	records, err := app.FindAllRecords(col)
	if err != nil {
		return nil, nil, err
	}
	var tmpDir string
	cleanup := func() {
		if tmpDir != "" {
			_ = os.RemoveAll(tmpDir)
		}
	}
	var extra []portablebackup.ExtraFile
	for _, rec := range records {
		id := rec.Id
		name := rec.GetString("file")
		digest := rec.GetString("sha256")
		size := rec.GetInt64("size")
		if id == "" || name == "" || digest == "" || size < 0 {
			continue
		}
		rel := filepath.ToSlash(filepath.Join("storage", col.Id, id, name))
		localPath := filepath.Join(projectDir, filepath.FromSlash(rel))
		if local, err := os.Open(localPath); err == nil {
			verifyErr := dropfiles.Verify(io.Discard, local, digest, size)
			_ = local.Close()
			if verifyErr == nil {
				continue
			}
			// Corrupt local cache will collide if walked; remove before hydrating from S3.
			_ = os.Remove(localPath)
		} else if !errors.Is(err, os.ErrNotExist) {
			cleanup()
			return nil, nil, err
		}
		if tmpDir == "" {
			tmpDir, err = os.MkdirTemp("", "crew-portable-s3-*")
			if err != nil {
				return nil, nil, err
			}
		}
		remote, err := objects.Get(ctx, digest)
		if err != nil {
			cleanup()
			return nil, nil, fmt.Errorf("fetch attachment %s: %w", id, err)
		}
		dst := filepath.Join(tmpDir, id+"-"+name)
		f, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			_ = remote.Close()
			cleanup()
			return nil, nil, err
		}
		verifyErr := dropfiles.Verify(f, remote, digest, size)
		closeErr := errors.Join(remote.Close(), f.Close())
		if verifyErr != nil || closeErr != nil {
			cleanup()
			return nil, nil, fmt.Errorf("verify attachment %s: %w", id, errors.Join(verifyErr, closeErr))
		}
		extra = append(extra, portablebackup.ExtraFile{
			ZipPath:    rel,
			SourcePath: dst,
			StoreOnly:  true,
		})
	}
	return extra, cleanup, nil
}
