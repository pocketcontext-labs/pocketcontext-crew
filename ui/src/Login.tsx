import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Brand from "./Brand";
import { t } from "./i18n";
import { api, localIdentity, type AuthMode } from "./api";
import { Button } from "./components/ui/primitives";
import {
  clearLoginReturn,
  loginReturnHash,
  rememberLoginReturn,
} from "./itemLink";

export type EmailLoginLink = { otpId: string; password: string };
/** Only the fragment carries credentials; reading it never redeems a link. */
export function readEmailLoginLink(): EmailLoginLink | null {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  if (path !== "login") return null;
  const params = new URLSearchParams(query);
  const otpId = params.get("otpId") || "";
  const password = params.get("otp") || "";
  if (
    params.getAll("otpId").length !== 1 ||
    params.getAll("otp").length !== 1 ||
    !/^[a-zA-Z0-9]{1,255}$/.test(otpId) ||
    !/^[0-9]{4,71}$/.test(password)
  ) {
    return { otpId: "", password: "" };
  }
  return { otpId, password };
}

/** An installed home-screen app keeps its own cookies and storage, apart from the browser. */
export function isStandaloneApp(): boolean {
  try {
    return (
      window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}
const codeLength = 6;
const codeDigits = (value: string) =>
  value.replace(/\D/g, "").slice(0, codeLength);
/** These server answers end the login request; only a new email helps. */
const spentCode = /Too many wrong codes|expired or was already used/;

/** Fills a translated sentence's {name} slots with elements. */
function fillNodes(text: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return text
    .split(/(\{\w+\})/)
    .map((part, i) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      return name && name in nodes ? (
        <Fragment key={i}>{nodes[name]}</Fragment>
      ) : (
        part
      );
    });
}

const dropReturnKey = "pocketcontext.reader.dropReturn";

function rememberDropReturn() {
  try {
    sessionStorage.setItem(
      dropReturnKey,
      JSON.stringify({
        hash: location.hash,
        expires: Date.now() + 5 * 60 * 1000,
      }),
    );
  } catch {
    // Sign-in can still return to the workspace root without session storage.
  }
}

export function hasDropCallbackHash(hash = location.hash): boolean {
  if (!hash || hash.startsWith("#/")) return false;
  const query = new URLSearchParams(hash.slice(1));
  return Boolean(query.get("code") && query.get("state"));
}

export function takeDropReturn(): string {
  try {
    const saved = sessionStorage.getItem(dropReturnKey);
    sessionStorage.removeItem(dropReturnKey);
    if (!saved) return "";
    const target = JSON.parse(saved);
    if (
      typeof target.hash === "string" &&
      target.hash.startsWith("#/") &&
      typeof target.expires === "number" &&
      target.expires > Date.now()
    )
      return target.hash;
  } catch {
    // A missing or malformed return target falls back to the workspace root.
  }
  return "";
}

export default function Login({
  emailLink,
  onEmailComplete,
}: {
  emailLink?: EmailLoginLink;
  onEmailComplete?: () => void;
}) {
  const [mode, setMode] = useState<AuthMode | null>(null);
  const [dropSignIn, setDropSignIn] = useState(false);
  const [completingDrop, setCompletingDrop] = useState(() =>
    hasDropCallbackHash(),
  );
  const completedDropReturn = useRef(false);
  useEffect(() => {
    if (!dropSignIn || completedDropReturn.current) return;
    if (!hasDropCallbackHash()) {
      setCompletingDrop(false);
      return;
    }
    const query = new URLSearchParams(location.hash.slice(1));
    const code = query.get("code");
    const state = query.get("state");
    if (!code || !state) {
      setCompletingDrop(false);
      return;
    }
    completedDropReturn.current = true;
    setCompletingDrop(true);
    history.replaceState(
      null,
      "",
      location.pathname + location.search + takeDropReturn(),
    );
    void api.loginWithDrop(code, state).catch(() => {
      setCompletingDrop(false);
      setError("Could not sign in with Drop. Try again or use the email code.");
    });
  }, [dropSignIn]);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [address, setAddress] = useState("");
  const [otpId, setOtpId] = useState("");
  const [code, setCode] = useState("");
  const [codeSpent, setCodeSpent] = useState(false);
  const redeeming = useRef(false);
  const [link, setLink] = useState(emailLink);
  const [linkFailed, setLinkFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setError("");
    api
      .loginMode((enabled) => {
        if (!active) return;
        setDropSignIn(enabled);
        if (!enabled) setCompletingDrop(false);
      })
      .then((value) => {
        if (active) setMode(value);
      })
      .catch((err) => {
        if (!active) return;
        setCompletingDrop(false);
        if (
          err?.status === 401 &&
          import.meta.env.DEV &&
          import.meta.env.VITE_CREW_GROK_SIMULATOR === "1" &&
          window.localStorage.getItem("pocketcontext.rehearsal.gateway") === "1"
        ) {
          rememberLoginReturn(window.location.hash);
          window.location.replace("/_gateway/login");
          return;
        }
        setError(t("Unable to load sign-in options. Please try again."));
      });
    return () => {
      active = false;
    };
  }, [retry]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t("Unable to sign in. Please try again."),
      );
    } finally {
      setBusy(false);
    }
  };

  const password = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await api.loginPassword(String(form.get("password")));
      onEmailComplete?.();
    });
  };

  const email = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const addr = String(form.get("email"));
    const hash = location.hash;
    setAddress(addr);
    void run(async () => {
      const id = await api.requestEmailLogin(addr);
      const target = loginReturnHash(hash);
      if (target) rememberLoginReturn(target);
      else if (!hash.startsWith("#/login")) clearLoginReturn();
      setOtpId(id);
      setCode("");
      setCodeSpent(false);
      setSentTo(addr);
    });
  };

  const redeem = (value: string) => {
    if (redeeming.current) return;
    if (value.length !== codeLength) {
      setError(t("Enter the 6-digit code from the email."));
      return;
    }
    redeeming.current = true;
    void run(async () => {
      try {
        await api.loginEmailCode(otpId, value);
      } catch (e) {
        setCode("");
        if (e instanceof Error && spentCode.test(e.message)) setCodeSpent(true);
        throw e;
      } finally {
        redeeming.current = false;
      }
      if (onEmailComplete) onEmailComplete();
      else clearLoginReturn();
    });
  };

  const enterCode = (value: string) => {
    const digits = codeDigits(value);
    setCode(digits);
    if (digits.length === codeLength) redeem(digits);
  };

  const pasteCode = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    enterCode(event.clipboardData.getData("text"));
  };

  const newCode = () => {
    setSentTo("");
    setOtpId("");
    setCode("");
    setCodeSpent(false);
    setError("");
  };

  const confirm = () =>
    void run(async () => {
      if (!link) return;
      try {
        await api.loginEmail(link.otpId, link.password);
      } catch {
        setLinkFailed(true);
        return;
      }
      setLink(undefined);
      onEmailComplete?.();
    });

  if (completingDrop) {
    return (
      <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
        <section
          className="pc-card w-full max-w-[410px] p-7 space-y-5"
          aria-labelledby="sign-in-title"
        >
          <Brand />
          <h1 id="sign-in-title" className="sr-only">
            {t("Log in to Crew")}
          </h1>
          <p role="status" className="text-sm text-[var(--pc-text-muted)]">
            {t("Signing in with Drop…")}
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
      <section
        className="pc-card w-full max-w-[410px] p-7 space-y-5"
        aria-labelledby="sign-in-title"
      >
        <Brand />

        {mode === null && !error && (
          <p role="status" className="text-sm text-[var(--pc-text-muted)]">
            {t("Loading sign-in options…")}
          </p>
        )}

        {mode === null && error && (
          <Button
            variant="primary"
            className="w-full"
            onClick={() => setRetry((value) => value + 1)}
          >
            {t("Try again")}
          </Button>
        )}

        {mode === "password" && (
          <>
            <div>
              <h1
                id="sign-in-title"
                className="text-2xl font-semibold tracking-tight"
              >
                {t("Log in to Crew")}
              </h1>
              <p className="text-sm text-[var(--pc-text-muted)] mt-1">
                {t("Access your PocketContext Crew workspace.")}
              </p>
            </div>
            <form key="password-form" className="space-y-4" onSubmit={password}>
              <input
                type="hidden"
                name="username"
                autoComplete="username"
                value={localIdentity}
              />
              <label className="block space-y-1.5 text-sm font-medium">
                <span>{t("Password")}</span>
                <input
                  required
                  autoFocus
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  className="pc-input"
                />
              </label>
              <Button
                variant="primary"
                type="submit"
                disabled={busy}
                className="w-full"
              >
                {t("Sign in")}
              </Button>
            </form>
            <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed">
              {fillNodes(
                t(
                  "Use the password you chose with {init}, or run {open} to sign in with a single-use link.",
                ),
                {
                  init: <code>pocketcontext init</code>,
                  open: <code>pocketcontext open</code>,
                },
              )}
            </p>
          </>
        )}

        {(mode === "email" || mode === "email-code") &&
          (link && mode === "email" ? (
            link.otpId && !linkFailed ? (
              <div className="space-y-4">
                <h1 id="sign-in-title" className="sr-only">
                  {t("Log in to Crew")}
                </h1>
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={busy}
                  onClick={confirm}
                >
                  {t("Continue to Crew")}
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <h1
                  id="sign-in-title"
                  className="text-2xl font-semibold tracking-tight"
                >
                  {t("This link no longer works")}
                </h1>
                <Button
                  variant="primary"
                  className="w-full"
                  onClick={() => {
                    setLink(undefined);
                    setLinkFailed(false);
                  }}
                >
                  {t("Send a new link")}
                </Button>
              </div>
            )
          ) : sentTo ? (
            <div className="space-y-4">
              <div>
                <h1
                  id="sign-in-title"
                  className="text-2xl font-semibold tracking-tight"
                >
                  {t("Check your inbox")}
                </h1>
                <p
                  role="status"
                  className="text-sm text-[var(--pc-text-muted)] mt-1"
                >
                  {t(
                    mode === "email-code"
                      ? "If {address} is the owner's address, enter the code from the email here within 15 minutes."
                      : "If {address} is the owner's address, a sign-in code and link are on their way. They work for 15 minutes.",
                    { address: sentTo },
                  )}
                </p>
              </div>
              {mode === "email" && (
                <p className="text-xs text-[var(--pc-text-muted)]">
                  {isStandaloneApp()
                    ? t(
                        "Enter the code from the email here. The link in the email opens your browser, not this app.",
                      )
                    : t(
                        "Enter the code from the email here, or open the link in it. Either one signs you in.",
                      )}
                </p>
              )}
              {codeSpent ? (
                <Button variant="primary" className="w-full" onClick={newCode}>
                  {t("Send a new code")}
                </Button>
              ) : (
                <form
                  key="code-form"
                  className="space-y-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    redeem(code);
                  }}
                >
                  <label className="block space-y-1.5 text-sm font-medium">
                    <span>{t("Code from the email")}</span>
                    <input
                      className="pc-input text-center tracking-[0.25em] font-mono text-base"
                      required
                      autoFocus
                      name="code"
                      type="text"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={codeLength}
                      readOnly={busy}
                      value={code}
                      onChange={(event) => enterCode(event.target.value)}
                      onPaste={pasteCode}
                    />
                  </label>
                  <Button
                    variant="primary"
                    type="submit"
                    disabled={busy}
                    className="w-full"
                  >
                    {t("Sign in")}
                  </Button>
                </form>
              )}
              <button
                type="button"
                className="text-xs underline text-[var(--pc-text-muted)] hover:text-[var(--pc-text)] bg-transparent border-0 p-0 cursor-pointer"
                onClick={newCode}
              >
                {t("Use a different email")}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <h1
                  id="sign-in-title"
                  className="text-2xl font-semibold tracking-tight"
                >
                  {t("Log in to Crew")}
                </h1>
                <p className="text-sm text-[var(--pc-text-muted)] mt-1">
                  {t("Access your PocketContext Crew workspace.")}
                </p>
              </div>
              {dropSignIn && (
                <div className="space-y-2">
                  <a
                    className="pc-btn pc-btn--primary w-full"
                    href="/api/drop/sign-in"
                    onClick={rememberDropReturn}
                  >
                    {t("Sign in with Drop")}
                  </a>
                  <p className="text-xs text-center text-[var(--pc-text-muted)]">
                    {t("Or sign in by email")}
                  </p>
                </div>
              )}
              <form key="email-form" className="space-y-3" onSubmit={email}>
                <label className="block space-y-1.5 text-sm font-medium">
                  <span>{t("Email")}</span>
                  <input
                    required
                    autoFocus={!dropSignIn}
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={255}
                    defaultValue={address}
                    placeholder="you@example.com"
                    className="pc-input"
                  />
                </label>
                <Button
                  variant={dropSignIn ? "secondary" : "primary"}
                  type="submit"
                  disabled={busy}
                  className="w-full"
                >
                  {t("Email me a sign-in code")}
                </Button>
              </form>
            </div>
          ))}

        {error && (
          <p
            role="alert"
            className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
          >
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
