import { dirname } from "node:path";
import { cloudAccountHeader } from "./commands/cloud";
import { type Latest, readLatest } from "./latest";
import { SCRATCH_PROJECT as SCRATCH } from "./temporary";
import type { Activity, AiTool, Session } from "./transcript";

/**
 * The two things this plugin needs from the server: a device token, and
 * somewhere to put heartbeats.
 *
 * Both endpoints are the ones the CLI already uses, deliberately. A second
 * ingest path would be a second place for the wire contract to drift, and the
 * contract is shared across three repositories as it is.
 */

export type DeviceInit = {
  device_code: string;
  user_code: string;
  verification_uri_complete: string;
  interval: number;
  expires_in: number;
};

/**
 * `client_name` is the machine, not the plugin.
 *
 * The dashboard titles each connected device with `clientName` and puts the
 * editor underneath, so every other device reads "DESKTOP-FTIR921 / VS Code".
 * Sending the plugin's own name here made this one read "claude-code-inlinr"
 * with nothing to say which machine it was — which is the one thing the title
 * is for when you have three of them.
 */
export async function startDeviceFlow(
  apiUrl: string,
  hostname: string,
  platform: string,
  editor: AiTool = "claude-code",
): Promise<DeviceInit> {
  const res = await fetch(`${apiUrl}/api/auth/device`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: hostname,
      editor,
      platform,
    }),
  });
  if (!res.ok) {
    const err = new Error(`could not start activation (HTTP ${res.status})`);
    // A rate limit or the server's own trouble is passing, and the server
    // sees its own 5xx: marked so report.ts leaves it out. Any other refusal
    // is ours to fix and stays reportable.
    if (passing(res.status)) Object.assign(err, { status: res.status });
    throw err;
  }
  return (await res.json()) as DeviceInit;
}

/** A rate limit or the server's own trouble, gone by the next try. */
export const passing = (status: number): boolean =>
  status === 429 || status >= 500;

const POLL_TIMEOUT_MS = 10_000;

export type PollResult =
  | { status: "pending" }
  | { status: "expired" }
  | { status: "denied"; error: string }
  | { status: "ok"; token: string };

export async function pollDeviceToken(
  apiUrl: string,
  deviceCode: string,
): Promise<PollResult> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/api/auth/device/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device_code: deviceCode }),
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
  } catch {
    // A network blip or a stalled answer while the person is in the
    // browser: the next poll will tell, and the deadline bounds the wait.
    return { status: "pending" };
  }

  const body = (await res.json().catch(() => ({}))) as {
    access_token?: unknown;
    error?: unknown;
  };

  if (res.ok && typeof body.access_token === "string") {
    return { status: "ok", token: body.access_token };
  }
  // `authorization_pending` is the normal answer while someone is still in
  // the browser, not a failure to report.
  if (body.error === "authorization_pending") return { status: "pending" };
  // A 5xx or a rate limit in the middle of the wait: the next poll will
  // tell. It used to end the activation while the browser was approving.
  if (passing(res.status)) return { status: "pending" };
  // The code ran out: nobody approved it in time. `invalid_grant` (no such
  // code) is not that: before the deadline it means the code was already
  // used, such as an approval whose answer was lost to a 502, and stays a
  // refusal worth reporting.
  if (body.error === "expired_token") return { status: "expired" };
  return {
    status: "denied",
    error: typeof body.error === "string" ? body.error : `HTTP ${res.status}`,
  };
}

/**
 * Edits to the same file inside one window become one beat.
 *
 * A heartbeat is a periodic pulse, not an event log. An assistant can make
 * twenty edits to one file in a minute, and twenty rows for that is storage
 * and query cost for no extra information: duration is computed from the gaps
 * between beats, and gaps of one second sum to the same time as one beat does.
 *
 * The window has to stay well under the keystroke timeout — the smallest is
 * five minutes — or coalescing would start dropping real time on the floor.
 * Two minutes is the interval editors emit at anyway, so it also makes these
 * beats look like every other plugin's.
 *
 * Line counts are summed rather than taken from one edit, so nothing is lost.
 */
