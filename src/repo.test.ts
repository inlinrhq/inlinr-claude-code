import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoResolver } from "./repo";

describe("repoResolver", () => {
  test("a file names its folder's repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "inlinr-repo-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: dir, stdio: "ignore" });
      git("init", "-q");
      // The token a clone can leave in the address stays on the machine.
      git("remote", "add", "origin", "https://me:tok@github.com/me/web.git");
      mkdirSync(join(dir, "src"));
      writeFileSync(join(dir, "src", "a.ts"), "x");
      const resolve = repoResolver();
      expect(resolve(join(dir, "src", "a.ts"))?.remote).toBe(
        "https://github.com/me/web.git",
      );
      expect(resolve(join(dir, "src", "gone.ts"))?.remote).toBe(
        "https://github.com/me/web.git",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
