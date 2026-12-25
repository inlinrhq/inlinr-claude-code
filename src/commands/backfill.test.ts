import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  acquireSyncLock,
  load,
  save,
  saveMachineToken,
  tokenTag,
} from "../config";
import { activate } from "./activate";
import { backfill, backfillRefusal } from "./backfill";
import { deactivate } from "./deactivate";

const TOKEN = "in_d_backfill_test_token_aaaaaaaaaa";
const DAY = 86_400_000;

let home = "";
let repo = "";
type Sent = {
  time: number;
  entity: string;
  branch?: string;
  ai_output_tokens?: number;
};
let sent: Sent[] = [];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
const realLog = console.log;

function line(at: number, id: string, tokens = 10) {
  return JSON.stringify({
    timestamp: new Date(at).toISOString(),
    sessionId: "s1",
    cwd: repo,
    message: {
      id,
      role: "assistant",
      model: "claude-opus-5",
      usage: { output_tokens: tokens },
    },
  });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "inlinr-backfill-"));
  for (const k of [
    "INLINR_HOME",
    "HOME",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "INLINR_TOKEN",
    "CLAUDE_CODE_REMOTE",
  ])
    saved[k] = process.env[k];
  process.env.INLINR_HOME = join(home, ".inlinr");
  process.env.HOME = home;
  process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
  process.env.CODEX_HOME = home;
  delete process.env.INLINR_TOKEN;
  delete process.env.CLAUDE_CODE_REMOTE;
  repo = join(home, "shop");
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", [
    "-C",
    repo,
    "remote",
    "add",
    "origin",
    "git@github.com:acme/shop.git",
  ]);
  sent = [];
  globalThis.fetch = (async (
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    // `activate` checks the token with a GET; only beats have a body.
    if (!init?.body) return Response.json({});
    const beats = JSON.parse(String(init.body)) as Sent[];
    sent.push(...beats);
    return Response.json({ accepted: beats.length });
  }) as typeof fetch;
  console.log = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.log = realLog;
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});

/** A machine this plugin connects for the first time, an hour ago. */
async function firstActivation() {
  saveMachineToken(TOKEN);
  expect(await activate(load())).toBe(0);
  return Date.parse(load().lastParsedAt as string);
}

function transcript(lines: string[]) {
  const dir = join(home, ".claude", "projects", "shop");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "s1.jsonl"), `${lines.join("\n")}\n`);
}

const tokens = () =>
  sent.reduce((sum, b) => sum + (b.ai_output_tokens ?? 0), 0);

test("sends the 30 days before activation, nothing older or after", async () => {
  const activated = await firstActivation();
  const now = Date.now();
  transcript([
    line(now - 40 * DAY, "old"),
    line(now - 10 * DAY, "inside"),
    line(now + 60_000, "after"),
  ]);
  expect(await backfill(load())).toBe(0);
  expect(sent.length).toBeGreaterThan(0);
  for (const b of sent) {
    expect(b.time * 1000).toBeGreaterThan(now - 30 * DAY);
    expect(b.time * 1000).toBeLessThanOrEqual(activated);
  }
  expect(tokens()).toBe(10);
  expect(load().backfillUntil).toBeNull();
});

test("runs once", async () => {
  await firstActivation();
  transcript([line(Date.now() - 2 * DAY, "inside")]);
  await backfill(load());
  const first = sent.length;
  expect(first).toBeGreaterThan(0);
  await backfill(load());
  expect(sent.length).toBe(first);
  expect(backfillRefusal(load())).toBe("done");
});

test("is open to a machine the CLI or the extension connected", async () => {
  // config.toml has the token, this plugin never ran here.
  await firstActivation();
  expect(backfillRefusal(load())).toBeNull();
});

test("is not offered to a machine this plugin tracked before 0.12", async () => {
  saveMachineToken(TOKEN);
  // As 0.11 left it: tracked, with no backfillUntil.
  save({
    ...load(),
    paused: false,
    tokenTag: tokenTag(TOKEN),
    lastParsedAt: new Date(Date.now() - 20 * DAY).toISOString(),
  });
  expect(await activate(load())).toBe(0);
  expect(backfillRefusal(load())).toBe("done");
});

