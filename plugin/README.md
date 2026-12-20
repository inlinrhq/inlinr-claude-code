# inlinr for Claude Code

Tracks the time you spend with Claude Code, Codex and Gemini CLI, the tokens
used and the lines the assistant wrote, on [inlinr.com](https://inlinr.com/?utm_source=inlinr-claude-code&utm_medium=readme).

- Install: `/plugin install inlinr --marketplace inlinrhq/inlinr-claude-code`
- Connect once with `/inlinr:activate`. Nothing is sent before that. The
  plugin declares no hook: after you agree, `/inlinr:activate` adds hooks to
  your `~/.claude/settings.json` that run the sync in the background for
  every Claude Code session on the machine. `/inlinr:deactivate` removes
  them.
- What leaves the machine: file paths, project and branch names, line
  counts, token counts, model and session id. Never a prompt, a response or
  a file's content.
- Commands: `/inlinr:activate`, `/inlinr:status`, `/inlinr:deactivate`,
  `/inlinr:cloud`, `/inlinr:upgrade`.

Guide: https://inlinr.com/guides/track-claude-code ·
Privacy: https://inlinr.com/privacy ·
Source and issues: https://github.com/inlinrhq/inlinr-claude-code
