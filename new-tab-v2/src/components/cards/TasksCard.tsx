import { useQuery } from "@tanstack/react-query"
import { api, type Task } from "@/lib/api"

export function TasksCard() {
  const { data: todo } = useQuery({
    queryKey: ["tasks", "todo"],
    queryFn: () => api.tasks({ status: "todo" }),
  })
  const { data: inProg } = useQuery({
    queryKey: ["tasks", "in_progress"],
    queryFn: () => api.tasks({ status: "in_progress" }),
  })
  const { data: projects } = useQuery({
    queryKey: ["projects"],
    queryFn: api.projects,
  })

  const all: Task[] = [
    ...(inProg?.tasks ?? []),
    ...(todo?.tasks ?? []),
  ]
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority
      const ad = a.due_date ?? "9999-12-31"
      const bd = b.due_date ?? "9999-12-31"
      return ad.localeCompare(bd)
    })
    .slice(0, 4)

  const projectNames = new Map<number, string>()
  for (const p of projects?.projects ?? []) projectNames.set(p.id, p.name)

  return (
    <section className="card card-tasks" data-card="tasks">
      <div className="card-head">
        <span className="card-no">05</span>
        <span className="card-label">TASKS</span>
        <a className="card-link" href="tasks.html">
          MANAGE →
        </a>
      </div>
      <div className="tasks-card-body">
        {all.length === 0 ? (
          <p className="placeholder">Queue is clear.</p>
        ) : (
          all.map((t) => {
            const due = t.due_date
              ? `DUE ${t.due_date}`
              : t.status === "in_progress"
                ? "IN PROGRESS"
                : "TODO"
            return (
              <a
                key={t.id}
                className="tasks-card-row"
                href="tasks.html"
                data-priority={t.priority}
              >
                <span className="pri" aria-hidden="true"></span>
                <span className="title">{t.title}</span>
                <span className="due">{due}</span>
                <span className="project">{projectNames.get(t.project_id) ?? ""}</span>
              </a>
            )
          })
        )}
      </div>
    </section>
  )
}
