import { Effect, Option } from "effect";
import { EOL } from "node:os";
import { Commands } from "../../commands";
import { Runtime } from "../../../framework/runtime";
import { createClient, request } from "../auth/shared";
import {
  CURSOR_API_KEY_ENV,
  CURSOR_INTEGRATION_ID,
  writeKeyFile,
} from "@opencode/cursor/auth";
import { out, reportError } from "./shared";
import { errorMessage } from "../../../util/error";

export default Runtime.handler(Commands.commands.cursor.commands.connect, (input) =>
  Effect.gen(function* () {
    const fromFlag = Option.getOrUndefined(input.key);
    let apiKey = fromFlag;
    if (!apiKey) {
      if (process.stdin.isTTY) {
        apiKey = yield* readPrompt(
          "Paste your Cursor API key (cursor.com dashboard → Integrations / API keys, input hidden): ",
        );
      } else {
        apiKey = yield* Effect.promise(() => readStdin());
      }
    }
    apiKey = apiKey?.trim();
    if (!apiKey) return yield* reportError("No API key provided. Nothing stored.");
    const key: string = apiKey;
    yield* Effect.promise(() => writeKeyFile(key));
    // Best effort: mirror into opencode's credential store so `auth list` shows cursor.
    yield* createClient().pipe(
      Effect.flatMap((client) =>
        request((signal: AbortSignal) =>
          client.credential.create(
            {
              integrationID: CURSOR_INTEGRATION_ID,
              label: "Cursor API key",
              value: { type: "key", key },
              activate: true,
            },
            { signal },
          ),
        ),
      ),
      Effect.orElseSucceed(() => undefined),
    );
    if (input.verify) {
      const { CursorClient } = yield* Effect.promise(() => import("@opencode/cursor/api"));
      const client = new CursorClient({ apiKey: key });
      yield* Effect.promise(() => client.listAgents({ limit: 1 })).pipe(
        Effect.mapError((error) => new Error(`Saved, but verification failed: ${errorMessage(error)}`)),
      );
      yield* out("Cursor connected and verified against the Cloud Agents API.");
      return;
    }
    yield* out(
      `Cursor connected (key stored; source: file). Prefer ${CURSOR_API_KEY_ENV} for headless use. Never share the key.`,
    );
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL);
        process.exitCode = 1;
      }),
    ),
  ),
);

const readStdin = async (): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

const readPrompt = (prompt: string) =>
  Effect.promise<string>(() =>
    import("node:readline").then(
      ({ createInterface }) =>
        new Promise<string>((resolve) => {
          const readline = createInterface({ input: process.stdin, output: process.stderr });
          readline.question(prompt, (answer) => {
            readline.close();
            process.stderr.write(EOL);
            resolve(answer);
          });
        }),
    ),
  );
