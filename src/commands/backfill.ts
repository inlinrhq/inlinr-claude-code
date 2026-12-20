import { hideNames, sendHeartbeats, toHeartbeats } from "../api";
import { type Config, machineBehavior, save, tokenSource } from "../config";
import { repoResolver } from "../repo";
import { readFrom, transcripts } from "../sessions";
import { isEmpty, parseTranscript } from "../transcript";
import { VERSION } from "../version";

const DAY_MS = 86_400_000;
/** As far back as a backfill goes: what the free plan shows. */
export const BACKFILL_DAYS = 30;

export type BackfillRefusal =
  | "cloud"
  | "not-connected"
  | "paused"
  | "done"
  | "machine-paused";

/**
 * Why this machine may not send its days before activation, or null.
 *
 * Once per connection made by this plugin, and never after a pause or a
 * change of account: what someone turned off, or did under another
 * account, is not sent later (the same rule as a sync's).
 */
export function backfillRefusal(config: Config): BackfillRefusal | null {
  if (process.env.CLAUDE_CODE_REMOTE === "true") return "cloud";
  if (config.paused) return "paused";
  if (!tokenSource(config) || !config.lastParsedAt) return "not-connected";
  if (config.backfilledAt) return "done";
  if (machineBehavior().pausedUntil) return "machine-paused";
  return null;
}

const SAY: Record<BackfillRefusal, string> = {
  cloud: "A cloud session has no past transcripts on this machine to send.",
  "not-connected": "This machine is not connected: run /inlinr:activate first.",
  paused: "Tracking is paused here: nothing is sent.",
  done: "The days before activation were already sent, or tracking was paused or moved to another account since: nothing more is sent.",
  "machine-paused": "This machine is paused (inlinr pause): nothing is sent.",
};

/**
 * Sends the Claude Code work of the last 30 days before activation, when
 * the person asks for it (`/inlinr:activate` offers it). A first Home
 * that shows a month of work beats one that waits for the next session.
 *
 * Claude Code's transcripts only: Codex and Gemini CLI keep state a
 * partial read cannot rebuild. The same beats a sync would have sent, with
 * the machine's hidden names; a beat the server already holds (same file,
 * same instant) is dropped there.
 */
export async function backfill(config: Config): Promise<number> {
  const refusal = backfillRefusal(config);
  if (refusal) {
    console.log(`  ${SAY[refusal]}`);
    return refusal === "not-connected" ? 1 : 0;
  }
  const source = tokenSource(config);
  const until = new Date(config.lastParsedAt as string);
  const from = new Date(Date.now() - BACKFILL_DAYS * DAY_MS);
  if (from >= until) {
    save({ ...config, backfilledAt: new Date().toISOString() });
    console.log("  Activated more than 30 days ago: nothing to send.");
    return 0;
  }

  const resolve = repoResolver();
  const beats = [];
  for (const t of transcripts()) {
    // Not touched since the window opened: nothing in it.
    if (t.mtime.getTime() <= from.getTime()) continue;
    let text: string;
    try {
      text = readFrom(t.path, 0, t.size).text;
    } catch {
      continue;
    }
    const session = parseTranscript(text, {
      since: from,
      until,
      subagent: t.subagent,
    });
    if (!session || isEmpty(session)) continue;
    beats.push(...toHeartbeats(session, resolve, VERSION, {}, null));
  }

  const sendable = hideNames(beats, machineBehavior());
  let accepted = 0;
  if (sendable.length > 0) {
    ({ accepted } = await sendHeartbeats(
      config.apiUrl,
      { token: source?.token ?? "" },
      sendable,
    ));
  }
  save({ ...config, backfilledAt: new Date().toISOString() });
  const days = Math.round((until.getTime() - from.getTime()) / DAY_MS);
  console.log(
    sendable.length === 0
      ? `  Nothing from Claude Code in the ${days} days before activation.`
      : `  Sent the Claude Code work of the ${days} days before activation (${accepted} records).`,
  );
  return 0;
}
