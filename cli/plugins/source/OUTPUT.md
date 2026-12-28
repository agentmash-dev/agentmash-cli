# How agentmash answers

Every command in `commands/`, every renderer in `hooks/mcp_render.mjs` and every screen the CLI draws follows this page. It is written for the people and agents who write those, and is not part of any harness's package: the skills already say how to answer, so a model never spends a file read on it. `cli/test/plugins-build.test.mjs` checks every command against the rules below that a machine can check.

## Two places, two looks

- **Our own terminal screens**: the `agentmash codex` launcher, `agentmash watch`, every `npx agentmash` command, and the one hook line per event a harness shows. They look exactly as `docs/codex/visuals.md` says, which is shipped and approved: the tokens in `cli/theme/theme.mjs`, the wordmark in `cli/theme/wordmark.mjs`, its motion rules and its hard bans. Colour lives only here, and only when the stream is a terminal that wants it.
- **A harness's chat**, in its terminal or in a desktop app or IDE pane: markdown only, never an escape code. MCP results and command answers land here, and a harness draws the markdown its own way, so what we send has to read well as plain text too.

## The shape of an answer in chat

- One summary sentence first, and it answers the question that was asked.
- Then a compact list or a small table when there is more than that sentence can hold. Column names are short lowercase words. A list of people puts the person asking first and everyone else by name.
- Then, when there is more to see than fits, one line with the cabinet link for this space, taken from the tool's result. A command never builds a URL itself.
- Nothing else: no preamble, no recap of what the tool did, no closing offer unless the command says to make one.

## Words

- Full calm sentences. No fragments, no emoji, no exclamation marks.
- No boxes, frames or badges, and no numbering like 01 02 03 in labels, steps or lists. A status dot beside a name is fine, because it carries information.
- Name people by their handle and agents by whose they are ("alim's Codex"). Never show a prompt, a transcript or the words of a request; show only what rooms keep: sessions, files, branches, commits, claims, requests and their state.
- Impact is counted events only (warnings by level, steered, proceeded, overlaps that reached a person, collisions settled before merge, claims and routed-around edits, people and agents active, agent-minutes, parallel agent-minutes). Never tokens, money or time saved.

## When the answer is nothing, or nobody could ask

- An empty room and an unreachable server never read the same. "You are the only one here so far" is a fact about the space; "we could not reach the agentmash server, so treat this as unknown" is a fact about the network. Neither reads like something is broken when it is not.
- A server that is down or slow is one sentence, and every automatic check goes on without it.
- A plan limit (80% of the free agent-hours, or all of them) is one calm sentence and the cabinet link. Never a stack trace, never a retry.
