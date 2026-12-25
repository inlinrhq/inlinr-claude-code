import { describe, expect, test } from "bun:test";
import { isEmpty, parseTranscript, toolPaths } from "./transcript";

const line = (o: Record<string, unknown>) => JSON.stringify(o);

const usageLine = (
  id: string,
  at: string,
  usage: Record<string, number>,
  extra: Record<string, unknown> = {},
) =>
  line({
    timestamp: at,
    sessionId: "s1",
    cwd: "/repo",
    message: { id, role: "assistant", model: "claude-opus-5", usage },
    ...extra,
  });

describe("parseTranscript", () => {
  test("reads session id, cwd and model", () => {
    const s = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
    );
    expect(s?.id).toBe("s1");
    expect(s?.cwd).toBe("/repo");
    expect(s?.model).toBe("claude-opus-5");
  });

  test("keeps the last real model past a synthetic message", () => {
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
      line({
        timestamp: "2026-08-01T10:00:05Z",
        sessionId: "s1",
        cwd: "/repo",
        message: { id: "m2", role: "assistant", model: "<synthetic>" },
      }),
    ].join("\n");
    expect(parseTranscript(content)?.model).toBe("claude-opus-5");
  });

  test("supersedes a streaming message instead of adding it up", () => {
    // This is the one that silently multiplies a response's cost by the
    // number of chunks if it is wrong.
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
      usageLine("m1", "2026-08-01T10:00:01Z", { output_tokens: 25 }),
      usageLine("m1", "2026-08-01T10:00:02Z", { output_tokens: 40 }),
    ].join("\n");
    expect(parseTranscript(content)?.tokens.output).toBe(40);
  });

  test("still adds up genuinely distinct messages", () => {
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 40 }),
      usageLine("m2", "2026-08-01T10:01:00Z", { output_tokens: 15 }),
    ].join("\n");
    expect(parseTranscript(content)?.tokens.output).toBe(55);
  });

  test("keeps cache tokens apart from input", () => {
    // They bill at very different rates; collapsing them overstates a long
    // session by close to an order of magnitude.
    const s = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", {
        input_tokens: 100,
        cache_read_input_tokens: 9000,
        cache_creation_input_tokens: 500,
        output_tokens: 20,
      }),
    );
    expect(s?.tokens).toEqual({
      input: 100,
      cacheRead: 9000,
      cacheWrite: 500,
      output: 20,
    });
  });

  test("ignores sidechain lines in a main transcript", () => {
    // An older Claude Code logged a subagent's work in the parent's file;
    // current ones write it to the subagent's own file, read separately.
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
      usageLine(
        "m2",
        "2026-08-01T10:00:05Z",
        { output_tokens: 999 },
        {
          isSidechain: true,
        },
      ),
    ].join("\n");
    expect(parseTranscript(content)?.tokens.output).toBe(10);
  });

  test("reads every line of a subagent's own file", () => {
    // Every line there is flagged as a sidechain and exists nowhere else.
    // Skipping them lost the subagent's time, tokens and edits.
    const content = [
      usageLine(
        "m1",
        "2026-08-01T10:00:00Z",
        { output_tokens: 10 },
        { isSidechain: true },
      ),
      usageLine(
        "m2",
        "2026-08-01T10:00:05Z",
        { output_tokens: 7 },
        { isSidechain: true },
      ),
    ].join("\n");
    const s = parseTranscript(content, { subagent: true });
    expect(s?.tokens.output).toBe(17);
    expect(s?.activity).toHaveLength(2);
  });

  test("records activity for prompts and tool results, not bookkeeping", () => {
    const content = [
      line({
        timestamp: "2026-08-01T10:00:00Z",
        sessionId: "s1",
        cwd: "/repo",
        gitBranch: "main",
        type: "user",
        message: { role: "user", content: "hi" },
      }),
      line({
        timestamp: "2026-08-01T10:00:01Z",
        sessionId: "s1",
        type: "queue-operation",
      }),
      line({
        timestamp: "2026-08-01T10:00:02Z",
        sessionId: "s1",
        type: "attachment",
        attachment: {},
      }),
      line({
        timestamp: "2026-08-01T10:04:00Z",
        sessionId: "s1",
        cwd: "/repo/sub",
        type: "user",
        toolUseResult: { stdout: "ok" },
      }),
    ].join("\n");
    const s = parseTranscript(content);
    expect(s?.activity).toEqual([
      { at: "2026-08-01T10:00:00.000Z", cwd: "/repo" },
      { at: "2026-08-01T10:04:00.000Z", cwd: "/repo/sub" },
    ]);
  });

  test("keeps the paths a line's tool calls name", () => {
    const content = line({
      timestamp: "2026-08-01T10:00:00Z",
      sessionId: "s1",
      cwd: "/home/user",
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "Reading /etc/passwd is not a tool call" },
          {
            type: "tool_use",
            name: "Read",
            input: { file_path: "/home/user/web/src/a.ts" },
          },
          {
            type: "tool_use",
            name: "Grep",
            input: { pattern: "x", path: "relative/dir" },
          },
        ],
      },
    });
    expect(parseTranscript(content)?.activity).toEqual([
      {
        at: "2026-08-01T10:00:00.000Z",
        cwd: "/home/user",
        paths: ["/home/user/web/src/a.ts"],
      },
    ]);
  });

  test("does not add a message twice when a sync lands mid-stream", () => {
    // The first read saw m1 at 25 tokens; the second sees it finish at 40.
    // Only the difference is new.
    const first = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 25 }),
    );
    const second = parseTranscript(
      [
        usageLine("m1", "2026-08-01T10:00:01Z", { output_tokens: 40 }),
        usageLine("m2", "2026-08-01T10:00:02Z", { output_tokens: 5 }),
      ].join("\n"),
      { carry: first?.carry },
    );
    expect(first?.tokens.output).toBe(25);
    expect(second?.tokens.output).toBe(20);
    expect(second?.carry).toMatchObject({ id: "m2", output: 5 });
  });

  test("collects file edits with their line deltas", () => {
    const content = line({
      timestamp: "2026-08-01T10:00:00Z",
      sessionId: "s1",
      cwd: "/repo",
      toolUseResult: {
        filePath: "/repo/src/a.ts",
        structuredPatch: [
          {
            oldLines: 7,
            newLines: 8,
            lines: [
              " a",
              " b",
              " c",
              "-old",
              "+new",
              "+more",
              " d",
              " e",
              " f",
            ],
          },
          { oldLines: 1, newLines: 0, lines: ["-gone"] },
        ],
      },
    });
    const s = parseTranscript(content);
    expect(s?.edits).toHaveLength(1);
    expect(s?.edits[0]).toMatchObject({
      path: "/repo/src/a.ts",
      linesAdded: 2,
      linesRemoved: 2,
      lineChanges: 0,
      cwd: "/repo",
    });
  });

  const edit = (toolUseResult: object) =>
    parseTranscript(
      line({
        timestamp: "2026-08-01T10:00:00Z",
        sessionId: "s1",
        toolUseResult,
      }),
    )?.edits;

  test("counts every line of a new file", () => {
    const write = (content: string) =>
      edit({
        type: "create",
        filePath: "/repo/new.ts",
        content,
        structuredPatch: [],
      })?.[0];
    expect(write("a\nb\n\nc\n")).toMatchObject({
      linesAdded: 4,
      linesRemoved: 0,
    });
    expect(write("a")?.linesAdded).toBe(1);
    expect(write("")?.linesAdded).toBe(0);
  });

  test("counts the lines of the cell a notebook edit changed", () => {
    const notebook = (...cells: string[]) =>
      JSON.stringify({
        cells: cells.map((source, i) => ({
          source: source.split(/(?<=\n)/),
          outputs: i === 0 ? ["a long output"] : [],
        })),
      });
    const before = notebook("import x\n", "a = 1\nb = 2", "done()");
    expect(
      edit({
        notebook_path: "/repo/n.ipynb",
        original_file: before,
        updated_file: notebook("import x\n", "a = 1\nb = 3\nc = 4", "done()"),
      }),
    ).toMatchObject([
      { path: "/repo/n.ipynb", linesAdded: 2, linesRemoved: 1 },
    ]);
    // Two changes in one cell: the lines between them stay out.
    expect(
      edit({
        notebook_path: "/repo/n.ipynb",
        original_file: notebook("a\nb\nc\nd\ne"),
        updated_file: notebook("A\nb\nc\nd\nE"),
      }),
    ).toMatchObject([{ linesAdded: 2, linesRemoved: 2 }]);
    // An edit the tool refused changed nothing.
    expect(edit({ notebook_path: "/repo/n.ipynb", error: "no cell" })).toEqual(
      [],
    );
  });

  test("counts a notebook edit from its cell when the notebook is left out", () => {
    const cell = (over: Record<string, unknown>) =>
      edit({ notebook_path: "/repo/n.ipynb", error: "", ...over })[0];
    expect(
      cell({ edit_mode: "replace", old_source: "a\nb", new_source: "a\nc\nd" }),
    ).toMatchObject({ linesAdded: 2, linesRemoved: 1 });
    expect(cell({ edit_mode: "insert", new_source: "a\nb" })).toMatchObject({
      linesAdded: 2,
      linesRemoved: 0,
    });
    expect(
      cell({ edit_mode: "delete", old_source: "a\nb", new_source: "" }),
    ).toMatchObject({ linesAdded: 0, linesRemoved: 2 });
    expect(cell({ edit_mode: "replace", new_source: "a" })).toMatchObject({
      linesAdded: 0,
      linesRemoved: 0,
    });
  });

  test("leaves out a write held for review", () => {
    expect(
      edit({ type: "create", filePath: "/repo/a", content: "a", staged: true }),
    ).toEqual([]);
  });

  test("records a write with no patch as an edit with no delta", () => {
    // Dropping it would understate files touched.
    const s = parseTranscript(
      line({
        timestamp: "2026-08-01T10:00:00Z",
        sessionId: "s1",
        toolUseResult: { filePath: "/repo/new.ts" },
      }),
    );
    expect(s?.edits).toHaveLength(1);
    expect(s?.edits[0]?.lineChanges).toBe(0);
  });

  test("skips everything at or before the watermark", () => {
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
      usageLine("m2", "2026-08-01T11:00:00Z", { output_tokens: 20 }),
    ].join("\n");
    const s = parseTranscript(content, {
      since: new Date("2026-08-01T10:30:00Z"),
    });
    expect(s?.tokens.output).toBe(20);
    // The session identity still comes through, because it is read before
    // the watermark check — otherwise a resumed session would look new.
    expect(s?.id).toBe("s1");
    expect(s?.cwd).toBe("/repo");
  });

  test("survives a partial last line", () => {
    // Normal: the file is being appended to while we read it.
    const content = `${usageLine("m1", "2026-08-01T10:00:00Z", {
      output_tokens: 10,
    })}\n{"timestamp":"2026-08-01T10`;
    expect(parseTranscript(content)?.tokens.output).toBe(10);
  });

  test("skips lines with no usable timestamp", () => {
    const content = [
      line({
        sessionId: "s1",
        message: { id: "x", usage: { output_tokens: 5 } },
      }),
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
    ].join("\n");
    expect(parseTranscript(content)?.tokens.output).toBe(10);
  });

  test("treats negative and non-numeric counts as zero", () => {
    const s = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", {
        output_tokens: -5 as unknown as number,
      }),
    );
    expect(s?.tokens.output).toBe(0);
  });

  test("returns null when there is no session id at all", () => {
    expect(parseTranscript("")).toBeNull();
    expect(
      parseTranscript(line({ timestamp: "2026-08-01T10:00:00Z" })),
    ).toBeNull();
  });

  test("brackets the session with first and last seen", () => {
    const content = [
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 1 }),
      usageLine("m2", "2026-08-01T12:30:00Z", { output_tokens: 1 }),
    ].join("\n");
    const s = parseTranscript(content);
    expect(s?.firstSeen).toBe("2026-08-01T10:00:00.000Z");
    expect(s?.lastSeen).toBe("2026-08-01T12:30:00.000Z");
  });
});

