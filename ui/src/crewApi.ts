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
/** What `read session` returns for one agent started manually. */
export type AgentSession = {
  agent: { id: string; name: string; kind: string };
  /** A short prompt to paste into a new Codex or Claude Code session. */
  prompt: string;
  /** The full session instructions, Markdown: the body, then the agent brief. */
  instructions: string;
  lease_hours: number;
  /** Optional editable coding workflow, supplied separately from the saved instructions and brief. */
  general_template?: string;
  coding_template?: string;
  /** The editable instructions body of the current revision. */
  body: string;
  /** The current revision; 0 while the built-in default was never changed. */
  revision: number;
  /** Whether the body is Crew's built-in default. */
  is_default: boolean;
  edited_by: string;
  edited_at: string;
  /** A prompt for an agent conversation that rewrites the instructions. */
  rewrite_prompt: string;
};
export type ArtifactLink = {
  id: string;
  token: string;
  link_path: string;
  link: string;
};
/** What a session.update writes: new text, an earlier revision or the default. */
export type SessionChange =
  | { instructions: string }
  | { restore_revision: number }
  | { restore_default: true };
export type ConnectedApp = { id: string; name: string; created: number };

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
  /**
   * The session prompt for one agent started manually (id or name). This read
   * answers with one object rather than a page of items.
   */
  async session(agent: string): Promise<AgentSession> {
    const response = await sendWithRetry<Partial<AgentSession> & { items?: unknown }>(
      "/api/crew/read",
      { method: "POST", body: { collection: "session", agent } },
      true,
    );
    const session = (
      Array.isArray(response?.items) && response.items.length === 1
        ? response.items[0]
        : response
    ) as Partial<AgentSession> | undefined;
    return parseSession(session, agent);
  },
  /**
   * Saves session instructions as a new revision. `revision` is the one the
   * owner saw; a newer one answers 409.
   */
  async updateSession(
    agent: string,
    revision: number,
    change: SessionChange,
    reason = "",
  ): Promise<AgentSession> {
    const response = await pb.send<Partial<AgentSession>>("/api/crew/write", {
      method: "POST",
      body: {
        action: "session.update",
        data: { agent, ...change },
        expected_revision: revision,
        reason,
      },
    });
    return parseSession(response, agent);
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
};
function parseSession(
  session: Partial<AgentSession> | undefined,
  agent: string,
): AgentSession {
  if (typeof session?.prompt !== "string" || !session.prompt.trim())
    throw new Error("No session prompt was returned.");
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const instructions = text(session.instructions);
  return {
    agent: session.agent ?? { id: agent, name: "", kind: "external" },
    prompt: session.prompt,
    instructions,
    lease_hours: Number(session.lease_hours) || 0,
    body: typeof session.body === "string" ? session.body : instructions,
    revision: Number(session.revision) || 0,
    is_default: session.is_default !== false,
    edited_by: text(session.edited_by),
    edited_at: text(session.edited_at),
    rewrite_prompt: text(session.rewrite_prompt),
    general_template: session.general_template,
    coding_template: text(session.coding_template),
  };
}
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
