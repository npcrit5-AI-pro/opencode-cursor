import { readFile } from "node:fs/promises"
import { resolveApiKey, CURSOR_INTEGRATION_ID } from "@opencode/cursor/auth"
import { readDefaultModel, writeDefaultModel, writeDefaultMode, CURSOR_BUILTIN_DEFAULT_MODEL, type CursorLaunchMode } from "@opencode/cursor/config"
import { formatLocalDetail } from "@opencode/cursor/display"
import { isAgentCliAvailable, refreshLocalRecord } from "@opencode/cursor/local"
import {
  CURSOR_MENU_ITEMS,
  cursorAgentRow,
  cursorAskCommand,
  cursorFollowupCommand,
  cursorLaunchCommand,
  cursorModelsWithFallback,
  cursorPullCommand,
  cursorStatusCommand,
  cursorStopCommand,
  formatCursorMenuHeader,
  type CursorAgentRowInput,
  type CursorMenuItemID,
} from "@opencode/cursor/menu"
import { AgentStore, type AgentRecord } from "@opencode/cursor/store"
import { openUrl } from "@opencode/util/open"
import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useClient } from "../context/client"
import { useTuiApp } from "../context/runtime"
import { useClipboard } from "../context/clipboard"
import { useData } from "../context/data"
import { useLocal } from "../context/local"
import { useRoute } from "../context/route"
import { useStorage } from "../context/storage"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { DialogConfirm } from "../ui/dialog-confirm"
import { DialogIntegration } from "./dialog-integration"
import { DialogModel } from "./dialog-model"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"

const CURSOR_CUSTOM_MODEL = "__custom_cursor_model__";
const CURSOR_OUTPUT_POLL_MS = 2500;
const CURSOR_LOG_TAIL_LINES = 25;

function useCursorDispatch() {
  const client = useClient()
  const data = useData()
  const local = useLocal()
  const route = useRoute()
  const dialog = useDialog()
  const toast = useToast()

  async function ensureSession(): Promise<string | undefined> {
    const current = route.data
    if (current.type === "session") return current.sessionID
    const agent = local.agent.current()
    if (!agent) {
      toast.show({ message: "No agent selected for the new session", variant: "error" })
      return undefined
    }
    const selection = local.model.selection()
    if (!selection) {
      toast.show({ message: "Pick a model first, then retry", variant: "warning" })
      dialog.replace(() => <DialogModel />)
      return undefined
    }
    const created = data.session.create({
      location: data.location.default(),
      agent: agent.id,
      model: { providerID: selection.providerID, id: selection.modelID, variant: selection.variant },
    })
    route.navigate({ type: "session", sessionID: created.id })
    const failed = await created.request.then(
      () => false,
      (error: unknown) => {
        toast.show({ title: "Creating a session failed", message: errorMessage(error), variant: "error" })
        return true
      },
    )
    if (failed) return undefined
    return created.id
  }

  async function send(text: string): Promise<void> {
    const sessionID = await ensureSession()
    if (!sessionID) return
    await client.api.session.command({ sessionID, name: "cursor", text }).catch((error: unknown) => {
      toast.show({ title: "Cursor command failed", message: errorMessage(error), variant: "error" })
    })
  }

  return { send }
}

function openCursorMenu(dialog: ReturnType<typeof useDialog>) {
  dialog.replace(() => <DialogCursorMenu />)
}

