#!/usr/bin/env node

// src/index.ts
import { spawn } from "node:child_process";

// src/agents/setup.ts
import {
  copyFileSync,
  existsSync as existsSync2,
  mkdirSync as mkdirSync2,
  readdirSync as readdirSync2,
  readFileSync as readFileSync3,
  writeFileSync as writeFileSync2
} from "node:fs";
import { join as join3 } from "node:path";

// src/config.ts
import { createHash } from "node:crypto";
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
function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0;i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0)
      return d < 0 ? -1 : 1;
  }
  return 0;
}
var FIX_TEXT = {
  privacy: "privacy fix",
  tracking: "tracking fix"
};
function updateLines(running, latest) {
  if (!latest || compareVersions(latest.version, running) <= 0)
    return [];
  const fixes = latest.fixes.map((f) => FIX_TEXT[f]);
  const what = fixes.length ? ` (${fixes.join(", ")})` : "";
  return [
    `${latest.version} is out${what}. To update:`,
    "claude plugin update inlinr@inlinr, then restart Claude Code",
    "(in a cloud session: claude.ai → Plugins → Manage marketplaces → Check for updates)"
  ];
}

// src/config.ts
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
function hasConfigFile() {
  return existsSync(configPath());
}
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
function token(config) {
  return tokenSource(config)?.token ?? "";
}
function tokenSource(config) {
  if (config.paused)
    return null;
  return connection(config);
}
function connection(config) {
  if (config.deviceToken)
    return { token: config.deviceToken, from: "plugin" };
  const machine = machineToken();
  if (machine)
    return { token: machine, from: "machine" };
  const env = process.env.INLINR_TOKEN?.trim();
  if (env)
    return { token: env, from: "env" };
  return null;
}
function tokenTag(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}
var TOKEN_SHAPE = /^in_d_[A-Za-z0-9_-]{16,128}$/;
var machinePath = () => join(configDir(), "config.toml");
function authTable(text) {
  const header = /^\s*\[auth\]\s*(#.*)?$/m.exec(text);
  if (!header)
    return null;
  const start = header.index + header[0].length;
  const next = /^\s*\[/m.exec(text.slice(start));
  return { start, end: next ? start + next.index : text.length };
}
var TOKEN_LINE = /^\s*device_token\s*=\s*(["'])([^"'\n]*)\1[^\n]*$/m;
function machineToken() {
  let text;
  try {
    text = readFileSync(machinePath(), "utf8");
  } catch {
    return "";
  }
  return readMachineToken(text);
}
function readMachineToken(text) {
  const table = authTable(text);
  if (!table)
    return "";
  const value = TOKEN_LINE.exec(text.slice(table.start, table.end))?.[2] ?? "";
  return TOKEN_SHAPE.test(value) ? value : "";
}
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
function withMachineToken(text, value) {
  if (value && !TOKEN_SHAPE.test(value)) {
    throw new Error("Refusing to save a token that is not an inlinr token.");
  }
  const line = `device_token = "${value}"`;
  const table = authTable(text);
  if (!table) {
    if (!value)
      return text;
    const sep = text === "" || text.endsWith(`

`) ? "" : text.endsWith(`
`) ? `
` : `

`;
    return `${text}${sep}[auth]
  ${line}
`;
  }
  const body = text.slice(table.start, table.end);
  const found = TOKEN_LINE.exec(body);
  const next = found ? body.replace(TOKEN_LINE, (m) => m.replace(/device_token[\s\S]*$/, line)) : `
  ${line}${body}`;
  return text.slice(0, table.start) + next + text.slice(table.end);
}
function saveMachineToken(value) {
  let text = "";
  try {
    text = readFileSync(machinePath(), "utf8");
  } catch {}
  const next = withMachineToken(text, value);
  if (next === text)
    return;
  mkdirSync(configDir(), { recursive: true, mode: 448 });
  const path = machinePath();
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, next, { encoding: "utf8", mode: 384 });
  replaceFile(tmp, path);
}
function save(config, token = "keep") {
  if (token === "keep") {
    config = {
      ...config,
      deviceToken: diskDeviceToken() ?? config.deviceToken
    };
  }
  const dir = configDir();
  mkdirSync(dir, { recursive: true });
  const path = configPath();
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}
`, {
    encoding: "utf8",
    mode: 384
  });
  replaceFile(tmp, path);
}
var BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
function replaceFile(tmp, path, rename = renameSync) {
  for (let attempt = 0;; attempt++) {
    try {
      rename(tmp, path);
      return;
    } catch (err) {
      const code = err.code ?? "";
      if (!BUSY.has(code) || attempt >= 7) {
        try {
          unlinkSync(tmp);
        } catch {}
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 << Math.min(attempt, 3));
    }
  }
}
function diskDeviceToken() {
  try {
    const raw = JSON.parse(readFileSync(configPath(), "utf8"));
    return typeof raw.deviceToken === "string" ? raw.deviceToken : "";
  } catch {
    return null;
  }
}
var SYNC_LOCK_STALE_MS = 5 * 60 * 1000;
function acquireSyncLock(now = Date.now()) {
  const dir = configDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "claude-code.lock");
  for (let attempt = 0;attempt < 2; attempt++) {
    try {
      closeSync(openSync(path, "wx", 384));
      return () => {
        try {
          unlinkSync(path);
        } catch {}
      };
    } catch (err) {
      if (err.code !== "EEXIST")
        throw err;
      let age = 0;
      try {
        age = now - statSync(path).mtimeMs;
      } catch {
        continue;
      }
      if (age < SYNC_LOCK_STALE_MS)
        return null;
      try {
        unlinkSync(path);
      } catch {}
    }
  }
  return null;
}
function touchSyncLock() {
  const now = new Date;
  try {
    utimesSync(join(configDir(), "claude-code.lock"), now, now);
  } catch {}
}

// src/agents/sources.ts
import { readdirSync, readFileSync as readFileSync2, statSync as statSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename, join as join2 } from "node:path";
function list(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true, encoding: "utf8" });
  } catch {
    return [];
  }
}
function stat(path) {
  try {
    const st = statSync2(path);
    return st.isFile() ? { size: st.size, mtime: st.mtime } : null;
  } catch {
    return null;
  }
}
function codexHome() {
  return process.env.CODEX_HOME?.trim() || join2(homedir2(), ".codex");
}
var ROLLOUT = /^rollout-.*\.jsonl$/;
function codexFiles(home = codexHome()) {
  const out = [];
  const add = (path) => {
    const st = stat(path);
    if (st)
      out.push({ tool: "codex", key: `codex:${basename(path)}`, path, ...st });
  };
  const sessions = join2(home, "sessions");
  for (const y of list(sessions)) {
    if (!y.isDirectory() || !/^\d{4}$/.test(y.name))
      continue;
    for (const m of list(join2(sessions, y.name))) {
      if (!m.isDirectory() || !/^\d{2}$/.test(m.name))
        continue;
      for (const d of list(join2(sessions, y.name, m.name))) {
        if (!d.isDirectory() || !/^\d{2}$/.test(d.name))
          continue;
        const dir = join2(sessions, y.name, m.name, d.name);
        for (const f of list(dir)) {
          if (f.isFile() && ROLLOUT.test(f.name))
            add(join2(dir, f.name));
        }
      }
    }
  }
  const archived = join2(home, "archived_sessions");
  for (const f of list(archived)) {
    if (f.isFile() && ROLLOUT.test(f.name))
      add(join2(archived, f.name));
  }
  return out;
}
function geminiHome() {
  return join2(homedir2(), ".gemini");
}
function geminiFiles(home = geminiHome()) {
  const out = [];
  const tmp = join2(home, "tmp");
  for (const p of list(tmp)) {
    if (!p.isDirectory())
      continue;
    const chats = join2(tmp, p.name, "chats");
    const files = list(chats).filter((f) => f.isFile() && /^session-.*\.jsonl$/.test(f.name));
    if (files.length === 0)
      continue;
    let root = "";
    try {
      root = readFileSync2(join2(tmp, p.name, ".project_root"), "utf8").trim();
    } catch {}
    for (const f of files) {
      const path = join2(chats, f.name);
      const st = stat(path);
      if (st)
        out.push({
          tool: "gemini-cli",
          key: path,
          path,
          ...st,
          ...root ? { root } : {}
        });
    }
  }
  return out;
}

// src/agents/setup.ts
var standalonePath = () => join3(configDir(), "agents.js");
function bundleVersion(source) {
  return /VERSION = "(\d+\.\d+\.\d+)"/.exec(source)?.[1] ?? null;
}
function older(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0;i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0))
      return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}
function installStandalone(self) {
  const target = standalonePath();
  mkdirSync2(configDir(), { recursive: true });
  if (self !== target)
    copyFileSync(self, target);
  return target;
}
function refreshStandalone(self, version) {
  const target = standalonePath();
  if (self === target || !existsSync2(target))
    return;
  const installed = bundleVersion(readFileSync3(target, "utf8"));
  if (installed && !older(installed, version))
    return;
  copyFileSync(self, target);
}
function codexNotify(node, script) {
  const argv = [node, script, "--from", "codex", "--detach"];
  return `notify = [${argv.map((a) => JSON.stringify(a)).join(", ")}]`;
}
function setupCodex(node, script, home = codexHome()) {
  const path = join3(home, "config.toml");
  let toml = "";
  try {
    toml = readFileSync3(path, "utf8");
  } catch {}
  const line = codexNotify(node, script);
  const existing = /^\s*notify\s*=.*$/m.exec(toml);
  if (existing) {
    if (existing[0].includes("--from")) {
      writeFileSync2(path, toml.replace(existing[0], line), "utf8");
      return { ok: true, message: `Updated notify in ${path}.` };
    }
    return {
      ok: false,
      message: `Codex already runs a program after each turn (notify in ${path}), and it takes only one. Run this from that program instead:

     ${JSON.stringify(node)} ${JSON.stringify(script)} --from codex --detach`
    };
  }
  mkdirSync2(home, { recursive: true });
  writeFileSync2(path, `${line}
${toml}`, "utf8");
  return { ok: true, message: `Added notify to ${path}.` };
}
var HOOK_NAME = "inlinr";
function geminiHooks(node, script) {
  return {
    hooks: [
      {
        name: HOOK_NAME,
        type: "command",
        command: `"${node}" "${script}" --from gemini-cli --detach`
      }
    ]
  };
}
function setupGemini(node, script, home = geminiHome()) {
  const path = join3(home, "settings.json");
  let settings = {};
  try {
    settings = JSON.parse(readFileSync3(path, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") {
      const hooks = {
        AfterAgent: [geminiHooks(node, script)],
        SessionEnd: [geminiHooks(node, script)]
      };
      return {
        ok: false,
        message: `Could not read ${path}. Add this under "hooks" yourself:

${JSON.stringify(hooks, null, 2)}`
      };
    }
  }
  const hooks = settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
  for (const event of ["AfterAgent", "SessionEnd"]) {
    const groups = Array.isArray(hooks[event]) ? hooks[event] : [];
    const others = groups.filter((g) => !g.hooks?.some((h) => h.name === HOOK_NAME));
    hooks[event] = [...others, geminiHooks(node, script)];
  }
  settings.hooks = hooks;
  mkdirSync2(home, { recursive: true });
  writeFileSync2(path, `${JSON.stringify(settings, null, 2)}
`, "utf8");
  return { ok: true, message: `Added the hooks to ${path}.` };
}
var CLAUDE_MARK = "--from claude-code";
var CLAUDE_EVENTS = {
  SessionStart: false,
  UserPromptSubmit: true,
  PostToolUse: true,
  SubagentStop: true,
  PreCompact: false,
  Stop: false,
  SessionEnd: false
};
function claudeCodeHooks(node, script) {
  const base = `"${node}" "${script}" ${CLAUDE_MARK}`;
  return Object.fromEntries(Object.entries(CLAUDE_EVENTS).map(([event, throttled]) => [
    event,
    {
      hooks: [
        {
          type: "command",
          command: throttled ? `${base} --throttle 120` : base,
          timeout: 20,
          async: true
        }
      ]
    }
  ]));
}
var ours = (h) => h.command?.includes(CLAUDE_MARK) ?? false;
function withoutOurs(hooks) {
  let found = false;
  const out = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) {
      out[event] = groups;
      continue;
    }
    const kept = [];
    for (const g of groups) {
      const list = Array.isArray(g.hooks) ? g.hooks : [];
      const rest = list.filter((h) => !ours(h));
      if (rest.length !== list.length)
        found = true;
      if (rest.length > 0 || list.length === 0)
        kept.push({ ...g, hooks: rest });
    }
    if (kept.length > 0)
      out[event] = kept;
  }
  return found ? out : null;
}
function readSettings(path) {
  try {
    const value = JSON.parse(readFileSync3(path, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? { ok: true, value } : { ok: false };
  } catch (err) {
    if (err.code === "ENOENT")
      return { ok: true, value: {} };
    return { ok: false };
  }
}
function hooksOf(settings) {
  return settings.hooks && typeof settings.hooks === "object" ? settings.hooks : {};
}
function setupClaudeCode(node, script, home) {
  const path = join3(home, "settings.json");
  const wanted = claudeCodeHooks(node, script);
  const settings = readSettings(path);
  if (!settings.ok) {
    const block = Object.fromEntries(Object.entries(wanted).map(([e, g]) => [e, [g]]));
    return {
      ok: false,
      message: `Could not read ${path}. Add this under "hooks" yourself:

${JSON.stringify(block, null, 2)}`
    };
  }
  const current = hooksOf(settings.value);
  const hooks = withoutOurs(current) ?? current;
  for (const [event, group] of Object.entries(wanted)) {
    hooks[event] = [
      ...Array.isArray(hooks[event]) ? hooks[event] : [],
      group
    ];
  }
  settings.value.hooks = hooks;
  mkdirSync2(home, { recursive: true });
  writeFileSync2(path, `${JSON.stringify(settings.value, null, 2)}
`, "utf8");
  return { ok: true, message: `Added inlinr's hooks to ${path}.` };
}
function removeClaudeCode(home) {
  const path = join3(home, "settings.json");
  const settings = readSettings(path);
  if (!settings.ok)
    return null;
  const hooks = withoutOurs(hooksOf(settings.value));
  if (!hooks)
    return null;
  if (Object.keys(hooks).length > 0)
    settings.value.hooks = hooks;
  else
    delete settings.value.hooks;
  writeFileSync2(path, `${JSON.stringify(settings.value, null, 2)}
`, "utf8");
  return { ok: true, message: `Removed inlinr's hooks from ${path}.` };
}
function hasClaudeCodeHooks(home) {
  const settings = readSettings(join3(home, "settings.json"));
  return settings.ok && withoutOurs(hooksOf(settings.value)) !== null;
}
function hasSetupLineHooks(home) {
  const settings = readSettings(join3(home, "settings.json"));
  if (!settings.ok)
    return false;
  return Object.values(hooksOf(settings.value)).some((groups) => Array.isArray(groups) && groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => typeof h?.command === "string" && h.command.includes(".inlinr/claude-code.js"))));
}
function newestPluginBundle(home) {
  const cache = join3(home, "plugins", "cache");
  let best = null;
  for (const market of safeList(cache)) {
    const plugin = join3(cache, market, "inlinr");
    for (const version of safeList(plugin)) {
      if (!/^\d+\.\d+\.\d+$/.test(version))
        continue;
      const path = join3(plugin, version, "dist", "index.js");
      if (!existsSync2(path))
        continue;
      if (!best || older(best.version, version))
        best = { path, version };
    }
  }
  return best;
}
function safeList(dir) {
  try {
    return readdirSync2(dir);
  } catch {
    return [];
  }
}
function refreshFromPlugin(self, version, home) {
  if (self !== standalonePath())
    return;
  const newest = newestPluginBundle(home);
  if (!newest || !older(version, newest.version))
    return;
  copyFileSync(newest.path, self);
}

