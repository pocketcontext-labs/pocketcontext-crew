package workspacecopy

import "testing"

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
