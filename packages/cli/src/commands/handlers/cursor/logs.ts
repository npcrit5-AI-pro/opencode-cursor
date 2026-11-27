import { Effect } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { describeRemoteAgent } from "@opencode/cursor/remote";

export default Runtime.handler(Commands.commands.cursor.commands.logs, (input) =>
  Effect.gen(function* () {
    const record = yield* Effect.promise(() => store.get(input.id));
    if (!record) return yield* reportError(`Unknown Cursor agent: ${input.id}`);
    if (record.mode === "local") {
      if (!record.logFile) return yield* reportError(`Local agent ${record.id} has no log file yet.`);
      const logFile: string = record.logFile;
      const lines = yield* Effect.promise(() =>
        import("node:fs/promises").then((fs) => fs.readFile(logFile, "utf8")),
      ).pipe(Effect.mapError((error) => new Error(errorMessage(error))));
      const tail = lines.split("\n").slice(-input.lines).join("\n");
      yield* out(tail);
      return;
    }
    const { apiKey } = yield* resolveKey();
    const client = new CursorClient({ apiKey });
    const display = yield* Effect.promise(() => describeRemoteAgent(client, record.agentID ?? record.id)).pipe(
      Effect.mapError((error) => new Error(errorMessage(error))),
    );
    yield* out(`Run ${display.latestRunID ?? "?"} (${display.runStatus ?? "unknown"}):`);
    yield* out(display.result ?? "(no result text yet)");
    for (const branch of display.branches) {
      yield* out(`branch: ${branch.branch ?? "(none)"} ${branch.prUrl ?? ""}`.trim());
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
