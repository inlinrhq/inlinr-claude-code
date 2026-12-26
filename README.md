<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://inlinr.com/brand/inlinr-logo-on-dark.svg">
  <img alt="inlinr" src="https://inlinr.com/brand/inlinr-logo-on-light.svg" height="36">
</picture>

# inlinr-claude-code

Track your Claude Code sessions on [inlinr.com](https://inlinr.com/#utm_source=inlinr-claude-code&utm_medium=readme) — time,
token usage, and how many lines the assistant actually wrote. Since 0.6.0 it
reads Codex and Gemini CLI sessions on the same machine too: see
[Codex and Gemini CLI](#codex-and-gemini-cli).

What the dashboard then shows, and a walk through setting it up:
[Claude Code integration](https://inlinr.com/integrations/claude-code#utm_source=inlinr-claude-code&utm_medium=readme) and the
guide [tracking Claude Code, Codex and Gemini CLI](https://inlinr.com/guides/track-claude-code#utm_source=inlinr-claude-code&utm_medium=readme).

Works on macOS, Linux and Windows.

## Install

```
claude plugin marketplace add inlinrhq/inlinr-claude-code
claude plugin install inlinr@inlinr --scope user
```

`--scope user` installs it for every project on the machine. Installed for one
project only, the plugin runs in that project's sessions and nowhere else —
which looks exactly like an activation that only covers one session.

Then, once, inside Claude Code:

```
/inlinr:activate
```

That prints a link, you approve it in the browser, and it saves a device token
in `~/.inlinr`. Then it asks whether to add inlinr's hooks to your
`~/.claude/settings.json`. That covers the machine: every session, every
project, the terminal and the desktop app alike. There is nothing else to
install.

**The plugin declares no hook.** Since 0.9.0 nothing runs until you say so:
Anthropic's plugin directory refuses a plugin whose hooks run a command on
your machine without asking. On a yes, `/inlinr:activate` runs
`setup claude-code`, which copies the script to `~/.inlinr/agents.js` and adds
the seven hooks below to your user settings, marked `--from claude-code`, where
you can read and remove them. When the plugin updates, the next sync takes the
new build from Claude Code's plugin cache, so you activate once per machine.
`/inlinr:deactivate` (disconnect) takes the hooks out. A machine set up with an
earlier release runs `/inlinr:activate` once after updating.

**One connection per machine.** Since 0.7.0 the token is saved in
`~/.inlinr/config.toml`, where the inlinr VS Code extension and the `inlinr`
command read theirs. Connect any one of them and the others are connected:
with the extension already signed in, this plugin tracks without
`/inlinr:activate`, from the moment it first runs, and Claude says so once in
that first session. A machine activated by an earlier release has its token
moved from `~/.inlinr/claude-code.json` to the shared file at the first sync
(when that file has none), so the extension uses it too.

On a machine already connected, `/inlinr:activate` does not ask for a new
approval: it keeps the connection and resumes tracking. To move the machine to
another inlinr account, ask for activation with `--replace`; every plugin on
the machine moves with it, and the old device is revoked.

A machine where this plugin was deactivated with an earlier release stays off
for Claude Code even if the extension is signed in: `/inlinr:activate` turns it
back on.

**Tracking starts when you activate, not before.** Claude Code keeps every
transcript it has ever written, so a first sync could otherwise upload months
of past work — attributed to projects you may never have wanted tracked — the
moment you connect a plugin. Nobody asks for that by activating something.

A slash command rather than a path to type, because the installed path contains
a version number — `~/.claude/plugins/cache/inlinr/inlinr/<version>/` — so any
path in a readme is wrong the moment the plugin updates, and `~` does not expand
in `cmd.exe` either. Claude Code substitutes `${CLAUDE_PLUGIN_ROOT}` for us.

## Commands

| Command | What it does |
|---|---|
| `/inlinr:activate` | Connect this machine. Opens a page, you approve it there. |
| `/inlinr:status` | Which build is running and whether a newer one is out, whether it is connected, when it last synced, how many transcripts are in scope. In a cloud session: which way tracks it, the setup line or the inlinr connector, and, with the connector, the session's time, today's and the week's. |
| `/inlinr:activate`, then the last 30 days | Once the hooks are in, `activate` offers to send your Claude Code work of the 30 days before it, read from the transcripts already on the machine. Only on a yes, once, and only on a machine where this plugin was never used before: never after a pause, a sign-out or a change of account. |
| `/inlinr:deactivate` | Pause Claude Code tracking here, or disconnect the machine (asks which). |
| `/inlinr:cloud` | How to track Claude Code cloud sessions: the inlinr connector first, then the setup line from inlinr.com. Connects nothing. See [Cloud sessions](#cloud-sessions). |
| `/inlinr:upgrade <package> [version]` | Upgrade an npm dependency: reads its breaking changes, migration guides and advisories from inlinr, finds where the code uses it, upgrades, fixes and runs your checks. Only the package name and the two versions are sent. |

You do not have to type them. Ask Claude in plain words ("is inlinr
tracking?", "connect inlinr", "update inlinr") and it runs the right one, which
is the only way in the desktop app's chat. `deactivate` is the exception: it
only runs when you type it.

If a session starts on a machine that is not connected, or whose device was
removed from your account, Claude is told so and offers to fix it. Nothing is
said when tracking works.

There is deliberately no command to list your languages, sessions or files. The
dashboard shows all of that with a period picker and drill-down, and a table of
languages printed into a terminal is a thing people run once. `status` exists
because "is this actually working" is a question you have *here*, in the
session, and cannot answer from the dashboard — an empty dashboard looks the
same whether nothing was tracked or nothing was sent.

## Codex and Gemini CLI

Codex (the CLI and the desktop app) and Gemini CLI write their sessions to
disk, like Claude Code: `~/.codex/sessions/` (or `$CODEX_HOME`) and
`~/.gemini/tmp/<project>/chats/`. Every sync reads them as well, so **with the
plugin installed and activated, there is nothing to do**: work in Codex or
Gemini CLI shows up on inlinr under that assistant, with its model, tokens and
the lines it wrote, the next time Claude Code syncs. Each has its page on
inlinr.com: [Codex](https://inlinr.com/integrations/codex#utm_source=inlinr-claude-code&utm_medium=readme) and
[Gemini CLI](https://inlinr.com/integrations/gemini-cli#utm_source=inlinr-claude-code&utm_medium=readme).

Without Claude Code, run the same script from your assistant's own hook. It
needs Node 18 or later:

```
curl -fsSL https://github.com/inlinrhq/inlinr-claude-code/raw/main/dist/index.js -o inlinr.js
node inlinr.js activate --editor codex     # or gemini-cli
node inlinr.js setup codex                  # or gemini-cli
```

`setup` copies the script to `~/.inlinr/agents.js` and adds one hook:

- **Codex**: `notify` in `~/.codex/config.toml`, run after each turn. Codex
  takes a single `notify` program; if you already have one, `setup` leaves it
  and prints the command to call from it.
- **Gemini CLI**: an `AfterAgent` and a `SessionEnd` hook in
  `~/.gemini/settings.json`, named `inlinr`. Gemini CLI waits for its hooks,
  so this one hands the sync to a background process and returns at once.

Run both commands again to update the copy. With the Claude Code plugin on the
same machine, the plugin keeps `~/.inlinr/agents.js` on its own version.

As with Claude Code, tracking starts at activation: sessions from before are
not sent. Codex counts tokens per response; cached input is reported apart
from input. Gemini CLI 0.38 and older wrote sessions as one JSON file
rewritten whole, which is not read.

## Cloud sessions

Claude Code on the web runs each session in a fresh container, often outside
any repository (a project's threads), and it does not install plugins. What
runs in every container is the environment's **setup script**, so cloud
tracking is one line there:

1. On inlinr.com, open Settings → Editors, choose **Add device**, then **Get
   the setup line**. `/inlinr:cloud` says the same.
2. On claude.ai/code, open the settings of a cloud environment only you use
   (the gear beside it) and paste the line into **Setup script**. If its
   network access is Custom, add `inlinr.com` to the allowed domains.

Each container then downloads this plugin from inlinr.com, runs it only if its
SHA-256 is the one inlinr pinned, and installs its hooks at user level, so
every session is tracked in every repository. The line's token can send
activity and nothing else, and from 0.7.1 it is bound to the claude.ai account
of the first session that uses it (the plugin sends a SHA-256 of
`CLAUDE_CODE_ACCOUNT_UUID`, never the account itself): sessions of another
account are refused.

A cloud session with the plugin but no line (for example the plugin turned on
in your claude.ai account) is told so at its start, with where to get the line.
The line is never printed in a session: whatever is printed there goes into
its transcript.

### With the inlinr connector (no token, no network setting)

The setup line can be replaced by the inlinr connector, which comes with the
companion plugin `inlinr-cloud`:

1. On claude.ai, Plugins → Add → Add a marketplace:
   `inlinrhq/inlinr-claude-code`.
2. Add this plugin and `inlinr-cloud` from it.
3. Right away, Finish setup on `inlinr-cloud` and connect `inlinr` to
   inlinr.com: until then its hooks fail ("MCP server 'inlinr' not
   connected") and nothing is tracked.

`inlinr-cloud` declares the connector (`cloud/.mcp.json`, the remote
server `https://inlinr.com/api/mcp`) and has `mcp_tool` hooks that call its
`record_activity`: on each prompt and when Claude stops, and after each Edit,
Write or MultiEdit (the file's path, its GitHub repository, its line counts;
never its content). claude.ai makes those calls, not the container, so the
session is tracked even when its environment's network access does not allow
inlinr.com, which is the default. A connector added by hand (a custom
connector named `inlinr`) is the same connector: claude.ai attaches it to
`inlinr-cloud` instead of adding a second. The zip inlinr.com serves holds the
same hooks without `.mcp.json`.

Some threads of a Claude project run Claude outside the container, which only
serves its tools (`CLAUDE_CODE_MCP_SERVE_CHILD=1`), and those hooks never reach
the connector there. Since 0.5.0, `inlinr-cloud` tracks these threads another
way: at the start it asks Claude to link the thread to your account through the
connector (once an hour at most until it is, then once a day), then a command run before each tool sends
inlinr.com the repository's address, its branch and the path of an edited file, at most
once a minute each, never a command nor a file's content. It needs an
environment whose network allows inlinr.com, and counts no tokens, model or
lines; an edit you refuse is still sent. Everywhere else that command does
nothing.

When the container does reach inlinr.com, this plugin also sends the
session's own beats, with the session id in `x-inlinr-session` instead of a
token; they add tokens, the model and the branch, and inlinr.com keeps them
instead of the connector's. A claim lasts 24 hours after the last call, for
your account only. No token is ever in the container; disconnect the
connector in Settings → Editors on inlinr.com.

The hooks live in a plugin of their own because a hook naming a connector that
is not there shows "MCP server '…' not connected" on every turn.

A cloud session that has this plugin but no token and no `inlinr-cloud` tells
Claude so at its start: Claude offers to add `inlinr-cloud` from the
marketplace (it brings the connector), or the setup line for one environment
(0.10.2). A
session tracked by a setup line that cannot reach inlinr.com says so too
(0.8.3), and how to allow it.

### What the commands say in a cloud session

Nothing signs in from a cloud session: a container is gone after it, and
would leave one device per session. So, from 0.11.0:

- `/inlinr:status` shows both ways and which one tracks this session: the
  setup line when its beats reach inlinr.com, else the connector when
  `inlinr-cloud` is installed, else neither, with `/inlinr:cloud` as the
  way out. With the connector added, Claude also calls its read-only
  `session_status` tool: whether inlinr holds this session, by which way,
  and the time of the session, today and this week. It never proposes
  `claude plugin update` there: plugins come from the claude.ai account.
- `/inlinr:activate` and `/inlinr:cloud` print the two ways, the connector
  first, and change nothing.
- `/inlinr:deactivate` says a pause holds for the container only, and where
  each way is turned off.
- A session that works in no repository (a project's thread with none) is
  counted in a project named `scratch`, by this plugin as by the connector
  instead of nowhere. A thread that reads or runs commands in one of its
  repositories without changing folder counts in that repository (0.11.1).
- A new session is tracked from its first tool call, not two minutes in.

`INLINR_TOKEN` still works on any machine nobody activates by hand, such as a
CI runner: it is used only when the machine has no token of its own. The older
hooks block for a repository's `.claude/settings.json` is gone: it downloaded
the plugin from GitHub, which many cloud environments block, and never ran in a
session started outside that repository.

The token and the beats only ever go to `https://inlinr.com`: since 0.5.1 an
`INLINR_API_URL` pointing anywhere else (a repository can set environment
variables for Claude Code) is ignored, except `localhost` for development.

## Updating

```
claude plugin update inlinr@inlinr
```

The plugin cache is keyed by version and will not re-fetch one it already has,
so if that changes nothing, uninstall and install again. `/inlinr:status`
prints the running version, which is the fastest way to tell whether an update
actually took. In the desktop app, ask Claude to update inlinr, or use the
`/plugin` menu.

`/inlinr:status` also says when inlinr.com lists a newer release, and
whether it fixes tracking or privacy: the plugin learns it from the answer
to its own heartbeats, with no other call.

To have every machine update on its own, set `autoUpdate` on the marketplace
in `~/.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "inlinr": {
      "source": { "source": "github", "repo": "inlinrhq/inlinr-claude-code" },
      "autoUpdate": true
    }
  }
}
```

## Disconnecting

```
/inlinr:deactivate
```

Claude asks which of two you mean:

- **Pause** (`deactivate --pause`): Claude Code, Codex and Gemini CLI are no
  longer tracked on this machine. The inlinr extension and the `inlinr`
  command keep the machine's connection; nothing is revoked.
- **Disconnect the machine** (`deactivate --machine`): the token is revoked on
  inlinr.com and cleared, and every inlinr plugin on the machine stops.
  Signing out from the extension or the `inlinr` command does the same.

Your history is untouched either way. `/inlinr:activate` resumes after a pause
or connects the machine again; tracking starts from that moment, and what was
done while paused or signed out is not sent.

To pause every inlinr plugin on the machine at once (VS Code too), for an
hour or until you resume, use `inlinr pause [--for 1h]` and `inlinr resume`, or
Pause tracking in VS Code: this plugin reads the same switch and sends
nothing while it is on, then or later. `/inlinr:status` shows it.

**If the plugin seems stuck on an old version**, see [Updating](#updating).

**No binary, no PATH, no antivirus argument.** Claude Code is a Node program,
so Node is on the machine by definition — the plugin reads the transcripts,
talks to the API and stores its token itself. Asking someone to download an
unsigned executable and then argue with Windows Defender about it, in order to
hand an API key to a plugin, was the wrong trade.

The [`inlinr` CLI](https://github.com/inlinrhq/inlinr-cli) still exists and is
still the right thing for editors that are not Node programs. It is no longer a
prerequisite for this one, and if you already have it activated, this plugin
uses the same `~/.inlinr` directory.

## What it does

Seven hooks in `~/.claude/settings.json`, all running `~/.inlinr/agents.js`
(the plugin's `dist/index.js`, copied). Two kinds:

| Hook | Why |
|---|---|
| `UserPromptSubmit`, `PostToolUse`, `SubagentStop` | Throttled to one sync every two minutes. These make a long session show up *while* it happens rather than only at the end. |
| `SessionStart`, `Stop`, `SessionEnd`, `PreCompact` | Unthrottled. The start sets the clock on a machine that has a token but has never synced; the others are the moments that mean "this is over". |

A sync that ran within the throttle exits before touching the filesystem, so a
hook firing on every tool call costs a process spawn and nothing else. Each
transcript is read from where the last sync stopped, so nothing is read or sent
twice, and positions are saved only once the server has the beats.

All seven are `async`, so nothing waits on them. That is the real guarantee that
a tracker never costs you a turn. The script also never exits non-zero from a
hook, as a second line of defence; failures go to `~/.inlinr/claude-code.log`,
and `/inlinr:status` points at it.

### How time is counted

Time is the gaps between beats, as everywhere on inlinr: a gap under your
keystroke timeout counts, a longer one means you walked away (the full
rule: [how coding time is counted](https://inlinr.com/guides/how-coding-time-is-counted#utm_source=inlinr-claude-code&utm_medium=readme)). So what matters
is that a beat exists for every stretch of real work:

- **One activity beat per minute** in which the session did anything — a
  prompt, a response, a tool result — at the moment the transcript says it
  happened. Reading code, running tests and waiting on a long answer are work
  too. When only file edits produced beats, twenty minutes of investigation
  before a one-line fix came out as nothing.
- **One file beat per file per two minutes** the assistant edited, carrying how
  many lines it added and removed: the changed lines alone, all of a new file,
  and the cells' own lines for a notebook. A file the assistant changes through
  a shell command (`sed`, a script, a formatter) gives time but no lines: the
  transcript does not say which.
- **Subagents count.** Their transcripts sit in their own files, and those are
  read too.

### Which project

Where the work happened, not where the session started. An edit belongs to the
repository its file is in; activity belongs to the repository of the directory
the session stood in at that moment. A session started in a folder that holds
several repositories gives its activity to the one it was editing nearest in
time. The branch is the one checked out when the sync runs.

### Two things that are easy to get wrong

- **Token totals in the transcript are running, not incremental.** The same
  message id is logged repeatedly while a response streams, each time with the
  totals so far. Summing the lines multiplies a response's cost by the number
  of chunks, so the previous contribution is superseded rather than added —
  including across two syncs that land mid-stream.
- **Cache tokens are kept apart from input.** They bill at very different rates
  — reads well below the input rate, writes above it — and collapsing them into
  one figure priced at the input rate overstates a long session by close to an
  order of magnitude, because most of a Claude Code turn is re-read context.

## What gets sent

Read from `~/.claude/projects/**/*.jsonl` — the transcripts Claude Code already
writes on your machine — and from Codex's and Gemini CLI's session files:

| Sent | Not sent |
|---|---|
| Paths of the files edited, from the repository's root | File contents, and the folders above the repository |
| Lines added / removed per edit | The code itself |
| Input / output / cache token counts | Your prompts |
| Model name, session id | Assistant responses |
| Repository remote, without a user or token written in it, and branch (the folder's name for a repository with no remote) | Anything from a folder outside any git repository, on a machine |
| When the session was active, to the minute | |

A session that stands in a folder holding several repositories (a Claude
project's thread starts in `/home/user`) is counted in the repository its
tools work on: a file it reads, a folder it searches, a path in a command,
inside the folder it stands in (a tool's own folder, such as `~/.nvm`,
does not count).
Those paths are only looked up on your machine to find the repository;
they are not sent.

Nothing from before activation is sent, unless you accept the offer of
`/inlinr:activate` to send the last 30 days: then the transcripts of those
30 days are read once, and the same fields as above go out. Each
repository's branch is the one it is on today, and a repository deleted
since is left out. A pause made with `inlinr pause` that ended before
activation left no trace, so that time is sent with the rest.

Work that cannot be tied to any git repository is skipped on a machine:
there is no project to attribute it to, and such a folder is often the
parent of several repositories. In a cloud session (0.11.0) it goes to the
session's repository when it has one, else to a project named `scratch`:
a file there is sent by its name alone, never its folders. A repository with no remote (local only, or not
pushed yet) is tracked under its folder's name; the path is never sent.
When the same session also works in a repository with a remote, its time
goes to that repository instead: it is an agent's copy of it (a worktree
copied for a ticket, a `git init` in a temporary folder). Its files keep
their paths from the copy's root and its branch. A new repository you
start inside such a session counts there too, until it has a remote.
One with no remote in a temporary folder (the system's temp folder, a
scratchpad, `.claude/worktrees/`, a cache) is an agent's or a quick test's:
when the session has no repository with a remote, its time goes to a
single project, `scratch`, never one project per folder.

`hide_file_names = true` under `[behavior]` in `~/.inlinr/config.toml` sends
every file as `HIDDEN.<ext>` (the language is still known), and
`hide_branch_names = true` sends no branch: the `inlinr` command and the VS
Code extension follow the same two switches.

When a sync or a sign-in fails on your machine (not a network error, not
the server refusing it, not a code left unapproved), the plugin tells inlinr, at most once a day for the same error:
the error message and stack with your home folder replaced by `~`, the plugin
version and your operating system. No token, nothing from the transcripts.
Turn it off with `error_reports = false` under `[behavior]` in
`~/.inlinr/config.toml`, `INLINR_ERROR_REPORTS=0`, or Claude Code's own
`DISABLE_ERROR_REPORTING` / `DISABLE_TELEMETRY`.

## Troubleshooting

**Nothing shows up.** Run `/inlinr:status`. It says whether this machine is
connected, when it last synced, how many transcripts have something new, and
whether errors have been logged.

**Cloud sessions do not show up.** Run `/inlinr:status` in one: its
`Tracked` line says which way tracks it, or why neither does.

## License

BSD-3-Clause
