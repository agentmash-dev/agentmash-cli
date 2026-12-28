---
name: teammates
description: Lists everyone in the agentmash space with their status, running agents, current task and files. Use when the user types teammates or asks who is on the team and what each person's agents are doing.
disable-model-invocation: true
---

# teammates

Call the `list_teammates` tool of the agentmash MCP server and present its result as it is: one summary sentence, then the table, with the user first and everyone else by login, as the tool orders them, so the list never reads as a ranking.

If the result says the machine is not signed in or the repository is not connected, say that in one sentence and name the command that fixes it (`npx agentmash login` or `npx agentmash init`). Do not invent teammates, statuses or files that the tool did not return.
