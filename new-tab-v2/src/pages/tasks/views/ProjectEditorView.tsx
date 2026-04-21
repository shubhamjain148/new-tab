import { useEffect, useRef, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api, type Project, type Repo } from "@/lib/api"
import { useTasksStore } from "../store"

export function ProjectEditorView() {
  const qc = useQueryClient()
  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const setActiveProjectId = useTasksStore((s) => s.setActiveProjectId)
  const setView = useTasksStore((s) => s.setView)

  const { data: project } = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => api.project(activeProjectId!),
    enabled: activeProjectId != null,
  })

  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const debounceRef = useRef<number | null>(null)

  useEffect(() => {
    if (project) {
      setName(project.name)
      setDescription(project.description ?? "")
    }
  }, [project?.id, project?.name, project?.description])

  const patchProject = useMutation({
    mutationFn: (patch: Partial<Project>) => api.updateProject(activeProjectId!, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project", activeProjectId] })
      qc.invalidateQueries({ queryKey: ["projects"] })
    },
  })

  function patchDebounced(patch: Partial<Project>) {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      patchProject.mutate(patch)
    }, 400)
  }

  const deleteProject = useMutation({
    mutationFn: () => api.deleteProject(activeProjectId!),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] })
      setActiveProjectId(null)
      setView("kanban")
    },
  })

  const addRepo = useMutation({
    mutationFn: async () => {
      const res = await api.pickFolder("Pick a repo folder")
      if (res.cancelled || !res.path) throw new Error("cancelled")
      return api.createRepo(activeProjectId!, {
        name: res.name ?? "Unnamed",
        category: "other",
        local_path: res.path,
        url: res.git_url ?? undefined,
      })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project", activeProjectId] })
      qc.invalidateQueries({ queryKey: ["projects"] })
    },
    onError: (err: Error) => {
      if (err.message !== "cancelled") console.warn("[addRepo] failed", err)
    },
  })

  if (!project) {
    return (
      <main className="view view-project">
        <div className="project-chrome">
          <button className="focus-back" type="button" onClick={() => setView("kanban")}>
            ← BOARD
          </button>
          <span className="focus-crumb">PROJECT</span>
        </div>
        <div className="project-body">
          <p className="field-hint">Loading…</p>
        </div>
      </main>
    )
  }

  return (
    <main className="view view-project">
      <div className="project-chrome">
        <button className="focus-back" type="button" onClick={() => setView("kanban")}>
          ← BOARD
        </button>
        <span className="focus-crumb">PROJECT · {project.name.toUpperCase()}</span>
      </div>

      <div className="project-body">
        <div className="editor-title-row">
          <input
            type="text"
            className="editor-title-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              patchDebounced({ name: e.target.value })
            }}
          />
        </div>

        <label className="field">
          <span className="field-label">DESCRIPTION</span>
          <input
            type="text"
            value={description}
            placeholder="one-liner"
            onChange={(e) => {
              setDescription(e.target.value)
              patchDebounced({ description: e.target.value })
            }}
          />
        </label>

        <section className="editor-section">
          <div className="sub-head">
            <h3>Repositories</h3>
            <button
              className="mini-btn primary"
              type="button"
              onClick={() => addRepo.mutate()}
              disabled={addRepo.isPending}
            >
              {addRepo.isPending ? "CHOOSING…" : "+ ADD REPO"}
            </button>
          </div>
          <div className="repo-list">
            {(project.repos ?? []).length === 0 ? (
              <p className="field-hint">No repos. Add one.</p>
            ) : (
              project.repos!.map((r) => <RepoRow key={r.id} repo={r} />)
            )}
          </div>
        </section>

        <div className="editor-actions">
          <button
            className="danger-btn"
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `Delete project "${project.name}"?\n\nAll tasks under it (and their worktrees + tmux sessions) will be removed.`
                )
              ) {
                deleteProject.mutate()
              }
            }}
          >
            Delete project
          </button>
        </div>
      </div>
    </main>
  )
}

function RepoRow({ repo }: { repo: Repo }) {
  const qc = useQueryClient()
  const [local, setLocal] = useState(repo)
  const debounceRef = useRef<number | null>(null)
  useEffect(() => setLocal(repo), [repo.id, repo.name, repo.category, repo.url, repo.local_path, repo.soul])

  const patch = useMutation({
    mutationFn: (p: Partial<Repo>) => api.updateRepo(repo.id, p),
    onSuccess: (updated) => {
      setLocal(updated)
      qc.invalidateQueries({ queryKey: ["project", repo.project_id] })
    },
  })

  const remove = useMutation({
    mutationFn: () => api.deleteRepo(repo.id),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ["project", repo.project_id] }),
  })

  function patchDebounced(p: Partial<Repo>) {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => patch.mutate(p), 400)
  }

  return (
    <div className="repo-card">
      <div className="repo-card-head">
        <input
          type="text"
          className="repo-name-input"
          value={local.name}
          onChange={(e) => {
            setLocal((l) => ({ ...l, name: e.target.value }))
            patchDebounced({ name: e.target.value })
          }}
        />
        <select
          value={local.category}
          onChange={(e) => {
            const category = e.target.value as Repo["category"]
            setLocal((l) => ({ ...l, category }))
            patch.mutate({ category })
          }}
        >
          <option value="frontend">Frontend</option>
          <option value="backend">Backend</option>
          <option value="mobile">Mobile</option>
          <option value="other">Other</option>
        </select>
        <button
          className="mini-btn danger"
          type="button"
          onClick={() => {
            if (window.confirm(`Remove "${local.name}" from this project?`)) remove.mutate()
          }}
        >
          REMOVE
        </button>
      </div>
      <label className="field">
        <span className="field-label">LOCAL PATH</span>
        <input
          type="text"
          value={local.local_path ?? ""}
          placeholder="/Users/…"
          onChange={(e) => {
            setLocal((l) => ({ ...l, local_path: e.target.value }))
            patchDebounced({ local_path: e.target.value || null })
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">GIT REMOTE</span>
        <input
          type="text"
          value={local.url ?? ""}
          placeholder="git@…"
          onChange={(e) => {
            setLocal((l) => ({ ...l, url: e.target.value }))
            patchDebounced({ url: e.target.value || null })
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">SOUL (repo context for prompts)</span>
        <textarea
          value={local.soul ?? ""}
          rows={4}
          placeholder="What this repo is, its conventions, anything Claude should know."
          onChange={(e) => {
            setLocal((l) => ({ ...l, soul: e.target.value }))
            patchDebounced({ soul: e.target.value || null })
          }}
        />
      </label>
    </div>
  )
}