export function DialogCursorMenu() {
  const client = useClient()
  const dialog = useDialog()
  const toast = useToast()
  const app = useTuiApp()
  const storage = useStorage()
  const dispatch = useCursorDispatch()
  const [settings, updateSettings] = storage.store("cursor", { initial: { defaultModel: "", defaultMode: "local" } })
  const [connection, setConnection] = createSignal<{ connected: boolean; source?: string }>({
    connected: false,
  })
  const [localAvailable, setLocalAvailable] = createSignal<boolean | undefined>(undefined)
  const [configDefault, setConfigDefault] = createSignal("")

  onMount(() => {
    void readDefaultModel().then((id) => {
      if (!id) return
      setConfigDefault(id)
      if (!settings.defaultModel) {
        void updateSettings((draft) => {
          draft.defaultModel = id
        })
      }
    })

    void resolveApiKey({ env: process.env }).then((resolved) => {
      if (resolved) {
        setConnection({ connected: true, source: resolved.source })
        return
      }
      void client.api.credential
        .list()
        .then((entries) => {
          if (entries.some((entry) => entry.integrationID === CURSOR_INTEGRATION_ID)) {
            setConnection({ connected: true, source: "stored" })
            return
          }
          setConnection({ connected: false })
        })
        .catch(() => setConnection({ connected: false }))
    })
    void isAgentCliAvailable()
      .then((available) => setLocalAvailable(available))
      .catch(() => setLocalAvailable(false))
  })

  const defaultModel = createMemo(() => settings.defaultModel || configDefault() || CURSOR_BUILTIN_DEFAULT_MODEL)
  const defaultMode = createMemo((): CursorLaunchMode => (settings.defaultMode === "remote" ? "remote" : "local"))
  const title = createMemo(() =>
    connection().connected ? `Cursor · connected${connection().source ? ` (${connection().source})` : ""}` : "Cursor · not connected",
  )
  const description = createMemo(() =>
    formatCursorMenuHeader({
      connected: connection().connected,
      source: connection().source,
      localAvailable: localAvailable(),
      defaultModel: defaultModel(),
      defaultMode: defaultMode(),
    }),
  )

  function saveModel(id: string) {
    setConfigDefault(id)
    void updateSettings((draft) => {
      draft.defaultModel = id
    }).catch((error: unknown) => {
      toast.show({ title: "Could not remember model", message: errorMessage(error), variant: "error" })
    })
    void writeDefaultModel(id).catch((error: unknown) => {
      toast.show({ title: "Could not save Cursor default model", message: errorMessage(error), variant: "error" })
    })
    toast.show({ message: `Default Cursor model: ${id}`, variant: "success" })
    openCursorMenu(dialog)
  }

  function saveMode(mode: CursorLaunchMode) {
    void updateSettings((draft) => {
      draft.defaultMode = mode
    }).catch((error: unknown) => {
      toast.show({ title: "Could not remember launch location", message: errorMessage(error), variant: "error" })
    })
    void writeDefaultMode(mode, { channel: app.channel }).catch((error: unknown) => {
      toast.show({ title: "Could not save Cursor launch location", message: errorMessage(error), variant: "error" })
    })
    toast.show({
      message: `Cursor agents will run on ${mode === "remote" ? "Cursor Cloud" : "this PC"} (ctrl+l to toggle)`,
      variant: "success",
    })
    openCursorMenu(dialog)
  }

  function runItem(id: CursorMenuItemID) {
    if (id === "new") {
      dialog.replace(() => <DialogCursorNew onBack={() => openCursorMenu(dialog)} send={dispatch.send} model={defaultModel()} defaultMode={defaultMode()} />)
      return
    }
    if (id === "model") {
      dialog.replace(() => (
        <DialogCursorModels
          onBack={() => openCursorMenu(dialog)}
          onPick={(picked) => saveModel(picked)}
          current={defaultModel()}
        />
      ))
      return
    }
    if (id === "location") {
      saveMode(defaultMode() === "remote" ? "local" : "remote")
      return
    }
    if (id === "agents") {
      dialog.replace(() => <DialogCursorAgents onBack={() => openCursorMenu(dialog)} send={dispatch.send} />)
      return
    }
    if (id === "ask") {
      dialog.replace(() => <DialogCursorAsk onBack={() => openCursorMenu(dialog)} send={dispatch.send} model={defaultModel()} defaultMode={defaultMode()} />)
      return
    }
    dialog.replace(() => (
      <DialogIntegration integrationID="cursor" onConnected={() => openCursorMenu(dialog)} />
    ))
  }

  return (
    <DialogSelect<CursorMenuItemID>
      title={title()}
      description={description()}
      options={CURSOR_MENU_ITEMS.map((item) => ({ title: item.title, description: item.description, value: item.id }))}
      onSelect={(option) => runItem(option.value)}
    />
  )
}

