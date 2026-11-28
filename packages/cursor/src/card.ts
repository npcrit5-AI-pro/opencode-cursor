/** Pure view-model for the in-chat Cursor agent status card.
 *
 * The TUI renders a bordered card for the `cursor_launch_agent` tool part:
 * a spinner while the agent runs, then ✓ Finished / ✗ Failed / Stopped,
 * with the agent link and PR link when known. Everything here is
 * side-effect free; the TUI component polls the `AgentStore` (and the
 * Cloud Agents API for remote agents) and feeds snapshots in.
 */
import type { AgentRecord } from "./store.js";
import type { AgentDisplay } from "./remote.js";
import { shortRepoLabel } from "./display.js";

export type CursorCardStatus = "launching" | "running" | "done" | "failed" | "stopped" | "unknown";

/** Agent ids minted by the local launcher (`local-…`) or the Cloud API (`bc-…`). */
export function parseCursorAgentID(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return text.match(/\b(local-[a-z0-9]+|bc-[A-Za-z0-9-]+)\b/)?.[1];
}

/** Terminal store statuses stop card polling. */
export function isTerminalCursorStatus(status: string | undefined): boolean {
  return status === "FINISHED" || status === "ERROR" || status === "CANCELLED";
}

function statusFromRecord(record: AgentRecord | undefined): CursorCardStatus {
  if (!record) return "unknown";
  if (record.status === "FINISHED") return "done";
  if (record.status === "ERROR") return "failed";
  if (record.status === "CANCELLED") return "stopped";
  if (record.status === "RUNNING") return "running";
  return "unknown";
}

function statusFromRun(runStatus: string | undefined): CursorCardStatus | undefined {
  if (!runStatus) return undefined;
  const normalized = runStatus.toLowerCase();
  if (normalized === "completed" || normalized === "finished" || normalized === "succeeded") return "done";
  if (normalized === "failed" || normalized === "error") return "failed";
  if (normalized === "cancelled" || normalized === "canceled" || normalized === "stopped") return "stopped";
  if (normalized === "running" || normalized === "created" || normalized === "queued") return "running";
  return undefined;
}

export interface CursorCardInput {
  prompt?: string;
  mode?: string;
  model?: string;
  ref?: string;
  repo?: string;
}

export interface CursorCardMeta {
  cursorAgentID?: unknown;
  cursorMode?: unknown;
}

export interface CursorLaunchCard {
  agentID?: string;
  kind: "local" | "remote";
  status: CursorCardStatus;
  /** `☁ Cloud agent launched · <model> · <repo>@<branch>` or `💻 Local agent running in <folder>`. */
  title: string;
  /** Second line: prompt summary, folder, branch/PR links. */
  detail: string;
  url?: string;
  prUrl?: string;
  branch?: string;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function folderName(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const parts = path.replace(/\\/g, "/").split("/").filter((part) => part.length > 0);
  return parts.at(-1);
}

/** Builds the card from tool input/metadata plus the latest store/API snapshot. */
export function describeCursorLaunch(input: {
  input?: CursorCardInput;
  metadata?: CursorCardMeta;
  output?: string;
  record?: AgentRecord;
  display?: AgentDisplay;
}): CursorLaunchCard {
  const toolInput = input.input ?? {};
  const agentID =
    stringValue(input.metadata?.cursorAgentID) ?? input.record?.id ?? parseCursorAgentID(input.output);
  const kind: "local" | "remote" =
    stringValue(input.metadata?.cursorMode) === "remote" ||
    stringValue(toolInput.mode) === "remote" ||
    input.record?.mode === "remote"
      ? "remote"
      : "local";
  const live = input.display ? statusFromRun(input.display.runStatus) : undefined;
  const status = live ?? statusFromRecord(input.record) ?? (agentID ? "running" : "launching");
  const model = stringValue(toolInput.model) ?? input.record?.model ?? input.display?.name;
  const branch = stringValue(toolInput.ref) ?? input.record?.branch ?? input.display?.branches[0]?.branch;
  const prUrl = input.record?.prUrl ?? input.display?.branches[0]?.prUrl;
  const url = input.record?.url ?? input.display?.url;

  if (kind === "local") {
    const folder = folderName(input.record?.path) ?? "this folder";
    const headline = status === "done" ? "✓ Local agent finished" : status === "failed" ? "✗ Local agent failed" : status === "stopped" ? "■ Local agent stopped" : `💻 Local agent running in ${folder}`;
    return { agentID, kind, status, title: headline, detail: toolInput.prompt ?? input.record?.prompt ?? "", url };
  }
  const repo =
    shortRepoLabel(stringValue(toolInput.repo)) ??
    shortRepoLabel(input.display?.branches[0]?.repoUrl) ??
    "repo";
  const headline =
    status === "done"
      ? "✓ Cloud agent finished"
      : status === "failed"
        ? "✗ Cloud agent failed"
        : status === "stopped"
          ? "■ Cloud agent stopped"
          : `☁ Cloud agent launched${model ? ` · ${model}` : ""} · ${branch ? `${repo}@${branch}` : repo}`;
  return { agentID, kind, status, title: headline, detail: toolInput.prompt ?? input.record?.prompt ?? "", url, prUrl, branch };
}
