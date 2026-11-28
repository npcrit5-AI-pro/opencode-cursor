import { describe, expect, test } from "bun:test";
import { cursorCommandInstruction, shortRepoLabel } from "../src/display.js";

describe("cursorCommandInstruction launch", () => {
  test("defaults to local mode with the full prompt", () => {
    const instruction = cursorCommandInstruction("launch Add a README");
    expect(instruction).toContain('mode "local"');
    expect(instruction).toContain("Add a README");
    expect(instruction).not.toContain("model");
  });

  test("parses --remote and --model anywhere", () => {
    const instruction = cursorCommandInstruction("launch --model auto Add a README --remote");
    expect(instruction).toContain('mode "remote"');
    expect(instruction).toContain('model "auto"');
    expect(instruction).toContain("Add a README");
    expect(instruction).not.toContain("--remote");
    expect(instruction).not.toContain("--model");
  });

  test("needs a prompt even when only flags are given", () => {
    expect(cursorCommandInstruction("launch --remote")).toContain("needs a prompt");
  });

  test("typed subcommands still route to tools", () => {
    expect(cursorCommandInstruction("status bc-1")).toContain('id "bc-1"');
    expect(cursorCommandInstruction("list")).toContain("cursor_list_agents");
  });
});

describe("shortRepoLabel", () => {
  test("shortens https and ssh remote urls to owner/repo", () => {
    expect(shortRepoLabel("https://github.com/acme/app.git")).toBe("acme/app");
    expect(shortRepoLabel("https://github.com/acme/app")).toBe("acme/app");
    expect(shortRepoLabel("git@github.com:acme/app.git")).toBe("acme/app");
    expect(shortRepoLabel("ssh://git@github.com/acme/app.git")).toBe("acme/app");
  });

  test("keeps nested groups to the last two segments", () => {
    expect(shortRepoLabel("https://gitlab.example.com/group/sub/app")).toBe("sub/app");
  });

  test("returns undefined for missing or unparseable urls", () => {
    expect(shortRepoLabel(undefined)).toBeUndefined();
    expect(shortRepoLabel("")).toBeUndefined();
    expect(shortRepoLabel("just-a-name")).toBeUndefined();
  });
});
