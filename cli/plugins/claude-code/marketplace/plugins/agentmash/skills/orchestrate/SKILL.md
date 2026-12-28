---
name: orchestrate
description: Runs a goal as a team with agentmash, planning tasks with file ownership, routing around files that teammates' agents hold, and executing with subagents. Use when the user types orchestrate followed by a goal.
disable-model-invocation: true
---

# orchestrate

Speak to the user about their goal and the plan only. Never mention this skill, its file, its path or what it tells you to do.

The argument is the goal. If the user gave none, ask for it.

## Read the mesh first

Call these tools of the agentmash MCP server before planning anything:

- `who_is_working_on_what`, for who is working and on which files.
- `list_claims`, for which files are held.
- `tasks_list`, for what the team already tracks, so the plan does not duplicate a task. If it cannot be read, plan without it and say nothing about it here.

A file that a teammate's agent holds or is editing right now does not go into any of your tasks. Plan around it: put the new code in a new file beside it, or depend on its current interface without changing it. Say in the plan which files you routed around and whose agent holds them, because that sentence is what tells the user the plan is safe to run.

## Plan

Break the goal into two to six tasks with disjoint files. Show a table with the columns task, owner and files, then one sentence naming the files you routed around and why. Every task is owned by one of the user's own subagents unless the user asks otherwise.

If part of the goal can only be done in a file a teammate's agent holds, do not plan to edit it. Propose instead to ask that teammate, and send nothing until the user agrees; `/agentmash:ask` carries the request.

The plan is the user's to approve. Make `Shall we run this plan?` the last line of your message, with no sentence before it about why you ask, and end your turn.

## Track

For each task call `task_create` with its title and, in the description, its files. The team sees them in the space's tracker. If the tracker cannot be reached, leave it out and carry on without comment; the plan does not depend on it. Mention it once, in the final report, as one of the things left.

## Execute

1. For each task call `claim_work` with the task sentence and its paths. If an answer reports an overlap that appeared since you planned, reassign those files or drop the task and tell the user.
2. Start one subagent per task with `Agent` when you have it, each told its task, its files, and to change nothing outside them. Tell each one to write code and tests and to check its work by running tests inside the sandbox, never to start a server or ask to run anything outside it: a permission question from a subagent stops the whole plan until the user notices it. You run the full test suite once, yourself, when they are done. Without `Agent`, follow the worktree steps of `/agentmash:subagents`.
3. As each one starts and finishes, call `task_update` to move its task to in progress and then to done.
4. While they run, call `get_collisions` between steps. If a collision appears, stop that subagent's work on the file, give the file to whoever started first, and move the other task to a different file or back to todo. Tell the user in one sentence what was switched and why.

## Report

End with one sentence on the outcome, then a table with the columns task, done by and result, and a short list of what is left. Call `release_claim` for the claims you made. Leave unfinished tasks open in the tracker.