// src/commands/activate.ts
import { execFileSync } from "node:child_process";
import { hostname } from "node:os";

// src/api.ts
import { dirname } from "node:path";

// src/commands/cloud.ts
import { createHash as createHash2 } from "node:crypto";
import { readdirSync as readdirSync3, readFileSync as readFileSync4 } from "node:fs";
import { homedir as homedir3 } from "node:os";
import { join as join4 } from "node:path";
function cloudSettingsUrl(apiUrl) {
  return `${apiUrl}/dashboard/settings?section=editors`;
}
function connectorUrl(apiUrl) {
  return `${apiUrl}/api/mcp`;
}
var MARKETPLACE = "inlinrhq/inlinr-claude-code";
function cloudSteps(apiUrl) {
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
    "A session that works in no repository is counted in a project named scratch."
  ];
}
function cloudVerdict(ways) {
  if (ways.paused) {
    return "paused in this container: this plugin sends nothing for the rest of it, the next cloud session starts unpaused (the inlinr connector, if added, still tracks the session)";
  }
  if (ways.setupLine && ways.reachable !== false) {
    return ways.companion ? "by the setup line (this plugin sends it, tokens and model included); the connector steps aside" : "by the setup line (this plugin sends it, tokens and model included)";
  }
  if (ways.companion) {
    return ways.setupLine ? "by the inlinr connector (inlinr-cloud), if it is added on claude.ai: the setup line cannot reach inlinr.com from here" : "by the inlinr connector (inlinr-cloud), if it is added on claude.ai";
  }
  if (ways.setupLine) {
    return "not tracked: the setup line cannot reach inlinr.com (add inlinr.com to the environment's allowed domains), and inlinr-cloud is not installed. /inlinr:cloud shows both ways";
  }
  if (ways.hooks) {
    return "not tracked: the setup line's hooks are here but its token is not, and inlinr-cloud is not installed. /inlinr:cloud shows both ways";
  }
  return "not tracked: no setup line in this environment and no inlinr-cloud plugin. /inlinr:cloud shows both ways";
}
function cloudAccountHeader(env = process.env) {
  if (env.CLAUDE_CODE_REMOTE !== "true")
    return {};
  const account = env.CLAUDE_CODE_ACCOUNT_UUID?.trim();
  if (!account)
    return {};
  return {
    "x-inlinr-cloud-account": createHash2("sha256").update(account).digest("hex")
  };
}
var SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function cloudSession(env = process.env) {
  if (env.CLAUDE_CODE_REMOTE !== "true")
    return null;
  const id = env.CLAUDE_CODE_SESSION_ID?.trim() ?? "";
  return SESSION_ID.test(id) ? id.toLowerCase() : null;
}
function companionInstalled(claudeDir) {
  const plugins = join4(claudeDir, "plugins");
  try {
    const installed = JSON.parse(readFileSync4(join4(plugins, "installed_plugins.json"), "utf8"));
    if (Object.keys(installed.plugins ?? {}).some((k) => k.startsWith(`${COMPANION}@`)))
      return true;
  } catch {}
  for (const bucket of list2(join4(plugins, "synced"))) {
    for (const plugin of list2(join4(plugins, "synced", bucket))) {
      try {
        const manifest = JSON.parse(readFileSync4(join4(plugins, "synced", bucket, plugin, ".claude-plugin", "plugin.json"), "utf8"));
        if (manifest.name === COMPANION)
          return true;
      } catch {}
    }
  }
  return false;
}
var COMPANION = "inlinr-cloud";
function list2(dir) {
  try {
    return readdirSync3(dir);
  } catch {
    return [];
  }
}
function claudeDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR?.trim() || join4(homedir3(), ".claude");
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
async function startDeviceFlow(apiUrl, hostname, platform, editor = "claude-code") {
  const res = await fetch(`${apiUrl}/api/auth/device`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: hostname,
      editor,
      platform
    })
  });
  if (!res.ok) {
    const err = new Error(`could not start activation (HTTP ${res.status})`);
    if (passing(res.status))
      Object.assign(err, { status: res.status });
    throw err;
  }
  return await res.json();
}
var passing = (status) => status === 429 || status >= 500;
var POLL_TIMEOUT_MS = 1e4;
async function pollDeviceToken(apiUrl, deviceCode) {
  let res;
  try {
    res = await fetch(`${apiUrl}/api/auth/device/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device_code: deviceCode }),
      signal: AbortSignal.timeout(POLL_TIMEOUT_MS)
    });
  } catch {
    return { status: "pending" };
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok && typeof body.access_token === "string") {
    return { status: "ok", token: body.access_token };
  }
  if (body.error === "authorization_pending")
    return { status: "pending" };
  if (passing(res.status))
    return { status: "pending" };
  if (body.error === "expired_token")
    return { status: "expired" };
  return {
    status: "denied",
    error: typeof body.error === "string" ? body.error : `HTTP ${res.status}`
  };
}
var COALESCE_WINDOW_MS = 2 * 60 * 1000;
function coalesceEdits(edits) {
  const byBucket = new Map;
  for (const edit of edits) {
    const at = Date.parse(edit.timestamp);
    if (Number.isNaN(at))
      continue;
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
    if (at > Date.parse(found.timestamp))
      found.timestamp = edit.timestamp;
  }
  return [...byBucket.values()].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}
function projectOf(repo) {
  return repo.remote ? { project_git_remote: repo.remote } : { project: repo.project };
}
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
function toHeartbeats(session, resolve, pluginVersion, memory = {}, outside = null) {
  const plugin = `claude-code-inlinr/${pluginVersion}`;
  const base = {
    editor: session.tool,
    plugin,
    ai_tool: session.tool,
    ai_session: session.id,
    ...session.model ? { ai_model: session.model } : {}
  };
  const real = (r) => r?.remote ? r : null;
  let seen;
  const seenHere = () => {
    if (seen === undefined)
      seen = real(session.cwd ? resolve(session.cwd) : null) ?? session.activity.map((a) => real(a.cwd ? resolve(a.cwd) : null)).find((r) => r != null) ?? session.edits.map((e) => real(resolve(dirname(e.path)))).find((r) => r != null) ?? session.activity.flatMap(ownPaths).map((p) => real(resolve(p))).find((r) => r != null) ?? null;
    return seen;
  };
  let home;
  const homeRepo = () => {
    if (home === undefined)
      home = seenHere() ?? real(memory.home ? resolve(memory.home) : null) ?? null;
    return home;
  };
  const attach = (r) => {
    if (!r || r.remote)
      return r;
    const to = homeRepo();
    return to ? { ...to, root: r.root, branch: r.branch || to.branch } : r;
  };
  const edits = coalesceEdits(session.edits).flatMap((edit) => {
    const repo = attach(resolve(dirname(edit.path)) ?? (edit.cwd ? resolve(edit.cwd) : null)) ?? (outside ? homeRepo() ?? outside : null);
    return repo ? [{ edit, repo }] : [];
  });
  const beats = edits.map(({ edit, repo }) => ({
    ...base,
    entity: repoPath(edit.path, repo.root),
    type: "file",
    time: Date.parse(edit.timestamp) / 1000,
    category: "coding",
    ...projectOf(repo),
    ...repo.branch ? { branch: repo.branch } : {},
    is_write: true,
    lines_added: edit.linesAdded,
    lines_deleted: edit.linesRemoved,
    ai_lines_added: edit.linesAdded,
    ai_lines_deleted: edit.linesRemoved,
    ai_line_changes: edit.lineChanges
  }));
  const touched = (a) => {
    for (const p of ownPaths(a)) {
      const r = attach(resolve(p));
      if (r && (r.remote || r.project !== SCRATCH_PROJECT))
        return r;
    }
    return null;
  };
  const marks = [];
  for (const { edit, repo } of edits) {
    if (repo !== outside)
      marks.push({ at: Date.parse(edit.timestamp), repo });
  }
  for (const a of session.activity) {
    const here = attach(a.cwd ? resolve(a.cwd) : null);
    const repo = here && (here.remote || here.project !== SCRATCH_PROJECT) ? here : touched(a);
    if (repo)
      marks.push({ at: Date.parse(a.at), repo, reach: NAMED_REACH_MS });
  }
  const nearest = (at) => {
    let best = null;
    let bestGap = Number.POSITIVE_INFINITY;
    for (const m of marks) {
      const gap = Math.abs(m.at - at);
      if (m.reach !== undefined && gap > m.reach)
        continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = m.repo;
      }
    }
    return best;
  };
  const windows = new Map;
  for (const a of session.activity) {
    const at = Date.parse(a.at);
    if (Number.isNaN(at))
      continue;
    const repo = attach(a.cwd ? resolve(a.cwd) : null) ?? touched(a) ?? nearest(at) ?? (outside ? homeRepo() ?? outside : null);
    if (!repo)
      continue;
    const key = `${repo.remote}|${repo.project}|${Math.floor(at / ACTIVITY_WINDOW_MS)}`;
    const found = windows.get(key);
    if (found && found.time * 1000 >= at)
      continue;
    windows.set(key, {
      ...base,
      entity: session.tool,
      type: "app",
      time: at / 1000,
      category: "ai-coding",
      ...projectOf(repo),
      ...repo.branch ? { branch: repo.branch } : {}
    });
  }
  const activity = [...windows.values()].sort((a, b) => a.time - b.time);
  beats.push(...activity);
  const t = session.tokens;
  const anyTokens = t.input > 0 || t.output > 0 || t.cacheRead > 0 || t.cacheWrite > 0;
  const last = activity.at(-1);
  if (anyTokens && last) {
    last.ai_input_tokens = t.input;
    last.ai_output_tokens = t.output;
    last.ai_cache_read_tokens = t.cacheRead;
    last.ai_cache_write_tokens = t.cacheWrite;
  }
  const here = seenHere();
  if (here)
    memory.home = here.root;
  return beats.sort((a, b) => a.time - b.time);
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
  const auth = typeof as === "string" ? { authorization: `Bearer ${as}` } : ("token" in as) ? { authorization: `Bearer ${as.token}` } : { "x-inlinr-session": as.session };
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
async function revokeDevice(apiUrl, token) {
  try {
    const res = await fetch(`${apiUrl}/api/auth/device/revoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...cloudAccountHeader() }
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function checkToken(apiUrl, token) {
  try {
    const res = await fetch(`${apiUrl}/api/v1/me/today`, {
      headers: { authorization: `Bearer ${token}`, ...cloudAccountHeader() },
      signal: AbortSignal.timeout(5000)
    });
    if (res.status === 401)
      return "refused";
    if (res.status === 403)
      return "ok";
    return res.ok ? "ok" : "unreachable";
  } catch {
    return "unreachable";
  }
}

// src/failure.ts
import { appendFileSync, mkdirSync as mkdirSync4, readFileSync as readFileSync6 } from "node:fs";
import { join as join6 } from "node:path";

// src/report.ts
import { mkdirSync as mkdirSync3, readFileSync as readFileSync5, writeFileSync as writeFileSync3 } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join5 } from "node:path";
var RESEND_AFTER_MS = 24 * 60 * 60 * 1000;
var FORGET_AFTER_MS = 7 * RESEND_AFTER_MS;
var TIMEOUT_MS = 3000;
function reportsEnabled(env, configToml) {
  const off = (v) => v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";
  if (env.INLINR_ERROR_REPORTS === "0")
    return false;
  if (off(env.DISABLE_ERROR_REPORTING) || off(env.DISABLE_TELEMETRY) || off(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC)) {
    return false;
  }
  return !(configToml && /^\s*error_reports\s*=\s*false\b/m.test(configToml));
}
function isServersOrNetworks(err) {
  if (!(err instanceof Error))
    return false;
  if (typeof err.status === "number")
    return true;
  if (err.name === "AbortError" || err.name === "TimeoutError")
    return true;
  if (err instanceof TypeError && err.message === "fetch failed")
    return true;
  const code = err.code;
  return typeof code === "string" && /^(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_)/.test(code);
}
function scrubHome(text, home = homedir4()) {
  if (home.length < 3)
    return text;
  return text.split(home).join("~").split(home.replace(/\\/g, "/")).join("~");
}
function signature(context, message) {
  return `${context}
${message.replace(/\d{4,}/g, "#")}`;
}
function readSent(path) {
  try {
    const raw = JSON.parse(readFileSync5(path, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch {
    return {};
  }
}
async function reportError(context, err, opts) {
  try {
    if (!opts.enabled || isServersOrNetworks(err))
      return;
    const error = err instanceof Error ? err : new Error(String(err));
    const message = scrubHome(error.message);
    const key = signature(context, message);
    const t = (opts.now ?? Date.now)();
    const sent = readSent(opts.statePath);
    const last = sent[key];
    if (last !== undefined && t - last < RESEND_AFTER_MS)
      return;
    sent[key] = t;
    for (const [k, at] of Object.entries(sent)) {
      if (t - at > FORGET_AFTER_MS)
        delete sent[k];
    }
    try {
      mkdirSync3(join5(opts.statePath, ".."), { recursive: true });
      writeFileSync3(opts.statePath, JSON.stringify(sent), { mode: 384 });
    } catch {}
    const body = JSON.stringify({
      source: "claude-code",
      version: `claude-code-inlinr/${opts.version}`,
      platform: `${process.platform}-${process.arch}`,
      editor: "claude-code",
      context,
      message,
      stack: error.stack ? scrubHome(error.stack) : null
    });
    const send = opts.send ?? ((url, b) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: b,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    }));
    await send(`${opts.apiUrl}/api/v1/plugin-errors`, body);
  } catch {}
}

// src/version.ts
var VERSION = "0.12.1";

// src/failure.ts
var logPath = () => join6(configDir(), "claude-code.log");
function logFailure(err) {
  try {
    const line = `${new Date().toISOString()} ${err?.message ?? String(err)}
`;
    mkdirSync4(configDir(), { recursive: true });
    appendFileSync(logPath(), line, "utf8");
  } catch {}
}
async function reportFailure(err, context = "sync") {
  let configToml = null;
  try {
    configToml = readFileSync6(join6(configDir(), "config.toml"), "utf8");
  } catch {}
  await reportError(context, err, {
    apiUrl: load().apiUrl,
    version: VERSION,
    enabled: reportsEnabled(process.env, configToml),
    statePath: join6(configDir(), "error-reports-claude-code.json")
  });
}

// src/commands/activate.ts
function openBrowser(url) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    execFileSync(cmd, args, { stdio: "ignore", timeout: 5000 });
  } catch {}
}
async function activate(config, {
  cloud = false,
  replace = false,
  editor = "claude-code"
} = {}) {
  const fresh = !hasConfigFile();
  if (cloud || process.env.CLAUDE_CODE_REMOTE === "true") {
    console.log("");
    for (const line of cloudSteps(config.apiUrl))
      console.log(`  ${line}`);
    return 0;
  }
  const current = connection(config);
  if (current && current.from !== "env" && !replace) {
    const state = await checkToken(config.apiUrl, current.token);
    if (state === "unreachable") {
      console.error("  inlinr.com could not be reached to check this machine's connection. Try again when online.");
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
          backfillUntil: fresh ? now : null,
          files: {}
        });
        console.log("  This machine is already connected. Tracking starts now.");
      } else {
        console.log("  This machine is already connected and tracked.");
      }
      console.log("  To connect it to another inlinr account, run activation with --replace.");
      return 0;
    }
  }
  const init = await startDeviceFlow(config.apiUrl, hostname(), process.platform, editor);
  openBrowser(init.verification_uri_complete);
  console.log("");
  console.log("  Approve this machine in the browser tab that just opened.");
  console.log(`  If it did not open: ${init.verification_uri_complete}`);
  console.log("");
  console.log(`  The code, if it asks: ${init.user_code}`);
  const deadline = Date.now() + init.expires_in * 1000;
  const wait = Math.max(1, init.interval) * 1000;
  let delay = 800;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, delay));
    delay = wait;
    const result = await pollDeviceToken(config.apiUrl, init.device_code);
    if (result.status === "ok") {
      const previous = new Set([config.deviceToken, machineToken()].filter(Boolean));
      saveMachineToken(result.token);
      const now = new Date().toISOString();
      save({
        ...config,
        deviceToken: "",
        tokenTag: tokenTag(result.token),
        paused: false,
        lastParsedAt: now,
        backfillUntil: fresh ? now : null,
        files: {}
      }, "set");
      previous.delete(result.token);
      for (const old of previous)
        await revokeDevice(config.apiUrl, old);
      console.log("  Activated. Tracking starts now.");
      console.log("  The inlinr VS Code extension and CLI on this machine use this connection too.");
      return 0;
    }
    if (result.status === "expired")
      break;
    if (result.status === "denied") {
      console.error(result.error === "invalid_grant" ? "  This code was already used or is unknown. Run activation again." : `  Activation failed: ${result.error}`);
      await reportFailure(new Error(`device token refused: ${result.error}`), "activate");
      return 1;
    }
  }
  console.error("  That code expired. Run activation again.");
  return 1;
}

