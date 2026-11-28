import { describe, expect, test } from "bun:test";
import { CursorClient } from "../src/api.js";
import { pullAgentBranch } from "../src/sync.js";
import { describeRemoteAgent, launchRemoteAgent, waitForRun } from "../src/remote.js";
import { cursorCommandInstruction, formatAgentTable, statusLine } from "../src/display.js";
import type { GitRunner } from "../src/git.js";

function stubGit(outputs: Record<string, string>, failDirty = false): { run: GitRunner; calls: string[][] } {
  const calls: string[][] = [];
  const run: GitRunner = async (args, _cwd) => {
    calls.push(args);
    const key = args.join(" ");
    if (key === "status --porcelain") return { stdout: failDirty ? "" : " M x\n", stderr: "" };
    return { stdout: outputs[key] ?? "", stderr: "" };
  };
  return { run, calls };
}

describe("sync", () => {
  test("pull merges after fetch, refuses dirty trees", async () => {
    const { run, calls } = stubGit({});
    const result = await pullAgentBranch({ cwd: "/repo", branch: "cursor/feat-1", run, force: true });
    expect(result).toEqual({ branch: "cursor/feat-1", strategy: "merge", merged: true });
    expect(calls.map((c) => c.join(" "))).toEqual([
      "status --porcelain",
      "fetch origin cursor/feat-1",
      "merge --no-edit origin/cursor/feat-1",
    ]);
  });

  test("dirty worktree blocks without --force", async () => {
    const { run } = stubGit({});
    await expect(pullAgentBranch({ cwd: "/repo", branch: "cursor/feat-1", run })).rejects.toThrow(/uncommitted/);
  });

  test("checkout strategy checks out the branch", async () => {
    const { run, calls } = stubGit({});
    const result = await pullAgentBranch({ cwd: "/repo", branch: "cursor/feat-1", strategy: "checkout", force: true, run });
    expect(result.strategy).toBe("checkout");
    expect(calls.map((c) => c.join(" "))).toContain("checkout cursor/feat-1");
  });

  test("missing branch errors", async () => {
    const { run } = stubGit({});
    await expect(pullAgentBranch({ cwd: "/repo", branch: "", force: true, run })).rejects.toThrow(/not pushed/);
  });
});

describe("remote orchestration", () => {
  const agent = {
    id: "bc-1",
    name: "Fix",
    status: "ACTIVE" as const,
    url: "https://cursor.com/agents/bc-1",
    createdAt: "t",
    updatedAt: "t",
    latestRunId: "run-1",
  };

  function clientFor(runs: Record<string, unknown>) {
    return new CursorClient({
      apiKey: "k",
      fetchFn: async (url) => {
        if (url.endsWith("/v1/agents") && !url.includes("bc-")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ agent, run: runs["initial"] }) };
        }
        const match = url.match(/agents\/([^/]+)(\/runs\/([^/]+))?/);
        const run = runs[match?.[3] ?? "initial"];
        return { ok: true, status: 200, text: async () => JSON.stringify(run) };
      },
    });
  }

  test("launchRemoteAgent without wait returns immediately", async () => {
    const client = clientFor({ initial: { id: "run-1", agentId: "bc-1", status: "RUNNING", createdAt: "t", updatedAt: "t" } });
    const { run } = await launchRemoteAgent(client, { prompt: "hi", repos: [{ url: "https://github.com/a/b" }] });
    expect(run.status).toBe("RUNNING");
  });

  test("waitForRun polls until terminal", async () => {
    let calls = 0;
    const client = new CursorClient({
      apiKey: "k",
      fetchFn: async () => {
        calls += 1;
        const status = calls < 3 ? "RUNNING" : "FINISHED";
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: "run-1", agentId: "bc-1", status, createdAt: "t", updatedAt: "t", result: calls < 3 ? undefined : "ok" }) };
      },
    });
    const run = await waitForRun(client, "bc-1", "run-1", { pollIntervalMs: 1 });
    expect(run.status).toBe("FINISHED");
    expect(calls).toBe(3);
  });

  test("describeRemoteAgent merges agent + run git info", async () => {
    const client = new CursorClient({
      apiKey: "k",
      fetchFn: async (url) => {
        if (url.endsWith("/agents/bc-1")) return { ok: true, status: 200, text: async () => JSON.stringify(agent) };
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: "run-1",
              agentId: "bc-1",
              status: "FINISHED",
              createdAt: "t",
              updatedAt: "t",
              result: "done",
              git: { branches: [{ repoUrl: "github.com/a/b", branch: "cursor/fix-1", prUrl: "https://github.com/a/b/pull/7" }] },
            }),
        };
      },
    });
    const display = await describeRemoteAgent(client, "bc-1");
    expect(display.branches).toEqual([
      { repoUrl: "github.com/a/b", branch: "cursor/fix-1", prUrl: "https://github.com/a/b/pull/7" },
    ]);
    expect(display.result).toBe("done");
  });
});

describe("display + slash command", () => {
  test("statusLine never leaks keys and mentions local runner", () => {
    const line = statusLine({ apiKey: "shh", source: "file" }, true);
    expect(line).not.toContain("shh");
    expect(line).toContain("file");
    expect(line).toContain("Local runner: available");
  });

  test("statusLine includes default model when provided and still hides the key", () => {
    const line = statusLine({ apiKey: "shh", source: "stored" }, true, "muse-spark-1.3");
    expect(line).not.toContain("shh");
    expect(line).toContain("Default model: muse-spark-1.3");
  });

  test("formatAgentTable shows mode/path/link columns", () => {
    const table = formatAgentTable([
      { id: "local-a", mode: "local", path: "/repo", prompt: "p", status: "RUNNING", createdAt: "t", updatedAt: "t", sessionID: "s-1" },
      { id: "bc-1", mode: "remote", path: "/repo", prompt: "p", status: "FINISHED", createdAt: "t", updatedAt: "t", url: "https://cursor.com/agents/bc-1", branch: "cursor/x" },
    ]);
    expect(table).toContain("MODE");
    expect(table).toContain("local-a");
    expect(table).toContain("cursor/x");
  });

  test("cursorCommandInstruction routes subcommands", () => {
    expect(cursorCommandInstruction("launch Add tests --remote")).toContain('mode "remote"');
    expect(cursorCommandInstruction("list")).toContain("cursor_list_agents");
    expect(cursorCommandInstruction("status bc-1")).toContain("bc-1");
    expect(cursorCommandInstruction("bogus")).toContain("Available:");
    expect(cursorCommandInstruction("launch")).toContain("needs a prompt");
  });
});
