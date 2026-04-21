import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"

export function ProjectPicker() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const setActiveProjectId = useTasksStore((s) => s.setActiveProjectId)
  const setView = useTasksStore((s) => s.setView)
  const openNewProject = useTasksStore((s) => s.openNewProject)

  const { data } = useQuery({
    queryKey: ["projects"],
    queryFn: api.projects,
  })
  const projects = data?.projects ?? []
  const current = projects.find((p) => p.id === activeProjectId)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("click", close)
    return () => document.removeEventListener("click", close)
  }, [open])

  function pick(id: number) {
    setActiveProjectId(id)
    setView("kanban")
    setOpen(false)
  }

  return (
    <div className="project-picker" ref={rootRef}>
      <button
        className="project-picker-trigger"
        type="button"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="picker-dot" aria-hidden="true"></span>
        <span className="picker-label">{current?.name ?? "No project"}</span>
        <span className="picker-caret" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="project-picker-menu">
          <ul className="picker-list">
            {projects.length === 0 ? (
              <li className="picker-item is-active" style={{ cursor: "default" }}>
                <span>No projects yet</span>
              </li>
            ) : (
              projects.map((p) => (
                <li
                  key={p.id}
                  className={`picker-item${p.id === activeProjectId ? " is-active" : ""}`}
                  onClick={() => pick(p.id)}
                >
                  <span className="picker-item-name">{p.name}</span>
                  <span className="picker-item-stats">
                    {p.open_task_count ?? 0}/{p.task_count ?? 0} · {p.repo_count ?? 0} REPOS
                  </span>
                </li>
              ))
            )}
          </ul>
          <div className="picker-foot">
            <button
              className="mini-btn primary"
              type="button"
              onClick={() => {
                setOpen(false)
                openNewProject()
              }}
            >
              + NEW PROJECT
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
