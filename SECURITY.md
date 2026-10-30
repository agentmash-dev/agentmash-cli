# Security

## Reporting a vulnerability

Email [hello@agentmash.dev](mailto:hello@agentmash.dev) with the subject `security`. Please
don't open a public issue for it.

Include:

- what you found, and what someone could do with it
- where: the component (`cli/`, `hooks/`, `mcp/`, ...) and the version of the npm package
  or the commit
- the steps to reproduce it, or a proof of concept
- whether anyone else knows, and any date you plan to publish

We answer within 3 days. We fix what we confirm ourselves, tell you when the fix ships, and
credit you in the release notes if you want.

We don't run a bug bounty and don't pay for reports.

## Rules for testing

- Test against your own rooms. A room on agentmash.dev is free for 2 developers, and the
  test suites run every client against a local mock server.
- Don't read, change or delete data in rooms that aren't yours, and don't use keys or tokens
  you find that belong to someone else.
- Don't attack agentmash.dev's infrastructure: no denial of service, no load or volume
  testing, no scanning of our hosts, no social engineering of our team or users.

Good-faith research that follows these rules is welcome.

## Supported versions

Fixes go into the latest release of the npm package `agentmash` and the `main` branch of this
repository. agentmash.dev runs the latest server.

## How keys work

A room has a key, `mash_...`. `npx agentmash init` and `npx agentmash join` write it into
`.claude/agentmash/config.json`, and that file is meant to be committed, so teammates get the
room with a `git pull`. This is by design (see [cli/README.md](cli/README.md)).

- The room key is a shared secret for the room. Whoever holds it can report to the room, read
  it, and administer it: change its settings, rotate the key, purge its data or delete it.
- So treat read access to the repository as access to the room. Anyone who can clone the repo
  can use the room.
- `init`, `join` and `rotate` won't commit a key to a repository GitHub says is public, unless
  you pass `--allow-public-key`.
- `npx agentmash rotate` makes a new key. The old one keeps working for a grace period (3 days
  by default, `--grace-minutes` to change it), and `npx agentmash revoke` ends it at once.
- With GitHub sign-in, `npx agentmash secure sign-in` makes the room open only to
  its key together with the sign-in of someone who can push to the repository. A copy of the
  key in a fork or a CI log then opens nothing on its own.

## Which rooms your machine reports to

A committed key decides where the repository's own install reports: the Claude Code hooks and
MCP server that `init` commits, which run only where the repository puts them. It doesn't decide
where your machine's own hooks go. The hooks `npx agentmash login` installs for every agent and
the MCP server it registers report to a room a checkout names, in `config.json`, a `.env` or the
environment, only once this machine joined that room with `npx agentmash init`, `join` or
`trust`.

- The rooms this machine joined are kept in `~/.agentmash/trusted.json`, under a hash of the
  server and the key, so no key is written there. Nothing in a repository or the environment adds
  one, and an `AGENTMASH_HOME` inside the checkout turns these hooks off there.
- A room this machine hasn't joined gets no request at all, so a repository you clone can't pick
  the server your prompts, file paths or branch go to. The session says so in one line, with the
  command to run if it is your team's room: `npx agentmash join`.
- The git post-commit client keeps the same rule, but its worker is the copy the repository
  committed, `.claude/agentmash/git_post_commit.mjs`, as the Claude Code hooks are: install it
  (`git-hook install`, or `join`) only in a repository you trust.
- With no room joined, a signed-in machine asks the server it signed in to which room the
  checkout's GitHub repository is connected to, and reports there by the room's ref.
- No request to an agentmash server follows a redirect, and `init`, `join`, `trust` and `doctor`
  warn about a room on plain `http://` that isn't this machine.
- The first time a room asks for your edit text, you're told, once per machine and room, and
  `AGENTMASH_DIFFS=0` keeps it home whatever the room says.

Before 0.14.0, a committed `config.json` or a `.env` also picked the server for these hooks.
`npx agentmash@latest login` installs the current ones.

Other credentials:

- `npx agentmash login` keeps the machine's sign-in in `~/.agentmash/user.json`, with file
  mode 0600. It goes only to the server you signed in to. No GitHub token is kept on the
  machine.
- Personal API tokens from `npx agentmash token create` are printed once and never stored by
  the CLI.

Every credential travels as a header, so a server anyone reaches over a network belongs behind
HTTPS. What the client sends, and where, is in [WIRE.md](WIRE.md).
