import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { hasClaudeCodeHooks, hasSetupLineHooks } from "../agents/setup";
import {
  type Config,
  machineBehavior,
  machineToken,
  token,
  tokenSource,
} from "../config";
import { logPath } from "../failure";
import { updateLines } from "../latest";
import { hasNew, sessionFiles } from "../sessions";
import type { AiTool } from "../transcript";
import { VERSION } from "../version";
import {
  claudeDir,
  cloudSession,
  cloudVerdict,
  companionInstalled,
} from "./cloud";
import { reachable } from "./session-check";

/**
 * Is this actually working?
 *
 * The question a plugin user has, and the one that took an hour to answer by
 * hand when a stale cache left an old build running against a newer
 * marketplace. Every line here is something that was guessed at during that:
 * which build is running, whether there is a token, when a sync last happened,
 * and how many transcripts are in scope.
 */
export async function status(config: Config): Promise<number> {
  if (process.env.CLAUDE_CODE_REMOTE === "true") return cloudStatus(config);
  const all = sessionFiles();
  const pending = all.filter((t) => hasNew(config, t)).length;
  const count = (tool: AiTool) => all.filter((t) => t.tool === tool).length;
  const source = tokenSource(config);
  const connected = config.paused
    ? "paused on this machine — /inlinr:activate resumes"
    : !source
      ? "not connected — run /inlinr:activate"
      : source.from === "machine"
        ? "connected (this machine's, shared with the inlinr CLI and VS Code)"
        : source.from === "plugin"
          ? "connected (this plugin's own; /inlinr:activate shares it)"
          : "connected (INLINR_TOKEN)";

  console.log("");
  console.log(`  Plugin      ${VERSION}`);
  for (const line of updateLines(VERSION, config.latest ?? null)) {
    console.log(`              ${line}`);
  }
  console.log(`  Machine     ${hostname()}`);
  console.log(`  Account     ${connected}`);
  if (
    source?.from === "plugin" &&
    machineToken() &&
    machineToken() !== source.token
  ) {
    console.log(
      "              the inlinr extension and CLI here use another connection (two devices, maybe two accounts)",
    );
  }
  const behavior = machineBehavior();
  if (behavior.pausedUntil) {
    console.log(
      `  Tracking    paused on this machine ${
        Number.isFinite(behavior.pausedUntil)
          ? `until ${new Date(behavior.pausedUntil).toLocaleString()}`
          : "until `inlinr resume` (or Resume tracking in VS Code)"
      }; nothing is sent`,
    );
  }
  if (behavior.hideFileNames || behavior.hideBranchNames) {
    const hidden = [
      behavior.hideFileNames ? "file names" : "",
      behavior.hideBranchNames ? "branches" : "",
    ].filter(Boolean);
    console.log(`  Hidden      ${hidden.join(" and ")} (config.toml)`);
  }
  console.log(
    `  Hooks       ${
      hasClaudeCodeHooks(claudeDir())
        ? "in Claude Code's settings, every local session is tracked"
        : "none — /inlinr:activate adds them to Claude Code's settings"
    }`,
  );
  console.log(`  Server      ${config.apiUrl}`);
  console.log(
    `  Last sync   ${config.lastSyncAt ? new Date(config.lastSyncAt).toLocaleString() : "never"}`,
  );
  console.log(
    `  Transcripts ${all.length} found, ${pending} with something new`,
  );
  console.log(
    `              Claude Code ${count("claude-code")}, Codex ${count("codex")}, Gemini CLI ${count("gemini-cli")}`,
  );

  if (token(config) && all.length === 0) {
    console.log("");
    console.log(
      "  No transcripts found. Claude Code writes them under ~/.claude/projects,",
    );
    console.log(
      "  so this is expected on a machine where you have not used it yet.",
    );
  }
  const log = logPath();
  if (existsSync(log)) {
    console.log("");
    console.log(`  Errors have been logged to ${log}`);
  }
  console.log("");
  return 0;
}

/**
 * The same question in a Claude Code cloud session, where two ways can
 * track it and neither sees the other: the setup line (a token here, and
 * its hooks) and the inlinr connector (inlinr-cloud's hooks, called by
 * claude.ai). Never "run /inlinr:activate": nothing signs in here.
 */
async function cloudStatus(config: Config): Promise<number> {
  const dir = claudeDir();
  const source = tokenSource(config);
  const hooks = hasSetupLineHooks(dir);
  const setupLine = Boolean(source) && hooks;
  const companion = companionInstalled(dir);
  const behavior = machineBehavior();
  const paused = config.paused || Boolean(behavior.pausedUntil);
  const up = setupLine ? await reachable(config.apiUrl) : null;
  const session = cloudSession();

  console.log("");
  console.log(`  Plugin      ${VERSION}`);
  for (const line of updateLines(VERSION, config.latest ?? null)) {
    console.log(`              ${line}`);
  }
  if (session) console.log(`  Session     ${session}`);
  console.log(
    `  Setup line  ${
      setupLine
        ? up
          ? "in this environment, inlinr.com reachable"
          : "in this environment, but inlinr.com cannot be reached from here"
        : hooks
          ? "its hooks, but no token: the plugin sends only once the connector claims the session"
          : source
            ? "a token, but no setup line's hooks run it"
            : "none in this environment"
    }`,
  );
  console.log(
    `  Connector   ${
      companion
        ? "inlinr-cloud installed: its hooks call the inlinr connector"
        : "inlinr-cloud not installed"
    }`,
  );
  console.log(
    `  Tracked     ${cloudVerdict({
      paused,
      setupLine,
      hooks,
      reachable: up,
      companion,
    })}`,
  );
  if (setupLine && config.lastSyncAt) {
    console.log(
      `  Last sync   ${new Date(config.lastSyncAt).toLocaleString()}`,
    );
  }
  console.log("");
  console.log(
    "  A session that works in no repository is counted in a project named scratch.",
  );
  const log = logPath();
  if (existsSync(log)) console.log(`  Errors have been logged to ${log}`);
  console.log("");
  return 0;
}
