/**
 * Reading Claude Code's own transcripts.
 *
 * Claude Code writes one JSONL file per session under
 * `~/.claude/projects/<slug>/<session-uuid>.jsonl`, and that file is the only
 * place token usage exists — it is never sent anywhere else. Everything this
 * plugin reports comes from parsing it.
 *
 * Two things here are subtle enough that getting them wrong is silent:
 *
 * **Token totals are running, not incremental.** The same message id is logged
 * several times while a response streams, each carrying the totals so far.
 * Summing the lines multiplies a response's cost by the number of chunks, so
 * the previous contribution for that id is subtracted before the new one is
 * added.
 *
 * **Cache tokens are kept apart from input.** They bill at very different
 * rates — reads well below the input rate, writes above it — and collapsing
 * them into one number priced at the input rate overstates a long session by
 * close to an order of magnitude, because most of a Claude Code turn is
 * re-read context.
 */

export type Tokens = {
  /** Fresh input, billed at the full input rate. */
  input: number;
  /** Context re-read from the prompt cache. */
  cacheRead: number;
  /** Context written to the prompt cache. */
  cacheWrite: number;
  output: number;
};

export type FileEdit = {
  path: string;
  timestamp: string;
  /** Net delta: positive when the assistant added more than it removed. */
  lineChanges: number;
  linesAdded: number;
  linesRemoved: number;
  /** Where the session stood when it made the edit. */
  cwd: string;
};

/**
 * A moment the session was doing something: a prompt, a response, a tool
 * result.
 *
 * This is what time is made of. Duration is computed from the gaps between
 * beats, and a session that only produced beats on file edits looked idle
 * through everything else — reading code, running tests, a long answer, a
 * subagent at work. Twenty minutes of investigation before a one-line fix
 * showed up as nothing, because the gap before the fix was over the timeout.
 */
export type Activity = {
  at: string;
  cwd: string;
  /**
   * Absolute paths the line's tool calls name (a file read, a folder
   * searched, a path in a shell command). A session whose folder holds
   * several repositories (a Claude project's thread starts in
   * `/home/user`) shows by them which one it works in without changing
   * folder.
   */
  paths?: string[];
};

/**
 * What the last message id contributed, carried from one sync to the next.
 *
 * Lines for one streaming message are consecutive, but a sync can land
 * between two of them. Without the carry, the next sync would see the id for
 * the first time and add its totals on top of what was already sent.
 */
export type Carry = { id: string } & Tokens;

/**
 * The assistant a session belongs to, as the wire enum spells it. It is both
 * the beat's `ai_tool` and its `editor`: the assistant is where the time was
 * spent.
 */
export type AiTool = "claude-code" | "codex" | "gemini-cli";

export type Session = {
  tool: AiTool;
  id: string;
  /** The newest working directory seen. */
  cwd: string;
  model: string;
  tokens: Tokens;
  edits: FileEdit[];
  activity: Activity[];
  firstSeen: string | null;
  lastSeen: string | null;
  carry: Carry | null;
};

export const emptyTokens = (): Tokens => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
});

type Usage = {
  input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  output_tokens?: number | null;
};

const n = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;

export type ParseOptions = {
  /** Skip entries at or before this instant. */
  since?: Date | null;
  /** Skip entries after this instant (a backfill stops where tracking began). */
  until?: Date | null;
  /** The last message of the previous read of this file. */
  carry?: Carry | null;
  /**
   * A subagent's own file. Every line in it is flagged `isSidechain`, and
   * those lines exist nowhere else — the parent file only holds the call
   * and the final answer. Skipping them lost the subagent's time, tokens
   * and edits entirely.
   */
  subagent?: boolean;
};

/**
 * Parse transcript lines into a session.
 *
 * Lines that do not parse are skipped rather than aborting the file: a
 * transcript being appended to while we read it will have a partial last line,
 * and that is normal rather than exceptional.
 */