// src/repo.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { existsSync as existsSync3, statSync as statSync3 } from "node:fs";
import { basename as basename2, dirname as dirname2 } from "node:path";

// src/remote.ts
var BARE_SECRET = /^[^/\\@:\s]+:[^/\\@\s]+@(?=[^/\\@:\s]+\.[^/\\@:\s]+[:/])/;
var SECRET_PARAM = /^[^=]*(?:token|secret|passw|pwd|auth|key|sig)[^=]*=/i;
function withoutCredentials(remote) {
  const s = remote.trim();
  const colon = s.indexOf("://");
  if (colon === -1)
    return s.replace(BARE_SECRET, "");
  const scheme = s.slice(0, colon);
  const rest = s.slice(colon + 3);
  const end = rest.search(/[/?#]/);
  let authority = end === -1 ? rest : rest.slice(0, end);
  if (!authority.includes("@") && /^[^[\]:]*:(?!\d*$)/.test(authority)) {
    authority = rest.match(/^.*[^/]@/s)?.[0] ?? authority;
  }
  const at = authority.lastIndexOf("@");
  const user = /(?:https?|ftps?)$/i.test(scheme) ? "" : authority.slice(0, Math.max(at, 0)).split(":")[0];
  const address = rest.slice(at + 1).replace(/\?[^#]*/, (query) => {
    const params = query.slice(1).split("&");
    const kept = params.filter((p) => !SECRET_PARAM.test(p));
    if (kept.length === params.length)
      return query;
    return kept.length > 0 ? `?${kept.join("&")}` : "";
  });
  return `${scheme}://${user ? `${user}@` : ""}${address}`;
}

// src/repo.ts
function git(cwd, args) {
  try {
    return execFileSync2("git", args, {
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
    const remote = withoutCredentials(git(root, ["remote", "get-url", "origin"]) || firstRemote(root));
    const project = remote ? undefined : isTemporaryRoot(root) ? SCRATCH_PROJECT : basename2(root);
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
    while (d && !existsSync3(d)) {
      const up = dirname2(d);
      if (up === d)
        return null;
      d = up;
    }
    if (!d)
      return null;
    try {
      if (statSync3(d).isFile())
        d = dirname2(d);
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

// src/sessions.ts
import {
  closeSync as closeSync2,
  openSync as openSync2,
  readdirSync as readdirSync4,
  readSync,
  statSync as statSync4
} from "node:fs";
import { homedir as homedir5 } from "node:os";
import { join as join7 } from "node:path";
function claudeProjectsDir() {
  const override = process.env.CLAUDE_CONFIG_DIR?.trim();
  return join7(override || join7(homedir5(), ".claude"), "projects");
}
function transcripts() {
  const root = claudeProjectsDir();
  const out = [];
  const walk = (dir, subagent) => {
    let entries;
    try {
      entries = readdirSync4(dir, { withFileTypes: true, encoding: "utf8" });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join7(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "tool-results")
          continue;
        walk(full, subagent || e.name === "subagents");
        continue;
      }
      if (!e.name.endsWith(".jsonl"))
        continue;
      try {
        const st = statSync4(full);
        out.push({
          tool: "claude-code",
          key: full,
          path: full,
          size: st.size,
          mtime: st.mtime,
          subagent
        });
      } catch {}
    }
  };
  walk(root, false);
  return out;
}
function sessionFiles() {
  return [...transcripts(), ...codexFiles(), ...geminiFiles()];
}
function readFrom(path, offset, size) {
  const length = size - offset;
  if (length <= 0)
    return { text: "", end: offset };
  const buf = Buffer.alloc(length);
  const fd = openSync2(path, "r");
  let read = 0;
  try {
    read = readSync(fd, buf, 0, length, offset);
  } finally {
    closeSync2(fd);
  }
  const last = buf.subarray(0, read).lastIndexOf(10);
  if (last < 0)
    return { text: "", end: offset };
  return {
    text: buf.subarray(0, last + 1).toString("utf8"),
    end: offset + last + 1
  };
}
function hasNew(config, t) {
  const state = config.files[t.key];
  if (state)
    return t.size !== state.offset;
  const since = config.lastParsedAt ? Date.parse(config.lastParsedAt) : Number.NaN;
  return Number.isNaN(since) || t.mtime.getTime() > since;
}

// src/transcript.ts
var emptyTokens = () => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0
});
var n = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
function parseTranscript(content, options = {}) {
  const sinceMs = options.since ? options.since.getTime() : null;
  const untilMs = options.until ? options.until.getTime() : null;
  let id = "";
  let cwd = "";
  let model = "";
  const tokens = emptyTokens();
  const edits = [];
  const activity = [];
  let firstSeen = null;
  let lastSeen = null;
  let carry = options.carry ?? null;
  const seen = new Map;
  if (carry)
    seen.set(carry.id, carry);
  for (const raw of content.split(`
`)) {
    const line = raw.trim();
    if (!line)
      continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain === true && !options.subagent)
      continue;
    const ts = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
    if (Number.isNaN(ts))
      continue;
    if (typeof entry.sessionId === "string" && entry.sessionId)
      id = entry.sessionId;
    if (typeof entry.cwd === "string" && entry.cwd)
      cwd = entry.cwd;
    if (sinceMs !== null && ts <= sinceMs)
      continue;
    if (untilMs !== null && ts > untilMs)
      continue;
    const message = entry.message;
    const result = entry.toolUseResult;
    if (!message && !result)
      continue;
    if (firstSeen === null || ts < firstSeen)
      firstSeen = ts;
    if (lastSeen === null || ts > lastSeen)
      lastSeen = ts;
    const at = new Date(ts).toISOString();
    const paths = toolPaths(message);
    activity.push(paths.length > 0 ? { at, cwd, paths } : { at, cwd });
    if (message && typeof message.model === "string" && message.model && !message.model.startsWith("<")) {
      model = message.model;
    }
    const usage = message?.usage ?? entry.usage ?? null;
    if (usage) {
      const next = {
        input: n(usage.input_tokens),
        cacheRead: n(usage.cache_read_input_tokens),
        cacheWrite: n(usage.cache_creation_input_tokens),
        output: n(usage.output_tokens)
      };
      const key = typeof message?.id === "string" && message.id ? message.id : "";
      const before = key && seen.get(key) || emptyTokens();
      tokens.input += next.input - before.input;
      tokens.cacheRead += next.cacheRead - before.cacheRead;
      tokens.cacheWrite += next.cacheWrite - before.cacheWrite;
      tokens.output += next.output - before.output;
      if (key)
        seen.set(key, next);
      carry = key ? { id: key, ...next } : null;
    }
    const path = editedPath(result);
    if (result && path) {
      const { added, removed } = editedLines(result);
      edits.push({
        path,
        timestamp: at,
        lineChanges: added - removed,
        linesAdded: added,
        linesRemoved: removed,
        cwd
      });
    }
  }
  if (!id)
    return null;
  return {
    tool: "claude-code",
    id,
    cwd,
    model,
    tokens,
    edits,
    activity,
    firstSeen: firstSeen === null ? null : new Date(firstSeen).toISOString(),
    lastSeen: lastSeen === null ? null : new Date(lastSeen).toISOString(),
    carry
  };
}
function editedPath(result) {
  if (!result || result.staged === true)
    return null;
  if (typeof result.filePath === "string" && result.filePath)
    return result.filePath;
  return typeof result.notebook_path === "string" && result.notebook_path && !result.error ? result.notebook_path : null;
}
var textLines = (text) => {
  const lines = text.split(`
`);
  if (lines[lines.length - 1] === "")
    lines.pop();
  return lines;
};
function editedLines(result) {
  if (typeof result.notebook_path === "string")
    return notebookLines(result);
  if (result.type === "create" && typeof result.content === "string")
    return { added: textLines(result.content).length, removed: 0 };
  let added = 0;
  let removed = 0;
  for (const hunk of Array.isArray(result.structuredPatch) ? result.structuredPatch : []) {
    if (!Array.isArray(hunk?.lines))
      continue;
    for (const line of hunk.lines) {
      if (typeof line !== "string")
        continue;
      if (line.startsWith("+"))
        added++;
      else if (line.startsWith("-"))
        removed++;
    }
  }
  return { added, removed };
}
function cellLines(notebook) {
  if (typeof notebook !== "string")
    return null;
  try {
    const cells = JSON.parse(notebook).cells;
    if (!Array.isArray(cells))
      return null;
    return cells.flatMap((cell) => {
      const source = cell?.source;
      return textLines(Array.isArray(source) ? source.join("") : String(source ?? ""));
    });
  } catch {
    return null;
  }
}
function notebookLines(result) {
  const before = cellLines(result.original_file);
  const after = cellLines(result.updated_file);
  if (before && after)
    return changedLines(before, after);
  const { edit_mode: mode, old_source: old, new_source: source } = result;
  const text = (v) => typeof v === "string" ? textLines(v) : [];
  if (mode === "insert")
    return changedLines([], text(source));
  if (typeof old !== "string")
    return { added: 0, removed: 0 };
  return changedLines(text(old), mode === "delete" ? [] : text(source));
}
var MAX_DIFF_CELLS = 4000000;
function changedLines(before, after) {
  let start = 0;
  let a = before.length;
  let b = after.length;
  while (start < a && start < b && before[start] === after[start])
    start++;
  while (a > start && b > start && before[a - 1] === after[b - 1]) {
    a--;
    b--;
  }
  const old = before.slice(start, a);
  const now = after.slice(start, b);
  let kept = new Array(now.length + 1).fill(0);
  if (old.length * now.length <= MAX_DIFF_CELLS) {
    for (const line of old) {
      const next = [0];
      for (let i = 0;i < now.length; i++)
        next.push(line === now[i] ? (kept[i] ?? 0) + 1 : Math.max(next[i] ?? 0, kept[i + 1] ?? 0));
      kept = next;
    }
  }
  const same = kept[now.length] ?? 0;
  return { added: now.length - same, removed: old.length - same };
}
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
function isEmpty(session) {
  return session.edits.length === 0 && session.activity.length === 0 && session.tokens.input === 0 && session.tokens.output === 0 && session.tokens.cacheRead === 0 && session.tokens.cacheWrite === 0;
}

// src/commands/backfill.ts
var DAY_MS = 86400000;
var BACKFILL_DAYS = 30;
var MAX_FILE_BYTES = 256 * 1024 * 1024;
var MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
var LOCK_WAIT_MS = 30000;
function backfillRefusal(config) {
  if (process.env.CLAUDE_CODE_REMOTE === "true")
    return "cloud";
  if (config.paused)
    return "paused";
  const source = tokenSource(config);
  if (!source || !config.lastParsedAt)
    return "not-connected";
  if (!config.backfillUntil)
    return "done";
  if (source.from === "env" || config.tokenTag !== tokenTag(source.token))
    return "done";
  if (machineBehavior().pausedUntil)
    return "machine-paused";
  return null;
}
var SAY = {
  cloud: "A cloud session has no past transcripts on this machine to send.",
  "not-connected": "This machine is not connected: run /inlinr:activate first.",
  paused: "Tracking is paused here: nothing is sent.",
  done: "Nothing to send: the days before activation can only be sent once, right after this plugin first connects a machine.",
  "machine-paused": "This machine is paused (inlinr pause): nothing is sent."
};
function hourOf(line) {
  const m = /"timestamp":"(\d{4}-\d{2}-\d{2}T\d{2})/.exec(line);
  return m?.[1] ?? null;
}
async function waitForLock() {
  const end = Date.now() + LOCK_WAIT_MS;
  for (;; ) {
    const release = acquireSyncLock();
    if (release || Date.now() >= end)
      return release;
    await new Promise((r) => setTimeout(r, 500));
  }
}
async function backfill(start) {
  const early = backfillRefusal(start);
  if (early) {
    console.log(`  ${SAY[early]}`);
    return early === "not-connected" ? 1 : 0;
  }
  const release = await waitForLock();
  if (!release) {
    console.log("  inlinr is sending this machine's work right now. Try again in a minute.");
    return 1;
  }
  try {
    const config = load();
    const refusal = backfillRefusal(config);
    if (refusal) {
      console.log(`  ${SAY[refusal]}`);
      return refusal === "not-connected" ? 1 : 0;
    }
    const source = tokenSource(config);
    const until = new Date(config.backfillUntil);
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
    const files = transcripts().filter((t) => t.mtime.getTime() > from.getTime()).sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    for (const t of files) {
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
      let text;
      try {
        text = readFrom(t.path, 0, t.size).text;
      } catch {
        continue;
      }
      const hours = new Map;
      for (const line of text.split(`
`)) {
        const hour = hourOf(line);
        if (!hour)
          continue;
        const group = hours.get(hour);
        if (group)
          group.push(line);
        else
          hours.set(hour, [line]);
      }
      const beats = [];
      let carry = null;
      const memory = {};
      for (const lines of hours.values()) {
        const session = parseTranscript(lines.join(`
`), {
          since: from,
          until,
          carry,
          subagent: t.subagent
        });
        if (!session)
          continue;
        carry = session.carry;
        if (isEmpty(session))
          continue;
        beats.push(...toHeartbeats(session, resolve, VERSION, memory, null));
      }
      const now = load();
      if (backfillRefusal(now)) {
        console.log("  Stopped: tracking was paused or the machine signed out meanwhile.");
        break;
      }
      const sendable = hideNames(beats, machineBehavior());
      if (sendable.length === 0)
        continue;
      const result = await sendHeartbeats(config.apiUrl, { token: source?.token ?? "" }, sendable);
      sent += sendable.length;
      accepted += result.accepted;
    }
    done();
    const days = Math.round((until.getTime() - from.getTime()) / DAY_MS);
    console.log(sent === 0 ? `  Nothing from Claude Code in the ${days} days before activation.` : `  Sent the Claude Code work of the ${days} days before activation (${accepted} records).`);
    if (tooLarge > 0)
      console.log(`  ${tooLarge} transcript${tooLarge === 1 ? " was" : "s were"} too large to read and left out.`);
    if (overBudget > 0)
      console.log(`  ${overBudget} older transcript${overBudget === 1 ? " was" : "s were"} left out: the first 1 GB, newest first, is read at most.`);
    return 0;
  } finally {
    release();
  }
}

// src/commands/deactivate.ts
async function deactivate(config, mode) {
  const source = connection(config);
  if (!source) {
    console.log("  This machine is not connected.");
    return 0;
  }
  if (source.from === "env") {
    console.log("  This machine uses INLINR_TOKEN. Remove it from the environment to stop tracking.");
    return 0;
  }
  if (!mode) {
    console.log("  Two ways to stop, nothing changed yet:");
    console.log("  --pause    stop tracking Claude Code, Codex and Gemini CLI here; the inlinr extension and CLI keep this machine's connection");
    console.log("  --machine  disconnect this machine: the token is revoked and every inlinr plugin on it stops");
    return 0;
  }
  if (mode === "pause") {
    save({
      ...config,
      paused: true,
      lastParsedAt: null,
      backfillUntil: null,
      files: {}
    });
    console.log("  Paused. Claude Code, Codex and Gemini CLI are no longer tracked on this machine; /inlinr:activate resumes from that moment.");
    if (source.from === "machine") {
      console.log("  The inlinr extension and CLI keep this machine's connection.");
    }
    return 0;
  }
  const revoked = await revokeDevice(config.apiUrl, source.token);
  if (machineToken() === source.token)
    saveMachineToken("");
  save({
    ...config,
    deviceToken: "",
    tokenTag: null,
    paused: false,
    lastParsedAt: null,
    lastSyncAt: null,
    backfillUntil: null,
    files: {}
  }, "set");
  console.log(revoked ? "  Disconnected. The device has been revoked on inlinr.com too." : "  Disconnected locally. inlinr.com could not be reached, so remove the device from Settings when you can.");
  const removed = removeClaudeCode(claudeDir());
  if (removed)
    console.log(`  ${removed.message}`);
  if (machineToken()) {
    console.log("  This machine is still connected through the inlinr extension or CLI with another token. Run /inlinr:deactivate --machine again to disconnect it too, or --pause to stop only Claude Code.");
  } else if (source.from === "machine") {
    console.log("  The inlinr extension and CLI on this machine shared this connection: they are signed out too.");
  }
  return 0;
}

// src/commands/session-check.ts
import { readFileSync as readFileSync7 } from "node:fs";

// src/notice.ts
function sessionNotice(connected, lastLogLine, now = Date.now()) {
  if (!connected) {
    return [
      "inlinr (time tracking plugin) is installed but this machine is not connected to an inlinr account, so nothing is being tracked.",
      "Mention this to the user once, briefly, at a natural point in your first reply, and offer to connect it.",
      "If they agree, use the inlinr:activate skill."
    ].join(" ");
  }
  const m = lastLogLine?.match(/^(\S+) .*HTTP 401/);
  if (m?.[1]) {
    const at = Date.parse(m[1]);
    if (Number.isFinite(at) && now - at < 48 * 3600 * 1000) {
      return [
        "inlinr (time tracking plugin) is installed but inlinr.com refused this machine's token: the device was probably removed from the account, so nothing is being tracked.",
        "Mention this to the user once, briefly, and offer to reconnect it with the inlinr:activate skill."
      ].join(" ");
    }
  }
  return null;
}
function cloudNotice(state, settingsUrl) {
  if (state === "blocked")
    return [
      "inlinr: this Claude Code cloud session cannot reach inlinr.com (time tracking): the network access of its environment does not allow that domain, so its time is not sent.",
      "Mention this to the user once, briefly, at a natural point in your first reply.",
      "To fix it: on claude.ai/code, open the settings of this cloud environment (the gear beside it), set its network access to Custom and add inlinr.com to the allowed domains; the next session is tracked. Or, with no network setting at all: on claude.ai, Plugins, Add, Add a marketplace inlinrhq/inlinr-claude-code, add inlinr cloud from it, then on inlinr cloud choose Finish setup and Connect beside inlinr (keep the detected sign-in choices) and allow it on inlinr.com; the plugin brings the inlinr connector."
    ].join(" ");
  const why = state === "refused" ? "inlinr.com refused this cloud environment's setup line (revoked, or made by another claude.ai account), so this session is not tracked." : "this Claude Code cloud session is not tracked by inlinr (time tracking): its environment has no inlinr setup line, and the inlinr cloud plugin (inlinr-cloud) is not installed.";
  const line = `open ${settingsUrl}, choose Add device then Get the setup line, and paste it into the Setup script of this cloud environment (claude.ai/code, the gear beside the environment), adding inlinr.com to its allowed domains if its network access is Custom.`;
  return [
    `inlinr: ${why}`,
    "Mention this to the user once, briefly, at a natural point in your first reply.",
    state === "refused" ? `To track this environment again: ${line}` : [
      "Two ways to track it.",
      `With no token and no network setting: on claude.ai, Plugins, Add, Add a marketplace inlinrhq/inlinr-claude-code, add inlinr cloud from it, then on inlinr cloud choose Finish setup and Connect beside inlinr (keep the detected sign-in choices) and allow it on inlinr.com. The plugin brings the inlinr connector (if the user already added a connector named inlinr by hand, claude.ai attaches it) and every cloud session is then tracked.`,
      `Or, for one environment: ${line}`
    ].join(" "),
    "Never ask the user to paste the line or a token into this chat."
  ].join(" ");
}
function sharedConnectionNotice() {
  return [
    "inlinr (time tracking plugin) now tracks Claude Code sessions on this machine, using the connection the inlinr extension or CLI made here (one connection per machine).",
    "Mention this to the user once, briefly, in your first reply.",
    "If they do not want Claude Code tracked here, run the inlinr:deactivate skill and choose to pause; the extension keeps tracking."
  ].join(" ");
}

// src/commands/session-check.ts
function lastLogLine() {
  try {
    const lines = readFileSync7(logPath(), "utf8").trim().split(`
`);
    return lines[lines.length - 1] || null;
  } catch {
    return null;
  }
}
async function cloudSessionNotice(connected, apiUrl) {
  const url = cloudSettingsUrl(apiUrl);
  if (companionInstalled(claudeDir()))
    return null;
  if (!connected)
    return cloudNotice("no-token", url);
  if (!await reachable(apiUrl))
    return cloudNotice("blocked", url);
  const m = lastLogLine()?.match(/^(\S+) .*HTTP 401/);
  const at = m?.[1] ? Date.parse(m[1]) : Number.NaN;
  return Number.isFinite(at) && Date.now() - at < 48 * 3600 * 1000 ? cloudNotice("refused", url) : null;
}
async function reachable(apiUrl, timeoutMs = 2500) {
  try {
    await fetch(apiUrl, {
      method: "HEAD",
      signal: AbortSignal.timeout(timeoutMs)
    });
    return true;
  } catch {
    return false;
  }
}
async function sessionCheck(config) {
  if (config.paused)
    return 0;
  const source = tokenSource(config);
  const notice = process.env.CLAUDE_CODE_REMOTE === "true" ? await cloudSessionNotice(Boolean(source), config.apiUrl) : source?.from === "machine" && !config.lastParsedAt ? sharedConnectionNotice() : sessionNotice(Boolean(source), lastLogLine());
  if (notice) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: notice
      }
    }));
  }
  return 0;
}

