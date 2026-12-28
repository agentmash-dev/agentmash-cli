# agentmash

Teammates' agents may be editing this repository at the same time, and agentmash tells you when.

- When an edit is refused with an agentmash warning, read it: it names who is in that file and what they did. Choose another file, or make the same edit again if the user wants to go ahead, and it goes through.
- Before a change that spans several files, call the agentmash `claim_work` tool with those paths, and `release_claim` when you are done.
- To answer who is working on what, use the agentmash MCP tools rather than guessing from git.