export function parseTranscript(
  content: string,
  options: ParseOptions = {},
): Session | null {
  const sinceMs = options.since ? options.since.getTime() : null;
  const untilMs = options.until ? options.until.getTime() : null;

  let id = "";
  let cwd = "";
  let model = "";
  const tokens = emptyTokens();
  const edits: FileEdit[] = [];
  const activity: Activity[] = [];
  let firstSeen: number | null = null;
  let lastSeen: number | null = null;

  // Keyed by message id. Only the newest totals for an id count. Lines of
  // one message are consecutive, so only the last one needs to survive to
  // the next sync.
  let carry: Carry | null = options.carry ?? null;
  const seen = new Map<string, Tokens>();
  if (carry) seen.set(carry.id, carry);

  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (!line) continue;

    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    // In the main file, a sidechain line is a subagent's work logged by
    // an older Claude Code alongside the parent's. Current versions write
    // it to the subagent's own file, which is read on its own.
    if (entry.isSidechain === true && !options.subagent) continue;

    const ts =
      typeof entry.timestamp === "string"
        ? Date.parse(entry.timestamp)
        : Number.NaN;
    if (Number.isNaN(ts)) continue;

    if (typeof entry.sessionId === "string" && entry.sessionId)
      id = entry.sessionId;
    if (typeof entry.cwd === "string" && entry.cwd) cwd = entry.cwd;

    if (sinceMs !== null && ts <= sinceMs) continue;
    if (untilMs !== null && ts > untilMs) continue;

    const message = entry.message as
      | { id?: unknown; model?: unknown; usage?: Usage }
      | undefined;
    const result = entry.toolUseResult as EditResult | undefined;

    // Only conversation lines are activity. Bookkeeping lines (queue
    // operations, attachments, summaries) carry timestamps too, but they
    // are written by Claude Code, not by anyone working.
    if (!message && !result) continue;

    if (firstSeen === null || ts < firstSeen) firstSeen = ts;
    if (lastSeen === null || ts > lastSeen) lastSeen = ts;
    const at = new Date(ts).toISOString();
    const paths = toolPaths(message);
    activity.push(paths.length > 0 ? { at, cwd, paths } : { at, cwd });

    // Claude Code writes `<synthetic>` for messages it makes up itself (an
    // API error, an interrupted turn): no model wrote them, so the last real
    // one stays.
    if (
      message &&
      typeof message.model === "string" &&
      message.model &&
      !message.model.startsWith("<")
    ) {
      model = message.model;
    }

    const usage = message?.usage ?? (entry.usage as Usage | undefined) ?? null;
    if (usage) {
      const next: Tokens = {
        input: n(usage.input_tokens),
        cacheRead: n(usage.cache_read_input_tokens),
        cacheWrite: n(usage.cache_creation_input_tokens),
        output: n(usage.output_tokens),
      };
      const key =
        typeof message?.id === "string" && message.id ? message.id : "";
      // Supersede rather than add. See the note at the top.
      const before = (key && seen.get(key)) || emptyTokens();
      tokens.input += next.input - before.input;
      tokens.cacheRead += next.cacheRead - before.cacheRead;
      tokens.cacheWrite += next.cacheWrite - before.cacheWrite;
      tokens.output += next.output - before.output;
      // No id to key on: counted once, and nothing to supersede later.
      if (key) seen.set(key, next);
      carry = key ? { id: key, ...next } : null;
    }

    const path = editedPath(result);
    if (result && path) {
      // A write with nothing to count is still an edit. Recording it keeps
      // "files touched" honest.
      const { added, removed } = editedLines(result);
      edits.push({
        path,
        timestamp: at,
        lineChanges: added - removed,
        linesAdded: added,
        linesRemoved: removed,
        cwd,
      });
    }
  }

  if (!id) return null;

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
    carry,
  };
}

/** What Edit, Write, MultiEdit and NotebookEdit leave in the transcript. */
type EditResult = {
  type?: unknown;
  filePath?: unknown;
  /** The whole file, for a Write. */
  content?: unknown;
  structuredPatch?: Array<{ lines?: unknown }>;
  notebook_path?: unknown;
  original_file?: unknown;
  updated_file?: unknown;
  edit_mode?: unknown;
  old_source?: unknown;
  new_source?: unknown;
  error?: unknown;
  /** Held for the user to review: nothing is written yet. */
  staged?: unknown;
};

/** The file a tool result says it changed, or null when it changed none. */
function editedPath(result: EditResult | undefined): string | null {
  if (!result || result.staged === true) return null;
  if (typeof result.filePath === "string" && result.filePath)
    return result.filePath;
  // A refused notebook edit has its path too, with the error beside it.
  return typeof result.notebook_path === "string" &&
    result.notebook_path &&
    !result.error
    ? result.notebook_path
    : null;
}

type LineDelta = { added: number; removed: number };

const textLines = (text: string): string[] => {
  const lines = text.split("\n");
  // The newline that ends a file opens no line.
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};

