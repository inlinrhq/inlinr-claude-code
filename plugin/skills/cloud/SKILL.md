---
name: cloud
description: Track Claude Code cloud (web) sessions on inlinr. Use when the user asks to track cloud or web sessions, or when inlinr:status says a cloud session is not tracked.
---

Run this exact command:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/index.js" activate --cloud
```

It returns at once, connects nothing and prints the two ways. Give the user
both, in that order:

1. **The inlinr connector**, once for their claude.ai account: add the
   custom connector, then the inlinr-cloud plugin from the inlinr
   marketplace. No token, no network setting, every environment.
   If you already have tools from an MCP server named `inlinr` (such as
   `session_status`), the connector is added: only inlinr-cloud may be
   missing.
2. **A setup line**, once per environment, made in inlinr's Settings →
   Editors and pasted into the environment's Setup script. It also sends
   tokens and the model, and needs inlinr.com in the allowed domains when
   the network access is Custom.

Also say that a session working in no repository is counted in a project
named scratch.

The line holds a token. Never ask the user to paste it, or any token, into
this chat, and never write it into a file of the repository: it belongs in the
environment's settings only.
