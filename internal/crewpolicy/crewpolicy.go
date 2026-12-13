// Package crewpolicy holds what makes this server PocketContext Crew rather
// than another application of pocketcontext-core: its identity, public route
// allowlist, maintenance reads and copy. It carries no runtime state.
package crewpolicy

import (
	"net/http"
	"regexp"
	"strings"
	"time"

	"ganigeorgiev.com/pocketbase/pocketbase/core"

	"github.com/pocketcontext-labs/pocketcontext-core/appidentity"
	"github.com/pocketcontext-labs/pocketcontext-core/appserver"
	"github.com/pocketcontext-labs/pocketcontext-core/maintenance"
	"github.com/pocketcontext-labs/pocketcontext-core/mcpobserve"
)

// Identity is Crew's identity. Names of files, variables and headers that older
// binaries, hosted containers and backups rely on must never change here.
var Identity = appidentity.Identity{
	AppID:             "pocketcontext-crew",
	LegacyAppIDs:      []string{"pocketcontext"},
	DisplayName:       "PocketContext Crew",
	Command:           "pocketcontext-crew",
	SkillName:         "pocketcontext-crew",
	Marker:            ".pocketcontext-crew",
	RouterMarker:      ".pocketcontext-crew-router",
	RegistryNamespace: "pocketcontext-crew",
	CacheRoot:         "pocketcontext", // holds the working copy, keys and hosted state; never move
	SocketHost:        "pocketcontext.internal",
	SocketDirPrefix:   "pocketcontext",
	DefaultPort:       8099,
	DatabaseFile:      "pocketcontext.db",
	ConfigFile:        "pocketcontext.json",
	EnvPrefix:         "POCKETCONTEXT",
	LocalKeyHeader:    "X-PocketContext-Local-Key",
	LocalAccountEmail: "me@pocketcontext.localhost",
	ReaderStorageKey:  "pocketcontext.reader.auth",
}

// Text is the copy shown to people.
var Text = appserver.Text{
	AccountName:        "PocketContext",
	LegacyRecreateHint: "Keep using the earlier release for it, or start a new project with `pocketcontext-crew init --db NEW_PATH` and recreate the Crew records you need",
	OAuthResourceName:  "PocketContext Crew notes and tasks",
	OAuthConsent: appserver.OAuthConsentText{
		ConnectionsHTML: `<p>These apps can read and change notes and tasks in every bucket, request human review, and record your review decisions when you delegate them. They cannot enter webhook credentials or publish artifacts. Revoke access to disconnect an app.</p>`,
		RequestHTML:     `<p><strong>{{.Name}}</strong> is asking to read and change notes and tasks in every bucket and request human review.</p><p>It can record review decisions you delegate to it, archive buckets and deactivate agents, following the rules in its instructions. It cannot enter or read webhook credentials, publish shared links, administer the server or get shell access.</p>`,
		// Unused while Page.SignInPath and Page.ConnectionsPath replace both places
		// Core would show it; kept so the plain pages still explain sign-in.
		SignInHTML: `If you are not signed in, open your fresh {{.Product}} reader sign-in link in another tab of this browser, then return here. Your setup agent can issue one with <code>open --public</code>. You can also <a href="/" target="_blank" rel="noopener">open the reader</a> and use your password if you set one.`,
		Page: appserver.OAuthPage{
			CSS:             oauthPageCSS,
			BrandHTML:       oauthBrandHTML,
			SignInPath:      "/#/signin",
			ConnectionsPath: "/#/connect",
		},
	},
	BudgetExhausted: "Crew request budget exhausted. Retry after the indicated delay.",
	OTPSubject:      "Log in to PocketContext",
	OTPSenderName:   "PocketContext",
	OTPLoginPath:    "/#/login", // the reader route in sign-in emails already sent
	OTPCodeEmail:    signInCodeEmail,
}

// The OAuth page's Content-Security-Policy loads no images or fonts, so the logo
// is inline SVG and typography uses system sans-serif matching Crew's --pc-*
// light and dark tokens. No text is under 16px so iOS Safari never zooms.
const oauthBrandHTML = `<div class="product-brand crew-brand"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="8" fill="#275d45"/><rect x="7" y="8" width="5" height="16" rx="2" fill="#ffffff"/><rect x="13.5" y="8" width="5" height="11" rx="2" fill="#ffffff" opacity="0.86"/><rect x="20" y="8" width="5" height="7" rx="2" fill="#ffffff" opacity="0.72"/><circle cx="22.5" cy="21" r="2.3" fill="#ffffff"/></svg><div class="product-wordmark"><span class="product-family">PocketContext</span> <span class="product-app">Crew</span></div></div>`

