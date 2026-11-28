import { Effect, Option } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, reportError, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { describeRemoteAgent } from "@opencode/cursor/remote";
import { isAgentCliAvailable, refreshLocalRecord } from "@opencode/cursor/local";
import { formatLocalDetail, formatRemoteDetail, statusLine } from "@opencode/cursor/display";
import { resolveLaunchModel } from "@opencode/cursor/config";

export default Runtime.handler(Commands.commands.cursor.commands.status, (input) =>
  Effect.gen(function* () {
    const id = Option.getOrUndefined(input.id);
    if (!id) {
      const key = yield* resolveKey().pipe(Effect.orElseSucceed(() => undefined));
      const bin = yield* Effect.promise(() => isAgentCliAvailable());
      const defaultModel = yield* Effect.promise(() => resolveLaunchModel());
      yield* out(statusLine(key, bin, defaultModel));
      const records = yield* Effect.promise(() => store.list());
      const running = records.filter((record) => record.status === "RUNNING").length;
      yield* out(`${records.length} tracked agent(s), ${running} running.`);
      return;
    }
    const record = yield* Effect.promise(() => store.get(id));
    if (!record) return yield* reportError(`Unknown Cursor agent: ${id}`);
    if (record.mode === "local") {
      const refreshed = yield* Effect.promise(() => refreshLocalRecord(record));
      yield* Effect.promise(() => store.upsert(refreshed));
      yield* out(formatLocalDetail(refreshed));
      return;
    }
    const { apiKey } = yield* resolveKey();
    const client = new CursorClient({ apiKey });
    const display = yield* Effect.promise(() => describeRemoteAgent(client, record.agentID ?? record.id)).pipe(
      Effect.mapError((error) => new Error(errorMessage(error))),
    );
    yield* Effect.promise(() =>
      store.upsert({
        ...record,
        status: display.runStatus ?? display.status,
        branch: display.branches[0]?.branch ?? record.branch,
        prUrl: display.branches[0]?.prUrl ?? record.prUrl,
        url: display.url,
        lastResult: display.result ?? record.lastResult,
      }),
    );
    yield* out(formatRemoteDetail(display));
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);
