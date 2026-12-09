import { useEffect, useRef, useState } from "react";
import { HardDrive, RotateCcw } from "lucide-react";
import { pb } from "./api";
import { Button } from "./components/ui/primitives";

type Copy = {
  id: string;
  created: string;
  bytes: number;
  remote: boolean;
  available: boolean;
};
type Inventory = { copies: Copy[]; funded: boolean };
const path = "/api/workspace/copies";

export default function WorkspaceCopies() {
  const [inventory, setInventory] = useState<Inventory>();
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const pendingId = useRef("");

  async function refresh() {
    const next = await pb.send<Inventory>(path, {
      method: "GET",
      cache: "no-store",
    });
    setInventory(next);
    setSelected((previous) =>
      next.copies.some((item) => item.id === previous)
        ? previous
        : next.copies.find((item) => item.available)?.id || "",
    );
  }

  useEffect(() => {
    refresh().catch(() => setMessage("Could not load recovery copies."));
  }, []);

  async function run(restore: boolean) {
    setBusy(true);
    setMessage("");
    try {
      if (restore) {
        await pb.send(path + "/restore", {
          method: "POST",
          body: { id: selected, confirm: selected },
        });
        setMessage(
          "Restore accepted. This workspace is restarting. Sign in again at this address.",
        );
        setConfirming(false);
      } else {
        pendingId.current ||= crypto.randomUUID().replaceAll("-", "");
        await pb.send(path, {
          method: "POST",
          body: { id: pendingId.current },
        });
        pendingId.current = "";
        await refresh();
        setMessage("Recovery copy saved and verified.");
      }
    } catch {
      setMessage(
        restore
          ? "Restore could not be confirmed. Reload and check this workspace before retrying."
          : "Copy could not be confirmed. Check storage and retry.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="pc-card p-4 sm:p-6 space-y-4"
      aria-labelledby="workspace-backups"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2">
            <HardDrive size={16} className="text-[var(--pc-accent)] shrink-0" />
            <h2 id="workspace-backups" className="text-base font-semibold m-0">
              Backup and restore
            </h2>
          </div>
          {inventory && (
            <p className="text-xs sm:text-sm text-[var(--pc-text-muted)] mt-1 mb-0">
              {inventory.funded
                ? "New copies include records and attachments on this volume and in funded remote storage."
                : "New copies stay on this volume. A local-only copy cannot recover a lost host."}
            </p>
          )}
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy || !inventory}
          onClick={() => void run(false)}
        >
          Create verified copy
        </Button>
      </div>

      {inventory?.copies.length ? (
        <div className="space-y-3 pt-2 border-t border-[var(--pc-border)]">
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Recovery copy</span>
            <select
              value={selected}
              disabled={busy}
              className="pc-select"
              onChange={(e) => {
                setSelected(e.target.value);
                setConfirming(false);
              }}
            >
              {inventory.copies.map((item) => (
                <option
                  disabled={!item.available}
                  key={item.id}
                  value={item.id}
                >
                  {new Date(item.created).toLocaleString()} ·{" "}
                  {!item.available
                    ? "Unavailable here"
                    : item.remote
                      ? "Funded backup"
                      : "Local only"}{" "}
                  · {Math.ceil(item.bytes / 1024)} KiB
                </option>
              ))}
            </select>
          </label>
          {confirming ? (
            <div className="rounded-lg border border-[var(--pc-danger)]/30 bg-[var(--pc-danger-soft)] p-3.5 space-y-3">
              <p className="text-xs text-[var(--pc-danger)] m-0">
                Replace the records and attachments in this workspace with the
                selected copy? Changes made since that copy will be removed.
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(true)}
                >
                  Replace workspace with this copy
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={
                busy ||
                !inventory.copies.find((item) => item.id === selected)
                  ?.available
              }
              onClick={() => setConfirming(true)}
            >
              <RotateCcw size={13} />
              Review restore
            </Button>
          )}
        </div>
      ) : null}

      {(busy || message) && (
        <p role="status" className="text-xs text-[var(--pc-text-muted)] m-0">
          {busy ? "Working…" : message}
        </p>
      )}
    </section>
  );
}
