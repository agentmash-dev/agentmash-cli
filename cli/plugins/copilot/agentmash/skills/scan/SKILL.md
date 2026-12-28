---
name: scan
description: Scans this repository's git history for how often agents stepped on each other's files. Use when the user types scan or asks how much agents collide in this repo. Works without an agentmash account.
disable-model-invocation: true
---

# scan

Run `npx agentmash@latest scan` in the repository root. It reads the local git history only and needs no account. The first run downloads the scanner, so tell the user in one sentence that this can take a moment.

Summarize the output in one sentence with the main number, then a short list of the files that were stepped on most. If the output includes a shareable link, show it on its own line.

If the command fails because there is no git history or no network, say which in one sentence. Do not paste a stack trace.
