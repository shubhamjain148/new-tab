import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"

export function TasksFooter() {
  const openReset = useTasksStore((s) => s.openReset)
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 30_000,
    retry: 0,
  })

  return (
    <footer className="chrome-footer">
      <span className="chrome-meta">{health?.projectCount ?? "—"} PROJECTS</span>
      <span className="chrome-sep" aria-hidden="true">·</span>
      <span className="chrome-meta">{health?.taskCount ?? "—"} TASKS</span>
      <button className="chrome-reset-btn" type="button" onClick={openReset}>
        RESET
      </button>
      <span className="chrome-meta chrome-right-meta">TASKS · 0.3.0</span>
    </footer>
  )
}
