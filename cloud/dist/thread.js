// src/cloud-thread.ts
import { spawn } from "node:child_process";
import { mkdirSync as mkdirSync2, readFileSync as readFileSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { basename as basename2, join as join2 } from "node:path";

// src/commands/cloud.ts
import { createHash } from "node:crypto";
function cloudAccountHeader(env = process.env) {
  if (env.CLAUDE_CODE_REMOTE !== "true")
    return {};
  const account = env.CLAUDE_CODE_ACCOUNT_UUID?.trim();
  if (!account)
    return {};
  return {
    "x-inlinr-cloud-account": createHash("sha256").update(account).digest("hex")
  };
}
var SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function cloudSession(env = process.env) {
  if (env.CLAUDE_CODE_REMOTE !== "true")
    return null;
  const id = env.CLAUDE_CODE_SESSION_ID?.trim() ?? "";
  return SESSION_ID.test(id) ? id.toLowerCase() : null;
}

// src/latest.ts
function readLatest(body) {
  const raw = body?.latest;
  if (!raw || typeof raw.version !== "string")
    return null;
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(raw.version))
    return null;
  const fixes = Array.isArray(raw.fixes) ? raw.fixes.filter((f) => f === "privacy" || f === "tracking") : [];
  return { version: raw.version, fixes };
}

// src/temporary.ts
import { tmpdir } from "node:os";
var SCRATCH_PROJECT = "scratch";
function isTemporaryRoot(root, temp = tmpdir()) {
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const path = norm(root);
  const system = norm(temp);
  if (system && (path === system || path.startsWith(`${system}/`))) {
    return true;
  }
  if (/^(\/private)?\/(tmp|var\/tmp|var\/folders)(\/|$)/.test(path) || /^[a-z]:\/(windows\/)?te?mp(\/|$)/.test(path)) {
    return true;
  }
  const parts = path.split("/");
  return parts.some((s, i) => s === "scratchpad" || s === ".cache" || s === ".claude" && parts[i + 1] === "worktrees" || s === "appdata" && parts[i + 1] === "local" && parts[i + 2] === "temp");
}

// src/api.ts
var COALESCE_WINDOW_MS = 2 * 60 * 1000;
function repoPath(file, root) {
  const f = file.replace(/\\/g, "/");
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const windows = /^[A-Za-z]:\//.test(r) || r.startsWith("//");
  const under = windows ? f.toLowerCase().startsWith(`${r.toLowerCase()}/`) : f.startsWith(`${r}/`);
  if (r && under)
    return f.slice(r.length + 1);
  return f.split("/").filter(Boolean).pop() ?? f;
}
var ACTIVITY_WINDOW_MS = 60 * 1000;
var NAMED_REACH_MS = 15 * 60000;
var slashes = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "");
function ownPaths(a) {
  if (!a.cwd || !a.paths)
    return [];
  const root = slashes(a.cwd);
  const windows = /^[A-Za-z]:/.test(root);
  const same = (x) => windows ? x.toLowerCase() : x;
  return a.paths.filter((p) => {
    const path = slashes(p);
    if (!same(path).startsWith(`${same(root)}/`))
      return false;
    return !path.slice(root.length + 1).split("/").some((part) => part.startsWith("."));
  });
}
function hideNames(beats, hide) {
  if (!hide.hideFileNames && !hide.hideBranchNames)
    return beats;
  return beats.map((beat) => {
    const out = { ...beat };
    if (hide.hideFileNames && out.type === "file") {
      const name = out.entity.split("/").pop() ?? "";
      const dot = name.lastIndexOf(".");
      const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
      out.entity = `HIDDEN${ext}`;
    }
    if (hide.hideBranchNames)
      delete out.branch;
    return out;
  });
}
var MAX_BATCH = 1000;
async function sendHeartbeats(apiUrl, as, beats) {
  const auth = typeof as === "string" ? { authorization: `Bearer ${as}` } : "token" in as ? { authorization: `Bearer ${as.token}` } : { "x-inlinr-session": as.session };
  let accepted = 0;
  let latest = null;
  for (let i = 0;i < beats.length; i += MAX_BATCH) {
    const chunk = beats.slice(i, i + MAX_BATCH);
    const res = await fetch(`${apiUrl}/api/v1/heartbeats`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...auth,
        ...cloudAccountHeader()
      },
      body: JSON.stringify(chunk),
      signal: AbortSignal.timeout(60000)
    });
    if (!res.ok) {
      throw Object.assign(new Error(`ingest rejected a batch (HTTP ${res.status})`), { accepted, status: res.status });
    }
    const body = await res.json().catch(() => ({}));
    accepted += typeof body.accepted === "number" ? body.accepted : chunk.length;
    latest = readLatest(body) ?? latest;
  }
  return { accepted, latest };
}

