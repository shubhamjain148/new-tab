import { useMemo } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core"
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { api, type Task } from "@/lib/api"
import { useTasksStore } from "../store"
import { TaskCard } from "../components/TaskCard"

type Status = Task["status"]

const COLUMNS: { status: Status; label: string; className?: string }[] = [
  { status: "todo", label: "TO DO" },
  { status: "in_progress", label: "IN PROGRESS", className: "kanban-col--active" },
  { status: "blocked", label: "BLOCKED" },
  { status: "done", label: "DONE", className: "kanban-col--done" },
]

function Column({
  status,
  label,
  className,
  tasks,
  onOpen,
}: {
  status: Status
  label: string
  className?: string
  tasks: Task[]
  onOpen: (id: number) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${status}` })

  return (
    <section className={`kanban-col${className ? ` ${className}` : ""}`} data-status={status}>
      <header className="kanban-col-head">
        <span className="col-label">{label}</span>
        <span className="col-count" data-count>
          {tasks.length}
        </span>
      </header>
      <div
        ref={setNodeRef}
        className={`kanban-col-body${isOver ? " is-drop-target" : ""}`}
        data-drop={status}
        tabIndex={0}
      >
        <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {tasks.length === 0 ? (
            <div className="kanban-empty">
              <p className="ke-hint">empty</p>
            </div>
          ) : (
            tasks.map((t) => <TaskCard key={t.id} task={t} onOpen={onOpen} />)
          )}
        </SortableContext>
      </div>
    </section>
  )
}

export function KanbanView() {
  const qc = useQueryClient()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  )

  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const setActiveTaskId = useTasksStore((s) => s.setActiveTaskId)
  const setView = useTasksStore((s) => s.setView)
  const openNewProject = useTasksStore((s) => s.openNewProject)

  const { data: project } = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => api.project(activeProjectId!),
    enabled: activeProjectId != null,
  })

  const { data: tasksData } = useQuery({
    queryKey: ["tasks", { project_id: activeProjectId }],
    queryFn: () => api.tasks({ project_id: activeProjectId! }),
    enabled: activeProjectId != null,
  })

  const tasks = tasksData?.tasks ?? []

  const byStatus = useMemo(() => {
    const grouped: Record<Status, Task[]> = {
      todo: [],
      in_progress: [],
      blocked: [],
      done: [],
    }
    for (const t of tasks) {
      ;(grouped[t.status] ?? grouped.todo).push(t)
    }
    return grouped
  }, [tasks])

  const moveMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Status }) =>
      api.updateTask(id, { status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] })
      qc.invalidateQueries({ queryKey: ["projects"] })
      qc.invalidateQueries({ queryKey: ["project", activeProjectId] })
    },
  })

  const createMutation = useMutation({
    mutationFn: () => {
      const repoIds = project?.repos?.map((r) => r.id) ?? []
      return api.createTask({
        project_id: activeProjectId ?? undefined,
        title: "Untitled task",
        description: "",
        priority: 1,
        selected_repo_ids: repoIds,
      })
    },
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ["tasks"] })
      setActiveTaskId(created.id)
      setView("focus")
    },
  })

  function handleDragEnd(e: DragEndEvent) {
    const activeId = Number(e.active.id)
    const over = e.over?.id ? String(e.over.id) : null
    if (!activeId || !over) return

    // Either dropped on a column directly (id = "col:<status>") or over a card.
    let toStatus: Status | null = null
    if (over.startsWith("col:")) {
      toStatus = over.slice(4) as Status
    } else {
      const overId = Number(over)
      const target = tasks.find((t) => t.id === overId)
      toStatus = target?.status ?? null
    }
    if (!toStatus) return

    const task = tasks.find((t) => t.id === activeId)
    if (!task || task.status === toStatus) return

    moveMutation.mutate({ id: activeId, status: toStatus })
  }

  function onOpenTask(id: number) {
    setActiveTaskId(id)
    setView("focus")
  }

  const hasProject = activeProjectId != null
  const showEmpty = !hasProject

  return (
    <main className="view view-kanban">
      <div className="kanban-toolbar">
        <h1 className="kanban-title">
          {hasProject ? (project?.name ?? "—") : "Create your first project"}
        </h1>
        <p className="kanban-sub">
          {hasProject
            ? project?.description || "Drag a card between columns to change its status."
            : "Projects group tasks and their git repos."}
        </p>
        <div className="kanban-actions">
          <button
            className="ghost-btn"
            type="button"
            disabled={!hasProject}
            onClick={() => setView("project")}
          >
            Edit project
          </button>
          <button
            className="primary-btn"
            type="button"
            disabled={!hasProject}
            onClick={() => createMutation.mutate()}
          >
            + NEW TASK
          </button>
        </div>
      </div>

      {!showEmpty ? (
        <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
          <div className="kanban-board">
            {COLUMNS.map((c) => (
              <Column
                key={c.status}
                status={c.status}
                label={c.label}
                className={c.className}
                tasks={byStatus[c.status]}
                onOpen={onOpenTask}
              />
            ))}
          </div>
        </DndContext>
      ) : (
        <div className="kanban-empty">
          <p className="ke-title">Nothing here yet.</p>
          <p className="ke-hint">
            Create a project, point it at a repo folder, and start adding tasks.
          </p>
          <button
            className="primary-btn"
            type="button"
            style={{ marginTop: "var(--space-md)" }}
            onClick={openNewProject}
          >
            + NEW PROJECT
          </button>
        </div>
      )}
    </main>
  )
}
