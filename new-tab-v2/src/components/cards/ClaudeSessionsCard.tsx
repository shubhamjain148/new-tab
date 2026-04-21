import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { api, type ClaudeSession } from "@/lib/api"
import { fmtAge } from "@/lib/format"

function shortCwd(cwd?: string): string {
  return cwd ? cwd.replace(/^\/Users\/[^/]+/, "~") : "—"
}

function shortModel(model?: string): string {
  return (model ?? "").replace(/^claude-/, "").replace(/-20\d{6}$/, "")
}

function Session({ s }: { s: ClaudeSession }) {
  const [cursorState, setCursorState] = useState<"idle" | "opening" | "opened" | "failed">("idle")

  const repoLabel = s.matchedRepo?.name
    ? `${s.matchedProject?.name ?? ""}/${s.matchedRepo.name}`
    : s.repoHint || s.project || "—"

  async function openInCursor() {
    if (!s.cwd) return
    setCursorState("opening")
    const r = await api.openInCursor(s.cwd).catch(() => ({ ok: false }))
    setCursorState(r.ok ? "opened" : "failed")
    window.setTimeout(() => setCursorState("idle"), 1500)
  }

  const btnLabel =
    cursorState === "opening"
      ? "OPENING…"
      : cursorState === "opened"
        ? "OPENED"
        : cursorState === "failed"
          ? "FAILED"
          : "CURSOR"

  return (
    <div className="session" data-cwd={s.cwd ?? ""}>
      <span className="session-dot" aria-hidden="true"></span>
      <span className="session-project">
        {repoLabel}
        {s.isWorktree ? (
          <span className="badge badge-wt">WT · {s.worktreeId ?? ""}</span>
        ) : null}
      </span>
      <span className="session-age">{fmtAge(s.ageSeconds)}</span>
      <span className="session-cwd">{shortCwd(s.cwd)}</span>
      <span className="session-actions">
        <button
          className="session-btn"
          type="button"
          onClick={openInCursor}
          disabled={cursorState === "opening"}
          title="Open in Cursor"
        >
          {btnLabel}
        </button>
        <span className="session-model">{shortModel(s.model)}</span>
      </span>
    </div>
  )
}

export function ClaudeSessionsCard() {
  const { data, isError, error } = useQuery({
    queryKey: ["claude-sessions"],
    queryFn: api.claudeSessions,
  })

  const sessions = data?.sessions ?? []
  const activeWindowMin = Math.round((data?.activeWindowSeconds ?? 180) / 60)

  return (
    <section className="card card-claude" data-card="claude">
      <div className="card-head">
        <span className="card-no">06</span>
        <span className="card-label">CLAUDE SESSIONS</span>
        <span className="card-status">{sessions.length} ACTIVE</span>
      </div>
      <div className="claude-body">
        {isError ? (
          <p className="error">CLAUDE SCAN FAILED · {(error as Error)?.message}</p>
        ) : !data ? (
          <p className="placeholder">Scanning…</p>
        ) : sessions.length === 0 ? (
          <p className="placeholder">
            No sessions active in the last {activeWindowMin}m.
          </p>
        ) : (
          sessions.map((s, i) => <Session key={s.id ?? `${s.cwd}-${i}`} s={s} />)
        )}
      </div>
    </section>
  )
}
