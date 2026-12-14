import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Globe, LifeBuoy } from "lucide-react";
import { pb } from "./api";

interface CustomDomainStatus {
  hostname: string;
  manage_url?: string;
  support_url?: string;
}

export default function CustomDomainSettings() {
  const [status, setStatus] = useState<CustomDomainStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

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

  const host = status?.hostname || "";
  const manageUrl = status?.manage_url || "";
  const supportUrl = status?.support_url || "";

  const copyHost = async () => {
    if (!host) return;
    try {
      await navigator.clipboard.writeText(`https://${host}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  if (loading) {
    return (
      <section
        className="pc-card p-4 sm:p-6 space-y-2"
        aria-labelledby="crew-settings-custom-domain"
      >
        <div className="flex items-center gap-2">
          <Globe size={16} className="text-[var(--pc-accent)] shrink-0" />
          <h2 id="crew-settings-custom-domain" className="text-base font-semibold m-0">
            Custom domain
          </h2>
        </div>
        <p className="text-sm text-[var(--pc-text-muted)] m-0">
          Loading custom domain status…
        </p>
      </section>
    );
  }

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-labelledby="crew-settings-custom-domain"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Globe size={16} className="text-[var(--pc-accent)] shrink-0" />
            <h2 id="crew-settings-custom-domain" className="text-base font-semibold m-0">
              Custom domain
            </h2>
            {host ? (
              <span className="pc-chip pc-chip--published">Live</span>
            ) : (
              <span className="pc-chip pc-chip--draft">Not connected</span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
            DNS verification, HTTPS certificates, and billing are managed in PocketContext Drop.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {supportUrl && (
            <a
              href={supportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pc-btn pc-btn--ghost pc-btn--sm"
            >
              <LifeBuoy size={13} />
              Help &amp; Report a bug
              <ExternalLink size={12} />
            </a>
          )}
          {host && manageUrl && (
            <a
              href={manageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pc-btn pc-btn--secondary pc-btn--sm"
            >
              Manage in Drop
              <ExternalLink size={13} />
            </a>
          )}
        </div>
      </div>

      {host ? (
        <div className="rounded-lg border border-[var(--pc-border)] bg-[var(--pc-surface-subtle)] px-3.5 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <a
              href={`https://${host}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-sm font-semibold text-[var(--pc-text)] hover:underline break-all"
            >
              https://{host}
            </a>
            <div className="text-xs text-[var(--pc-text-muted)] mt-0.5">
              Configured and billed in your PocketContext Drop workspace settings.
            </div>
          </div>
          <button
            type="button"
            onClick={() => void copyHost()}
            className="pc-btn pc-btn--secondary pc-btn--sm"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-[var(--pc-border-strong)] px-4 py-3.5 flex items-center justify-between gap-4 flex-wrap">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-medium text-[var(--pc-text)]">
              No custom domain connected
            </div>
            <div className="text-xs text-[var(--pc-text-muted)]">
              Connect your own domain in Drop. This page updates automatically when you return.
            </div>
          </div>
          {manageUrl && (
            <a
              href={manageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pc-btn pc-btn--primary pc-btn--sm"
            >
              Connect custom domain in Drop
              <ExternalLink size={13} />
            </a>
          )}
        </div>
      )}
    </section>
  );
}
