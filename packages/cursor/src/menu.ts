/**
 * Pure menu logic for the native `/cursor` TUI menu.
 *
 * Everything here is synchronous and side-effect free so it can be unit
 * tested and shared between the server plugin (typed subcommands) and the
 * TUI dialog (interactive menu). Nothing in this module ever touches an API
 * key: headers describe only the key *source* ("environment", "file", ...).
 */

import { CURSOR_BUILTIN_DEFAULT_MODEL } from "./config.js"

export type CursorMenuItemID = "new" | "model" | "location" | "agents" | "ask" | "connect";

export interface CursorMenuItem {
  id: CursorMenuItemID;
  title: string;
  description: string;
}

export const CURSOR_MENU_ITEMS: CursorMenuItem[] = [
  {
    id: "new",
    title: "New agent",
    description: "Type a prompt; runs here live (local) or hosted (cloud) with streaming output",
  },
  {
    id: "model",
    title: "Pick model",
    description: "Choose the default Cursor model remembered for new agents",
  },
  {
    id: "location",
    title: "Launch location",
    description: "Toggle where new Cursor agents run: this PC or Cursor Cloud",
  },
  {
    id: "agents",
    title: "My agents",
    description: "Running and recent agents; open output, follow up, stop, pull",
  },
  {
    id: "ask",
    title: "Ask a question",
    description: "One-off answer from a Cursor agent; makes no code changes",
  },
  {
    id: "connect",
    title: "Connect Cursor account",
    description: "Paste an API key, or check the connection status",
  },
];

/**
 * Best-effort defaults when neither `agent --list-models` nor the Cloud
 * Agents `GET /v1/models` endpoint is reachable. The menu marks these as a
 * fallback so users know the live list is preferred. Model ids change over
 * time; treat this list as a hint, not a contract.
 */
export const CURSOR_FALLBACK_MODELS: string[] = [
  CURSOR_BUILTIN_DEFAULT_MODEL,
  "auto",
  "composer-1",
  "gpt-5",
  "claude-sonnet-4",
  "gemini-2.5-pro",
];

export interface CursorSlashParse {
  /** True when the input is empty or a lone "/cursor" with no subcommand. */
  bare: boolean;
  sub: string;
  arg: string;
}

/** Splits raw `/cursor …` input (leading slash optional) into subcommand + rest. */
export function parseCursorSlashInput(text: string): CursorSlashParse {
  const cleaned = text.trim().replace(/^\/cursor\b/i, "").trim();
  if (!cleaned) return { bare: true, sub: "", arg: "" };
  const space = cleaned.search(/\s/);
  if (space === -1) return { bare: false, sub: cleaned.toLowerCase(), arg: "" };
  return {
    bare: false,
    sub: cleaned.slice(0, space).toLowerCase(),
    arg: cleaned.slice(space + 1).trim(),
  };
}

/** True when typing `/cursor` (or nothing after it) should open the menu. */
export function isBareCursorCommand(text: string): boolean {
  return parseCursorSlashInput(text).bare;
}

export function cursorLaunchCommand(input: { prompt: string; remote: boolean; model?: string }): string {
  const prompt = input.prompt.trim();
  const model = input.model?.trim();
  return `/cursor launch ${prompt}${model ? ` --model ${model}` : ""}${input.remote ? " --remote" : ""}`;
}

export function cursorFollowupCommand(input: { id: string; message: string }): string {
  return `/cursor followup ${input.id} ${input.message.trim()}`;
}

export function cursorStatusCommand(id: string): string {
  return `/cursor status ${id}`;
}

export function cursorStopCommand(id: string): string {
  return `/cursor stop ${id}`;
}

export function cursorPullCommand(id: string): string {
  return `/cursor pull ${id}`;
}

export function cursorAskCommand(input: { question: string; remote: boolean; model?: string }): string {
  const question = input.question.trim();
  const model = input.model?.trim();
  return `/cursor launch Answer without changing code: ${question}${model ? ` --model ${model}` : ""}${input.remote ? " --remote" : ""}`;
}

export interface CursorMenuHeaderInput {
  connected: boolean;
  /** Key source only ("environment", "stored", "file"); never the key itself. */
  source?: string;
  localAvailable?: boolean;
  defaultModel?: string;
  /** Stored default launch location, shown so the toggle target is visible. */
  defaultMode?: string;
}

/** Status lines for the top of the menu. Never contains a key. */
export function formatCursorMenuHeader(input: CursorMenuHeaderInput): string {
  const lines = [
    input.connected
      ? `Cursor: connected${input.source ? ` (key from ${input.source})` : ""}`
      : "Cursor: not connected (pick Connect to add a key)",
  ];
  if (input.localAvailable !== undefined) {
    lines.push(
      input.localAvailable
        ? "Local runner: available (edits this directory live)"
        : "Local runner: unavailable (remote mode only until the `agent` CLI is installed)",
    );
  }
  lines.push(`Default model: ${input.defaultModel || "not set"}`);
  if (input.defaultMode) {
    lines.push(
      `Launch location: ${input.defaultMode === "remote" ? "Cursor Cloud (toggle with ctrl+l)" : "this PC (toggle with ctrl+l)"}`,
    );
  }
  return lines.join("\n");
}

/** Accepts the shapes live sources return (`string[]`, `{id}[]`, `{items:…}`, `{data:…}`); anything else yields []. */
export function normalizeCursorModelIds(items: unknown): string[] {
  const raw = extractModelArray(items);
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    const id = typeof item === "string" ? item : (item as { id?: unknown }).id;
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    ids.push(trimmed);
  }
  return ids;
}

function extractModelArray(items: unknown): unknown[] {
  if (Array.isArray(items)) return items;
  if (typeof items !== "object" || items === null) return [];
  const record = items as Record<string, unknown>;
  for (const key of ["items", "data", "models"]) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

export interface CursorModelOption {
  id: string;
  fallback: boolean;
}

/** Live ids win; the fallback list fills in only when discovery returned nothing. */
export function cursorModelsWithFallback(
  live: string[],
  fallback: string[] = CURSOR_FALLBACK_MODELS,
): CursorModelOption[] {
  if (live.length > 0) return live.map((id) => ({ id, fallback: false }));
  return fallback.map((id) => ({ id, fallback: true }));
}

export interface CursorAgentRowInput {
  id: string;
  mode: string;
  status: string;
  prompt: string;
  branch?: string;
  url?: string;
  sessionID?: string;
}

export interface CursorAgentRow {
  title: string;
  description: string;
  footer: string;
}

function truncateMiddle(value: string, width: number): string {
  if (value.length <= width) return value;
  if (width <= 1) return value.slice(0, width);
  const half = Math.floor((width - 1) / 2);
  return `${value.slice(0, half)}…${value.slice(value.length - (width - half - 1))}`;
}

/** One menu row per agent: id + mode up front, prompt summary, live status. */
export function cursorAgentRow(record: CursorAgentRowInput): CursorAgentRow {
  const link = record.mode === "remote" ? (record.branch ?? record.url ?? "") : "";
  return {
    title: `${record.id} · ${record.mode}`,
    description: truncateMiddle(record.prompt || "(no prompt recorded)", 64),
    footer: link ? `${record.status} · ${link}` : record.status,
  };
}
