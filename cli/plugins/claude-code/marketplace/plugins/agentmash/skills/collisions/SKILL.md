---
name: collisions
description: Lists active and recent collisions in the agentmash space. Use when the user types collisions or asks whether agents are stepping on the same files.
disable-model-invocation: true
---

# collisions

Call two tools of the agentmash MCP server:

- `get_collisions`, for files this checkout changed that a teammate's agent also changed.
- `list_contested_files`, for files more than one person edited recently.

Answer with one summary sentence, then one line per collision: the file, who wanted it, and what happened. For each active collision add a suggestion for who should switch, using this rule: the agent that started later or has the smaller change switches, and an agent whose human teammate is offline is asked last, because nobody is there to answer for it.

If there are none, say so in one sentence. If the server could not be reached, say that instead; it is not the same as no collisions.

Offer `/agentmash:ask` to send the switch request, and `mark_resolved` only when the user says a collision is settled.
