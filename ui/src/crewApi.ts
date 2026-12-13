import { pb } from "./api";
import type { Reference } from "./references";
export type Row = {
  id: string;
  revision: number;
  archived?: boolean;
  [key: string]: unknown;
};
export const val = (row: Row | undefined, key: string) =>
  String(row?.[key] ?? "");
export function list(row: Row | undefined, key: string): string[] {
  const raw = row?.[key];
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {}
  }
  return [];
}
export type ServerVersion = { version: string; commit: string; localOnly?: boolean; workspaceCopies?: boolean };
export type Connection = { kind: "mcp"; url: string } | { kind: "local" };
export type ConnectionState =
  | Connection
  | { kind: "checking" }
  | { kind: "unknown" };
export type ArtifactLink = {
  id: string;
  token: string;
  link_path: string;
  link: string;
};
export type ConnectedApp = { id: string; name: string; created: number };
export type WakeStatus = {
  mode: "direct" | "drop";
  configured: boolean;
  subscribers_total: number;
  wildcard_subscribers: number;
  connected_topics: string[];
};

function retryDelayMs(error: unknown, attempt: number): number {
  const raw =
    error &&
    typeof error === "object" &&
    "response" in error &&
    (error as { response?: { headers?: { get?: (name: string) => string | null } } }).response?.headers?.get?.("Retry-After");
  if (raw) {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(3000, Math.max(250, Math.round(seconds * 1000)));
    }
  }
  return Math.min(3000, 350 * 2 ** attempt);
}

function transientStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

async function sendWithRetry<T>(
  path: string,
  options: Record<string, unknown>,
  allow502: boolean,
): Promise<T> {
  const maxRetries = 3;
  for (let attempt = 0; ; attempt++) {
    try {
      return await pb.send<T>(path, options);
    } catch (error) {
      const status = transientStatus(error);
      const retryable =
        status === 503 || (allow502 && (status === 502 || status === 504));
      if (!retryable || attempt >= maxRetries) throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs(error, attempt)),
      );
    }
  }
}

