import { Effect } from "effect";
import { EOL } from "node:os";
import { createClient, request } from "../auth/shared";
import {
  CURSOR_API_KEY_ENV,
  pickStoredKey,
  readKeyFile,
  type ApiKeySource,
} from "@opencode/cursor/auth";
import { AgentStore } from "@opencode/cursor/store";

export const store = new AgentStore();

export interface ResolvedKey {
  apiKey: string;
  source: ApiKeySource;
}

/** env -> opencode credential store (integration "cursor") -> key file. Fails when none is set. */
export const resolveKey = Effect.fn("cursor.resolveKey")(function* () {
  const fromEnv = process.env[CURSOR_API_KEY_ENV];
  if (fromEnv) return { apiKey: fromEnv, source: "environment" as ApiKeySource };
  const fromStored = yield* createClient()
    .pipe(
      Effect.flatMap((client) => request((signal) => client.credential.list({ signal }))),
      Effect.map((credentials) =>
        pickStoredKey(
          credentials.map((credential) => ({
            integrationID: credential.integrationID,
            value: credential.value as { type: string; key?: unknown },
          })),
        ),
      ),
      Effect.orElseSucceed(() => undefined),
    );
  if (fromStored) return { apiKey: fromStored, source: "stored" as ApiKeySource };
  const fromFile = yield* Effect.promise(() => readKeyFile());
  if (fromFile) return { apiKey: fromFile, source: "file" as ApiKeySource };
  return yield* Effect.fail(
    new Error(`Cursor is not connected. Set ${CURSOR_API_KEY_ENV} or run \`opencode cursor connect\`.`),
  );
});

export const reportError = (message: string) =>
  Effect.sync(() => {
    process.stderr.write(message + EOL);
    process.exitCode = 1;
  });

export const out = (message: string) =>
  Effect.sync(() => {
    process.stdout.write(message + EOL);
  });
