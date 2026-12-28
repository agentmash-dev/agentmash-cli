---
name: open
description: Opens this space's page in the agentmash cabinet on agentmash.dev, or prints its link when no browser can be opened. Use only when the user types open, or asks to see the space, its analytics, tasks, chat or settings in the browser.
disable-model-invocation: true
---

# open

One word after the command may name a page: people, tasks, chat, analytics, live, changes, collisions, history or settings, or a task's id such as `T-12`. Anything else, or nothing, means the space's overview.

Call the `mash_overview` tool of the agentmash MCP server once, and take the cabinet link from the line of its result that names the cabinet. Never build or guess a link yourself: the tool knows the server and the space. When that link names a space (it contains `/app/s/`), add `/` and the page to it for a page, or `/tasks/` and the id for a task.

When you can run shell commands here, open the link with the system's opener: `open "<link>"` on macOS, `xdg-open "<link>"` on Linux, `start "" "<link>"` on Windows. Then say in one sentence that the cabinet is open on that page. When you cannot run commands, or the opener fails (a remote machine, a sandbox, no browser), print the link on its own line and say in one sentence that it opens the space in the cabinet.

If the result says this repository is not connected to agentmash yet, print the cabinet's start page, `https://agentmash.dev/app`, where a space can be made, and say that `npx agentmash init` connects the repository. If it says the server could not be reached, say that in one sentence and print no link.
