import { Effect } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { refreshLocalRecord } from "@opencode/cursor/local";

export default Runtime.handler(Commands.commands.cursor.commands.followup, (input) =>
  Effect.gen(function* () {
    const message = input.message.join(" ").trim();
    if (!message) return yield* reportError('Provide a message: opencode cursor followup <id> "<message>"');
    const record = yield* Effect.promise(() => store.get(input.id));
    if (!record) return yield* reportError(`Unknown Cursor agent: ${input.id}`);
    if (record.mode === "local") {
      const refreshed = yield* Effect.promise(() => refreshLocalRecord(record));
      const sessionID = refreshed.sessionID;
      if (!sessionID) {
        return yield* reportError(`Local agent ${record.id} has no CLI session yet; check status first.`);
      }
      const { spawn } = yield* Effect.promise(() => import("node:child_process"));
      const { followupLocalArgs } = yield* Effect.promise(() => import("@opencode/cursor/local"));
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) => {
            const child = spawn("agent", followupLocalArgs(sessionID, message), {
              cwd: record.path,
              env: process.env,
            });
            child.on("error", reject);
            child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`agent exited with code ${code}`))));
          }),
      ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
      yield* Effect.promise(() => store.upsert({ ...refreshed, status: "RUNNING" }));
      yield* out(`Follow-up sent to local agent ${record.id} (edits continue in ${record.path}).`);
      return;
    }
    const { apiKey } = yield* resolveKey();
    const client = new CursorClient({ apiKey });
    const created = yield* Effect.promise(() => client.createRun(record.agentID ?? record.id, { prompt: message })).pipe(
      Effect.mapError((error) => new Error(errorMessage(error))),
    );
    yield* Effect.promise(() =>
      store.upsert({
        ...record,
        status: created.run?.status ?? "RUNNING",
        ...(created.run?.id ? { runID: created.run.id } : {}),
      }),
    );
    yield* out(`Follow-up sent to remote agent ${record.id} (run ${created.run?.id ?? "queued"}).`);
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);
