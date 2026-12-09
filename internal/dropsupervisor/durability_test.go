//go:build linux

package dropsupervisor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func TestHTTPWritesDoNotBlockOnPerRequestSyncfs(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "ok "+r.URL.Path)
	}))
	defer backend.Close()
	u, _ := url.Parse(backend.URL)
	t.Setenv("CREW_DROP_BACKEND_ADDR", u.Host)
	s := testService(t)
	s.data("ready", nil)
	var flushes atomic.Int32
	s.disk = &volumeBarrier{flush: func() error {
		flushes.Add(1)
		return errors.New("syncfs must not run per HTTP write")
	}}
	guest := httptest.NewServer(http.HandlerFunc(s.public))
	defer guest.Close()

	resp, err := http.Post(guest.URL+"/api/crew/write", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != http.StatusOK || string(body) != "ok /api/crew/write" {
		t.Fatalf("unexpected write reply: status=%d body=%q err=%v", resp.StatusCode, body, err)
	}
	if flushes.Load() != 0 {
		t.Fatalf("expected 0 per-request syncfs flushes, got %d", flushes.Load())
	}
}

func TestProxyErrorAndPrivateRouteNotFoundAreNoStore(t *testing.T) {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://guest.test/api/crew/read", nil)
	proxyError(rec, req, errors.New("upstream refused"))
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("proxyError status = %d, want 502", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("proxyError Cache-Control = %q, want no-store", got)
	}

	s := testService(t)
	s.data("ready", nil)
	for _, p := range []string{"/control/status", "/hooks/pre-sleep"} {
		r := httptest.NewRecorder()
		s.public(r, httptest.NewRequest(http.MethodGet, "http://guest.test"+p, nil))
		if r.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", p, r.Code)
		}
		if got := r.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("%s Cache-Control = %q, want no-store", p, got)
		}
	}
}

func TestCanceledDiskWaitNeverCompletesAsSuccess(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	gate := make(chan struct{})
	start := make(chan struct{})
	b := &volumeBarrier{flush: func() error { close(start); <-gate; return nil }}
	result := make(chan error, 1)
	go func() { result <- b.wait(ctx) }()
	<-start
	cancel()
	if err := <-result; err != context.Canceled {
		t.Fatal(err)
	}
	close(gate)
}
