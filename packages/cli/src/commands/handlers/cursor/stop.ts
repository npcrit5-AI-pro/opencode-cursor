import { Effect } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";

export default Runtime.handler(Commands.commands.cursor.commands.stop, (input) =>
  Effect.gen(function* () {
    const record = yield* Effect.promise(() => store.get(input.id));
    if (!record) return yield* reportError(`Unknown Cursor agent: ${input.id}`);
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
      yield* Effect.promise(() => store.upsert({ ...record, status: "CANCELLED" }));
      yield* out(`Local agent ${record.id} stopped. Its edits remain in ${record.path}.`);
      return;
    }
    const { apiKey } = yield* resolveKey();
    const client = new CursorClient({ apiKey });
    if (record.runID) {
      yield* Effect.promise(() => client.cancelRun(record.agentID ?? record.id, record.runID as string)).pipe(
        Effect.mapError((error) => new Error(errorMessage(error))),
      );
    }
    yield* Effect.promise(() => store.upsert({ ...record, status: "CANCELLED" }));
    yield* out(`Remote agent ${record.id} cancelled.`);
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);
