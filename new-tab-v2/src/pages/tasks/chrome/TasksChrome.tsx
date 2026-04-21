import { useQuery } from "@tanstack/react-query"
import { useTheme } from "@/components/theme-provider"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"
import { ProjectPicker } from "../components/ProjectPicker"

export function TasksChrome() {
  const { theme, setTheme } = useTheme()
  const activeProjectId = useTasksStore((s) => s.activeProjectId)

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 30_000,
    retry: 0,
  })

  const { data: activeProject } = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => api.project(activeProjectId!),
    enabled: activeProjectId != null,
  })

  const crumb = activeProject
    ? `TASK MANAGER · ${activeProject.name.toUpperCase()}`
    : "TASK MANAGER"

  const serverState = health?.ok ? "ONLINE" : health === undefined ? "CHECKING" : "OFFLINE"
  const serverColor = health?.ok
    ? "var(--accent-2)"
    : health === undefined
      ? undefined
      : "var(--danger)"

  return (
    <header className="chrome tasks-chrome">
      <div className="chrome-left">
        <a className="chrome-back" href="index.html">
          ← NEW TAB
        </a>
        <span className="chrome-sep" aria-hidden="true">·</span>
        <span className="chrome-label">{crumb}</span>
      </div>
      <div className="chrome-center">
        <ProjectPicker />
      </div>
      <div className="chrome-right">
        <span className="chrome-meta" style={{ color: serverColor }}>
          SERVER · {serverState}
        </span>
        <button
          className="theme-toggle"
          type="button"
          aria-label="Toggle theme"
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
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
