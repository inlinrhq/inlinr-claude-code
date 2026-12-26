import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Repo } from "./api";
import {
  claimAfter,
  claimNotice,
  type ThreadState,
  toolBeat,
  withoutCredentials,
} from "./cloud-thread";

const SID = "7f340819-9c47-5753-86be-5427af8f0e22";
const NOW = 1_800_000_000_000;
const repo = (name: string, remote = `https://github.com/o/${name}.git`) => ({
  root: `/home/user/${name}`,
  remote,
  branch: "main",
});
const resolve = (dir: string): Repo | null => {
  const name = /^\/home\/user\/(\w+)/.exec(dir)?.[1];
  if (!name) return null;
  return name === "local" ? { ...repo(name, ""), project: name } : repo(name);
};
const fresh = (): ThreadState => ({ session: SID, sent: {} });
const call = (tool_name: string, tool_input: object, cwd = "/home/user") => ({
  cwd,
  tool_name,
  tool_input,
});

describe("toolBeat", () => {
  test("files an edit under its repository, by its path from the root", () => {
    const beat = toolBeat(
      call("Write", {
        file_path: "/home/user/api/src/a.ts",
        content: "secret",
      }),
      fresh(),
      resolve,
      NOW,
    );
    expect(beat).toEqual({
      entity: "src/a.ts",
      type: "file",
      time: NOW / 1000,
      category: "coding",
      project_git_remote: "https://github.com/o/api.git",
      branch: "main",
      editor: "claude-code",
      plugin: "inlinr-cloud/0.5.0",
      is_write: true,
      ai_tool: "claude-code",
      ai_session: SID,
    });
    expect(JSON.stringify(beat)).not.toContain("secret");
  });

  test("counts a command for the repository it names, never the command", () => {
    const beat = toolBeat(
      call("Bash", { command: "cd /home/user/web && TOKEN=x make" }),
      fresh(),
      resolve,
      NOW,
    );
    expect(beat?.type).toBe("app");
    expect(beat?.entity).toBe("web");
    expect(JSON.stringify(beat)).not.toContain("TOKEN");
  });

  test("a tool that names nothing counts for the last repository, a while", () => {
    const state = fresh();
    toolBeat(
      call("Read", { file_path: "/home/user/api/a" }),
      state,
      resolve,
      NOW,
    );
    const later = (min: number) =>
      toolBeat(
        call("Bash", { command: "ls" }),
        state,
        resolve,
        NOW + min * 6e4,
      );
    expect(later(10)?.entity).toBe("api");
    // The fallback at 10 minutes does not extend the reach.
    expect(later(20)).toBeNull();
  });

  test("sends a repository or a file once a minute at most", () => {
    const state = fresh();
    const edit = call("Edit", { file_path: "/home/user/api/a.ts" });
    expect(toolBeat(edit, state, resolve, NOW)).not.toBeNull();
    expect(toolBeat(edit, state, resolve, NOW + 30_000)).toBeNull();
    expect(toolBeat(edit, state, resolve, NOW + 61_000)).not.toBeNull();
  });

  test("skips work in no repository, and in one with no remote", () => {
    for (const path of ["/tmp/a.ts", "/home/user/local/a.ts"]) {
      expect(
        toolBeat(call("Write", { file_path: path }), fresh(), resolve, NOW),
      ).toBeNull();
    }
  });
});

test("a throttled call still says where the thread works", () => {
  const state = fresh();
  const read = (name: string, at: number) =>
    toolBeat(
      call("Read", { file_path: `/home/user/${name}/a` }),
      state,
      resolve,
      NOW + at,
    );
  read("api", 0);
  read("web", 10_000);
  expect(read("api", 20_000)).toBeNull();
  const next = toolBeat(
    call("Bash", { command: "make test" }),
    state,
    resolve,
    NOW + 75_000,
  );
  expect(next?.entity).toBe("api");
});

test("a token in a remote never leaves the container", () => {
  expect(withoutCredentials("https://me:tok@gitlab.com/a/b.git")).toBe(
    "https://gitlab.com/a/b.git",
  );
  expect(withoutCredentials("https://github.com/a/b.git")).toBe(
    "https://github.com/a/b.git",
  );
  expect(withoutCredentials("git@github.com:a/b.git")).toBe(
    "git@github.com:a/b.git",
  );
});

describe("claiming", () => {
  const H = 36e5;
  test("asks once an hour at most until a beat is taken, then once a day", () => {
    expect(claimNotice({ session: SID }, NOW)).toContain(SID);
    const asked = { session: SID, askedAt: NOW };
    expect(claimNotice(asked, NOW + H / 2)).toBeNull();
    expect(claimNotice(asked, NOW + 2 * H)).toContain(SID);
    const claimed = claimAfter(asked, true, NOW + 60_000);
    expect(claimNotice(claimed, NOW + 19 * H)).toBeNull();
    expect(claimNotice(claimed, NOW + 21 * H)).toContain(SID);
  });

  test("a renewal counts from its own ask, a refusal forgets the claim", () => {
    const old = { session: SID, claimedAt: NOW, askedAt: NOW + 21 * H };
    const renewed = claimAfter(old, true, NOW + 21 * H + 1);
    expect(claimNotice(renewed, NOW + 30 * H)).toBeNull();
    expect(claimAfter(renewed, false, NOW).claimedAt).toBeUndefined();
  });
});

test("inlinr-cloud's hooks, manifest and beats carry one version", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const { version } = JSON.parse(read("cloud/.claude-plugin/plugin.json"));
  const market = JSON.parse(read(".claude-plugin/marketplace.json"));
  expect(
    market.plugins.find((p: { name: string }) => p.name === "inlinr-cloud")
      .version,
  ).toBe(version);
  const sent = [
    ...`${read("cloud/hooks/hooks.json")}${read("src/cloud-thread.ts")}`.matchAll(
      /inlinr-cloud\/([\d.]+)/g,
    ),
  ].map((m) => m[1]);
  expect(new Set(sent)).toEqual(new Set([version]));
});
