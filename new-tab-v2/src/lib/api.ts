/**
 * API client for the local Bun companion server.
 * All endpoints return JSON; errors surface as thrown Errors for TanStack Query.
 */

export const SERVER = "http://127.0.0.1:47321"

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(`${SERVER}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        accept: "application/json",
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...init?.headers,
      },
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new Error(`${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 160)}` : ""}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timeout)
  }
}

// ---- Types (loose — server is the source of truth) ------------------------

export type CacheMeta = {
  source: "live" | "cache" | "cache-stale"
  ageSeconds?: number
}

export type HealthResp = {
  ok: boolean
  ghUser?: string
  hasUhToken?: boolean
}

export type VitalsResp = {
  date?: string
  data?: unknown
  _cache?: CacheMeta
  error?: string
  detail?: string
}

export type PR = {
  number: number
  title: string
  url: string
  updatedAt?: string
  createdAt?: string
  isDraft?: boolean
  labels?: { name: string }[]
  author?: { login: string }
}

export type PrsRepo = {
  repo: string
  short?: string
  mine?: PR[]
  review?: PR[]
  error?: string
}

export type PrsResp = {
  repos: PrsRepo[]
  _cache?: CacheMeta
}

export type ClaudeSession = {
  id?: string
  cwd?: string
  shortCwd?: string
  project?: string
  model?: string
  ageSeconds: number
  matchedProject?: { id: number; name: string } | null
  matchedRepo?: { id: number; name: string } | null
  isWorktree?: boolean
  worktreeId?: string
  repoHint?: string
}

export type ClaudeResp = {
  sessions: ClaudeSession[]
  activeWindowSeconds?: number
}

export type Task = {
  id: number
  project_id: number
  title: string
  description?: string | null
  status: "todo" | "in_progress" | "blocked" | "done"
  priority: 0 | 1 | 2
  due_date?: string | null
  selected_repo_ids?: number[]
  selected_skills?: string[]
  linked_pr_urls?: string[]
  linked_session_ids?: string[]
  last_prompt?: string | null
  tmux_session?: string | null
  terminal_started_at?: number | null
  worktrees?: unknown[]
  branch_slug?: string
  summary?: string | null
  completed_at?: number | null
}

export type TasksResp = {
  tasks: Task[]
}

export type Project = {
  id: number
  name: string
  description?: string | null
  color?: string | null
}

export type ProjectsResp = {
  projects: Project[]
}

// ---- Endpoints -------------------------------------------------------------

export const api = {
  health: () => json<HealthResp>("/api/health"),
  vitals: () => json<VitalsResp>("/api/vitals"),
  prs: () => json<PrsResp>("/api/prs"),
  claudeSessions: () => json<ClaudeResp>("/api/claude-sessions"),
  tasks: (status?: Task["status"]) =>
    json<TasksResp>(`/api/tasks${status ? `?status=${status}` : ""}`),
  projects: () => json<ProjectsResp>("/api/projects"),
  refresh: (target: "vitals" | "prs" | "all") =>
    json<{ ok: boolean }>(`/api/refresh?target=${target}`),
  openInCursor: (path: string) =>
    json<{ ok: boolean; error?: string }>("/api/open-in-cursor", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
}
