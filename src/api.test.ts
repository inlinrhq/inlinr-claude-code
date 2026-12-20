import { describe, expect, ownPaths, test } from "bun:test";
import {
  coalesceEdits,
  hideNames,
  MAX_BATCH,
  ownPaths,
  type Repo,
  repoPath,
  toHeartbeats,
} from "./api";
import type { Session } from "./transcript";

const edit = (
  path: string,
  at: string,
  added = 5,
  removed = 2,
  cwd = "/repo",
) => ({
  path,
  timestamp: at,
  linesAdded: added,
  linesRemoved: removed,
  lineChanges: added - removed,
  cwd,
});

const act = (at: string, cwd = "/repo", paths?: string[]) =>
  paths ? { at, cwd, paths } : { at, cwd };

/**
 * `/repo` and `/other` are repositories; `/work`, their parent, is not;
 * `/local` is a repository with no remote; `/tmp/kw-2202` an agent's.
 */
const resolve = (dir: string): Repo | null => {
  if (dir === "/tmp/kw-2202" || dir.startsWith("/tmp/kw-2202/")) {
    return {
      root: "/tmp/kw-2202",
      remote: "",
      project: "scratch",
      branch: "main",
    };
  }
  if (dir === "/local" || dir.startsWith("/local/")) {
    return { root: "/local", remote: "", project: "local", branch: "main" };
  }
  for (const root of ["/repo", "/other"]) {
    if (dir === root || dir.startsWith(`${root}/`)) {
      return {
        root,
        remote: `git@github.com:a${root}.git`,
        branch: root === "/repo" ? "main" : "",
      };
    }
  }
  return null;
};

const session = (over: Partial<Session> = {}): Session => ({
  tool: "claude-code",
  id: "s1",
  cwd: "/repo",
  model: "claude-opus-5",
  tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  edits: [],
  activity: [],
  carry: null,
  firstSeen: "2026-08-01T10:00:00.000Z",
  lastSeen: "2026-08-01T10:05:00.000Z",
  ...over,
});

describe("a repository with no remote", () => {
  test("is sent by its folder's name", () => {
    const beats = toHeartbeats(
      session({
        cwd: "/local",
        edits: [edit("/local/a.ts", "2026-08-01T10:00:00Z", 3, 1, "/local")],
        activity: [act("2026-08-01T10:00:00Z", "/local")],
      }),
      resolve,
      "0.0.0",
    );
    expect(beats.length).toBeGreaterThan(0);
    for (const b of beats) {
      expect(b.project).toBe("local");
      expect(b.project_git_remote).toBeUndefined();
    }
  });
});

describe("coalesceEdits", () => {
  test("merges edits to one file inside a window", () => {
    // Twenty rows for twenty edits in a minute is storage and query cost for
    // no extra information: duration comes from the gaps between beats, and
    // second-long gaps sum to the same time one beat does.
    const out = coalesceEdits([
      edit("/repo/a.ts", "2026-08-01T10:00:00Z", 3, 1),
      edit("/repo/a.ts", "2026-08-01T10:00:30Z", 4, 2),
      edit("/repo/a.ts", "2026-08-01T10:01:00Z", 5, 0),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ linesAdded: 12, linesRemoved: 3 });
  });

  test("keeps different files apart", () => {
    const out = coalesceEdits([
      edit("/repo/a.ts", "2026-08-01T10:00:00Z"),
      edit("/repo/b.ts", "2026-08-01T10:00:10Z"),
    ]);
    expect(out).toHaveLength(2);
  });

  test("keeps windows apart, so long work is not one beat", () => {
    // Collapsing an hour into one beat would leave a gap larger than any
    // keystroke timeout and drop the time on the floor.
    const out = coalesceEdits([
      edit("/repo/a.ts", "2026-08-01T10:00:00Z"),
      edit("/repo/a.ts", "2026-08-01T11:00:00Z"),
    ]);
    expect(out).toHaveLength(2);
  });

  test("stamps the bucket at its latest edit", () => {
    const out = coalesceEdits([
      edit("/repo/a.ts", "2026-08-01T10:00:00Z"),
      edit("/repo/a.ts", "2026-08-01T10:00:45Z"),
    ]);
    expect(out[0]?.timestamp).toBe("2026-08-01T10:00:45Z");
  });

  test("returns beats in time order", () => {
    const out = coalesceEdits([
      edit("/repo/b.ts", "2026-08-01T12:00:00Z"),
      edit("/repo/a.ts", "2026-08-01T10:00:00Z"),
    ]);
    expect(out.map((e) => e.path)).toEqual(["/repo/a.ts", "/repo/b.ts"]);
  });

  test("drops edits with an unusable timestamp rather than bucketing NaN", () => {
    const out = coalesceEdits([edit("/repo/a.ts", "not-a-date")]);
    expect(out).toEqual([]);
  });
});

