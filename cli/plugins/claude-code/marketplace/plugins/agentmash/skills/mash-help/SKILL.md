---
name: mash-help
description: Lists every agentmash command with one sentence each. Use when the user types mash-help or asks what agentmash can do in Claude Code.
disable-model-invocation: true
---

# mash-help

In Claude Code the commands are skills of the agentmash plugin: type `/agentmash:` and the name, for example `/agentmash:mash`. With the plugin on, `/mash`, `/impact`, `/teammates`, `/who` and `/open` also answer at once, without a turn. Tell the user that, then show this list:

| command | what it does |
| --- | --- |
| `/agentmash:mash` | Shows your space: who is online, what each agent is doing, hot files and collisions. |
| `/agentmash:teammates` | Lists everyone in the space with their agents, tasks and files. |
| `/agentmash:add-teammate <github-handle>` | Invites a person into the space, after you confirm. |
| `/agentmash:subagents [count] [task]` | Lists running subagents, or splits a task into pieces that each claim their files first. |
| `/agentmash:orchestrate <goal>` | Plans a goal as tasks with file ownership, routes around files teammates hold, and runs it. |
| `/agentmash:who <path>` | Shows who touched a file, when, what they changed, and who holds it now. |
| `/agentmash:collisions` | Lists active and recent collisions with a suggestion for who should switch. |
| `/agentmash:ask <@teammate> <message>` | Sends your message to a teammate's agent, after you confirm. |
| `/agentmash:share-context <file> <people>` | Gives a file to teammates' agents, after you see what goes and say yes. |
| `/agentmash:claim <paths...>` | Claims files or folders, so teammates' agents route around them. |
| `/agentmash:release [paths...]` | Releases those claims, or everything you hold. |
| `/agentmash:scan` | Counts how often agents stepped on each other in this repo's history. Needs no account. |
| `/agentmash:impact [session or 30]` | Shows what agentmash counted in this session or in the space this week, with no estimates. |
| `/agentmash:tasks [words]` | Lists, adds and moves tasks in the space's shared tracker. |
| `/agentmash:chat [message]` | Reads the latest team chat, or posts your message. |
| `/agentmash:open [page]` | Opens this space in the agentmash cabinet, or prints its link. |

Close with one sentence: before every edit, agentmash already checks who else is on the file, with no command needed.
