import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { useTasksStore } from "../store"

export function NewProjectModal() {
  const qc = useQueryClient()
  const open = useTasksStore((s) => s.newProjectOpen)
  const close = useTasksStore((s) => s.closeNewProject)
  const setActiveProjectId = useTasksStore((s) => s.setActiveProjectId)

  const [path, setPath] = useState("")
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [category, setCategory] = useState("other")
  const [gitUrl, setGitUrl] = useState<string | null>(null)
  const [detected, setDetected] = useState<string>(
    "We'll auto-detect the git remote and make this your first repo."
  )
  const [browsing, setBrowsing] = useState(false)

  function reset() {
    setPath("")
    setName("")
    setDescription("")
    setCategory("other")
    setGitUrl(null)
    setDetected("We'll auto-detect the git remote and make this your first repo.")
  }

  async function browse() {
    setBrowsing(true)
    try {
      const r = await api.pickFolder("Pick the project's root folder")
      if (r.cancelled || !r.path) return
      setPath(r.path)
      setGitUrl(r.git_url ?? null)
      if (!name.trim()) setName(r.name ?? "")
      setDetected(
        r.git_url ? `Git remote detected: ${r.git_url}` : "No git remote detected — you can still add a local repo."
      )
    } finally {
      setBrowsing(false)
    }
  }

  const create = useMutation({
    mutationFn: () =>
      api.createProject({
        name: name.trim() || "Untitled",
        description,
        local_path: path,
        git_url: gitUrl ?? undefined,
        category,
      }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["projects"] })
      setActiveProjectId(p.id)
      reset()
      close()
    },
  })

  if (!open) return null

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal modal-sm" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <span className="pane-no">NEW</span>
          <span className="pane-label">PROJECT</span>
          <button className="mini-btn" type="button" onClick={close}>×</button>
        </div>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">PROJECT FOLDER</span>
            <div className="path-row">
              <input
                type="text"
                value={path}
                placeholder="Click Browse to pick a folder"
                readOnly
              />
              <button
                className="mini-btn primary"
                type="button"
                onClick={browse}
                disabled={browsing}
              >
                {browsing ? "CHOOSING…" : "BROWSE…"}
              </button>
            </div>
            <span className="field-hint">{detected}</span>
          </label>
          <label className="field">
            <span className="field-label">NAME</span>
            <input
              type="text"
              value={name}
              placeholder="e.g. OptionX"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">DESCRIPTION</span>
            <input
              type="text"
              value={description}
              placeholder="one-liner"
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="field">
            <span className="field-label">FIRST REPO CATEGORY</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="frontend">Frontend</option>
              <option value="backend">Backend</option>
              <option value="mobile">Mobile</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>
        <div className="modal-actions">
          <button
            className="ghost-btn"
            type="button"
            onClick={() => {
              reset()
              close()
            }}
          >
            Cancel
          </button>
          <button
            className="primary-btn"
            type="button"
            disabled={!path || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? "Creating…" : "Create"}
          </button>
        </div>
      </div>
    </div>
  )
}
