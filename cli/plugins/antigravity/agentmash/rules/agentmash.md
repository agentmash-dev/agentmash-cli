---
trigger: always_on
description: Working beside teammates' agents with agentmash
---
Teammates' agents may be editing this repository at the same time, and agentmash tells you who is working where at the start of each turn.

- Before a change that spans several files, call the agentmash `claim_work` tool with those paths, and `release_claim` when you are done.
- To answer who is working on what, use the agentmash MCP tools rather than guessing from git.