// src/commands/setup.ts
import { resolve } from "node:path";
var self = () => resolve(process.argv[1] ?? "");
var NAMES = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "gemini-cli": "Gemini CLI"
};
function setup(tool, remove = false) {
  if (tool !== "claude-code" && tool !== "codex" && tool !== "gemini-cli") {
    console.error("  Usage: setup claude-code | setup codex | setup gemini-cli");
    return 2;
  }
  if (remove) {
    if (tool !== "claude-code") {
      console.error("  --remove is for setup claude-code only.");
      return 2;
    }
    const removed = removeClaudeCode(claudeDir());
    console.log("");
    console.log(`  ${removed?.message ?? "No inlinr hook in Claude Code's settings."}`);
    console.log("");
    return 0;
  }
  const script = installStandalone(self());
  const result = tool === "claude-code" ? setupClaudeCode(process.execPath, script, claudeDir()) : tool === "codex" ? setupCodex(process.execPath, script) : setupGemini(process.execPath, script);
  console.log("");
  console.log(`  ${result.message}`);
  if (result.ok) {
    console.log(tool === "claude-code" ? "  Every Claude Code session on this machine now sends its time to inlinr, from the next one on." : `  ${NAMES[tool]} now sends its sessions to inlinr after each turn.`);
  }
  console.log("");
  return result.ok ? 0 : 1;
}