async function connectionsRequest<T>(body?: { id: string }): Promise<T> {
  const response = await fetch("/oauth/connections", {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${pb.authStore.token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error("Connected apps are unavailable.");
  return response.json() as Promise<T>;
}
export const crewApi = {
  // MCP clients discover the endpoint from this same public document. The
  // server serves it only when MCP is on, and 404s it otherwise, including on a
  // domain without --mcp. Any other answer proves nothing, so it throws.
  async connectedApps(): Promise<ConnectedApp[]> {
    const { connections } = await connectionsRequest<{
      connections: ConnectedApp[];
    }>();
    return connections;
  },
  async revokeConnectedApp(id: string): Promise<void> {
    await connectionsRequest({ id });
  },
  async connection(): Promise<Connection> {
    const response = await fetch("/.well-known/oauth-protected-resource", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (response.status === 404) return { kind: "local" };
    if (!response.ok) throw new Error("Connection details unavailable");
    const { resource } = (await response.json()) as { resource?: unknown };
    if (typeof resource !== "string")
      throw new Error("Connection details unavailable");
    const url = new URL(resource);
    if (url.protocol !== "https:" || url.pathname !== "/mcp")
      throw new Error("Connection details unavailable");
    return { kind: "mcp", url: resource };
  },
  async serverVersion(): Promise<ServerVersion> {
    const result = await pb.send<Partial<ServerVersion>>(
      "/api/bundle/version",
      {
        method: "GET",
        cache: "no-store",
      },
    );
    if (typeof result.version !== "string" || !result.version.trim())
      throw new Error("Server version unavailable");
    return {
      version: result.version,
      ...(result.workspaceCopies === true ? { workspaceCopies: true } : {}),
      ...(result.localOnly === true ? { localOnly: true } : {}),
      commit: typeof result.commit === "string" ? result.commit : "",
    };
  },
  async read(
    collection: string,
    filters: Record<string, unknown> = {},
  ): Promise<Row[]> {
    const rows: Row[] = [];
    let offset = 0;
    for (;;) {
      const response = await sendWithRetry<{
        items: Row[];
        has_more?: boolean;
        next_offset?: number;
      }>(
        "/api/crew/read",
        {
          method: "POST",
          body: { collection, ...filters, offset },
        },
        true,
      );
      rows.push(...response.items);
      if (!response.has_more) return rows;
      if (response.next_offset === undefined || response.next_offset <= offset)
        throw new Error("Could not continue loading records.");
      offset = response.next_offset;
    }
  },
  /**
   * Titles and reader paths for record ids written in prose (0.29.0): one
   * request for up to 100 ids; ids that name nothing readable are left out.
   */
  async references(ids: string[]): Promise<Reference[]> {
    const response = await sendWithRetry<{ items?: unknown }>(
      "/api/crew/read",
      {
        method: "POST",
        body: { collection: "references", ids },
      },
      true,
    );
    const items = Array.isArray(response?.items) ? response.items : [];
    return items.filter(
      (x): x is Reference =>
        !!x &&
        typeof x === "object" &&
        typeof (x as Reference).id === "string" &&
        typeof (x as Reference).title === "string" &&
        typeof (x as Reference).path === "string" &&
        (x as Reference).path.startsWith("#/"),
    );
  },
  /** Links of published artifacts; owner-only, never reachable by MCP. */
  async artifactLinks(): Promise<ArtifactLink[]> {
    const response = await sendWithRetry<{ items?: ArtifactLink[] }>(
      "/api/crew/artifact-links",
      { method: "GET", cache: "no-store" },
      true,
    );
    return Array.isArray(response?.items) ? response.items : [];
  },
  async write(
    action: string,
    data: Record<string, unknown> = {},
    row?: Row,
    reason = "",
    options: { idempotency_key?: string; expected_revision?: number } = {},
  ): Promise<Row> {
    const idempotent =
      action === "starter.setup" || Boolean(options.idempotency_key);
    return sendWithRetry(
      "/api/crew/write",
      {
        method: "POST",
        body: {
          action,
          data,
          ...(row ? { id: row.id, expected_revision: row.revision } : {}),
          reason,
          ...options,
        },
      },
      idempotent,
    );
  },
  async downloadPortableBackup(): Promise<string> {
    const token = pb.authStore.token;
    const response = await fetch("/api/crew/portable-backup", {
      method: "GET",
      cache: "no-store",
      headers: token ? { Authorization: token } : {},
    });
    if (!response.ok) {
      let message = "Could not download backup.";
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body?.message === "string" && body.message.trim()) {
          message = body.message;
        }
      } catch {
        // Keep fallback message.
      }
      throw new Error(message);
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] || "crew-backup.zip";
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
    return filename;
  },
  async wakeStatus(): Promise<WakeStatus> {
    return (await pb.send("/api/crew/wake-status", {
      method: "GET",
    })) as WakeStatus;
  },
  async wakeToken(
    rotate = false,
    topics: string[] = [],
  ): Promise<{
    token: string;
    wake_path: string;
    mode: "direct" | "drop";
    rotatable: boolean;
    topics?: string[];
    queue_id: string;
    seq: number;
    subscribers: number;
  }> {
    return (await pb.send("/api/crew/wake-token", {
      method: "POST",
      body: topics.length ? { rotate, topics } : { rotate },
    })) as {
      token: string;
      wake_path: string;
      mode: "direct" | "drop";
      rotatable: boolean;
      topics?: string[];
      queue_id: string;
      seq: number;
      subscribers: number;
    };
  },
  async wakeTest(topic = ""): Promise<{
    queue_id: string;
    seq: number;
    topic?: string;
    subscribers: number;
  }> {
    return (await pb.send("/api/crew/wake-test", {
      method: "POST",
      body: topic ? { topic } : {},
    })) as {
      queue_id: string;
      seq: number;
      topic?: string;
      subscribers: number;
    };
  },
};
export const statuses = [
  ["todo", "To do"],
  ["in_progress", "In progress"],
  ["needs_review", "Needs review"],
  ["done", "Done"],
  ["wont_do", "Won't do"],
] as const;
/** The board's four columns; the Done column also shows Won't do tasks. */
export const boardStatuses = statuses.slice(0, 4) as unknown as readonly [
  (typeof statuses)[0],
  (typeof statuses)[1],
  (typeof statuses)[2],
  (typeof statuses)[3],
];
export function lineDiff(before: string, after: string) {
  const oldLines = before.split("\n"),
    newLines = after.split("\n");
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  )
    start++;
  let oldEnd = oldLines.length,
    newEnd = newLines.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }
  // Exact ordered replacement section: linear time, retains duplicates and moves.
  return {
    removed: oldLines.slice(start, oldEnd),
    added: newLines.slice(start, newEnd),
  };
}
