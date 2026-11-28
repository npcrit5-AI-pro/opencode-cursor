/**
 * Built-in `opencode.cursor` plugin.
 *
 * Registers:
 * - the `cursor` integration (API-key + env auth methods) so
 *   `opencode auth login` / `auth list` show Cursor connection state,
 * - five agent tools (`cursor_launch_agent`, `cursor_list_agents`,
 *   `cursor_agent_status`, `cursor_followup`, `cursor_stop`) so the
 *   local opencode agent can delegate to Cursor-backed agents,
 * - the `/cursor` slash command routing to those tools.
 *
 * Default mode is LOCAL: the launched agent runs Cursor's own `agent`
 * CLI headlessly in the session's working directory and edits appear
 * live. `mode: "remote"` (or `--remote` on the CLI) uses the Cursor
 * Cloud Agents API instead.
 *
 * Key resolution in-process: `CURSOR_API_KEY`, then the key file
 * written by `opencode cursor connect`. The CLI additionally reads
 * opencode's credential store. The key is never printed or logged.
 */
import { ToolFailure } from "@opencode/ai/effect";
import { define, type Context } from "@opencode/plugin/effect/plugin";
import { Effect, Schema } from "effect";
import { CURSOR_API_KEY_ENV, CURSOR_INTEGRATION_ID, readKeyFile } from "./auth.js";
import { CursorApiError, CursorClient } from "./api.js";
import { describeRemoteAgent, launchRemoteAgent } from "./remote.js";
import { getBranch, getRepoUrl } from "./git.js";
import {
  followupLocalArgs,
  agentSpawnTarget,
  isAgentCliAvailable,
  launchLocalAgent,
  refreshLocalRecord,
  type LocalLaunchHandle,
} from "./local.js";
import { AgentStore, type AgentRecord } from "./store.js";
import { formatAgentTable, formatLocalDetail, formatRemoteDetail, cursorCommandInstruction } from "./display.js";
import { resolveLaunchModel, resolveLaunchMode } from "./config.js";
import type { Session } from "@opencode/schema/session";

const ModeInput = Schema.Literals(["local", "remote"]);

const LaunchInput = Schema.Struct({
  prompt: Schema.String.annotate({ description: "Task prompt for the Cursor-backed agent." }),
  mode: Schema.optional(ModeInput).annotate({
    description:
      'Execution mode. "local" (default) runs the Cursor CLI in the working directory so edits appear live; "remote" launches a hosted Cloud Agent.',
  }),
  model: Schema.optional(Schema.String).annotate({
    description: "Model override (local: cursor-agent model; remote: Cloud Agents model id).",
  }),
  ref: Schema.optional(Schema.String).annotate({
    description: "Remote only: starting branch/SHA (defaults to the current git branch).",
  }),
  repo: Schema.optional(Schema.String).annotate({
    description: "Remote only: repository URL (defaults to the git origin remote).",
  }),
  autoPR: Schema.optional(Schema.Boolean).annotate({
    description: "Remote only: open a pull request when the run finishes.",
  }),
  force: Schema.optional(Schema.Boolean).annotate({
    description: "Local only: allow the agent every action without approval.",
  }),
});

const IDInput = (description: string) =>
  Schema.Struct({
    id: Schema.String.annotate({ description }),
  });

const FollowupInput = Schema.Struct({
  id: Schema.String.annotate({
    description: "Agent id returned by cursor_launch_agent (local-… or bc-…).",
  }),
  message: Schema.String.annotate({ description: "Follow-up prompt to send." }),
});

const Output = Schema.Struct({
  id: Schema.String,
  mode: Schema.String,
  status: Schema.String,
  detail: Schema.String,
});

const ListOutput = Schema.Struct({
  agents: Schema.String,
});

const failure = (message: string, error?: unknown) =>
  new ToolFailure({ message, error });

/** Runs a fallible promise thunk, mapping rejections to ToolFailure (never defects). */
const attempt = <A>(thunk: () => Promise<A>): Effect.Effect<A, ToolFailure> =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) => failure(error instanceof Error ? error.message : String(error)),
  });


async function resolveKey(): Promise<{ apiKey: string; source: string } | undefined> {
  if (process.env[CURSOR_API_KEY_ENV]) return { apiKey: process.env[CURSOR_API_KEY_ENV], source: "environment" };
  const file = await readKeyFile();
  if (file) return { apiKey: file, source: "file" };
  return undefined;
}

