/**
 * `activate --cloud`, and `status` in a cloud session: how Claude Code
 * cloud sessions get tracked.
 *
 * A cloud session starts in a fresh container, often outside any
 * repository (a project's threads). Signing in there with a link and a code
 * would leave one device per session, so nothing here signs in. Two ways
 * track it instead:
 *
 * - the inlinr connector on claude.ai, with the inlinr-cloud plugin, whose
 *   hooks call it: claude.ai makes the call, so no token sits in the
 *   container and no network setting is needed. Shown first.
 * - a setup line made in inlinr's Settings → Editors, pasted in one
 *   environment's Setup script: it installs this bundle with a token of its
 *   own, and sends the transcript's tokens and model too.
 *
 * Nothing here asks for a token. A token printed in a session ends up in its
 * transcript, so the line is only ever shown on inlinr.com, to its owner.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where the line is made. */
export function cloudSettingsUrl(apiUrl: string): string {
  return `${apiUrl}/dashboard/settings?section=editors`;
}

/** The connector's address, for claude.ai's custom connector. */
export function connectorUrl(apiUrl: string): string {
  return `${apiUrl}/api/mcp`;
}

/** Where inlinr-cloud is added from, on claude.ai. */
export const MARKETPLACE = "inlinrhq/inlinr-claude-code";

export function cloudSteps(apiUrl: string): string[] {
  return [
    "Two ways to track Claude Code cloud sessions. Nothing to sign in here.",
    "",
    "1. The inlinr connector, once for your claude.ai account (no token, no network setting):",
    `   a. On claude.ai, Settings → Connectors, add a custom connector named inlinr`,
    `      with the URL ${connectorUrl(apiUrl)}, then choose Allow on inlinr.com.`,
    `   b. Add the inlinr-cloud plugin: on claude.ai, Plugins, add the marketplace`,
    `      ${MARKETPLACE}, then add inlinr cloud. It updates itself.`,
    "   Every cloud session, in every environment, is then tracked: time, files and lines.",
    "",
    "2. Or a setup line, once per environment, which also sends tokens and the model:",
    `   a. Open ${cloudSettingsUrl(apiUrl)}, choose Add device, then Get the setup line.`,
    "   b. On claude.ai/code, open the settings of a cloud environment only you use",
    "      (the gear beside it) and paste the line into Setup script.",
    "      If its network access is Custom, add inlinr.com to the allowed domains.",
    "   The line holds a token: it stays on inlinr.com and in the environment's",
    "   settings, never in a repository or a chat.",
    "",
    "A session that works in no repository is counted in a project named scratch.",
  ];
}

/** What tracks this cloud session, as far as the container can tell. */
export type CloudWays = {
  /** Tracking is paused in this container (the plugin's or the machine's). */
  paused: boolean;
  /** The setup line's token is here, and its hooks run the sync. */
  setupLine: boolean;
  /** A setup line's hooks are here, with or without its token. */
  hooks?: boolean;
  /** Whether inlinr.com answers from here; null when not asked. */
  reachable: boolean | null;
  /** inlinr-cloud is installed: its hooks call the connector. */
  companion: boolean;
};

/**
 * Which way tracks this cloud session, in one line. The setup line wins
 * when its beats get through (inlinr.com then drops the connector's for the
 * session); the connector tracks whatever the network allows, provided it
 * is added on claude.ai, which only Claude can see (its `session_status`
 * tool).
 */
export function cloudVerdict(ways: CloudWays): string {
  if (ways.paused) {
    return "paused in this container: this plugin sends nothing for the rest of it, the next cloud session starts unpaused (the inlinr connector, if added, still tracks the session)";
  }
  if (ways.setupLine && ways.reachable !== false) {
    return ways.companion
      ? "by the setup line (this plugin sends it, tokens and model included); the connector steps aside"
      : "by the setup line (this plugin sends it, tokens and model included)";
  }
  if (ways.companion) {
    return ways.setupLine
      ? "by the inlinr connector (inlinr-cloud), if it is added on claude.ai: the setup line cannot reach inlinr.com from here"
      : "by the inlinr connector (inlinr-cloud), if it is added on claude.ai";
  }
  if (ways.setupLine) {
    return "not tracked: the setup line cannot reach inlinr.com (add inlinr.com to the environment's allowed domains), and inlinr-cloud is not installed. /inlinr:cloud shows both ways";
  }
  if (ways.hooks) {
    return "not tracked: the setup line's hooks are here but its token is not, and inlinr-cloud is not installed. /inlinr:cloud shows both ways";
  }
  return "not tracked: no setup line in this environment and no inlinr-cloud plugin. /inlinr:cloud shows both ways";
}

/**
 * The SHA-256 of the Anthropic account a cloud session runs for, sent as
 * `x-inlinr-cloud-account`: inlinr binds a cloud line to the first account
 * that uses it and refuses the others, so a line in an environment several
 * people use never files their work under its owner. The account id itself
 * never leaves the container. Empty outside the cloud.
 */
export function cloudAccountHeader(
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  if (env.CLAUDE_CODE_REMOTE !== "true") return {};
  const account = env.CLAUDE_CODE_ACCOUNT_UUID?.trim();
  if (!account) return {};
  return {
    "x-inlinr-cloud-account": createHash("sha256")
      .update(account)
      .digest("hex"),
  };
}

const SESSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The session a cloud container may send for with no token: its id, which
 * the plugin's `mcp_tool` hooks give the inlinr connector (`claim_session`),
 * so inlinr.com knows whose it is. Null outside a cloud session. The server
 * accepts the beats only once the session is claimed: until then a sync is
 * refused and its lines are read again next time.
 */
export function cloudSession(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (env.CLAUDE_CODE_REMOTE !== "true") return null;
  const id = env.CLAUDE_CODE_SESSION_ID?.trim() ?? "";
  return SESSION_ID.test(id) ? id.toLowerCase() : null;
}

/**
 * Whether `inlinr-cloud`, the companion plugin whose hook claims the session
 * through the connector, is installed here: from a marketplace
 * (`installed_plugins.json`, `cache/`) or synced from the claude.ai account
 * into a cloud container (`synced/<bucket>/<plugin>/`, named by its own
 * manifest, the folder having an id for a name).
 */
export function companionInstalled(claudeDir: string): boolean {
  const plugins = join(claudeDir, "plugins");
  try {
    const installed = JSON.parse(
      readFileSync(join(plugins, "installed_plugins.json"), "utf8"),
    ) as { plugins?: Record<string, unknown> };
    if (
      Object.keys(installed.plugins ?? {}).some((k) =>
        k.startsWith(`${COMPANION}@`),
      )
    )
      return true;
  } catch {}
  for (const bucket of list(join(plugins, "synced"))) {
    for (const plugin of list(join(plugins, "synced", bucket))) {
      try {
        const manifest = JSON.parse(
          readFileSync(
            join(
              plugins,
              "synced",
              bucket,
              plugin,
              ".claude-plugin",
              "plugin.json",
            ),
            "utf8",
          ),
        ) as { name?: unknown };
        if (manifest.name === COMPANION) return true;
      } catch {}
    }
  }
  return false;
}

const COMPANION = "inlinr-cloud";

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export function claudeDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), ".claude");
}
