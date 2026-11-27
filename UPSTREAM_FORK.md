# opencode-cursor — upstream fork point

Fork repository: https://github.com/npcrit5-AI-pro/opencode-cursor

This fork ("opencode-cursor") is built on the real open-source
[opencode](https://github.com/sst/opencode) codebase (MIT licensed;
TypeScript/Bun, terminal UI). It is **not** a lookalike: the upstream
source is vendored into this repo (see the `Vendor upstream opencode`
commit), with Cursor integration added in a separate, minimally
invasive layer.

## Upstream snapshot

- Upstream repository: https://github.com/sst/opencode
  (also published as `anomalyco/opencode`)
- Forked from branch: `dev`
- Forked at commit: `e445d5238fae0bee7e129a57d0fd5b0a52d28e7f`
- Fork date (UTC): 2026-11-27
- Upstream `LICENSE` (MIT) is kept unchanged at the repo root.
- Upstream remote `upstream` is retained in git config so future
  upstream merges are feasible:
  `git fetch upstream dev && git merge upstream/dev`
  (Cursor code lives in `packages/cursor/`; core touches are limited
  to the files listed below, so merges should stay small).

## Cursor API snapshot used

- Cursor Cloud Agents API v1 (public beta):
  https://cursor.com/docs/cloud-agent/api/endpoints
  Researched 2026-11-27. Endpoints used by `packages/cursor/src/api.ts`:
  `POST /v1/agents`, `GET /v1/agents`, `GET /v1/agents/{id}`,
  `POST /v1/agents/{id}/runs` (follow-up / steer),
  `GET /v1/agents/{id}/runs`, `GET /v1/agents/{id}/runs/{runId}`,
  `POST /v1/agents/{id}/runs/{runId}/cancel`.
  Auth: API key from cursor.com dashboard → Integrations/API keys,
  sent as Basic (`base64(key + ":")`, per docs curl style) or Bearer.
- Local execution mechanism (default mode): Cursor CLI print mode,
  https://cursor.com/docs/cli/headless —
  `agent -p --output-format stream-json "<prompt>"` runs in the working
  directory, edits files live, `--force` bypasses approvals,
  `--resume <sessionId>` continues a session.
- Self-hosted alternative (documented, not the default): My Machines /
  Team Pools (`agent worker start`, `agent worker --pool start`) run
  Cloud Agent tool calls on your own hardware while the agent loop stays
  in Cursor's cloud. Remote launches accept an `env` target
  (`{type:"machine"|"pool", name}`) for this; see README.

## What the fork adds (vs upstream)

New, self-contained module (no upstream files copied into it):

- `packages/cursor/` — API client (`api.ts`), key resolution
  (`auth.ts`), local `agent -p` runner (`local.ts`), remote
  orchestration (`remote.ts`), agent record store (`store.ts`), git
  helpers (`git.ts`), pull/sync (`sync.ts`), display text
  (`display.ts`), and the built-in opencode plugin (`plugin.ts`)
  registering the `cursor` auth integration, five agent tools, and the
  `/cursor` slash command.

Minimal touches to upstream files (kept small for future merges):

- `packages/cli/src/commands/commands.ts` — new `cursor` command
  subtree (connect/launch/list/status/followup/stop/logs/pull).
- `packages/cli/src/commands/handlers/cursor/*.ts` — eight handlers.
- `packages/cli/src/index.ts` — handler registration.
- `packages/cli/package.json`, `packages/core/package.json` —
  `@opencode/cursor: workspace:*` dependency.
- `packages/core/src/plugin/internal.ts` — registers `CursorPlugin`
  as a built-in plugin (2 lines).

## Verification notes

- `packages/cursor`: `bun test` (33 tests, mocked HTTP/spawn/git) and
  `tsc --noEmit` pass.
- `packages/cli`: `tsc -b` (covers cli+core+cursor) passes;
  `opencode cursor --help` and every subcommand `--help` work.
- Remote mode verified end-to-end against a mock Cloud Agents API
  server plus real local git repos (launch → status → followup →
  stop → pull/merge). No live Cursor API calls were made from the
  build VM (no real API key available there).
- Local mode verified with a stubbed `agent` CLI binary
  (launch --wait, list, status, followup, stop, pull-no-op).
- OpenCode's own provider/model system is untouched: all pre-existing
  providers and local editing of the working directory work exactly as
  upstream.
- Cursor-hosted models as an opencode provider: intentionally NOT
  implemented — Cursor exposes no public chat-completions-style LLM
  API for third-party clients (`GET /v1/models` only lists models for
  Cloud Agent runs, which `launch --model` passes through).
