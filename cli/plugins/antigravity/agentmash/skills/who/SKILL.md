---
name: who
description: Shows the history of a file or folder in the agentmash mesh. Use when the user types who followed by a path, or asks who touched, changed or holds a file.
---

# who

The argument is a path relative to the repository root, either a file or a folder. If the user gave none, ask which path they mean.

Call two tools of the agentmash MCP server:

- `has_anyone_touched` with the path, for who changed it, when, and what each change did.
- `list_claims`, and keep only the claims that cover the path.

Answer with one sentence that names the most recent person and what they did, then a table with the columns who, when and change, newest first. If someone holds a claim on the path, add one sentence saying who holds it and until when. If nobody touched it and nobody holds it, say that in one sentence.

Do not fill gaps from `git log` unless the user asks for git history as well; the mesh and git are different records, and mixing them hides which agent was where.
