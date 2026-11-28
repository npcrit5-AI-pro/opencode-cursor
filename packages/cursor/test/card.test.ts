import { describe, expect, test } from "bun:test";
import { describeCursorLaunch, isTerminalCursorStatus, parseCursorAgentID } from "../src/card.ts";

describe("parseCursorAgentID", () => {
  test("finds local and cloud ids in tool output", () => {
    expect(parseCursorAgentID("Launched local Cursor agent local-abc123. Working")).toBe("local-abc123");
    expect(parseCursorAgentID("Launched remote Cursor agent bc-def-456 (run RUNNING).")).toBe("bc-def-456");
    expect(parseCursorAgentID("nothing here")).toBeUndefined();
    expect(parseCursorAgentID(undefined)).toBeUndefined();
  });
});

describe("isTerminalCursorStatus", () => {
  test("treats finished, error and cancelled as terminal", () => {
    expect(isTerminalCursorStatus("FINISHED")).toBe(true);
    expect(isTerminalCursorStatus("ERROR")).toBe(true);
    expect(isTerminalCursorStatus("CANCELLED")).toBe(true);
    expect(isTerminalCursorStatus("RUNNING")).toBe(false);
    expect(isTerminalCursorStatus(undefined)).toBe(false);
  });
});

const base = { path: "/work", prompt: "do things", createdAt: "t", updatedAt: "t" } as const;

describe("describeCursorLaunch", () => {
  test("local running card names the folder", () => {
    const card = describeCursorLaunch({
      input: { prompt: "do things", mode: "local" },
      metadata: { cursorAgentID: "local-1", cursorMode: "local" },
      record: { ...base, id: "local-1", mode: "local", path: "/home/user/proj", status: "RUNNING" },
    });
    expect(card.kind).toBe("local");
    expect(card.status).toBe("running");
    expect(card.title).toBe("💻 Local agent running in proj");
  });

  test("local done card shows a check", () => {
    const card = describeCursorLaunch({
      record: { ...base, id: "local-1", mode: "local", status: "FINISHED" },
    });
    expect(card.status).toBe("done");
    expect(card.title).toBe("✓ Local agent finished");
  });

  test("remote running card shows model and repo@branch", () => {
    const card = describeCursorLaunch({
      input: {
        prompt: "ship it",
        mode: "remote",
        model: "muse-spark-1.3",
        repo: "https://github.com/acme/app.git",
        ref: "main",
      },
      metadata: { cursorAgentID: "bc-1", cursorMode: "remote" },
      record: { ...base, id: "bc-1", mode: "remote", status: "RUNNING", url: "https://cursor.com/a/bc-1" },
    });
    expect(card.kind).toBe("remote");
    expect(card.status).toBe("running");
    expect(card.title).toBe("☁ Cloud agent launched · muse-spark-1.3 · acme/app@main");
    expect(card.url).toBe("https://cursor.com/a/bc-1");
  });

  test("remote failed card shows a cross and keeps the PR link", () => {
    const card = describeCursorLaunch({
      metadata: { cursorAgentID: "bc-2", cursorMode: "remote" },
      record: { ...base, id: "bc-2", mode: "remote", status: "ERROR", prUrl: "https://github.com/acme/app/pull/7" },
    });
    expect(card.status).toBe("failed");
    expect(card.title).toBe("✗ Cloud agent failed");
    expect(card.prUrl).toBe("https://github.com/acme/app/pull/7");
  });

  test("agent id falls back to the tool output text", () => {
    const card = describeCursorLaunch({
      input: { mode: "remote" },
      output: "Launched remote Cursor agent bc-77 (run RUNNING). URL: https://cursor.com/a/bc-77.",
    });
    expect(card.agentID).toBe("bc-77");
    expect(card.kind).toBe("remote");
  });

  test("live API snapshots override the stored status", () => {
    const card = describeCursorLaunch({
      metadata: { cursorAgentID: "bc-3", cursorMode: "remote" },
      record: { ...base, id: "bc-3", mode: "remote", status: "RUNNING" },
      display: {
        id: "bc-3",
        name: "agent",
        status: "done",
        url: "https://cursor.com/a/bc-3",
        runStatus: "completed",
        branches: [{ repoUrl: "https://github.com/acme/app", branch: "work", prUrl: "https://github.com/acme/app/pull/9" }],
      },
    });
    expect(card.status).toBe("done");
    expect(card.title).toBe("✓ Cloud agent finished");
    expect(card.prUrl).toBe("https://github.com/acme/app/pull/9");
  });
});
