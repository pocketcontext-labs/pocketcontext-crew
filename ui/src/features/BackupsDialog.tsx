import { useEffect, useRef, useState } from "react";
import { Download, HardDrive, RotateCcw, X } from "lucide-react";
import { pb } from "../api";
import { crewApi } from "../crewApi";
import { t } from "../i18n";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../components/ui/primitives";
import { toast } from "../components/ui/toast";

type CopyItem = {
  id: string;
  created: string;
  bytes: number;
  remote: boolean;
  available: boolean;
};
type Inventory = { copies: CopyItem[]; funded: boolean };
const copiesPath = "/api/workspace/copies";

export function BackupsDialog({
  open,
  onOpenChange,
  showWorkspaceCopies = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showWorkspaceCopies?: boolean;
}) {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState("");
  const pendingId = useRef("");

  const loadCopies = async () => {
    if (!showWorkspaceCopies) {
      setInventory(null);
      return;
    }
    try {
      const res = await pb.send<Inventory>(copiesPath, {
        method: "GET",
        cache: "no-store",
      });
      setInventory(res);
    } catch {
      setInventory(null);
    }
  };

  useEffect(() => {
    if (open) {
      setConfirmRestoreId("");
      void loadCopies();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, showWorkspaceCopies]);

  const handleDownloadPortable = async () => {
    setBusy(true);
    try {
      const name = await crewApi.downloadPortableBackup();
      toast({ title: t("Downloaded {name}", { name }) });
    } catch (e) {
      toast({
        title: t("Could not download backup."),
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCopy = async () => {
    setBusy(true);
    try {
      pendingId.current ||= crypto.randomUUID().replaceAll("-", "");
      await pb.send(copiesPath, {
        method: "POST",
        body: { id: pendingId.current },
      });
      pendingId.current = "";
      await loadCopies();
      toast({ title: "Recovery copy saved and verified." });
    } catch (e) {
      toast({
        title: "Copy could not be confirmed",
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreCopy = async (id: string) => {
    setBusy(true);
    try {
      await pb.send(`${copiesPath}/restore`, {
        method: "POST",
        body: { id, confirm: id },
      });
      toast({
        title: "Restore accepted",
        description: "This workspace is restarting. Sign in again shortly.",
      });
      setConfirmRestoreId("");
    } catch (e) {
      toast({
        title: "Restore failed",
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="pc-dialog-backdrop" />
      <DialogContent className="pc-dialog-content space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <DialogTitle className="text-lg font-semibold">
              {t("Backup")}
            </DialogTitle>
            <DialogDescription className="text-xs text-[var(--pc-text-muted)] mt-0.5">
              Download a full portable copy of your tasks, notes, approvals, and attachments anytime.
            </DialogDescription>
          </div>
          <DialogClose
            className="pc-btn pc-btn--ghost pc-btn--icon"
            aria-label={t("Close")}
          >
            <X size={16} />
          </DialogClose>
        </div>

        <div className="pc-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[var(--pc-surface-subtle)]/50">
          <div className="min-w-0">
            <div className="text-sm font-medium">
              {t("Download portable backup (.zip)")}
            </div>
            <div className="text-xs text-[var(--pc-text-muted)]">
              Save a full copy on your computer or move your Crew workspace to another host.
            </div>
          </div>
          <Button
            variant="primary"
            size="sm"
            className="self-start sm:self-auto"
            disabled={busy}
            onClick={() => void handleDownloadPortable()}
          >
            <Download size={14} />
            {busy ? t("Preparing backup…") : "Download backup"}
          </Button>
        </div>

        {showWorkspaceCopies && inventory !== null && (
          <div className="space-y-3 pt-2 border-t border-[var(--pc-border)]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium flex items-center gap-1.5">
                <HardDrive size={15} />
                Saved recovery copies
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void handleCreateCopy()}
              >
                Create verified copy
              </Button>
            </div>
            <p className="text-xs text-[var(--pc-text-muted)]">
              {inventory.funded
                ? "New copies include records and attachments on this volume and in funded remote storage."
                : "New copies stay on this volume. A local-only copy cannot recover a lost host."}
            </p>
            {inventory.copies.length === 0 ? (
              <p className="text-xs text-[var(--pc-text-muted)]">
                No copies saved yet.
              </p>
            ) : (
              <ul className="space-y-2 max-h-52 overflow-y-auto">
                {inventory.copies.map((c) => (
                  <li
                    key={c.id}
                    className="p-2.5 rounded-lg border border-[var(--pc-border)] space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium truncate">
                          {new Date(c.created).toLocaleString()}
                        </div>
                        <div className="text-[var(--pc-text-muted)]">
                          {!c.available
                            ? "Unavailable here"
                            : c.remote
                              ? "Funded backup"
                              : "Local only"}{" "}
                          · {Math.ceil(c.bytes / 1024)} KiB
                        </div>
                      </div>
                      {confirmRestoreId === c.id ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleRestoreCopy(c.id)}
                          >
                            Replace
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmRestoreId("")}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy || !c.available}
                          onClick={() => setConfirmRestoreId(c.id)}
                        >
                          <RotateCcw size={13} />
                          Restore
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
