import { useCallback, useEffect, useState } from "react";
import { pb } from "./api";

interface CustomDomainStatus {
  hostname: string;
  manage_url?: string;
}

function ExternalArrow() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ display: "inline-block", verticalAlign: "-0.15em", marginLeft: "4px" }}>
      <path d="M5 11 11 5M6 5h5v5" />
    </svg>
  );
}

export default function CustomDomainSettings() {
  const [status, setStatus] = useState<CustomDomainStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await pb.send<CustomDomainStatus>("/api/crew/read", {
        method: "POST",
        body: { collection: "custom_domain" },
      });
      setStatus(res);
    } catch {
      // ignore transient restarts
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refresh]);

  if (loading) {
    return (
      <section aria-labelledby="crew-settings-custom-domain">
        <h2 id="crew-settings-custom-domain">Custom domain</h2>
        <p className="muted">Loading custom domain status…</p>
      </section>
    );
  }

  const host = status?.hostname || "";
  const manageUrl = status?.manage_url || "";

  return (
    <section aria-labelledby="crew-settings-custom-domain" style={{ display: "grid", gap: "0.75rem" }}>
      <h2 id="crew-settings-custom-domain">Custom domain</h2>
      {host ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
          <div>
            <a href={`https://${host}`} target="_blank" rel="noopener noreferrer">
              <code>https://{host}</code>
            </a>
            <p className="muted" style={{ margin: "0.25rem 0 0" }}>
              Configured and billed in your PocketContext Drop workspace settings.
            </p>
          </div>
          {manageUrl && (
            <a href={manageUrl} target="_blank" rel="noopener noreferrer" className="btn">
              Manage in Drop
              <ExternalArrow />
            </a>
          )}
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
          <p className="muted" style={{ margin: 0 }}>
            No custom domain connected. DNS verification, HTTPS certificates, and billing are managed in PocketContext Drop.
          </p>
          {manageUrl && (
            <a href={manageUrl} target="_blank" rel="noopener noreferrer" className="btn">
              Connect custom domain in Drop
              <ExternalArrow />
            </a>
          )}
        </div>
      )}
    </section>
  );
}