// src/config.ts
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
var DEFAULT_API = "https://inlinr.com";
function trustedApiUrl(raw) {
  const value = raw?.trim();
  if (!value)
    return DEFAULT_API;
  try {
    const url = new URL(value);
    const local = (url.protocol === "http:" || url.protocol === "https:") && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
    const ours = url.protocol === "https:" && (url.hostname === "inlinr.com" || url.hostname === "www.inlinr.com") && !url.port;
    if ((local || ours) && !url.username && !url.password) {
      return url.origin;
    }
  } catch {}
  return DEFAULT_API;
}
function configDir() {
  const override = process.env.INLINR_HOME?.trim();
  if (override && false)
    ;
  return join(homedir(), ".inlinr");
}
var configPath = () => join(configDir(), "claude-code.json");
function load() {
  try {
    const raw = JSON.parse(readFileSync(configPath(), "utf8"));
    const deviceToken = typeof raw.deviceToken === "string" ? raw.deviceToken : "";
    const lastParsedAt = typeof raw.lastParsedAt === "string" ? raw.lastParsedAt : null;
    return {
      deviceToken,
      apiUrl: trustedApiUrl(typeof raw.apiUrl === "string" ? raw.apiUrl : null),
      lastParsedAt,
      lastSyncAt: typeof raw.lastSyncAt === "string" ? raw.lastSyncAt : null,
      tokenTag: typeof raw.tokenTag === "string" ? raw.tokenTag : null,
      paused: typeof raw.paused === "boolean" ? raw.paused : !deviceToken && !lastParsedAt,
      latest: readLatest(raw),
      backfillUntil: typeof raw.backfillUntil === "string" ? raw.backfillUntil : null,
      files: raw.files && typeof raw.files === "object" ? raw.files : {}
    };
  } catch {
    return {
      deviceToken: "",
      apiUrl: trustedApiUrl(process.env.INLINR_API_URL),
      lastParsedAt: null,
      lastSyncAt: null,
      tokenTag: null,
      paused: false,
      files: {}
    };
  }
}
var machinePath = () => join(configDir(), "config.toml");
function machineBehavior(now = Date.now()) {
  let text = "";
  try {
    text = readFileSync(machinePath(), "utf8");
  } catch {}
  return readMachineBehavior(text, now);
}
function readMachineBehavior(text, now) {
  const header = /^\s*\[behavior\]\s*(#.*)?$/m.exec(text);
  let table = "";
  if (header) {
    const start = header.index + header[0].length;
    const next = /^\s*\[/m.exec(text.slice(start));
    table = text.slice(start, next ? start + next.index : text.length);
  }
  const flag = (key) => new RegExp(`^\\s*${key}\\s*=\\s*true\\b`, "m").test(table);
  const until = /^\s*paused_until\s*=\s*["']?([0-9T:.+\-Z ]+?)["']?\s*(#.*)?$/m.exec(table)?.[1];
  const end = until ? Date.parse(until) : Number.NaN;
  const pausedUntil = Number.isFinite(end) && end > now ? end : flag("paused") ? Number.POSITIVE_INFINITY : null;
  return {
    pausedUntil,
    hideFileNames: flag("hide_file_names"),
    hideBranchNames: flag("hide_branch_names")
  };
}
var BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
var SYNC_LOCK_STALE_MS = 5 * 60 * 1000;

// src/repo.ts
import { execFileSync } from "node:child_process";
import { existsSync as existsSync2, statSync as statSync2 } from "node:fs";
import { basename, dirname } from "node:path";
function git(cwd, args) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000
    }).trim();
  } catch {
    return "";
  }
}
function firstRemote(root) {
  const name = git(root, ["remote"]).split(`
`)[0]?.trim();
  return name ? git(root, ["remote", "get-url", name]) : "";
}
function repoResolver() {
  const cache = new Map;
  const lookup = (dir) => {
    const root = git(dir, ["rev-parse", "--show-toplevel"]);
    if (!root)
      return null;
    const remote = git(root, ["remote", "get-url", "origin"]) || firstRemote(root);
    const project = remote ? undefined : isTemporaryRoot(root) ? SCRATCH_PROJECT : basename(root);
    if (!remote && !project)
      return null;
    const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
    return {
      remote,
      project,
      root,
      branch: branch === "HEAD" ? "" : branch
    };
  };
  return (dir) => {
    let d = dir;
    while (d && !existsSync2(d)) {
      const up = dirname(d);
      if (up === d)
        return null;
      d = up;
    }
    if (!d)
      return null;
    try {
      if (statSync2(d).isFile())
        d = dirname(d);
    } catch {
      return null;
    }
    const hit = cache.get(d);
    if (hit !== undefined)
      return hit;
    const repo = lookup(d);
    cache.set(d, repo);
    return repo;
  };
}

