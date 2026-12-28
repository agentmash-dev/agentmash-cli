# agentmash for Claude Code

agentmash tells every agent on a repository who else is working on which files, so teammates' agents stop overwriting each other. This plugin brings it into Claude Code.

Before every edit, agentmash asks your team's room who else is on that file and tells Claude in a few words. When a teammate's agent is editing the same file right now, Claude Code holds the edit for eight seconds and offers to pick another file, ask your teammate's agent, or edit anyway. With no answer, the edit goes ahead.

`/mash` opens a pane beside the transcript with your space, who is online, what their agents are editing, claims and collisions. `/impact`, `/teammates`, `/who <path>` and `/open` answer at once, without a Claude turn. The commands that need Claude are skills: `/agentmash:orchestrate`, `/agentmash:subagents`, `/agentmash:ask` and the rest. Only `mash`, `who`, `claim` and `release` are offered to Claude on its own.

## What it sends, and where

agentmash works through a room on agentmash.dev, or on a server you run yourself. After you sign in with `npx agentmash login`, the hooks send your room the names of the files and functions your agents change, the branch, and the task your agent states when it claims work, which your teammates and their agents see. Your prompts never reach our server. A file you share is kept on our server, readable by it, for the people you sent it to, until you take it back, and it is sent only after you say yes. With a note-taker connected, your machine gives your meeting notes to a model under your own Claude account, and only the decisions and next steps you say yes to reach our server. Without signing in, the plugin sends nothing. Events are kept for 7 days by default.

The hooks run the scripts `npx agentmash login` installs in `~/.agentmash/hooks`, through `scripts/agentmash.mjs` in this plugin, and the MCP server starts the same way, or from the published `agentmash` package at this plugin's version. The pane, the band above the prompt and the commands are a mod (`hooks/mod/` in this folder), which reads your sign-in from `~/.agentmash` and asks your room over HTTPS.

## Install

```
npx agentmash@latest claude
```

or, in Claude Code, `/plugin install agentmash --marketplace agentmash-dev/agentmash-cli`. Tested with Claude Code 2.1.304 and 2.1.335.
