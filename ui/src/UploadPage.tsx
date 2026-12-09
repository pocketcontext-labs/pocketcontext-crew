/**
 * The one-time upload page at `#/upload/<token>`: no sign-in, no Crew data
 * beyond the task or note title, one batch in one request. The token is read
 * from the fragment and sent only in the `X-Crew-Upload-Token` request header
 * (never in a URL); it is never stored, and the owner's session (if this
 * browser has one) is never sent.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
} from "react";
import { CheckCircle2, FileText, Trash2, Upload, XCircle } from "lucide-react";
import Brand from "./Brand";
import { t, tn } from "./i18n";
import { RelativeTime } from "./relativeTime";
import { formatBytes, looksLikeImage, screenshotName } from "./attachmentsApi";
import { Button } from "./components/ui/primitives";
import "./upload.css";

export type UploadInfo = {
  parent_kind: "task" | "note";
  title: string;
  expires_at: string;
  max_files: number;
  max_file_bytes: number;
  max_request_bytes: number;
};
export type UploadFileResult = {
  index: number;
  name: string;
  ok: boolean;
  error?: { code: string; message: string };
};
export type UploadOutcome = { added: number; results: UploadFileResult[] };

/** A refused request: `retryAfter` (seconds) on 429/503, `results` on 400. */
export class UploadLinkError extends Error {
  status: number;
  retryAfter: number;
  results: UploadFileResult[];
  constructor(
    message: string,
    status = 0,
    retryAfter = 0,
    results: UploadFileResult[] = [],
  ) {
    super(message);
    this.name = "UploadLinkError";
    this.status = status;
    this.retryAfter = retryAfter;
    this.results = results;
  }
}

const retryAfterOf = (value: string | null) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : 0;
};

export const TOKEN_HEADER = "X-Crew-Upload-Token";

/** One object, so tests can replace either call. */
export const uploadLinkApi = {
  async info(token: string): Promise<UploadInfo> {
    let response: Response;
    try {
      response = await fetch("/api/crew/upload-link/info", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          [TOKEN_HEADER]: token,
        },
        body: "{}",
      });
    } catch {
      throw new UploadLinkError("Network error");
    }
    let body: Record<string, unknown> = {};
    try {
      body = await response.json();
    } catch {
      /* Not JSON. */
    }
    if (!response.ok)
      throw new UploadLinkError(
        typeof body.message === "string" ? body.message : "",
        response.status,
        retryAfterOf(response.headers.get("Retry-After")),
      );
    return body as unknown as UploadInfo;
  },
  send(
    token: string,
    files: File[],
    onProgress?: (loaded: number, total: number) => void,
  ): Promise<UploadOutcome> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      for (const file of files) form.append("files", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/crew/upload-link/upload");
      xhr.withCredentials = false;
      xhr.responseType = "text";
      xhr.setRequestHeader("Accept", "application/json");
      xhr.setRequestHeader(TOKEN_HEADER, token);
      if (onProgress)
        xhr.upload.onprogress = (e) =>
          onProgress(e.loaded, e.lengthComputable ? e.total : 0);
      xhr.onerror = () => reject(new UploadLinkError("Network error"));
      xhr.onabort = () => reject(new UploadLinkError("Network error"));
      xhr.onload = () => {
        let body: Record<string, unknown> = {};
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch {
          /* Non-JSON error page. */
        }
        const results = Array.isArray(body.results)
          ? (body.results as UploadFileResult[])
          : [];
        if (xhr.status >= 200 && xhr.status < 300)
          return resolve({ added: Number(body.added) || 0, results });
        reject(
          new UploadLinkError(
            typeof body.message === "string" ? body.message : "",
            xhr.status,
            retryAfterOf(xhr.getResponseHeader("Retry-After")),
            results,
          ),
        );
      };
      xhr.send(form);
    });
  },
};

type Staged = { key: number; file: File; preview: string };
type Phase =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "sending"; loaded: number; total: number }
  | { kind: "done"; outcome: UploadOutcome; names: string[] }
  | { kind: "gone"; maybeSent: boolean };

export const goneMessage =
  "This link has expired or was already used. Ask for a new one.";

const fileCount = (n: number) => tn(n, "{n} file", "{n} files");
let nextKey = 1;

function withTitle(text: string, title: ReactNode) {
  const [before, after = ""] = text.split("{title}");
  return (
    <>
      {before}
      {title}
      {after}
    </>
  );
}

