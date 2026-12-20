import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, save, saveMachineToken, tokenTag } from "../config";
import { backfill, backfillRefusal } from "./backfill";

const TOKEN = "in_d_backfill_test_token_aaaaaaaaaa";
const DAY = 86_400_000;

let home = "";
let repo = "";
let sent: { time: number; ai_session?: string }[] = [];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
const realLog = console.log;

function line(at: number, id: string) {
  return JSON.stringify({
    timestamp: new Date(at).toISOString(),
    sessionId: "s1",
    cwd: repo,
    message: {
      id,
      role: "assistant",
      model: "claude-opus-5",
      usage: { output_tokens: 10 },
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
    const beats = JSON.parse(String(init?.body)) as typeof sent;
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

function connect(activatedAt: number) {
  saveMachineToken(TOKEN);
  save({
    ...load(),
    paused: false,
    tokenTag: tokenTag(TOKEN),
    lastParsedAt: new Date(activatedAt).toISOString(),
  });
}

function transcript(lines: string[]) {
  const dir = join(home, ".claude", "projects", "shop");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "s1.jsonl"), `${lines.join("\n")}\n`);
}

test("sends the 30 days before activation, nothing older or after", async () => {
  const now = Date.now();
  const activated = now - 60 * 60_000;
  connect(activated);
  transcript([
    line(now - 40 * DAY, "old"),
    line(now - 10 * DAY, "inside"),
    line(now - 10 * 60_000, "after"),
  ]);
  expect(await backfill(load())).toBe(0);
  expect(sent.length).toBeGreaterThan(0);
  for (const b of sent) {
    expect(b.time * 1000).toBeGreaterThan(now - 30 * DAY);
    expect(b.time * 1000).toBeLessThanOrEqual(activated);
  }
  expect(load().backfilledAt).not.toBeNull();
});

test("runs once", async () => {
  const now = Date.now();
  connect(now - 60_000);
  transcript([line(now - 2 * DAY, "inside")]);
  await backfill(load());
  const first = sent.length;
  await backfill(load());
  expect(sent.length).toBe(first);
  expect(backfillRefusal(load())).toBe("done");
});

test("refuses while paused, and in a cloud session", () => {
  connect(Date.now());
  expect(backfillRefusal({ ...load(), paused: true })).toBe("paused");
  process.env.CLAUDE_CODE_REMOTE = "true";
  expect(backfillRefusal(load())).toBe("cloud");
});

test("refuses on a machine not connected", () => {
  expect(backfillRefusal(load())).toBe("not-connected");
});