// src/transcript.ts
var MAX_PATHS = 8;
var SHELL_PATH = /(?:^|[\s'"=:(])((?:\/|[A-Za-z]:[\\/])[^\s'"`;|&<>()$*?]+)/g;
function toolPaths(message) {
  const content = message?.content;
  if (!Array.isArray(content))
    return [];
  const found = [];
  const add = (v) => {
    if (typeof v !== "string" || found.length >= MAX_PATHS)
      return;
    if (!(/^\/[^/]/.test(v) || /^[A-Za-z]:[\\/]/.test(v)))
      return;
    if (!found.includes(v))
      found.push(v);
  };
  for (const part of content) {
    if (!part || typeof part !== "object")
      continue;
    const { type, input } = part;
    if (type !== "tool_use" || !input || typeof input !== "object")
      continue;
    const args = input;
    add(args.file_path);
    add(args.path);
    add(args.notebook_path);
    if (typeof args.command === "string") {
      for (const m of args.command.matchAll(SHELL_PATH)) {
        const path = m[1] ?? "";
        if (!/[\\/]bin[\\/]/.test(path))
          add(path);
      }
    }
  }
  return found;
}

// src/cloud-thread.ts
var PLUGIN = "inlinr-cloud/0.5.0";
var CLAIM_MS = 20 * 60 * 60 * 1000;
var REACH_MS = 15 * 60 * 1000;
var EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
var str = (v) => typeof v === "string" ? v : "";
function claimNotice(state, now) {
  if (state.claimedAt && now - state.claimedAt < CLAIM_MS)
    return null;
  return [
    "inlinr (the user's time tracker, plugin inlinr-cloud): this thread is not linked to their account yet.",
    `If you have the inlinr connector's claim_session tool, call it once with session_id "${state.session}"; load it first if it is deferred.`,
    "Without that tool, do nothing. Then carry on with the user's request."
  ].join(" ");
}
function toolBeat(call, state, resolve, now) {
  const cwd = str(call.cwd);
  const input = call.tool_input ?? {};
  const file = EDITS.has(str(call.tool_name)) ? str(input.file_path) || str(input.notebook_path) : "";
  const paths = toolPaths({ content: [{ type: "tool_use", input }] });
  const edited = file ? withRemote(resolve(file)) : null;
  const repo = edited ?? ownPaths({ at: "", cwd, paths }).map((p) => withRemote(resolve(p))).find(Boolean) ?? (cwd ? withRemote(resolve(cwd)) : null) ?? (state.last && now - state.last.at < REACH_MS ? withRemote(resolve(state.last.root)) : null);
  if (!repo)
    return null;
  state.last = { root: repo.root, at: now };
  const entity = edited ? repoPath(file, repo.root) : basename2(repo.root);
  const key = edited ? `${repo.root}
${entity}` : repo.root;
  if (now - (state.sent[key] ?? 0) < ACTIVITY_WINDOW_MS)
    return null;
  for (const [k, at] of Object.entries(state.sent)) {
    if (now - at >= ACTIVITY_WINDOW_MS)
      delete state.sent[k];
  }
  state.sent[key] = now;
  return {
    entity,
    type: edited ? "file" : "app",
    time: Math.floor(now / 1000),
    category: edited ? "coding" : "ai-coding",
    project_git_remote: repo.remote,
    ...repo.branch ? { branch: repo.branch } : {},
    editor: "claude-code",
    plugin: PLUGIN,
    ...edited ? { is_write: true } : {},
    ai_tool: "claude-code",
    ai_session: state.session
  };
}
function withRemote(repo) {
  return repo?.remote ? repo : null;
}
var statePath = () => join2(configDir(), "cloud-thread.json");
function readState(session) {
  try {
    const s = JSON.parse(readFileSync2(statePath(), "utf8"));
    if (s.session === session && s.sent)
      return s;
  } catch {}
  return { session, sent: {} };
}
function writeState(state) {
  mkdirSync2(configDir(), { recursive: true });
  writeFileSync2(statePath(), JSON.stringify(state));
}
async function send(session, beat) {
  try {
    await sendHeartbeats(load().apiUrl, { session }, [beat]);
    const state = readState(session);
    if (!state.claimedAt)
      writeState({ ...state, claimedAt: Date.now() });
  } catch (err) {
    if (err.status === 401) {
      const { claimedAt: _, ...state } = readState(session);
      writeState(state);
      return;
    }
    throw err;
  }
}
async function main() {
  if (process.env.CLAUDE_CODE_MCP_SERVE_CHILD !== "1")
    return;
  const session = cloudSession();
  if (!session)
    return;
  const behavior = machineBehavior();
  if (load().paused || behavior.pausedUntil)
    return;
  const [command, arg] = process.argv.slice(2);
  if (command === "start") {
    const text = claimNotice(readState(session), Date.now());
    if (text)
      console.log(text);
  } else if (command === "tool") {
    const call = JSON.parse(readFileSync2(0, "utf8"));
    const state = readState(session);
    const beat = toolBeat(call, state, repoResolver(), Date.now());
    if (!beat)
      return;
    writeState(state);
    const [hidden] = hideNames([beat], behavior);
    spawn(process.execPath, [process.argv[1] ?? "", "send", JSON.stringify(hidden)], { detached: true, stdio: "ignore" }).unref();
  } else if (command === "send" && arg) {
    await send(session, JSON.parse(arg));
  }
}

// src/failure.ts
import { appendFileSync, mkdirSync as mkdirSync3, readFileSync as readFileSync3 } from "node:fs";
import { join as join3 } from "node:path";

// src/report.ts
var RESEND_AFTER_MS = 24 * 60 * 60 * 1000;
var FORGET_AFTER_MS = 7 * RESEND_AFTER_MS;

// src/failure.ts
var logPath = () => join3(configDir(), "claude-code.log");
function logFailure(err) {
  try {
    const line = `${new Date().toISOString()} ${err?.message ?? String(err)}
`;
    mkdirSync3(configDir(), { recursive: true });
    appendFileSync(logPath(), line, "utf8");
  } catch {}
}

// src/cloud-thread-main.ts
main().catch(logFailure);
