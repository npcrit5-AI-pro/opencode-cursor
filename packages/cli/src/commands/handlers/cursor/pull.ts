import { Effect } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { describeRemoteAgent } from "@opencode/cursor/remote";
import { pullRemoteRecord } from "@opencode/cursor/sync";

export default Runtime.handler(Commands.commands.cursor.commands.pull, (input) =>
  Effect.gen(function* () {
    const record = yield* Effect.promise(() => store.get(input.id));
    if (!record) return yield* reportError(`Unknown Cursor agent: ${input.id}`);
    if (record.mode === "local") {
      yield* out(`Agent ${record.id} is local; its edits are already in ${record.path}. Nothing to pull.`);
      return;
    }
    let branch = record.branch;
    if (!branch) {
      const { apiKey } = yield* resolveKey();
      const client = new CursorClient({ apiKey });
      const display = yield* Effect.promise(() => describeRemoteAgent(client, record.agentID ?? record.id)).pipe(
        Effect.mapError((error) => new Error(errorMessage(error))),
      );
      branch = display.branches[0]?.branch;
      yield* Effect.promise(() =>
        store.upsert({
          ...record,
          branch: branch ?? record.branch,
          prUrl: display.branches[0]?.prUrl ?? record.prUrl,
        }),
      );
    }
    if (!branch) return yield* reportError(`Agent ${record.id} has not pushed a branch yet; check status first.`);
    const refreshed = (yield* Effect.promise(() => store.get(record.id))) ?? record;
    const message = yield* Effect.promise(() =>
      pullRemoteRecord(refreshed, {
        strategy: input.checkout ? "checkout" : "merge",
        force: input.force,
        remote: input.remoteName,
      }),
    ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
    yield* out(message);
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);
