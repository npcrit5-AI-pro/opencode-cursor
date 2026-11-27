/**
 * Minimal typed client for the Cursor Cloud Agents API v1.
 *
 * Reference: https://cursor.com/docs/cloud-agent/api/endpoints
 * (public beta at time of writing; see UPSTREAM_FORK.md for the
 *  exact docs snapshot this client was built against).
 *
 * The client is transport-agnostic: pass any `fetch`-compatible
 * function so tests can inject a mock. It never logs or stores
 * the API key.
 */

export const CURSOR_API_BASE_URL = "https://api.cursor.com";
/** Advanced/test override for the API base URL (no CLI flag; used by tests and the mock demo). */
export const CURSOR_API_BASE_URL_ENV = "CURSOR_API_BASE_URL";

export type AgentStatus = "ACTIVE" | "IDLE" | "ARCHIVED";
export type RunStatus =
  | "CREATING"
  | "RUNNING"
  | "WAITING_FOR_BACKGROUND_WORK"
  | "FINISHED"
  | "ERROR"
  | "CANCELLED"
  | "EXPIRED";

export interface AgentRepo {
  url: string;
  startingRef?: string;
  prUrl?: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  status: AgentStatus;
  env?: { type: string; name?: string };
  url: string;
  createdAt: string;
  updatedAt: string;
  latestRunId?: string;
}

export interface Agent extends AgentSummary {
  repos?: AgentRepo[];
  workOnCurrentBranch?: boolean;
  autoCreatePR?: boolean;
}

export interface GitBranch {
  repoUrl: string;
  branch?: string;
  prUrl?: string;
}

export interface Run {
  id: string;
  agentId: string;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  durationMs?: number;
  result?: string;
  git?: { branches: GitBranch[] };
}

export interface ModelInfo {
  id: string;
  [key: string]: unknown;
}

export interface CreateAgentInput {
  prompt: string;
  repos?: AgentRepo[];
  model?: string;
  name?: string;
  /** e.g. { type: "machine" } or { type: "pool", name: "sandbox" } to run tool calls on your own hardware. */
  env?: { type: string; name?: string };
  autoCreatePR?: boolean;
  workOnCurrentBranch?: boolean;
}

export interface CreateAgentResult {
  agent: Agent;
  run: Run;
}

const TERMINAL_RUN_STATUSES: ReadonlySet<RunStatus> = new Set([
  "FINISHED",
  "ERROR",
  "CANCELLED",
  "EXPIRED",
]);

export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

export class CursorApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "CursorApiError";
    this.status = status;
    this.code = code;
  }
}

export type FetchFn = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get?: (name: string) => string | null };
  text: () => Promise<string>;
}>;

export interface CursorClientOptions {
  apiKey: string;
  baseUrl?: string;
  /** "basic" sends `Authorization: Basic base64(key + ":")` (docs' curl style); "bearer" sends `Bearer <key>`. */
  authScheme?: "basic" | "bearer";
  fetchFn?: FetchFn;
}

function defaultFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, init);
}

export class CursorClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly authScheme: "basic" | "bearer";
  private readonly doFetch: FetchFn;

  constructor(options: CursorClientOptions) {
    if (!options.apiKey) throw new Error("CursorClient requires an apiKey");
    this.apiKey = options.apiKey;
    this.baseUrl = (
      options.baseUrl ??
      (typeof process !== "undefined" ? process.env?.[CURSOR_API_BASE_URL_ENV] : undefined) ??
      CURSOR_API_BASE_URL
    ).replace(/\/+$/, "");
    this.authScheme = options.authScheme ?? "basic";
    this.doFetch = (options.fetchFn ?? (defaultFetch as unknown as FetchFn));
  }

  private authHeader(): string {
    if (this.authScheme === "bearer") return `Bearer ${this.apiKey}`;
    return `Basic ${Buffer.from(`${this.apiKey}:`).toString("base64")}`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.doFetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: this.authHeader(),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      const parsed = safeParse(text) as { error?: { code?: string; message?: string } } | undefined;
      throw new CursorApiError(
        response.status,
        parsed?.error?.code ?? "http_error",
        parsed?.error?.message ?? `Cursor API request failed with status ${response.status}`,
      );
    }
    if (!text) return undefined as T;
    return safeParse(text) as T;
  }

  createAgent(input: CreateAgentInput): Promise<CreateAgentResult> {
    return this.request<CreateAgentResult>("POST", "/v1/agents", {
      prompt: { text: input.prompt },
      ...(input.repos ? { repos: input.repos } : {}),
      ...(input.model ? { model: { id: input.model } } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.env ? { env: input.env } : {}),
      ...(input.autoCreatePR !== undefined ? { autoCreatePR: input.autoCreatePR } : {}),
      ...(input.workOnCurrentBranch !== undefined
        ? { workOnCurrentBranch: input.workOnCurrentBranch }
        : {}),
    });
  }

  listAgents(options?: { limit?: number; cursor?: string }): Promise<{ items: AgentSummary[]; nextCursor?: string }> {
    const params = new URLSearchParams();
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.cursor) params.set("cursor", options.cursor);
    const query = params.size > 0 ? `?${params}` : "";
    return this.request("GET", `/v1/agents${query}`);
  }

  getAgent(id: string): Promise<Agent> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(id)}`);
  }

  createRun(
    agentID: string,
    input: { prompt: string; steer?: boolean },
  ): Promise<{ run: Run; delivery?: string; runId?: string }> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(agentID)}/runs`, {
      prompt: { text: input.prompt },
      ...(input.steer ? { delivery: "steer" } : {}),
    });
  }

  listRuns(agentID: string, options?: { limit?: number; cursor?: string }): Promise<{ items: Run[]; nextCursor?: string }> {
    const params = new URLSearchParams();
    if (options?.limit !== undefined) params.set("limit", String(options.limit));
    if (options?.cursor) params.set("cursor", options.cursor);
    const query = params.size > 0 ? `?${params}` : "";
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentID)}/runs${query}`);
  }

  getRun(agentID: string, runID: string): Promise<Run> {
    return this.request("GET", `/v1/agents/${encodeURIComponent(agentID)}/runs/${encodeURIComponent(runID)}`);
  }

  async cancelRun(agentID: string, runID: string): Promise<{ id: string }> {
    return this.request(
      "POST",
      `/v1/agents/${encodeURIComponent(agentID)}/runs/${encodeURIComponent(runID)}/cancel`,
    );
  }

  archiveAgent(id: string): Promise<{ id: string }> {
    return this.request("POST", `/v1/agents/${encodeURIComponent(id)}/archive`);
  }

  listModels(): Promise<{ items?: ModelInfo[] } & Record<string, unknown>> {
    return this.request("GET", "/v1/models");
  }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
