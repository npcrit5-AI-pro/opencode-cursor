import { describe, expect, test } from "bun:test";
import {
  CURSOR_FALLBACK_MODELS,
  CURSOR_MENU_ITEMS,
  cursorAgentRow,
  cursorAskCommand,
  cursorFollowupCommand,
  cursorLaunchCommand,
  cursorModelsWithFallback,
  cursorPullCommand,
  cursorStatusCommand,
  cursorStopCommand,
  formatCursorMenuHeader,
  isBareCursorCommand,
  normalizeCursorModelIds,
  parseCursorSlashInput,
} from "../src/menu.js";

describe("cursor menu items", () => {
  test("covers the six plain-language actions", () => {
    expect(CURSOR_MENU_ITEMS.map((item) => item.id)).toEqual(["new", "model", "location", "agents", "ask", "connect"]);
    for (const item of CURSOR_MENU_ITEMS) {
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.description.length).toBeGreaterThan(0);
    }
  });

  test("fallback models are non-empty unique ids", () => {
    expect(CURSOR_FALLBACK_MODELS.length).toBeGreaterThan(0);
    expect(new Set(CURSOR_FALLBACK_MODELS).size).toBe(CURSOR_FALLBACK_MODELS.length);
  });
});

describe("parseCursorSlashInput", () => {
  test("bare forms open the menu", () => {
    expect(isBareCursorCommand("")).toBe(true);
    expect(isBareCursorCommand("/cursor")).toBe(true);
    expect(isBareCursorCommand("/cursor   ")).toBe(true);
    expect(isBareCursorCommand("launch do things")).toBe(false);
  });

  test("splits subcommand and argument", () => {
    expect(parseCursorSlashInput("/cursor list")).toEqual({ bare: false, sub: "list", arg: "" });
    expect(parseCursorSlashInput("/cursor followup abc hello there")).toEqual({
      bare: false,
      sub: "followup",
      arg: "abc hello there",
    });
    expect(parseCursorSlashInput("status local-1")).toEqual({ bare: false, sub: "status", arg: "local-1" });
  });
});

describe("typed command builders", () => {
  test("launch toggles remote flag and model", () => {
    expect(cursorLaunchCommand({ prompt: "do things", remote: false })).toBe("/cursor launch do things");
    expect(cursorLaunchCommand({ prompt: "do things", remote: true })).toBe("/cursor launch do things --remote");
    expect(cursorLaunchCommand({ prompt: "do things", remote: true, model: "auto" })).toBe(
      "/cursor launch do things --model auto --remote",
    );
  });

  test("followup/status/stop/pull embed the id", () => {
    expect(cursorFollowupCommand({ id: "local-a", message: "again" })).toBe("/cursor followup local-a again");
    expect(cursorStatusCommand("bc-1")).toBe("/cursor status bc-1");
    expect(cursorStopCommand("bc-1")).toBe("/cursor stop bc-1");
    expect(cursorPullCommand("bc-1")).toBe("/cursor pull bc-1");
  });

  test("ask stays read-only and local by default", () => {
    expect(cursorAskCommand({ question: "why?", remote: false })).toBe(
      "/cursor launch Answer without changing code: why?",
    );
    expect(cursorAskCommand({ question: "why?", remote: true, model: "auto" })).toBe(
      "/cursor launch Answer without changing code: why? --model auto --remote",
    );
  });
});

describe("formatCursorMenuHeader", () => {
  test("shows connection source and never the key", () => {
    const header = formatCursorMenuHeader({
      connected: true,
      source: "file",
      localAvailable: true,
      defaultModel: "auto",
    });
    expect(header).toContain("connected (key from file)");
    expect(header).toContain("Local runner: available");
    expect(header).toContain("Default model: auto");
    expect(header).not.toContain("sk-");
  });

  test("guides to connect when no key is found", () => {
    const header = formatCursorMenuHeader({ connected: false, defaultModel: "" });
    expect(header).toContain("not connected");
    expect(header).toContain("Default model: not set");
  });
});

describe("model list helpers", () => {
  test("normalizes strings, {id} objects and paged shapes", () => {
    expect(normalizeCursorModelIds(["b", "a", "b", " "])).toEqual(["b", "a"]);
    expect(normalizeCursorModelIds([{ id: "m1" }, { id: "" }, { nope: 1 }])).toEqual(["m1"]);
    expect(normalizeCursorModelIds({ items: [{ id: "x" }] })).toEqual(["x"]);
    expect(normalizeCursorModelIds({ data: ["y"] })).toEqual(["y"]);
    expect(normalizeCursorModelIds(undefined)).toEqual([]);
    expect(normalizeCursorModelIds("nope")).toEqual([]);
  });

  test("live ids win, fallback fills only when empty", () => {
    expect(cursorModelsWithFallback(["m1"])).toEqual([{ id: "m1", fallback: false }]);
    expect(cursorModelsWithFallback([], ["f1"])).toEqual([{ id: "f1", fallback: true }]);
  });
});

describe("cursorAgentRow", () => {
  test("surfaces id, mode, status and link", () => {
    const row = cursorAgentRow({
      id: "bc-1",
      mode: "remote",
      status: "RUNNING",
      prompt: "Add dark mode to the settings page",
      branch: "cursor/abc",
    });
    expect(row.title).toContain("bc-1");
    expect(row.title).toContain("remote");
    expect(row.description).toContain("dark mode");
    expect(row.footer).toContain("RUNNING");
    expect(row.footer).toContain("cursor/abc");
  });

  test("truncates long prompts", () => {
    const row = cursorAgentRow({ id: "local-1", mode: "local", status: "FINISHED", prompt: "x".repeat(200) });
    expect(row.description.length).toBeLessThanOrEqual(64);
  });
});

describe("cursor menu header", () => {
  test("shows the stored launch location with the toggle hint", async () => {
    const { formatCursorMenuHeader } = await import("../src/menu.ts");
    const cloud = formatCursorMenuHeader({ connected: true, defaultMode: "remote" });
    expect(cloud).toContain("Launch location: Cursor Cloud");
    expect(cloud).toContain("ctrl+l");
    const local = formatCursorMenuHeader({ connected: true, defaultMode: "local" });
    expect(local).toContain("Launch location: this PC");
    const unset = formatCursorMenuHeader({ connected: true });
    expect(unset).not.toContain("Launch location");
  });
});
