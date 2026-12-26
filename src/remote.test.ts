import { describe, expect, test } from "bun:test";
import { withoutCredentials } from "./remote";

describe("withoutCredentials", () => {
  test.each([
    ["https://me:s3cret@host.dev/a/b.git", "https://host.dev/a/b.git"],
    ["https://s3cret@github.com/a/b", "https://github.com/a/b"],
    ["https://me@corp.fr:s3cret@host.dev/a/b", "https://host.dev/a/b"],
    ["https://me:ab/s3cret@host.dev/a/b", "https://host.dev/a/b"],
    [
      "https://host.dev/a/b.git?private_token=s3cret",
      "https://host.dev/a/b.git",
    ],
    ["https://host.dev/a/b#access_token=s3cret", "https://host.dev/a/b"],
    ["https://host.dev/git?p=b.git;pat=s3cret", "https://host.dev/git?p=b.git"],
    ["https://me:4b/s3cret@host.dev/a/b", "https://host.dev/a/b"],
    ["ssh://git:s3cret@host.dev:2222/a/b", "ssh://git@host.dev:2222/a/b"],
    ["me:s3cret@host.dev/a/b", "host.dev/a/b"],
  ])("takes the secret out of %s", (remote, expected) => {
    expect(withoutCredentials(remote)).toBe(expected);
  });

  test.each([
    "https://github.com/a/b.git",
    "https://host.dev:8443/@scope/b",
    "https://github.com:acme/@scope/b.git",
    "https://host.dev/git?p=b.git",
    "https://host.dev/git?path=b.git",
    "git.corp.fr:me@corp.fr/b.git",
    "ssh://git@host.dev:2222/a/b.git",
    "git@github.com-work:a/b.git",
    "codecommit::eu-west-1://profile@repo",
    "/home/me/code/b",
    "C:\\Users\\me@corp\\b",
    "",
  ])("leaves %s as it is", (remote) => {
    expect(withoutCredentials(remote)).toBe(remote);
  });
});
