// Tracking a cloud thread where Claude Code only serves the tools
// (`CLAUDE_CODE_MCP_SERVE_CHILD=1`, some threads of a Claude project). Its
// prompts, answers and transcript are not in the container, and inlinr-cloud's
// `mcp_tool` hooks never reach the connector there: only `command` hooks at
// SessionStart and PreToolUse run. This is that command, bundled into
// cloud/dist/thread.js by cloud-thread-main.ts:
//
// - `start` asks Claude to claim the session through the connector, which is
//   what lets inlinr.com take its beats with no token: once an hour at most
//   until a beat is taken, then once a day;
// - `tool` (stdin: the hook's input) notes the repository a tool works in and
//   leaves the sending to a detached `send`, so no tool ever waits for it.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  ACTIVITY_WINDOW_MS,
  type Heartbeat,
  hideNames,
  ownPaths,
  type Repo,
  type ResolveRepo,
  repoPath,
  sendHeartbeats,
} from "./api";
import { cloudSession } from "./commands/cloud";
import { configDir, load, machineBehavior, replaceFile } from "./config";
import { repoResolver } from "./repo";
import { toolPaths } from "./transcript";

const PLUGIN = "inlinr-cloud/0.5.0";

/** A claim holds 24 hours on inlinr.com; asked again a little before. */
const CLAIM_MS = 20 * 60 * 60 * 1000;

/** Not asked again sooner: Claude may have no connector, or no network. */
const ASK_MS = 60 * 60 * 1000;

/** How long a tool that names no repository counts for the last one. */
const REACH_MS = 15 * 60 * 1000;

const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export type ThreadState = {
  /** The session this state is about: another one starts over. */
  session: string;
  /** The folder of the last repository worked in, and when. */
  last?: { root: string; at: number };
  /** When each repository or file was last sent, by key. */
  sent: Record<string, number>;
};

export type ClaimState = {
  session: string;
  /** When Claude was last asked to claim the session. */
  askedAt?: number;
  /** The ask that a taken beat proved answered: the claim is no older. */
  claimedAt?: number;
};