function DialogCursorModePicker(props: {
  title: string
  model?: string
  defaultMode?: CursorLaunchMode
  onPick: (mode: "local" | "remote") => void
  onBack: () => void
}) {
  return (
    <DialogSelect<"local" | "remote">
      title={props.title}
      current={props.defaultMode}
      options={[
        {
          title: `Local · edits here live${props.defaultMode === "local" ? " (default)" : ""}`,
          description: "Runs the Cursor CLI in this folder",
          footer: props.model ? `Model: ${props.model}` : undefined,
          value: "local",
        },
        {
          title: `Cloud · hosted agent${props.defaultMode === "remote" ? " (default)" : ""}`,
          description: "Runs on Cursor Cloud Agents with a web URL",
          footer: props.model ? `Model: ${props.model}` : undefined,
          value: "remote",
        },
      ]}
      onSelect={(option) => props.onPick(option.value)}
      onCancel={props.onBack}
    />
  )
}

function DialogCursorNew(props: { onBack: () => void; send: (text: string) => Promise<void>; model?: string; defaultMode?: CursorLaunchMode }) {
  const dialog = useDialog()
  const toast = useToast()
  return (
    <DialogPrompt
      title="New Cursor agent"
      description={() => <text>Type the task. It runs with the default model unless you pick another.</text>}
      placeholder="Describe the task…"
      onConfirm={(prompt) => {
        if (!prompt.trim()) {
          toast.show({ message: "Describe the task first", variant: "error" })
          return
        }
        const task = prompt.trim()
        dialog.replace(() => (
          <DialogCursorModePicker
            title="Where should it run?"
            model={props.model}
            defaultMode={props.defaultMode}
            onBack={props.onBack}
            onPick={(mode) => {
              void props
                .send(cursorLaunchCommand({ prompt: task, remote: mode === "remote", model: props.model }))
                .then(() => {
                  dialog.clear()
                  toast.show({ message: "Cursor agent launched — output streams in this session", variant: "success" })
                })
            }}
          />
        ))
      }}
      onCancel={props.onBack}
    />
  )
}

function DialogCursorAsk(props: { onBack: () => void; send: (text: string) => Promise<void>; model?: string; defaultMode?: CursorLaunchMode }) {
  const dialog = useDialog()
  const toast = useToast()
  return (
    <DialogPrompt
      title="Ask Cursor"
      description={() => <text>One-off answer. The agent does not change code.</text>}
      placeholder="Type the question…"
      onConfirm={(question) => {
        if (!question.trim()) {
          toast.show({ message: "Type a question first", variant: "error" })
          return
        }
        const trimmed = question.trim()
        dialog.replace(() => (
          <DialogCursorModePicker
            title="Where should it answer?"
            model={props.model}
            defaultMode={props.defaultMode}
            onBack={props.onBack}
            onPick={(mode) => {
              void props
                .send(cursorAskCommand({ question: trimmed, remote: mode === "remote", model: props.model }))
                .then(() => {
                  dialog.clear()
                  toast.show({ message: "Question sent — the answer streams in this session", variant: "success" })
                })
            }}
          />
        ))
      }}
      onCancel={props.onBack}
    />
  )
}

function recentCursorModels(records: AgentRecord[]): string[] {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const record of records) {
    if (!record.model || seen.has(record.model)) continue
    seen.add(record.model)
    ids.push(record.model)
  }
  return ids
}