export const COALESCE_WINDOW_MS = 2 * 60 * 1000;

export function coalesceEdits(edits: Session["edits"]): Session["edits"] {
  const byBucket = new Map<string, Session["edits"][number]>();

  for (const edit of edits) {
    const at = Date.parse(edit.timestamp);
    if (Number.isNaN(at)) continue;
    const bucket = Math.floor(at / COALESCE_WINDOW_MS);
    const key = `${edit.path}|${bucket}`;
    const found = byBucket.get(key);
    if (!found) {
      byBucket.set(key, { ...edit });
      continue;
    }
    found.linesAdded += edit.linesAdded;
    found.linesRemoved += edit.linesRemoved;
    found.lineChanges += edit.lineChanges;
    // The latest moment in the bucket, so the beat sits at the end of the
    // stretch of work it represents rather than at its start.
    if (at > Date.parse(found.timestamp)) found.timestamp = edit.timestamp;
  }

  return [...byBucket.values()].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp),
  );
}

/** The wire shape, snake_case, matching what the CLI and editors send. */
export type Heartbeat = {
  entity: string;
  type: "file" | "app";
  time: number;
  category: "coding" | "ai-coding";
  project_git_remote?: string;
  /** A repository with no remote: its folder's name instead. */
  project?: string;
  branch?: string;
  language?: string;
  editor: string;
  plugin: string;
  is_write?: boolean;
  lines_added?: number;
  lines_deleted?: number;
  ai_lines_added?: number;
  ai_lines_deleted?: number;
  ai_line_changes?: number;
  ai_tool: AiTool;
  ai_session?: string;
  ai_model?: string;
  ai_input_tokens?: number;
  ai_output_tokens?: number;
  ai_cache_read_tokens?: number;
  ai_cache_write_tokens?: number;
};

/**
 * The repository a directory belongs to. `remote` is empty for a repository
 * with no remote, sent by its folder's name (`project`) instead.
 */
export type Repo = {
  remote: string;
  project?: string;
  root: string;
  branch: string;
};

/** Where a beat's project comes from: the remote, else the folder's name. */
function projectOf(
  repo: Repo,
): Pick<Heartbeat, "project_git_remote" | "project"> {
  return repo.remote
    ? { project_git_remote: repo.remote }
    : { project: repo.project };
}
export type ResolveRepo = (dir: string) => Repo | null;

/**
 * A file's path from its repository's root, with `/` between folders: what
 * the VS Code extension sends, so a file edited by hand and by an assistant
 * is one file on inlinr. Never the full path, which names the home folder
 * (and so the person) on every beat.
 *
 * Git writes the root with `/` on Windows too (`C:/work/api`), where the
 * assistants write `C:\work\api\src\a.ts`, and Windows ignores case. A
 * file not under the root (a link git resolved differently) goes by its
 * name alone.
 */
export function repoPath(file: string, root: string): string {
  const f = file.replace(/\\/g, "/");
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const windows = /^[A-Za-z]:\//.test(r) || r.startsWith("//");
  const under = windows
    ? f.toLowerCase().startsWith(`${r.toLowerCase()}/`)
    : f.startsWith(`${r}/`);
  if (r && under) return f.slice(r.length + 1);
  return f.split("/").filter(Boolean).pop() ?? f;
}

/**
 * One activity beat per minute is plenty.
 *
 * Duration only needs the gaps to stay under the keystroke timeout (five
 * minutes at the lowest), and a busy turn writes dozens of lines a minute.
 */
export const ACTIVITY_WINDOW_MS = 60 * 1000;

/** How far in time a repository stood in or named carries (`toHeartbeats`). */
const NAMED_REACH_MS = 15 * 60_000;

