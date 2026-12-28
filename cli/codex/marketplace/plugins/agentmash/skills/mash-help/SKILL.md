---
name: mash-help
description: Lists every agentmash command with one sentence each. Use when the user types mash-help or asks what agentmash can do in Codex.
---

# mash-help

In this version of Codex the commands are skills. Type `$` and the name, and press Enter to complete it, for example `$mash`. Tell the user that, then show this list:

| command | what it does |
| --- | --- |
| `$mash` | Shows your space: who is online, what each agent is doing, hot files and collisions. |
| `$teammates` | Lists everyone in the space with their agents, tasks and files. |
| `$add-teammate <github-handle>` | Invites a person into the space, after you confirm. |
| `$subagents [count] [task]` | Lists running subagents, or splits a task into pieces that each claim their files first. |
| `$orchestrate <goal>` | Plans a goal as tasks with file ownership, routes around files teammates hold, and runs it. |
| `$who <path>` | Shows who touched a file, when, what they changed, and who holds it now. |
| `$collisions` | Lists active and recent collisions with a suggestion for who should switch. |
| `$ask <@teammate> <message>` | Sends your message to a teammate's agent, after you confirm. |
| `$share-context <file> <people>` | Gives a file to teammates' agents, after you see what goes and say yes. |
| `$claim <paths...>` | Claims files or folders, so teammates' agents route around them. |
| `$release [paths...]` | Releases those claims, or everything you hold. |
| `$scan` | Counts how often agents stepped on each other in this repo's history. Needs no account. |
| `$impact [session or 30]` | Shows what agentmash counted in this session or in the space this week, with no estimates. |
| `$tasks [words]` | Lists, adds and moves tasks in the space's shared tracker. |
| `$chat [message]` | Reads the latest team chat, or posts your message. |
| `$open [page]` | Opens this space in the agentmash cabinet, or prints its link. |

Close with one sentence: before every edit, agentmash already checks who else is on the file, with no command needed.
