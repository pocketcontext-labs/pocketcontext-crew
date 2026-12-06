package crewruntime

import (
	"io/fs"
	"runtime/debug"
	"strings"
	"testing"

	assets "github.com/pocketcontext-labs/pocketcontext-crew"
)

func TestNoJSVMorGojaLinked(t *testing.T) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		t.Fatal("debug.ReadBuildInfo unavailable")
	}
	for _, dep := range info.Deps {
		if strings.Contains(dep.Path, "goja") || strings.Contains(dep.Path, "plugins/jsvm") {
			t.Fatalf("unexpected JavaScript VM dependency linked into Crew: %s", dep.Path)
		}
	}
	for _, dir := range []string{"pb_hooks", "pb_migrations"} {
		if _, err := fs.Stat(assets.Assets, dir); err == nil {
			t.Fatalf("embedded assets must not contain %s", dir)
		}
	}
}
