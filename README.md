# opencode-cursor — https://github.com/npcrit5-AI-pro/opencode-cursor

A fork of the open-source [opencode](https://github.com/sst/opencode) AI coding agent
(MIT, TypeScript/Bun, terminal UI) with **Cursor** wired in: connect a Cursor API key,
then delegate work to Cursor-backed agents — either running **locally in your working
directory** (default, edits appear live) or as hosted **Cursor Cloud Agents** (`--remote`).
The binary/command stays `opencode` (alias `occ` is not required).

Upstream: `sst/opencode`, branch `dev`, commit `e445d5238fae0bee7e129a57d0fd5b0a52d28e7f`
(2026-11-27). Upstream `LICENSE` is unchanged; see [UPSTREAM_FORK.md](./UPSTREAM_FORK.md)
for the fork point, the Cursor API snapshot used, and merge notes.

## Install / build from source

Prerequisites: [Bun](https://bun.sh) ≥ 1.4 (`curl https://bun.sh/install -fsS | bash`),
git, and (for local mode) the [Cursor CLI](https://cursor.com/docs/cli/headless)
(`curl https://cursor.com/install -fsS | bash`, binary name `agent`).

```bash
git clone https://github.com/npcrit5-AI-pro/opencode-cursor.git && cd opencode-cursor
bun install
# typecheck (upstream commands; scoped to what the fork touches)
bun run --cwd packages/cursor typecheck
bun run --cwd packages/cli typecheck:tsc
# tests for the Cursor integration (mocked HTTP/process/git, no key needed)
bun run --cwd packages/cursor test
# build the standalone binary (upstream build; runs from any directory)
bun run --cwd packages/cli build
./packages/cli/dist/opencode cursor --help
```

> Running from source (`bun packages/cli/src/index.ts …`) only resolves the UI's
> JSX runtime when your shell's working directory is inside the repo (upstream
> quirk: the Solid `jsxImportSource` comes from the package tsconfig). From outside
> the repo, either use the built binary or pass
> `bun --tsconfig-override <repo>/packages/cli/tsconfig.json …`.

## Connecting your Cursor API key

Get a key at cursor.com dashboard → Integrations / API keys.

```bash
# 1) environment variable (preferred for headless use; always wins)
export CURSOR_API_KEY=your_key_here

# 2) interactive connect flow (stores the key 0600 in opencode's data dir
#    and mirrors it into opencode's credential store so `auth list` shows it)
opencode cursor connect
echo "$CURSOR_API_KEY" | opencode cursor connect   # via stdin
opencode cursor connect --key "$CURSOR_API_KEY" --verify  # verify against the API

# 3) or use opencode's own auth flow (the fork registers a `cursor` integration
#    with API-key + env methods, so this just works)
opencode auth login            # pick `cursor`
opencode auth list              # shows cursor + source (stored/environment)
```

Status indicator (never prints the key — only where it came from):

```bash
opencode cursor status
# Cursor: connected (key from environment)
# Local runner: available (`agent` CLI found; local mode edits this directory live)
# 3 tracked agent(s), 1 running.
```

## Local vs remote mode

- **Local (default).** `cursor launch` shells out to Cursor's own `agent -p`
  headlessly **in the session's working directory** (the repo where opencode runs),
  so the agent's edits appear live. No git remote or branch needed. Requires the
  `agent` CLI + a key (`CURSOR_API_KEY` or `agent login`).
- **Remote (`--remote`).** Launches a hosted agent via Cursor's Cloud Agents API
  (`POST /v1/agents`) on your git origin remote + current branch (override with
  `--repo`/`--ref`), shows its web URL, and later merges its branch back with
  `cursor pull`. If you run a self-hosted worker (`agent worker start` /
  `agent worker --pool start`), the API client's `env: {type:"machine"|"pool"}`
  target (see `packages/cursor/src/api.ts`) routes tool execution to your hardware
  while the agent loop stays in Cursor's cloud.
- Local agents are tracked with `local-…` ids plus the CLI `session_id`
  (`agent --resume <session> -p …` continues them); remote agents keep their
  `bc-…` ids, run ids, branch and PR links.

## CLI commands (`opencode cursor …`)

```bash
# Launch locally (default) — edits ./ live; --wait blocks until done
opencode cursor launch "Refactor the auth module" --model "composer-2" --force --wait
# Launch hosted on GitHub remote/branch; print URL; poll with status
opencode cursor launch --remote "Add dark mode" --ref main --auto-pr
opencode cursor launch --remote "Fix flaky test" --repo https://github.com/acme/repo --wait --timeout 900

opencode cursor list                 # local records table (MODE / STATUS / PATH / LINK)
opencode cursor list --watch         # live-refreshing view (also a simple TUI-friendly panel)
opencode cursor list --remote        # live agents from the Cloud Agents API

opencode cursor status               # connection + runner indicator, counts
opencode cursor status local-abc123  # local: path, CLI session, log tail, result
opencode cursor status bc-XYZ        # remote: run state, branch, PR link, result

opencode cursor followup bc-XYZ "Also add troubleshooting docs"
opencode cursor followup local-abc123 "Also cover the error path"
opencode cursor stop bc-XYZ          # cancels the active run (local: kills the CLI)
opencode cursor logs bc-XYZ          # latest run result + branches
opencode cursor logs local-abc123 --lines 100

# Bring a remote agent's branch into this repo (refuses dirty trees unless --force)
opencode cursor pull bc-XYZ                  # fetch + merge origin/<branch>
opencode cursor pull bc-XYZ --checkout       # fetch + checkout <branch> instead
```

Every subcommand has `--help`. Keys are never printed by any command.

## Using /cursor

Type `/cursor` in the TUI and a menu opens — no subcommands to memorize:

- New agent — type a prompt; runs locally in the current folder by default
  (edits appear live) or hosted on Cursor Cloud with the cloud toggle.
  Output streams in the session.
- Pick model — choose the default Cursor model remembered for new agents
  (recently used ids plus a fallback list; custom ids allowed).
- My agents — running and recent agents; open one to see its stored output,
  then send a follow-up, stop it, pull its branch, or open it in a browser.
- Ask a question — one-off answer from a Cursor agent; changes nothing.
- Connect Cursor account — guided key entry if not connected; the top of
  the menu shows the connection status and the default model.

Typed subcommands still work for power users
(`/cursor launch <prompt> [--model <id>] [--remote]`, `/cursor list`,
`/cursor status <id>`, `/cursor followup <id> <message>`, `/cursor stop <id>`,
`/cursor pull <id>`), as do the `opencode cursor …` CLI commands.
Keys are never printed — only where they came from.

The local opencode agent itself can call five tools (registered by the built-in
`opencode.cursor` plugin): `cursor_launch_agent`, `cursor_list_agents`,
`cursor_agent_status`, `cursor_followup`, `cursor_stop` — so you can say
*"delegate this to a Cursor cloud agent"* and it will launch one, then report
the URL, status, branch and PR link. Tool inputs take `mode: "local" | "remote"`.

## Cursor-hosted models as a provider?

Skipped on purpose: Cursor publishes no public chat-completions-style LLM API
for third-party clients. `GET /v1/models` only lists models for Cloud Agent
runs — `cursor launch --model <id>` passes a model through to those runs.
All existing opencode providers keep working untouched.

## Layout & tests

- `packages/cursor/src/` — `api.ts` (Cloud Agents client), `local.ts` (CLI runner),
  `remote.ts` (cloud orchestration), `auth.ts` (key resolution), `store.ts` (records),
  `git.ts`, `sync.ts` (pull), `display.ts`, `plugin.ts` (integration + tools + `/cursor`).
- `packages/cursor/test/` — `bun test` (33 tests): API client over mocked HTTP
  (request shapes, auth headers, error codes), key precedence, git parsing,
  store, local runner with a stubbed `agent` binary, pull guards, remote polling.
- Touches to upstream are confined to the CLI `cursor` subtree, eight handlers,
  the plugin registration line, and workspace deps — see
  [UPSTREAM_FORK.md](./UPSTREAM_FORK.md). All other opencode behavior
  (providers, local editing, TUI) is exactly upstream.
