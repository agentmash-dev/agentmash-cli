---
name: claim
description: Claims files or folders for this agent in agentmash, so teammates' agents route around them. Use when the user types claim followed by paths, or asks to hold or reserve files.
---

# claim

The arguments are one or more paths relative to the repository root. A folder claims everything beneath it. If the user gave none, ask which files they mean; do not claim the whole repository on a guess, since a claim on everything tells teammates nothing.

Call the `claim_work` tool of the agentmash MCP server with the paths and a one-sentence `task` that says what the user is about to do there. If they did not say, ask in one sentence, because that sentence is what every other agent sees beside the claim.

Present the result as it is. If it reports an overlap with a teammate's claim, say who holds what, and offer to claim only the files that are free or to ask the teammate with `/agentmash:ask`. A claim is stated intent and not a lock, so say that once if the user seems to expect otherwise.
