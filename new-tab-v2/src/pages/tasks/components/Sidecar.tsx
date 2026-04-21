import { useEffect, useRef, useState } from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api, type Task, type ClaudeSession } from "@/lib/api"
import { useTasksStore } from "../store"

type SaveState = "idle" | "saving" | "saved" | "error"

function shortenPr(url: string): string {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url)
  return m ? `${m[1]}#${m[2]}` : url
}

export function Sidecar({ task }: { task: Task }) {
  const qc = useQueryClient()
  const setView = useTasksStore((s) => s.setView)
  const setActiveTaskId = useTasksStore((s) => s.setActiveTaskId)
  const showPrompt = useTasksStore((s) => s.showPrompt)

  const [saveState, setSaveState] = useState<SaveState>("idle")
  const [saveMessage, setSaveMessage] = useState<string>("")
  const debounceRef = useRef<number | null>(null)

  const activeProjectId = useTasksStore((s) => s.activeProjectId)
  const { data: project } = useQuery({
    queryKey: ["project", activeProjectId],
    queryFn: () => api.project(activeProjectId!),
    enabled: activeProjectId != null,
  })
  const { data: skillsData } = useQuery({
    queryKey: ["skills"],
    queryFn: api.skills,
  })
  const { data: sessionsData, refetch: refetchSessions } = useQuery({
    queryKey: ["claude-sessions"],
    queryFn: api.claudeSessions,
  })

  const repos = project?.repos ?? []
  const skills = skillsData?.skills ?? []
  const sessions = (sessionsData?.sessions ?? []) as ClaudeSession[]

  const [draft, setDraft] = useState(task)
  useEffect(() => {
    setDraft(task)
  }, [task.id, task.status, task.priority, task.due_date, task.completed_at, task.summary])

  const patchMutation = useMutation({
    mutationFn: (patch: Partial<Task>) => api.updateTask(task.id, patch),
    onMutate: () => {
      setSaveState("saving")
      setSaveMessage("SAVING…")
    },
    onSuccess: (updated) => {
      setDraft(updated)
      setSaveState("saved")
      setSaveMessage("SAVED")
      window.setTimeout(() => setSaveState("idle"), 1200)
      qc.invalidateQueries({ queryKey: ["task", task.id] })
      qc.invalidateQueries({ queryKey: ["tasks"] })
      qc.invalidateQueries({ queryKey: ["projects"] })
    },
    onError: (err: Error) => {
      setSaveState("error")
      setSaveMessage(`ERR · ${err.message.slice(0, 60)}`)
    },
  })

  function patchImmediate(patch: Partial<Task>) {
    setDraft((d) => ({ ...d, ...patch }))
    patchMutation.mutate(patch)
  }

  function patchDebounced(patch: Partial<Task>) {
    setDraft((d) => ({ ...d, ...patch }))
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => {
      patchMutation.mutate(patch)
    }, 400)
  }

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTask(task.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tasks"] })
      qc.invalidateQueries({ queryKey: ["projects"] })
      setActiveTaskId(null)
      setView("kanban")
    },
  })

  const genMutation = useMutation({
    mutationFn: () => api.generatePrompt(task.id),
    onSuccess: (r) => showPrompt(r.prompt || ""),
  })

  function toggleRepo(repoId: number, checked: boolean) {
    const set = new Set(draft.selected_repo_ids)
    checked ? set.add(repoId) : set.delete(repoId)
    patchImmediate({ selected_repo_ids: [...set] })
  }

  function addSkill(name: string) {
    if (!name.trim()) return
    const set = new Set(draft.selected_skills)
    set.add(name.trim())
    patchImmediate({ selected_skills: [...set] })
  }

  function removeSkill(name: string) {
    patchImmediate({
      selected_skills: draft.selected_skills.filter((s) => s !== name),
    })
  }

  function addPr(url: string) {
    if (!url.trim() || draft.linked_pr_urls.includes(url.trim())) return
    patchImmediate({ linked_pr_urls: [...draft.linked_pr_urls, url.trim()] })
  }

  function removePr(url: string) {
    patchImmediate({
      linked_pr_urls: draft.linked_pr_urls.filter((u) => u !== url),
    })
  }

  function toggleSession(sessionId: string, checked: boolean) {
    const set = new Set(draft.linked_session_ids)
    checked ? set.add(sessionId) : set.delete(sessionId)
    patchImmediate({ linked_session_ids: [...set] })
  }

  async function openInCursor(path: string) {
    await api.openInCursor(path).catch(() => ({ ok: false }))
  }

  const wt = draft.worktrees?.[0]

  return (
    <aside className="focus-sidecar">
      <header className="sidecar-head">
        <span className="pane-no">INFO</span>
        <span className="pane-label">TASK</span>
        <span
          className="save-state"
          data-visible={saveState !== "idle"}
          data-tone={saveState === "saving" ? "busy" : saveState === "saved" ? "ok" : saveState === "error" ? "error" : "idle"}
        >
          {saveMessage}
        </span>
      </header>
      <div className="sidecar-body">
        <input
          type="text"
          className="editor-title-input"
          value={draft.title}
          placeholder="Untitled task"
          onChange={(e) => patchDebounced({ title: e.target.value })}
        />

        <div className="editor-meta-row">
          <label className="field">
            <span className="field-label">STATUS</span>
            <select
              value={draft.status}
              onChange={(e) => patchImmediate({ status: e.target.value as Task["status"] })}
            >
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="blocked">Blocked</option>
              <option value="done">Done</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">PRIORITY</span>
            <select
              value={draft.priority}
              onChange={(e) =>
                patchImmediate({ priority: Number(e.target.value) as Task["priority"] })
              }
            >
              <option value="0">Low</option>
              <option value="1">Medium</option>
              <option value="2">High</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">DUE</span>
            <input
              type="date"
              value={draft.due_date ?? ""}
              onChange={(e) => patchImmediate({ due_date: e.target.value || null })}
            />
          </label>
        </div>

        {wt ? (
          <div className="sidecar-row">
            <div className="k">Worktree</div>
            <div className="v">
              <code style={{ fontFamily: "var(--font-mono)", fontSize: 11 }}>
                {wt.worktree_path.replace(/^\/Users\/[^/]+/, "~")}
              </code>
              <br />
              <button
                className="mini-btn"
                type="button"
                style={{ marginTop: 6 }}
                onClick={() => openInCursor(wt.worktree_path)}
              >
                OPEN IN CURSOR
              </button>
            </div>
          </div>
        ) : null}

        <label className="field">
          <span className="field-label">DETAILS</span>
          <textarea
            value={draft.description ?? ""}
            placeholder="What needs to happen?"
            onChange={(e) => patchDebounced({ description: e.target.value })}
          />
        </label>

        <section className="editor-section">
          <h3>Repositories</h3>
          <div className="repo-grid">
            {repos.length === 0 ? (
              <p className="field-hint">No repos — add some in the project editor.</p>
            ) : (
              repos.map((r) => {
                const checked = draft.selected_repo_ids.includes(r.id)
                return (
                  <label
                    key={r.id}
                    className={`repo-check${checked ? " is-checked" : ""}`}
                  >
                    <input
                      type="checkbox"
                      value={r.id}
                      checked={checked}
                      onChange={(e) => toggleRepo(r.id, e.target.checked)}
                    />
                    <span className="repo-check-body">
                      <span className="repo-check-name">{r.name}</span>
                      <span className="repo-check-cat">{r.category}</span>
                    </span>
                  </label>
                )
              })
            )}
          </div>
        </section>

        <section className="editor-section">
          <h3>Skills</h3>
          <SkillsRow
            selected={draft.selected_skills}
            all={skills.map((s) => s.name)}
            onAdd={addSkill}
            onRemove={removeSkill}
          />
        </section>

        <section className="editor-section">
          <h3>Linked PRs</h3>
          <div className="chip-row">
            {draft.linked_pr_urls.map((u) => (
              <span key={u} className="chip">
                {shortenPr(u)}
                <button
                  type="button"
                  className="chip-x"
                  aria-label="remove"
                  onClick={() => removePr(u)}
                >
                  ×
                </button>
              </span>
            ))}
            <input
              className="chip-input"
              placeholder="Paste GitHub PR URL + enter"
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.currentTarget.value.trim()) {
                  e.preventDefault()
                  addPr(e.currentTarget.value)
                  e.currentTarget.value = ""
                }
              }}
            />
          </div>
        </section>

        <section className="editor-section">
          <h3>Active Claude sessions</h3>
          <div className="session-picker">
            {sessions.length === 0 ? (
              <p className="field-hint">No sessions active right now.</p>
            ) : (
              sessions.map((s) => {
                const sessionId = s.id ?? ""
                const linked = draft.linked_session_ids.includes(sessionId)
                return (
                  <label
                    key={sessionId}
                    className={`session-option${linked ? " is-linked" : ""}`}
                  >
                    <input
                      type="checkbox"
                      value={sessionId}
                      checked={linked}
                      onChange={(e) => toggleSession(sessionId, e.target.checked)}
                    />
                    <span>
                      <span className="name">{s.project ?? "—"}</span>
                      <br />
                      <span className="cwd">
                        {(s.cwd ?? "").replace(/^\/Users\/[^/]+/, "~")}
                      </span>
                    </span>
                    <span className="age">{s.ageSeconds}s</span>
                  </label>
                )
              })
            )}
          </div>
        </section>

        <div className="editor-actions">
          <button
            className="primary-btn"
            type="button"
            onClick={() => genMutation.mutate()}
          >
            Generate prompt
          </button>
          <button
            className="ghost-btn"
            type="button"
            onClick={() => refetchSessions()}
          >
            Refresh sessions
          </button>
          <button
            className="danger-btn"
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `Delete "${draft.title}"?\n\nThis will also kill its tmux session and remove its git worktree.`
                )
              ) {
                deleteMutation.mutate()
              }
            }}
          >
            Delete task
          </button>
        </div>
      </div>
    </aside>
  )
}

function SkillsRow({
  selected,
  all,
  onAdd,
  onRemove,
}: {
  selected: string[]
  all: string[]
  onAdd: (name: string) => void
  onRemove: (name: string) => void
}) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)

  const suggestions = all
    .filter((n) => !selected.includes(n))
    .filter((n) => !query || n.toLowerCase().includes(query.toLowerCase()))
    .slice(0, 12)

  return (
    <div className="chip-row">
      {selected.map((s) => (
        <span key={s} className="chip">
          {s}
          <button
            type="button"
            className="chip-x"
            aria-label="remove"
            onClick={() => onRemove(s)}
          >
            ×
          </button>
        </span>
      ))}
      <span className="chip-input-wrap">
        <input
          className="chip-input"
          placeholder="Add skill… (enter to add)"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) {
              e.preventDefault()
              onAdd(query)
              setQuery("")
              setOpen(false)
            }
          }}
        />
        {open && suggestions.length > 0 ? (
          <div className="suggest-list">
            {suggestions.map((n) => (
              <div
                key={n}
                className="suggest-item"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onAdd(n)
                  setQuery("")
                  setOpen(false)
                }}
              >
                {n}
              </div>
            ))}
          </div>
        ) : null}
      </span>
    </div>
  )
}
