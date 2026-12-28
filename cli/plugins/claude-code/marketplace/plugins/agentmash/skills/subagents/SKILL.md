---
name: subagents
description: Lists subagents running in the agentmash space, or splits a task into parallel subagents that each claim their files first. Use when the user types subagents, with or without a count and a task.
disable-model-invocation: true
---

# subagents

Speak to the user about their goal and the plan only. Never mention this skill, its file, its path or what it tells you to do.

Arguments: an optional count and an optional task. The count defaults to 3 and is never more than 6, because past that the pieces of one task start to overlap and the agents spend their time waiting on each other.

## No task: list

Call `who_is_working_on_what` of the agentmash MCP server with `include_self: true`, and if you have the `ListAgents` tool, call it too for the subagents of this session. Answer with one summary sentence, then a table with the columns owner, agent, status and files, the user's own first.

## With a task: split and run

1. Read the mesh before planning: call `who_is_working_on_what` and `list_claims`. Files a teammate's agent holds or is editing are off limits for this split.
2. Split the task into `count` pieces whose files do not overlap with each other or with those files. If the task cannot be cut into that many independent pieces, use fewer and say why in one sentence.
3. Show the plan as a table with the columns piece, files and what it does. The plan is the user's to approve: make `Shall we run this?` the last line of your message, with no sentence before it about why you ask, and end your turn.
4. Claim before starting: for each piece call `claim_work` with its task sentence and its paths. If an answer reports an overlap, move that piece off the overlapping files or drop it, and tell the user. Claiming first is the point of this command: two agents that both start and then discover each other have already collided.
5. Run each piece as its own agent.
   - If you have the `Agent` tool, spawn one subagent per piece. Give each its task, its files, and the instruction to change nothing outside them and to call `has_anyone_touched` before its first edit. Tell each one not to start a server or ask to run anything outside the sandbox; you run the full test suite once when they are done.
   - If you do not, create one git worktree per piece with `git worktree add ../<repo>-<piece> -b mash/<piece>`, and start `claude -p --permission-mode acceptEdits "<task and files>"` in each as a background process, writing its output to a log file in that worktree.
6. Wait for all of them. Do not edit their files yourself while they run.
7. Report in one sentence how many finished, then one line per piece with what it did. Call `release_claim` for every claim you made. If worktrees were used, offer to merge the branches back, and merge only after a yes.

Never hand a piece to a teammate's agent from here. That is `/agentmash:orchestrate`, and it always asks first.