function DialogCursorModels(props: { onBack: () => void; onPick: (id: string) => void; current?: string }) {
  const dialog = useDialog()
  const [recent, setRecent] = createSignal<string[]>([])
  onMount(() => {
    void new AgentStore()
      .list()
      .then((records) => setRecent(recentCursorModels(records)))
      .catch(() => setRecent([]))
  })
  const options = createMemo(() => {
    const rows = recent().map((id) => ({ title: id, category: "Recent", value: id }))
    const fallback = cursorModelsWithFallback([]).map((option) => ({
      title: option.id,
      category: "Fallback",
      value: option.id,
    }))
    return [
      ...rows,
      ...fallback.filter((option) => !rows.some((row) => row.value === option.value)),
      { title: "Custom…", description: "Type any model id", value: CURSOR_CUSTOM_MODEL },
    ]
  })
  return (
    <DialogSelect<string>
      title="Pick Cursor model"
      description="Remembered as the default for new agents."
      options={options()}
      current={props.current}
      onSelect={(option) => {
        if (option.value === CURSOR_CUSTOM_MODEL) {
          dialog.replace(() => (
            <DialogPrompt
              title="Custom model"
              placeholder="e.g. auto"
              value={props.current ?? ""}
              onConfirm={(id) => {
                if (id.trim()) props.onPick(id.trim())
              }}
              onCancel={props.onBack}
            />
          ))
          return
        }
        props.onPick(option.value)
      }}
      onCancel={props.onBack}
    />
  )
}

function DialogCursorAgents(props: { onBack: () => void; send: (text: string) => Promise<void> }) {
  const dialog = useDialog()
  const [records, setRecords] = createSignal<AgentRecord[]>([])
  onMount(() => {
    void new AgentStore()
      .list()
      .then((listed) => setRecords(listed))
      .catch(() => setRecords([]))
  })
  return (
    <DialogSelect<string>
      title="My Cursor agents"
      options={records().map((record) => ({ ...cursorAgentRow(toRowInput(record)), value: record.id }))}
      emptyView="No Cursor agents yet — pick New agent to start one."
      onSelect={(option) => {
        dialog.replace(() => <DialogCursorAgentDetail id={option.value} onBack={props.onBack} send={props.send} />)
      }}
      onCancel={props.onBack}
    />
  )
}

function toRowInput(record: AgentRecord): CursorAgentRowInput {
  return {
    id: record.id,
    mode: record.mode,
    status: record.status,
    prompt: record.prompt,
    branch: record.branch,
    url: record.url,
    sessionID: record.sessionID,
  }
}

function remoteRecordDetail(record: AgentRecord): string {
  const lines = [`Agent:  ${record.id} (remote)`, `Status: ${record.status}`]
  if (record.url) lines.push(`URL:    ${record.url}`)
  if (record.runID) lines.push(`Run:    ${record.runID}`)
  if (record.branch) lines.push(`Branch: ${record.branch}`)
  if (record.prUrl) lines.push(`PR:     ${record.prUrl}`)
  if (record.model) lines.push(`Model:  ${record.model}`)
  if (record.lastResult) lines.push(`Result: ${record.lastResult}`)
  return lines.join("\n")
}

async function readLogTail(logFile: string | undefined, max: number): Promise<string[]> {
  if (!logFile) return []
  try {
    const text = await readFile(logFile, "utf8")
    return text.split("\n").slice(-max)
  } catch {
    return []
  }
}

