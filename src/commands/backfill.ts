import { hideNames, sendHeartbeats, toHeartbeats } from "../api";
import {
  acquireSyncLock,
  type Config,
  load,
  machineBehavior,
  save,
  tokenSource,
  tokenTag,
  touchSyncLock,
} from "../config";
import { repoResolver } from "../repo";
import { readFrom, transcripts } from "../sessions";
import { type Carry, isEmpty, parseTranscript } from "../transcript";
import { VERSION } from "../version";

const DAY_MS = 86_400_000;
/** As far back as a backfill goes: what the free plan shows. */
export const BACKFILL_DAYS = 30;
/** A transcript larger than this is left out: read whole, it would not fit. */
const MAX_FILE_BYTES = 256 * 1024 * 1024;
/** Read at most this much in all, so a heavy machine still ends in time. */
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
/** How long to wait for a sync in progress to finish. */
const LOCK_WAIT_MS = 30_000;

export type BackfillRefusal =
  | "cloud"
  | "not-connected"
  | "paused"
  | "done"
  | "machine-paused";

/**
 * Why this machine may not send its days before activation, or null.
 *
 * Only right after this plugin first tracks a machine (`backfillUntil`),
 * once: a pause, a sign-out or another account clears it, so what someone
 * turned off, or did under another account, is never sent later.
 */
export function backfillRefusal(config: Config): BackfillRefusal | null {
  if (process.env.CLAUDE_CODE_REMOTE === "true") return "cloud";
  if (config.paused) return "paused";
  const source = tokenSource(config);
  if (!source || !config.lastParsedAt) return "not-connected";
  if (!config.backfillUntil) return "done";
  // Signed in to another account since (from the CLI or the extension,
  // with no sync in between), or a token a repository set: not the
  // account that was tracked here.
  if (source.from === "env" || config.tokenTag !== tokenTag(source.token))
    return "done";
  if (machineBehavior().pausedUntil) return "machine-paused";
  return null;
}

const SAY: Record<BackfillRefusal, string> = {
  cloud: "A cloud session has no past transcripts on this machine to send.",
  "not-connected": "This machine is not connected: run /inlinr:activate first.",
  paused: "Tracking is paused here: nothing is sent.",
  done: "Nothing to send: the days before activation can only be sent once, right after this plugin first connects a machine.",
  "machine-paused": "This machine is paused (inlinr pause): nothing is sent.",
};

/** `2026-12-20T14` of a transcript line, or null. Its UTC hour. */
function hourOf(line: string): string | null {
  const m = /"timestamp":"(\d{4}-\d{2}-\d{2}T\d{2})/.exec(line);
  return m?.[1] ?? null;
}

async function waitForLock(): Promise<(() => void) | null> {
  const end = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const release = acquireSyncLock();
    if (release || Date.now() >= end) return release;
    await new Promise((r) => setTimeout(r, 500));
  }
}

/**
 * Sends the Claude Code work of the last 30 days before activation, when
 * the person asks for it (`/inlinr:activate` offers it). A first Home
 * that shows a month of work beats one that waits for the next session.
 *
 * Claude Code's transcripts only: Codex and Gemini CLI keep state a
 * partial read cannot rebuild. The same beats a sync would have sent, with
 * the machine's hidden names; a beat the server already holds (same file,
 * same instant) is dropped there, so a run cut short can run again.
 *
 * Under the sync lock, so no sync writes positions it would then overwrite.
 * Each transcript is read hour by hour: a sync puts a read's tokens on its
 * last beat, and one read over a month would put a whole session's tokens
 * on its last day.
 */
export async function backfill(start: Config): Promise<number> {
  const early = backfillRefusal(start);
  if (early) {
    console.log(`  ${SAY[early]}`);
    return early === "not-connected" ? 1 : 0;
  }
  const release = await waitForLock();
  if (!release) {
    console.log(
      "  inlinr is sending this machine's work right now. Try again in a minute.",
    );
    return 1;
  }
  try {
    // Read again under the lock: a sync, a pause or a sign-out may have
    // happened since this process started.
    const config = load();
    const refusal = backfillRefusal(config);
    if (refusal) {
      console.log(`  ${SAY[refusal]}`);
      return refusal === "not-connected" ? 1 : 0;
    }
    const source = tokenSource(config);
    const until = new Date(config.backfillUntil as string);
    const from = new Date(Date.now() - BACKFILL_DAYS * DAY_MS);
    const done = () => save({ ...load(), backfillUntil: null });
    if (from >= until) {
      done();
      console.log("  Activated more than 30 days ago: nothing to send.");
      return 0;
    }

    const resolve = repoResolver();
    let sent = 0;
    let accepted = 0;
    let budget = MAX_TOTAL_BYTES;
    let tooLarge = 0;
    let overBudget = 0;
    const files = transcripts()
      // Not touched since the window opened: nothing in it.
      .filter((t) => t.mtime.getTime() > from.getTime())
      // Newest first, so a cap leaves out the oldest days.
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    for (const t of files) {
      // Held for as long as it runs, so no sync takes it as abandoned.
      touchSyncLock();
      if (t.size > MAX_FILE_BYTES) {
        tooLarge++;
        continue;
      }
      if (t.size > budget) {
        overBudget++;
        continue;
      }
      budget -= t.size;
      let text: string;
      try {
        text = readFrom(t.path, 0, t.size).text;
      } catch {
        continue;
      }
      // Lines in order, grouped by hour; a line with no time is skipped by
      // the parser anyway.
      const hours = new Map<string, string[]>();
      for (const line of text.split("\n")) {
        const hour = hourOf(line);
        if (!hour) continue;
        const group = hours.get(hour);
        if (group) group.push(line);
        else hours.set(hour, [line]);
      }
      const beats = [];
      let carry: Carry | null = null;
      // The session's repository, kept from one hour to the next as a sync
      // keeps it from one read to the next.
      const memory: { home?: string } = {};
      for (const lines of hours.values()) {
        const session = parseTranscript(lines.join("\n"), {
          since: from,
          until,
          carry,
          subagent: t.subagent,
        });
        if (!session) continue;
        carry = session.carry;
        if (isEmpty(session)) continue;
        beats.push(...toHeartbeats(session, resolve, VERSION, memory, null));
      }
      // Read again before each send: a pause or a sign-out made while this
      // runs stops it there.
      const now = load();
      if (backfillRefusal(now)) {
        console.log(
          "  Stopped: tracking was paused or the machine signed out meanwhile.",
        );
        break;
      }
      const sendable = hideNames(beats, machineBehavior());
      if (sendable.length === 0) continue;
      const result = await sendHeartbeats(
        config.apiUrl,
        { token: source?.token ?? "" },
        sendable,
      );
      sent += sendable.length;
      accepted += result.accepted;
    }
    done();
    const days = Math.round((until.getTime() - from.getTime()) / DAY_MS);
    console.log(
      sent === 0
        ? `  Nothing from Claude Code in the ${days} days before activation.`
        : `  Sent the Claude Code work of the ${days} days before activation (${accepted} records).`,
    );
    if (tooLarge > 0)
      console.log(
        `  ${tooLarge} transcript${tooLarge === 1 ? " was" : "s were"} too large to read and left out.`,
      );
    if (overBudget > 0)
      console.log(
        `  ${overBudget} older transcript${overBudget === 1 ? " was" : "s were"} left out: the first 1 GB, newest first, is read at most.`,
      );
    return 0;
  } finally {
    release();
  }
}
