//go:build !linux || !crew_drop

package crewruntime

import (
	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"ganigeorgiev.com/pocketbase/pocketbase/tools/filesystem"
)

func configureDropFiles(core.App) error { return nil }

func addDropVersionFields(map[string]any) {}

func prepareDropUpload(_ *core.RequestEvent, result map[string]any) (map[string]any, error) {
	return result, nil
}

func attachmentFilesystem(re *core.RequestEvent, _ *core.Record) (*filesystem.System, error) {
	fsys, err := re.App.NewFilesystem()
	if err != nil {
		return nil, re.InternalServerError("Storage unavailable", nil)
	}
	return fsys, nil
}
