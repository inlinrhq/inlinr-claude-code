---
name: status
description: Check whether inlinr time tracking works on this machine, and update the plugin. Use when the user types /inlinr or asks whether inlinr is tracking, its status, or to update it.
---

Run this exact command and show the user its full output:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/index.js" status
```

It reports which build is running, whether this machine is connected, when a
sync last happened, and how many transcripts are in scope.

If it says the plugin is not connected, or that there are no hooks, offer
to set it up with the inlinr:activate skill.

## In a Claude Code cloud session

The output then has a `Tracked` line instead of `Account` and `Hooks`. Two
ways can track a cloud session and the plugin sees only its own: the
environment's setup line, and the inlinr connector (the inlinr-cloud
plugin's hooks call it through claude.ai).

- If you have a `session_status` tool from the inlinr connector (whatever
  its server is named: `inlinr`, `claude_ai_inlinr`, or the inlinr-cloud
  plugin's; load it first if it is deferred), call it with the
  `Session` id from the output and show its answer next to the plugin's: it
  says whether inlinr holds this session, which way tracks it, and the time
  of the session, today and this week.
- If you have no such tool and the `Tracked` line says it is not tracked,
  say that neither way is in place, and offer the inlinr:cloud skill.
- If you have no such tool and the `Tracked` line names the connector, say
  that inlinr-cloud is installed but the inlinr connector does not seem to
  be added to this claude.ai account, and offer the inlinr:cloud skill.
- Never offer inlinr:activate there: nothing signs in from a cloud session.
- Never run `claude plugin ...` there: plugins come from the claude.ai
  account. One added from the inlinr marketplace on claude.ai updates
  itself. One uploaded as a zip never does: tell the user to remove it from
  Plugins on claude.ai and add inlinr from the marketplace
  `inlinrhq/inlinr-claude-code` instead. Either way it applies to the next
  session.

## Updating on a machine

If the user asks to update the plugin, or the version looks older than they
expect, run:

```bash
claude plugin marketplace update inlinr && claude plugin update inlinr@inlinr
```

The plugin cache is keyed by version and will not re-fetch one it already has,
so if that changes nothing, run `claude plugin uninstall inlinr@inlinr` then
`claude plugin install inlinr@inlinr --scope user`. If the `claude` command is
not available (the desktop app does not always put it on the PATH), tell them
to open the `/plugin` menu, pick the inlinr marketplace and choose Update.
Either way the new version applies to the next session, not this one.