export type ToolCall = {
  cwd?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What Claude reads at the start of a thread inlinr does not know yet. */
export function claimNotice(state: ClaimState, now: number): string | null {
  if (state.claimedAt && now - state.claimedAt < CLAIM_MS) return null;
  if (state.askedAt && now - state.askedAt < ASK_MS) return null;
  return [
    "inlinr (the user's time tracker, plugin inlinr-cloud): this thread is not linked to their account, or its link is about to expire.",
    `If you have the inlinr connector's claim_session tool, call it once with session_id "${state.session}"; load it first if it is deferred.`,
    "The tool says a hook calls it: in this kind of thread no hook can, so it takes you.",
    "Without that tool, do nothing. Then carry on with the user's request.",
  ].join(" ");
}

/**
 * The beat of one tool call, or null when there is none to send: no
 * repository, or the same one (or file) sent within the last minute.
 * Changes `state` accordingly.
 */
export function toolBeat(
  call: ToolCall,
  state: ThreadState,
  resolve: ResolveRepo,
  now: number,
): Heartbeat | null {
  const cwd = str(call.cwd);
  const input = (call.tool_input ?? {}) as Record<string, unknown>;
  const file = EDITS.has(str(call.tool_name))
    ? str(input.file_path) || str(input.notebook_path)
    : "";
  const paths = toolPaths({ content: [{ type: "tool_use", input }] });
  // The file edited, a path the tool names, the folder it runs in, then
  // where the thread worked a moment ago.
  const edited = file ? withRemote(resolve(file)) : null;
  const named =
    edited ??
    ownPaths({ at: "", cwd, paths })
      .map((p) => withRemote(resolve(p)))
      .find(Boolean) ??
    (cwd ? withRemote(resolve(cwd)) : null);
  // Only a call that names a repository moves the clock: a fallback that
  // did would count for that repository for ever.
  if (named) state.last = { root: named.root, at: now };
  const repo =
    named ??
    (state.last && now - state.last.at < REACH_MS
      ? withRemote(resolve(state.last.root))
      : null);
  if (!repo) return null;

  const entity = edited ? repoPath(file, repo.root) : basename(repo.root);
  const key = edited ? `${repo.root}\n${entity}` : repo.root;
  if (now - (state.sent[key] ?? 0) < ACTIVITY_WINDOW_MS) return null;
  for (const [k, at] of Object.entries(state.sent)) {
    if (now - at >= ACTIVITY_WINDOW_MS) delete state.sent[k];
  }
  state.sent[key] = now;

  return {
    entity,
    type: edited ? "file" : "app",
    time: Math.floor(now / 1000),
    category: edited ? "coding" : "ai-coding",
    project_git_remote: withoutCredentials(repo.remote),
    ...(repo.branch ? { branch: repo.branch } : {}),
    editor: "claude-code",
    plugin: PLUGIN,
    ...(edited ? { is_write: true } : {}),
    ai_tool: "claude-code",
    ai_session: state.session,
  };
}

/** A clone with no remote is a scratch copy here: nobody's project. */
function withRemote(repo: Repo | null): Repo | null {
  return repo?.remote ? repo : null;
}

/** `https://user:token@host/x` as `https://host/x`: a token stays here. */
export function withoutCredentials(remote: string): string {
  return remote.replace(/^(https?:\/\/)[^/]*@/i, "$1");
}

// Two files: the detached `send` writes the claim's while hooks write the
// other.
const THREAD = "cloud-thread.json";
const CLAIM = "cloud-claim.json";

function read<T extends { session: string }>(name: string, fresh: T): T {
  try {
    const s = JSON.parse(readFileSync(join(configDir(), name), "utf8")) as T;
    if (s.session === fresh.session) return { ...fresh, ...s };
  } catch {
    // None yet: start over.
  }
  return fresh;
}

function write(name: string, state: ThreadState | ClaimState): void {
  mkdirSync(configDir(), { recursive: true });
  const path = join(configDir(), name);
  const tmp = `${path}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(state));
  replaceFile(tmp, path);
}

/** The claim after inlinr.com took a beat, or refused it as unclaimed. */
export function claimAfter(
  state: ClaimState,
  taken: boolean,
  now: number,
): ClaimState {
  const { claimedAt = 0, askedAt = 0, session } = state;
  if (!taken) return { session, ...(askedAt ? { askedAt } : {}) };
  return { ...state, claimedAt: Math.max(claimedAt, askedAt) || now };
}

async function send(session: string, beat: Heartbeat): Promise<void> {
  let taken = true;
  try {
    await sendHeartbeats(load().apiUrl, { session }, [beat]);
  } catch (err) {
    if ((err as { status?: number }).status !== 401) throw err;
    taken = false;
  }
  const before = read<ClaimState>(CLAIM, { session });
  const after = claimAfter(before, taken, Date.now());
  if (after.claimedAt !== before.claimedAt) write(CLAIM, after);
}

export async function main(): Promise<void> {
  if (process.env.CLAUDE_CODE_MCP_SERVE_CHILD !== "1") return;
  const session = cloudSession();
  if (!session) return;
  const behavior = machineBehavior();
  if (load().paused || behavior.pausedUntil) return;

  const [command, arg] = process.argv.slice(2);
  if (command === "start") {
    const state = read<ClaimState>(CLAIM, { session });
    const now = Date.now();
    const text = claimNotice(state, now);
    if (!text) return;
    write(CLAIM, { ...state, askedAt: now });
    console.log(text);
  } else if (command === "tool") {
    const call = JSON.parse(readFileSync(0, "utf8")) as ToolCall;
    const state = read<ThreadState>(THREAD, { session, sent: {} });
    const beat = toolBeat(call, state, repoResolver(), Date.now());
    write(THREAD, state);
    if (!beat) return;
    const [hidden] = hideNames([beat], behavior);
    spawn(
      process.execPath,
      [process.argv[1] ?? "", "send", JSON.stringify(hidden)],
      { detached: true, stdio: "ignore" },
    ).unref();
  } else if (command === "send" && arg) {
    await send(session, JSON.parse(arg) as Heartbeat);
  }
}