function editedLines(result: EditResult): LineDelta {
  if (typeof result.notebook_path === "string") return notebookLines(result);
  // A new file has no patch: all of it was written.
  if (result.type === "create" && typeof result.content === "string")
    return { added: textLines(result.content).length, removed: 0 };
  let added = 0;
  let removed = 0;
  // Only the marked lines: a hunk's own totals count the unchanged lines
  // around the edit as well, three on each side.
  for (const hunk of Array.isArray(result.structuredPatch)
    ? result.structuredPatch
    : []) {
    if (!Array.isArray(hunk?.lines)) continue;
    for (const line of hunk.lines) {
      if (typeof line !== "string") continue;
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
  }
  return { added, removed };
}

/** The code and text of a notebook's cells, never their outputs. */
function cellLines(notebook: unknown): string[] | null {
  if (typeof notebook !== "string") return null;
  try {
    const cells = (JSON.parse(notebook) as { cells?: unknown }).cells;
    if (!Array.isArray(cells)) return null;
    return cells.flatMap((cell: { source?: unknown } | null) => {
      const source = cell?.source;
      return textLines(
        Array.isArray(source) ? source.join("") : String(source ?? ""),
      );
    });
  } catch {
    return null;
  }
}

/**
 * NotebookEdit gives no patch: the notebook before and after, or, when Claude
 * Code left those out of the transcript, the one cell it changed.
 */
function notebookLines(result: EditResult): LineDelta {
  const before = cellLines(result.original_file);
  const after = cellLines(result.updated_file);
  if (before && after) return changedLines(before, after);
  const { edit_mode: mode, old_source: old, new_source: source } = result;
  const text = (v: unknown) => (typeof v === "string" ? textLines(v) : []);
  if (mode === "insert") return changedLines([], text(source));
  // Without what the cell held, how much of it changed cannot be known.
  if (typeof old !== "string") return { added: 0, removed: 0 };
  return changedLines(text(old), mode === "delete" ? [] : text(source));
}

/** Past this many line pairs, all between the first and last change counts. */
const MAX_DIFF_CELLS = 4_000_000;

/** What a line diff would mark, by the longest common subsequence. */
function changedLines(before: string[], after: string[]): LineDelta {
  let start = 0;
  let a = before.length;
  let b = after.length;
  while (start < a && start < b && before[start] === after[start]) start++;
  while (a > start && b > start && before[a - 1] === after[b - 1]) {
    a--;
    b--;
  }
  const old = before.slice(start, a);
  const now = after.slice(start, b);
  let kept = new Array<number>(now.length + 1).fill(0);
  if (old.length * now.length <= MAX_DIFF_CELLS) {
    for (const line of old) {
      const next = [0];
      for (let i = 0; i < now.length; i++)
        next.push(
          line === now[i]
            ? (kept[i] ?? 0) + 1
            : Math.max(next[i] ?? 0, kept[i + 1] ?? 0),
        );
      kept = next;
    }
  }
  const same = kept[now.length] ?? 0;
  return { added: now.length - same, removed: old.length - same };
}

/** At most this many paths per line: a `find` can name hundreds. */
const MAX_PATHS = 8;

/** An absolute path in a shell command, Unix or Windows. */
const SHELL_PATH = /(?:^|[\s'"=:(])((?:\/|[A-Za-z]:[\\/])[^\s'"`;|&<>()$*?]+)/g;

/**
 * The absolute paths an assistant line's tool calls name: the path
 * arguments of Read, Grep, Glob, Edit and the like, and the paths in a
 * shell command. Only paths, never what the command does: they are
 * resolved to a repository on this machine and go no further.
 */
export function toolPaths(message: unknown): string[] {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return [];
  const found: string[] = [];
  const add = (v: unknown) => {
    if (typeof v !== "string" || found.length >= MAX_PATHS) return;
    // `//host/x` is what a URL leaves (`https://host/x`), not a path.
    if (!(/^\/[^/]/.test(v) || /^[A-Za-z]:[\\/]/.test(v))) return;
    if (!found.includes(v)) found.push(v);
  };
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const { type, input } = part as { type?: unknown; input?: unknown };
    if (type !== "tool_use" || !input || typeof input !== "object") continue;
    const args = input as Record<string, unknown>;
    add(args.file_path);
    add(args.path);
    add(args.notebook_path);
    if (typeof args.command === "string") {
      // A program run by its path (`~/flutter/bin/flutter`) is a tool,
      // not the session's work.
      for (const m of args.command.matchAll(SHELL_PATH)) {
        const path = m[1] ?? "";
        if (!/[\\/]bin[\\/]/.test(path)) add(path);
      }
    }
  }
  return found;
}

/** Nothing new since the watermark. */
export function isEmpty(session: Session): boolean {
  return (
    session.edits.length === 0 &&
    session.activity.length === 0 &&
    session.tokens.input === 0 &&
    session.tokens.output === 0 &&
    session.tokens.cacheRead === 0 &&
    session.tokens.cacheWrite === 0
  );
}
