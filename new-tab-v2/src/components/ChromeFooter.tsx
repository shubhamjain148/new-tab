import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "@/lib/api"
import { pad } from "@/lib/format"

export function ChromeFooter() {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [stamp, setStamp] = useState<string>("NEVER")

  async function forceRefresh() {
    setBusy(true)
    try {
      await api.refresh("all")
    } catch {
      /* best effort */
    }
    await qc.invalidateQueries()
    const n = new Date()
    setStamp(`LAST · ${pad(n.getHours())}${pad(n.getMinutes())}${pad(n.getSeconds())}`)
    setBusy(false)
  }

  return (
    <footer className="chrome-footer">
      <span className="chrome-meta">POLL · 60S</span>
      <span className="chrome-sep" aria-hidden="true">·</span>
      <span className="chrome-meta">CACHE · 5M</span>
      <span className="chrome-sep" aria-hidden="true">·</span>
      <span className="chrome-meta">{stamp}</span>
      <button
        className="refresh-btn"
        type="button"
        aria-label="Force refresh all data"
        data-busy={busy || undefined}
        onClick={forceRefresh}
        disabled={busy}
      >
        {busy ? "↻ REFRESHING…" : "↻ REFRESH"}
      </button>
      <span className="chrome-meta chrome-right-meta">NEW TAB · 0.3.0</span>
    </footer>
  )
}
