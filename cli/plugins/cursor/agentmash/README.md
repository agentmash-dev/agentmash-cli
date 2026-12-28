# agentmash for Cursor

Multiplayer for AI agents: every agent on your team knows who else is touching which files, so they stop overwriting each other.

agentmash tells every agent on a repo who else is touching what. These commands show your space, your teammates and their agents, and let you split work across subagents that claim their files before they start.

## Install

From the Cursor Marketplace, or in a terminal:

```
npx agentmash@latest login
```

`login` signs this machine in with GitHub and connects agentmash to every coding agent it finds, Cursor through this plugin. A plugin installed from the Marketplace works the same once the machine is signed in. Until then it lets every edit through, and its tools say that the machine is not signed in.

## What it adds

- A check before each edit: when a teammate's agent is in the same file, the first try is refused with what they did as the reason, and the same edit again goes through.
- Reports of the files your agent changes, so your teammates' agents see them too.
- The agentmash MCP server, which the commands below call.

## Commands

- `/add-teammate`: Invites a person into the current agentmash space by GitHub handle.
- `/ask`: Sends a message to a teammate's agent through agentmash.
- `/chat`: Reads the latest messages in the agentmash space's team chat, or posts a message the user wrote.
- `/claim`: Claims files or folders for this agent in agentmash, so teammates' agents route around them.
- `/collisions`: Lists active and recent collisions in the agentmash space.
- `/impact`: Shows what agentmash counted in this session or in the space over the last week or month, such as warnings before edits and what the agent did next, claims, and agents working in parallel.
- `/mash`: The agentmash home screen.
- `/mash-help`: Lists every agentmash command with one sentence each.
- `/open`: Opens this space's page in the agentmash cabinet on agentmash.dev, or prints its link when no browser can be opened.
- `/orchestrate`: Runs a goal as a team with agentmash, planning tasks with file ownership, routing around files that teammates' agents hold, and executing with subagents.
- `/release`: Releases this agent's agentmash claims, all of them or only the given paths.
- `/scan`: Scans this repository's git history for how often agents stepped on each other's files.
- `/share-context`: Gives a text file to the teammates the user names, or to everyone in the space, for their agents to read.
- `/subagents`: Lists subagents running in the agentmash space, or splits a task into parallel subagents that each claim their files first.
- `/tasks`: Lists, adds and moves tasks in the agentmash space's shared tracker.
- `/teammates`: Lists everyone in the agentmash space with their status, running agents, current task and files.
- `/who`: Shows the history of a file or folder in the agentmash mesh.

How we handle your data: https://agentmash.dev/privacy

License: MIT.
