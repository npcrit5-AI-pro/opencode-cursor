/** Remote mode orchestration over the Cloud Agents API (Cursor-hosted runs). */
import {
  CursorClient,
  isTerminalRunStatus,
  type Agent,
  type CreateAgentInput,
  type Run,
} from "./api.js";

export interface RemoteLaunchInput extends CreateAgentInput {
  wait?: boolean;
  /** Poll interval / timeout used with `wait: true`. */
  pollIntervalMs?: number;
  timeoutMs?: number;
  onStatus?: (run: Run) => void;
}

export interface RemoteLaunchResult {
  agent: Agent;
  run: Run;
}

export async function launchRemoteAgent(client: CursorClient, input: RemoteLaunchInput): Promise<RemoteLaunchResult> {
  const created = await client.createAgent(input);
  let run = created.run;
  if (input.wait && !isTerminalRunStatus(run.status)) {
    run = await waitForRun(client, created.agent.id, run.id, {
      pollIntervalMs: input.pollIntervalMs,
      timeoutMs: input.timeoutMs,
      onStatus: input.onStatus,
    });
  }
  const agent = await client.getAgent(created.agent.id).catch(() => created.agent);
  return { agent, run };
}

export async function waitForRun(
  client: CursorClient,
  agentID: string,
  runID: string,
  options?: { pollIntervalMs?: number; timeoutMs?: number; onStatus?: (run: Run) => void },
): Promise<Run> {
  const interval = options?.pollIntervalMs ?? 5000;
  const timeout = options?.timeoutMs ?? 30 * 60 * 1000;
  const started = Date.now();
  let run = await client.getRun(agentID, runID);
  options?.onStatus?.(run);
  while (!isTerminalRunStatus(run.status)) {
    if (Date.now() - started > timeout) {
      throw new Error(`Timed out waiting for run ${runID} (last status: ${run.status})`);
    }
    await sleep(interval);
    run = await client.getRun(agentID, runID);
    options?.onStatus?.(run);
  }
  return run;
}

export interface AgentDisplay {
  id: string;
  name: string;
  status: string;
  url: string;
  latestRunID?: string;
  runStatus?: string;
  branches: { repoUrl: string; branch?: string; prUrl?: string }[];
  result?: string;
}

/** Merges agent + latest run into one display-friendly object. */
export async function describeRemoteAgent(client: CursorClient, agentID: string): Promise<AgentDisplay> {
  const agent = await client.getAgent(agentID);
  let run: Run | undefined;
  if (agent.latestRunId) {
    run = await client.getRun(agentID, agent.latestRunId).catch(() => undefined);
  }
  return {
    id: agent.id,
    name: agent.name,
    status: agent.status,
    url: agent.url,
    latestRunID: agent.latestRunId,
    runStatus: run?.status,
    branches: run?.git?.branches ?? [],
    result: run?.result,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
