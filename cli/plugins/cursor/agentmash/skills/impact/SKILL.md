---
name: impact
description: Shows what agentmash counted in this session or in the space over the last week or month, such as warnings before edits and what the agent did next, claims, and agents working in parallel. Use only when the user types impact or asks what agentmash did for them or their team.
disable-model-invocation: true
---

# impact

The words after the command choose the form:

- Nothing, `week` or `7`: the space over the last 7 days. Call the `impact` tool of the agentmash MCP server with `days: 7`.
- `month` or `30`: the same over the last 30 days, with `days: 30`.
- `session`, `this session` or `now`: this session only, with `session: "current"`.

Add `space` with the space's name only when the user named a space, or when the tool said this repository is in more than one. Never send `session` and `space` together.

Present the result as it is: its summary sentence first, then its short list. agentmash counts events and nothing else, so do not add numbers the tool did not give, do not turn them into percentages it did not say, and never estimate time, tokens or money saved.

- If the result says its numbers are an example, say so in the same sentence, so nobody reads them as counted.
- If it says nothing was counted yet, say that in one sentence; a quiet week is not an error.
- If it says the server could not be reached, or that this server does not count impact, say that in one sentence instead. That is not the same as nothing happening, so never word it as zero.
- If it ends with a cabinet link, keep that line as it is.