// src/commands/status.ts
import { existsSync as existsSync4 } from "node:fs";
import { hostname as hostname2 } from "node:os";
async function status(config) {
  if (process.env.CLAUDE_CODE_REMOTE === "true")
    return cloudStatus(config);
  const all = sessionFiles();
  const pending = all.filter((t) => hasNew(config, t)).length;
  const count = (tool) => all.filter((t) => t.tool === tool).length;
  const source = tokenSource(config);
  const connected = config.paused ? "paused on this machine — /inlinr:activate resumes" : !source ? "not connected — run /inlinr:activate" : source.from === "machine" ? "connected (this machine's, shared with the inlinr CLI and VS Code)" : source.from === "plugin" ? "connected (this plugin's own; /inlinr:activate shares it)" : "connected (INLINR_TOKEN)";
  console.log("");
  console.log(`  Plugin      ${VERSION}`);
  for (const line of updateLines(VERSION, config.latest ?? null)) {
    console.log(`              ${line}`);
  }
  console.log(`  Machine     ${hostname2()}`);
  console.log(`  Account     ${connected}`);
  if (source?.from === "plugin" && machineToken() && machineToken() !== source.token) {
    console.log("              the inlinr extension and CLI here use another connection (two devices, maybe two accounts)");
  }
  const behavior = machineBehavior();
  if (behavior.pausedUntil) {
    console.log(`  Tracking    paused on this machine ${Number.isFinite(behavior.pausedUntil) ? `until ${new Date(behavior.pausedUntil).toLocaleString()}` : "until `inlinr resume` (or Resume tracking in VS Code)"}; nothing is sent`);
  }
  if (behavior.hideFileNames || behavior.hideBranchNames) {
    const hidden = [
      behavior.hideFileNames ? "file names" : "",
      behavior.hideBranchNames ? "branches" : ""
    ].filter(Boolean);
    console.log(`  Hidden      ${hidden.join(" and ")} (config.toml)`);
  }
  console.log(`  Hooks       ${hasClaudeCodeHooks(claudeDir()) ? "in Claude Code's settings, every local session is tracked" : "none — /inlinr:activate adds them to Claude Code's settings"}`);
  console.log(`  Server      ${config.apiUrl}`);
  console.log(`  Last sync   ${config.lastSyncAt ? new Date(config.lastSyncAt).toLocaleString() : "never"}`);
  console.log(`  Transcripts ${all.length} found, ${pending} with something new`);
  console.log(`              Claude Code ${count("claude-code")}, Codex ${count("codex")}, Gemini CLI ${count("gemini-cli")}`);
  if (token(config) && all.length === 0) {
    console.log("");
    console.log("  No transcripts found. Claude Code writes them under ~/.claude/projects,");
    console.log("  so this is expected on a machine where you have not used it yet.");
  }
  const log = logPath();
  if (existsSync4(log)) {
    console.log("");
    console.log(`  Errors have been logged to ${log}`);
  }
  console.log("");
  return 0;
}
async function cloudStatus(config) {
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
  if (session)
    console.log(`  Session     ${session}`);
  console.log(`  Setup line  ${setupLine ? up ? "in this environment, inlinr.com reachable" : "in this environment, but inlinr.com cannot be reached from here" : hooks ? "its hooks, but no token: the plugin sends only once the connector claims the session" : source ? "a token, but no setup line's hooks run it" : "none in this environment"}`);
  console.log(`  Connector   ${companion ? "inlinr-cloud installed: its hooks call the inlinr connector" : "inlinr-cloud not installed"}`);
  console.log(`  Tracked     ${cloudVerdict({
    paused,
    setupLine,
    hooks,
    reachable: up,
    companion
  })}`);
  if (setupLine && config.lastSyncAt) {
    console.log(`  Last sync   ${new Date(config.lastSyncAt).toLocaleString()}`);
  }
  console.log("");
  console.log("  A session that works in no repository is counted in a project named scratch.");
  const log = logPath();
  if (existsSync4(log))
    console.log(`  Errors have been logged to ${log}`);
  console.log("");
  return 0;
}

