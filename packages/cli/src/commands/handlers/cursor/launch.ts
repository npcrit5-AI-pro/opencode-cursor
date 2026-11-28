import { Effect, Option } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { describeRemoteAgent, launchRemoteAgent } from "@opencode/cursor/remote";
import { getBranch, getRepoUrl } from "@opencode/cursor/git";
import { isAgentCliAvailable, launchLocalAgent } from "@opencode/cursor/local";
import { resolveLaunchModel } from "@opencode/cursor/config";
import { formatRemoteDetail } from "@opencode/cursor/display";

export default Runtime.handler(Commands.commands.cursor.commands.launch, (input) =>
  Effect.gen(function* () {
    const prompt = input.prompt.join(" ").trim();
    if (!prompt) return yield* reportError('Provide a prompt: opencode cursor launch "<prompt>" [--remote]');
    const model = yield* Effect.promise(() => resolveLaunchModel(Option.getOrUndefined(input.model)));
    const cwd = process.cwd();
    if (!input.remote) {
      if (!(yield* Effect.promise(() => isAgentCliAvailable()))) {
        return yield* reportError(
          "Local mode needs the Cursor CLI (`agent`), which was not found. Install it (curl https://cursor.com/install -fsS | bash) or re-run with --remote.",
        );
      }
      const handle = yield* Effect.promise(() =>
        launchLocalAgent({ prompt, cwd, model, force: input.force }),
      ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
      const record = yield* Effect.promise(() =>
        store.upsert({ ...handle.record, sessionID: handle.sessionID() }),
      ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
      if (input.wait) {
        const text = yield* Effect.promise(() => handle.done).pipe(
          Effect.mapError((error) => new Error(errorMessage(error))),
        );
        yield* Effect.promise(() =>
          store.upsert({
            ...record,
            sessionID: handle.sessionID() ?? record.sessionID,
            status: "FINISHED",
            lastResult: text.slice(0, 4000),
          }),
        );
        yield* out(`Local agent ${record.id} finished in ${cwd}.`);
        yield* out(text.slice(0, 2000));
        return;
      }
      void handle.done.then(
        async (text) => {
          await store.upsert({
            ...record,
            sessionID: handle.sessionID() ?? record.sessionID,
            status: "FINISHED",
            lastResult: text.slice(0, 4000),
          });
        },
        async (error: unknown) => {
          await store.upsert({
            ...record,
            sessionID: handle.sessionID() ?? record.sessionID,
            status: "ERROR",
            lastResult: String((error as Error)?.message ?? error).slice(0, 2000),
          });
        },
      );
      yield* out(`Launched local Cursor agent ${record.id} (RUNNING).`);
      yield* out(`Working directory: ${cwd} (edits appear here live).`);
      yield* out(
        `Follow up: opencode cursor followup ${record.id} "<message>" — status: opencode cursor status ${record.id}`,
      );
      return;
    }
    const { apiKey } = yield* resolveKey();
    const client = new CursorClient({ apiKey });
    const repo = Option.getOrUndefined(input.repo) ?? (yield* Effect.promise(() => getRepoUrl(cwd)));
    if (!repo) {
      return yield* reportError("Remote mode needs a repository URL; no git origin found. Pass --repo explicitly.");
    }
    const ref = Option.getOrUndefined(input.ref) ?? (yield* Effect.promise(() => getBranch(cwd)));
    const { agent, run } = yield* Effect.promise(() =>
      launchRemoteAgent(client, {
        prompt,
        repos: [{ url: repo, ...(ref ? { startingRef: ref } : {}) }],
        model,
        autoCreatePR: input.autoPr,
        wait: input.wait,
        timeoutMs: input.timeout * 1000,
      }),
    ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
    const now = new Date().toISOString();
    yield* Effect.promise(() =>
      store.upsert({
        id: agent.id,
        mode: "remote",
        path: cwd,
        prompt,
        status: run.status,
        createdAt: now,
        updatedAt: now,
        agentID: agent.id,
        runID: run.id,
        url: agent.url,
        model,
        branch: run.git?.branches[0]?.branch,
        prUrl: run.git?.branches[0]?.prUrl,
        lastResult: run.result,
      }),
    );
    yield* out(`Launched remote Cursor agent ${agent.id} (run ${run.status}).`);
    yield* out(`URL: ${agent.url}`);
    if (input.wait) {
      const display = yield* Effect.promise(() => describeRemoteAgent(client, agent.id)).pipe(
        Effect.mapError((error) => new Error(errorMessage(error))),
      );
      yield* out(formatRemoteDetail(display));
    } else {
      yield* out(`Status: opencode cursor status ${agent.id} — pull when done: opencode cursor pull ${agent.id}`);
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);