const oauthPageCSS = `:root{color-scheme:light dark;--pc-bg:#f8f9fa;--pc-surface:#ffffff;--pc-surface-subtle:#f1f3f5;--pc-border:#e2e6ea;--pc-border-strong:#cbd2d9;--pc-text:#182026;--pc-text-muted:#5c6b77;--pc-accent:#275d45;--pc-accent-hover:#1f4c38;--pc-accent-text:#ffffff;--pc-danger:#b42318;--pc-danger-soft:#fef3f2}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{min-height:100dvh;display:flex;flex-direction:column;align-items:center;padding:24px 16px;background:var(--pc-bg);-webkit-font-smoothing:antialiased}
body{width:100%;max-width:448px;margin:auto 0;padding:28px 24px 24px;background:var(--pc-surface);border:1px solid var(--pc-border);border-radius:14px;box-shadow:0 1px 2px rgba(16,24,40,.05),0 12px 28px -12px rgba(16,24,40,.14);color:var(--pc-text-muted);font:16px/1.6 Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
.product-brand{display:flex;align-items:center;gap:12px;padding-bottom:18px;margin-bottom:20px;border-bottom:1px solid var(--pc-border)}
.product-brand svg{display:block;flex-shrink:0}
.product-wordmark{display:flex;flex-direction:column;gap:2px;line-height:1.15}
.product-family{color:var(--pc-text);font-size:16px;font-weight:600;letter-spacing:-.01em}
.product-app{color:var(--pc-accent);font-size:16px;font-weight:600;letter-spacing:.12em;text-transform:uppercase}
h1{margin:0 0 14px;color:var(--pc-text);font:600 24px/1.25 Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;letter-spacing:-.02em}
p{margin:0 0 12px}
p strong{color:var(--pc-text);font-weight:600}
small{display:block;margin:16px 0 22px;padding:12px 14px;background:var(--pc-surface-subtle);border:1px solid var(--pc-border);border-radius:8px;color:var(--pc-text);font:16px/1.45 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;overflow-wrap:anywhere}
code{font:16px ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;color:var(--pc-text)}
button,a{font:inherit;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button{cursor:pointer;transition:background-color .15s,border-color .15s}
button:disabled{opacity:.6;cursor:wait}
a{color:var(--pc-accent);font-weight:500;text-underline-offset:3px}
a:hover{color:var(--pc-accent-hover)}
#approve,#signin{display:block;width:100%;padding:12px 18px;border:0;border-radius:8px;background:var(--pc-accent);color:var(--pc-accent-text);font-weight:600;text-align:center;text-decoration:none;box-shadow:0 1px 2px rgba(16,24,40,.08)}
#approve:hover,#signin:hover{background:var(--pc-accent-hover);color:var(--pc-accent-text)}
#deny{display:block;width:100%;margin:10px 0 0;padding:11px 18px;border:1px solid var(--pc-border-strong);border-radius:8px;background:var(--pc-surface);color:var(--pc-text);font-weight:500;text-align:center;text-decoration:none}
#deny:hover{background:var(--pc-surface-subtle)}
#message{margin:16px 0 0;padding:10px 12px;border-radius:8px;background:var(--pc-danger-soft);color:var(--pc-danger);white-space:pre-wrap}
#message:empty{display:none}
#signin+p,#message+p{margin:20px 0 0;padding-top:16px;border-top:1px solid var(--pc-border);text-align:center}
#connections{margin:0 0 20px;padding:0;list-style:none;border-top:1px solid var(--pc-border)}
#connections li{padding:14px 0;border-bottom:1px solid var(--pc-border);color:var(--pc-text)}
#connections li button,#reload{margin-top:8px;padding:9px 14px;border:1px solid var(--pc-border-strong);border-radius:8px;background:var(--pc-surface);color:var(--pc-text);font-weight:500}
#connections li button:hover,#reload:hover{background:var(--pc-surface-subtle)}
button:focus-visible,a:focus-visible{outline:2px solid var(--pc-accent);outline-offset:3px}
@media (max-width:480px){html{padding:16px 12px}body{padding:22px 18px 20px}}
@media (prefers-color-scheme:dark){:root{--pc-bg:#111518;--pc-surface:#181d21;--pc-surface-subtle:#20272d;--pc-border:#2c353d;--pc-border-strong:#3d4954;--pc-text:#eef2f5;--pc-text-muted:#98a6b3;--pc-accent:#4c9a76;--pc-accent-hover:#5db089;--pc-accent-text:#0c1712;--pc-danger:#f97066;--pc-danger-soft:#2e1717}body{box-shadow:0 1px 2px rgba(0,0,0,.3),0 16px 36px -12px rgba(0,0,0,.55)}}`

// Policy returns the public routes, maintenance reads and observability lists.
func Policy() appserver.Policy {
	return appserver.Policy{
		Accounts:    appserver.AccountsSingle,
		PublicRoute: func(core.App) func(method, path string) bool { return PublicRoute },
		Maintenance: maintenance.Policy{
			ReadPosts: map[string]bool{"/api/crew/read": true, "/api/crew/search": true, "/api/crew/query": true, "/api/crew/attachment-read": true, "/api/files/token": true},
			ReadGets:  map[string]bool{"/api/crew/schema": true, "/api/crew/attachment": true, "/api/crew/portable-backup": true},
		},
		Observe:         Observe,
		OAuthScope:      OAuthScope,
		PublicBodyLimit: 110 << 20, // above the 90 MiB multipart cap Crew applies itself
		Legacy:          Legacy,
		Hosted:          HostedBudget,
		// Hosted sign-ins last 30 days; the reader renews the token while in use.
		HostedSession:    30 * 24 * time.Hour,
		AllowPublicUIDev: true,
		// The reader frames the sandboxed HTML attachment preview (same origin).
		ReaderFramesSelf: true,
	}
}

