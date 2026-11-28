import { promises as fs } from "node:fs"
import os from "node:os"
import path from "node:path"
import { dataDir } from "./auth.js"

export const CURSOR_DEFAULT_MODEL_ENV = "CURSOR_DEFAULT_MODEL"
export const CURSOR_SETTINGS_FILE = "cursor-settings.json"
/** Built-in fallback when no default model is configured anywhere. */
export const CURSOR_BUILTIN_DEFAULT_MODEL = "muse-spark-1.3"

export function settingsFilePath(home = os.homedir()): string {
  return path.join(dataDir(home), CURSOR_SETTINGS_FILE)
}

export function globalOpencodeConfigPath(home = os.homedir()): string {
  return path.join(home, ".config", "opencode", "opencode.json")
}

export function tuiCursorSettingsPath(
  home = os.homedir(),
  channel = process.env.OPENCODE_CHANNEL || "latest",
): string {
  const stateBase = process.env.XDG_STATE_HOME ?? path.join(home, ".local", "state")
  return path.join(stateBase, "opencode", channel, "tui", "cursor.json")
}

export function parseDefaultModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

async function readJson(file: string): Promise<unknown | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"))
  } catch {
    return undefined
  }
}

function defaultModelFromUnknown(raw: unknown): string | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const rec = raw as Record<string, unknown>
  const direct = parseDefaultModel(rec.defaultModel)
  if (direct) return direct
  if (rec.cursor && typeof rec.cursor === "object") {
    return parseDefaultModel((rec.cursor as Record<string, unknown>).defaultModel)
  }
  return undefined
}

function projectConfigFiles(cwd: string): string[] {
  return [
    path.join(cwd, "opencode.json"),
    path.join(cwd, "opencode.jsonc"),
    path.join(cwd, ".opencode", "opencode.json"),
    path.join(cwd, ".opencode", "opencode.jsonc"),
  ]
}

export async function readDefaultModel(options?: {
  cwd?: string
  home?: string
  env?: NodeJS.ProcessEnv
  channel?: string
}): Promise<string | undefined> {
  const env = options?.env ?? process.env
  const home = options?.home ?? os.homedir()
  const cwd = options?.cwd ?? process.cwd()
  const fromEnv = parseDefaultModel(env[CURSOR_DEFAULT_MODEL_ENV])
  if (fromEnv) return fromEnv

  for (const file of projectConfigFiles(cwd)) {
    const value = defaultModelFromUnknown(await readJson(file))
    if (value) return value
  }

  const globalValue = defaultModelFromUnknown(await readJson(globalOpencodeConfigPath(home)))
  if (globalValue) return globalValue

  const settingsValue = defaultModelFromUnknown(await readJson(settingsFilePath(home)))
  if (settingsValue) return settingsValue

  return defaultModelFromUnknown(await readJson(tuiCursorSettingsPath(home, options?.channel)))
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(value, null, 2) + "\n", "utf8")
}

export async function writeDefaultModel(
  id: string,
  options?: { home?: string; channel?: string; includeGlobalConfig?: boolean },
): Promise<string> {
  const model = parseDefaultModel(id)
  if (!model) throw new Error("default model id must be a non-empty string")
  const home = options?.home ?? os.homedir()

  const settingsFile = settingsFilePath(home)
  const settingsRaw = (await readJson(settingsFile)) as Record<string, unknown> | undefined
  const settings = settingsRaw && typeof settingsRaw === "object" ? { ...settingsRaw } : {}
  settings.defaultModel = model
  await writeJson(settingsFile, settings)

  const tuiFile = tuiCursorSettingsPath(home, options?.channel)
  const tuiRaw = (await readJson(tuiFile)) as Record<string, unknown> | undefined
  const tui = tuiRaw && typeof tuiRaw === "object" ? { ...tuiRaw } : {}
  tui.defaultModel = model
  await writeJson(tuiFile, tui)

  if (options?.includeGlobalConfig !== false) {
    const configFile = globalOpencodeConfigPath(home)
    const configRaw = (await readJson(configFile)) as Record<string, unknown> | undefined
    const config = configRaw && typeof configRaw === "object" ? { ...configRaw } : {}
    const cursor =
      config.cursor && typeof config.cursor === "object" ? { ...(config.cursor as Record<string, unknown>) } : {}
    cursor.defaultModel = model
    config.cursor = cursor
    await writeJson(configFile, config)
  }

  return model
}

export async function resolveLaunchModel(
  override?: string,
  options?: Parameters<typeof readDefaultModel>[0],
): Promise<string> {
  return parseDefaultModel(override) ?? (await readDefaultModel(options)) ?? CURSOR_BUILTIN_DEFAULT_MODEL
}
