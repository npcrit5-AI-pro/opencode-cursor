import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CURSOR_BUILTIN_DEFAULT_MODEL, resolveLaunchModel } from "../src/config.js";
import { CURSOR_FALLBACK_MODELS, cursorLaunchCommand } from "../src/menu.js";

describe("built-in fallback default model", () => {
  test("builtin constant is muse-spark-1.3 and leads the fallback list", () => {
    expect(CURSOR_BUILTIN_DEFAULT_MODEL).toBe("muse-spark-1.3");
    expect(CURSOR_FALLBACK_MODELS[0]).toBe(CURSOR_BUILTIN_DEFAULT_MODEL);
    expect(new Set(CURSOR_FALLBACK_MODELS).size).toBe(CURSOR_FALLBACK_MODELS.length);
  });

  test("resolveLaunchModel falls back to the builtin when nothing is configured", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-builtin-"));
    const cwd = path.join(home, "proj");
    expect(await resolveLaunchModel(undefined, { home, cwd, env: {} })).toBe("muse-spark-1.3");
    expect(await resolveLaunchModel("other-model", { home, cwd, env: {} })).toBe("other-model");
  });

  test("menu launches carry an explicit model", () => {
    expect(cursorLaunchCommand({ prompt: "do things", remote: false, model: "muse-spark-1.3" })).toBe(
      "/cursor launch do things --model muse-spark-1.3",
    );
  });
});
