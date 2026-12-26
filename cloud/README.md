# inlinr-cloud

Tracks your Claude Code cloud sessions on inlinr.com, with no token and no
network setting. It brings the inlinr connector with it.

1. On claude.ai, Plugins → Add → Add a marketplace:
   `inlinrhq/inlinr-claude-code`.
2. Add `inlinr-cloud` from it (and `inlinr`, for the `/inlinr:*` commands).
3. Right away, connect it to inlinr.com: Finish setup on the plugin, then
   Connect beside `inlinr`, keep the sign-in choices claude.ai marks as
   detected, then sign in and allow it. Until then each hook fails
   ("MCP server 'inlinr' not connected"); the turn goes on, but nothing is
   tracked.

For cloud sessions only: in Claude Code on your machine, use `inlinr`.

A marketplace plugin updates itself (claude.ai can take a few minutes; Manage
marketplaces, then Check for updates, forces it). Anthropic's plugin directory accepts
`mcp_tool` hooks only from organizations it has verified, so the plugin is
not listed there yet.

`.mcp.json` declares the connector: the remote MCP server
`https://inlinr.com/api/mcp`, named `inlinr`. claude.ai adds it to the
account as a connector of that name (seen on 1/12/2026: an account that
already had a custom connector `inlinr` with the same address got that one
attached to the plugin, not a second), and a cloud session reaches it as `inlinr`, through
claude.ai: the hooks call `inlinr`, never `plugin:inlinr-cloud:inlinr`, a
copy Claude Code would connect from the container itself (checked in a cloud
session on 1/12/2026: refused by the network, "not connected").

Its hooks (`mcp_tool`) call the connector's `record_activity`: on each
prompt and when Claude stops, with the session id and its folder, and after
each Edit, Write or MultiEdit, with the file's path, its GitHub repository and
its line counts against the last commit, as Claude Code gives them. claude.ai
makes the call, not the container, so the session is tracked even when its
environment's network access does not allow inlinr.com. Never the file's
content.

Two `command` hooks run `dist/thread.js` (from `src/cloud-thread.ts`) in the
threads where Claude Code only serves the tools
(`CLAUDE_CODE_MCP_SERVE_CHILD=1`), and nowhere else. There only `command`
hooks run, at `SessionStart` and `PreToolUse`: an `mcp_tool` one before an
edit was tried in 0.4.0 and never reached the connector (checked on
26/12/2026, in a thread opened with it). At the start, the first prints a
line asking Claude to call the connector's `claim_session`: once an hour
at most until inlinr.com takes a beat, then 20 hours after that ask. Before a tool, the second sends the
repository, its branch and an edited file's path, once a minute at most each,
from a detached process so the tool never waits for the network. No token, and
one written in a remote's address is taken out:
inlinr.com takes the beats of a claimed session by its id. The environment
must allow inlinr.com. An edit refused afterwards is still sent.

When inlinr.com's setup line also runs in the environment (its network must
allow inlinr.com), it sends the session's own beats (tokens, model, branch
too) and inlinr.com keeps those instead.

## The zip, for a connector added by hand

inlinr.com also serves https://inlinr.com/inlinr-cloud.zip, built from its own
copy of these files (`src/lib/cloud/companion.ts` in inlinr-web). That copy
has no `.mcp.json`: its hooks call a connector named `inlinr` that the person
added on claude.ai (Settings → Connectors, a custom connector with the URL
above). An uploaded zip never updates. Both copies call `inlinr`: a change to
the `mcp_tool` hooks' input changes both together. They differ by `.mcp.json`
and by the two `command` hooks, which the zip does not have.

It is a plugin of its own, apart from `inlinr`, because a hook that names a
connector that is not there shows "MCP server '…' not connected" on every
turn: `inlinr` stays usable on its own.
