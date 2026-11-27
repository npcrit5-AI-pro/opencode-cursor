/**
 * Local mode: run Cursor's own `agent` CLI headlessly in the current
 * working directory, so the launched agent edits the repo live.
 *
 * Mechanism (real, documented): Cursor CLI print mode —
 * `agent -p "prompt"` — edits workspace files and runs allowed
 * commands without asking; `--force` also runs actions that would
 * otherwise need approval. Install:
 * `curl https://cursor.com/install -fsS | bash`, authenticate with
 * `CURSOR_API_KEY` (or `agent login`).
 *
 * Docs: https://cursor.com/docs/cli/headless
 */
import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { dataDir } from "./auth.js";
import { newLocalID, type AgentRecord } from "./store.js";

export const AGENT_BIN = "agent";
export const AGENT_INSTALL_HINT = "Install the Cursor CLI: curl https://cursor.com/install -fsS | bash";

export interface SpawnFn {
  (
    command: string,
    args: string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ): ChildProcess;
}

export interface LocalLaunchInput {
  prompt: string;
  cwd: string;
  model?: string;
  force?: boolean;
  /** Extra args appended after the prompt (advanced use). */
  extraArgs?: string[];
  spawnFn?: SpawnFn;
  env?: NodeJS.ProcessEnv;
}

export interface LocalLaunchHandle {
  record: AgentRecord;
  child: ChildProcess;
  /** Latest CLI session id observed on stdout (set once the CLI emits it). */
  sessionID: () => string | undefined;
  /** Resolves when the process exits with the final assistant text. */
  done: Promise<string>;
}

export interface StreamJsonResultEvent {
  type: "result";
  subtype?: string;
  is_error?: boolean;
  result?: string;
  session_id?: string;
}

export function buildAgentArgs(input: { prompt: string; model?: string; force?: boolean; extraArgs?: string[] }): string[] {
  const args = ["-p", "--output-format", "stream-json"];
  if (input.model) args.push("--model", input.model);
  if (input.force) args.push("--force");
  if (input.extraArgs) args.push(...input.extraArgs);
  args.push(input.prompt);
  return args;
}

export function logFileFor(id: string, home?: string): string {
  return path.join(dataDir(home), "cursor-local-logs", `${id}.log`);
}

/** Best-effort availability probe for the `agent` binary. */
export async function isAgentCliAvailable(spawnFn: SpawnFn = spawn as unknown as SpawnFn): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawnFn(AGENT_BIN, ["--version"], { cwd: process.cwd(), env: process.env });
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        resolve(false);
      }, 10_000);
      timer.unref?.();
      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    } catch {
      resolve(false);
    }
  });
}

/** Extracts the terminal result text + session id from stream-json NDJSON lines. */
export function parseStreamJson(lines: string[]): { text: string; sessionID?: string } {
  const messages: string[] = [];
  let sessionID: string | undefined;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof event["session_id"] === "string") sessionID = event["session_id"] as string;
    if (event["type"] === "result") {
      const result = event as unknown as StreamJsonResultEvent;
      if (typeof result.session_id === "string") sessionID = result.session_id;
      return { text: typeof result.result === "string" ? result.result : messages.join("\n\n"), sessionID };
    }
    if (event["type"] === "assistant" || event["type"] === "message") {
      const text = (event["text"] ?? event["message"]) as unknown;
      if (typeof text === "string" && text) messages.push(text);
    }
  }
  return { text: messages.join("\n\n"), sessionID };
}

export async function launchLocalAgent(input: LocalLaunchInput): Promise<LocalLaunchHandle> {
  const id = newLocalID();
  const now = new Date().toISOString();
  const logFile = logFileFor(id);
  await fs.mkdir(path.dirname(logFile), { recursive: true });
  const log = await fs.open(logFile, "w");

  const args = buildAgentArgs(input);
  const child = (input.spawnFn ?? (spawn as unknown as SpawnFn))(AGENT_BIN, args, {
    cwd: input.cwd,
    env: input.env ?? process.env,
  });

  const record: AgentRecord = {
    id,
    mode: "local",
    path: input.cwd,
    prompt: input.prompt,
    status: "RUNNING",
    createdAt: now,
    updatedAt: now,
    pid: child.pid,
    model: input.model,
    logFile,
  };

  const lines: string[] = [];
  let observedSessionID: string | undefined;
  const observe = (text: string) => {
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) continue;
      try {
        const event = JSON.parse(trimmed) as { session_id?: unknown };
        if (typeof event.session_id === "string" && !observedSessionID) observedSessionID = event.session_id;
      } catch {
        // Plain log lines are fine.
      }
    }
  };
  const done = new Promise<string>((resolve, reject) => {
    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      observe(text);
      lines.push(...text.split("\n"));
      void log.write(text).catch(() => undefined);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      void log.write(chunk.toString()).catch(() => undefined);
    });
    child.on("error", (error) => {
      void log.close().catch(() => undefined);
      reject(
        new Error(
          `Failed to start "${AGENT_BIN}": ${error.message}. ${AGENT_INSTALL_HINT}`,
        ),
      );
    });
    child.on("exit", (code) => {
      void log.close().catch(() => undefined);
      if (code === 0) {
        resolve(parseStreamJson(lines).text);
      } else {
        reject(new Error(`"${AGENT_BIN}" exited with code ${code} (log: ${logFile})`));
      }
    });
  });

  return { record, child, sessionID: () => observedSessionID, done };
}

export function followupLocalArgs(sessionID: string, message: string, model?: string): string[] {
  const args = ["--resume", sessionID, "-p", "--output-format", "stream-json"];
  if (model) args.push("--model", model);
  args.push(message);
  return args;
}

/** Re-reads a local agent's log file + process state. Never throws. */
export async function refreshLocalRecord(record: import("./store.js").AgentRecord): Promise<import("./store.js").AgentRecord> {
  if (record.mode !== "local") return record;
  const updated = { ...record };
  try {
    if (record.logFile) {
      const { readFile } = await import("node:fs/promises");
      const content = await readFile(record.logFile, "utf8");
      const parsed = parseStreamJson(content.split("\n"));
      if (parsed.sessionID && !updated.sessionID) updated.sessionID = parsed.sessionID;
      if (parsed.text) updated.lastResult = parsed.text.slice(0, 4000);
    }
  } catch {
    // Log may not exist yet.
  }
  if (typeof record.pid === "number" && record.status === "RUNNING") {
    try {
      process.kill(record.pid, 0);
    } catch {
      if (!updated.lastResult) updated.lastResult = "Process exited; see log for output.";
      updated.status = "FINISHED";
    }
  }
  return updated;
}
