import { useQuery } from "@tanstack/react-query"
import { useTheme } from "@/components/theme-provider"
import { api } from "@/lib/api"
import { pad } from "@/lib/format"
import { useClock } from "@/hooks/useClock"
import { useDashboardStore } from "@/stores/dashboard"

export function Chrome() {
  const now = useClock()
  const { theme, setTheme } = useTheme()
  const editMode = useDashboardStore((s) => s.editMode)
  const toggleEditMode = useDashboardStore((s) => s.toggleEditMode)

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 30_000,
    retry: 0,
  })

  const serverState = health?.ok ? "ONLINE" : health === undefined ? "CHECKING" : "OFFLINE"
  const location = health?.ghUser ? `@${health.ghUser}` : "—"
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())} · ` +
    `${pad(now.getHours())}${pad(now.getMinutes())}`

  const nextTheme = theme === "dark" ? "light" : "dark"

  return (
    <header className="chrome">
      <div className="chrome-left">
        <span className="status-dot" aria-hidden="true"></span>
        <span className="chrome-label">PERSONAL // V0.1</span>
      </div>
      <div className="chrome-right">
        <span className="chrome-meta">{location}</span>
        <span className="chrome-sep" aria-hidden="true">·</span>
        <span
          className="chrome-meta"
          style={{ color: health?.ok ? "var(--accent-2)" : health === undefined ? undefined : "var(--danger)" }}
        >
          SERVER · {serverState}
        </span>
        <span className="chrome-sep" aria-hidden="true">·</span>
        <span className="chrome-meta">{stamp}</span>
        <button
          className="edit-toggle"
          type="button"
          aria-label={editMode ? "Done editing widgets" : "Edit widgets"}
          data-active={editMode || undefined}
          onClick={toggleEditMode}
        >
          {editMode ? "DONE" : "EDIT"}
        </button>
        <button
          className="theme-toggle"
          type="button"
          aria-label="Toggle theme"
          onClick={() => setTheme(nextTheme)}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <g stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
              <line x1="12" y1="2.5" x2="12" y2="5" />
              <line x1="12" y1="19" x2="12" y2="21.5" />
              <line x1="2.5" y1="12" x2="5" y2="12" />
              <line x1="19" y1="12" x2="21.5" y2="12" />
              <line x1="4.8" y1="4.8" x2="6.6" y2="6.6" />
              <line x1="17.4" y1="17.4" x2="19.2" y2="19.2" />
              <line x1="4.8" y1="19.2" x2="6.6" y2="17.4" />
              <line x1="17.4" y1="6.6" x2="19.2" y2="4.8" />
            </g>
          </svg>
        </button>
      </div>
    </header>
  )
}
