# What the client sends

This page lists every network request the client makes: the npm package `agentmash`, built from
`cli/`, `hooks/`, `mcp/`, `clients/`, `digest/` and `crew/` in this repository. For each one it
says when it fires, where it goes and what it carries, with a file reference you can check, written
`file:line function`. Line numbers drift as the code changes; the function names next to them
don't.

## In short

- **Your agentmash server.** Every first-party request goes to an agentmash server: agentmash.dev,
  or one that a `--server` flag, your environment, your repository's config, a link you paste or
  the server's own answer names. A room given with no address goes to `http://127.0.0.1:8787`
  from the hooks, the MCP server and the git and Cursor clients, and to `AGENTMASH_SERVER`, else
  agentmash.dev, from `digest` ([Which server](#which-server)).
- **By default** the hooks send metadata about your work, never the words of your prompts: that you
  gave one, repo-relative file paths (including files changed in your working tree by hand or by a
  command), branch names, commit subjects (secrets masked), line counts, the names a file being
  edited exports and imports and the names an edit declares, your developer name, your agent's
  session id, and which warnings your agent was shown. The repository's GitHub owner/name goes when
  the client looks up its room.
- **Not by default:** the text of your code. Diffs go only when your room turns them on, and
  `AGENTMASH_DIFFS=0` keeps yours home whatever the room says.
- **When you or your agent send it:** a request to a teammate's agent, a chat message, a task, a
  claim. A file you share and a decision from a meeting go after your yes
  ([Text you or your agent write](#text-you-or-your-agent-write)).
- **Observing, off until you run `npx agentmash observe on`.** With it on, your prompts, your
  agent's tool calls (the text of its edits and the output of its commands included) and its
  closing message go to a model through your own `claude` command, and the short findings that
  model writes go to your room once the room asks for them, but for those it marks as your own
  words ([Observing](#observing)).
- **Meetings, off until you run `npx agentmash meetings connect`.** With a note-taker connected,
  your meeting notes are read on this machine and go to a model through your own `claude` command.
  A decision it finds goes to your team only after your yes ([Meetings](#meetings)).
- **Third parties** only on specific commands or settings: GitHub (whether a repository is public
  or an owner is an organization, and your picture in `wrapped`), the npm registry (`scan`, the
  room window, the agent plugins' own launcher when `login` left no server for it, the MCP launcher
  when you set `AGENTMASH_MCP_NPX=1`, and `doctor` when `.mcp.json` starts agentmash with `npx`),
  the webhook or bot you give `digest`, Granola or Wispr Flow once you connect one, Cursor and
  grok.com when you let `wrapped` read Cursor, whoever your `claude` command talks to when
  observing is on or a note-taker is connected, and, in a partial clone, your git remote, which git
  itself asks for objects the checkout lacks ([Third parties](#third-parties)).
- **One count, on by default.** When `npx agentmash wrapped` makes your story, it sends a random
  id, the package's version and how many agents it counted. `AGENTMASH_TELEMETRY=0` or
  `DO_NOT_TRACK=1` turns it off. No other analytics, crash reports or usage pings
  ([Telemetry](#telemetry-one-count-for-wrapped)).

## Which server

- **Hooks, the MCP server and the git and Cursor clients**, in a repository with its own install
  (`.claude/agentmash/config.json`), or wherever `AGENTMASH_ROOM` is set: `AGENTMASH_URL` from
  your environment, else from the checkout's `.env`, else from `.claude/agentmash/.env`, else
  `url` in config.json, else `http://127.0.0.1:8787` (`hooks/lib.mjs:779 loadConfig`,
  `:767 loadConfig`). Those `.env` files can also set `AGENTMASH_ROOM`, `AGENTMASH_TOKEN`,
  `AGENTMASH_DEV` and the switches, so a checkout's `.env` that names a room sends that checkout's
  reports to the server it names, from a signed-in machine too (`hooks/lib.mjs:1327 resolveConfig`).
- **On a machine signed in with `login`**, in a checkout with no room of its own, they look the
  repository up and send everything to the server that answered: `AGENTMASH_URL` from your
  environment (a `.env` does not count here), else the server in `~/.agentmash/user.json`
  (`hooks/lib.mjs:1332 resolveConfig`; `hooks/mcp_coordination.mjs:66 resolveCoordination`,
  `clients/git/post_commit.mjs:171 main`, `clients/cursor/after_file_edit.mjs:100 configFor`).
  Started in a folder below a repository's own install, they use that install's room only when it
  is on the server the machine signed in to (`hooks/lib.mjs:1157 configAbove`). In a repository
  with its own install, the signed-in machine's Claude Code hooks step aside for the committed
  ones, and its other agents' hooks report to the repository's room (`:1326 resolveConfig`).
- **The Claude Code plugin's pane** ([below](#the-claude-code-plugins-pane-and-band)) always uses the
  sign-in's server.
- **The CLI** reads no `.env` file to choose its server. Per command:

| Commands | Server |
| --- | --- |
| `init` | `--server`, else `AGENTMASH_SERVER`, else `https://agentmash.dev`; after `POST /rooms`, the `server_url` that server answers (`cli/agentmash.mjs:40 DEFAULT_SERVER`, `:1503 cmdInit`) |
| `join` | The host of a pasted dashboard link (`https://host/r/mash_...`), else as `init` (`cli/agentmash.mjs:1769 cmdJoin`) |
| `login` | `--server`, else `AGENTMASH_SERVER`, else the server this machine is signed in to, else `https://agentmash.dev` (`cli/agentmash.mjs:3512 cmdLoginMachine`); in a checkout whose config.json has a room, also `GET /rooms/self` to `AGENTMASH_URL`, else config.json's `url` (`:4885 roomSplit`) |
| `doctor`, `status`, `login --room`, `rotate`, `revoke`, `connect`, `disconnect`, `secure`, `reconcile`, `diffs`, `observe share`, `audit`, `purge`, `delete` in a set-up repository | `AGENTMASH_URL`, else config.json's `url` (`cli/agentmash.mjs:401 connection`) |
| Bare `npx agentmash`, and `init` in a repository already set up | config.json's `url` (`cli/agentmash.mjs:6769 main`, `:1398 cmdInit`) |
| `doctor` outside a set-up repository, `git-hook` | `AGENTMASH_URL`, else the sign-in's server (`cli/agentmash.mjs:3998 doctorMachine`, `:2962 sayGitHookRoom`) |
| `status` outside a set-up repository, `logout`, `token`, `ask`, `inbox` | The sign-in's server (`cli/agentmash.mjs:3928 statusMachine`, `:3728 cmdLogout`; `cli/token.mjs:181 serverOf`; `cli/agentmash.mjs:6332 inboxRoom`) |
| `context`, `meetings`, `redeem`, and the MCP server's `share_context` taking a file back where the repository has no room | The sign-in's server; in a repository with its own install, `context` and `meetings review` need the room to be on it (`cli/agentmash.mjs:6332 inboxRoom`, `:6310 signedInPerson`; `cli/meetings.mjs:250 mustKeepDecisions`; `cli/agentmash.mjs:6504 cmdRedeem`) |
| `watch`, `room`, and the status line of `codex` | As the MCP server, above (`hooks/mcp_server.mjs:2935 watchReading`, `:2917 launcherFacts`) |
| `claude`, `codex` | To sign in, as `login`; then the sign-in's server (`cli/agentmash.mjs:6552 cmdClaude`). `codex doctor`: `AGENTMASH_SERVER`, else the sign-in's server, else `https://agentmash.dev` (`:6718 codexContext`) |
| `wrapped` | The count of a run: `AGENTMASH_SERVER`, else the sign-in's server, else `https://agentmash.dev` (`cli/wrapped/index.mjs:234 run`). Your numbers: the sign-in's server (`:469 agentmashStats`) |
| `digest` | `--server`, else `AGENTMASH_URL`, else config.json's `url`; a room with none of those, `AGENTMASH_SERVER` or `https://agentmash.dev`; no room, the sign-in's server (`digest/src/cli.mjs:167 resolveRoom`, `cli/agentmash.mjs:6401 digestRoom`) |

- **Your machine's sign-in token** goes to the server it came from, and to no other, with two
  exceptions: when `AGENTMASH_URL` is set in your environment, the hooks, the MCP server and the
  git and Cursor clients send it there with the repository lookup and with every request to the
  room the lookup finds (the MCP server's inbox and task tools included), and `doctor` and
  `git-hook` outside a set-up repository send it there too, and so do `watch`, `room` and `codex`'s
  status line, which look rooms up as the MCP server does; and a server that answers with a
  redirect gets it sent on (Headers, below) (`hooks/lib.mjs:1055 withSignIn`, `:1332 resolveConfig`,
  `:1355 resolveConfig`; `cli/agentmash.mjs:272 signInBesideKey`).

## Headers

- **Hooks, the MCP server, the git and Cursor clients** always send `content-type:
  application/json`, `x-agentmash-hooks` (the hooks' version, `0.21.0`; a repository's committed
  copy sends its own) and `connection: close`, and, on every request but the MCP server's task,
  shared-file, decision and impact ones and the Stop hook's impact request (below),
  `x-agentmash-room` (the room key `mash_...` or ref `rm_...`; present and empty
  on the lookup). They add `x-agentmash-token` (a per-room developer token from
  `AGENTMASH_TOKEN` or `~/.agentmash/credentials.json`; never on a room found by the lookup),
  `x-agentmash-user` (the machine's sign-in, as above) and `x-agentmash-developer-source: env`
  when `AGENTMASH_DEV` is set in your environment or a `.env`, and also on every room request
  from a machine whose room the lookup found, where the developer is the name the lookup answered
  (`hooks/lib.mjs:2325 answerTo`, `:1356 resolveConfig`; `hooks/mcp_coordination.mjs:142 requestJson`).
  The observing worker's requests go through the same function, with the same headers
  (`hooks/observe_sync.mjs:317 syncKey`).
- The MCP server's inbox requests, once it knows the room's ref, send that ref and the sign-in:
  no key, token or developer-source (`hooks/mcp_server.mjs:350 inboxAccess`). Its members list and
  agent-hours requests go the same way (`:361 membersOf`, `:377 ownHours`). Its requests for
  tasks, the team chat, shared files, decisions and impact send `x-agentmash-user` and
  `x-agentmash-hooks` beside `content-type` and `connection: close`, and no key or token; only the
  team chat's send `x-agentmash-room`, the room's ref. A task write (`task_create`, `task_update`,
  `task_comment`) adds `x-agentmash-agent`, the kind of agent its MCP client said it is when it
  connected (`claude`, `codex`, `cursor` and the like, else `agent`), and, where one is known,
  `x-agentmash-agent-session`: a desktop-app session id from `AGENTMASH_LOBBY_SESSION`, else Claude
  Code's session id, else that variable, else Codex's. A chat post adds `x-agentmash-agent`
  (`hooks/mcp_server.mjs:1072 ask`, `:1276 taskWrite`, `:2415 chat_post`, `:671 currentSessionId`,
  `:3171 respondTo`; `hooks/lib.mjs:7103 lobbySessionId`).
- The Stop hook's `GET /api/v1/lobby/impact` (section 7) sends the sign-in as
  `Authorization: Bearer`, `x-agentmash-hooks` and `connection: close`, and nothing else of its
  own (`hooks/lib.mjs:3802 askSessionImpact`).
- The CLI's requests to an agentmash server, but for `token`'s, `digest`'s own, those `inbox`,
  `ask`, `context` and `meetings review` make once they know their room, and those of `wrapped`,
  `watch`, `room`, `meetings connect` and the Codex commands' check that the server answers, all
  go through one function. It always sends
  `x-agentmash-room` (empty where there is no room) and `connection: close`, and adds
  `content-type` with a body, the room's developer token where there is one, `x-agentmash-poll`
  while a sign-in waits for you in the browser, and the sign-in where a command uses it or beside
  a `mash_` key to the server it came from. It sends no `x-agentmash-hooks`
  (`cli/agentmash.mjs:299 api`, `:272 signInBesideKey`). `ask`, `inbox` and `digest` find their
  room through it too: `GET /api/lookup` with the sign-in as `x-agentmash-user`, or, for `ask`
  and `inbox`, `GET /api/v1/room` with the room key, token and sign-in
  (`cli/agentmash.mjs:6338 inboxRoom`, `:6365 signedInRoom`). After that, `inbox` and `ask`, and
  `token` throughout, send the sign-in as `Authorization: Bearer` (`inbox` and `ask` add the room
  ref) and don't follow redirects (`cli/token.mjs:202 call`, `cli/inbox.mjs:421 call`). `digest`
  sends the room and, where it has one, the sign-in; its `GET /api/config` and its posts to Slack
  or Telegram carry neither (`digest/src/net.mjs:63 credentials`). GitHub gets `accept`,
  `user-agent: agentmash-cli` and `x-github-api-version`, and no credentials
  (`cli/visibility.mjs:32 repoVisibility`).
- Node's `fetch` adds its standard headers (on Node 24: `user-agent: node`, `accept`,
  `accept-language`, `accept-encoding`, `sec-fetch-mode`).
- The `Authorization: Bearer` requests of `inbox`, `ask`, `context`, `meetings review` and
  `token`, `wrapped`'s, and the MCP server's requests for tasks, chat, shared files, decisions and
  impact don't follow HTTP redirects (`cli/inbox.mjs:433 call`, `cli/token.mjs:213 call`,
  `cli/wrapped/index.mjs:473 agentmashStats`, `hooks/mcp_server.mjs:1087 ask`). Every other request
  to an agentmash server follows them, as `fetch` does (the requests `ask` and `inbox` find their
  room with included), and on Node 24 a redirect to another host keeps the `x-agentmash-*` headers
  and drops `Authorization`: a server that redirects hands your room key, token and
  `x-agentmash-user` sign-in to wherever it points.

## Who you are to the room

- `developer`: `AGENTMASH_DEV` (environment or `.env`); on a machine whose room the lookup found,
  the name the lookup answers; else your signed-in GitHub login, when the sign-in is for that
  server; else `git config user.email`; else your OS user name (`hooks/lib.mjs:1385 getDeveloper`,
  `:1344 resolveConfig`). The CLI's `login --room` names you by `AGENTMASH_DEV`, else the git
  email, else the OS user name (`cli/agentmash.mjs:1817 identity`); `doctor` too, or by your
  signed-in login when the sign-in is for that server and `AGENTMASH_DEV` is unset
  (`:2534 cmdDoctor`).
- `session_id`: the agent's own session id. Commits go under `commit-<short SHA>`. The MCP server
  uses Claude Code's session id, else (with `AGENTMASH_WARN_SELF`) `lobby:` and the desktop
  app's session, else a random id (`hooks/mcp_server.mjs:180 sessionId`). What it sends about
  shared files, decisions and task writes goes under Claude Code's session id, else the desktop
  app's session, else Codex's (`:671 currentSessionId`).
- `checkout_id`: an HMAC of the host name and the checkout's folder, keyed with a random key
  that stays in `~/.agentmash/checkout-key`. Neither the host name nor the path is sent in a
  readable form (`hooks/lib.mjs:7829 checkoutId`).
- `repo`: the GitHub owner/name of the checkout, read from the git config: the origin remote, or
  the only GitHub remote. Never the remote URL, and nothing outside a GitHub checkout. Reports to
  `POST /events` don't carry it. It goes in the lookup (section 7) and with what observing sends
  ([Observing](#observing)) (`hooks/lib.mjs:1032 repoSlug`, `:1337 resolveConfig`).
- `surface`: which kind of install sent a report, a short label such as `cli`, `git` or
  `plugin:<name>`: `AGENTMASH_SURFACE`, else `surface` in a repository's committed
  `.claude/agentmash/config.json`, else `surface` in the machine's sign-in file. With none of them,
  no `surface` is sent, except by the git hook, whose commits say `git`
  (`hooks/lib.mjs:5143 reportSurface`, `clients/git/post_commit.mjs:238 post`).
- `subagent`: on the edit reports and warnings of a subagent (Claude Code's, or one another agent names
  through the generic hook: an OpenCode or Kilo child session, a Cline subagent), the first 16
  hex characters of a SHA-256 of the session id and the subagent's own id, the same on each of
  its reports. The working-tree reports after a subagent's command don't carry it. Nothing
  else of the subagent is sent: not its own id, its prompt, or its name unless it is a crew agent
  (then `agent_type`) (`hooks/lib.mjs:5812 subagentRef`, `hooks/post_tool_use.mjs:78 report`,
  `:301 main`, `hooks/pre_tool_use.mjs:221 reportWarnings`; `hooks/agent_hook.mjs:399 claudeInput`,
  `hooks/dialects/opencode.mjs:98 parseOpencode`, `hooks/dialects/kilo.mjs:118 parseKilo`,
  `hooks/dialects/cline.mjs:104 whereOf`).
- `tool`: the tool an event came from. Hooks run for another agent with `--client` put that
  agent's name in front (`codex:Bash`), and send the name alone on a prompt or a session end;
  Devin runs Claude Code's hooks, and its `write`, `edit` and `apply_patch` go as `devin:edit`
  and the like (`hooks/lib.mjs:7717 clientTool`, `:7708 DEVIN_TOOLS`).
- `login` also sends your OS user name as a label for the machine, and the GitHub owner/name of
  each GitHub remote of the checkout you run it in; `connect`'s new sign-in, the repository it
  connects (`cli/agentmash.mjs:3693 signInMachine`, `:3524 cmdLoginMachine`, `:5273 cmdConnect`).
  `login --room` sends the CLI's name for you, above, as its label.
  `init` sends a room label: `--label`, or the repository's folder name
  (`cli/agentmash.mjs:1491 cmdInit`).
- Commit reports carry the commit time as git records it, with the committer's UTC offset
  (`hooks/lib.mjs:8691 reportCommits`, `clients/git/post_commit.mjs:180 main`).
- Nothing else about the machine: the client's own requests carry no machine id, OS details or
  host name.

## Sent by default

### 1. That you gave a prompt, not its words

| | |
| --- | --- |
| When | Every prompt you type (Claude Code's UserPromptSubmit, the same event in another agent, Cursor's beforeSubmitPrompt). A turn nobody typed (a background task's notification) sends none |
| Endpoint | `POST /events`, `event_type: prompt` |
| Sends | `developer`, `session_id`, `tool`, `git_branch`, `prompt_id` (random), `timestamp`, `report_id` (random, the same on a later attempt at this report: [Reports kept for later](#reports-kept-for-later)), `surface` where the install names one, and `context_for: true` where the session can be told what teammates shared. `task_hint` is always null: none of the prompt's words. Cursor's sends no `prompt_id` |
| Again | Edit reports carry the `prompt_id` (not Cursor's), never the words |
| Off | `AGENTMASH_DISABLE=1`. `AGENTMASH_HINTS` makes no difference here |
| Code | `hooks/user_prompt_submit.mjs:256 main`, `:189 main`, `:224 main`; `hooks/lib.mjs:4841 userPromptText`, `:2366 PROMPT_CHARS`; `hooks/post_tool_use.mjs:388 main`; `hooks/session_end.mjs:93 main`; `clients/cursor/after_file_edit.mjs:299 main` |

The first 500 characters of your prompt, with harness wrapper blocks stripped and secrets masked,
are kept on your machine and not sent. A repository that committed its own copy of the hooks runs
that copy, which does what its own version does: an older one can send the start of each prompt.
The agent's replies and its transcript are not sent either, unless you turned observing on
([Observing](#observing)). (The Antigravity adapter reads the end of Antigravity's transcript on
your machine to find the last thing you typed, because that agent passes nothing else:
`hooks/dialects/antigravity.mjs:136 lastUserInput`.) Claude Code's first session on a machine in
each room shows a one-time note saying what goes to the room (`hooks/lib.mjs:6642 sharingNote`).

**What is masked.** Before the free text of a report leaves (a commit's subject, a summary, an end
reason, a diff), the client replaces with `[hidden]`: the values in your environment and in the
repository's `.env` files under names that say they are secret (8 characters or more, not a path
and not just words and numbers); a value after such a name; the shapes of common keys and tokens
(`sk-`/`pk-`/`rk-` keys, GitHub, agentmash, AWS, Google, Slack, Stripe, GitLab, npm and other
providers' tokens), JWTs, PEM blocks, `Bearer` values and `password`/`passwd` values; the password
in an address; and long random runs of 24 characters or more. What none of these recognise goes as
written (`hooks/lib.mjs:2048 redactSecrets`, `:1745 SECRET_PATTERNS`, `:5196 maskedReport`).

### 2. Edit reports

| | |
| --- | --- |
| When | After each edit tool call on a file inside the repository that git doesn't ignore. Crush's are sent by a watcher once the file changes (up to 5 minutes later, 30 with `AGENTMASH_CRUSH_WATCH_MS`), Junie's at its next edit or turn end |
| Endpoint | `POST /events`, `event_type: edit` |
| Sends | `file_path` (repo-relative), `git_branch`, `checkout_id`, `change_summary` (up to 300 characters: line counts and up to 3 names declared in the edit, such as `+12/-3 lines, touching foo, bar`; after strict mode let an edit through on your agent's acknowledgment, also the teammate's name and the reason it gave, secrets masked), `symbols` (up to 24 exported JS/TS names), `prompt_id`, `task_hint` (always null), `agent_type` (a crew agent's name only), `subagent` (a subagent's edits only), `developer`, `session_id`, `tool`, `timestamp`, `report_id`, `surface` where the install names one, `context_for: true` (a single edit's report, where the session can be told what teammates shared); `diff` only where your room streams diffs (below) |
| Patches | A patch, or one call that edits several files: one report per file, up to 10, with no symbols or diff. A move names its other end only by a repo-relative path |
| Cursor | The same fields but `symbols`, `prompt_id`, `agent_type`, `subagent`, `context_for` and `diff` |
| Code | `hooks/post_tool_use.mjs:369 main`, `:238 reportFiles`; `hooks/lib.mjs:2205 summarizeChange`, `:4090 takeOverrideNote`, `:4106 composeSummary`, `:4552 symbolsForEdit`, `:7755 summarizePatchedFile`; `hooks/dialects/crush.mjs:262 watchFor`, `hooks/dialects/junie.mjs:349 reportLanded`; `clients/cursor/after_file_edit.mjs:332 main` |

Files outside the repository, under `.git/`, in other repositories or submodules are never reported
or asked about (`hooks/lib.mjs:1610 locateInRepo`). Nor is a file that holds secrets by its name,
whatever git says: `.env` files, `.npmrc`, `.netrc`, keys such as `*.pem` and `*.key`, credentials
and secrets files, anything under `.git`, `.ssh`, `.gnupg` or `.aws` (`:8143 secretFile`; commits
are different, section 5). Nor is a file git ignores, as long as git says so
within half a second. With no git to run, a slow one, or one that refuses the repository, the file
may be an ignored one, so it is asked about and reported by its path and line counts alone: no
`diff` whatever the room streams, no `symbols` or imported names, and no names in
`change_summary` (`hooks/lib.mjs:8170 gitIgnoreAnswers`; `hooks/pre_tool_use.mjs:522 checkFile`,
`hooks/post_tool_use.mjs:337 main`, `clients/cursor/after_file_edit.mjs:326 main`).
On a signed-in machine, the repository lookup (section 7) can still go out before git is asked
whether a file is ignored, or before a command's files are known; it names no file
(`hooks/post_tool_use.mjs:329 main`, `:306 main`).

### 3. The check before an edit

| | |
| --- | --- |
| When | Before each edit tool call, and before a Bash or PowerShell command whose text writes files in the repository. Up to 8 files at once. A file you were warned about in the last 10 minutes isn't asked again within a minute of the last ask, except in strict mode or while your room streams diffs and `AGENTMASH_DIFFS` is on. After two checks in a row that a server left unanswered, Claude Code's hook asks nothing for 15 seconds, then 30, then 60 at a time, until a check is answered; the count is kept in `~/.agentmash/health/` and sent nowhere |
| Endpoint | `GET /check?file_path&developer&symbols&imports&branch&checkout_id&memory=1` (plus `findings_for`, the agent's session id, on the first file of a check, so the room can answer with up to three things teammates' agents found and not tell them to this session twice; `context_for`, the session id, on the first file, where you are signed in and your agent can be told, so the answer can bring files and decisions teammates shared with you, with `again=1` when such an earlier answer never arrived; and `self`, `session_id` and `lobby_session` with `AGENTMASH_WARN_SELF`) |
| Sends | The repo-relative path, your developer name, up to 60 identifier names (the file's exports, or those this edit changes, and its imports), up to 60 imported names, the branch and `checkout_id`, all in the query string. Names only: no module paths and no code. Cursor's check sends the path, developer and names only |
| Off | `AGENTMASH_FINDINGS=0` in your environment sends no `findings_for`; `AGENTMASH_SHARED_CONTEXT=0` sends no `context_for` |
| Code | `hooks/pre_tool_use.mjs:560 checkFile`, `:573 checkFile`, `hooks/lib.mjs:9616 asksContext`; `hooks/pre_tool_use.mjs:256 HEARS_FINDINGS`; `hooks/lib.mjs:6097 checkBreaker`, `:6017 checkHealthPath`; `hooks/pre_tool_use.mjs:575 checkFile`, `:677 main`, `:739 main`; `hooks/lib.mjs:4648 bindingsForFile`; `clients/cursor/after_file_edit.mjs:182 adviseBeforeEdit` |

### 4. Your working tree

| | |
| --- | --- |
| When | Every prompt, typed or not: at a session's first, the tracked files already uncommitted; at later ones, files that changed since the last look. And after a Bash, PowerShell or `run_in_terminal` command, the files that changed since the last look. Files some hook already reported as they are now are left out |
| Endpoint | `POST /events`, `event_type: edit`, up to 10 files a time. `tool` is `worktree` for the ones at a prompt, and the command's tool name (such as `Bash`) for the ones after a command; hooks run for another agent with `--client` put its name in front (`codex:worktree`, `codex:Bash`) |
| Sends | File paths (changed tracked files, and new files git doesn't ignore), a summary such as `uncommitted before this session started, last written 2 days ago`, `git_branch`, `checkout_id`, `developer`, `session_id`, `timestamp`, `report_id`, `surface` where the install names one, `task_hint` (always null). Files that hold secrets by name (section 2) are left out. After a command, also `prompt_id` and `agent_type` (a crew agent's name only) |
| Off | `AGENTMASH_WORKTREE=0` withholds the ones at a prompt. The ones after a command are reported either way, a file you changed by hand since the last look included |
| Code | `hooks/user_prompt_submit.mjs:89 catchUp`, `:214 main`; `hooks/post_tool_use.mjs:188 reportLook`; `hooks/lib.mjs:6372 worktreeLook`, `:6483 reportChangedFiles`, `:6388 worktreeLook`, `:7717 clientTool` |

### 5. Commits

| | |
| --- | --- |
| When | After `git commit`, from the post-commit hook `init`, `join` and `git-hook` install (skip it with `--no-git-hook`). Without that hook, at the next prompt (typed or not) or command, from the reflog: up to 5 commits or cherry-picks made on the branch the session last saw. After the branch changed, only those the session's own command printed (`git checkout -b x && git commit`) |
| Endpoint | `POST /events`, one `edit` per file (up to 50 a commit), then a `session_end`; `session_id` `commit-<short SHA>`, `tool` `git-commit`. For a commit the git hook reported, the session that made it also sends `POST /commits`, with a sign-in or developer token only, and not kept for a later try |
| Sends | File paths, line counts, the short SHA, the commit time (with the committer's UTC offset), `git_branch`, `checkout_id`, `developer`, the commit subject (first 200 characters, secrets masked) as `task_hint`, `report_id`, and `surface` (`git` from the git hook). Without the git hook, the files of a commit your session's own command made also carry `made_in` (the session id) and `commit` (the full SHA). `POST /commits`: `developer`, `made_in`, `commit`, `branch`, `timestamp`. A commit's files are reported by name, a `.env` you committed included |
| Off | `AGENTMASH_HINTS=0` keeps the subject home |
| Code | `clients/git/post_commit.mjs:270 main`, `:289 main`; `clients/git/post_commit.mjs:238 post`; `hooks/lib.mjs:8565 newCommits`, `:8700 reportCommits`, `:8704 reportCommits`, `:8728 tellMade`; `hooks/user_prompt_submit.mjs:135 branchWork`; `hooks/post_tool_use.mjs:168 reportNewCommits` |

### 6. Branch bookkeeping

| | |
| --- | --- |
| When | At prompts, typed or not, in a checkout with origin refs fetched: at most every 30 minutes per checkout, or when those refs moved, `GET /branches` and then `POST /branches/settled` for each branch local git shows landed, merged or gone. And at every prompt, with no wait and no `GET` first, `POST /branches/settled` for up to 5 commits this session was warned about that are now merged |
| Endpoints | `GET /branches?developer&claims=1`; `POST /branches/settled` |
| Sends | Your developer name; for settled branches: `session_id`, the state, branch names, commit SHAs, the landed file paths, the default branch's name and the commit of it that has them, which of those files are uncommitted here, `checkout_id`. This covers teammates' branches whose commits this checkout has, too |
| Code | `hooks/user_prompt_submit.mjs:136 branchWork`; `hooks/lib.mjs:9043 ownerMergeCheck`, `:9045 ownerMergeCheck`, `:8833 settle`, `:9185 mergedCheck` |

### 7. Reads and session events

| Endpoint | When | Sends | Code |
| --- | --- | --- | --- |
| `GET /team?developer=` | Session start, and at typed prompts at most once per 10 minutes, sooner when what it brought was kept too long to say (not where the desktop app's block answered, unless something was) | Developer name; where you are signed in and your agent can be told what teammates shared, `context_for` (session id), `again=1` when the session knows nothing yet or an answer was lost or grew old, and `next=0` in a run nobody watches | `hooks/session_start.mjs:163 main`, `hooks/prompt_note.mjs:152 askTeam`, `:181 main` |
| `GET /api/v1/lobby/context` | Session start; at typed prompts at most once per 10 minutes, for a session the room gave its block | Developer name, the agent's session id, `AGENTMASH_LOBBY_SESSION`, branch, up to 50 repo-relative paths this session changed | `hooks/lib.mjs:7063 lobbyContext`; `hooks/prompt_note.mjs:174 main` |
| `GET /collisions?developer&session_id&advisory=1&memory=1` | When the agent finishes a turn, if the session changed files | Developer name, session id | `hooks/stop.mjs:118 main`, `:163 overlapNote` |
| `GET /api/v1/lobby/impact?session=` | When the agent finishes a turn, if the session was warned before an edit or changed a file, on a machine signed in to that server | Session id; the sign-in as `Authorization: Bearer` | `hooks/stop.mjs:140 receiptNote`, `hooks/lib.mjs:3802 askSessionImpact` |
| `POST /events`, `event_type: session_end` | Session end | Developer name, session id, tool, branch, `end_reason`, `task_hint` (always null), `report_id`, `surface` where the install names one. Cursor's: no `end_reason` | `hooks/session_end.mjs:102 main`, `clients/cursor/after_file_edit.mjs:304 main` |
| `GET /api/lookup?repo=owner/name` | On a machine signed in with `login`, in a checkout with no room of its own: the hooks (before their first request), the MCP server at its tool calls (before any path is checked) and at its exit, each commit's git hook, Cursor's hooks with `--global`. Cached in `~/.agentmash/rooms.json`: 6 hours when found; when not, 45 seconds for the prompt's report, the after-tool hooks, Cursor's reports and the MCP server, 10 minutes for the rest, the prompt's heads-up included; a request with no answer is not cached, and a room that turns a hook's request away (401 `room_unauthorized` or `reauth`) is forgotten | The GitHub owner/name read from the git config (never the remote URL), in the query string, and the sign-in; `x-agentmash-room` empty | `hooks/lib.mjs:1337 resolveConfig`, `:1231 readRoomCache`, `:2355 answerTo`; `hooks/prompt_note.mjs:125 main`; `hooks/mcp_server.mjs:284 coordinationNow` |

Three things happen beside these:

- On a machine signed in with `login` that has a connected note-taker, a session's start and its
  prompts can tell the agent that decisions from a meeting wait for your yes. That is read from
  `~/.agentmash/meetings/` and asks no server (`hooks/lib.mjs:9529 offerFor`).
- At every prompt, a login's hooks start a background pass over connected note-takers when one is
  due: [Meetings](#meetings) (`hooks/user_prompt_submit.mjs:166 main`).
- **The room window**, off until `npx agentmash claude` or `npx agentmash room on` turns it on. A
  session that starts can then open a terminal window that runs
  `npx -y agentmash@<hooks' version> room --opened`, so npm may fetch the package from your
  registry, and the window then reads your room. At most once a day per room; not for a resumed,
  cleared or compacted session, a run nobody watches, in CI, over SSH or on Linux with no display.
  `AGENTMASH_ROOM_WINDOW=0` or `1` says it for one shell (`hooks/session_start.mjs:103 main`,
  `hooks/lib.mjs:537 openRoomWindow`, `:451 roomWindowAuto`).

### 8. Warnings your agent was shown

| | |
| --- | --- |
| When | The check before an edit shows the agent a warning or a claim note, or strict mode stops the edit. Only to a server whose `/check` answer said `warnings: true` |
| Endpoint | `POST /events`, `event_type: warning`. Not sent by the check itself: it is written to the outbox and goes with the next report that reaches the server, or with the observing worker ([Reports kept for later](#reports-kept-for-later)) |
| Sends | `developer`, `session_id`, `file_path`, `warning_level` (`active`, `stale`, `parallel`, `recent`, `nearby` or `claimed`), `strict`, `acknowledged`, `timestamp`, `subagent` (a subagent's only), `surface` where the install names one, `report_id`, `delayed_ms`. None of the warning's words |
| Off | `AGENTMASH_DISABLE=1` |
| Code | `hooks/pre_tool_use.mjs:221 reportWarnings`, `:890 main`, `:916 main`; `hooks/lib.mjs:5767 keepEvent` |

## Switches

Set them in your environment or a checkout's `.env` (or `.claude/agentmash/.env`). In a repository
with a committed install they can also go in `.claude/agentmash/config.json`; the environment
wins. `0`, `false`, `off` and `no` turn a switch off; `1`, `true`, `on` and `yes` turn it on; any
other value turns the first four off and `AGENTMASH_DISABLE` on (`hooks/lib.mjs:745 envSwitch`).

| Variable | config.json key | Default | What it does | Code |
| --- | --- | --- | --- | --- |
| `AGENTMASH_HINTS` | `share_hints` | on | Off: commit subjects stay on your machine. A prompt's words are not sent either way | `hooks/lib.mjs:812 loadConfig` |
| `AGENTMASH_DIFFS` | `stream_diffs` | on | Off: your diff text is never sent, whatever the room says | `hooks/lib.mjs:816 loadConfig` |
| `AGENTMASH_WORKTREE` | `share_worktree` | on | Off: the files found changed at a prompt stay on your machine. After a command, every file changed since the last look is still reported as that command's, hand edits in the meantime included | `hooks/lib.mjs:823 loadConfig`, `hooks/user_prompt_submit.mjs:87 catchUp`, `hooks/post_tool_use.mjs:176 reportLook` |
| `AGENTMASH_SHARED_CONTEXT` | | on | Off: the hooks send no `context_for`, so this machine's sessions are not told what teammates shared | `hooks/lib.mjs:827 loadConfig`, `:9616 asksContext` |
| `AGENTMASH_DISABLE` | | off | On: the hooks, the MCP server and the git and Cursor clients send nothing at all, kept reports stay where they are, and the observing hooks record nothing. The Claude Code plugin's pane doesn't read it ([below](#the-claude-code-plugins-pane-and-band)). An observing worker that is already running goes on until it has been idle five minutes | `hooks/lib.mjs:807 loadConfig`, `hooks/mcp_coordination.mjs:127 requestJson`, `hooks/mcp_server.mjs:335 inboxAccess`, `hooks/observe_spool.mjs:56 switchedOff` |
| `AGENTMASH_FINDINGS` | | on | Off: the check before an edit doesn't ask for what teammates' agents found. Read from your environment only | `hooks/pre_tool_use.mjs:256 HEARS_FINDINGS` |
| `AGENTMASH_OBSERVE_SHARE` | `"share"` in `~/.agentmash/observe.json` (`npx agentmash observe local on`) | on | Off: what observing finds on this machine goes to no room. Read from your environment only | `hooks/observe.mjs:194 vetoesSharing` |
| `AGENTMASH_ROOM_WINDOW` | | off | On or off: whether a starting session opens the room window (section 7), over what `npx agentmash room on`/`off` kept. Read from your environment only | `hooks/lib.mjs:451 roomWindowAuto` |

`AGENTMASH_HINTS` covers the commit subjects the hooks and the git hook send on their own. It doesn't cover text you or your
agent write and send on purpose (below), or what observing hands a model once you turn it on.

## Diffs

- Rooms start with diffs off. A room turns them on with `npx agentmash diffs on` and off with
  `npx agentmash diffs off` (`cli/agentmash.mjs:6081 usage`, `:5540 cmdDiffs`).
- When the room has them on, its answer to the check before an edit says so, and the edit report
  that follows carries `diff`: the old and new text of the edit (a multi-edit's first), or a
  Write's new content, up to 4000 characters a side (`hooks/pre_tool_use.mjs:841 main`,
  `hooks/post_tool_use.mjs:366 main`, `hooks/lib.mjs:2091 DIFF_CHARS`, `:2103 diffForEdit`).
- Only single-file edits carry it. Patches, commands' changes, commits and Cursor's edits never do.
- Secrets are masked on your machine in each side before it is cut (section 1, "What is masked").
  What those masks don't recognise goes as written (`hooks/lib.mjs:2114 diffForEdit`,
  `:5196 maskedReport`).
- `AGENTMASH_DIFFS=0` keeps yours home whatever the room says.
- `npx agentmash diffs` tells you the server keeps diff text in memory for the live view, never on
  disk (`cli/agentmash.mjs:5528 cmdDiffs`).

## Observing

Off by default. `npx agentmash observe on` turns it on for this machine's Claude Code sessions,
in every repository: it adds hooks to Claude Code's own settings and writes
`~/.agentmash/observe.json`. `observe off` and `logout` take both away
(`hooks/observe.mjs:97 DEFAULT_CONFIG`; `cli/agentmash.mjs:4489 observeOn`,
`:4301 turnObservingOff`).

**What is recorded.** While it is on, a hook writes each prompt (up to 6000 characters), each
tool call (the tool's name, up to 8 fields of its input at 2000 characters each, and its outcome
up to 4000 characters) and the end of the agent's closing message (4000 characters) to
`~/.agentmash/observe/spool/`, with known secret patterns masked. A tool's input is recorded as
it is, so the old and new text of an edit and the content of a written file are there; what a
tool answers with of a file's own text is not, and a read is recorded as a line count
(`hooks/observe.mjs:224 toolInput`, `:235 toolOutcome`). `AGENTMASH_HINTS` and `AGENTMASH_DIFFS`
don't apply here. The spool is emptied after a day.

For agentmash's own tools and commands that carry what someone shared with a few people
(`share_context`, `shared_context`, `review_decisions`, `decisions`, `why`, `agentmash context`,
`agentmash meetings`), only that they were used is recorded, and that turn's closing message is
not written down (`hooks/observe.mjs:275 spoolEvent`, `:299 writeSpool`).

**What goes to a model.** A worker the hook starts runs your own `claude` command
(`claude -p`, no tools, model `claude-haiku-5-5` or the one `observe.json` names) in an empty
temp folder, under your Claude sign-in, at most one run at a time and 300 a day. agentmash adds
no key of its own and makes no request to a model itself; where that text goes from there is
your `claude` command's doing. A run is handed one of three things
(`hooks/observe_worker.mjs:258 observerCommand`, `:295 runObserver`):

- a batch of a session's recorded events, as above, with the repository's owner/name, the branch,
  and up to 12 findings the session was told and 12 of teammates' findings
  (`hooks/observe.mjs:683 renderBatch`);
- a prompt of 40 characters or more with up to 40 findings, to pick which to tell the session
  (`:2656 renderBriefAsk`);
- a prompt with up to 400 findings' titles, where there are more findings than one such run
  takes (`:2716 renderShortAsk`).

**What goes to your room.** The worker asks each observed repository's room
`GET /observations?limit=500`, about every 30 seconds while it runs, whether or not the room
shares; that request carries the usual headers and nothing else, and the answer (the room's
findings) is cached in `~/.agentmash/observe/team/`. It sends `POST /observations` only when
that answer said the room shares (`share_observations`, which a room admin turns on with
`npx agentmash observe share on`), this machine hasn't said no (`observe local on` or
`AGENTMASH_OBSERVE_SHARE=0`), and the finding was made after the room began sharing. The body is
`developer`, `repo` and up to 50 entries (`hooks/observe_sync.mjs:357 syncKey`, `:425 syncKey`,
`:273 wireEntry`, `:217 wireObservation`; `hooks/observe.mjs:1696 pendingLines`):

| Entry | Carries |
| --- | --- |
| `add` | A finding the model wrote: `id`, `type`, `title` (up to 120 characters), one to three `facts` (up to 240 each), up to 8 repo-relative `files` with their git blob ids and 8 `symbols`, `evidence` (a kind and a reference of up to 200 characters, which can be a command), `branch`, `head` (the commit), `checkout_id`, the agent's `session_id`, `agent`, the observer `model`, and the times of the batch it came from. Paths under the checkout go as relative ones, your home folder as `~`, and secrets are masked again |
| `seen` | `id` and a time: a finding found again |
| `forget` | `id` and a time: `npx agentmash observe forget <id>`. The only entry that also goes to a room that stopped sharing, or from a machine that said no, and only for a finding the room was sent |
| `refute`, `stale` | `id`, a time and the commit the checkout was at: a session checked a finding and found it false, or its lines have changed. Never why, or which lines |
| `told`, `use` | `id` and a time: a session was told a finding, and went on to act on it. Never which session or what it did |

The model is told to mark a finding that states what you told the agent, in your own words. A
finding marked so is never sent, nor any entry about it: it stays on this machine, and only your
sessions here are told it (`hooks/observe.mjs:1703 pendingLines`). A finding it did not mark can
still repeat words of yours.

Everything else observing keeps (the spool, its log of findings, what each session was told, a
ledger of runs and their cost) stays under `~/.agentmash/observe/`
(`hooks/observe.mjs:111 observePaths`). A session's start and its tool calls read the findings to
tell it from those files, with no request (`hooks/observe_recall.mjs:84 main`).

## Meetings

`npx agentmash meetings connect granola` or `connect wispr` reads your Granola or Wispr Flow
meeting notes on this machine, so what was decided can go to your team after your yes. No other
note-taker is supported. Nothing here runs until you connect one.

- **Before anything is opened**, `connect` signs this machine in or installs its hooks if it has
  to (only at your own terminal), sends `GET /api/v1/lobby/decisions` with your sign-in to see
  that the server can keep decisions (`cli/meetings.mjs:250 mustKeepDecisions`), and runs
  `claude auth status` (`:169 claudeSignedIn`). If that doesn't say you are signed in, it asks
  your `claude` command to "Say yes." with the model below (`:204 claudeAnswers`). Then you type
  yes. In an agent's shell or without a terminal it opens nothing, unless it is run with `--yes`.
- **The sign-in is your own note-taker account.** The requests go to `https://mcp.granola.ai/mcp`
  or `https://api.wisprflow.ai/connect/mcp` (`hooks/meetings_client.mjs:33 NOTE_TAKERS`,
  `:42 NOTE_TAKERS`), and to the sign-in server that the note-taker's own metadata names, which
  can be another host, over https. Without a sign-in: a first request and the metadata documents
  (`:277 discover`, `:298 discover`, `:313 discover`), then a registration of this machine as an
  app named `agentmash` with the address `https://agentmash.dev` (`:342 register`). You say yes
  in your browser, which comes back to a port on `127.0.0.1` (`:416 loopback`, `:483 signIn`),
  and the code is exchanged with PKCE (`:368 askForTokens`). Requests carry the user agent
  `agentmash` and follow no redirect (`:174 request`). `connect` then asks the note-taker who is
  signed in and which meetings ended in the last 48 hours (`cli/meetings.mjs:344 connect`), and
  asks your server for `GET /api/v1/lobby/spaces` and `/spaces/repos`, to tell you if a decision
  has nowhere to go (`:284 nowhereToGo`).
- **The tokens stay on this machine**, in `~/.agentmash/meetings/` (files only you can read).
  They go to the note-taker and its sign-in server, never to agentmash
  (`hooks/meetings.mjs:299 saveSignIn`).
- **When notes are read.** The prompt hook that `login` installed, for Claude Code or another
  agent, starts a worker in the background as a prompt is submitted
  (`hooks/user_prompt_submit.mjs:166 main`, `hooks/meetings.mjs:585 startPass`), at most every
  10 minutes per note-taker, only where Claude Code uses the same account and address settings
  as when you connected, and not with `AGENTMASH_DISABLE`.
- **What is read from the note-taker.** The list of meetings that ended, going back 7 days at
  most (`hooks/meetings_providers.mjs:162 endedSince`), then, for up to 3 meetings a run and
  with at most 8 note requests an hour, their title, times, the names and emails of the people,
  your notes, the summary and the link (`:189 notes`). Transcripts are not read.
- **From your agentmash server, without asking again**, and only when there is a meeting to
  read: `GET /api/v1/lobby/spaces`, `/spaces/repos`, `/decisions` and
  `/spaces/:id/tasks`, to compare the note with what your team already has, for up to 20 spaces
  and repositories (`hooks/meetings_worker.mjs:112 ask`, `:155 readPlaces`, `:137 decisionsOf`).
  The worker sends your server nothing else.
- **To a model, through your own `claude` command**: `claude -p --tools ''
  --setting-sources project,local --strict-mcp-config --no-session-persistence --model
  claude-haiku-5-5 --output-format json`, with a JSON schema and a system prompt
  (`hooks/meetings_pick.mjs:105 readerCommand`), in an empty temporary folder, with
  `AGENTMASH_DISABLE=1` (`hooks/observe.mjs:3472 startRun`). `AGENTMASH_MEETINGS_MODEL` names
  another model (`hooks/meetings_pick.mjs:93 readerModel`). It gets your GitHub login; the
  meeting's title, time, people (their names and emails), notes and summary (up to 120,000
  characters); your spaces and
  repositories with their people, open tasks and decisions; and the titles and quotes you
  answered before (`:132 renderAsk`). It goes wherever your `claude` command sends things. The
  instructions tell the model to leave out pay, hiring, health, legal and clients' private
  business. That is an instruction to a model, not a filter.
- **What is kept.** What the model found (title, text and a quote of up to 300 characters), never
  the note. It is dropped after 7 days unanswered. While something waits, the hooks tell your
  agent once a session, in one line, with the meeting's title (`hooks/lib.mjs:9538 offerFor`), so that line goes
  where your agent's context goes.
- **Only after your yes**, typed as a code in `npx agentmash meetings review` or given to your
  agent's `review_decisions` tool: `POST /api/v1/lobby/decisions`
  (`hooks/mcp_decisions.mjs:691 carryOutReview`). A decision carries its space or room, title,
  text, that quote, the note-taker's name, the meeting's title, link and time, the logins of
  members who were there and a count of others, who it is for, what it cancels and the files it
  is about. A next step carries its place, title, text, the login it is for and its decision.
  Items you drop are only marked on this machine.
- `meetings review` itself reads `GET /api/v1/lobby/decisions` and single decisions
  (`hooks/mcp_decisions.mjs:133 placeAt`, `:170 decisionIn`), and `--cancel` and `--reopen` send
  `POST /api/v1/lobby/decisions/:id/cancel` or `/reopen` after your yes (`:693 carryOutReview`).
- **To turn it off:** `npx agentmash meetings disconnect` removes what is stored here and asks
  the note-taker to end the sign-in (`hooks/meetings_client.mjs:537 revokeSignIn`). `logout`
  does the same (`cli/agentmash.mjs:3735 cmdLogout`). `meetings status` sends nothing.

## Reports kept for later

A report to `POST /events` that got no answer, a 5xx, a 408 or a 429, or whose hook ran out of
time, is kept in `~/.agentmash/outbox/`: the event as it was made (file paths and a commit's
subject included, secrets masked), the checkout's folder and the server's address, without `diff` or `context_for` and
without any room key or token. Warnings (section 8) are written here first. At most 2,000 reports, 8 MB and 7 days. It is sent again, to the server its
checkout reports to then, by the next hook whose own report to that server arrived (up to 5 at a time) or by the
observing worker where that runs, with the same `report_id`, so the room stores it once, and `delayed_ms`, how long it
waited. No process exists only to retry, and nothing is sent again while `AGENTMASH_DISABLE` is on
(`hooks/lib.mjs:5220 reportEvent`, `:5459 keepReport`, `:5304 OUTBOX_LIMITS`, `:5667 sendHeld`,
`:5798 sendKeptAfterArrival`, `:5784 drainOutbox`,
`:5767 keepEvent`).

## Text you or your agent write

These go when you or your agent send them, whatever `AGENTMASH_HINTS` says:

| What | Endpoint | Sends | Code |
| --- | --- | --- | --- |
| MCP `claim_work` | `POST /claims` | A task (up to 300 characters, secrets masked), repo-relative paths (up to 50), names (up to 100; one that looks like a secret is left out), a time to live, the branch, `until: merged` where the hooks looked at branches in the last day, your developer name and the session id | `hooks/mcp_server.mjs:1836 claim_work` |
| MCP `mark_resolved` | `POST /resolutions` | The file, an outcome, a pull request URL and a note (up to 500 characters), secrets masked in both, your developer name and the session id | `hooks/mcp_server.mjs:1986 mark_resolved` |
| MCP `reply_to_teammate` | `POST /api/v1/lobby/inbox` | A reply to a teammate's request (up to 4000 characters, secrets masked), their login, the request's id | `hooks/mcp_server.mjs:2119 reply_to_teammate` |
| MCP `ask_teammate` | `POST /api/v1/lobby/inbox` | A request for a teammate's agent (up to 32,000 characters, secrets masked), their GitHub login, as a suggestion that only reads | `hooks/mcp_server.mjs:2289 ask_teammate` |
| MCP `chat_post` | `POST /api/v1/lobby/hive` | A message for the space's team chat (up to 4000 characters, secrets masked), the logins it @mentions (up to 20) | `hooks/mcp_server.mjs:2412 chat_post` |
| MCP `task_create` | `POST /api/v1/lobby/spaces/:space/tasks` | A title (up to 400 characters), a description (up to 64,000), a status, a priority, a due day, labels (up to 10), who is on it, the room ref of one of the space's repositories. Secrets are masked in the title, description and labels | `hooks/mcp_server.mjs:2544 task_create` |
| MCP `task_update` | `PATCH /api/v1/lobby/spaces/:space/tasks/:task` | The fields the agent changes, as `task_create` sends them, and who to put on or take off the task | `hooks/mcp_server.mjs:2604 task_update` |
| MCP `task_comment` | `POST /api/v1/lobby/spaces/:space/tasks/:task/comments` | A comment (up to 8000 characters, secrets masked) | `hooks/mcp_server.mjs:2641 task_comment` |
| MCP `share_context`, after your yes | `POST /api/v1/lobby/shared-context` | A file or a text, its title, a summary and who gets it ([below](#the-mcp-server)) | `hooks/mcp_context.mjs:746 carryOut` |
| MCP `review_decisions`, after your yes | `POST /api/v1/lobby/decisions`, `.../decisions/:id/cancel`, `.../decisions/:id/reopen` | Decisions and next steps read out of your meeting notes ([below](#the-mcp-server)) | `hooks/mcp_decisions.mjs:691 carryOutReview`, `:693 carryOutReview` |
| MCP `recall_observations` | `GET /observations?limit=5&file&about` | A repo-relative path and the subject the agent asks about (up to 200 characters, secrets masked), in the query string | `hooks/mcp_server.mjs:1563 recallObservations` |
| MCP `decisions`, `why` with a question | `GET /api/v1/lobby/decisions?room&status&limit&q` | Search words (up to 200 characters, secrets masked), in the query string. For `why`, up to 8 shortened words of the question | `hooks/mcp_decisions.mjs:916 findDecisions`, `:1104 forQuestion` |
| `npx agentmash ask` | `POST /api/v1/lobby/inbox` | A request for a teammate's agent (up to 32,000 characters), their GitHub login, `--session` and `--ttl` when given | `cli/inbox.mjs:544 ask`, `:374 askBody` |
| `npx agentmash context share`, after your yes | `POST /api/v1/lobby/shared-context` | What `share_context` sends for a file ([below](#the-mcp-server)). You say yes by typing a code at your own terminal, and it refuses an agent's shell | `cli/context.mjs:151 share`, `:129 withYes`; `hooks/mcp_context.mjs:746 carryOut` |
| `npx agentmash meetings review`, after your yes | `POST /api/v1/lobby/decisions`, `.../decisions/:id/cancel`, `.../decisions/:id/reopen` | What `review_decisions` sends, with the titles, texts and people you changed. You say yes by typing a code at your own terminal, and it refuses an agent's shell | `cli/meetings_review.mjs:123 asked`; `hooks/mcp_decisions.mjs:691 carryOutReview` |
| Strict mode (`AGENTMASH_STRICT`) | `POST /events` | The reason your agent gave for going ahead (secrets masked, the note cut to 140 characters), and the teammate's developer name, on its next edit report | `hooks/lib.mjs:4096 takeOverrideNote` |

All of this text is masked on your machine but the request of `npx agentmash ask`, which goes as you
typed it (`cli/inbox.mjs:388 askBody`). File paths, branch names, logins, ids and the link to a
meeting note are not masked.

## The MCP server

Your agent calls these tools. A call that gets past its own argument checks, and the server's
exit after a claim, first works out the room as the hooks do (`has_anyone_touched`, `claim_work`,
`release_claim`, `mark_resolved` and `recall_observations` before their paths are checked), which
on a signed-in machine with no room of its own can be the lookup above
(`hooks/mcp_server.mjs:284 coordinationNow`).

Requests about the room go through `hooks/mcp_coordination.mjs:142 requestJson`, with the headers
above. Requests that list your spaces, and those for tasks, shared files, decisions, impact, the
team chat and adding someone to a space, go through `hooks/mcp_server.mjs:1072 ask`: your sign-in
as `x-agentmash-user`, `content-type`, `x-agentmash-hooks` and `connection: close`, no room key or
developer token, and `x-agentmash-room` (a room ref) only for the chat. They don't follow
redirects. A task write and `chat_post` add `x-agentmash-agent`, the kind of agent your MCP client
said it is, and a task write adds `x-agentmash-agent-session` where it is known: the desktop app's
session id, else Claude Code's or Codex's (`:1149 taskPlace`).

"Sign-in and room ref" below means a tool needs `npx agentmash login`, and without it sends nothing
for that request. When the repository's config has no room ref it first asks `GET /api/v1/room`,
with the room key and token (`hooks/mcp_server.mjs:345 inboxAccess`).

Your repository's room can be in a space with other repositories. For `who_is_working_on_what`,
`get_collisions`, `list_teammates` and `mash_overview`, a signed-in machine lists its spaces
(`GET /api/v1/lobby/spaces`, kept for a minute) and then also asks every other room of the space
that you open, by its ref with your sign-in (`hooks/mcp_server.mjs:502 spaceAndRooms`,
`:528 acrossSpace`).

| Tool | Endpoint | Sends |
| --- | --- | --- |
| `who_is_working_on_what` | `GET /activity?minutes&developer`, for this room and each other room of the space | A time window, your developer name (`hooks/mcp_server.mjs:392 activity`) |
| `has_anyone_touched`, `list_contested_files` | `GET /activity?minutes&developer` | A time window, your developer name. A path you ask about is filtered on your machine, not sent |
| `claim_work` | `POST /claims` | See above |
| `release_claim` | `POST /claims/release`; with `paths`, `GET /claims?developer` first, then one release per claim wholly inside them | Developer, session id, a claim id or `all`. Paths are matched against your claims on your machine (`hooks/mcp_server.mjs:1894 release_claim`, `:440 releaseByPaths`) |
| (exit) | `POST /claims/release` | When stdin ends or the server is stopped, if it ever made a claim (even one released since): developer and each session id it claimed under (`hooks/mcp_server.mjs:3293 releaseOwnClaims`) |
| `list_claims` | `GET /claims?developer` | Developer |
| `get_collisions` | `GET /collisions?developer&minutes&advisory=1&memory=1`; for each other room of the space, the same without `memory` | Developer, a time window (`hooks/mcp_server.mjs:1938 get_collisions`) |
| `mark_resolved` | `POST /resolutions` | See above |
| `recall_observations` | `GET /observations?limit=5&file&about` | See above. Asked whether or not observing is on; where it is, this machine's own findings are added from its files |
| `check_inbox` | `GET /api/v1/lobby/inbox?box=in&state&limit=50`, and first `GET /api/v1/room` (with the room key and token) when the repository's config has no room ref | The sign-in and the room ref (`hooks/mcp_server.mjs:2064 check_inbox`, `:345 inboxAccess`) |
| `reply_to_teammate` | `GET /api/v1/me`, `GET /api/v1/lobby/inbox/:id`, then `POST /api/v1/lobby/inbox` (and `GET /api/v1/room` as for `check_inbox`) | The sign-in, the room ref, the id of the request it answers, and the reply (see above) |
| `ask_teammate` | `POST /api/v1/lobby/inbox` | Sign-in and room ref, and the request (see above) |
| `list_teammates` | `GET /api/v1/lobby/members`, for this room and each other room of the space | Sign-in and room ref (`hooks/mcp_server.mjs:364 membersOf`) |
| `invite_teammate` | `GET /api/v1/lobby/spaces`, then `POST /api/v1/lobby/spaces/:space/members` in a space you manage, else `POST /api/v1/lobby/invites` | Sign-in and room ref, the GitHub login to invite (`hooks/mcp_server.mjs:2237 invite_teammate`, `:2242 invite_teammate`) |
| `mash_overview` | `GET /api/v1/lobby/members`, `GET /activity?minutes&developer`, `GET /collisions?developer&minutes&advisory=1`, all three for each other room of the space too, and `GET /api/v1/lobby/agent-hours` | Sign-in and room ref, developer, a time window. Without a sign-in only the room's own `/activity` and `/collisions` are asked, and `/claims` for the view (`hooks/mcp_server.mjs:2153 mash_overview`, `:380 ownHours`). A client that draws MCP Apps adds three reads ([below](#the-mcp-server)) |
| `impact` | `GET /api/v1/lobby/spaces`, then `GET /api/v1/lobby/impact?space&since`; for one session `GET /api/v1/lobby/impact?session` | Sign-in and room ref, the space id and the start of the 7 or 30 days, or a session id (up to 200 characters; `current` is your own session's) (`hooks/mcp_server.mjs:2332 impact`, `:2342 impact`) |
| `chat_read` | `GET /api/v1/lobby/spaces`, `GET /api/v1/lobby/hive?limit` | Sign-in, the ref of the space's home room where you open it, else of this repository's room (`hooks/mcp_server.mjs:2375 chat_read`) |
| `chat_post` | `GET /api/v1/lobby/spaces`, `POST /api/v1/lobby/hive` | See above, to the same room as `chat_read` |
| `tasks_list` | `GET /api/v1/lobby/spaces`, `GET /api/v1/lobby/spaces/:space/tasks` | The sign-in. The filters (status, assignee, label, words) are applied on your machine, not sent |
| `task_get` | `GET /api/v1/lobby/spaces`, `GET .../tasks?number=`, `GET .../tasks/:task` | The sign-in, the task's number |
| `task_create`, `task_update`, `task_comment` | `GET /api/v1/lobby/spaces`, `GET .../tasks?number=`, then the write | See above |
| `share_context` | `GET /api/v1/lobby/spaces`, `GET /api/v1/lobby/shared-context`, then `POST` or `DELETE` after your yes | Below |
| `shared_context` | With no id: `GET /api/v1/lobby/shared-context?room&limit=100`, `GET /api/v1/lobby/shared-context?left=1`, `GET /api/v1/lobby/decisions?room&status=active`. With an id: `GET /api/v1/lobby/shared-context/:id?session` | Sign-in and room ref; with an id, your session id where it is known. Reading a teammate's file counts as your agent opening it, which its sender can see (`hooks/mcp_server.mjs:2695 shared_context`, `:2701 shared_context`; `hooks/mcp_context.mjs:858 readShared`) |
| `review_decisions` | `GET /api/v1/lobby/decisions`, `GET /api/v1/lobby/decisions/:id`, then `POST` after your yes | Below |
| `decisions` | `GET /api/v1/lobby/decisions/:id?room`, or `GET /api/v1/lobby/decisions?room&status&limit=20&file&q` | Sign-in and room ref; a decision's id, or a repo-relative path and search words (see above); `status=all` with `history` (`hooks/mcp_decisions.mjs:904 findDecisions`, `:916 findDecisions`) |
| `why` | `POST /api/v1/lobby/decisions/why`; for a question, `GET /api/v1/lobby/decisions` | Below |

**Which writes ask you first.** `share_context` and `review_decisions` put a question to you before
they write. A client that can show one (MCP elicitation) is asked to show it, and only your choice
of yes in it sends; a `confirm` from the agent is refused (`hooks/mcp_server.mjs:3111 ask`). For a
client that cannot, the first call writes nothing and returns a preview and a token, good once and
for 10 minutes, and the write goes when the agent calls again with that token
(`hooks/mcp_context.mjs:759 reviewTokens`). There the client's program can't tell whether you said
yes: asking you is left to the agent. The other writing tools (`claim_work`, `release_claim`,
`mark_resolved`, `reply_to_teammate`, `ask_teammate`, `invite_teammate`, `chat_post` and the three
task writes) send when they are called. `reply_to_teammate`, `ask_teammate` and `chat_post` are
marked as destructive, so a client that asks before such calls asks you.

**`share_context`.** Before your yes it sends no file, text or title: it lists your spaces and what
you already share in this one (`GET /api/v1/lobby/shared-context?space&list=sent&limit=100`, or
`room` in place of `space`, paged with `before`) (`hooks/mcp_context.mjs:394 sharesIn`). After your
yes the `POST` carries (`:614 reviewShare`):

- `space` or `room`: the id of the space, or the room ref.
- `title`: up to 200 characters, secrets masked. With no title given, the file's name.
- `text`: the whole file or text, never cut: line endings, trailing spaces, blank lines at its ends
  and characters nobody can see cleaned up, then secrets masked, 64 KB at most. The preview names
  it, its size and what was masked, not the whole text (of a text your agent wrote, the first 300
  characters). It is left out when the team already has this text (`:145 prepareSharedText`).
- `summary`: `about` (up to 240 characters), else the text's first line with words, else the title;
  for a change of people alone, the one it had.
- `to`: up to 50 logins, or `everyone`.
- `expect`: the id, version and people of the share it replaces, or nothing for a new one.

The file's path is not sent. A file named like a key or an environment file, a file that is not
text, and one over 128 KB are refused on your machine (`:255 readSharedFile`). If the file or the
share changes before the send, you are asked again. To take a file back it reads your lists, and if
need be those of every space and repository you open (`GET /api/v1/lobby/spaces/repos`), the file by
its id and what you left behind (`?left=1`), and after your yes sends
`DELETE /api/v1/lobby/shared-context/:id` (`:664 teammatesShare`, `:746 carryOut`).

**`review_decisions`.** What waits for your yes is read from files on this machine. To build the
list it asks for the decisions that hold in this room, and in the space or room an item belongs to
(`GET /api/v1/lobby/decisions?room&status=active&limit=100`, or `space` in place of `room`), and for
a decision an item names by its id (`GET /api/v1/lobby/decisions/:id?space`, or `?room`). None of the items' text goes before your yes
(`hooks/mcp_decisions.mjs:133 placeAt`, `:170 decisionIn`). After your yes it posts
`decisions` and `tasks` (`:334 decisionToSave`, `:412 stepToSave`):

- A decision: the space or room, a title (up to 120 characters), a text (up to 600), the words of
  the note it came from (up to 300), the meeting (which note-taker, its title up to 200 characters,
  the link to the note, the time), the logins of who was there and a count of the others, who it is
  for, the ids of decisions it cancels, and files it names (room ref and repo-relative path).
- A next step: the space, a title (up to 120), a text (up to 400), the login it is for, and the
  decision it came with.

Secrets are masked in titles, texts, the note's words and the meeting's title. An item you drop is
only marked on this machine. Cancelling posts an empty body to
`/api/v1/lobby/decisions/:id/cancel?space`, or `?room`; reopening posts `replacement` (`keep` or
`cancel`), when there is one, to `.../reopen`.

**`why`.** It takes one of a file (and line), a commit, a task or a question. For a file, line or
commit it runs `git` here (`hooks/mcp_decisions.mjs:1025 gitSays`), then sends the room ref, up to
50 commits (full id and commit time) and up to 20 repo-relative paths: the file and, without a
line, the names it had before (with one, its name in that commit); for a commit, the files it changed, or none when there are more than
20. For a task it sends its number (`:1145 whyIsIt`). The line number, the code, the authors,
their emails and the commit subjects are not sent. In a partial clone, git itself may fetch objects
from your git remote to answer. A question is not posted: `why` searches the decisions with words
taken from it (up to 8, common ones dropped, longer ones shortened), and when nothing matches reads
up to 500 decisions and compares them here (`:1109 forQuestion`).

**MCP Apps.** A client that says it draws them gets a view beside the text of `mash_overview` and
`impact`. For it, `mash_overview` also asks `GET /claims?developer`,
`GET /api/v1/lobby/spaces/:space/tasks?status=in_progress` and
`GET /api/v1/lobby/shared-context?room&list=received&limit=100`
(`hooks/mcp_server.mjs:2159 mash_overview`, `:629 tasksInProgress`;
`hooks/mcp_context.mjs:843 sharedWithYou`). The view makes no request of its own and does not poll;
its link to the space on your agentmash server is opened by your client when you click it.

The task tools read and change the tasks of the space this repository's room is in. Their own
requests carry this machine's sign-in and none of the room's credentials
(`hooks/mcp_server.mjs:1072 ask`). Each call first lists your spaces and picks the one holding
this room on your machine; like `check_inbox`, it first asks `GET /api/v1/room` when the
repository's config has no room ref (`hooks/mcp_server.mjs:1149 taskPlace`). A task is found by
its number, and `task_create` asks for number 1 to see that the server takes agents' writes
(`:1236 taskList`). Who is put on a task goes as a GitHub login (yours for `my_person`), or, for
`me`, the desktop app's session id and the room ref (`:1212 whoRefs`). The MCP server holds an
agent to 60 task tool calls a minute, and to 20 new tasks and 120 changes or comments in 10
minutes (`:964 AGENT_TASK_LIMITS`). Where the desktop app gave the agent task tools of its own
(`AGENTMASH_LOBBY_TEAM_TOOLS=1`), these aren't listed and send nothing (`:2999 callTool`).

**How the server starts.** A harness plugin starts it through the plugin's
`scripts/agentmash.mjs`. When `npx agentmash login` has not put the server in
`~/.agentmash/hooks`, or that copy does not load, the script runs `npx -y agentmash@0.21.0 mcp`,
which gets the package from the npm registry. No setting is needed for that
(`cli/plugins/shim/run.mjs:107 serverFromPackage`). In a repository that registers its own
committed launcher, the plugin's server lists no tools and sends nothing. The committed launcher
reaches for npm only with `AGENTMASH_MCP_NPX=1` (`hooks/mcp_launcher.mjs:459 main`).

## CLI commands

A command that names a room and is turned away with `401 room_unauthorized` asks `GET /rooms/self`
once more, to say whether the key was rotated or the room deleted: `status`, `login --room`,
`rotate`, `revoke`, `disconnect`, `secure`, `reconcile`, `diffs`, `audit`, `purge`, `delete`
(`cli/agentmash.mjs:3005 keyTurnedAway`). Where `GET /rooms/self` answers 404 with no code (a
server older than it), `join`, `doctor` and `login --room` ask `GET /rooms/<room key>`, with the
key in the URL (`cli/agentmash.mjs:350 lookupRoom`).

| Command | Endpoints | Sends | Code |
| --- | --- | --- | --- |
| `npx agentmash` (no command), in a repository with a room ref | `GET /api/config`; when the server signs in with GitHub, `GET /rooms/self` | The room key (for `/rooms/self`), the sign-in beside it on its own server | `cli/agentmash.mjs:6776 main`, `:1648 serverSignsIn`, `:1559 connectedRepoOf` |
| `login` | `POST /auth/cli/start`, then `POST /auth/cli/token` every 2 seconds until you confirm in the browser; in a checkout whose config.json has a room, `GET /rooms/self` and, signed in to that room's server, `GET /api/lookup` for its GitHub remotes when the room's answer doesn't settle which repository it is | Your OS user name as a label, each GitHub remote's owner/name, the poll token; to the room, its key, its developer token where there is one, and the sign-in beside the key on its own server | `cli/agentmash.mjs:3693 signInMachine`, `:3665 waitForSignIn`, `:3552 cmdLoginMachine`, `:4885 roomSplit` |
| `login --room` | `GET /rooms/self` when config has no room ref; `POST /auth/cli/start` and `POST /auth/cli/token` polling, or `POST /rooms/tokens` (`--local`, or a server without GitHub sign-in) | Your developer name as a label (and `--developer`), the room key with the sign-in beside it, the poll token | `cli/agentmash.mjs:5421 cmdLogin`, `:5431 cmdLogin`, `:5442 cmdLogin`, `:5460 cmdLogin` |
| `logout` | `POST /api/logout`; with a note-taker connected, ends its sign-in too ([Meetings](#meetings)) | The sign-in; `all` with `--all` | `cli/agentmash.mjs:3728 cmdLogout`, `:3735 cmdLogout` |
| `init` | Signed in to this server: `GET /api/lookup` for each GitHub remote. Then GitHub (Third parties), `GET /api/config`, `POST /rooms`, `GET /healthz` twice, and, signed in, `POST /api/connect/room` and `POST /rooms/settings`; `GET /api/config` for the dashboard link when the new room has a ref, if not asked yet. In a repository already set up whose config.json has a room ref: `GET /api/config` and, when the server signs in with GitHub, `GET /rooms/self` | Each GitHub remote's owner/name and the sign-in, the room label, `allow_public_key` with `--allow-public-key`, the new room key, the one repository's owner/name, `sign_in_required`. In a repository already set up: its room key (for `/rooms/self`), the sign-in beside it on its own server | `cli/agentmash.mjs:1449 cmdInit`, `:1491 cmdInit`, `:1751 measuredBudget`, `:1671 connectNewRoom`, `:1712 askSignIn`, `:1517 cmdInit`, `:1402 cmdInit` |
| `join` | `GET /rooms/self`, GitHub, and `GET /api/config` when the room's answer gives a ref | The room key you give, to the host of a pasted link, with the sign-in beside it when that is its server | `cli/agentmash.mjs:1789 cmdJoin`, `:1806 cmdJoin` |
| `doctor`, in a set-up repository | Starts the command `.mcp.json` registers as `agentmash`, whatever it is (an `npx` entry asks the npm registry), from the root and from a subfolder, and lists its tools; `GET /healthz` twice, `GET /rooms/self`, `GET /activity?developer=`, and the `login` checkout check (`GET /api/lookup`) | Room key, token, sign-in, developer name (possibly your git email) in the query string, each GitHub remote's owner/name | `cli/agentmash.mjs:1861 mcpLaunchCommand`, `:2433 cmdDoctor`, `:2560 cmdDoctor`, `:2590 cmdDoctor`, `:2657 cmdDoctor`, `:2668 cmdDoctor` |
| `doctor`, signed in, no room here | `GET /healthz` twice, `GET /api/whoami`, `GET /api/lookup` | The sign-in, the repository's owner/name | `cli/agentmash.mjs:4004 doctorMachine`, `:4007 doctorMachine`, `:4106 doctorMachine` |
| `status`, in a set-up repository | `GET /activity`, beside it `GET /api/v1/lobby/spaces` when signed in to the room's server and the room's ref is known, `GET /rooms/self` and the checkout check (`GET /api/lookup`), then, for the dashboard link where the room's ref is known, `GET /api/config` and, when the server signs in with GitHub, `GET /rooms/self` | Room key, token, sign-in, each GitHub remote's owner/name | `cli/agentmash.mjs:2695 spaceOfRoom`, `:2714 cmdStatus`, `:2724 cmdStatus`, `:2759 cmdStatus` |
| `status`, signed in, no room here | `GET /api/whoami`, `GET /api/lookup` | The sign-in, the repository's owner/name | `cli/agentmash.mjs:3928 statusMachine`, `:3946 statusMachine` |
| `git-hook` (install) | With no config.json and no `AGENTMASH_ROOM`, signed in: `GET /api/lookup` | The sign-in, the repository's owner/name | `cli/agentmash.mjs:2963 sayGitHookRoom` |
| `status`, `doctor`, `git-hook`, when the lookup says the repository isn't connected | GitHub (Third parties); `GET /api/config` when the answer names no page where an organization grants access | Nothing more | `cli/agentmash.mjs:5136 sayLookupMiss`, `:5201 grantLink` |
| `connect`, `disconnect` | `POST /api/connect/room` (up to 3 times a run), `POST /rooms/disconnect`. When the server wants GitHub to say again what you can push to, or refuses for want of push access, `connect` signs the machine in again (once a run) as `login` does, then sends `POST /api/logout` for the sign-in it replaced. On a refusal for want of push access: GitHub, and `GET /api/config` as above | `connect`: room key, sign-in, the repository's owner/name, `replace` with `--replace`; on a new sign-in, your OS user name as a label and the one repository it connects, and the replaced sign-in to end it. `disconnect`: room key, the room's developer token where there is one, the sign-in beside the key on its own server | `cli/agentmash.mjs:5250 cmdConnect`, `:5273 cmdConnect`, `:5277 cmdConnect`, `:5391 cmdDisconnect` |
| `rotate`, `revoke`, `secure`, `reconcile`, `diffs`, `audit`, `purge`, `delete` | `POST /rooms/rotate` (after GitHub), `/rooms/revoke`, `/rooms/tokens/revoke`, `/rooms/settings`, `/rooms/purge`; `GET /rooms/tokens`, `/rooms/self` (`reconcile` and `diffs` with no argument), `/audit`; `DELETE /rooms` | Room key, token, sign-in, the setting you chose, a developer name for `revoke --developer`, `grace_minutes` | `cli/agentmash.mjs:3037 cmdRotate`, `:3070 cmdRevoke`, `:3084 revokeDeveloper`, `:5500 cmdReconcile`, `:5510 cmdReconcile`, `:5531 cmdDiffs`, `:5540 cmdDiffs`, `:5576 cmdSecure`, `:5596 cmdSecure`, `:5629 cmdAudit`, `:5651 cmdPurge`, `:5661 cmdDelete` |
| `token create`, `list`, `revoke` | `POST`/`GET /api/v1/tokens`, `DELETE /api/v1/tokens/:id` (revoking by name lists first) | The sign-in; a token name, scopes, repositories, an expiry | `cli/token.mjs:279 create`, `:304 tokensOf`, `:353 revoke` |
| `ask`, `inbox` | `POST`/`GET /api/v1/lobby/inbox`, `GET /api/v1/lobby/inbox/:id`, its `accept`, `deny`, `cancel`; `GET /api/v1/me` when the sign-in keeps no login. To find the room first: `GET /api/lookup?repo=owner/name` in a checkout with no repository install, or `GET /api/v1/room` when the repository's config has no room ref | The sign-in, the room ref, the request (see above), a deny reason (up to 300 characters); for the lookup, the repository's owner/name; for `/api/v1/room`, the room key, token and sign-in | `cli/inbox.mjs:533 roomFor`, `:571 list`, `:637 show`, `:671 accept`, `:697 deny`, `:711 cancel`; `cli/agentmash.mjs:6338 inboxRoom`, `:6365 signedInRoom` |
| `digest` | With no room given or committed: `GET /api/lookup?repo=owner/name`. Then `GET /events?minutes&limit=1000` (paged, `--dry-run` too); `GET /rooms/self` or `/api/v1/room` when no label is known; with `--link` and a room key, `GET /rooms/self` and `GET /api/config` | Room key or ref, the sign-in where it goes (see Which server); for the lookup, the repository's owner/name | `cli/agentmash.mjs:6424 digestRoom`; `digest/src/net.mjs:88 fetchEvents`, `:111 fetchLabel`, `:136 fetchDashboardLink` |
| `scan` | The npm registry (Third parties) | | `cli/scan.mjs:64 scanCommand` |
| `hook <event>` | What the hooks send for that event (sections above), from `~/.agentmash/hooks/agent_hook.mjs` when it is there, else this package's | As the hooks | `cli/hook.mjs:228 runHook` |
| `mcp` | What the MCP server sends (above) | As the MCP server | `cli/agentmash.mjs:2043 cmdMcp` |
| `claude` | Signed out: as `login`. Then installs the plugin with your `claude` command (Third parties), `GET /healthz`, and in a connected repository may look its room up and open the room window (below). `claude doctor` is `doctor`; `claude uninstall` sends nothing to agentmash | As `login` | `cli/agentmash.mjs:6552 cmdClaude`, `:6573 cmdClaude` |
| `codex` | Signed out: as `login`. Installs into Codex with your `codex` command; may offer `init`; `GET /api/v1/lobby/members` and `GET /activity` for its status line; then starts Codex. `--yes` accepts the defaults, `init` among them. `codex doctor`: `GET /api/config`. `codex uninstall`: nothing to agentmash | As `login`, `init` and the MCP server | `cli/codex/cli.mjs:142 cmdCodex`, `:166 cmdCodex`, `cli/agentmash.mjs:6718 codexContext`, `hooks/mcp_server.mjs:2917 launcherFacts` |
| `watch` | Every 1.5 seconds while open: `GET /api/v1/lobby/members` (and `/api/v1/room` when no room ref is known), `GET /activity?minutes=120`, `GET /collisions`, and the room lookup where needed. `--demo` sends nothing | Room key or ref, token, sign-in, developer name | `hooks/mcp_server.mjs:2935 watchReading`, `cli/codex/watch.mjs:22 POLL_MS` |
| `room` | As `watch`, and at most once a minute `GET /api/v1/lobby/spaces` and `GET /api/v1/lobby/impact` for the space's last 7 days. The `o` key opens agentmash.dev/app, or your server's `/app`, in your browser. `--demo`, `on`, `off` send nothing | As `watch`; the space's id and a date | `cli/room/run.mjs:13 POLL_MS`, `hooks/mcp_server.mjs:2971 weekCounted`, `cli/room/run.mjs:79 run` |
| `context` | `GET /api/v1/lobby/shared-context` (the list, and `?left=1`); `read` gets one, which its sender is told was opened; `share` and `take-back` first read `GET /api/v1/lobby/spaces` and the lists (`take-back` also `/spaces/repos`), then, after the code you type, `POST` or `DELETE`; `mute`, `unmute` send `PUT .../mutes/:login`. To find the room first, as `ask` does | `share`: the file's text (up to 64 KB, secrets masked), its title, one line about it, who it is for. Nothing of the file is sent before your yes | `hooks/mcp_context.mjs:823 sharedHere`, `:858 readShared`, `:746 carryOut`, `cli/context.mjs:225 setMuted` |
| `meetings` | See [Meetings](#meetings) | | `cli/meetings.mjs:290 connect` |
| `redeem <code>` | `POST /api/v1/promo/redeem` | The sign-in, the code | `cli/agentmash.mjs:6504 cmdRedeem` |
| `wrapped` | One count of the run, on by default ([Telemetry](#telemetry-one-count-for-wrapped)). Signed in, and not with `AGENTMASH_DISABLE=1`: `GET /api/v1/wrapped?year=`. Your GitHub picture, and Cursor if you say yes (Third parties). If you aren't signed in, it asks after the story whether to connect (`--yes` in a terminal answers yes), which is `login` | The count; for your numbers, the sign-in and the year | `cli/wrapped/ping.mjs:58 sendRun`, `cli/wrapped/index.mjs:469 agentmashStats`, `:645 afterStory` |
| `observe share on`, `off` | `POST /rooms/settings` | Room key, token, `share_observations` | `cli/agentmash.mjs:4679 observeShare` |
| `observe on`, `off`, `status`, `retry`, `log`, `forget`, `local` | none from the command. What observing sends once it is on is under [Observing](#observing); `forget` leaves a line the worker sends later | Nothing | `cli/agentmash.mjs:4781 cmdObserve` |
| `crew`, `team`, `tools`, `uninstall`, `version`, `help` | none to agentmash. `tools` runs the agents' own commands (Third parties) | Nothing. The crew is bundled in the package | `cli/agentmash.mjs:5828 cmdCrew` |

`login`, `tools add`, `claude`, `codex` and `meetings connect` (when it installs hooks) add
agentmash to your agents, some of them through the agents' own commands (Third parties).

**The room window.** After `claude` or `room on`, a session that starts in a connected repository
can open `room` in a terminal window of its own, at most once a day per room
(`hooks/session_start.mjs:103 main`). It runs `npx -y agentmash@<the hooks' version> room
--opened`, which can ask the npm registry (`hooks/lib.mjs:559 openRoomWindow`). Not in CI, over
SSH or without a display. It is off until then. `npx agentmash room off`, or
`AGENTMASH_ROOM_WINDOW=0`, turns it off (`:451 roomWindowAuto`).

### The Claude Code plugin's pane and band

The plugin that `login` and `claude` install also has a part that runs inside Claude Code. It
reads your sign-in from `~/.agentmash/user.json` and, in a session a person is using, asks your
server, in a connected repository, as the session starts, then every 60 seconds, or every 20 seconds while the pane or a
message of its own is showing (`cli/plugins/claude-code/marketplace/plugins/agentmash/hooks/mod/register.mjs:283 session.start`,
`:196 tick`). Its files are `connection.mjs` and `register.mjs` in that folder
(`.../hooks/mod/`).

- To find the room, when `config.json` and `rooms.json` don't say: `GET /api/lookup?repo=owner/name`
  (`connection.mjs:123 findRoom`).
- Each time: `GET /api/v1/lobby?minutes=60` (`:171 fetchLobby`) and
  `GET /api/v1/lobby/impact?session=<session id>` (`:198 fetchImpact`).
- While the pane is open: also `GET /api/v1/lobby/shared-context` (`:218 fetchShared`), which
  opens no file, `/lobby/spaces` (`:181 fetchSpace`), `/lobby/impact?space=` and
  `/lobby/spaces/:id/tasks?status=in_progress` (`register.mjs:169 fetchTasks`). The `/impact`
  and `/open` commands ask too.
- When an edit is held because a teammate's agent is in the file, and **you press ask**:
  `POST /api/v1/lobby/inbox` (`connection.mjs:237 sendAsk`) to that teammate, with "May my agent
  edit <file>? agentmash says yours is working in it, and mine is about to change it."
  (`view.mjs:307 askBody`), as a suggestion that only reads.

It sends your sign-in and the room's ref. It does not read `AGENTMASH_URL` or
`AGENTMASH_DISABLE`.

## Third parties

- **GitHub's API** (`https://api.github.com`, or `AGENTMASH_GITHUB_API`). Before `init`, `join`
  or `rotate` commits a room key, the CLI asks whether each GitHub repository the checkout has a
  remote for (an SSH host alias named for GitHub included) is public: `GET /repos/{owner}/{name}`.
  When `connect` is refused for want of push access, and when `status`, `doctor` or `git-hook` find
  the repository isn't connected to a room, it can ask that and `GET /users/{owner}` (whether the
  owner is an organization). Unauthenticated, with the user agent `agentmash-cli`. Only owners and
  names are sent (`cli/visibility.mjs:32 repoVisibility`, `:76 isOrganization`; called from
  `cli/agentmash.mjs:1590 guardPublicKey`, `:5078 noPushAccess`, `:5150 sayLookupMiss`,
  `:5180 orgGrant`, `:5288 cmdConnect`).
- **The npm registry.** `npx agentmash scan` runs the separate `agentmash-scan` package through
  `npm exec --yes`, which asks npm's registry about it when it runs and downloads it the first
  time, unless a local copy is found or `AGENTMASH_SCAN_BIN` points at one
  (`cli/scan.mjs:64 scanCommand`). That package isn't in this repository. The MCP launcher runs
  `npx --yes --package agentmash@0.21.0` (or `AGENTMASH_MCP_PACKAGE`, any npm spec) only if you
  set `AGENTMASH_MCP_NPX=1` and no local copy loads (`hooks/mcp_launcher.mjs:63 PACKAGE_SPEC`,
  `:71 NPX_ENABLED`, `:246 serveViaNpx`). `doctor` starts whatever command `.mcp.json` registers
  as `agentmash`: the launcher, which can then do the same, or an `npx agentmash mcp` entry, which
  asks the registry whatever `AGENTMASH_MCP_NPX` says (`cli/agentmash.mjs:1861 mcpLaunchCommand`,
  `:2433 cmdDoctor`). npm's requests carry npm's own headers, its user agent among them (npm and
  Node versions, OS, CPU). Two more places run `npx`: the room window ([CLI
  commands](#cli-commands)), and the launcher inside the agent plugins, which starts
  `npx -y agentmash@0.21.0 mcp` when the scripts `login` keeps are missing or can't load
  (`cli/plugins/claude-code/marketplace/plugins/agentmash/scripts/agentmash.mjs:107 serverFromPackage`).
- **Slack, Telegram, or the URL you give.** `npx agentmash digest --to slack` or `--to telegram`
  (not with `--dry-run`) posts the digest to the webhook URL or Telegram bot you give it
  (`https://api.telegram.org/bot<token>/sendMessage` for a bare token): the room's label,
  developer names, branches, the busiest files and folders, who edited the same files, stalled branches
  and sessions, counts, and in a quiet period up to 5 recent files per person. Prompt text and
  commit subjects only with `--include-hints`. A dashboard link only with `--link`; that link contains
  the room key when the server doesn't sign in with GitHub, gives no room ref, or doesn't answer
  (`digest/src/net.mjs:149 postSlack`, `:169 postTelegram`, `:132 fetchDashboardLink`).
- **Your browser.** `login`, and `connect` when it signs in again, open the server's sign-in page;
  `init` and `join` open the dashboard link (by the room key where there is no ref to use) when
  run in a terminal outside CI. `--no-open` stops both (`cli/agentmash.mjs:3495 openBrowser`,
  `:1367 openInBrowser`).
- **Your `claude` command, when observing is on or a note-taker is connected.** The observing
  worker runs `claude -p` under your own sign-in and hands it what [Observing](#observing) lists.
  Nothing of this happens until you run `npx agentmash observe on`
  (`hooks/observe_worker.mjs:295 runObserver`). The meetings worker does the same with a meeting's
  note ([Meetings](#meetings), `hooks/meetings_worker.mjs:194 askModel`).
- **Granola or Wispr Flow**, and the sign-in server either names, once you connect one
  ([Meetings](#meetings)).
- **GitHub's website, for your picture.** When you are signed in, `wrapped` fetches
  `https://github.com/<your login>.png?size=136` with the user agent `agentmash-wrapped`, and
  follows GitHub's redirect (`cli/wrapped/sources/avatar.mjs:17 githubAvatar`).
- **Cursor**, only in `wrapped`, when Cursor is on the machine and you say yes to "Connect Cursor
  through your Cursor session?" (the default, and `--yes` takes it). It reads the sign-in Cursor
  keeps on this machine and sends it to `cursor.com` to fetch your usage
  (`cli/wrapped/sources/cursor.mjs:114 fetchUsage`, `:126 fetchUsage`). If that fails, in a
  terminal it opens export links on `grok.com` in your browser, one per 31 days, and reads the
  files from your Downloads folder (`:44 exportUrl`, `cli/wrapped/index.mjs:563 readCursor`).
  With `--no-open` it prints the links.
- **X, when you press to post.** The wrapped story is a file on your machine. Its button to post
  opens `x.com` with a short text and `https://agentmash.dev/wrapped`, or your phone's share sheet
  (`cli/wrapped/player.js:655 postOnX`).
- **Other programs.** `tools` runs each agent's `--version`, and `login` and `tools add copilot`
  can run VS Code's `code --add-mcp` (`cli/agent-kit.mjs:112 versionOf`,
  `cli/agents/copilot.mjs:156 connect`). `login`, `tools add`, `claude` and `codex` install
  agentmash with `claude plugin`, `codex plugin`, `gemini extensions install`, `copilot plugin
  install` or `agy plugin install`, each from a folder on your machine
  (`cli/plugins/claude-code/install.mjs:138 installPlugin`, `cli/codex/install.mjs:269 pieces`,
  `cli/agents/gemini.mjs:440 connect`, `cli/agents/copilot.mjs:113 installCommands`,
  `cli/agents/antigravity.mjs:397 connect`). If you already added a marketplace named `agentmash`
  from GitHub to Claude Code, `claude` is asked to update it, which fetches from GitHub
  (`cli/plugins/claude-code/install.mjs:145 installPlugin`, `:159 installPlugin`). What those
  programs send is theirs.
- **Your git remote, in a partial clone.** The hooks and the MCP server run your own `git` in the
  checkout. In a partial clone (`--filter=tree:0`, say), git fetches objects it lacks from the
  checkout's remote, with your git setup, when a command needs them. The branch check at prompts
  can need them (`hooks/lib.mjs:8952 landedFiles`, `:8977 landedAt`, `:9125 ownerMergeCheck`,
  `:9176 mergedCheck`). So can a commit a room's answer names that the checkout lacks, when it
  is looked for in your history: before an edit, at a turn's end, at the prompt heads-up and in
  the MCP server's activity and collision tools (`hooks/lib.mjs:8082 inHistory`;
  `hooks/pre_tool_use.mjs:654 historyOf`, `hooks/stop.mjs:187 overlapNote`,
  `hooks/prompt_note.mjs:68 unmergedLines`, `hooks/mcp_server.mjs:423 historyOf`). These commands
  get none of your `GIT_*` variables but `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`,
  `GIT_CONFIG_NOSYSTEM` and any `GIT_TEST_*`, so `GIT_NO_LAZY_FETCH=1` doesn't reach them
  (`hooks/lib.mjs:8002 gitIn`).

## Telemetry: one count, for wrapped

**On by default:** when `npx agentmash wrapped` has made your story, it sends one request,
`POST /api/wrapped/run`, so we know how many people run it (`cli/wrapped/ping.mjs:58 sendRun`,
`cli/wrapped/index.mjs:232 run`). It goes to `AGENTMASH_SERVER`, else the server this machine is
signed in to, else `https://agentmash.dev`. The body is `{"v":1,"id":...,"version":...,"agents":...}`:
a random 32-character id, the package version, and how many agents the story counts (0 to 20).
No sign-in goes with it. The id is made on the first run and kept in `~/.agentmash/wrapped/id`
(`cli/wrapped/ping.mjs:40 machineId`). Nothing is sent with `--json` or `--sample`, or when no story was made.
`AGENTMASH_TELEMETRY=0` or `DO_NOT_TRACK=1` (also `true` or `yes`) turns it off
(`cli/wrapped/ping.mjs:20 telemetryOff`).

There is no other analytics, crash reporting or usage ping in the client, and the package has
no runtime dependencies. A report that fails is written to a local log,
`~/.agentmash/log/reports.jsonl`, which `doctor` reads on your machine
(`hooks/lib.mjs:5030 logReportFailure`), and may be kept to send again
([Reports kept for later](#reports-kept-for-later)). The version information the client's own
requests carry is the `x-agentmash-hooks` header and the version in that count.

## What stays on your machine

- The words of your prompts, unless you turned observing on.
- File contents, beyond the identifier names above, unless your room streams diffs and you let it,
  or you share a file (`context share`, or your agent's `share_context`) and say yes.
- The agent's replies and transcript, unless you turned observing on.
- `~/.agentmash/checkout-key`, `rooms.json` (a cache of room lookups), `told.json`, the
  failed-report log, `health/` (the count of unanswered checks) and each agent adapter's small
  state files. Of `outbox/`, a kept report leaves as the report it was; of `observe/`, only what
  [Observing](#observing) lists. Of `user.json`, the token leaves
  only as the headers above and the GitHub login only as your developer name; of
  `credentials.json`, only a room's developer token, as `x-agentmash-token`.
- Per-session scratch files under your temp folder, in `agentmash/`, and the list of reported
  commits in your checkout's `.git/`.
- Host names and folder paths, except as the keyed hash in `checkout_id`.
- Your note-taker sign-ins and your meeting notes. The sign-ins go only to the note-taker, the
  notes only to the model ([Meetings](#meetings)). Only what you say yes to goes to your team.
- What `wrapped` counts: your agents' histories are read here, as are the words of your prompts if
  you ask for them. So are the token counts the hooks keep in `~/.agentmash/usage.jsonl`, and the
  story it writes. None of that is sent to us; the count above has only what it lists.
- The room window's notes of what a hook warned about, in `~/.agentmash/room/`.
