/**
 * API-key resolution for the Cursor integration.
 *
 * Precedence:
 *   1. `CURSOR_API_KEY` environment variable (also honored as
 *      `--api-key` on the Cursor CLI).
 *   2. opencode's own credential store (integration id "cursor",
 *      value `{ type: "key", key }`) — written by `auth login`
 *      or `opencode cursor connect`.
 *   3. `cursor.json` in opencode's data directory (0600), written
 *      by `opencode cursor connect` when the server is unreachable.
 *
 * The key itself is never printed, logged, or included in display
 * output. Only the *source* ("environment", "stored", "file") is shown.
 */
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const CURSOR_API_KEY_ENV = "CURSOR_API_KEY";
export const CURSOR_INTEGRATION_ID = "cursor";
export const CURSOR_KEY_FILE = "cursor.json";

export type ApiKeySource = "environment" | "stored" | "file";

export interface StoredCredentialValue {
  type: string;
  key?: unknown;
}

export interface StoredCredential {
  integrationID: string;
  label?: string;
  value: StoredCredentialValue;
}

/** Minimal subset of opencode's Global paths needed to locate the data dir. */
export function dataDir(home = os.homedir()): string {
  const base = process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share");
  return path.join(base, "opencode");
}

export function keyFilePath(home = os.homedir()): string {
  return path.join(dataDir(home), CURSOR_KEY_FILE);
}

export async function readKeyFile(file = keyFilePath()): Promise<string | undefined> {
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw) as { apiKey?: unknown };
    return typeof parsed.apiKey === "string" && parsed.apiKey.length > 0 ? parsed.apiKey : undefined;
  } catch {
    return undefined;
  }
}

export async function writeKeyFile(apiKey: string, file = keyFilePath()): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ apiKey }, null, 2) + "\n", { mode: 0o600 });
  try {
    await fs.chmod(file, 0o600);
  } catch {
    // Non-POSIX filesystems (notably Windows) ignore chmod; the write already succeeded.
  }
}

/** Finds a usable Cursor API key inside opencode credential records (never throws). */
export function pickStoredKey(credentials: StoredCredential[]): string | undefined {
  for (const credential of credentials) {
    if (credential.integrationID !== CURSOR_INTEGRATION_ID) continue;
    if (credential.value?.type === "key" && typeof credential.value.key === "string" && credential.value.key) {
      return credential.value.key;
    }
  }
  return undefined;
}

export interface ResolvedApiKey {
  apiKey: string;
  source: ApiKeySource;
}

/**
 * Resolves the API key without ever exposing it to logs. Pass the
 * credential list you already fetched (CLI: server client;
 * in-process plugin: Credential service) or omit it.
 */
export async function resolveApiKey(options?: {
  env?: NodeJS.ProcessEnv;
  credentials?: StoredCredential[];
  keyFile?: string;
}): Promise<ResolvedApiKey | undefined> {
  const env = options?.env ?? process.env;
  const fromEnv = env[CURSOR_API_KEY_ENV];
  if (fromEnv) return { apiKey: fromEnv, source: "environment" };
  const fromStored = options?.credentials ? pickStoredKey(options.credentials) : undefined;
  if (fromStored) return { apiKey: fromStored, source: "stored" };
  const fromFile = await readKeyFile(options?.keyFile ?? keyFilePath());
  if (fromFile) return { apiKey: fromFile, source: "file" };
  return undefined;
}

/** Human-readable connection status that never contains the key. */
export function describeConnection(resolved: ResolvedApiKey | undefined): string {
  if (!resolved) return "Cursor: not connected (set CURSOR_API_KEY or run `opencode cursor connect`)";
  return `Cursor: connected (key from ${resolved.source})`;
}
