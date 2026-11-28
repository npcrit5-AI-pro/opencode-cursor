/** Text rendering for `cursor` commands, slash command and TUI output. No secrets here. */
import { describeConnection, type ResolvedApiKey } from "./auth.js";
import type { AgentDisplay } from "./remote.js";
import type { AgentRecord } from "./store.js";

export function statusLine(
  resolved: ResolvedApiKey | undefined,
  agentBinAvailable?: boolean,
  defaultModel?: string,
): string {
  const lines = [describeConnection(resolved)];
  if (agentBinAvailable !== undefined) {
    lines.push(
      agentBinAvailable
        ? "Local runner: available (`agent` CLI found; local mode edits this directory live)"
        : "Local runner: unavailable (`agent` CLI not found; remote mode only until installed)",
    );
  }
  if (defaultModel !== undefined) {
    lines.push(`Default model: ${defaultModel || "not set"}`);
  }
  return lines.join("\n");
}

function pad(value: string, width: number): string {
  return value.length >= width ? value.slice(0, width) : value + " ".repeat(width - value.length);
}

export function formatAgentTable(records: AgentRecord[]): string {
  if (records.length === 0) return "No Cursor agents yet. Run `opencode cursor launch \"<prompt>\"` to start one.";
  const rows = records.map((record) => ({
    id: record.id,
    mode: record.mode,
    status: record.status,
    path: record.mode === "local" ? record.path : (record.branch ?? record.path),
    link: record.mode === "local" ? (record.sessionID ? `session ${record.sessionID}` : "") : (record.url ?? ""),
  }));
  const widths = {
    id: Math.max(2, ...rows.map((r) => r.id.length)),
    mode: Math.max(4, ...rows.map((r) => r.mode.length)),
    status: Math.max(6, ...rows.map((r) => r.status.length)),
    path: Math.min(48, Math.max(4, ...rows.map((r) => r.path.length))),
    link: Math.min(64, Math.max(4, ...rows.map((r) => r.link.length))),
  };
  const header = `${pad("ID", widths.id)}  ${pad("MODE", widths.mode)}  ${pad("STATUS", widths.status)}  ${pad("PATH/BRANCH", widths.path)}  ${pad("LINK", widths.link)}`;
  return [header, ...rows.map((r) => `${pad(r.id, widths.id)}  ${pad(r.mode, widths.mode)}  ${pad(r.status, widths.status)}  ${pad(r.path, widths.path)}  ${pad(r.link, widths.link)}`)].join("\n");
}

export function formatRemoteDetail(display: AgentDisplay): string {
  const lines = [
    `Agent:  ${display.name} (${display.id})`,
    `Status: ${display.status}`,
    `URL:    ${display.url}`,
  ];
  if (display.latestRunID) lines.push(`Run:    ${display.latestRunID} (${display.runStatus ?? "unknown"})`);
  for (const branch of display.branches) {
    lines.push(`Branch: ${branch.branch ?? "(none yet)"} (${branch.repoUrl})`);
    if (branch.prUrl) lines.push(`PR:     ${branch.prUrl}`);
  }
  if (display.result) lines.push(`Result: ${display.result}`);
  return lines.join("\n");
}

export function formatLocalDetail(record: AgentRecord): string {
  const lines = [
    `Agent:  ${record.id} (local)`,
    `Status: ${record.status}`,
    `Path:   ${record.path} (edits appear here live)`,
  ];
  if (record.sessionID) lines.push(`Resume: agent --resume ${record.sessionID} -p "<follow-up>"`);
  if (record.logFile) lines.push(`Log:    ${record.logFile}`);
  if (record.lastResult) lines.push(`Result: ${record.lastResult}`);
  return lines.join("\n");
}

/** Short `owner/repo` label for a git remote URL (https or scp-style). Empty when unparseable. */
export function shortRepoLabel(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const cleaned = url.trim().replace(/\.git$/, "");
  if (!cleaned) return undefined;
  const scp = cleaned.match(/^git@[^:]+:(.+)$/);
  const path = scp?.[1] ?? cleaned.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "").replace(/^[^/]+\//, "");
  const segments = path.split("/").filter((segment) => segment.length > 0);
  if (segments.length < 2) return undefined;
  return segments.slice(-2).join("/");
}

/** Translates `/cursor …` invocations into tool-use instructions for the local agent. */
export function cursorCommandInstruction(text: string): string {
  const [sub, ...rest] = text.split(/\s+/);
  const arg = rest.join(" ").trim();
  switch ((sub ?? "").toLowerCase()) {
    case "launch": {
      if (!arg)
        return cursorHelp("`/cursor launch` needs a prompt, e.g. `/cursor launch Add a README --model auto --remote`.");
      const flags = parseLaunchFlags(arg);
      if (!flags.prompt)
        return cursorHelp("`/cursor launch` needs a prompt, e.g. `/cursor launch Add a README --model auto --remote`.");
      const model = flags.model ? ` and model "${flags.model}"` : "";
      return (
        `Use the cursor_launch_agent tool with mode "${flags.remote ? "remote" : "local"}"${model} ` +
        `for this task: ${flags.prompt}`
      );
    }
    case "list":
      return "Use the cursor_list_agents tool and report the table (mode, status, path/branch, links).";
    case "status":
      if (!arg) return cursorHelp("`/cursor status` needs an agent id, e.g. `/cursor status local-abc123`.");
      return `Use the cursor_agent_status tool with id "${arg}" and report the result, including branch and PR link when remote.`;
    case "followup":
      if (!arg)
        return cursorHelp("`/cursor followup` needs an id and a message, e.g. `/cursor followup local-abc123 Also add tests`.");
      return `Use the cursor_followup tool with the id and message parsed from: ${arg}`;
    case "stop":
      if (!arg) return cursorHelp("`/cursor stop` needs an agent id.");
      return `Use the cursor_stop tool with id "${arg}" and confirm the agent stopped.`;
    case "pull":
      if (!arg) return cursorHelp("`/cursor pull` needs a remote agent id, e.g. `/cursor pull bc-…`.");
      return `The user asked to pull remote agent ${arg} into the working directory. First call cursor_agent_status with that id to learn its branch, then run the equivalent of \`opencode cursor pull ${arg}\` via the bash tool (it refuses to touch uncommitted work without --force). Report the merged/checked-out branch.`;
    default:
      return cursorHelp(sub ? `Unknown /cursor subcommand: ${sub}.` : "Usage:");
  }
}

function cursorHelp(problem: string): string {
  return [
    problem,
    "Available: `/cursor launch <prompt> [--model <id>] [--remote]` (default edits this directory live), `/cursor list`, `/cursor status <id>`, `/cursor followup <id> <message>`, `/cursor stop <id>`, `/cursor pull <id>`.",
    "Equivalent CLI: `opencode cursor launch|list|status|followup|stop|pull|connect`.",
  ].join(" ");
}

/** Splits `--remote` / `--model <id>` flags (anywhere) from the task prompt. */
function parseLaunchFlags(arg: string): { prompt: string; remote: boolean; model?: string } {
  const remote = /(^|\s)--remote(\s|$)/.test(arg);
  const model = arg.match(/(^|\s)--model\s+(\S+)/)?.[2];
  const prompt = arg
    .replace(/(^|\s)--remote(\s|$)/g, " ")
    .replace(/(^|\s)--model\s+\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return model === undefined ? { prompt, remote } : { prompt, remote, model };
}
