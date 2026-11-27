/** Persistent record of launched agents (local + remote) kept in opencode's data dir. */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { dataDir } from "./auth.js";

export type AgentMode = "local" | "remote";

export interface AgentRecord {
  id: string;
  mode: AgentMode;
  /** Local working directory the agent edits (local mode) or the cwd it was launched from (remote mode). */
  path: string;
  prompt: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  /** Local-mode Cursor CLI session id (`agent --resume <sessionID>` continues it). */
  sessionID?: string;
  pid?: number;
  /** Remote-mode Cursor agent/run ids and links. */
  agentID?: string;
  runID?: string;
  url?: string;
  branch?: string;
  prUrl?: string;
  model?: string;
  lastResult?: string;
  logFile?: string;
}

interface StoreFile {
  version: 1;
  agents: Record<string, AgentRecord>;
}

export function storeFilePath(home?: string): string {
  return path.join(dataDir(home), "cursor-agents.json");
}

export function newLocalID(now = Date.now()): string {
  return `local-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class AgentStore {
  constructor(private readonly file: string = storeFilePath()) {}

  async load(): Promise<StoreFile> {
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoreFile>;
      if (parsed && typeof parsed === "object" && parsed.agents && typeof parsed.agents === "object") {
        return { version: 1, agents: parsed.agents as Record<string, AgentRecord> };
      }
    } catch {
      // Missing or corrupt store starts empty.
    }
    return { version: 1, agents: {} };
  }

  async save(data: StoreFile): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  }

  async upsert(record: AgentRecord): Promise<AgentRecord> {
    const data = await this.load();
    data.agents[record.id] = { ...record, updatedAt: new Date().toISOString() };
    await this.save(data);
    return data.agents[record.id]!;
  }

  async get(id: string): Promise<AgentRecord | undefined> {
    const data = await this.load();
    return data.agents[id];
  }

  async list(): Promise<AgentRecord[]> {
    const data = await this.load();
    return Object.values(data.agents).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async remove(id: string): Promise<boolean> {
    const data = await this.load();
    if (!(id in data.agents)) return false;
    delete data.agents[id];
    await this.save(data);
    return true;
  }
}