// src/agents/codex.ts
import { posix, win32 } from "node:path";
var emptyCodexState = () => ({
  sessionId: "",
  cwd: "",
  model: "",
  startedAt: null,
  lastTotal: null,
  records: false,
  pending: {}
});
var PENDING_TTL_MS = 10 * 60 * 1000;
var n2 = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
var str = (v) => typeof v === "string" ? v : "";
function codexTokens(usage) {
  if (!usage)
    return emptyTokens();
  const cacheRead = n2(usage.cached_input_tokens);
  const cacheWrite = n2(usage.cache_write_input_tokens);
  return {
    input: Math.max(0, n2(usage.input_tokens) - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite,
    output: n2(usage.output_tokens)
  };
}
var WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;
function parsePatch(patch, cwd) {
  const files = [];
  const style = WINDOWS_PATH.test(cwd) ? win32 : posix;
  const where = (p) => style.isAbsolute(p) || !cwd ? p : style.resolve(cwd, p);
  let current = null;
  for (const raw of patch.split(`
`)) {
    const line = raw.replace(/\r$/, "");
    const file = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line);
    if (file) {
      current = { path: where((file[1] ?? "").trim()), added: 0, removed: 0 };
      files.push(current);
      continue;
    }
    const move = /^\*\*\* Move to: (.+)$/.exec(line);
    if (move && current) {
      current.path = where((move[1] ?? "").trim());
      continue;
    }
    if (line.startsWith("***")) {
      current = null;
      continue;
    }
    if (!current)
      continue;
    if (line.startsWith("+"))
      current.added++;
    else if (line.startsWith("-"))
      current.removed++;
  }
  return files;
}
function patchOf(payload) {
  if (payload.name !== "apply_patch")
    return null;
  if (payload.type === "custom_tool_call")
    return str(payload.input) || null;
  if (payload.type === "function_call") {
    try {
      const args = JSON.parse(str(payload.arguments));
      return str(args.input) || str(args.patch) || null;
    } catch {
      return null;
    }
  }
  return null;
}
function applied(output) {
  const text = typeof output === "string" ? output : output && typeof output === "object" ? JSON.stringify(output) : "";
  return /Success\. Updated the following files|Exit code: 0\b|"exit_code":\s*0\b/.test(text);
}
function parseCodex(content, options = {}) {
  const state = {
    ...emptyCodexState(),
    ...options.state,
    pending: { ...options.state?.pending }
  };
  const sinceMs = options.since ? options.since.getTime() : null;
  const tokens = emptyTokens();
  const edits = [];
  const activity = [];
  let firstSeen = null;
  let lastSeen = null;
  const add = (t) => {
    tokens.input += t.input;
    tokens.cacheRead += t.cacheRead;
    tokens.cacheWrite += t.cacheWrite;
    tokens.output += t.output;
  };
  const commit = (callId, at) => {
    const patch = state.pending[callId];
    delete state.pending[callId];
    if (!patch)
      return;
    for (const f of patch.edits) {
      edits.push({
        path: f.path,
        timestamp: at,
        lineChanges: f.added - f.removed,
        linesAdded: f.added,
        linesRemoved: f.removed,
        cwd: patch.cwd
      });
    }
  };
  for (const raw of content.split(`
`)) {
    const line = raw.trim();
    if (!line)
      continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = entry.payload && typeof entry.payload === "object" ? entry.payload : null;
    if (!payload)
      continue;
    const ts = Date.parse(str(entry.timestamp));
    if (Number.isNaN(ts))
      continue;
    if (entry.type === "session_meta") {
      state.sessionId = str(payload.id) || str(payload.session_id);
      state.cwd = str(payload.cwd) || state.cwd;
      state.startedAt = str(payload.timestamp) || new Date(ts).toISOString();
      continue;
    }
    if (entry.type === "turn_context") {
      state.cwd = str(payload.cwd) || state.cwd;
      state.model = str(payload.model) || state.model;
      continue;
    }
    const started = state.startedAt ? Date.parse(state.startedAt) : Number.NaN;
    if (!Number.isNaN(started) && ts < started)
      continue;
    if (sinceMs !== null && ts <= sinceMs)
      continue;
    const at = new Date(ts).toISOString();
    if (entry.type === "token_usage_record") {
      state.records = true;
      add(codexTokens(payload.usage));
      continue;
    }
    if (entry.type === "event_msg") {
      if (payload.type === "token_count") {
        if (state.records)
          continue;
        const info = payload.info;
        if (!info)
          continue;
        const total = info.total_token_usage?.total_tokens;
        if (typeof total === "number") {
          if (total === state.lastTotal)
            continue;
          state.lastTotal = total;
        }
        add(codexTokens(info.last_token_usage));
        continue;
      }
      if (payload.type === "patch_apply_end") {
        const id = str(payload.call_id);
        if (payload.success === true)
          commit(id, at);
        else
          delete state.pending[id];
      }
    } else if (entry.type === "response_item") {
      const patch = patchOf(payload);
      const callId = str(payload.call_id);
      if (patch !== null && callId) {
        state.pending[callId] = {
          at,
          cwd: state.cwd,
          edits: parsePatch(patch, state.cwd)
        };
      } else if ((payload.type === "custom_tool_call_output" || payload.type === "function_call_output") && state.pending[callId]) {
        if (applied(payload.output))
          commit(callId, at);
        else
          delete state.pending[callId];
      }
    } else {
      continue;
    }
    if (firstSeen === null || ts < firstSeen)
      firstSeen = ts;
    if (lastSeen === null || ts > lastSeen)
      lastSeen = ts;
    activity.push({ at, cwd: state.cwd });
  }
  const newest = lastSeen ?? Date.now();
  for (const [id, p] of Object.entries(state.pending)) {
    if (newest - Date.parse(p.at) > PENDING_TTL_MS)
      delete state.pending[id];
  }
  if (!state.sessionId)
    return { session: null, state };
  return {
    session: {
      tool: "codex",
      id: state.sessionId,
      cwd: state.cwd,
      model: state.model,
      tokens,
      edits,
      activity,
      firstSeen: firstSeen === null ? null : new Date(firstSeen).toISOString(),
      lastSeen: lastSeen === null ? null : new Date(lastSeen).toISOString(),
      carry: null
    },
    state
  };
}
// src/agents/gemini.ts
var KEEP_IDS = 200;
var emptyGeminiState = () => ({
  sessionId: "",
  messages: {},
  toolCalls: []
});
var EDIT_TOOLS = new Set(["write_file", "replace", "edit", "smart_edit"]);
var n3 = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
var str2 = (v) => typeof v === "string" ? v : "";
function geminiTokens(t) {
  if (!t)
    return emptyTokens();
  const cacheRead = n3(t.cached);
  return {
    input: Math.max(0, n3(t.input) - cacheRead),
    cacheRead,
    cacheWrite: 0,
    output: n3(t.output) + n3(t.thoughts)
  };
}
function parseGemini(content, options = {}) {
  const prior = options.state ?? emptyGeminiState();
  const messages = new Map(Object.entries(prior.messages));
  const toolCalls = new Set(prior.toolCalls);
  let sessionId = prior.sessionId;
  let model = "";
  const cwd = options.root ?? "";
  const sinceMs = options.since ? options.since.getTime() : null;
  const tokens = emptyTokens();
  const edits = [];
  const activity = [];
  let firstSeen = null;
  let lastSeen = null;
  const seen = (ts) => {
    if (firstSeen === null || ts < firstSeen)
      firstSeen = ts;
    if (lastSeen === null || ts > lastSeen)
      lastSeen = ts;
    activity.push({ at: new Date(ts).toISOString(), cwd });
  };
  for (const raw of content.split(`
`)) {
    const line = raw.trim();
    if (!line)
      continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record || typeof record !== "object")
      continue;
    if (typeof record.sessionId === "string" && record.id === undefined) {
      sessionId = record.sessionId || sessionId;
      continue;
    }
    if (typeof record.id !== "string" || "$patch" in record)
      continue;
    const type = record.type;
    if (type !== "user" && type !== "gemini")
      continue;
    const ts = Date.parse(str2(record.timestamp));
    if (Number.isNaN(ts))
      continue;
    const fresh = sinceMs === null || ts > sinceMs;
    if (fresh && !messages.has(record.id))
      seen(ts);
    if (type !== "gemini")
      continue;
    if (typeof record.model === "string" && record.model)
      model = record.model;
    const next = geminiTokens(record.tokens);
    const before = messages.get(record.id);
    if (fresh || before) {
      const was = before ?? emptyTokens();
      tokens.input += next.input - was.input;
      tokens.cacheRead += next.cacheRead - was.cacheRead;
      tokens.cacheWrite += next.cacheWrite - was.cacheWrite;
      tokens.output += next.output - was.output;
      messages.delete(record.id);
      messages.set(record.id, next);
    }
    const calls = Array.isArray(record.toolCalls) ? record.toolCalls : [];
    for (const call of calls) {
      const id = str2(call.id);
      if (!id || toolCalls.has(id) || call.status !== "success")
        continue;
      const at = Date.parse(str2(call.timestamp)) || ts;
      if (sinceMs !== null && at <= sinceMs)
        continue;
      toolCalls.add(id);
      seen(at);
      if (!EDIT_TOOLS.has(str2(call.name)))
        continue;
      const args = call.args ?? {};
      const path = str2(args.file_path) || str2(args.absolute_path) || str2(args.path);
      if (!path)
        continue;
      const stat = call.resultDisplay?.diffStat ?? null;
      const added = n3(stat?.model_added_lines);
      const removed = n3(stat?.model_removed_lines);
      edits.push({
        path,
        timestamp: new Date(at).toISOString(),
        lineChanges: added - removed,
        linesAdded: added,
        linesRemoved: removed,
        cwd
      });
    }
  }
  const state = {
    sessionId,
    messages: Object.fromEntries([...messages].slice(-KEEP_IDS)),
    toolCalls: [...toolCalls].slice(-KEEP_IDS)
  };
  if (!sessionId)
    return { session: null, state };
  return {
    session: {
      tool: "gemini-cli",
      id: sessionId,
      cwd,
      model,
      tokens,
      edits,
      activity,
      firstSeen: firstSeen === null ? null : new Date(firstSeen).toISOString(),
      lastSeen: lastSeen === null ? null : new Date(lastSeen).toISOString(),
      carry: null
    },
    state
  };
}
// src/commands/sync.ts
async function sync(config, throttleSeconds) {
  const source = tokenSource(config);
  const deviceToken = source?.token ?? "";
  const session = deviceToken || config.paused ? null : cloudSession();
  if (!deviceToken && !session) {
    return 0;
  }
  if (source?.from === "plugin" && !machineToken()) {
    try {
      saveMachineToken(deviceToken);
      config = { ...config, deviceToken: "" };
      save(config, "set");
    } catch {}
  }
  const tag = tokenTag(deviceToken || `session:${session}`);
  const otherToken = config.tokenTag != null && config.tokenTag !== tag;
  if (!config.lastParsedAt || otherToken) {
    save({
      ...config,
      tokenTag: tag,
      lastParsedAt: new Date().toISOString(),
      lastSyncAt: null,
      backfillUntil: null,
      files: otherToken ? {} : config.files
    });
    return 0;
  }
  if (throttleSeconds > 0 && config.lastSyncAt) {
    const age = Date.now() - Date.parse(config.lastSyncAt);
    if (Number.isFinite(age) && age < throttleSeconds * 1000)
      return 0;
  }
  const since = new Date(config.lastParsedAt);
  const all = sessionFiles();
  const files = {};
  const beats = [];
  const resolve = repoResolver();
  const outside = process.env.CLAUDE_CODE_REMOTE === "true" ? { remote: "", project: SCRATCH_PROJECT, root: "", branch: "" } : null;
  for (const t of all) {
    const state = config.files[t.key];
    if (!hasNew(config, t)) {
      if (state)
        files[t.key] = state;
      continue;
    }
    const offset = state && state.offset <= t.size ? state.offset : 0;
    let chunk;
    try {
      chunk = readFrom(t.path, offset, t.size);
    } catch {
      if (state)
        files[t.key] = state;
      continue;
    }
    const floor = state ? null : since;
    const resumed = state && offset > 0 ? state : null;
    let session;
    if (t.tool === "codex") {
      const read = parseCodex(chunk.text, {
        since: floor,
        state: resumed?.agent ?? emptyCodexState()
      });
      session = read.session;
      files[t.key] = { offset: chunk.end, agent: read.state };
    } else if (t.tool === "gemini-cli") {
      const read = parseGemini(chunk.text, {
        since: floor,
        state: resumed?.agent ?? emptyGeminiState(),
        root: t.root
      });
      session = read.session;
      files[t.key] = { offset: chunk.end, agent: read.state };
    } else {
      session = parseTranscript(chunk.text, {
        since: floor,
        carry: resumed?.carry ?? null,
        subagent: t.subagent
      });
      files[t.key] = {
        offset: chunk.end,
        carry: session?.carry ?? state?.carry ?? null
      };
    }
    const kept = files[t.key];
    if (kept && state?.home)
      kept.home = state.home;
    if (!session || isEmpty(session))
      continue;
    const memory = { home: state?.home };
    beats.push(...toHeartbeats(session, resolve, VERSION, memory, outside));
    if (kept && memory.home)
      kept.home = memory.home;
  }
  const behavior = machineBehavior();
  const sendable = behavior.pausedUntil ? [] : hideNames(beats, behavior);
  let latest = config.latest ?? null;
  if (sendable.length > 0) {
    try {
      ({ latest } = await sendHeartbeats(config.apiUrl, deviceToken ? { token: deviceToken } : { session: session ?? "" }, sendable));
      latest ??= config.latest ?? null;
    } catch (err) {
      if (session && err.status === 401)
        return 0;
      throw err;
    }
  }
  save({
    ...config,
    tokenTag: tag,
    latest,
    files,
    lastSyncAt: new Date().toISOString()
  });
  return 0;
}

