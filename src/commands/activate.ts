import { execFileSync } from "node:child_process";
import { hostname } from "node:os";
import {
  checkToken,
  pollDeviceToken,
  revokeDevice,
  startDeviceFlow,
} from "../api";
import {
  type Config,
  connection,
  hasConfigFile,
  machineToken,
  save,
  saveMachineToken,
  tokenTag,
} from "../config";
import { reportFailure } from "../failure";
import type { AiTool } from "../transcript";
import { cloudSteps } from "./cloud";

/**
 * Open a URL in the user's browser.
 *
 * Best effort: if it fails the link is already printed, so nothing is lost —
 * and a headless machine or an SSH session is a normal place to run this.
 */
function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? // `start` is a cmd builtin, not a program, and its first quoted
        // argument is taken as the window title — hence the empty one.
        ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    execFileSync(cmd, args, { stdio: "ignore", timeout: 5000 });
  } catch {
    // Printed above; the user can click it.
  }
}

/**
 * `cloud`, or any activation from inside a cloud session, signs nothing in:
 * a container is gone after its session, so a device made there tracks one
 * session and piles up in Settings. Cloud sessions are tracked by the
 * inlinr connector or by a setup line made on inlinr.com (cloud.ts), and
 * this says how.
 */
export async function activate(
  config: Config,
  {
    cloud = false,
    replace = false,
    editor = "claude-code" as AiTool,
  }: { cloud?: boolean; replace?: boolean; editor?: AiTool } = {},
): Promise<number> {
  // Read before anything is saved: only a machine this plugin never
  // tracked may send its past (`backfillUntil`).
  const fresh = !hasConfigFile();
  // One connection per machine. Already connected (by this plugin, the
  // inlinr extension or the CLI), activating again would switch every
  // plugin on the machine to whichever account approves the new code, in
  // silence. So a working connection is kept, and this only resumes
  // tracking here; `--replace` changes it on purpose.
  if (cloud || process.env.CLAUDE_CODE_REMOTE === "true") {
    console.log("");
    for (const line of cloudSteps(config.apiUrl)) console.log(`  ${line}`);
    return 0;
  }
  const current = connection(config);
  if (current && current.from !== "env" && !replace) {
    const state = await checkToken(config.apiUrl, current.token);
    if (state === "unreachable") {
      console.error(
        "  inlinr.com could not be reached to check this machine's connection. Try again when online.",
      );
      return 1;
    }
    if (state === "ok") {
      if (config.paused || !config.lastParsedAt) {
        const now = new Date().toISOString();
        save({
          ...config,
          paused: false,
          tokenTag: tokenTag(current.token),
          lastParsedAt: now,
          lastSyncAt: null,
          // Connected by the CLI or the extension, and new to this plugin:
          // its past here may be sent. Resumed after a pause: never.
          backfillUntil: fresh ? now : null,
          files: {},
        });
        console.log(
          "  This machine is already connected. Tracking starts now.",
        );
      } else {
        console.log("  This machine is already connected and tracked.");
      }
      console.log(
        "  To connect it to another inlinr account, run activation with --replace.",
      );
      return 0;
    }
    // Refused: the device was revoked. A new one replaces it below.
  }

  const init = await startDeviceFlow(
    config.apiUrl,
    hostname(),
    process.platform,
    editor,
  );

  // Opened before anything is printed. The link already carries the code, so
  // in the normal case nobody has to read the code at all — and reading it
  // out of a scrolling tool-call log is exactly what made this feel slow.
  openBrowser(init.verification_uri_complete);

  console.log("");
  console.log("  Approve this machine in the browser tab that just opened.");
  console.log(`  If it did not open: ${init.verification_uri_complete}`);
  console.log("");
  console.log(`  The code, if it asks: ${init.user_code}`);

  const deadline = Date.now() + init.expires_in * 1000;
  // The server's `interval` is a floor, not a schedule. Waiting a full five
  // seconds before even the first check makes an approval that already
  // happened feel like a hang; a short first poll costs one request.
  const wait = Math.max(1, init.interval) * 1000;
  let delay = 800;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, delay));
    delay = wait;
    const result = await pollDeviceToken(config.apiUrl, init.device_code);
    if (result.status === "ok") {
      // The clock starts now.
      //
      // Claude Code keeps every transcript it has ever written — a month of
      // them on the machine this was found on, 8000 edits. Uploading all of
      // that the moment somebody connects a plugin is not something they
      // asked for: it is months of past work, attributed to projects they
      // may not have wanted tracked, in one enormous request. A tracker
      // starts tracking when you turn it on.
      //
      // The token goes to config.toml, the machine's connection: the inlinr
      // CLI and the VS Code extension on this machine send with it too.
      const previous = new Set(
        [config.deviceToken, machineToken()].filter(Boolean),
      );
      saveMachineToken(result.token);
      const now = new Date().toISOString();
      save(
        {
          ...config,
          deviceToken: "",
          tokenTag: tokenTag(result.token),
          paused: false,
          lastParsedAt: now,
          // A machine this plugin tracked or paused before: its past
          // belongs to that connection, so no backfill under this one.
          backfillUntil: fresh ? now : null,
          files: {},
        },
        "set",
      );
      // The connection it replaces is no longer held anywhere on this
      // machine: revoked, so Settings does not keep a device nobody uses.
      previous.delete(result.token);
      for (const old of previous) await revokeDevice(config.apiUrl, old);
      console.log("  Activated. Tracking starts now.");
      console.log(
        "  The inlinr VS Code extension and CLI on this machine use this connection too.",
      );
      return 0;
    }
    if (result.status === "expired") break;
    if (result.status === "denied") {
      console.error(
        result.error === "invalid_grant"
          ? "  This code was already used or is unknown. Run activation again."
          : `  Activation failed: ${result.error}`,
      );
      // A refusal the server should never give a waiting code: ours to fix,
      // and the person, who sees only this line, may simply give up.
      await reportFailure(
        new Error(`device token refused: ${result.error}`),
        "activate",
      );
      return 1;
    }
  }
  console.error("  That code expired. Run activation again.");
  return 1;
}
