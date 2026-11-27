import { describe, expect, test } from "bun:test";
import { CursorApiError, CursorClient, isTerminalRunStatus } from "../src/api.js";
import type { FetchFn } from "../src/api.js";

function mockFetch(handler: (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => { status: number; body: unknown }): FetchFn {
  return async (url, init) => {
    const result = handler(url, init);
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      text: async () => (typeof result.body === "string" ? result.body : JSON.stringify(result.body)),
    };
  };
}

describe("CursorClient", () => {
  test("createAgent posts prompt + repo and uses Basic auth by default", async () => {
    let seen: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } } | undefined;
    const fetchFn = mockFetch((url, init) => {
      seen = { url, init };
      return {
        status: 200,
        body: {
          agent: { id: "bc-1", name: "Docs", status: "ACTIVE", url: "https://cursor.com/agents/bc-1", createdAt: "t", updatedAt: "t" },
          run: { id: "run-1", agentId: "bc-1", status: "CREATING", createdAt: "t", updatedAt: "t" },
        },
      };
    });
    const client = new CursorClient({ apiKey: "secret-key", fetchFn });
    const result = await client.createAgent({
      prompt: "Add a README",
      repos: [{ url: "https://github.com/acme/repo", startingRef: "main" }],
      autoCreatePR: true,
    });
    expect(result.agent.id).toBe("bc-1");
    expect(seen?.url).toBe("https://api.cursor.com/v1/agents");
    expect(seen?.init?.method).toBe("POST");
    const body = JSON.parse(seen!.init!.body!);
    expect(body.prompt.text).toBe("Add a README");
    expect(body.repos).toEqual([{ url: "https://github.com/acme/repo", startingRef: "main" }]);
    expect(body.autoCreatePR).toBe(true);
    expect(seen?.init?.headers?.["Authorization"]).toBe(`Basic ${Buffer.from("secret-key:").toString("base64")}`);
  });

  test("supports Bearer auth scheme", async () => {
    let auth: string | undefined;
    const fetchFn = mockFetch((_url, init) => {
      auth = init?.headers?.["Authorization"];
      return { status: 200, body: { items: [], nextCursor: undefined } };
    });
    await new CursorClient({ apiKey: "k", authScheme: "bearer", fetchFn }).listAgents();
    expect(auth).toBe("Bearer k");
  });

  test("maps API errors to CursorApiError with code", async () => {
    const fetchFn = mockFetch(() => ({
      status: 409,
      body: { error: { code: "agent_busy", message: "Another run is active" } },
    }));
    const client = new CursorClient({ apiKey: "k", fetchFn });
    const error = await client.createRun("bc-1", { prompt: "hi" }).catch((e) => e);
    expect(error).toBeInstanceOf(CursorApiError);
    expect((error as CursorApiError).code).toBe("agent_busy");
    expect((error as CursorApiError).status).toBe(409);
  });

  test("listAgents passes limit and follow-up uses steer delivery", async () => {
    const seen: string[] = [];
    const bodies: string[] = [];
    const fetchFn = mockFetch((url, init) => {
      seen.push(url);
      if (init?.body) bodies.push(init.body);
      return { status: 200, body: { items: [] } };
    });
    const client = new CursorClient({ apiKey: "k", fetchFn });
    await client.listAgents({ limit: 5 });
    expect(seen[0]).toBe("https://api.cursor.com/v1/agents?limit=5");
    await client.createRun("bc-9", { prompt: "also do X", steer: true });
    expect(seen[1]).toBe("https://api.cursor.com/v1/agents/bc-9/runs");
    expect(JSON.parse(bodies[0]!).delivery).toBe("steer");
  });

  test("isTerminalRunStatus", () => {
    expect(isTerminalRunStatus("FINISHED")).toBe(true);
    expect(isTerminalRunStatus("ERROR")).toBe(true);
    expect(isTerminalRunStatus("CANCELLED")).toBe(true);
    expect(isTerminalRunStatus("EXPIRED")).toBe(true);
    expect(isTerminalRunStatus("RUNNING")).toBe(false);
    expect(isTerminalRunStatus("CREATING")).toBe(false);
  });
});
