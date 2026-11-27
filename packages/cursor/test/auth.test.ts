import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  describeConnection,
  keyFilePath,
  pickStoredKey,
  readKeyFile,
  resolveApiKey,
  writeKeyFile,
} from "../src/auth.js";

const tempHomes: string[] = [];
afterEach(() => {
  for (const home of tempHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function tempHome(): string {
  const home = mkdtempSync(join(tmpdir(), "cursor-auth-"));
  tempHomes.push(home);
  return home;
}

describe("auth", () => {
  test("env var wins over stored and file keys", async () => {
    const home = tempHome();
    const file = join(home, "cursor.json");
    await writeKeyFile("file-key", file);
    const resolved = await resolveApiKey({
      env: { CURSOR_API_KEY: "env-key" } as NodeJS.ProcessEnv,
      credentials: [{ integrationID: "cursor", value: { type: "key", key: "stored-key" } }],
      keyFile: file,
    });
    expect(resolved).toEqual({ apiKey: "env-key", source: "environment" });
  });

  test("falls back to stored credential, then key file", async () => {
    const home = tempHome();
    const file = join(home, "cursor.json");
    await writeKeyFile("file-key", file);
    const stored = await resolveApiKey({
      env: {},
      credentials: [{ integrationID: "cursor", value: { type: "key", key: "stored-key" } }],
      keyFile: file,
    });
    expect(stored).toEqual({ apiKey: "stored-key", source: "stored" });
    const fromFile = await resolveApiKey({ env: {}, credentials: [], keyFile: file });
    expect(fromFile).toEqual({ apiKey: "file-key", source: "file" });
    const missing = await resolveApiKey({ env: {}, credentials: [], keyFile: join(home, "nope.json") });
    expect(missing).toBeUndefined();
  });

  test("pickStoredKey ignores other integrations and non-key values", () => {
    expect(
      pickStoredKey([
        { integrationID: "github", value: { type: "key", key: "x" } },
        { integrationID: "cursor", value: { type: "oauth", key: "y" } },
        { integrationID: "cursor", value: { type: "key", key: "" } },
        { integrationID: "cursor", value: { type: "key", key: "good" } },
      ]),
    ).toBe("good");
  });

  test("status text never contains the key", async () => {
    const home = tempHome();
    expect(describeConnection(undefined)).toContain("not connected");
    const resolved = await resolveApiKey({ env: { CURSOR_API_KEY: "super-secret-123" } as NodeJS.ProcessEnv });
    const text = describeConnection(resolved);
    expect(text).toContain("connected");
    expect(text).toContain("environment");
    expect(text).not.toContain("super-secret-123");
  });

  test("key file round-trips", async () => {
    const home = tempHome();
    const file = keyFilePath(home);
    expect(await readKeyFile(file)).toBeUndefined();
    await writeKeyFile("abc", file);
    expect(await readKeyFile(file)).toBe("abc");
  });
});