// OAuthScope is the one scope of the MCP endpoint, inherited from PocketContext.
// Connected clients store it, so it must never change.
const OAuthScope = "knowledge"

// HostedBudget is one hosted account's request budget. Clients match the
// inherited label in 429 responses, so it must never change.
var HostedBudget = appserver.HostedBudget{Label: "authenticated_knowledge", Burst: 1200, PerSecond: 100}

// Legacy identifies databases of the PocketContext releases before the
// single-user schema (0.11.0), from which Crew derives and which it has always
// refused to open. Never remove an entry.
var Legacy = appserver.LegacySchema{
	Migrations: []string{
		"1790300000_users.js",
		"1790300100_knowledge.js",
		"1790300200_google_jit.js",
		"1790500000_search.js",
		"1790700000_home.js",
		"1791400000_properties.js",
		"1791500000_spaces.js",
		"1792700000_project_policy.js",
		"1792700100_space_management.js",
	},
	Tables:      []string{"space_members", "user_directory", "project_policy"},
	Description: "multi-account spaces",
}

// Observe lists the diagnostic labels; anything else is reported as unknown.
var Observe = mcpobserve.Policy{
	Tools:     []string{"crew_read", "crew_search", "crew_schema", "crew_query", "crew_write", "crew_attachment"},
	APIRoutes: []string{"/api/crew/read", "/api/crew/search", "/api/crew/schema", "/api/crew/query", "/api/crew/agent-write", "/api/crew/attachment-read"},
}

// ReaderIcons are the home-screen, manifest and favicon files at the site root
// (generated by ui/scripts/icons.mjs) with their content types. Like the
// reader's assets they are public: iOS fetches the apple-touch-icon without
// cookies.
var ReaderIcons = map[string]string{
	"apple-touch-icon.png":  "image/png",
	"icon-192.png":          "image/png",
	"icon-512.png":          "image/png",
	"icon-maskable-512.png": "image/png",
	"favicon.ico":           "image/x-icon",
	"manifest.webmanifest":  "application/manifest+json",
}

var artifactPathPattern = regexp.MustCompile(`^/a/[A-Za-z0-9]{1,64}(/files/[0-9]{1,4})?$`)

// ArtifactPath reports a public artifact page (/a/<token>) or image
// (/a/<token>/files/<n>) path. The handler checks the token itself.
func ArtifactPath(p string) bool { return artifactPathPattern.MatchString(p) }

// PublicRoute is deliberately an allowlist. A future local API does not become
// public merely because it was registered on the application's router.
func PublicRoute(method, p string) bool {
	if p == "/api/drop/sign-in" {
		return method == http.MethodGet || method == http.MethodPost
	}
	read := method == http.MethodGet || method == http.MethodHead
	if (read || method == http.MethodPost) && p == "/api/workspace/copies" || method == http.MethodPost && p == "/api/workspace/copies/restore" {
		return true
	}
	if read && (p == "/" || p == "/api/bundle/auth-mode" || p == "/api/bundle/version" || p == "/bundle/login" || p == "/bundle/login.js") {
		return true
	}
	if read && strings.HasPrefix(p, "/assets/") && appserver.ReaderAssetName(strings.TrimPrefix(p, "/assets/")) {
		return true
	}
	if _, icon := ReaderIcons[strings.TrimPrefix(p, "/")]; read && icon && strings.HasPrefix(p, "/") {
		return true
	}
	// /api/crew/attachment checks the sign-in itself (auth header or a
	// short-lived file token from /api/files/token).
	if read && (p == "/api/realtime" || p == "/api/crew/schema" || p == "/api/crew/attachment" || p == "/api/crew/artifact-links" || p == "/api/crew/portable-backup" || p == "/api/crew/wake-status" || p == "/.well-known/drop/wake") {
		return true
	}
	// Published artifact pages and their images: token-scoped, read-only and
	// rate-limited; unknown, revoked and expired tokens get the same plain 404.
	if read && ArtifactPath(p) {
		return true
	}
	if method == http.MethodPost {
		switch p {
		case "/api/crew/read", "/api/crew/search", "/api/crew/query", "/api/crew/write", "/api/crew/agent-write", "/api/crew/attachment-read", "/api/files/token", "/api/bundle/redeem", "/api/collections/users/auth-with-password", "/api/collections/users/auth-refresh", "/api/realtime":
			return true
		// The one-time upload link endpoints: token-scoped, upload only.
		case "/api/crew/upload-link/info", "/api/crew/upload-link/upload":
			return true
		// Signs a 5-minute preview link for one HTML or SVG attachment (signed in).
		case "/api/crew/attachment-preview":
			return true
		// Owner-only local watcher wake token mint/rotate and doorbell test.
		case "/api/crew/wake-token", "/api/crew/wake-test":
			return true
		}
	}
	return false
}
