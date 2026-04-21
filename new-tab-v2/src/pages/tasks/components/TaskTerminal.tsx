import { useCallback, useEffect, useRef, useState } from "react"
import { Terminal } from "@wterm/react"
import { WS_SERVER } from "@/lib/api"

type TermAPI = { write: (b: Uint8Array | string) => void; focus: () => void }

export function TaskTerminal({
  taskId,
  onSessionAlive,
}: {
  taskId: number
  onSessionAlive?: (alive: boolean) => void
}) {
  const socketRef = useRef<WebSocket | null>(null)
  const termApiRef = useRef<TermAPI | null>(null)
  const [status, setStatus] = useState<"connecting" | "live" | "dead">("connecting")

  const handleReady = useCallback(
    (api: TermAPI) => {
      termApiRef.current = api

      const ws = new WebSocket(`${WS_SERVER}/ws/task/${taskId}`)
      ws.binaryType = "arraybuffer"
      socketRef.current = ws

      ws.onopen = () => {
        setStatus("live")
        onSessionAlive?.(true)
        api.focus()
      }
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") api.write(ev.data)
        else api.write(new Uint8Array(ev.data))
      }
      ws.onclose = () => {
        setStatus("dead")
        onSessionAlive?.(false)
        try {
          api.write("\r\n\x1b[90m[session ended]\x1b[0m\r\n")
        } catch {
          /* noop */
        }
      }
      ws.onerror = () => {
        setStatus("dead")
        onSessionAlive?.(false)
      }
    },
    [taskId, onSessionAlive]
  )

  useEffect(() => {
    return () => {
      try {
        socketRef.current?.close()
      } catch {
        /* noop */
      }
      socketRef.current = null
      termApiRef.current = null
    }
  }, [taskId])

  function send(payload: string | Uint8Array) {
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(payload)
      } catch (e) {
        console.warn("[term] send failed", e)
      }
    }
  }

  return (
    <div className="task-terminal-wrap" data-term-status={status}>
      <Terminal
        className="theme-chromext"
        cols={120}
        rows={36}
        cursorBlink
        autoResize
        onReady={handleReady}
        onData={(data) => send(data)}
        onResize={(cols, rows) => send(`\x1b[RESIZE:${cols};${rows}]`)}
      />
    </div>
  )
}