function DialogCursorAgentDetail(props: { id: string; onBack: () => void; send: (text: string) => Promise<void> }) {
  const dialog = useDialog()
  const toast = useToast()
  const clipboard = useClipboard()
  const [record, setRecord] = createSignal<AgentRecord | undefined>(undefined)
  const [lines, setLines] = createSignal<string[]>(["Loading…"])

  async function refresh() {
    const current = await new AgentStore().get(props.id).catch(() => undefined)
    if (!current) {
      setRecord(undefined)
      setLines(["Unknown agent. It may have been removed."])
      return
    }
    if (current.mode === "local") {
      const updated = await refreshLocalRecord(current)
      await new AgentStore().upsert(updated).catch(() => undefined)
      setRecord(updated)
      const tail = await readLogTail(updated.logFile, CURSOR_LOG_TAIL_LINES)
      setLines([...formatLocalDetail(updated).split("\n"), ...(tail.length > 0 ? ["", "— log tail —", ...tail] : [])])
      return
    }
    setRecord(current)
    setLines(remoteRecordDetail(current).split("\n"))
  }

  onMount(() => {
    let stopped = false
    onCleanup(() => {
      stopped = true
    })
    void refresh()
    const timer = setInterval(() => {
      if (stopped) return
      void refresh()
    }, CURSOR_OUTPUT_POLL_MS)
    onCleanup(() => clearInterval(timer))
  })

  const options = createMemo(() => [
    {
      title: record()?.status ?? "Loading…",
      description: record()?.prompt,
      details: lines(),
      value: "output",
    },
  ])

  function followup() {
    const current = record()
    if (!current) return
    const id = current.id
    dialog.replace(() => (
      <DialogPrompt
        title={`Follow up · ${id}`}
        placeholder="Type the follow-up message…"
        onConfirm={(message) => {
          if (!message.trim()) {
            toast.show({ message: "Type a message first", variant: "error" })
            return
          }
          void props.send(cursorFollowupCommand({ id, message: message.trim() })).then(() => {
            dialog.clear()
            toast.show({ message: "Follow-up sent — output streams in this session", variant: "success" })
          })
        }}
        onCancel={() => {
          dialog.replace(() => <DialogCursorAgentDetail id={props.id} onBack={props.onBack} send={props.send} />)
        }}
      />
    ))
  }

  function stop() {
    const current = record()
    if (!current) return
    const id = current.id
    dialog.replace(() => (
      <DialogConfirm
        title={`Stop ${id}?`}
        message="The agent stops now. Its edits are kept."
        onConfirm={() => {
          void props.send(cursorStopCommand(id)).then(() => {
            dialog.clear()
            toast.show({ message: `Stop requested for ${id}`, variant: "info" })
          })
        }}
        onCancel={() => {
          dialog.replace(() => <DialogCursorAgentDetail id={props.id} onBack={props.onBack} send={props.send} />)
        }}
      />
    ))
  }

  function pull() {
    const current = record()
    if (!current) return
    const id = current.id
    if (current.mode === "local") {
      toast.show({ message: "Local agents edit this folder already — nothing to pull", variant: "info" })
      return
    }
    if (!current.branch) {
      void props.send(cursorStatusCommand(id)).then(() => {
        dialog.clear()
        toast.show({ message: "No branch yet — asked the session for a fresh status first", variant: "info" })
      })
      return
    }
    void props.send(cursorPullCommand(id)).then(() => {
      dialog.clear()
      toast.show({ message: "Pulling the agent branch — see this session", variant: "info" })
    })
  }

  function openInBrowser() {
    const current = record()
    if (!current?.url) return
    const url = current.url
    void clipboard.write(url).catch(() => undefined)
    void openUrl(url).catch((error: unknown) => {
      toast.show({ title: "Could not open a browser", message: errorMessage(error), variant: "error" })
    })
    toast.show({ message: "Agent URL copied to the clipboard", variant: "success" })
  }

  return (
    <DialogSelect<string>
      title={props.id}
      renderFilter={false}
      options={options()}
      actions={[
        { command: "cursor.detail.followup", title: "Follow up", bind: "f", onTrigger: () => followup() },
        { command: "cursor.detail.stop", title: "Stop", bind: "s", onTrigger: () => stop() },
        ...(record()?.mode === "remote"
          ? [
              { command: "cursor.detail.pull", title: "Pull changes", bind: "p", onTrigger: () => pull() },
              ...(record()?.url
                ? [{ command: "cursor.detail.open", title: "Open in browser", bind: "o", onTrigger: () => openInBrowser() }]
                : []),
            ]
          : []),
      ]}
      onCancel={() => {
        dialog.replace(() => <DialogCursorAgents onBack={props.onBack} send={props.send} />)
      }}
    />
  )
}
