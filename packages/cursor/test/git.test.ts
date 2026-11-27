import { describe, expect, test } from "bun:test";
import { getBranch, getRepoUrl, isDirty, normalizeRemoteUrl, type GitRunner } from "../src/git.js";

function stub(outputs: Record<string, string>, failOn: string[] = []): { run: GitRunner; calls: string[][] } {
  const calls: string[][] = [];
  const run: GitRunner = async (args, _cwd) => {
    calls.push(args);
    const key = args.join(" ");
    if (failOn.includes(key)) throw new Error(`git ${key} failed`);
    return { stdout: outputs[key] ?? "", stderr: "" };
  };
  return { run, calls };
}

describe("git helpers", () => {
  test("normalizeRemoteUrl handles ssh and .git suffix", () => {
    expect(normalizeRemoteUrl("git@github.com:acme/repo.git")).toBe("https://github.com/acme/repo");
    expect(normalizeRemoteUrl("https://github.com/acme/repo.git")).toBe("https://github.com/acme/repo");
    expect(normalizeRemoteUrl("https://github.com/acme/repo")).toBe("https://github.com/acme/repo");
  });

  test("getRepoUrl / getBranch / isDirty", async () => {
    const { run } = stub({
      "remote get-url origin": "git@github.com:acme/repo.git\n",
      "branch --show-current": "feature/x\n",
      "status --porcelain": " M src/a.ts\n",
    });
    expect(await getRepoUrl("/repo", run)).toBe("https://github.com/acme/repo");
    expect(await getBranch("/repo", run)).toBe("feature/x");
    expect(await isDirty("/repo", run)).toBe(true);
  });

  test("missing git data degrades to undefined/false", async () => {
    const { run } = stub({}, ["remote get-url origin", "branch --show-current", "status --porcelain"]);
    expect(await getRepoUrl("/repo", run)).toBeUndefined();
    expect(await getBranch("/repo", run)).toBeUndefined();
    expect(await isDirty("/repo", run)).toBe(false);
  });
});
