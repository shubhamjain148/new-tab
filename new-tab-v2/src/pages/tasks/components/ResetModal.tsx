import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"

export function ResetModal() {
  const qc = useQueryClient()
  const open = useTasksStore((s) => s.resetOpen)
  const close = useTasksStore((s) => s.closeReset)
  const setActiveProjectId = useTasksStore((s) => s.setActiveProjectId)
  const setActiveTaskId = useTasksStore((s) => s.setActiveTaskId)
  const setView = useTasksStore((s) => s.setView)

  const [confirm, setConfirm] = useState("")
  const mutation = useMutation({
    mutationFn: api.reset,
    onSuccess: () => {
      setActiveProjectId(null)
      setActiveTaskId(null)
      setView("kanban")
      setConfirm("")
      qc.invalidateQueries()
      close()
    },
  })

  if (!open) return null

  const canReset = confirm.trim().toLowerCase() === "reset"

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal modal-sm" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="pane-no">DANGER</span>
          <span className="pane-label">RESET ALL DATA</span>
          <button className="mini-btn" type="button" onClick={close}>×</button>
        </div>
        <p className="reset-warning">
          Wipes every project, repo, task, cached API response. Kills every{" "}
          <code>chromext-task-*</code> tmux session and removes every worktree under{" "}
          <code>~/.new-tab/worktrees</code>. No undo.
        </p>
        <label className="field">
          <span className="field-label">TYPE "RESET" TO CONFIRM</span>
          <input
            type="text"
            value={confirm}
            autoComplete="off"
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button
            className="ghost-btn"
            type="button"
            onClick={() => {
              setConfirm("")
              close()
            }}
          >
            Cancel
          </button>
          <button
            className="danger-btn"
            type="button"
            disabled={!canReset || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? "Wiping…" : "Wipe everything"}
          </button>
        </div>
      </div>
    </div>
  )
}
