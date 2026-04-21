import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import type { Task } from "@/lib/api"

function priorityLabel(p: number): string {
  return ["LOW", "MED", "HIGH"][p] ?? "MED"
}

function countCommits(summary: string | null | undefined): number {
  const m = /\*\*Commits:\*\*\s*(\d+)/.exec(summary || "")
  return m ? Number(m[1]) : 0
}

export function TaskCard({ task, onOpen }: { task: Task; onOpen: (id: number) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({
      id: task.id,
      data: { status: task.status },
    })

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  const isDone = task.status === "done"
  const commits = isDone ? countCommits(task.summary) : 0
  const worktreeCount = task.worktrees?.length ?? 0

  const metaBits: string[] = [
    priorityLabel(task.priority),
    task.due_date ? `DUE ${task.due_date}` : "",
    isDone
      ? commits > 0
        ? `${commits} COMMIT${commits === 1 ? "" : "S"}`
        : "NO COMMITS"
      : worktreeCount > 0
        ? "WT"
        : "",
    !isDone && task.tmux_session ? "LIVE" : "",
  ].filter(Boolean)

  const tags: React.ReactNode[] = []
  if (!isDone && task.tmux_session)
    tags.push(
      <span key="tmux" className="tag tag--live">
        tmux
      </span>
    )
  if (!isDone && worktreeCount > 0)
    tags.push(
      <span key="wt" className="tag tag--wt">
        worktree
      </span>
    )
  for (const s of (task.selected_skills ?? []).slice(0, 2)) {
    tags.push(
      <span key={`sk-${s}`} className="tag">
        {s}
      </span>
    )
  }

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`task-card${isDragging ? " is-dragging" : ""}`}
      data-id={task.id}
      data-priority={task.priority}
      data-status={task.status}
      aria-label={task.title}
      onClick={(e) => {
        if (!isDragging) onOpen(task.id)
        e.stopPropagation()
      }}
      {...attributes}
      {...listeners}
    >
      <span className="card-bar" aria-hidden="true"></span>
      <h4 className="card-title">{task.title}</h4>
      <div className="card-meta">
        {metaBits.map((b, i) => (
          <span key={i}>
            {i > 0 ? <span className="dot">·</span> : null}
            <span>{b}</span>
          </span>
        ))}
      </div>
      {tags.length > 0 ? <div className="card-tags">{tags}</div> : null}
    </article>
  )
}
