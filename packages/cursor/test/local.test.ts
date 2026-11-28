import { afterEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentSpawnTarget,
  buildAgentArgs,
  followupLocalArgs,
  isAgentCliAvailable,
  launchLocalAgent,
  parseStreamJson,
  refreshLocalRecord,
  type SpawnFn,
} from "../src/local.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

class FakeStdio extends EventEmitter {}
class FakeChild extends EventEmitter {
  stdout = new FakeStdio();
  stderr = new FakeStdio();
  pid = 4242;
  killed = false;
  kill() {
    this.killed = true;
    return true;
  }
}

function fakeSpawn(onSpawn?: (child: FakeChild, command: string, args: string[]) => void): SpawnFn & { child: FakeChild; command?: string; args?: string[] } {
  const child = new FakeChild();
  const fn = ((command: string, args: string[], _options: unknown) => {
    fn.command = command;
    fn.args = args;
    fn.child = child;
    onSpawn?.(child, command, args);
    return child as never;
  }) as unknown as SpawnFn & { child: FakeChild; command?: string; args?: string[] };
  fn.child = child;
  return fn;
}

describe("local runner", () => {
  test("buildAgentArgs orders flags before prompt", () => {
    expect(buildAgentArgs({ prompt: "hi" })).toEqual(["-p", "--output-format", "stream-json", "hi"]);
    expect(buildAgentArgs({ prompt: "hi", model: "m", force: true, extraArgs: ["--trust"] })).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--model",
      "m",
      "--force",
      "--trust",
      "hi",
    ]);
  });

  test("parseStreamJson finds terminal result and session id", () => {
    const parsed = parseStreamJson([
      JSON.stringify({ type: "assistant", text: "working…", session_id: "sess-1" }),
      JSON.stringify({ type: "tool_call", callId: "1", name: "read", status: "completed" }),
      JSON.stringify({ type: "result", subtype: "success", result: "done!", session_id: "sess-1" }),
    ]);
    expect(parsed).toEqual({ text: "done!", sessionID: "sess-1" });
  });

  test("parseStreamJson tolerates garbage lines", () => {
    expect(parseStreamJson(["not json", "", "  "])).toEqual({ text: "", sessionID: undefined });
  });

  test("followupLocalArgs resumes the session", () => {
    expect(followupLocalArgs("sess-1", "more please")).toEqual([
      "--resume",
      "sess-1",
      "-p",
      "--output-format",
      "stream-json",
      "more please",
    ]);
  });

  test("launchLocalAgent spawns agent in cwd and resolves result", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cursor-local-"));
    dirs.push(dir);
    process.env.XDG_DATA_HOME = dir;
    const spawnFn = fakeSpawn((child) => {
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from(JSON.stringify({ type: "result", result: "all done", session_id: "sess-9" }) + "\n"));
        child.emit("exit", 0);
      });
    });
    const handle = await launchLocalAgent({ prompt: "do it", cwd: "/work", spawnFn, env: { ...process.env } });
    expect(spawnFn.command).toBe("agent");
    expect(spawnFn.args).toEqual(["-p", "--output-format", "stream-json", "do it"]);
    expect(handle.record.mode).toBe("local");
    expect(handle.record.path).toBe("/work");
    await expect(handle.done).resolves.toBe("all done");
    expect(handle.sessionID()).toBe("sess-9");
    delete process.env.XDG_DATA_HOME;
  });

  test("launchLocalAgent rejects when the binary is missing", async () => {
    const spawnFn = (() => {
      throw new Error("spawn agent ENOENT");
    }) as unknown as SpawnFn;
    await expect(launchLocalAgent({ prompt: "x", cwd: "/work", spawnFn })).rejects.toThrow(/agent/);
  });

  test("isAgentCliAvailable true/false", async () => {
    const ok = fakeSpawn((child) => queueMicrotask(() => child.emit("exit", 0)));
    expect(await isAgentCliAvailable(ok)).toBe(true);
    const bad = fakeSpawn((child) => queueMicrotask(() => child.emit("exit", 1)));
    expect(await isAgentCliAvailable(bad)).toBe(false);
  });

  test("refreshLocalRecord discovers session id and marks dead pids", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cursor-refresh-"));
    dirs.push(dir);
    const logFile = join(dir, "run.log");
    writeFileSync(logFile, JSON.stringify({ type: "result", result: "finished work", session_id: "sess-7" }) + "\n");
    const refreshed = await refreshLocalRecord({
      id: "local-x",
      mode: "local",
      path: "/work",
      prompt: "p",
      status: "RUNNING",
      createdAt: "t",
      updatedAt: "t",
      pid: 999999999,
      logFile,
    });
    expect(refreshed.sessionID).toBe("sess-7");
    expect(refreshed.lastResult).toBe("finished work");
    expect(refreshed.status).toBe("FINISHED");
  });
});

describe("agentSpawnTarget", () => {
  test("uses the plain agent binary off windows", () => {
    expect(agentSpawnTarget("linux", {})).toEqual({ command: "agent", shell: false });
    expect(agentSpawnTarget("darwin", {})).toEqual({ command: "agent", shell: false });
  });

  test("win32 resolves agent.cmd from PATH and needs a shell", () => {
    const dir = mkdtempSync(join(tmpdir(), "cursor-win-"));
    dirs.push(dir);
    writeFileSync(join(dir, "agent.cmd"), "@echo off");
    const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(agentSpawnTarget("win32", env)).toEqual({ command: join(dir, "agent.cmd"), shell: true });
  });

  test("win32 prefers agent.exe without a shell", () => {
    const dir = mkdtempSync(join(tmpdir(), "cursor-winexe-"));
    dirs.push(dir);
    writeFileSync(join(dir, "agent.exe"), "MZ");
    const env = { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" };
    expect(agentSpawnTarget("win32", env)).toEqual({ command: join(dir, "agent.exe"), shell: false });
  });

  test("win32 without a PATH match falls back to shell resolution", () => {
    expect(agentSpawnTarget("win32", { PATH: "", PATHEXT: ".COM;.EXE;.BAT;.CMD" })).toEqual({
      command: "agent",
      shell: true,
    });
  });

  test("launchLocalAgent passes the win32 command and shell flag to spawn", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cursor-winshell-"));
    dirs.push(dir);
    writeFileSync(join(dir, "agent.cmd"), "@echo off");
    process.env.XDG_DATA_HOME = dir;
    let captured: { command?: string; shell?: boolean } = {};
    const spawnFn = ((command: string, _args: string[], options: { shell?: boolean }) => {
      captured = { command, shell: options.shell };
      const child = new FakeChild();
      queueMicrotask(() => child.emit("exit", 0));
      return child as never;
    }) as unknown as SpawnFn;
    const handle = await launchLocalAgent({
      prompt: "hi",
      cwd: "/work",
      spawnFn,
      platform: "win32",
      env: { PATH: dir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
    });
    expect(captured.command).toBe(join(dir, "agent.cmd"));
    expect(captured.shell).toBe(true);
    await expect(handle.done).resolves.toBe("");
    delete process.env.XDG_DATA_HOME;
  });
});