test("never to another account signed in since", async () => {
  await firstActivation();
  // Signed in elsewhere from the CLI or the extension, no sync in between.
  saveMachineToken("in_d_another_account_token_bbbbbbbbbb");
  transcript([line(Date.now() - 2 * DAY, "inside")]);
  expect(backfillRefusal(load())).toBe("done");
  await backfill(load());
  expect(sent).toEqual([]);
});

test("never after a pause, even resumed", async () => {
  await firstActivation();
  await deactivate(load(), "pause");
  expect(backfillRefusal(load())).toBe("paused");
  expect(await activate(load())).toBe(0);
  expect(backfillRefusal(load())).toBe("done");
});

test("keeps what a sync saved while it ran", async () => {
  await firstActivation();
  const stale = load();
  // A sync between this process's start and the backfill.
  save({ ...load(), files: { "s9.jsonl": { offset: 42 } } as never });
  transcript([line(Date.now() - 2 * DAY, "inside")]);
  await backfill(stale);
  expect(Object.keys(load().files)).toEqual(["s9.jsonl"]);
});

test("waits for a sync in progress, and says so if it lasts", async () => {
  await firstActivation();
  const release = acquireSyncLock();
  expect(release).not.toBeNull();
  setTimeout(() => release?.(), 700);
  transcript([line(Date.now() - 2 * DAY, "inside")]);
  expect(await backfill(load())).toBe(0);
  expect(sent.length).toBeGreaterThan(0);
});

test("puts each hour's tokens in its own hour", async () => {
  await firstActivation();
  const now = Date.now();
  // One session over three weeks: its tokens must not all land on the last day.
  transcript([line(now - 20 * DAY, "a", 1000), line(now - 2 * DAY, "b", 5)]);
  await backfill(load());
  const withTokens = sent.filter((b) => (b.ai_output_tokens ?? 0) > 0);
  expect(withTokens.map((b) => b.ai_output_tokens).sort()).toEqual([1000, 5]);
  const early = withTokens.find((b) => b.ai_output_tokens === 1000);
  expect((early?.time ?? 0) * 1000).toBeLessThan(now - 19 * DAY);
});

test("counts a message whose lines straddle an hour once", async () => {
  await firstActivation();
  const hour = Math.floor((Date.now() - 2 * DAY) / 3_600_000) * 3_600_000;
  // Running totals: the later line supersedes the earlier one.
  transcript([line(hour - 1000, "m", 4), line(hour + 1000, "m", 9)]);
  await backfill(load());
  expect(tokens()).toBe(9);
});

test("hides file and branch names as the machine asks", async () => {
  await firstActivation();
  appendFileSync(
    join(home, ".inlinr", "config.toml"),
    "\n[behavior]\nhide_file_names = true\nhide_branch_names = true\n",
  );
  const now = Date.now();
  transcript([
    JSON.stringify({
      timestamp: new Date(now - 2 * DAY).toISOString(),
      sessionId: "s1",
      cwd: repo,
      toolUseResult: {
        filePath: join(repo, "src", "secret-plan.ts"),
        structuredPatch: [{ newLines: 3, oldLines: 0 }],
      },
      message: { id: "e", role: "assistant", model: "claude-opus-5" },
    }),
  ]);
  await backfill(load());
  expect(sent.length).toBeGreaterThan(0);
  for (const b of sent) {
    expect(b.entity).not.toContain("secret-plan");
    expect(b.branch ?? "").not.toBe("main");
  }
});

test("refuses while paused, and in a cloud session", async () => {
  await firstActivation();
  expect(backfillRefusal({ ...load(), paused: true })).toBe("paused");
  process.env.CLAUDE_CODE_REMOTE = "true";
  expect(backfillRefusal(load())).toBe("cloud");
});

test("refuses on a machine not connected", () => {
  expect(backfillRefusal(load())).toBe("not-connected");
});