const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/**
 * The paths a line's tools name that lie inside the folder it stands in,
 * through no hidden folder. The session's own work, not a tool it ran: a
 * Claude project's thread stands in `/home/user` above its repositories,
 * while `~/.nvm`, `~/.cargo`, `/opt/homebrew` are clones with a remote
 * that are nobody's project.
 */
export function ownPaths(a: Activity): string[] {
  if (!a.cwd || !a.paths) return [];
  const root = slashes(a.cwd);
  const windows = /^[A-Za-z]:/.test(root);
  const same = (x: string) => (windows ? x.toLowerCase() : x);
  return a.paths.filter((p) => {
    const path = slashes(p);
    if (!same(path).startsWith(`${same(root)}/`)) return false;
    return !path
      .slice(root.length + 1)
      .split("/")
      .some((part) => part.startsWith("."));
  });
}

/**
 * Turn a parsed session into heartbeats.
 *
 * Three kinds:
 *
 * - **Activity**, `type: "app"`: one per minute the session was doing
 *   anything — a prompt, a response, a tool result. These are what make the
 *   time real. With edits as the only beats, a session that read and ran
 *   things for twenty minutes before changing one line counted one beat, and
 *   one beat is no time at all.
 * - **Files**, one per file per window the assistant edited, carrying its
 *   own line attribution.
 * - **Tokens**, on the last activity beat, so a conversation's usage is not
 *   pinned to whichever file happened to be edited last.
 *
 * The project comes from where the work happened, not from where the session
 * started. An edit belongs to the repository its file is in, and activity to
 * the repository of the directory the session stood in at that moment.
 * Keying everything on the session's starting directory dropped every
 * session started in a folder holding several repositories — that folder has
 * no remote of its own.
 */
