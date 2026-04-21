import { useEffect, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"
import { Sidecar } from "../components/Sidecar"
import { TaskTerminal } from "../components/TaskTerminal"
import { renderMarkdown } from "../lib/markdown"

export function FocusView() {
  const qc = useQueryClient()
  const activeTaskId = useTasksStore((s) => s.activeTaskId)
  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const setActiveTaskId = useTasksStore((s) => s.setActiveTaskId)
  const setView = useTasksStore((s) => s.setView)
  const sidecarOpen = useTasksStore((s) => s.sidecarOpen)
  const toggleSidecar = useTasksStore((s) => s.toggleSidecar)

  const [termLive, setTermLive] = useState(false)

  const { data: task } = useQuery({
    queryKey: ["task", activeTaskId],
    queryFn: () => api.task(activeTaskId!),
    enabled: activeTaskId != null,
  })

  const { data: project } = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => api.project(activeProjectId!),
    enabled: activeProjectId != null,
  })

  const { data: termStatus, refetch: refetchTermStatus } = useQuery({
    queryKey: ["task-terminal", activeTaskId],
    queryFn: () => api.terminalStatus(activeTaskId!),
    enabled: activeTaskId != null && task?.status !== "done",
    refetchInterval: 5_000,
    retry: 0,
  })

  const alive = termStatus?.alive ?? false

  useEffect(() => {
    setTermLive(alive)
  }, [alive])

  const startMutation = useMutation({
    mutationFn: async () => {
      if (!activeTaskId) return
      await api.ensureWorktrees(activeTaskId).catch((e) => {
        console.warn("[worktrees] ensure failed", e)
      })
      return api.startTerminal(activeTaskId, { cols: 120, rows: 36, force: false })
    },
    onSuccess: async () => {
      await refetchTermStatus()
      await qc.invalidateQueries({ queryKey: ["task", activeTaskId] })
    },
  })

  const stopMutation = useMutation({
    mutationFn: () => api.stopTerminal(activeTaskId!),
    onSuccess: async () => {
      setTermLive(false)
      await refetchTermStatus()
    },
  })

  if (!task) {
    return (
      <main className="view view-focus">
        <div className="focus-chrome">
          <button
            className="focus-back"
            type="button"
            onClick={() => {
              setActiveTaskId(null)
              setView("kanban")
            }}
          >
            ← BOARD
          </button>
          <span className="focus-crumb">—</span>
        </div>
      </main>
    )
  }

  const projectName = project?.name ?? "—"
  const branch =
    task.worktrees?.[0]?.branch ||
    (task.branch_slug ? `newtab/${task.branch_slug}` : "")
  const branchLabel = branch ? `⎇ ${branch}` : "⎇ no worktree yet"
  const isDone = task.status === "done"

  return (
    <main className="view view-focus">
      <div className="focus-chrome">
        <button
          className="focus-back"
          type="button"
          onClick={() => {
            setActiveTaskId(null)
            setView("kanban")
          }}
        >
          ← BOARD
        </button>
        <span className="focus-crumb">
          {projectName} / {task.title}
        </span>
        <span className="focus-spacer"></span>
        <span className="focus-pill">{branchLabel}</span>
        <span className="focus-pill focus-pill--status" data-status={task.status}>
          {task.status.replace("_", " ")}
        </span>
        <div className="focus-term-actions">
          {!isDone && !termLive ? (
            <button
              className="mini-btn"
              type="button"
              onClick={() => startMutation.mutate()}
              disabled={startMutation.isPending}
            >
              {startMutation.isPending ? "STARTING…" : "START"}
            </button>
          ) : null}
          {!isDone && termLive ? (
            <>
              <button
                className="mini-btn"
                type="button"
                onClick={() => refetchTermStatus()}
              >
                REATTACH
              </button>
              <button
                className="mini-btn"
                type="button"
                onClick={() => stopMutation.mutate()}
              >
                STOP
              </button>
            </>
          ) : null}
          <button
            className="mini-btn"
            type="button"
            onClick={toggleSidecar}
          >
            {sidecarOpen ? "HIDE INFO" : "INFO"}
          </button>
        </div>
      </div>

      <div className="focus-body">
        <div className={`focus-terminal${isDone ? " is-summary" : ""}`} id="terminal-host">
          {isDone ? (
            <DoneSummary
              summary={task.summary ?? null}
              completedAt={task.completed_at ?? null}
              onReopen={async () => {
                if (
                  !window.confirm(
                    "Reopen this task? That moves it back to In progress and spawns a fresh worktree + tmux session."
                  )
                ) return
                await api.updateTask(task.id, { status: "in_progress" })
                await qc.invalidateQueries({ queryKey: ["task", task.id] })
                await qc.invalidateQueries({ queryKey: ["tasks"] })
                await refetchTermStatus()
              }}
            />
          ) : termLive ? (
            <TaskTerminal
              key={task.id}
              taskId={task.id}
              onSessionAlive={(a) => setTermLive(a)}
            />
          ) : (
            <p className="terminal-empty">
              Click <strong>START</strong> (or drag this task to <strong>IN PROGRESS</strong> on
              the board) to spawn a tmux session and drop <code>claude</code> into a fresh git
              worktree.
            </p>
          )}
        </div>

        {sidecarOpen ? <Sidecar task={task} /> : null}
      </div>
    </main>
  )
}

function DoneSummary({
  summary,
  completedAt,
  onReopen,
}: {
  summary: string | null
  completedAt: string | number | null
  onReopen: () => void
}) {
  const completedLabel = completedAt
    ? typeof completedAt === "number"
      ? new Date(completedAt * 1000).toISOString().slice(0, 19).replace("T", " ")
      : String(completedAt)
    : null
  const html = summary ? renderMarkdown(summary) : ""
  return (
    <div className="task-summary">
      <div className="task-summary-chrome">
        <span className="ts-label">SUMMARY</span>
        {completedLabel ? (
          <span className="ts-ts">COMPLETED {completedLabel}</span>
        ) : null}
        <span className="ts-spacer"></span>
        <button className="mini-btn" type="button" onClick={onReopen}>
          REOPEN
        </button>
      </div>
      <div className="task-summary-body">
        {summary ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="field-hint">
            No summary captured. This usually means the task never went through In progress.
          </p>
        )}
      </div>
    </div>
  )
}
