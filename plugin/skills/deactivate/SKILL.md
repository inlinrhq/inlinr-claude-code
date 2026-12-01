---
name: deactivate
description: Stop inlinr tracking on this machine, for Claude Code only or for the whole machine
disable-model-invocation: true
---

In a Claude Code cloud session, say this first and run nothing unless the
user still wants it: a pause holds for this container only, which is gone
after the session (a setup line installs inlinr again in the next one). To
stop tracking cloud sessions, they remove the setup line from the
environment's Setup script (claude.ai/code, the gear beside the
environment), and turn off the inlinr connector in claude.ai's Settings →
Connectors, or remove inlinr cloud from their plugins there.

On a machine: the connection is the machine's, shared with the inlinr extension for VS Code
(Cursor, Windsurf) and the `inlinr` command. Stopping means one of two things,
so first ask the user which one they want, in these words:

- **Pause Claude Code here**: Claude Code, Codex and Gemini CLI are no longer
  tracked on this machine; the extension keeps tracking. Nothing is revoked.
- **Disconnect this machine**: the token is revoked on inlinr.com and every
  inlinr plugin on the machine stops.

Then run this exact command, with `--pause` or `--machine` for their answer,
and show the user its full output:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/index.js" deactivate --pause
```

Disconnecting also takes inlinr's hooks out of `~/.claude/settings.json`.
After a pause they stay, and send nothing until `/inlinr:activate`. If the
user only wants the hooks gone, run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/index.js" setup claude-code --remove
```

Their history is untouched either way: this stops tracking, it does not
delete anything. `/inlinr:activate` resumes after a pause, or connects the
machine again.
