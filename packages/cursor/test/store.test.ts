import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, newLocalID } from "../src/store.js";
import type { AgentRecord } from "../src/store.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function store(): AgentStore {
  const dir = mkdtempSync(join(tmpdir(), "cursor-store-"));
  dirs.push(dir);
  return new AgentStore(join(dir, "agents.json"));
}

function record(id: string): AgentRecord {
  return {
    id,
    mode: "local",
    path: "/repo",
    prompt: "do things",
    status: "RUNNING",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe("AgentStore", () => {
  test("upsert/get/list/remove", async () => {
    const s = store();
    expect(await s.list()).toEqual([]);
    await s.upsert(record("local-a"));
    await s.upsert(record("local-b"));
    expect((await s.list()).map((r) => r.id).sort()).toEqual(["local-a", "local-b"]);
    expect((await s.get("local-a"))?.prompt).toBe("do things");
    await s.upsert({ ...record("local-a"), status: "FINISHED" });
    expect((await s.get("local-a"))?.status).toBe("FINISHED");
    expect(await s.remove("local-a")).toBe(true);
    expect(await s.remove("local-a")).toBe(false);
    expect(await s.get("local-a")).toBeUndefined();
  });

  test("newLocalID is unique-ish", () => {
    expect(newLocalID()).not.toBe(newLocalID());
  });
});
