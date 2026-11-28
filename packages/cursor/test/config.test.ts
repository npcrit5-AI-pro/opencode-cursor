import { describe, expect, test } from "bun:test"
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  CURSOR_DEFAULT_MODEL_ENV,
  CURSOR_DEFAULT_MODE_ENV,
  parseDefaultModel,
  parseDefaultMode,
  readDefaultModel,
  readDefaultMode,
  resolveLaunchModel,
  resolveLaunchMode,
  writeDefaultModel,
  writeDefaultMode,
} from "../src/config.ts"

describe("parseDefaultModel", () => {
  test("trims and rejects empty values", () => {
    expect(parseDefaultModel(" muse-spark-1.3 ")).toBe("muse-spark-1.3")
    expect(parseDefaultModel("")).toBeUndefined()
    expect(parseDefaultModel("   ")).toBeUndefined()
    expect(parseDefaultModel(undefined)).toBeUndefined()
  })
})

describe("read/write default model", () => {
  test("env wins, then project config, then global, then settings, then TUI storage", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-cfg-"))
    const cwd = path.join(home, "proj")
    await mkdir(cwd, { recursive: true })
    await mkdir(path.join(home, ".config", "opencode"), { recursive: true })
    await mkdir(path.join(home, ".local", "share", "opencode"), { recursive: true })
    await mkdir(path.join(home, ".local", "state", "opencode", "latest", "tui"), { recursive: true })

    await writeFile(
      path.join(home, ".local", "state", "opencode", "latest", "tui", "cursor.json"),
      JSON.stringify({ defaultModel: "from-tui" }),
    )
    expect(await readDefaultModel({ home, cwd, env: {} })).toBe("from-tui")

    await writeFile(
      path.join(home, ".local", "share", "opencode", "cursor-settings.json"),
      JSON.stringify({ defaultModel: "from-settings" }),
    )
    expect(await readDefaultModel({ home, cwd, env: {} })).toBe("from-settings")

    await writeFile(
      path.join(home, ".config", "opencode", "opencode.json"),
      JSON.stringify({ cursor: { defaultModel: "from-global" } }),
    )
    expect(await readDefaultModel({ home, cwd, env: {} })).toBe("from-global")

    await writeFile(path.join(cwd, "opencode.json"), JSON.stringify({ cursor: { defaultModel: "from-project" } }))
    expect(await readDefaultModel({ home, cwd, env: {} })).toBe("from-project")

    expect(
      await readDefaultModel({ home, cwd, env: { [CURSOR_DEFAULT_MODEL_ENV]: "from-env" } }),
    ).toBe("from-env")
  })

  test("writeDefaultModel persists settings, TUI storage, and global config", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-write-"))
    const written = await writeDefaultModel("muse-spark-1.3", { home })
    expect(written).toBe("muse-spark-1.3")
    expect(await readDefaultModel({ home, cwd: home, env: {} })).toBe("muse-spark-1.3")

    const settings = JSON.parse(
      await readFile(path.join(home, ".local", "share", "opencode", "cursor-settings.json"), "utf8"),
    )
    expect(settings.defaultModel).toBe("muse-spark-1.3")
    const tui = JSON.parse(
      await readFile(path.join(home, ".local", "state", "opencode", "latest", "tui", "cursor.json"), "utf8"),
    )
    expect(tui.defaultModel).toBe("muse-spark-1.3")
    const global = JSON.parse(await readFile(path.join(home, ".config", "opencode", "opencode.json"), "utf8"))
    expect(global.cursor.defaultModel).toBe("muse-spark-1.3")
  })

  test("resolveLaunchModel prefers an explicit override", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-resolve-"))
    await writeDefaultModel("muse-spark-1.3", { home, includeGlobalConfig: false })
    expect(await resolveLaunchModel(undefined, { home, cwd: home, env: {} })).toBe("muse-spark-1.3")
    expect(await resolveLaunchModel("composer-2.5", { home, cwd: home, env: {} })).toBe("composer-2.5")
  })
})

describe("parseDefaultMode", () => {
  test("accepts local and remote only", () => {
    expect(parseDefaultMode("local")).toBe("local")
    expect(parseDefaultMode(" Remote ")).toBe("remote")
    expect(parseDefaultMode("cloud")).toBeUndefined()
    expect(parseDefaultMode("")).toBeUndefined()
    expect(parseDefaultMode(undefined)).toBeUndefined()
  })
})

describe("read/write default mode", () => {
  test("env wins, then project config, then global, then settings, then TUI storage", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-mode-"))
    const cwd = path.join(home, "proj")
    await mkdir(cwd, { recursive: true })
    await mkdir(path.join(home, ".config", "opencode"), { recursive: true })
    await mkdir(path.join(home, ".local", "share", "opencode"), { recursive: true })
    await mkdir(path.join(home, ".local", "state", "opencode", "latest", "tui"), { recursive: true })

    await writeFile(
      path.join(home, ".local", "state", "opencode", "latest", "tui", "cursor.json"),
      JSON.stringify({ defaultMode: "remote" }),
    )
    expect(await readDefaultMode({ home, cwd, env: {} })).toBe("remote")

    await writeFile(
      path.join(home, ".local", "share", "opencode", "cursor-settings.json"),
      JSON.stringify({ defaultMode: "local" }),
    )
    expect(await readDefaultMode({ home, cwd, env: {} })).toBe("local")

    await writeFile(
      path.join(home, ".config", "opencode", "opencode.json"),
      JSON.stringify({ cursor: { defaultMode: "remote" } }),
    )
    expect(await readDefaultMode({ home, cwd, env: {} })).toBe("remote")

    await writeFile(path.join(cwd, "opencode.json"), JSON.stringify({ cursor: { defaultMode: "local" } }))
    expect(await readDefaultMode({ home, cwd, env: {} })).toBe("local")

    expect(await readDefaultMode({ home, cwd, env: { [CURSOR_DEFAULT_MODE_ENV]: "remote" } })).toBe("remote")
  })

  test("writeDefaultMode persists settings, TUI storage, and global config", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-mode-write-"))
    expect(await writeDefaultMode("remote", { home })).toBe("remote")
    expect(await readDefaultMode({ home, cwd: home, env: {} })).toBe("remote")

    const settings = JSON.parse(
      await readFile(path.join(home, ".local", "share", "opencode", "cursor-settings.json"), "utf8"),
    )
    expect(settings.defaultMode).toBe("remote")
    const tui = JSON.parse(
      await readFile(path.join(home, ".local", "state", "opencode", "latest", "tui", "cursor.json"), "utf8"),
    )
    expect(tui.defaultMode).toBe("remote")
    const global = JSON.parse(await readFile(path.join(home, ".config", "opencode", "opencode.json"), "utf8"))
    expect(global.cursor.defaultMode).toBe("remote")
  })

  test("resolveLaunchMode defaults to local", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "occ-cursor-mode-resolve-"))
    expect(await resolveLaunchMode(undefined, { home, cwd: home, env: {} })).toBe("local")
    expect(await resolveLaunchMode("remote", { home, cwd: home, env: {} })).toBe("remote")
    expect(await resolveLaunchMode("bogus", { home, cwd: home, env: {} })).toBe("local")
  })
})