export default function UploadPage({ token }: { token: string }) {
  const [info, setInfo] = useState<UploadInfo | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [staged, setStaged] = useState<Staged[]>([]);
  const [error, setError] = useState("");
  const [failures, setFailures] = useState<UploadFileResult[]>([]);
  const [wait, setWait] = useState(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [dragging, setDragging] = useState(false);
  const networkFailed = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const stagedRef = useRef(staged);
  stagedRef.current = staged;

  useEffect(
    () => () => {
      for (const s of stagedRef.current)
        if (s.preview) URL.revokeObjectURL(s.preview);
    },
    [],
  );

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setPhase({ kind: "gone", maybeSent: false });
      return;
    }
    setError("");
    uploadLinkApi.info(token).then(
      (value) => {
        if (!active) return;
        setInfo(value);
        setPhase({ kind: "ready" });
      },
      (e: UploadLinkError) => {
        if (!active) return;
        if (e.status === 404 || e.status === 410)
          return setPhase({ kind: "gone", maybeSent: false });
        if (e.status === 429) setWait(e.retryAfter || 5);
        setError(
          e.status === 429
            ? t("Too many upload requests right now.")
            : t(
                "Could not open this upload link. Check your connection and try again.",
              ),
        );
      },
    );
    return () => {
      active = false;
    };
  }, [token, loadAttempt]);

  const add = useCallback((files: File[]) => {
    if (!files.length) return;
    setFailures([]);
    setError("");
    setStaged((current) => {
      const taken = current.map((s) => s.file.name);
      const added = files.map((original) => {
        let file = original;
        if (!original.name || /^image\.\w+$/.test(original.name)) {
          const name = screenshotName(taken, original.type || "image/png");
          taken.push(name);
          file = new File([original], name, { type: original.type });
        }
        return {
          key: nextKey++,
          file,
          preview: looksLikeImage(file) ? URL.createObjectURL(file) : "",
        };
      });
      return [...current, ...added];
    });
  }, []);

  const open = phase.kind === "ready";
  useEffect(() => {
    if (!open) return;
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      add(files);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [open, add]);

  const remove = (key: number) =>
    setStaged((current) => {
      setFailures([]);
      const gone = current.find((s) => s.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return current.filter((s) => s.key !== key);
    });

  const clearStaged = () => {
    for (const s of stagedRef.current)
      if (s.preview) URL.revokeObjectURL(s.preview);
    setStaged([]);
  };

  const choose = (e: ChangeEvent<HTMLInputElement>) => {
    add([...(e.target.files ?? [])]);
    e.target.value = "";
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (open) add([...(e.dataTransfer?.files ?? [])]);
  };

  const total = staged.reduce((sum, s) => sum + s.file.size, 0);
  const fileProblem = (file: File) =>
    !info
      ? ""
      : file.size === 0
        ? t("Empty file")
        : file.size > info.max_file_bytes
          ? t("Larger than {size}", { size: formatBytes(info.max_file_bytes) })
          : "";
  const problems: string[] = [];
  if (info) {
    if (staged.length > info.max_files)
      problems.push(
        t("This link takes at most {max}. Remove {over}.", {
          max: fileCount(info.max_files),
          over: fileCount(staged.length - info.max_files),
        }),
      );
    if (staged.some((s) => fileProblem(s.file)))
      problems.push(t("Remove the files marked below before sending."));
    if (total > info.max_request_bytes)
      problems.push(
        t(
          "All files together must be at most {size}. Remove some files to send fewer at once.",
          { size: formatBytes(info.max_request_bytes) },
        ),
      );
  }
  const canSend = open && staged.length > 0 && !problems.length && wait === 0;

  const send = async () => {
    if (!canSend) return;
    const files = staged.map((s) => s.file);
    setError("");
    setFailures([]);
    setPhase({ kind: "sending", loaded: 0, total: 0 });
    try {
      const outcome = await uploadLinkApi.send(token, files, (loaded, all) =>
        setPhase({ kind: "sending", loaded, total: all }),
      );
      clearStaged();
      setPhase({ kind: "done", outcome, names: files.map((f) => f.name) });
    } catch (raw) {
      const e =
        raw instanceof UploadLinkError
          ? raw
          : new UploadLinkError("Network error");
      if (e.status === 404 || e.status === 410) {
        clearStaged();
        setPhase({ kind: "gone", maybeSent: networkFailed.current });
        return;
      }
      setPhase({ kind: "ready" });
      if (e.status === 0) {
        networkFailed.current = true;
        setError(
          t(
            "Network error: the files may not have arrived. Check your connection and send again.",
          ),
        );
      } else if (e.status === 429) {
        setWait(e.retryAfter || 5);
        setError(t("Too many upload requests right now."));
      } else if (e.status === 503) {
        setWait(e.retryAfter || 5);
        setError(t("Another upload is in progress right now."));
      } else if (e.status === 413) {
        setError(t("These files are too large to send together. Remove some."));
      } else if (e.results.length) {
        setFailures(e.results.filter((r) => !r.ok));
        setError(
          t("No file was added. Fix or remove the files below and send again."),
        );
      } else {
        setError(
          e.message ||
            t("The upload failed (HTTP {status}).", { status: e.status }),
        );
      }
    }
  };

  const kind = info?.parent_kind === "note" ? "note" : "task";
  const failureFor = (index: number) =>
    failures.find((f) => f.index === index)?.error?.message;

  return (
    <main
      className={`min-h-dvh grid place-items-center p-6 bg-[var(--pc-bg)] text-[var(--pc-text)] transition-colors ${
        dragging ? "bg-[var(--pc-accent-soft)]" : ""
      }`}
      onDragOver={(e) => {
        if (!open) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={drop}
    >
      <section
        className="pc-card w-full max-w-[520px] p-6 sm:p-7 space-y-5"
        aria-labelledby="upload-title"
      >
        <Brand />

        {phase.kind === "loading" && !error && (
          <p role="status" className="text-sm text-[var(--pc-text-muted)]">
            {t("Opening the upload link…")}
          </p>
        )}

        {phase.kind === "loading" && error && (
          <div className="space-y-4">
            <h1 id="upload-title" className="text-xl font-semibold tracking-tight">
              {t("Add screenshots")}
            </h1>
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
            >
              {error}
              {wait > 0 && ` ${t("Try again in {n} seconds.", { n: wait })}`}
            </p>
            <Button
              variant="primary"
              className="w-full"
              disabled={wait > 0}
              onClick={() => setLoadAttempt((n) => n + 1)}
            >
              {t("Try again")}
            </Button>
          </div>
        )}

        {phase.kind === "gone" && (
          <div className="space-y-3">
            <h1 id="upload-title" className="text-xl font-semibold tracking-tight">
              {t("Upload link unavailable")}
            </h1>
            <p
              role="alert"
              className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
            >
              {t(
                "This link has expired or was already used. Ask for a new one.",
              )}
            </p>
            {phase.maybeSent && (
              <p className="text-sm text-[var(--pc-text-muted)]">
                {t(
                  "If your earlier send finished before the connection dropped, its files were added. Ask the person who shared the link to check.",
                )}
              </p>
            )}
          </div>
        )}

        {phase.kind === "done" && info && (
          <div className="space-y-4">
            <h1 id="upload-title" className="text-xl font-semibold tracking-tight">
              {phase.outcome.added === phase.names.length
                ? t("Done")
                : t("Partly done")}
            </h1>
            <p role="status" className="text-sm text-[var(--pc-text)]">
              {withTitle(
                kind === "note"
                  ? t("{files} added to the note {title}.", {
                      files: fileCount(phase.outcome.added),
                    })
                  : t("{files} added to the task {title}.", {
                      files: fileCount(phase.outcome.added),
                    }),
                <strong>{info.title}</strong>,
              )}
            </p>
            <ul
              className="divide-y divide-[var(--pc-border)] rounded-lg border border-[var(--pc-border)]"
              aria-label={t("Upload results")}
            >
              {phase.names.map((name, i) => {
                const result = phase.outcome.results.find(
                  (r) => r.index === i + 1,
                );
                const ok = result ? result.ok : false;
                return (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-sm"
                  >
                    <span className="truncate font-medium">{name}</span>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${
                        ok
                          ? "text-[var(--pc-accent)]"
                          : "text-[var(--pc-danger)]"
                      }`}
                    >
                      {ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      {ok
                        ? t("Saved")
                        : result?.error?.message || t("Not added")}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-[var(--pc-text-muted)]">
              {t("This link is now used. You can close this page.")}
            </p>
          </div>
        )}

        {(phase.kind === "ready" || phase.kind === "sending") && info && (
          <div className="space-y-4">
            <div>
              <h1 id="upload-title" className="text-xl font-semibold tracking-tight">
                {t("Add screenshots to:")}{" "}
                <span className="text-[var(--pc-accent)]">{info.title}</span>
              </h1>
              <p className="text-xs text-[var(--pc-text-muted)] mt-1 leading-relaxed">
                {kind === "note" ? t("Note") : t("Task")} ·{" "}
                <RelativeTime value={info.expires_at} prefix={t("expires ")} />
                <br />
                {t(
                  "Up to {files}, {each} each, {total} in total. Any file type.",
                  {
                    files: fileCount(info.max_files),
                    each: formatBytes(info.max_file_bytes),
                    total: formatBytes(info.max_request_bytes),
                  },
                )}
              </p>
            </div>

            <div className="rounded-xl border-2 border-dashed border-[var(--pc-border-strong)] bg-[var(--pc-surface-subtle)]/50 p-6 text-center space-y-2">
              <input
                ref={input}
                id="upload-input"
                type="file"
                multiple
                className="sr-only"
                onChange={choose}
                disabled={phase.kind === "sending"}
              />
              <label
                htmlFor="upload-input"
                className="pc-btn pc-btn--secondary cursor-pointer"
              >
                <Upload size={15} />
                {t("Choose photos or files")}
              </label>
              <p className="text-xs text-[var(--pc-text-muted)]">
                {t("You can also paste or drag files here.")}
              </p>
            </div>

            {staged.length > 0 && (
              <ul
                className="upload-staged space-y-2"
                aria-label={t("Files to send")}
              >
                {staged.map((s, i) => {
                  const problem =
                    fileProblem(s.file) || failureFor(i + 1) || "";
                  return (
                    <li
                      key={s.key}
                      className={`flex items-center gap-3 p-2.5 rounded-lg border ${
                        problem
                          ? "border-[var(--pc-danger)] bg-[var(--pc-danger-soft)]/50"
                          : "border-[var(--pc-border)] bg-[var(--pc-surface)]"
                      }`}
                    >
                      {s.preview ? (
                        <img
                          src={s.preview}
                          alt=""
                          width="44"
                          height="44"
                          className="w-11 h-11 rounded-md object-cover shrink-0 border border-[var(--pc-border)]"
                        />
                      ) : (
                        <span
                          className="w-11 h-11 rounded-md bg-[var(--pc-surface-subtle)] text-[var(--pc-text-muted)] grid place-items-center shrink-0"
                          aria-hidden="true"
                        >
                          <FileText size={18} />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">
                          {s.file.name}
                        </div>
                        <div className="text-xs text-[var(--pc-text-muted)]">
                          {formatBytes(s.file.size)}
                          {problem && (
                            <span className="text-[var(--pc-danger)] font-medium">
                              {" "}
                              · {problem}
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("Remove {name}", { name: s.file.name })}
                        disabled={phase.kind === "sending"}
                        onClick={() => remove(s.key)}
                      >
                        <Trash2 size={14} />
                        {t("Remove")}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}

            {staged.length > 0 && (
              <p className="text-xs text-[var(--pc-text-muted)] tabular-nums">
                {t("{files}, {size}", {
                  files: fileCount(staged.length),
                  size: formatBytes(total),
                })}
              </p>
            )}

            {problems.map((p) => (
              <p
                key={p}
                role="alert"
                className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
              >
                {p}
              </p>
            ))}
            {error && (
              <p
                role="alert"
                className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
              >
                {error}
                {wait > 0 && ` ${t("Try again in {n} seconds.", { n: wait })}`}
              </p>
            )}

            {phase.kind === "sending" && (
              <div className="space-y-1.5" role="status">
                <progress
                  aria-label={t("Upload progress")}
                  max={phase.total || 1}
                  value={phase.total ? phase.loaded : undefined}
                  className="w-full h-2 rounded-full overflow-hidden accent-[var(--pc-accent)]"
                />
                <span className="text-xs text-[var(--pc-text-muted)]">
                  {phase.total
                    ? t("Sending {percent}%", {
                        percent: Math.round((phase.loaded / phase.total) * 100),
                      })
                    : t("Sending…")}
                </span>
              </div>
            )}

            <Button
              variant="primary"
              className="w-full"
              disabled={!canSend}
              onClick={() => void send()}
            >
              {phase.kind === "sending"
                ? t("Sending…")
                : staged.length
                  ? t("Send {files}", { files: fileCount(staged.length) })
                  : t("Send")}
            </Button>

            <p className="text-xs text-[var(--pc-text-muted)] leading-relaxed">
              {kind === "note"
                ? t(
                    "The link works for one send. Files are added to this note only; nothing else in Crew is visible here.",
                  )
                : t(
                    "The link works for one send. Files are added to this task only; nothing else in Crew is visible here.",
                  )}
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
