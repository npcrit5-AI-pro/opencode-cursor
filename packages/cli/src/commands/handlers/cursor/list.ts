import { Effect } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { out, resolveKey, store } from "./shared";
import { errorMessage } from "../../../util/error";
import { CursorClient } from "@opencode/cursor/api";
import { formatAgentTable } from "@opencode/cursor/display";

export default Runtime.handler(Commands.commands.cursor.commands.list, (input) =>
  Effect.gen(function* () {
    const render = () =>
      Effect.gen(function* () {
        if (input.remote) {
          const { apiKey } = yield* resolveKey();
          const client = new CursorClient({ apiKey });
          const page = yield* Effect.promise(() => client.listAgents({ limit: 50 })).pipe(
            Effect.mapError((error) => new Error(errorMessage(error))),
          );
          if (page.items.length === 0) {
            yield* out("No remote Cursor agents.");
            return;
          }
          for (const agent of page.items) {
            yield* out(`${agent.id}  ${agent.status}  ${agent.name}  ${agent.url}`);
          }
          return;
        }
        const records = yield* Effect.promise(() => store.list());
        yield* out(formatAgentTable(records));
      });
    if (!input.watch) {
      yield* render();
      return;
    }
    for (;;) {
      yield* Effect.sync(() => process.stdout.write("[2J[H"));
      yield* render();
      yield* Effect.sleep("3 seconds");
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