function sessionDirectory(ctx: Context, sessionID: Session.ID): Effect.Effect<string> {
  return Effect.gen(function* () {
    const session = yield* ctx.session.get({ sessionID }).pipe(Effect.orElseSucceed(() => undefined));
    const directory = (session as { directory?: string } | undefined)?.directory;
    if (directory) return directory;
    return ctx.location.project.directory || process.cwd();
  }).pipe(Effect.catch(() => Effect.succeed(ctx.location.project.directory || process.cwd())));
}

export const Plugin = define({
  id: "opencode.cursor",
  effect: Effect.fn("CursorPlugin")(function* (ctx: Context) {
    yield* ctx.integration.transform((editor) => {
      editor.method.update({
        integrationID: CURSOR_INTEGRATION_ID,
        method: { type: "key", label: "Cursor API key (cursor.com dashboard → Integrations / API keys)" },
      });
      editor.method.update({
        integrationID: CURSOR_INTEGRATION_ID,
        method: { type: "env", names: [CURSOR_API_KEY_ENV] },
      });
    });

    const store = new AgentStore();

    const requireKey = Effect.fn("Cursor.requireKey")(function* () {
      const resolved = yield* attempt(() => resolveKey());
      if (!resolved) {
        return yield* new ToolFailure({
          message: `Cursor is not connected. Set ${CURSOR_API_KEY_ENV} or run \`opencode cursor connect\` first.`,
        });
      }
      return resolved;
    });

    const trackLocalCompletion = (handle: LocalLaunchHandle, record: AgentRecord) => {
      void handle.done.then(
        async (text) => {
          await store.upsert({
            ...record,
            sessionID: handle.sessionID() ?? record.sessionID,
            status: "FINISHED",
            lastResult: text.slice(0, 4000),
          });
        },
        async (error: Error) => {
          await store.upsert({
            ...record,
            sessionID: handle.sessionID() ?? record.sessionID,
            status: "ERROR",
            lastResult: String(error?.message ?? error).slice(0, 2000),
          });
        },
      );
    };

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: "cursor_launch_agent",
          description:
            "Launch a Cursor-backed coding agent. LOCAL mode (default) runs Cursor's agent CLI headlessly in the session working directory so edits appear live. REMOTE mode launches a hosted Cursor Cloud Agent on the repo's git remote. Returns the agent id, mode, status and URL — poll progress with cursor_agent_status.",
          input: LaunchInput,
          output: Output,
          options: { namespace: "cursor" },
          execute: (input, context) =>
            Effect.gen(function* () {
              const cwd = yield* sessionDirectory(ctx, context.sessionID);
              const mode = input.mode ?? (yield* attempt(() => resolveLaunchMode()));
              const model = yield* attempt(() => resolveLaunchModel(input.model));
              if (mode === "local") {
                if (!(yield* attempt(() => isAgentCliAvailable()))) {
                  return yield* new ToolFailure({
                    message:
                      "Local mode needs the Cursor CLI (`agent`), which was not found. Install it (curl https://cursor.com/install -fsS | bash) or use mode \"remote\".",
                  });
                }
                const handle = yield* attempt(() =>
                  launchLocalAgent({ prompt: input.prompt, cwd, model, force: input.force }),
                ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
                const record = yield* attempt(() =>
                  store.upsert({ ...handle.record, sessionID: handle.sessionID() }),
                ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
                trackLocalCompletion(handle, record);
                const detail =
                  `Launched local Cursor agent ${record.id}. ` +
                  `Working directory: ${cwd} (edits appear here live). ` +
                  `Track with cursor_agent_status { id: "${record.id}" }.`;
                const metadata = { cursorAgentID: record.id, cursorMode: mode };
                return { output: { id: record.id, mode, status: "RUNNING", detail }, content: detail, metadata };
              }
              const { apiKey } = yield* requireKey();
              const client = new CursorClient({ apiKey });
              const repo = input.repo ?? (yield* attempt(() => getRepoUrl(cwd)));
              const ref = input.ref ?? (yield* attempt(() => getBranch(cwd)));
              if (!repo) {
                return yield* new ToolFailure({
                  message:
                    "Remote mode needs a repository URL; none given and no git origin found. Pass repo explicitly.",
                });
              }
              const { agent, run } = yield* attempt(() =>
                launchRemoteAgent(client, {
                  prompt: input.prompt,
                  repos: [{ url: repo, ...(ref ? { startingRef: ref } : {}) }],
                  model,
                  autoCreatePR: input.autoPR,
                }),
              ).pipe(
                Effect.mapError((error) =>
                  failure(error instanceof CursorApiError ? `Cursor API: ${error.message}` : String(error)),
                ),
              );
              const now = new Date().toISOString();
              const record = yield* attempt(() =>
                store.upsert({
                  id: agent.id,
                  mode: "remote",
                  path: cwd,
                  prompt: input.prompt,
                  status: run.status,
                  createdAt: now,
                  updatedAt: now,
                  agentID: agent.id,
                  runID: run.id,
                  url: agent.url,
                  model,
                }),
              ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
              const detail =
                `Launched remote Cursor agent ${agent.id} (run ${run.status}). URL: ${agent.url}. ` +
                `Track with cursor_agent_status { id: "${record.id}" }.`;
              const metadata = { cursorAgentID: record.id, cursorMode: mode };
              return { output: { id: record.id, mode, status: run.status, detail }, content: detail, metadata };
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(String(error))))),
        });

        editor.add({
          name: "cursor_list_agents",
          description:
            "List Cursor-backed agents launched from opencode (local + remote), with mode, status, working path/branch and links.",
          input: Schema.Struct({}),
          output: ListOutput,
          options: { namespace: "cursor" },
          execute: () =>
            Effect.gen(function* () {
              const records = yield* attempt(() => store.list()).pipe(
                Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
              );
              const table = formatAgentTable(records);
              return { output: { agents: table }, content: table };
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(String(error))))),
        });

        editor.add({
          name: "cursor_agent_status",
          description:
            "Show live status of one Cursor-backed agent: mode, path, run state, branch and PR link (remote), log tail (local).",
          input: IDInput("Agent id returned by cursor_launch_agent."),
          output: Output,
          options: { namespace: "cursor" },
          execute: (input) =>
            Effect.gen(function* () {
              const record = yield* attempt(() => store.get(input.id)).pipe(
                Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
              );
              if (!record) return yield* new ToolFailure({ message: `Unknown Cursor agent: ${input.id}` });
              if (record.mode === "local") {
                const refreshed = yield* attempt(() => refreshLocalRecord(record)).pipe(
                  Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
                );
                const detail = formatLocalDetail(refreshed);
                return {
                  output: { id: refreshed.id, mode: refreshed.mode, status: refreshed.status, detail },
                  content: detail,
                };
              }
              const { apiKey } = yield* requireKey();
              const client = new CursorClient({ apiKey });
              const agentID = record.agentID ?? record.id;
              const display = yield* attempt(() => describeRemoteAgent(client, agentID)).pipe(
                Effect.mapError((error) =>
                  failure(error instanceof CursorApiError ? `Cursor API: ${error.message}` : String(error)),
                ),
              );
              const updated = yield* attempt(() =>
                store.upsert({
                  ...record,
                  status: display.runStatus ?? display.status,
                  branch: display.branches[0]?.branch ?? record.branch,
                  prUrl: display.branches[0]?.prUrl ?? record.prUrl,
                  url: display.url,
                  lastResult: display.result ?? record.lastResult,
                }),
              ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
              const detail = formatRemoteDetail(display);
              return {
                output: { id: updated.id, mode: updated.mode, status: updated.status, detail },
                content: detail,
              };
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(String(error))))),
        });

        editor.add({
          name: "cursor_followup",
          description:
            "Send a follow-up message to a Cursor-backed agent (local: resumes the CLI session in its directory; remote: starts a new run on the same agent).",
          input: FollowupInput,
          output: Output,
          options: { namespace: "cursor" },
          execute: (input) =>
            Effect.gen(function* () {
              const record = yield* attempt(() => store.get(input.id)).pipe(
                Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
              );
              if (!record) return yield* new ToolFailure({ message: `Unknown Cursor agent: ${input.id}` });
              if (record.mode === "local") {
                const sessionID = record.sessionID ?? (yield* attempt(() => refreshLocalRecord(record))).sessionID;
                if (!sessionID) {
                  return yield* new ToolFailure({
                    message: `Local agent ${record.id} has no CLI session yet; it may still be starting. Check status first.`,
                  });
                }
                const { spawn } = yield* attempt(() => import("node:child_process"));
                const args = followupLocalArgs(sessionID, input.message);
                const target = agentSpawnTarget();
                yield* attempt(
                  () =>
                    new Promise<void>((resolve, reject) => {
                      const child = spawn(target.command, args, {
                        cwd: record.path,
                        env: process.env,
                        shell: target.shell,
                      });
                      child.on("error", reject);
                      child.on("exit", (code) =>
                        code === 0 ? resolve() : reject(new Error(`agent follow-up exited with code ${code}`)),
                      );
                    }),
                ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
                const updated = yield* attempt(() => store.upsert({ ...record, sessionID, status: "RUNNING" })).pipe(
                  Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
                );
                const detail = `Follow-up sent to local agent ${updated.id} (edits continue in ${updated.path}).`;
                return { output: { id: updated.id, mode: "local", status: updated.status, detail }, content: detail };
              }
              const { apiKey } = yield* requireKey();
              const client = new CursorClient({ apiKey });
              const agentID = record.agentID ?? record.id;
              const created = yield* attempt(() => client.createRun(agentID, { prompt: input.message })).pipe(
                Effect.mapError((error) =>
                  failure(error instanceof CursorApiError ? `Cursor API: ${error.message}` : String(error)),
                ),
              );
              const runID = created.run?.id;
              const updated = yield* attempt(() =>
                store.upsert({ ...record, status: created.run?.status ?? "RUNNING", ...(runID ? { runID } : {}) }),
              ).pipe(Effect.mapError((error) => failure(String((error as Error)?.message ?? error))));
              const detail = `Follow-up sent to remote agent ${updated.id} (run ${runID ?? "queued"}).`;
              return { output: { id: updated.id, mode: "remote", status: updated.status, detail }, content: detail };
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(String(error))))),
        });

        editor.add({
          name: "cursor_stop",
          description:
            "Stop a Cursor-backed agent (local: kills the CLI process; remote: cancels the active run). Edits are kept.",
          input: IDInput("Agent id returned by cursor_launch_agent."),
          output: Output,
          options: { namespace: "cursor" },
          execute: (input) =>
            Effect.gen(function* () {
              const record = yield* attempt(() => store.get(input.id)).pipe(
                Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
              );
              if (!record) return yield* new ToolFailure({ message: `Unknown Cursor agent: ${input.id}` });
              if (record.mode === "local") {
                if (record.pid) {
                  yield* Effect.sync(() => {
                    try {
                      process.kill(record.pid as number);
                    } catch {
                      // Already exited.
                    }
                  });
                }
                const updated = yield* attempt(() => store.upsert({ ...record, status: "CANCELLED" })).pipe(
                  Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
                );
                const detail = `Local agent ${updated.id} stopped. Its edits remain in ${updated.path}.`;
                return { output: { id: updated.id, mode: "local", status: updated.status, detail }, content: detail };
              }
              const { apiKey } = yield* requireKey();
              const client = new CursorClient({ apiKey });
              const agentID = record.agentID ?? record.id;
              if (record.runID) {
                yield* attempt(() => client.cancelRun(agentID, record.runID as string)).pipe(
                  Effect.mapError((error) =>
                    failure(error instanceof CursorApiError ? `Cursor API: ${error.message}` : String(error)),
                  ),
                );
              }
              const updated = yield* attempt(() => store.upsert({ ...record, status: "CANCELLED" })).pipe(
                Effect.mapError((error) => failure(String((error as Error)?.message ?? error))),
              );
              const detail = `Remote agent ${updated.id} cancelled.${record.runID ? "" : " (no active run tracked)"}`;
              return { output: { id: updated.id, mode: "remote", status: updated.status, detail }, content: detail };
            }).pipe(Effect.mapError((error) => (error instanceof ToolFailure ? error : failure(String(error))))),
        });
      })
      .pipe(Effect.orDie);

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "cursor",
        description:
          "Cursor agents: bare `/cursor` opens the interactive menu in the TUI; typed subcommands also work: `/cursor launch <prompt> [--model <id>] [--remote]`, `/cursor list`, `/cursor status <id>`, `/cursor followup <id> <message>`, `/cursor stop <id>`, `/cursor pull <id>`. Local mode (default) edits this directory live; --remote uses hosted Cloud Agents.",
        execute: (input) =>
          Effect.gen(function* () {
            const text = input.prompt.text.replace(/^\/cursor\s*/, "").trim();
            yield* ctx.session
              .prompt({
                ...input.prompt,
                sessionID: input.sessionID,
                text: cursorCommandInstruction(text),
                delivery: input.delivery,
              })
              .pipe(Effect.asVoid);
          }),
      });
    });
  }),
});

