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

export type Worktree = {
  repo_id: number
  repo_name: string
  branch: string
  worktree_path: string
  head_sha?: string
  created_at?: number
}

export type Task = {
  id: number
  project_id: number
  title: string
  description?: string | null
  status: "todo" | "in_progress" | "blocked" | "done"
  priority: 0 | 1 | 2
  due_date?: string | null
  selected_repo_ids: number[]
  selected_skills: string[]
  linked_pr_urls: string[]
  linked_session_ids: string[]
  last_prompt?: string | null
  tmux_session?: string | null
  terminal_started_at?: number | null
  worktrees?: Worktree[]
  branch_slug?: string
  summary?: string | null
  completed_at?: string | number | null
}

export type TasksResp = {
  tasks: Task[]
}

export type Repo = {
  id: number
  project_id: number
  name: string
  url?: string | null
  category: "frontend" | "backend" | "mobile" | "other"
  soul?: string | null
  local_path?: string | null
}

export type Project = {
  id: number
  name: string
  description?: string | null
  color?: string | null
  task_count?: number
  open_task_count?: number
  repo_count?: number
  repos?: Repo[]
}

export type ProjectsResp = {
  projects: Project[]
}

export type Skill = {
  name: string
  description?: string
}

export type PickFolderResp = {
  cancelled?: boolean
  path?: string
  name?: string
  git_url?: string | null
}

export type TaskTerminalStatus = {
  alive: boolean
  session?: string
  cols?: number
  rows?: number
}

// ---- Endpoints -------------------------------------------------------------

export const api = {
  // Global
  health: () =>
    json<
      HealthResp & { version?: string; projectCount?: number; taskCount?: number }
    >("/api/health"),
  vitals: () => json<VitalsResp>("/api/vitals"),
  prs: () => json<PrsResp>("/api/prs"),
  claudeSessions: () => json<ClaudeResp>("/api/claude-sessions"),
  refresh: (target: "vitals" | "prs" | "all") =>
    json<{ ok: boolean }>(`/api/refresh?target=${target}`),
  openInCursor: (path: string) =>
    json<{ ok: boolean; error?: string }>("/api/open-in-cursor", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  pickFolder: (prompt = "Pick a folder") =>
    json<PickFolderResp>("/api/pick-folder", {
      method: "POST",
      body: JSON.stringify({ prompt }),
    }),
  reset: () => json<{ ok: boolean }>("/api/reset", { method: "POST" }),

  // Tasks
  tasks: (params?: { status?: Task["status"]; project_id?: number }) => {
    const q = new URLSearchParams()
    if (params?.status) q.set("status", params.status)
    if (params?.project_id !== undefined)
      q.set("project_id", String(params.project_id))
    const qs = q.toString()
    return json<TasksResp>(`/api/tasks${qs ? `?${qs}` : ""}`)
  },
  task: (id: number) => json<Task>(`/api/tasks/${id}`),
  createTask: (data: Partial<Task>) =>
    json<Task>("/api/tasks", { method: "POST", body: JSON.stringify(data) }),
  updateTask: (id: number, patch: Partial<Task>) =>
    json<Task>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteTask: (id: number) =>
    json<{ ok: boolean }>(`/api/tasks/${id}`, { method: "DELETE" }),
  generatePrompt: (id: number) =>
    json<{ prompt: string }>(`/api/tasks/${id}/prompt`, { method: "POST" }),

  // Terminal
  terminalStatus: (taskId: number) =>
    json<TaskTerminalStatus>(`/api/tasks/${taskId}/terminal`),
  startTerminal: (taskId: number, opts: { cols: number; rows: number; force?: boolean }) =>
    json<{ session: string; cols: number; rows: number }>(
      `/api/tasks/${taskId}/terminal`,
      { method: "POST", body: JSON.stringify(opts) }
    ),
  stopTerminal: (taskId: number) =>
    json<{ ok: boolean }>(`/api/tasks/${taskId}/terminal`, { method: "DELETE" }),

  // Worktrees
  ensureWorktrees: (taskId: number) =>
    json<{ worktrees: Worktree[] }>(`/api/tasks/${taskId}/worktrees`, {
      method: "POST",
    }),
  removeWorktrees: (taskId: number) =>
    json<{ ok: boolean }>(`/api/tasks/${taskId}/worktrees`, { method: "DELETE" }),

  // Projects
  projects: () => json<ProjectsResp>("/api/projects"),
  project: (id: number) => json<Project>(`/api/projects/${id}`),
  createProject: (data: Partial<Project> & { name: string; local_path?: string; git_url?: string; category?: string }) =>
    json<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateProject: (id: number, patch: Partial<Project>) =>
    json<Project>(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: number) =>
    json<{ ok: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),

  // Repos (scoped under project or by id)
  createRepo: (
    projectId: number,
    data: { name: string; category?: string; url?: string; local_path?: string; soul?: string }
  ) =>
    json<Repo>(`/api/projects/${projectId}/repos`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateRepo: (id: number, patch: Partial<Repo>) =>
    json<Repo>(`/api/repos/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteRepo: (id: number) =>
    json<{ ok: boolean }>(`/api/repos/${id}`, { method: "DELETE" }),

  // Skills
  skills: () => json<{ skills: Skill[] }>("/api/skills"),
}

export const WS_SERVER = "ws://127.0.0.1:47321"

// ---- Dashboard layout -----------------------------------------------------

export type WidgetLayoutEntry = {
  widget_id: string
  visible: boolean
  position: number
  config: Record<string, unknown>
}

export type DashboardLayoutResp = { layout: WidgetLayoutEntry[] }

export const dashboardApi = {
  getLayout: () => json<DashboardLayoutResp>("/api/dashboard/layout"),
  putLayout: (layout: WidgetLayoutEntry[]) =>
    json<DashboardLayoutResp>("/api/dashboard/layout", {
      method: "PUT",
      body: JSON.stringify({ layout }),
    }),
  patchWidget: (
    widgetId: string,
    patch: { visible?: boolean; position?: number; config?: Record<string, unknown> }
  ) =>
    json<WidgetLayoutEntry>(`/api/dashboard/layout/${widgetId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
}