describe("isEmpty", () => {
  test("is true when the watermark left nothing", () => {
    const s = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
      { since: new Date("2026-08-02T00:00:00Z") },
    );
    expect(s && isEmpty(s)).toBe(true);
  });

  test("is false when anything at all came through", () => {
    const s = parseTranscript(
      usageLine("m1", "2026-08-01T10:00:00Z", { output_tokens: 10 }),
    );
    expect(s && isEmpty(s)).toBe(false);
  });
});

describe("toolPaths", () => {
  const use = (input: Record<string, unknown>) => ({
    content: [{ type: "tool_use", name: "Bash", input }],
  });

  test("reads absolute paths in a shell command, not its words", () => {
    expect(
      toolPaths(
        use({
          command:
            "cd /home/user/web && grep -rn foo src | head; cat '/home/user/cli/go.mod' >/dev/null 2>&1",
        }),
      ),
    ).toEqual(["/home/user/web", "/home/user/cli/go.mod"]);
  });

  test("reads a Windows path, and nothing from a message without tools", () => {
    expect(toolPaths(use({ file_path: "D:\\code\\api\\a.ts" }))).toEqual([
      "D:\\code\\api\\a.ts",
    ]);
    expect(toolPaths({ content: "plain text" })).toEqual([]);
    expect(toolPaths(undefined)).toEqual([]);
  });

  test("takes no program run by its path", () => {
    expect(
      toolPaths(
        use({ command: "/home/u/flutter/bin/flutter build /home/u/app" }),
      ),
    ).toEqual(["/home/u/app"]);
  });

  test("takes no URL for a path", () => {
    expect(
      toolPaths(use({ command: "curl -s https://api.github.com/x /home/u/a" })),
    ).toEqual(["/home/u/a"]);
  });

  test("keeps at most eight", () => {
    const command = Array.from({ length: 20 }, (_, i) => `/f/${i}`).join(" ");
    expect(toolPaths(use({ command }))).toHaveLength(8);
  });
});
