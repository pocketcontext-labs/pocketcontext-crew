import { useEffect, useState } from "react";
import Login, { readEmailLoginLink, takeDropReturn } from "./Login";
import Brand from "./Brand";
import { api, pb, sessionGeneration } from "./api";
import CrewWorkspace from "./CrewWorkspace";
import {
  browserNavigation,
  isSigninHash,
  oauthTargetFromHash,
  takeLoginReturn,
  uploadTokenFromHash,
} from "./itemLink";
import UploadPage from "./UploadPage";
import { t, useLanguage } from "./i18n";
import { useColorScheme } from "./theme";
import { Button } from "./components/ui/primitives";
import { AppToastRegion } from "./components/ui/toast";

const currentSigninHash = () =>
  isSigninHash(location.hash) ? location.hash : "";

function SigninStatus({ onRetry }: { onRetry?: () => void }) {
  return (
    <main className="min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)]">
      <section className="pc-card w-full max-w-[410px] p-7 space-y-4">
        <Brand />
        {onRetry ? (
          <>
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
            >
              {t("Unable to check your sign-in. Please try again.")}
            </p>
            <Button variant="primary" className="w-full" onClick={onRetry}>
              {t("Try again")}
            </Button>
          </>
        ) : (
          <p role="status" className="text-sm text-[var(--pc-text-muted)]">
            {t("Returning to the connection request…")}
          </p>
        )}
      </section>
    </main>
  );
}

/**
 * A one-time upload link (`#/upload/<token>`) renders before the sign-in gate:
 * no session is needed or used, none of the sign-in effects run, and the
 * token is never stored. Every other address goes through Reader.
 */
export default function App() {
  useLanguage();
  useColorScheme();
  const [upload, setUpload] = useState(() =>
    uploadTokenFromHash(location.hash),
  );
  useEffect(() => {
    const receive = () => setUpload(uploadTokenFromHash(location.hash));
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);
  if (upload !== null) {
    return <UploadPage key={upload} token={upload} />;
  }
  return <Reader />;
}

function Reader() {
  const [emailLink, setEmailLink] = useState(readEmailLoginLink),
    [session, setSession] = useState(sessionGeneration),
    [authenticated, setAuthenticated] = useState(pb.authStore.isValid),
    [signinHash, setSigninHash] = useState(currentSigninHash),
    [returning, setReturning] = useState(false),
    [checkFailed, setCheckFailed] = useState(false),
    [checkAttempt, setCheckAttempt] = useState(0);
  const oauthTarget = signinHash ? oauthTargetFromHash(signinHash) : null;
  useEffect(() => {
    const receive = () => {
      const next = readEmailLoginLink();
      if (next) setEmailLink(next);
      setSigninHash(currentSigninHash());
    };
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);
  useEffect(() => {
    if (emailLink)
      history.replaceState(
        null,
        "",
        location.pathname + location.search + "#/login",
      );
  }, [emailLink]);
  useEffect(
    () =>
      pb.authStore.onChange(() => {
        setSession(sessionGeneration);
        setAuthenticated(pb.authStore.isValid);
      }),
    [],
  );
  useEffect(() => {
    if (!authenticated || emailLink || oauthTarget) return;
    const renew = () => {
      if (document.visibilityState === "visible")
        void api.refreshSession().catch(() => undefined);
    };
    renew();
    document.addEventListener("visibilitychange", renew);
    return () => document.removeEventListener("visibilitychange", renew);
  }, [authenticated, emailLink, oauthTarget]);
  useEffect(() => {
    if (!signinHash || oauthTarget) return;
    history.replaceState(null, "", location.pathname + location.search + "#/");
    setSigninHash("");
  }, [signinHash, oauthTarget]);
  useEffect(() => {
    if (!oauthTarget || !authenticated || emailLink) return;
    let active = true;
    setCheckFailed(false);
    api.refreshSession(true).then(
      () => {
        if (active) browserNavigation.replace(oauthTarget);
      },
      () => {
        if (active) setCheckFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [oauthTarget, authenticated, emailLink, checkAttempt]);
  useEffect(() => {
    if (!authenticated || emailLink || oauthTarget) return;
    const stripDropCallback = () => {
      if (!location.hash || location.hash.startsWith("#/")) return;
      const query = new URLSearchParams(location.hash.slice(1));
      if (!query.get("code") || !query.get("state")) return;
      history.replaceState(
        null,
        "",
        location.pathname + location.search + (takeDropReturn() || "#/"),
      );
    };
    stripDropCallback();
    window.addEventListener("hashchange", stripDropCallback);
    return () => window.removeEventListener("hashchange", stripDropCallback);
  }, [authenticated, emailLink, oauthTarget]);
  if (returning) return <SigninStatus />;
  if (emailLink)
    return (
      <Login
        key={emailLink.otpId}
        emailLink={emailLink}
        onEmailComplete={() => {
          const target = takeLoginReturn();
          const oauth = target && oauthTargetFromHash(target);
          if (oauth) {
            setReturning(true);
            browserNavigation.replace(oauth);
            return;
          }
          history.replaceState(null, "", location.pathname + (target ?? "#/"));
          setEmailLink(null);
        }}
      />
    );
  if (oauthTarget && authenticated)
    return (
      <SigninStatus
        onRetry={
          checkFailed ? () => setCheckAttempt((value) => value + 1) : undefined
        }
      />
    );
  return authenticated ? (
    <>
      <CrewWorkspace key={session} />
      <AppToastRegion />
    </>
  ) : (
    <Login />
  );
}
