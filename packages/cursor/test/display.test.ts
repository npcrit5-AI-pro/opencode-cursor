import { describe, expect, test } from "bun:test";
import { cursorCommandInstruction } from "../src/display.js";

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
