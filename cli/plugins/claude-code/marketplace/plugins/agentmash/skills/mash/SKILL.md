---
name: mash
description: The agentmash home screen. Use when the user types mash, or asks who on the team is online, what their agents are doing, which files are busy, or whether there are collisions.
---

# mash

Show the user their agentmash space in a few lines.

Call the `mash_overview` tool of the agentmash MCP server once and present its result as it is: the summary sentence first, then the table of teammates and their agents, then hot files and collisions when there are any. Do not add commentary, and do not run shell commands to gather the same facts.

First run:

- If the result says this machine is not signed in, tell the user in one sentence and offer to run `npx agentmash login` in the shell. Run it only after they agree, since it opens a browser.
- If the result says this repository is not connected to a space, offer to run `npx agentmash init`, which creates a space for the repository or joins the one a teammate already made. Run it only after they agree.
- If the result says the server could not be reached, say so in one sentence. Do not treat that as an empty space.

If a collision is listed, end with one sentence suggesting who should switch files, and mention that `/agentmash:ask` can send that request to the teammate's agent.

Working alone: when the result says the user is the only one here so far, that is a space with one person in it, not a fault. Say it the way the result does, with their own agents beside it, and never as if something were missing or broken. When the result suggests `scan`, `orchestrate` or `add-teammate`, name them as `/agentmash:scan`, `/agentmash:orchestrate` and `/agentmash:add-teammate`, and add no suggestion of your own.

Keep the result's last line, the link to the cabinet, as it is.
