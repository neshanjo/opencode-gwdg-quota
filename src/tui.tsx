/** @jsxImportSource @opentui/solid */
import { createSignal, Show } from "solid-js"
import { Plugin } from "@opencode/plugin/tui"
import { Quota } from "./rpc.js"
import type { QuotaState, QuotaWindow } from "./rpc.js"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>

const EMPTY: QuotaState = { updatedAt: 0, windows: {} }

function formatClock(ms: number): string {
  const date = new Date(ms)
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.toDateString() === now.toDateString()) return time
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${time}`
}

function formatAgo(ms: number): string {
  if (ms <= 0) return "no data yet"
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (seconds < 15) return "just now"
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function levelColor(theme: AnyRecord, w: QuotaWindow): string {
  const ratio = w.limit > 0 ? w.remaining / w.limit : 1
  if (ratio < 0.25) return theme.error?.text ?? theme.error ?? "#f87171"
  if (ratio < 0.5) return theme.warning?.text ?? theme.warning ?? "#e3b341"
  return theme.text?.muted ?? theme.text?.base ?? "#888888"
}

function bar(w: QuotaWindow, width = 12): string {
  const ratio = w.limit > 0 ? w.remaining / w.limit : 1
  const filled = Math.max(0, Math.min(width, Math.round(ratio * width)))
  return "█".repeat(filled) + "░".repeat(width - filled)
}

export default Plugin.define({
  id: "gwdg-quota.tui",
  setup(context) {
    const theme = (context.theme ?? {}) as AnyRecord
    const [quota, setQuota] = createSignal<QuotaState>(EMPTY)
    const [refreshing, setRefreshing] = createSignal(false)

    const rpc = context.client.rpc(Quota)

    // Initial value from the server plugin (persisted across restarts).
    void (async () => {
      try {
        const result = await rpc.get({})
        if (result != null && typeof result === "object") setQuota(result as QuotaState)
      } catch {
        // Server plugin not reachable yet; the event subscription recovers.
      }
    })()

    // Live updates after every real API call.
    const stopEvents = rpc.events.on("updated", (event: AnyRecord) => {
      const data = event?.data
      if (data != null && typeof data === "object") setQuota(data as QuotaState)
    })

    const refresh = async () => {
      if (refreshing()) return
      setRefreshing(true)
      try {
        const result = await rpc.refresh({})
        if (result != null && typeof result === "object") setQuota(result as QuotaState)
        context.ui.toast.show({ title: "GWDG quota", message: "Refreshed (used 1 API call)", variant: "success" })
      } catch (error) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const err = error as AnyRecord
        const message = err?.body?.data?.message ?? err?.data?.message ?? err?.message ?? String(error)
        context.ui.toast.show({ title: "GWDG quota", message: `Refresh failed: ${message}`, variant: "error" })
      } finally {
        setRefreshing(false)
      }
    }

    // Hide the status bar entirely when the GWDG provider is not configured,
    // and when the selected model belongs to another provider.
    const visible = () => {
      const state = quota()
      if (state.providerConfigured === false) return false
      const model = context.ui.model.current()
      if (model && state.providerID !== undefined && model.providerID !== state.providerID) return false
      return true
    }

    const StatusBar = () => {
      if (!visible()) return null
      return (
        <Show when={visible()}>
          <box flexDirection="row">
            <text fg={theme.text?.muted}>&#9889; </text>
            <Show
              when={quota().windows.hour ?? quota().windows.day}
              fallback={<text fg={theme.text?.muted}>API --</text>}
            >
              <box flexDirection="row">
                <Show when={quota().windows.hour}>
                  {(hour) => (
                    <text fg={levelColor(theme, hour())}>
                      {`${hour().remaining}/${hour().limit}h${quota().windows.day ? " " : ""}`}
                    </text>
                  )}
                </Show>
                <Show when={quota().windows.day}>
                  {(day) => <text fg={levelColor(theme, day())}>{`${day().remaining}/${day().limit}d`}</text>}
                </Show>
              </box>
            </Show>
          </box>
        </Show>
      )
    }

    const QuotaDialog = () => {
      context.keymap.layer(() => ({
        commands: [
          {
            id: "gwdg-quota.refresh",
            title: "Refresh quota (uses 1 API call)",
            bind: "r",
            run: () => void refresh(),
          },
        ],
      }))
      const rows: Array<{ label: string; get: () => QuotaWindow | undefined }> = [
        { label: "10s window", get: () => quota().windows["10s"] },
        { label: "Hour window", get: () => quota().windows.hour },
        { label: "Day window", get: () => quota().windows.day },
      ]
      return (
        <box flexDirection="column" padding={1}>
          <text fg={theme.text?.base}>GWDG SAIA remaining calls</text>
          <text> </text>
          {rows.map((row) => (
            <box flexDirection="row">
              <text fg={theme.text?.base}>{row.label.padEnd(12)}</text>
              <Show
                when={row.get()}
                fallback={<text fg={theme.text?.muted}>{`${"░".repeat(12)}  ${"--".padStart(9)}`}</text>}
              >
                {(w) => (
                  <box flexDirection="row">
                    <text fg={levelColor(theme, w())}>{bar(w())}</text>
                    <text fg={levelColor(theme, w())}>
                      {`  ${String(w().remaining).padStart(4)}/${String(w().limit).padEnd(4)}`}
                    </text>
                    <text fg={theme.text?.muted}>{`  ${`resets ${formatClock(w().resetAt)}`.padEnd(18)}`}</text>
                  </box>
                )}
              </Show>
            </box>
          ))}
          <text> </text>
          <text fg={theme.text?.muted}>{`Updated ${formatAgo(quota().updatedAt)} · tracked after each API call`}</text>
          <text fg={theme.text?.muted}>{refreshing() ? "Refreshing…" : "r refresh (uses 1 call)  ·  esc close"}</text>
        </box>
      )
    }

    const showQuotaDialog = () => {
      context.ui.dialog.set({ size: "large", centered: true })
      context.ui.dialog.show(() => <QuotaDialog />, () => {})
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "gwdg-quota.show",
          title: "GWDG API remaining calls",
          group: "GWDG",
          palette: true,
          slash: { name: "quota", arguments: true },
          suggested: true,
          enabled: () => {
            const state = quota()
            if (state.providerConfigured === false) return false
            const model = context.ui.model.current()
            if (model && state.providerID !== undefined && model.providerID !== state.providerID) return false
            return true
          },
          run: (input?: string) => {
            if (input && input.trim() === "refresh") void refresh()
            else showQuotaDialog()
          },
        },
      ],
    }))

    const stopHomeSlot = context.ui.slot({
      append: "home.footer.status",
      render: () => <StatusBar />,
    })
    const stopPromptSlot = context.ui.slot({
      append: "prompt.footer.status",
      render: () => <StatusBar />,
    })

    return () => {
      stopEvents()
      stopHomeSlot()
      stopPromptSlot()
    }
  },
})