export function toHeartbeats(
  session: Session,
  resolve: ResolveRepo,
  pluginVersion: string,
  /**
   * The root of the session's repository with a remote, kept from one read
   * of its file to the next: a read covers the last minutes only, and a
   * copy edited alone in one must still go to that repository. Set here
   * when this read finds one.
   */
  memory: { home?: string } = {},
  /**
   * Where work outside any repository goes, or null to skip it: a cloud
   * session's `scratch` (sync.ts). On a machine such a folder is often the
   * parent of several repositories, and skipped.
   */
  outside: Repo | null = null,
): Heartbeat[] {
  const plugin = `claude-code-inlinr/${pluginVersion}`;
  const base = {
    editor: session.tool,
    plugin,
    ai_tool: session.tool,
    ai_session: session.id,
    ...(session.model ? { ai_model: session.model } : {}),
  };

  // A repository with no remote in a session that also works in one with
  // a remote is an agent's copy of it (a worktree copied for a ticket,
  // `kw-2202`, a `git init` in /tmp): its time goes to that repository.
  // The session's starting folder first, else the first repository with a
  // remote it stood in or edited, else the one an earlier read of the
  // session found. With none, a temporary one goes as `scratch` and any
  // other by its folder's name.
  const real = (r: Repo | null) => (r?.remote ? r : null);
  let seen: Repo | null | undefined;
  const seenHere = (): Repo | null => {
    if (seen === undefined)
      seen =
        real(session.cwd ? resolve(session.cwd) : null) ??
        session.activity
          .map((a) => real(a.cwd ? resolve(a.cwd) : null))
          .find((r) => r != null) ??
        session.edits
          .map((e) => real(resolve(dirname(e.path))))
          .find((r) => r != null) ??
        session.activity
          .flatMap(ownPaths)
          .map((p) => real(resolve(p)))
          .find((r) => r != null) ??
        null;
    return seen;
  };
  let home: Repo | null | undefined;
  const homeRepo = (): Repo | null => {
    if (home === undefined)
      home =
        seenHere() ?? real(memory.home ? resolve(memory.home) : null) ?? null;
    return home;
  };
  // The copy keeps its own root, for its files' paths, and its branch.
  const attach = (r: Repo | null): Repo | null => {
    if (!r || r.remote) return r;
    const to = homeRepo();
    return to ? { ...to, root: r.root, branch: r.branch || to.branch } : r;
  };

  const edits = coalesceEdits(session.edits).flatMap((edit) => {
    const repo =
      attach(
        resolve(dirname(edit.path)) ?? (edit.cwd ? resolve(edit.cwd) : null),
      ) ?? (outside ? (homeRepo() ?? outside) : null);
    return repo ? [{ edit, repo }] : [];
  });

  const beats: Heartbeat[] = edits.map(({ edit, repo }) => ({
    ...base,
    entity: repoPath(edit.path, repo.root),
    type: "file",
    time: Date.parse(edit.timestamp) / 1000,
    category: "coding",
    ...projectOf(repo),
    ...(repo.branch ? { branch: repo.branch } : {}),
    is_write: true,
    lines_added: edit.linesAdded,
    lines_deleted: edit.linesRemoved,
    ai_lines_added: edit.linesAdded,
    ai_lines_deleted: edit.linesRemoved,
    ai_line_changes: edit.lineChanges,
  }));

  // The repository a line's tool calls name (a file read, a folder
  // searched, a path in a command), when the session stands in no
  // repository: a Claude project's thread starts in `/home/user`, the
  // parent of every repository of the project, and often reads them by
  // their full path without changing folder. A temporary folder with no
  // repository to go to says nothing of where the session works.
  const touched = (a: Activity): Repo | null => {
    for (const p of ownPaths(a)) {
      const r = attach(resolve(p));
      if (r && (r.remote || r.project !== SCRATCH)) return r;
    }
    return null;
  };

  // Activity in a directory with no repository — the parent folder of
  // several — goes to the repository the session edited or named nearest
  // in time. Without any to go by, there is nothing to attribute it to,
  // except in a cloud session: the session's repository from an earlier
  // read, else `outside`.
  const marks: { at: number; repo: Repo; reach?: number }[] = [];
  for (const { edit, repo } of edits) {
    // A stray file in no repository says nothing of where the session is.
    if (repo !== outside) marks.push({ at: Date.parse(edit.timestamp), repo });
  }
  for (const a of session.activity) {
    const here = attach(a.cwd ? resolve(a.cwd) : null);
    const repo =
      here && (here.remote || here.project !== SCRATCH) ? here : touched(a);
    // Standing in a repository, or naming one, says where the session is
    // for a while, not for the hour after: past NAMED_REACH_MS it says
    // nothing. An edit keeps no such bound, as before.
    if (repo) marks.push({ at: Date.parse(a.at), repo, reach: NAMED_REACH_MS });
  }
  const nearest = (at: number): Repo | null => {
    let best: Repo | null = null;
    let bestGap = Number.POSITIVE_INFINITY;
    for (const m of marks) {
      const gap = Math.abs(m.at - at);
      if (m.reach !== undefined && gap > m.reach) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = m.repo;
      }
    }
    return best;
  };

  const windows = new Map<string, Heartbeat>();
  for (const a of session.activity) {
    const at = Date.parse(a.at);
    if (Number.isNaN(at)) continue;
    const repo =
      attach(a.cwd ? resolve(a.cwd) : null) ??
      touched(a) ??
      nearest(at) ??
      (outside ? (homeRepo() ?? outside) : null);
    if (!repo) continue;
    // By project: an attached copy shares its repository's minute.
    const key = `${repo.remote}|${repo.project}|${Math.floor(at / ACTIVITY_WINDOW_MS)}`;
    const found = windows.get(key);
    // The latest moment in the window, like file beats.
    if (found && found.time * 1000 >= at) continue;
    windows.set(key, {
      ...base,
      entity: session.tool,
      type: "app",
      time: at / 1000,
      category: "ai-coding",
      ...projectOf(repo),
      ...(repo.branch ? { branch: repo.branch } : {}),
    });
  }
  const activity = [...windows.values()].sort((a, b) => a.time - b.time);
  beats.push(...activity);

  const t = session.tokens;
  const anyTokens =
    t.input > 0 || t.output > 0 || t.cacheRead > 0 || t.cacheWrite > 0;
  const last = activity.at(-1);
  if (anyTokens && last) {
    last.ai_input_tokens = t.input;
    last.ai_output_tokens = t.output;
    last.ai_cache_read_tokens = t.cacheRead;
    last.ai_cache_write_tokens = t.cacheWrite;
  }

  const here = seenHere();
  if (here) memory.home = here.root;

  return beats.sort((a, b) => a.time - b.time);
}

