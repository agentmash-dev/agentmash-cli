---
name: release
description: Releases this agent's agentmash claims, all of them or only the given paths. Use when the user types release, or says they are done with or letting go of files.
---

# release

The arguments are optional paths. With paths, call the `release_claim` tool of the agentmash MCP server with those paths. With none, call `release_claim` with no arguments, which releases everything this agent's session holds.

Answer in one sentence that names what was released. If there was nothing to release, say that. Never release a teammate's claim.
