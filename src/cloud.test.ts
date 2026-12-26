import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cloudSession,
  cloudVerdict,
  companionInstalled,
} from "./commands/cloud";

const SID = "7F340819-9c47-5753-86be-5427af8f0e22";

describe("cloudSession", () => {
  test("is the session id in a cloud session", () => {
    expect(
      cloudSession({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_SESSION_ID: SID }),
    ).toBe(SID.toLowerCase());
  });

  test("is null on a laptop, or without a valid id", () => {
    expect(cloudSession({ CLAUDE_CODE_SESSION_ID: SID })).toBeNull();
    expect(
      cloudSession({ CLAUDE_CODE_REMOTE: "true", CLAUDE_CODE_SESSION_ID: "x" }),
    ).toBeNull();
    expect(cloudSession({ CLAUDE_CODE_REMOTE: "true" })).toBeNull();
  });
});

describe("companionInstalled", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "inlinr-claude-"));

  test("is false with no plugin at all", () => {
    expect(companionInstalled(dir())).toBe(false);
  });

  test("finds it installed from a marketplace", () => {
    const d = dir();
    mkdirSync(join(d, "plugins"));
    writeFileSync(
      join(d, "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: { "inlinr-cloud@inlinr": [{}] } }),
    );
    expect(companionInstalled(d)).toBe(true);
  });

  test("finds it synced from the account, by its manifest's name", () => {
    const d = dir();
    const p = join(
      d,
      "plugins",
      "synced",
      "bucket",
      "a028f8c7",
      ".claude-plugin",
    );
    mkdirSync(p, { recursive: true });
    writeFileSync(
      join(p, "plugin.json"),
      JSON.stringify({ name: "inlinr-cloud" }),
    );
    expect(companionInstalled(d)).toBe(true);
  });

  test("ignores the main plugin", () => {
    const d = dir();
    mkdirSync(join(d, "plugins"));
    writeFileSync(
      join(d, "plugins", "installed_plugins.json"),
      JSON.stringify({ plugins: { "inlinr@inlinr": [{}] } }),
    );
    expect(companionInstalled(d)).toBe(false);
  });
});

describe("cloudVerdict", () => {
  test("says paused first, never not tracked", () => {
    const text = cloudVerdict({
      paused: true,
      setupLine: true,
      reachable: true,
      companion: false,
    });
    expect(text).toMatch(/^paused/);
  });

  test("names the setup line when its beats get through", () => {
    expect(
      cloudVerdict({
        paused: false,
        setupLine: true,
        reachable: true,
        companion: false,
      }),
    ).toMatch(/^by the setup line/);
    expect(
      cloudVerdict({
        paused: false,
        setupLine: true,
        reachable: true,
        companion: true,
      }),
    ).toContain("the connector steps aside");
  });

  test("names the connector when inlinr-cloud is there and the line is not", () => {
    expect(
      cloudVerdict({
        paused: false,
        setupLine: false,
        reachable: null,
        companion: true,
      }),
    ).toMatch(/^by the inlinr connector/);
    expect(
      cloudVerdict({
        paused: false,
        setupLine: true,
        reachable: false,
        companion: true,
      }),
    ).toContain("cannot reach inlinr.com");
  });

  test("points at /inlinr:cloud, never at /inlinr:activate", () => {
    for (const ways of [
      { paused: false, setupLine: false, reachable: null, companion: false },
      { paused: false, setupLine: true, reachable: false, companion: false },
      {
        paused: false,
        setupLine: false,
        hooks: true,
        reachable: null,
        companion: false,
      },
    ]) {
      const text = cloudVerdict(ways);
      expect(text).toMatch(/^not tracked/);
      expect(text).toContain("/inlinr:cloud");
      expect(text).not.toContain("activate");
    }
  });

  test("a pause never sends to /inlinr:activate, which only prints in the cloud", () => {
    const text = cloudVerdict({
      paused: true,
      setupLine: true,
      reachable: true,
      companion: true,
    });
    expect(text).toMatch(/^paused/);
    expect(text).not.toContain("activate");
  });

  test("setup line hooks without a token are named as such", () => {
    expect(
      cloudVerdict({
        paused: false,
        setupLine: false,
        hooks: true,
        reachable: null,
        companion: false,
      }),
    ).toContain("its token is not");
  });
});

describe("inlinr-cloud", () => {
  const read = (path: string) =>
    JSON.parse(readFileSync(join(import.meta.dir, "..", path), "utf8"));
  type Hook = {
    type: string;
    onFailure?: string;
    timeout: number;
    input: { plugin: string };
  };
  const events: Record<string, { hooks: Hook[] }[]> = read(
    "cloud/hooks/hooks.json",
  ).hooks;

  test("names one version everywhere", () => {
    const { version } = read("cloud/.claude-plugin/plugin.json");
    const listed = read(".claude-plugin/marketplace.json").plugins.find(
      (p: { name: string }) => p.name === "inlinr-cloud",
    );
    expect(listed.version).toBe(version);
    for (const hook of Object.values(events).flatMap((groups) =>
      groups.flatMap((g) => g.hooks),
    )) {
      expect(hook.input.plugin).toBe(`inlinr-cloud/${version}`);
    }
  });

  test("never refuses a tool call, and waits 3 seconds at most", () => {
    for (const hook of events.PreToolUse.flatMap((g) => g.hooks)) {
      expect(hook.onFailure).toBe("continue");
      expect(hook.timeout).toBeLessThanOrEqual(3);
    }
  });
});