/**
 * The beats with what the person chose not to send taken out
 * (`hide_file_names`, `hide_branch_names` in config.toml, the CLI's same
 * switches): a file keeps its extension, so the language is still known.
 */
export function hideNames(
  beats: Heartbeat[],
  hide: { hideFileNames: boolean; hideBranchNames: boolean },
): Heartbeat[] {
  if (!hide.hideFileNames && !hide.hideBranchNames) return beats;
  return beats.map((beat) => {
    const out = { ...beat };
    if (hide.hideFileNames && out.type === "file") {
      const name = out.entity.split("/").pop() ?? "";
      const dot = name.lastIndexOf(".");
      const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
      out.entity = `HIDDEN${ext}`;
    }
    if (hide.hideBranchNames) delete out.branch;
    return out;
  });
}

/** The server's own limit. Sending more is a 400, not a slow request. */
export const MAX_BATCH = 1000;

/** How a batch is signed: a device token, or a claimed cloud session's id. */
export type SendAs = { token: string } | { session: string };

export async function sendHeartbeats(
  apiUrl: string,
  as: SendAs | string,
  beats: Heartbeat[],
): Promise<{ accepted: number; latest: Latest | null }> {
  const auth: Record<string, string> =
    typeof as === "string"
      ? { authorization: `Bearer ${as}` }
      : "token" in as
        ? { authorization: `Bearer ${as.token}` }
        : { "x-inlinr-session": as.session };
  let accepted = 0;
  let latest: Latest | null = null;
  for (let i = 0; i < beats.length; i += MAX_BATCH) {
    const chunk = beats.slice(i, i + MAX_BATCH);
    const res = await fetch(`${apiUrl}/api/v1/heartbeats`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...auth,
        ...cloudAccountHeader(),
      },
      body: JSON.stringify(chunk),
      // A hung request would hold the sync lock past its stale age.
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      // Throw with what got through, so the caller can advance a watermark
      // over the part that landed instead of replaying or losing it.
      throw Object.assign(
        new Error(`ingest rejected a batch (HTTP ${res.status})`),
        { accepted, status: res.status },
      );
    }
    const body = (await res.json().catch(() => ({}))) as { accepted?: unknown };
    accepted +=
      typeof body.accepted === "number" ? body.accepted : chunk.length;
    latest = readLatest(body) ?? latest;
  }
  return { accepted, latest };
}

/**
 * Revoke this machine's token, server side as well as locally.
 *
 * Deleting the local file alone would leave a device listed as connected
 * forever with no way to tell it is dead — and a token that still works if
 * anyone recovers the file.
 */
export async function revokeDevice(
  apiUrl: string,
  token: string,
): Promise<boolean> {
  try {
    const res = await fetch(`${apiUrl}/api/auth/device/revoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...cloudAccountHeader() },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Whether inlinr.com still accepts a token: "ok", "refused" (401, the device
 * was revoked) or "unreachable". Asks the smallest call a device token can
 * make, today's total, and reads nothing from it.
 */
export async function checkToken(
  apiUrl: string,
  token: string,
): Promise<"ok" | "refused" | "unreachable"> {
  try {
    const res = await fetch(`${apiUrl}/api/v1/me/today`, {
      headers: { authorization: `Bearer ${token}`, ...cloudAccountHeader() },
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401) return "refused";
    // A cloud setup line may send and not read: refused here means the
    // token was accepted.
    if (res.status === 403) return "ok";
    return res.ok ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
}