describe("toHeartbeats", () => {
  test("sends one file beat per window, not per edit", () => {
    const s = session({
      edits: [
        edit("/repo/a.ts", "2026-08-01T10:00:00Z"),
        edit("/repo/a.ts", "2026-08-01T10:00:20Z"),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0");
    expect(beats.filter((b) => b.type === "file")).toHaveLength(1);
  });

  test("carries the assistant's own line attribution", () => {
    // The field the dashboard needs to say what share of the code an
    // assistant wrote, and the one that was never populated before.
    const s = session({
      edits: [edit("/repo/a.ts", "2026-08-01T10:00:00Z", 9, 4)],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0");
    expect(b).toMatchObject({ ai_lines_added: 9, ai_lines_deleted: 4 });
  });

  test("puts the session's tokens on its last activity beat", () => {
    const s = session({
      tokens: { input: 100, cacheRead: 20, cacheWrite: 5, output: 50 },
      activity: [act("2026-08-01T10:00:00Z"), act("2026-08-01T10:03:00Z")],
    });
    const app = toHeartbeats(s, resolve, "0.1.0").filter(
      (b) => b.type === "app",
    );
    expect(app).toHaveLength(2);
    expect(app[0]?.ai_output_tokens).toBeUndefined();
    expect(app[1]).toMatchObject({
      ai_input_tokens: 100,
      ai_cache_read_tokens: 20,
      ai_output_tokens: 50,
    });
  });

  test("sends a beat for every minute of activity, not only for edits", () => {
    // The bug: twenty minutes of reading and running things before a
    // one-line fix showed up as no time at all.
    const s = session({
      activity: [
        act("2026-08-01T10:00:00Z"),
        act("2026-08-01T10:00:20Z"),
        act("2026-08-01T10:00:40Z"),
        act("2026-08-01T10:06:00Z"),
        act("2026-08-01T10:12:00Z"),
      ],
    });
    const app = toHeartbeats(s, resolve, "0.1.0");
    expect(app.map((b) => new Date(b.time * 1000).toISOString())).toEqual([
      "2026-08-01T10:00:40.000Z",
      "2026-08-01T10:06:00.000Z",
      "2026-08-01T10:12:00.000Z",
    ]);
    expect(app[0]).toMatchObject({
      type: "app",
      category: "ai-coding",
      branch: "main",
    });
  });

  test("gives a temporary folder's time to the session's project", () => {
    const s = session({
      edits: [edit("/tmp/kw-2202/a.ts", "2026-08-01T10:00:00Z")],
      activity: [act("2026-08-01T10:01:00Z", "/tmp/kw-2202")],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0");
    expect(beats).toHaveLength(2);
    for (const b of beats) {
      expect(b.project_git_remote).toBe("git@github.com:a/repo.git");
      expect(b.project).toBeUndefined();
    }
    expect(beats[0]?.entity).toBe("a.ts");
  });

  test("gives an agent's copy with no remote to the session's repository", () => {
    const s = session({
      edits: [edit("/local/a.ts", "2026-08-01T10:00:00Z")],
      activity: [act("2026-08-01T10:01:00Z", "/local")],
    });
    for (const b of toHeartbeats(s, resolve, "0.1.0")) {
      expect(b.project_git_remote).toBe("git@github.com:a/repo.git");
    }
  });

  test("keeps the copy's own paths and branch", () => {
    const s = session({
      edits: [edit("/local/src/lib/b.ts", "2026-08-01T10:00:00Z")],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0");
    expect(b).toMatchObject({
      project_git_remote: "git@github.com:a/repo.git",
      entity: "src/lib/b.ts",
      branch: "main",
    });
  });

  test("remembers the session's repository from one read to the next", () => {
    const memory: { home?: string } = {};
    toHeartbeats(
      session({
        cwd: "/work",
        edits: [edit("/repo/a.ts", "2026-08-01T10:00:00Z", 5, 2, "/work")],
      }),
      resolve,
      "0.1.0",
      memory,
    );
    expect(memory.home).toBe("/repo");
    const later = toHeartbeats(
      session({
        cwd: "/work",
        edits: [edit("/local/b.ts", "2026-08-01T10:10:00Z", 5, 2, "/work")],
        activity: [act("2026-08-01T10:10:00Z", "/local")],
      }),
      resolve,
      "0.1.0",
      memory,
    );
    expect(later).toHaveLength(2);
    for (const b of later) {
      expect(b.project_git_remote).toBe("git@github.com:a/repo.git");
    }
  });

  test("keeps a repository with no remote when the session has no other", () => {
    const s = session({
      cwd: "/local",
      edits: [edit("/local/a.ts", "2026-08-01T10:00:00Z", 5, 2, "/local")],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0");
    expect(b).toMatchObject({ project: "local" });
  });

  test("sends a temporary folder as scratch when the session has no project", () => {
    const s = session({
      cwd: "/tmp/kw-2202",
      edits: [
        edit("/tmp/kw-2202/a.ts", "2026-08-01T10:00:00Z", 5, 2, "/tmp/kw-2202"),
      ],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0");
    expect(b).toMatchObject({ project: "scratch", entity: "a.ts" });
  });

  test("attributes an edit to the repository its file is in", () => {
    const s = session({ edits: [edit("/other/x.ts", "2026-08-01T10:00:00Z")] });
    const [b] = toHeartbeats(s, resolve, "0.1.0");
    expect(b?.project_git_remote).toBe("git@github.com:a/other.git");
    expect(b?.branch).toBeUndefined();
  });

  test("gives activity in a folder of repositories to the one being edited", () => {
    // A session started in the parent folder of several repositories has
    // no remote of its own. It used to be dropped whole.
    const s = session({
      cwd: "/work",
      edits: [edit("/other/x.ts", "2026-08-01T10:05:00Z", 1, 0, "/work")],
      activity: [
        act("2026-08-01T10:00:00Z", "/work"),
        act("2026-08-01T10:05:00Z", "/work"),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0");
    expect(beats.length).toBe(3);
    for (const b of beats) {
      expect(b.project_git_remote).toBe("git@github.com:a/other.git");
    }
  });

  test("drops what cannot be attributed to any repository", () => {
    const s = session({
      cwd: "/tmp",
      edits: [edit("/tmp/x.ts", "2026-08-01T10:00:00Z", 1, 0, "/tmp")],
      activity: [act("2026-08-01T10:00:00Z", "/tmp")],
    });
    expect(toHeartbeats(s, resolve, "0.1.0")).toHaveLength(0);
  });

  const scratch: Repo = {
    remote: "",
    project: "scratch",
    root: "",
    branch: "",
  };

  test("in a cloud session, counts work in no repository in scratch", () => {
    const s = session({
      cwd: "/home/user",
      edits: [
        edit("/home/user/notes.md", "2026-08-01T10:00:00Z", 3, 0, "/home/user"),
      ],
      activity: [act("2026-08-01T10:02:00Z", "/home/user")],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(beats).toHaveLength(2);
    for (const b of beats) {
      expect(b.project).toBe("scratch");
      expect(b.project_git_remote).toBeUndefined();
    }
    expect(beats[0]?.entity).toBe("notes.md");
  });

  test("in a cloud session, activity alone goes to the session's repository first", () => {
    const s = session({
      cwd: "/home/user",
      activity: [act("2026-08-01T10:02:00Z", "/home/user")],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0", { home: "/repo" }, scratch);
    expect(b?.project_git_remote).toBe("git@github.com:a/repo.git");
    const [alone] = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(alone?.project).toBe("scratch");
  });

  test("in a cloud session, a stray file goes to the session's repository, not scratch", () => {
    const s = session({
      cwd: "/home/user",
      edits: [
        edit("/repo/a.ts", "2026-08-01T10:00:00Z", 1, 0, "/home/user"),
        edit("/tmp/plan.md", "2026-08-01T10:04:00Z", 2, 0, "/home/user"),
      ],
      activity: [act("2026-08-01T10:05:00Z", "/home/user")],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(beats.every((b) => b.project === undefined)).toBe(true);
    expect(beats.find((b) => b.type === "app")?.project_git_remote).toBe(
      "git@github.com:a/repo.git",
    );
  });

  test("in a project's thread, activity goes to the repository its tools name", () => {
    // A Claude project's thread stands in /home/user, the parent of every
    // repository, and reads them by full path without changing folder.
    const s = session({
      cwd: "/",
      activity: [
        act("2026-08-01T10:00:00Z", "/", ["/other/src/a.ts"]),
        act("2026-08-01T10:00:30Z", "/"),
        act("2026-08-01T10:05:00Z", "/", ["/repo/b.ts"]),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(beats.map((b) => b.project_git_remote)).toEqual([
      "git@github.com:a/other.git",
      "git@github.com:a/repo.git",
    ]);
    expect(beats.some((b) => b.project === "scratch")).toBe(false);
  });

  test("a line that names no repository goes to the one named nearest in time", () => {
    const s = session({
      cwd: "/",
      activity: [
        act("2026-08-01T10:00:00Z", "/"),
        act("2026-08-01T10:03:00Z", "/", ["/tmp/out.log", "/repo"]),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(beats).toHaveLength(2);
    for (const b of beats) {
      expect(b.project_git_remote).toBe("git@github.com:a/repo.git");
    }
  });

  test("a path outside the session's folder, or in a hidden one, is not its work", () => {
    // ~/.nvm, ~/.cargo, Homebrew: clones with a remote that are nobody's project.
    expect(
      ownPaths({
        at: "2026-08-01T10:00:00Z",
        cwd: "/home/me",
        paths: [
          "/home/me/web/a.ts",
          "/home/me/.nvm/versions/node/bin/node",
          "/opt/homebrew/bin/x",
          "/home/meow/b.ts",
        ],
      }),
    ).toEqual(["/home/me/web/a.ts"]);
    expect(
      ownPaths({
        at: "2026-08-01T10:00:00Z",
        cwd: "C:\\Users\\Me",
        paths: ["c:\\users\\me\\web\\a.ts"],
      }),
    ).toEqual(["c:\\users\\me\\web\\a.ts"]);
    const s = session({
      cwd: "/home/user",
      activity: [act("2026-08-01T10:00:00Z", "/home/user", ["/repo/a.ts"])],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(b?.project).toBe("scratch");
  });

  test("a repository named carries a quarter of an hour, no more", () => {
    const s = session({
      cwd: "/",
      activity: [
        act("2026-08-01T10:00:00Z", "/", ["/repo/a.ts"]),
        act("2026-08-01T10:10:00Z", "/"),
        act("2026-08-01T11:00:00Z", "/"),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(beats.map((b) => b.project_git_remote ?? b.project)).toEqual([
      "git@github.com:a/repo.git",
      "git@github.com:a/repo.git",
      "git@github.com:a/repo.git",
    ]);
    // Without the session's repository to fall back on (memory, cwd), the
    // hour later is scratch: checked on a session that never stood in one.
    const far = toHeartbeats(
      session({
        cwd: "/",
        activity: [
          act("2026-08-01T10:00:00Z", "/", ["/repo/a.ts"]),
          act("2026-08-01T11:00:00Z", "/"),
        ],
      }),
      resolve,
      "0.1.0",
    );
    expect(far.map((b) => b.project_git_remote)).toEqual([
      "git@github.com:a/repo.git",
    ]);
  });

  test("a folder the session stood in counts as much as a path it named", () => {
    const s = session({
      cwd: "/home/user",
      activity: [
        act("2026-08-01T10:00:00Z", "/other"),
        act("2026-08-01T10:02:00Z", "/home/user"),
      ],
    });
    const beats = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    for (const b of beats) {
      expect(b.project_git_remote).toBe("git@github.com:a/other.git");
    }
  });

  test("a temporary copy named alone says nothing: scratch", () => {
    const s = session({
      cwd: "/home/user",
      activity: [act("2026-08-01T10:00:00Z", "/home/user", ["/tmp/kw-2202/a"])],
    });
    const [b] = toHeartbeats(s, resolve, "0.1.0", {}, scratch);
    expect(b?.project).toBe("scratch");
  });
});

describe("MAX_BATCH", () => {
  test("matches the server's own limit", () => {
    // The ingest schema is z.array(...).max(1000). Sending more is a 400,
    // not a slow request — which is exactly how a whole sync failed
    // silently.
    expect(MAX_BATCH).toBe(1000);
  });
});

describe("repoPath", () => {
  test("sends a file's path from its repository, never the full path", () => {
    const [b] = toHeartbeats(
      session({ edits: [edit("/repo/src/a.ts", "2026-08-01T10:00:00Z")] }),
      resolve,
      "0.1.0",
    );
    expect(b?.entity).toBe("src/a.ts");
  });

  test("reads a Windows path against git's root", () => {
    // Git writes the root with "/", the assistants with "\", in any case.
    expect(repoPath("C:\\Work\\Api\\src\\a.ts", "C:/work/api")).toBe(
      "src/a.ts",
    );
    expect(repoPath("\\\\nas\\share\\api\\b.ts", "//nas/share/api")).toBe(
      "b.ts",
    );
  });

  test("keeps case on other systems, and a root's trailing slash", () => {
    expect(repoPath("/home/me/api/x/y.go", "/home/me/api/")).toBe("x/y.go");
    expect(repoPath("/home/me/API/y.go", "/home/me/api")).toBe("y.go");
  });

  test("a file outside its root goes by its name alone", () => {
    expect(repoPath("/var/folders/api/z.ts", "/private/var/elsewhere")).toBe(
      "z.ts",
    );
  });
});

describe("hideNames", () => {
  const beats = toHeartbeats(
    session({
      edits: [edit("/repo/client-acme/a.test.ts", "2026-08-01T10:00:00Z")],
      activity: [act("2026-08-01T10:00:00Z")],
    }),
    resolve,
    "0.1.0",
  );

  test("keeps the extension, drops the name and folders", () => {
    const out = hideNames(beats, {
      hideFileNames: true,
      hideBranchNames: false,
    });
    const file = out.find((b) => b.type === "file");
    expect(file?.entity).toBe("HIDDEN.ts");
    expect(file?.branch).toBe("main");
    expect(out.find((b) => b.type === "app")?.entity).toBe("claude-code");
  });

  test("drops the branch", () => {
    const out = hideNames(beats, {
      hideFileNames: false,
      hideBranchNames: true,
    });
    expect(out.every((b) => b.branch === undefined)).toBe(true);
    expect(out.find((b) => b.type === "file")?.entity).toBe(
      "client-acme/a.test.ts",
    );
  });

  test("changes nothing when nothing is hidden", () => {
    expect(
      hideNames(beats, { hideFileNames: false, hideBranchNames: false }),
    ).toBe(beats);
  });
});

describe("latest", () => {
  test("reads latest from a response, and says when the running version is older", async () => {
    const { readLatest, updateLines } = await import("./latest");
    expect(
      readLatest({ latest: { version: "0.10.3", fixes: ["tracking", "x"] } }),
    ).toEqual({ version: "0.10.3", fixes: ["tracking"] });
    expect(readLatest({ accepted: 3 })).toBeNull();
    expect(readLatest({ latest: { version: "next" } })).toBeNull();
    expect(updateLines("0.10.3", { version: "0.10.3", fixes: [] })).toEqual([]);
    expect(updateLines("0.11.0", { version: "0.10.3", fixes: [] })).toEqual([]);
    const lines = updateLines("0.9.2", {
      version: "0.10.3",
      fixes: ["privacy", "tracking"],
    });
    expect(lines[0]).toBe(
      "0.10.3 is out (privacy fix, tracking fix). To update:",
    );
  });
});
