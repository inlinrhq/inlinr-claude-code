import {
  type CodexState,
  emptyCodexState,
  emptyGeminiState,
  type GeminiState,
  parseCodex,
  parseGemini,
} from "../agents";
import { hideNames, type Repo, sendHeartbeats, toHeartbeats } from "../api";
import {
  type Config,
  machineBehavior,
  machineToken,
  save,
  saveMachineToken,
  tokenSource,
  tokenTag,
} from "../config";
import { repoResolver } from "../repo";
import { hasNew, readFrom, sessionFiles } from "../sessions";
import { SCRATCH_PROJECT } from "../temporary";
import { isEmpty, parseTranscript, type Session } from "../transcript";
import { VERSION } from "../version";
import { cloudSession } from "./cloud";

export async function sync(
  config: Config,
  throttleSeconds: number,
): Promise<number> {
  const source = tokenSource(config);
  const deviceToken = source?.token ?? "";
  // No token: a cloud session can still send as itself, once the inlinr
  // connector claimed it (inlinr-web, docs/domain/tracking.md, "Claimed
  // cloud sessions"). Not while this plugin is paused.
  const session = deviceToken || config.paused ? null : cloudSession();
  if (!deviceToken && !session) {
    // Silent on purpose. A hook firing on every tool call must not print an
    // error into somebody's session because they have not activated yet.
    return 0;
  }

  if (source?.from === "plugin" && !machineToken()) {
    // Connected by a release before 0.7.0, nothing in config.toml: the
    // token moves there, once, and the inlinr extension and CLI use it
    // too. Same token, so the read positions stay as they are. A machine
    // whose config.toml holds another token keeps both: possibly two
    // accounts on purpose, which /inlinr:status points out.
    try {
      saveMachineToken(deviceToken);
      config = { ...config, deviceToken: "" };
      save(config, "set");
    } catch {
      // Not an inlinr token's shape, or config.toml not writable: it stays
      // where it was and keeps working.
    }
  }

  // A session's id stands for the token: a new session in the same
  // container starts from its own first hook.
  const tag = tokenTag(deviceToken || `session:${session}`);
  const otherToken = config.tokenTag != null && config.tokenTag !== tag;
  if (!config.lastParsedAt || otherToken) {
    // A token never activated by this plugin: from the environment, or the
    // machine's, saved by the CLI or VS Code. Tracking starts now, for the
    // same reason it does on activation. In a cloud session the
    // SessionStart hook gets here before any work has happened. A token
    // that changed (signed out, then in again elsewhere) starts over too:
    // what was done while signed out is not sent afterwards.
    save({
      ...config,
      tokenTag: tag,
      lastParsedAt: new Date().toISOString(),
      // No sync yet: the first hook after this one sends at once, rather
      // than two minutes in. A thread that has just started shows as
      // tracked while it works, not once its first task is over.
      lastSyncAt: null,
      // Another account: what was done under the first is not sent later.
      backfilledAt:
        config.backfilledAt ?? (otherToken ? new Date().toISOString() : null),
      files: otherToken ? {} : config.files,
    });
    return 0;
  }

  if (throttleSeconds > 0 && config.lastSyncAt) {
    const age = Date.now() - Date.parse(config.lastSyncAt);
    if (Number.isFinite(age) && age < throttleSeconds * 1000) return 0;
  }

  const since = new Date(config.lastParsedAt);
  const all = sessionFiles();
  const files: Config["files"] = {};
  const beats = [];
  const resolve = repoResolver();
  // A cloud session that works in no repository (a project's thread with
  // none) is counted in `scratch`, as inlinr.com's connector counts it: its
  // container is nobody's parent folder of repositories.
  const outside: Repo | null =
    process.env.CLAUDE_CODE_REMOTE === "true"
      ? // No root: such a file is sent by its name alone.
        { remote: "", project: SCRATCH_PROJECT, root: "", branch: "" }
      : null;

  for (const t of all) {
    const state = config.files[t.key];
    if (!hasNew(config, t)) {
      // Kept only while the file exists, so the map does not grow with
      // every session ever deleted.
      if (state) files[t.key] = state;
      continue;
    }

    // A file that shrank was rewritten; start it over.
    const offset = state && state.offset <= t.size ? state.offset : 0;
    let chunk: { text: string; end: number };
    try {
      chunk = readFrom(t.path, offset, t.size);
    } catch {
      if (state) files[t.key] = state;
      continue;
    }

    // Only a file read for the first time needs the floor; a known one
    // resumes exactly where it stopped.
    const floor = state ? null : since;
    const resumed = state && offset > 0 ? state : null;
    let session: Session | null;
    if (t.tool === "codex") {
      const read = parseCodex(chunk.text, {
        since: floor,
        state: (resumed?.agent as CodexState | undefined) ?? emptyCodexState(),
      });
      session = read.session;
      files[t.key] = { offset: chunk.end, agent: read.state };
    } else if (t.tool === "gemini-cli") {
      const read = parseGemini(chunk.text, {
        since: floor,
        state:
          (resumed?.agent as GeminiState | undefined) ?? emptyGeminiState(),
        root: t.root,
      });
      session = read.session;
      files[t.key] = { offset: chunk.end, agent: read.state };
    } else {
      session = parseTranscript(chunk.text, {
        since: floor,
        carry: resumed?.carry ?? null,
        subagent: t.subagent,
      });
      files[t.key] = {
        offset: chunk.end,
        carry: session?.carry ?? state?.carry ?? null,
      };
    }
    // The session's repository, kept for the reads to come.
    const kept = files[t.key];
    if (kept && state?.home) kept.home = state.home;
    if (!session || isEmpty(session)) continue;

    const memory = { home: state?.home };
    beats.push(...toHeartbeats(session, resolve, VERSION, memory, outside));
    if (kept && memory.home) kept.home = memory.home;
  }

  // Paused on this machine (`inlinr pause`, or Pause tracking in VS Code):
  // the lines are read and their positions saved, the beats dropped. What
  // happened during a pause is never sent, then or later.
  const behavior = machineBehavior();
  const sendable = behavior.pausedUntil ? [] : hideNames(beats, behavior);

  // Positions are saved only once the beats have landed. A failed send
  // throws past this point, and the next sync reads the same lines again.
  let latest = config.latest ?? null;
  if (sendable.length > 0) {
    try {
      ({ latest } = await sendHeartbeats(
        config.apiUrl,
        deviceToken ? { token: deviceToken } : { session: session ?? "" },
        sendable,
      ));
      latest ??= config.latest ?? null;
    } catch (err) {
      // A session nobody claimed (no connector, or its hook has not run
      // yet) is refused: nothing to log, and the same lines are read again
      // at the next hook, once the claim may have landed.
      if (session && (err as { status?: number }).status === 401) return 0;
      throw err;
    }
  }

  save({
    ...config,
    // Recorded on the first sync of a release that knows the tag.
    tokenTag: tag,
    latest,
    files,
    lastSyncAt: new Date().toISOString(),
  });
  return 0;
}