// src/index.ts
async function main() {
  const args = process.argv.slice(2);
  const config = load();
  if (args[0] === "activate") {
    const e = args.indexOf("--editor");
    const editor = e >= 0 ? args[e + 1] : "claude-code";
    if (editor !== "claude-code" && editor !== "codex" && editor !== "gemini-cli") {
      console.error("  --editor takes claude-code, codex or gemini-cli.");
      return 2;
    }
    return activate(config, {
      cloud: args[1] === "--cloud",
      replace: args.includes("--replace"),
      editor
    });
  }
  if (args[0] === "setup")
    return setup(args[1], args.includes("--remove"));
  if (args[0] === "deactivate") {
    const mode = args.includes("--machine") ? "machine" : args.includes("--pause") ? "pause" : null;
    return deactivate(config, mode);
  }
  if (args[0] === "status")
    return status(config);
  if (args[0] === "backfill")
    return backfill(config);
  if (args[0] === "session-check")
    return sessionCheck(config);
  if (args[0] === "--version") {
    console.log(VERSION);
    return 0;
  }
  if (args.includes("--detach")) {
    spawn(process.execPath, [self(), ...args.filter((a) => a !== "--detach")], {
      detached: true,
      stdio: "ignore",
      windowsHide: true
    }).unref();
    if (args.includes("gemini-cli"))
      console.log("{}");
    return 0;
  }
  try {
    if (process.env.CLAUDE_PLUGIN_ROOT)
      refreshStandalone(self(), VERSION);
    else
      refreshFromPlugin(self(), VERSION, claudeDir());
  } catch {}
  const i = args.indexOf("--throttle");
  const throttle = i >= 0 ? Number(args[i + 1] ?? 0) : 0;
  const release = acquireSyncLock();
  if (!release)
    return 0;
  try {
    return await sync(load(), Number.isFinite(throttle) ? throttle : 0);
  } finally {
    release();
  }
}
var INTERACTIVE = new Set(["activate", "deactivate", "status", "setup"]);
main().then((code) => process.exit(code)).catch(async (err) => {
  logFailure(err);
  if (process.argv[2] === "activate" || process.argv[2] === "deactivate" || process.argv[2] === "setup") {
    console.error(`  ${err.message}`);
    if (process.argv[2] === "activate")
      await reportFailure(err, "activate");
    process.exit(1);
  }
  if (!INTERACTIVE.has(process.argv[2] ?? ""))
    await reportFailure(err);
  if (process.argv[2] === "backfill") {
    console.error(`  Not everything was sent (${err.message}). Run it again: what already landed is not counted twice.`);
    process.exit(1);
  }
  process.exit(0);
});
