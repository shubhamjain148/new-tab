import { readdir, stat, open, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, basename, dirname } from "node:path";
import { homedir, tmpdir } from "node:os";
import { Database } from "bun:sqlite";
import type { ServerWebSocket, Subprocess } from "bun";

const ENV = {
  UH_TOKEN: Bun.env.UH_TOKEN ?? "",
  GH_USER: Bun.env.GH_USER ?? "",
  PORT: Number(Bun.env.PORT ?? 47321),
  GH_REPOS: (Bun.env.GH_REPOS ?? "option-x-tech/phoenix,option-x-tech/pegasus")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  CLAUDE_ACTIVE_WINDOW_SECONDS: Number(Bun.env.CLAUDE_ACTIVE_WINDOW_SECONDS ?? 180),
  DATA_DB_PATH: Bun.env.DATA_DB_PATH ?? join(import.meta.dir, "data.db"),
};

const PROJECTS_DIR = join(homedir(), ".claude", "projects");

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function todayInLocalTZ(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ===========================================================================
// Database
// ===========================================================================
const db = new Database(ENV.DATA_DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

// New columns added since 0.2.0 — run migrations
function ensureColumn(table: string, name: string, defn: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${defn}`);
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS api_cache (
    key         TEXT PRIMARY KEY,
    data        TEXT NOT NULL,
    fetched_at  INTEGER NOT NULL,
    expires_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    description TEXT DEFAULT '',
    color       TEXT NOT NULL DEFAULT 'amber',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS repos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    url         TEXT DEFAULT '',
    category    TEXT NOT NULL DEFAULT 'other',
    soul        TEXT NOT NULL DEFAULT '',
    local_path  TEXT DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_repos_project ON repos(project_id);

  CREATE TABLE IF NOT EXISTS tasks (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id          INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title               TEXT NOT NULL,
    description         TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'todo',
    priority            INTEGER NOT NULL DEFAULT 1,
    due_date            TEXT DEFAULT '',
    selected_repo_ids   TEXT NOT NULL DEFAULT '[]',
    selected_skills     TEXT NOT NULL DEFAULT '[]',
    linked_pr_urls      TEXT NOT NULL DEFAULT '[]',
    linked_session_ids  TEXT NOT NULL DEFAULT '[]',
    last_prompt         TEXT NOT NULL DEFAULT '',
    created_at          TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_status  ON tasks(status);
`);

ensureColumn("tasks", "tmux_session", "TEXT DEFAULT ''");
ensureColumn("tasks", "terminal_started_at", "TEXT DEFAULT ''");
ensureColumn("tasks", "worktrees", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("tasks", "branch_slug", "TEXT NOT NULL DEFAULT ''");
ensureColumn("tasks", "summary", "TEXT NOT NULL DEFAULT ''");
ensureColumn("tasks", "completed_at", "TEXT DEFAULT ''");

// Dashboard widget layout. Rows are per-widget; `position` orders visible
// widgets; `visible` toggles gallery drawer membership; `config` is widget-
// specific JSON (e.g. selected Google Photos album id, RSS feed list).
db.run(`
  CREATE TABLE IF NOT EXISTS dashboard_layout (
    widget_id TEXT PRIMARY KEY,
    visible   INTEGER NOT NULL DEFAULT 1,
    position  INTEGER NOT NULL DEFAULT 0,
    config    TEXT    NOT NULL DEFAULT '{}'
  );
`);

// No auto-seed — user creates their own projects via the Task Manager UI.

const jsonCol = (v: unknown, fallback: unknown[] = []): unknown[] => {
  if (typeof v !== "string" || v === "") return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

// ---------------------------------------------------------------------------
// API response cache (SQLite-backed)
// ---------------------------------------------------------------------------
const CACHE_TTL_SECONDS = Number(Bun.env.CACHE_TTL_SECONDS ?? 300); // 5 min
const CACHE_REFRESH_EVERY_SECONDS = Number(Bun.env.CACHE_REFRESH_EVERY_SECONDS ?? 300);

type CacheRow = { key: string; data: string; fetched_at: number; expires_at: number };

function cacheGet(key: string): { data: unknown; fetchedAt: number; expiresAt: number } | null {
  const row = db.prepare("SELECT * FROM api_cache WHERE key = ?").get(key) as CacheRow | undefined;
  if (!row) return null;
  try {
    return { data: JSON.parse(row.data), fetchedAt: row.fetched_at, expiresAt: row.expires_at };
  } catch { return null; }
}

function cacheSet(key: string, data: unknown, ttlSec = CACHE_TTL_SECONDS) {
  const now = Date.now();
  db.prepare(`
    INSERT INTO api_cache (key, data, fetched_at, expires_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      data = excluded.data,
      fetched_at = excluded.fetched_at,
      expires_at = excluded.expires_at
  `).run(key, JSON.stringify(data), now, now + ttlSec * 1000);
}

function cacheMeta(hit: { fetchedAt: number; expiresAt: number } | null, source: "live" | "cache" | "cache-stale") {
  if (!hit) return { source, ageSeconds: 0, ttlSeconds: CACHE_TTL_SECONDS };
  return {
    source,
    ageSeconds: Math.round((Date.now() - hit.fetchedAt) / 1000),
    fetchedAt: new Date(hit.fetchedAt).toISOString(),
    expiresAt: new Date(hit.expiresAt).toISOString(),
    ttlSeconds: CACHE_TTL_SECONDS,
  };
}

type ProjectRow = {
  id: number; name: string; description: string; color: string;
  created_at: string; updated_at: string;
};

type RepoRow = {
  id: number; project_id: number; name: string; url: string;
  category: string; soul: string; local_path: string;
  created_at: string; updated_at: string;
};

type TaskRow = {
  id: number; project_id: number; title: string; description: string;
  status: string; priority: number; due_date: string;
  selected_repo_ids: string; selected_skills: string;
  linked_pr_urls: string; linked_session_ids: string;
  last_prompt: string; created_at: string; updated_at: string;
  tmux_session?: string; terminal_started_at?: string;
  worktrees: string; branch_slug: string;
  summary?: string; completed_at?: string;
};

type WorktreeRecord = {
  repo_id: number;
  repo_name: string;
  branch: string;
  worktree_path: string;
  base_repo_path: string;
  head_sha: string;
  created_at: string;
};

function shapeTask(t: TaskRow) {
  return {
    ...t,
    selected_repo_ids: jsonCol(t.selected_repo_ids) as number[],
    selected_skills: jsonCol(t.selected_skills) as string[],
    linked_pr_urls: jsonCol(t.linked_pr_urls) as string[],
    linked_session_ids: jsonCol(t.linked_session_ids) as string[],
    worktrees: jsonCol(t.worktrees ?? "[]") as WorktreeRecord[],
  };
}

// ===========================================================================
// /api/vitals — Ultrahuman daily metrics (with SQLite cache)
// ===========================================================================
async function fetchUpstreamVitals(date: string): Promise<{ date: string; data: unknown }> {
  if (!ENV.UH_TOKEN) throw new Error("UH_TOKEN not set");
  const upstream = `https://partner.ultrahuman.com/api/v1/partner/daily_metrics?date=${encodeURIComponent(date)}`;
  const res = await fetch(upstream, { headers: { Authorization: ENV.UH_TOKEN } });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`ultrahuman ${res.status}: ${text.slice(0, 300)}`);
    (err as any).status = res.status;
    throw err;
  }
  let data: unknown;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { date, data };
}

async function handleVitals(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const date = url.searchParams.get("date") ?? todayInLocalTZ();
  const force = url.searchParams.get("refresh") === "1";
  const key = `vitals:${date}`;

  const cached = cacheGet(key);
  const fresh = cached && cached.expiresAt > Date.now();

  if (cached && fresh && !force) {
    return jsonResponse({ ...(cached.data as object), _cache: cacheMeta(cached, "cache") });
  }

  if (!ENV.UH_TOKEN) {
    if (cached) {
      return jsonResponse({ ...(cached.data as object), _cache: cacheMeta(cached, "cache-stale"), _warning: "UH_TOKEN not set; serving cache" });
    }
    return jsonResponse({ error: "UH_TOKEN not set in server/.env" }, 503);
  }

  try {
    const body = await fetchUpstreamVitals(date);
    cacheSet(key, body);
    const justCached = cacheGet(key);
    return jsonResponse({ ...body, _cache: cacheMeta(justCached, "live") });
  } catch (err) {
    if (cached) {
      return jsonResponse({
        ...(cached.data as object),
        _cache: cacheMeta(cached, "cache-stale"),
        _warning: `upstream failed, serving stale cache: ${String(err)}`,
      });
    }
    return jsonResponse({ error: "fetch failed", detail: String(err) }, 502);
  }
}

// ===========================================================================
// /api/prs — GitHub open PRs
// ===========================================================================
type GhPr = {
  number: number; title: string; url: string; isDraft: boolean;
  createdAt: string; updatedAt: string;
  author: { login: string } | null;
  reviewRequests: Array<{ login?: string; name?: string }>;
  labels: Array<{ name: string; color?: string }>;
  additions?: number; deletions?: number;
};

async function ghPrList(repo: string): Promise<GhPr[]> {
  const proc = Bun.spawn(
    [
      "gh", "pr", "list",
      "--repo", repo,
      "--state", "open",
      "--limit", "50",
      "--json", "number,title,url,isDraft,createdAt,updatedAt,author,reviewRequests,labels,additions,deletions",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(`gh pr list ${repo} exited ${exitCode}: ${stderr.trim()}`);
  }
  return JSON.parse(stdout) as GhPr[];
}

async function fetchUpstreamPrs(): Promise<{ user: string; repos: Array<any> }> {
  const repos = ENV.GH_REPOS;
  const user = ENV.GH_USER.toLowerCase();
  const results = await Promise.allSettled(repos.map((r) => ghPrList(r)));
  const payload = repos.map((repo, i) => {
    const entry = results[i];
    const short = basename(repo);
    if (!entry || entry.status === "rejected") {
      return {
        repo, short,
        error: entry?.status === "rejected" ? String(entry.reason) : "missing",
        mine: [], review: [], others: [],
      };
    }
    const mine: GhPr[] = [];
    const review: GhPr[] = [];
    const others: GhPr[] = [];
    for (const pr of entry.value) {
      const authorMatch = (pr.author?.login ?? "").toLowerCase() === user;
      const reviewerMatch = pr.reviewRequests.some(
        (r) => (r.login ?? "").toLowerCase() === user,
      );
      if (authorMatch) mine.push(pr);
      else if (reviewerMatch) review.push(pr);
      else others.push(pr);
    }
    return { repo, short, mine, review, others };
  });
  return { user: ENV.GH_USER, repos: payload };
}

async function handlePrs(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const force = url.searchParams.get("refresh") === "1";
  const key = "prs:all";
  const cached = cacheGet(key);
  const fresh = cached && cached.expiresAt > Date.now();

  if (cached && fresh && !force) {
    return jsonResponse({ ...(cached.data as object), _cache: cacheMeta(cached, "cache") });
  }
  try {
    const body = await fetchUpstreamPrs();
    cacheSet(key, body);
    const justCached = cacheGet(key);
    return jsonResponse({ ...body, _cache: cacheMeta(justCached, "live") });
  } catch (err) {
    if (cached) {
      return jsonResponse({
        ...(cached.data as object),
        _cache: cacheMeta(cached, "cache-stale"),
        _warning: `gh fetch failed, serving stale cache: ${String(err)}`,
      });
    }
    return jsonResponse({ error: "gh fetch failed", detail: String(err) }, 502);
  }
}

// ===========================================================================
// /api/claude-sessions — active Claude Code sessions
// ===========================================================================
async function readLastJsonLine(path: string, size: number): Promise<Record<string, unknown> | null> {
  const CHUNK = 16 * 1024;
  const start = Math.max(0, size - CHUNK);
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    if (lines.length === 0) return null;
    const candidates = start > 0 ? lines.slice(1) : lines;
    for (let i = candidates.length - 1; i >= 0; i--) {
      const raw = candidates[i];
      if (!raw) continue;
      try { return JSON.parse(raw) as Record<string, unknown>; } catch { /* keep scanning */ }
    }
    return null;
  } finally {
    await fh.close();
  }
}

function prettyProject(cwd: string | undefined, slug: string): string {
  if (cwd) {
    const segs = cwd.split("/").filter(Boolean);
    const last = segs.at(-1);
    const prev = segs.at(-2);
    if (last && prev) return `${prev}/${last}`;
    if (last) return last;
  }
  const seg = slug.replace(/^-/, "").split("-").filter(Boolean).pop();
  return seg ?? slug;
}

type ActiveSession = {
  sessionId: string | null;
  project: string;
  cwd: string | null;
  model: string | null;
  lastActivityAt: string;
  ageSeconds: number;
  jsonlPath: string;
};

async function scanActiveSessions(): Promise<ActiveSession[]> {
  let slugs: string[];
  try { slugs = await readdir(PROJECTS_DIR); } catch { return []; }
  const now = Date.now();
  const windowMs = ENV.CLAUDE_ACTIVE_WINDOW_SECONDS * 1000;
  const sessions: ActiveSession[] = [];

  await Promise.all(
    slugs.map(async (slug) => {
      const dir = join(PROJECTS_DIR, slug);
      let dirStat;
      try { dirStat = await stat(dir); } catch { return; }
      if (!dirStat.isDirectory()) return;

      let entries: string[];
      try { entries = await readdir(dir); } catch { return; }

      for (const entry of entries) {
        if (!entry.endsWith(".jsonl")) continue;
        const full = join(dir, entry);
        let st;
        try { st = await stat(full); } catch { continue; }
        const ageMs = now - st.mtimeMs;
        if (ageMs > windowMs) continue;

        const last = await readLastJsonLine(full, st.size).catch(() => null);
        const cwd = typeof last?.cwd === "string" ? (last.cwd as string) : null;
        const sessionId = typeof last?.sessionId === "string"
          ? (last.sessionId as string)
          : entry.replace(/\.jsonl$/, "");
        const message = (last?.message ?? null) as { model?: string } | null;
        const model = typeof message?.model === "string" ? message.model : null;

        sessions.push({
          sessionId,
          project: prettyProject(cwd ?? undefined, slug),
          cwd,
          model,
          lastActivityAt: new Date(st.mtimeMs).toISOString(),
          ageSeconds: Math.round(ageMs / 1000),
          jsonlPath: full,
        });
      }
    }),
  );

  sessions.sort((a, b) => a.ageSeconds - b.ageSeconds);
  return sessions;
}

function classifyCwd(cwd: string | null): {
  isWorktree: boolean;
  worktreeId: string | null;
  repoHint: string | null;
  shortCwd: string;
} {
  if (!cwd) return { isWorktree: false, worktreeId: null, repoHint: null, shortCwd: "" };
  const short = cwd.replace(homedir(), "~");
  const segs = cwd.split("/").filter(Boolean);
  // e.g. /Users/x/.cline/worktrees/880d9/optra  → worktree=true, id=880d9, repo=optra
  const wtIdx = segs.indexOf("worktrees");
  if (wtIdx >= 0) {
    return {
      isWorktree: true,
      worktreeId: segs[wtIdx + 1] ?? null,
      repoHint: segs[wtIdx + 2] ?? null,
      shortCwd: short,
    };
  }
  // e.g. /Users/x/Documents/OptionX/phoenix  → not a worktree but repo=phoenix
  return {
    isWorktree: false,
    worktreeId: null,
    repoHint: segs.at(-1) ?? null,
    shortCwd: short,
  };
}

async function handleClaudeSessions(): Promise<Response> {
  const sessions = await scanActiveSessions();
  const projectsWithRepos = db.prepare(`
    SELECT r.id AS repo_id, r.name AS repo_name, r.local_path, r.url,
           p.id AS project_id, p.name AS project_name
    FROM repos r JOIN projects p ON p.id = r.project_id
    WHERE r.local_path != ''
  `).all() as Array<{
    repo_id: number; repo_name: string; local_path: string; url: string;
    project_id: number; project_name: string;
  }>;

  const enriched = sessions.map((s) => {
    const meta = classifyCwd(s.cwd);
    let match: any = null;
    if (s.cwd) {
      for (const r of projectsWithRepos) {
        if (r.local_path && s.cwd.startsWith(r.local_path)) { match = r; break; }
      }
    }
    return {
      ...s,
      shortCwd: meta.shortCwd,
      isWorktree: meta.isWorktree,
      worktreeId: meta.worktreeId,
      repoHint: meta.repoHint,
      matchedRepo: match ? { id: match.repo_id, name: match.repo_name, url: match.url } : null,
      matchedProject: match ? { id: match.project_id, name: match.project_name } : null,
    };
  });

  return jsonResponse({
    activeWindowSeconds: ENV.CLAUDE_ACTIVE_WINDOW_SECONDS,
    count: enriched.length,
    sessions: enriched,
  });
}

// ===========================================================================
// /api/open — open a path in Cursor (or Finder) via the system `open` / `cursor` CLI
// ===========================================================================
async function handleOpenInCursor(req: Request): Promise<Response> {
  if (req.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405);
  const body = await req.json().catch(() => ({})) as { path?: string; app?: string };
  if (!body.path) return jsonResponse({ error: "path required" }, 400);
  const absPath = body.path.startsWith("~")
    ? body.path.replace(/^~/, homedir())
    : body.path;

  // Prefer the `cursor` CLI if installed. Fall back to `open -a Cursor` on macOS.
  const app = body.app || "cursor";
  const preferCursorCli = app === "cursor";

  async function tryRun(cmd: string[]): Promise<{ ok: boolean; exit: number; stderr: string }> {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([
      new Response(p.stderr).text(),
      p.exited,
    ]);
    return { ok: exitCode === 0, exit: exitCode, stderr: stderr.trim() };
  }

  if (preferCursorCli) {
    // 1) cursor <path>
    const r1 = await tryRun(["cursor", absPath]);
    if (r1.ok) return jsonResponse({ ok: true, opened: absPath, used: "cursor" });
    // 2) open -a Cursor <path>  (macOS)
    const r2 = await tryRun(["open", "-a", "Cursor", absPath]);
    if (r2.ok) return jsonResponse({ ok: true, opened: absPath, used: "open -a Cursor" });
    return jsonResponse({
      error: "failed to open in Cursor",
      tried: ["cursor", "open -a Cursor"],
      details: { cursor: r1.stderr, "open -a Cursor": r2.stderr },
    }, 500);
  }

  // Generic: use `open` (macOS)
  const r = await tryRun(["open", absPath]);
  return r.ok
    ? jsonResponse({ ok: true, opened: absPath, used: "open" })
    : jsonResponse({ error: "open failed", stderr: r.stderr }, 500);
}

// ===========================================================================
// /api/projects, /api/repos
// ===========================================================================
function getProjectWithRepos(id: number) {
  const p = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
  if (!p) return null;
  const repos = db.prepare("SELECT * FROM repos WHERE project_id = ? ORDER BY id").all(id) as RepoRow[];
  return { ...p, repos };
}

async function handleProjects(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const m = url.pathname.match(/^\/api\/projects(?:\/(\d+))?$/);
  if (!m) return jsonResponse({ error: "not found" }, 404);
  const id = m[1] ? Number(m[1]) : null;

  if (req.method === "GET" && id === null) {
    const rows = db.prepare(`
      SELECT p.*,
             (SELECT COUNT(*) FROM repos r WHERE r.project_id = p.id) AS repo_count,
             (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
             (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'done') AS open_task_count
      FROM projects p
      ORDER BY p.updated_at DESC
    `).all() as Array<ProjectRow & { repo_count: number; task_count: number; open_task_count: number }>;
    return jsonResponse({ projects: rows });
  }
  if (req.method === "GET" && id !== null) {
    const full = getProjectWithRepos(id);
    if (!full) return jsonResponse({ error: "not found" }, 404);
    return jsonResponse(full);
  }
  if (req.method === "POST" && id === null) {
    const body = await req.json().catch(() => ({})) as any;
    if (!body.name) return jsonResponse({ error: "name required" }, 400);
    const info = db.prepare(
      "INSERT INTO projects (name, description, color) VALUES (?, ?, ?)",
    ).run(body.name, body.description ?? "", body.color ?? "amber");
    return jsonResponse(getProjectWithRepos(Number(info.lastInsertRowid)), 201);
  }
  if (req.method === "PATCH" && id !== null) {
    const body = await req.json().catch(() => ({})) as any;
    const fields: string[] = [];
    const values: unknown[] = [];
    for (const k of ["name", "description", "color"]) {
      if (k in body) { fields.push(`${k} = ?`); values.push(body[k]); }
    }
    if (fields.length === 0) return jsonResponse(getProjectWithRepos(id));
    values.push(id);
    db.prepare(`UPDATE projects SET ${fields.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...values as any[]);
    return jsonResponse(getProjectWithRepos(id));
  }
  if (req.method === "DELETE" && id !== null) {
    db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ error: "method not allowed" }, 405);
}

async function handleRepos(req: Request): Promise<Response> {
  const url = new URL(req.url);

  // POST /api/projects/:pid/repos  is routed here too via the router
  const nested = url.pathname.match(/^\/api\/projects\/(\d+)\/repos$/);
  const direct = url.pathname.match(/^\/api\/repos\/(\d+)$/);

  if (nested && req.method === "POST") {
    const pid = Number(nested[1]);
    const body = await req.json().catch(() => ({})) as any;
    if (!body.name) return jsonResponse({ error: "name required" }, 400);
    const info = db.prepare(`
      INSERT INTO repos (project_id, name, url, category, soul, local_path)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      pid,
      body.name,
      body.url ?? "",
      body.category ?? "other",
      body.soul ?? "",
      body.local_path ?? "",
    );
    const row = db.prepare("SELECT * FROM repos WHERE id = ?").get(info.lastInsertRowid) as RepoRow;
    return jsonResponse(row, 201);
  }

  if (direct && (req.method === "PATCH" || req.method === "DELETE")) {
    const rid = Number(direct[1]);
    if (req.method === "DELETE") {
      db.prepare("DELETE FROM repos WHERE id = ?").run(rid);
      return jsonResponse({ ok: true });
    }
    const body = await req.json().catch(() => ({})) as any;
    const fields: string[] = [];
    const values: unknown[] = [];
    for (const k of ["name", "url", "category", "soul", "local_path"]) {
      if (k in body) { fields.push(`${k} = ?`); values.push(body[k]); }
    }
    if (fields.length === 0) {
      return jsonResponse(db.prepare("SELECT * FROM repos WHERE id = ?").get(rid));
    }
    values.push(rid);
    db.prepare(`UPDATE repos SET ${fields.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...values as any[]);
    return jsonResponse(db.prepare("SELECT * FROM repos WHERE id = ?").get(rid));
  }

  return jsonResponse({ error: "not found" }, 404);
}

// ===========================================================================
// /api/tasks
// ===========================================================================
async function handleTasks(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const listMatch  = url.pathname === "/api/tasks";
  const itemMatch  = url.pathname.match(/^\/api\/tasks\/(\d+)$/);
  const promptMatch = url.pathname.match(/^\/api\/tasks\/(\d+)\/prompt$/);

  if (promptMatch && req.method === "POST") {
    return handlePromptGeneration(Number(promptMatch[1]));
  }

  if (listMatch && req.method === "GET") {
    const pid = url.searchParams.get("project_id");
    const status = url.searchParams.get("status");
    const limit = Number(url.searchParams.get("limit") ?? "200");
    const where: string[] = [];
    const params: unknown[] = [];
    if (pid) { where.push("project_id = ?"); params.push(Number(pid)); }
    if (status) { where.push("status = ?"); params.push(status); }
    const rows = db.prepare(`
      SELECT * FROM tasks
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY
        CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 WHEN 'blocked' THEN 2 ELSE 3 END,
        priority DESC,
        COALESCE(NULLIF(due_date, ''), '9999-12-31') ASC,
        updated_at DESC
      LIMIT ?
    `).all(...params as any[], limit) as TaskRow[];
    return jsonResponse({ tasks: rows.map(shapeTask) });
  }

  if (listMatch && req.method === "POST") {
    const body = await req.json().catch(() => ({})) as any;
    if (!body.project_id) return jsonResponse({ error: "project_id required" }, 400);
    if (!body.title) return jsonResponse({ error: "title required" }, 400);
    const info = db.prepare(`
      INSERT INTO tasks
        (project_id, title, description, status, priority, due_date,
         selected_repo_ids, selected_skills, linked_pr_urls, linked_session_ids)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Number(body.project_id),
      body.title,
      body.description ?? "",
      body.status ?? "todo",
      Number(body.priority ?? 1),
      body.due_date ?? "",
      JSON.stringify(body.selected_repo_ids ?? []),
      JSON.stringify(body.selected_skills ?? []),
      JSON.stringify(body.linked_pr_urls ?? []),
      JSON.stringify(body.linked_session_ids ?? []),
    );
    const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(info.lastInsertRowid) as TaskRow;
    return jsonResponse(shapeTask(row), 201);
  }

  if (itemMatch) {
    const tid = Number(itemMatch[1]);
    if (req.method === "GET") {
      const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid) as TaskRow | undefined;
      if (!row) return jsonResponse({ error: "not found" }, 404);
      return jsonResponse(shapeTask(row));
    }
    if (req.method === "PATCH") {
      const body = await req.json().catch(() => ({})) as any;
      const before = db.prepare("SELECT status, tmux_session FROM tasks WHERE id = ?").get(tid) as
        | { status: string; tmux_session: string }
        | undefined;
      if (!before) return jsonResponse({ error: "not found" }, 404);

      const fields: string[] = [];
      const values: unknown[] = [];
      for (const k of ["title", "description", "status", "due_date"]) {
        if (k in body) { fields.push(`${k} = ?`); values.push(body[k]); }
      }
      if ("priority" in body) { fields.push("priority = ?"); values.push(Number(body.priority)); }
      for (const k of ["selected_repo_ids", "selected_skills", "linked_pr_urls", "linked_session_ids"]) {
        if (k in body) { fields.push(`${k} = ?`); values.push(JSON.stringify(body[k] ?? [])); }
      }
      if ("last_prompt" in body) { fields.push("last_prompt = ?"); values.push(body.last_prompt ?? ""); }
      if (fields.length === 0) {
        const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid) as TaskRow | undefined;
        if (!row) return jsonResponse({ error: "not found" }, 404);
        return jsonResponse(shapeTask(row));
      }
      values.push(tid);
      db.prepare(`UPDATE tasks SET ${fields.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...values as any[]);

      // Lifecycle hook: flipping status → in_progress creates worktrees
      // (cline-style isolation), then spawns the tmux session running
      // `claude --permission-mode bypassPermissions` inside the worktree.
      if (body.status === "in_progress" && before.status !== "in_progress") {
        const hasSession = before.tmux_session && tmuxHasSession(before.tmux_session);
        if (!hasSession) {
          (async () => {
            try {
              await ensureTaskWorktrees(tid);
            } catch (e) {
              console.warn(`[tasks] worktree setup failed for ${tid}, falling back to local_path:`, e);
            }
            await startTaskTerminal(tid, {}).catch((e) =>
              console.error(`[tasks] auto-start terminal failed for ${tid}:`, e),
            );
          })();
        }
      }

      // Lifecycle hook: flipping status → done harvests a summary from git
      // (commits + diffstat + uncommitted files), kills tmux, removes the
      // worktrees. Branch is kept so unmerged work isn't lost. Task row stays.
      if (body.status === "done" && before.status !== "done") {
        try {
          finalizeTaskDone(tid);
        } catch (e) {
          console.warn(`[tasks] done finalize failed for ${tid}:`, e);
        }
      }

      const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid) as TaskRow;
      return jsonResponse(shapeTask(row));
    }
    if (req.method === "DELETE") {
      // Best-effort: kill tmux + remove worktrees before dropping the row.
      try { cleanupTaskWorktrees(tid); } catch (e) { console.warn(`[tasks] cleanup during delete ${tid}:`, e); }
      db.prepare("DELETE FROM tasks WHERE id = ?").run(tid);
      return jsonResponse({ ok: true });
    }
  }

  return jsonResponse({ error: "not found" }, 404);
}

// ===========================================================================
// /api/skills — enumerate SKILL.md files under ~/.claude
// ===========================================================================
type SkillEntry = {
  name: string;
  description: string;
  source: string;
};

function parseFrontmatter(text: string): Record<string, string> {
  const m = text.match(/^---\s*([\s\S]*?)\s*---/);
  if (!m) return {};
  const body = m[1] ?? "";
  const out: Record<string, string> = {};
  for (const raw of body.split("\n")) {
    const kv = raw.match(/^(\w[\w-]*)\s*:\s*(.*)\s*$/);
    if (!kv) continue;
    let val = (kv[2] ?? "").trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    out[kv[1] ?? ""] = val;
  }
  return out;
}

async function walkSkills(root: string, maxDepth = 6): Promise<string[]> {
  const results: string[] = [];
  async function go(dir: string, depth: number) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".claude") continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        await go(full, depth + 1);
      } else if (e.isFile() && e.name === "SKILL.md") {
        results.push(full);
      }
    }
  }
  await go(root, 0);
  return results;
}

async function handleSkills(): Promise<Response> {
  const roots = [
    join(homedir(), ".claude", "skills"),
    join(homedir(), ".claude", "plugins"),
  ];
  const seen = new Set<string>();
  const entries: SkillEntry[] = [];
  for (const root of roots) {
    const files = await walkSkills(root);
    for (const f of files) {
      try {
        const raw = await readFile(f, "utf8");
        const fm = parseFrontmatter(raw);
        const name = fm.name || basename(dirname(f));
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({
          name,
          description: (fm.description || "").slice(0, 220),
          source: f.replace(homedir(), "~"),
        });
      } catch { /* skip */ }
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return jsonResponse({ count: entries.length, skills: entries });
}

// ===========================================================================
// Prompt generation
// ===========================================================================
const CATEGORY_HEADING: Record<string, string> = {
  frontend: "Frontend repositories",
  backend: "Backend / API repositories",
  mobile: "Mobile repositories",
  other: "Other repositories",
};

const CATEGORY_PREAMBLE: Record<string, string> = {
  frontend: "When working here, respect existing component patterns, design tokens, and accessibility. Match styling conventions already present.",
  backend: "When working here, follow existing service boundaries and data-access patterns. Guard against regressions in API shape and maintain backward compatibility.",
  mobile: "When working here, respect platform conventions (iOS/Android). Watch for memory, battery, and offline behavior.",
  other: "Follow the repo's existing conventions.",
};

function categoryOrder(cat: string): number {
  return ["frontend", "backend", "mobile", "other"].indexOf(cat);
}

async function handlePromptGeneration(tid: number): Promise<Response> {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid) as TaskRow | undefined;
  if (!task) return jsonResponse({ error: "task not found" }, 404);
  const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(task.project_id) as ProjectRow | undefined;
  if (!project) return jsonResponse({ error: "project missing" }, 500);

  const selectedRepoIds = jsonCol(task.selected_repo_ids) as number[];
  const skills = jsonCol(task.selected_skills) as string[];
  const prUrls = jsonCol(task.linked_pr_urls) as string[];
  const sessionIds = jsonCol(task.linked_session_ids) as string[];

  let repos: RepoRow[] = [];
  if (selectedRepoIds.length > 0) {
    const placeholders = selectedRepoIds.map(() => "?").join(",");
    repos = db.prepare(
      `SELECT * FROM repos WHERE id IN (${placeholders})`,
    ).all(...selectedRepoIds) as RepoRow[];
  } else {
    repos = db.prepare("SELECT * FROM repos WHERE project_id = ?").all(task.project_id) as RepoRow[];
  }

  // Group repos by category
  const byCat = new Map<string, RepoRow[]>();
  for (const r of repos) {
    const k = r.category || "other";
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k)!.push(r);
  }
  const orderedCats = [...byCat.keys()].sort((a, b) => categoryOrder(a) - categoryOrder(b));

  const out: string[] = [];
  out.push(`# Task: ${task.title}`);
  out.push("");
  out.push(`**Project:** ${project.name}`);
  if (task.due_date) out.push(`**Due:** ${task.due_date}`);
  out.push(`**Priority:** ${["low", "medium", "high"][task.priority] ?? "medium"}`);
  out.push("");

  if (task.description && task.description.trim()) {
    out.push("## Details");
    out.push("");
    out.push(task.description.trim());
    out.push("");
  }

  for (const cat of orderedCats) {
    const rs = byCat.get(cat) ?? [];
    out.push(`## ${CATEGORY_HEADING[cat] ?? cat}`);
    out.push("");
    out.push(`_${CATEGORY_PREAMBLE[cat] ?? ""}_`);
    out.push("");
    for (const r of rs) {
      out.push(`### ${r.name}`);
      if (r.url) out.push(`- URL: ${r.url}`);
      if (r.local_path) out.push(`- Local path: \`${r.local_path}\``);
      out.push("");
      if (r.soul && r.soul.trim()) {
        out.push("**Context (repo soul):**");
        out.push("");
        out.push(r.soul.trim());
        out.push("");
      } else {
        out.push("_(no repo soul captured yet — consider adding one in the new-tab task manager)_");
        out.push("");
      }
    }
  }

  if (skills.length > 0) {
    out.push("## Skills to apply");
    out.push("");
    for (const s of skills) out.push(`- \`/${s}\``);
    out.push("");
  }

  if (prUrls.length > 0) {
    out.push("## Linked PRs");
    out.push("");
    for (const u of prUrls) out.push(`- ${u}`);
    out.push("");
  }

  if (sessionIds.length > 0) {
    out.push("## Linked Claude sessions");
    out.push("");
    for (const s of sessionIds) out.push(`- ${s}`);
    out.push("");
  }

  out.push("---");
  out.push("");
  out.push("Please complete this task respecting the repo souls above. For cross-repo changes, work in the order Frontend → Backend → Mobile unless a dependency demands otherwise.");

  const prompt = out.join("\n");
  db.prepare("UPDATE tasks SET last_prompt = ?, updated_at = datetime('now') WHERE id = ?").run(prompt, tid);

  return jsonResponse({ prompt, task_id: tid });
}

// ===========================================================================
// /api/pick-folder — native macOS folder picker via osascript
// ===========================================================================
async function handlePickFolder(req: Request): Promise<Response> {
  if (req.method !== "POST" && req.method !== "GET") {
    return jsonResponse({ error: "method not allowed" }, 405);
  }
  let prompt = "Choose a folder";
  let defaultPath: string | null = null;
  if (req.method === "POST") {
    const body = await req.json().catch(() => ({})) as { prompt?: string; defaultPath?: string };
    if (body.prompt) prompt = body.prompt;
    if (body.defaultPath) defaultPath = body.defaultPath;
  } else {
    const url = new URL(req.url);
    if (url.searchParams.get("prompt")) prompt = url.searchParams.get("prompt") as string;
  }
  const safePrompt = prompt.replace(/"/g, '\\"');
  const defaultClause = defaultPath
    ? ` default location POSIX file "${defaultPath.replace(/"/g, '\\"')}"`
    : "";
  const script = `
    tell application "System Events"
      activate
    end tell
    try
      set theFolder to choose folder with prompt "${safePrompt}"${defaultClause}
      return POSIX path of theFolder
    on error number -128
      return "__CANCELLED__"
    end try
  `;
  const proc = Bun.spawn(["osascript", "-e", script], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) {
    return jsonResponse({ error: "osascript failed", stderr: stderr.trim() }, 500);
  }
  const out = stdout.trim();
  if (out === "__CANCELLED__") return jsonResponse({ cancelled: true });
  const path = out.replace(/\/$/, "");

  // Best-effort: detect git repo URL and guess a name
  const name = path.split("/").filter(Boolean).pop() ?? "";
  let gitUrl = "";
  const git = Bun.spawnSync(["git", "-C", path, "remote", "get-url", "origin"]);
  if (git.exitCode === 0) {
    gitUrl = new TextDecoder().decode(git.stdout).trim();
    // Normalize ssh → https url for github/etc.
    if (gitUrl.startsWith("git@github.com:")) {
      gitUrl = "https://github.com/" + gitUrl.slice("git@github.com:".length).replace(/\.git$/, "");
    } else if (gitUrl.endsWith(".git")) {
      gitUrl = gitUrl.replace(/\.git$/, "");
    }
  }
  return jsonResponse({ path, name, git_url: gitUrl });
}

// ===========================================================================
// /api/reset — wipe all data + kill all chromext tmux sessions
// ===========================================================================
async function handleReset(req: Request): Promise<Response> {
  if (req.method !== "POST") return jsonResponse({ error: "method not allowed" }, 405);
  const body = await req.json().catch(() => ({})) as { confirm?: string };
  if (body.confirm !== "yes-wipe-everything") {
    return jsonResponse({
      error: "confirmation required",
      hint: "POST {\"confirm\":\"yes-wipe-everything\"} to proceed",
    }, 400);
  }

  // Kill all chromext-task-* tmux sessions
  const list = Bun.spawnSync(["tmux", "list-sessions", "-F", "#S"]);
  const killed: string[] = [];
  if (list.exitCode === 0) {
    const names = new TextDecoder().decode(list.stdout).split("\n").filter((n) => n.startsWith(TMUX_PREFIX));
    for (const n of names) {
      Bun.spawnSync(["tmux", "kill-session", "-t", n]);
      killed.push(n);
    }
  }

  // Close any live WebSockets
  for (const ws of activeSockets) {
    try { ws.close(1000, "reset"); } catch {}
    try { ws.data.proc?.kill(); } catch {}
  }
  activeSockets.clear();

  // Truncate tables
  db.exec(`
    DELETE FROM tasks;
    DELETE FROM repos;
    DELETE FROM projects;
    DELETE FROM api_cache;
    DELETE FROM sqlite_sequence WHERE name IN ('tasks','repos','projects');
  `);

  return jsonResponse({ ok: true, killed, tables_cleared: ["tasks", "repos", "projects", "api_cache"] });
}

// ===========================================================================
// Refresh / background loop
// ===========================================================================
async function refreshVitalsCache(): Promise<{ ok: boolean; error?: string; ageSeconds?: number }> {
  if (!ENV.UH_TOKEN) return { ok: false, error: "UH_TOKEN not set" };
  const date = todayInLocalTZ();
  try {
    const body = await fetchUpstreamVitals(date);
    cacheSet(`vitals:${date}`, body);
    return { ok: true, ageSeconds: 0 };
  } catch (err) { return { ok: false, error: String(err) }; }
}

async function refreshPrsCache(): Promise<{ ok: boolean; error?: string }> {
  try {
    const body = await fetchUpstreamPrs();
    cacheSet("prs:all", body);
    return { ok: true };
  } catch (err) { return { ok: false, error: String(err) }; }
}

async function handleRefresh(req: Request): Promise<Response> {
  if (req.method !== "POST" && req.method !== "GET") {
    return jsonResponse({ error: "method not allowed" }, 405);
  }
  const url = new URL(req.url);
  const target = url.searchParams.get("target") ?? "all";
  const out: Record<string, unknown> = { target, ran: [] as string[] };
  if (target === "vitals" || target === "all") {
    const r = await refreshVitalsCache();
    (out.ran as string[]).push("vitals");
    out.vitals = r;
  }
  if (target === "prs" || target === "all") {
    const r = await refreshPrsCache();
    (out.ran as string[]).push("prs");
    out.prs = r;
  }
  return jsonResponse(out);
}

// Background: refresh caches every 5 minutes.
let bgTimer: ReturnType<typeof setInterval> | null = null;
function startBackgroundRefresh() {
  if (bgTimer) clearInterval(bgTimer);
  const tick = async () => {
    const v = await refreshVitalsCache();
    const p = await refreshPrsCache();
    const now = new Date().toISOString();
    console.log(`[bg ${now}] vitals=${v.ok ? "ok" : v.error} prs=${p.ok ? "ok" : p.error}`);
  };
  // prime right away, then on interval
  tick().catch((e) => console.error("[bg] initial refresh failed", e));
  bgTimer = setInterval(tick, CACHE_REFRESH_EVERY_SECONDS * 1000);
}

// ===========================================================================
// Per-task git worktrees (~/.new-tab/worktrees/<project>/<task>/<repo>)
// ===========================================================================
const WORKTREE_ROOT = join(homedir(), ".new-tab", "worktrees");
await mkdir(WORKTREE_ROOT, { recursive: true }).catch(() => {});

function slugify(s: string, max = 48): string {
  const base = s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (base || "untitled").slice(0, max).replace(/-+$/, "");
}

function runGit(cwd: string, args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const p = Bun.spawnSync(["git", "-C", cwd, ...args]);
  return {
    ok: p.exitCode === 0,
    stdout: new TextDecoder().decode(p.stdout).trim(),
    stderr: new TextDecoder().decode(p.stderr).trim(),
  };
}

/** Resolve the canonical main working tree when cwd is itself a worktree. */
function resolveBaseRepoPath(cwd: string): string {
  // `git rev-parse --path-format=absolute --git-common-dir` → the main .git
  // dir (not the worktree's gitdir). Parent of that is the main repo root.
  const r = runGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!r.ok) return cwd;
  const commonDir = r.stdout;
  // Common-dir is typically "<main>/.git". If it ends in ".git" strip it.
  if (commonDir.endsWith("/.git")) return commonDir.slice(0, -"/.git".length);
  // Bare repo: fall back to git rev-parse --show-toplevel if available
  const top = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  return top.ok && top.stdout ? top.stdout : cwd;
}

/** Pick a branch start point: origin/main → origin/master → HEAD. */
function pickBranchStartPoint(repoPath: string): string {
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    if (runGit(repoPath, ["rev-parse", "--verify", "--quiet", ref]).ok) return ref;
  }
  return "HEAD";
}

async function ensureTaskWorktrees(taskId: number): Promise<WorktreeRecord[]> {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId) as TaskRow | undefined;
  if (!task) throw new Error(`task ${taskId} not found`);

  const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(task.project_id) as
    | ProjectRow
    | undefined;
  if (!project) throw new Error(`project ${task.project_id} missing`);

  const repoIds = jsonCol(task.selected_repo_ids) as number[];
  if (repoIds.length === 0) {
    // Default to every repo in the project (user likely didn't pick specific ones)
    const all = db.prepare("SELECT id FROM repos WHERE project_id = ?").all(task.project_id) as { id: number }[];
    for (const r of all) repoIds.push(r.id);
  }

  const existing = jsonCol(task.worktrees ?? "[]") as WorktreeRecord[];
  const byRepoId = new Map(existing.map((w) => [w.repo_id, w]));

  const projectSlug = slugify(project.name);
  const taskSlug = `task-${task.id}-${slugify(task.title)}`;
  const branch = `newtab/${taskSlug}`;

  const out: WorktreeRecord[] = [];

  for (const rid of repoIds) {
    const repo = db.prepare("SELECT * FROM repos WHERE id = ?").get(rid) as RepoRow | undefined;
    if (!repo) continue;
    if (!repo.local_path) continue; // Can't worktree without a source

    // Reuse existing record if the worktree dir is still present
    const existingRec = byRepoId.get(rid);
    const targetDir = join(WORKTREE_ROOT, projectSlug, taskSlug, repo.name);
    if (existingRec && existingRec.worktree_path === targetDir) {
      const stat = runGit(targetDir, ["rev-parse", "--show-toplevel"]);
      if (stat.ok) {
        out.push(existingRec);
        continue;
      }
    }

    const baseRepo = resolveBaseRepoPath(repo.local_path);
    // Best-effort fetch so the branch start point is fresh.
    runGit(baseRepo, ["fetch", "--quiet", "--prune"]);
    const startPoint = pickBranchStartPoint(baseRepo);

    // If the branch already exists in the base repo, reuse it.
    const branchExists = runGit(baseRepo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok;

    // Make sure the parent dir exists
    await mkdir(dirname(targetDir), { recursive: true }).catch(() => {});

    const addArgs = branchExists
      ? ["worktree", "add", targetDir, branch]
      : ["worktree", "add", "-b", branch, targetDir, startPoint];
    const add = runGit(baseRepo, addArgs);
    if (!add.ok) {
      // If the dir exists but is broken, try to prune and retry once.
      runGit(baseRepo, ["worktree", "prune"]);
      const retry = runGit(baseRepo, addArgs);
      if (!retry.ok) {
        throw new Error(`git worktree add failed for ${repo.name}: ${add.stderr || retry.stderr}`);
      }
    }

    const head = runGit(targetDir, ["rev-parse", "HEAD"]);
    out.push({
      repo_id: rid,
      repo_name: repo.name,
      branch,
      worktree_path: targetDir,
      base_repo_path: baseRepo,
      head_sha: head.ok ? head.stdout : "",
      created_at: new Date().toISOString(),
    });
  }

  db.prepare("UPDATE tasks SET worktrees = ?, branch_slug = ?, updated_at = datetime('now') WHERE id = ?").run(
    JSON.stringify(out),
    taskSlug,
    taskId,
  );
  return out;
}

/**
 * Mark a task done: harvest a summary from git (commits + diffstat on the
 * task branch), kill tmux, remove worktrees (keep the branch). The task row
 * itself stays — the user can re-open it later if the work wasn't really done.
 */
function finalizeTaskDone(taskId: number): { summary: string; removed: string[]; errors: string[] } {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId) as TaskRow | undefined;
  if (!task) return { summary: "", removed: [], errors: [`task ${taskId} not found`] };

  const worktrees = jsonCol(task.worktrees ?? "[]") as WorktreeRecord[];
  const lines: string[] = [];
  lines.push(`# ${task.title}`);
  lines.push("");
  if (task.description?.trim()) {
    lines.push(task.description.trim());
    lines.push("");
  }

  if (worktrees.length > 0) {
    for (const w of worktrees) {
      lines.push(`## ${w.repo_name} — \`${w.branch}\``);
      lines.push("");
      // Try origin/main then main then the recorded head_sha as the base for log/diff
      const base = (() => {
        for (const ref of ["origin/main", "origin/master", "main", "master"]) {
          if (runGit(w.base_repo_path, ["rev-parse", "--verify", "--quiet", ref]).ok) return ref;
        }
        return w.head_sha || "HEAD~1";
      })();
      const log = runGit(w.worktree_path, ["log", `${base}..HEAD`, "--pretty=format:- %h %s", "--no-merges"]);
      const stat = runGit(w.worktree_path, ["diff", "--shortstat", `${base}..HEAD`]);
      const status = runGit(w.worktree_path, ["status", "--short"]);
      const ahead = runGit(w.worktree_path, ["rev-list", "--count", `${base}..HEAD`]);
      const aheadN = ahead.ok ? ahead.stdout : "0";

      lines.push(`**Base:** \`${base}\`  ·  **Commits:** ${aheadN}  ·  **HEAD:** \`${w.head_sha.slice(0, 8)}\``);
      lines.push("");
      if (log.ok && log.stdout) {
        lines.push("**Commits on this branch:**");
        lines.push("");
        lines.push(log.stdout);
        lines.push("");
      } else {
        lines.push("_No new commits on this branch._");
        lines.push("");
      }
      if (stat.ok && stat.stdout) {
        lines.push(`**Diff:** ${stat.stdout.trim()}`);
        lines.push("");
      }
      if (status.ok && status.stdout) {
        const staged = status.stdout.split("\n").slice(0, 30).join("\n");
        lines.push("**Uncommitted changes at completion time:**");
        lines.push("```");
        lines.push(staged);
        lines.push("```");
        lines.push("");
      }
    }
  } else {
    lines.push("_No worktrees were created for this task._");
    lines.push("");
  }

  const summary = lines.join("\n").trim();
  const cleanup = cleanupTaskWorktrees(taskId);
  db.prepare(
    "UPDATE tasks SET summary = ?, completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
  ).run(summary, taskId);
  return { summary, removed: cleanup.removed, errors: cleanup.errors };
}

function cleanupTaskWorktrees(taskId: number): { removed: string[]; errors: string[] } {
  const task = db.prepare("SELECT worktrees, tmux_session FROM tasks WHERE id = ?").get(taskId) as
    | { worktrees: string; tmux_session: string }
    | undefined;
  if (!task) return { removed: [], errors: [`task ${taskId} not found`] };

  // Stop tmux + live WebSockets first
  if (task.tmux_session && tmuxHasSession(task.tmux_session)) {
    tmuxKillSession(task.tmux_session);
  }

  const worktrees = jsonCol(task.worktrees ?? "[]") as WorktreeRecord[];
  const removed: string[] = [];
  const errors: string[] = [];

  for (const w of worktrees) {
    // Remove worktree but keep the branch (per user preference).
    const r = runGit(w.base_repo_path, ["worktree", "remove", "--force", w.worktree_path]);
    if (r.ok) {
      removed.push(w.worktree_path);
    } else {
      // Fall back to prune if the worktree dir is already gone.
      runGit(w.base_repo_path, ["worktree", "prune"]);
      errors.push(`${w.repo_name}: ${r.stderr || "remove failed"}`);
    }
  }

  db.prepare("UPDATE tasks SET worktrees = '[]', updated_at = datetime('now') WHERE id = ?").run(taskId);
  return { removed, errors };
}

async function handleTaskWorktrees(req: Request, tid: number): Promise<Response> {
  if (req.method === "POST") {
    try {
      const worktrees = await ensureTaskWorktrees(tid);
      return jsonResponse({ ok: true, task_id: tid, worktrees });
    } catch (err) {
      return jsonResponse({ error: String(err) }, 500);
    }
  }
  if (req.method === "DELETE") {
    const r = cleanupTaskWorktrees(tid);
    return jsonResponse({ ok: true, task_id: tid, ...r });
  }
  if (req.method === "GET") {
    const task = db.prepare("SELECT worktrees, branch_slug FROM tasks WHERE id = ?").get(tid) as
      | { worktrees: string; branch_slug: string }
      | undefined;
    if (!task) return jsonResponse({ error: "not found" }, 404);
    return jsonResponse({
      task_id: tid,
      branch_slug: task.branch_slug,
      worktrees: jsonCol(task.worktrees ?? "[]") as WorktreeRecord[],
    });
  }
  return jsonResponse({ error: "method not allowed" }, 405);
}

// ===========================================================================
// Tmux + PTY terminal bridge
// ===========================================================================
const TMUX_PREFIX = "chromext-task";
const PROMPT_DIR = join(tmpdir(), "chromext-prompts");
await mkdir(PROMPT_DIR, { recursive: true }).catch(() => {});

function tmuxSessionName(taskId: number) { return `${TMUX_PREFIX}-${taskId}`; }

function tmuxHasSession(name: string): boolean {
  const p = Bun.spawnSync(["tmux", "has-session", "-t", name]);
  return p.exitCode === 0;
}

function tmuxKillSession(name: string) {
  Bun.spawnSync(["tmux", "kill-session", "-t", name]);
}

async function promptFilePath(taskId: number) {
  return join(PROMPT_DIR, `task-${taskId}.md`);
}

/**
 * Create (or re-use) a tmux session for this task and kick off
 * `claude --permission-mode bypassPermissions` with the generated prompt.
 */
async function startTaskTerminal(taskId: number, opts: { force?: boolean; cols?: number; rows?: number } = {}) {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId) as TaskRow | undefined;
  if (!task) throw new Error(`task ${taskId} not found`);
  const name = tmuxSessionName(taskId);

  // Prefer the task's worktree path (cline-style isolation). Fall back to
  // the first selected repo's local_path when no worktrees are configured.
  const worktrees = jsonCol(task.worktrees ?? "[]") as WorktreeRecord[];
  const repoIds = jsonCol(task.selected_repo_ids) as number[];
  let cwd = homedir();

  if (worktrees.length > 0 && worktrees[0]?.worktree_path) {
    cwd = worktrees[0].worktree_path;
  } else if (repoIds.length > 0) {
    const placeholders = repoIds.map(() => "?").join(",");
    const firstWithPath = db.prepare(
      `SELECT local_path FROM repos WHERE id IN (${placeholders}) AND local_path != '' LIMIT 1`,
    ).get(...repoIds) as { local_path: string } | undefined;
    if (firstWithPath?.local_path) cwd = firstWithPath.local_path;
  } else {
    const first = db.prepare(
      `SELECT local_path FROM repos WHERE project_id = ? AND local_path != '' LIMIT 1`,
    ).get(task.project_id) as { local_path: string } | undefined;
    if (first?.local_path) cwd = first.local_path;
  }

  if (opts.force) tmuxKillSession(name);

  const existed = tmuxHasSession(name);
  if (!existed) {
    const cols = opts.cols ?? 120;
    const rows = opts.rows ?? 32;
    const create = Bun.spawnSync([
      "tmux", "new-session", "-d", "-s", name, "-c", cwd,
      "-x", String(cols), "-y", String(rows),
    ]);
    if (create.exitCode !== 0) {
      throw new Error(`tmux new-session failed: ${new TextDecoder().decode(create.stderr)}`);
    }

    // Generate prompt and save to a file
    const promptRes = await generateTaskPromptText(taskId);
    const promptPath = await promptFilePath(taskId);
    await writeFile(promptPath, promptRes);

    // Send a friendly banner + the claude invocation
    const banner = `[chromext] task ${taskId} · ${task.title.replace(/'/g, "'\\''")}`;
    Bun.spawnSync([
      "tmux", "send-keys", "-t", name,
      `echo '${banner}' && echo '[chromext] starting claude with generated prompt...' && claude --permission-mode bypassPermissions "$(cat ${promptPath.replace(/"/g, '\\"')})"`,
      "Enter",
    ]);

    db.prepare("UPDATE tasks SET tmux_session = ?, terminal_started_at = datetime('now'), updated_at = datetime('now') WHERE id = ?").run(name, taskId);
  }

  return { session: name, created: !existed, cwd };
}

/** Pure text generation — mirrors the REST handler but returns the string directly. */
async function generateTaskPromptText(tid: number): Promise<string> {
  const fakeReq = new Request(`http://local/api/tasks/${tid}/prompt`, { method: "POST" });
  const res = await handlePromptGeneration(tid);
  const body = await res.json();
  return body.prompt || "";
}

async function handleTaskTerminal(req: Request, tid: number): Promise<Response> {
  if (req.method === "GET") {
    const task = db.prepare("SELECT id, tmux_session, terminal_started_at FROM tasks WHERE id = ?").get(tid) as
      | { id: number; tmux_session: string; terminal_started_at: string }
      | undefined;
    if (!task) return jsonResponse({ error: "not found" }, 404);
    const alive = task.tmux_session ? tmuxHasSession(task.tmux_session) : false;
    return jsonResponse({
      task_id: tid,
      session: task.tmux_session || null,
      alive,
      startedAt: task.terminal_started_at || null,
    });
  }
  if (req.method === "POST") {
    try {
      const body = await req.json().catch(() => ({})) as { cols?: number; rows?: number; force?: boolean };
      const result = await startTaskTerminal(tid, body);
      return jsonResponse({ ok: true, task_id: tid, ...result });
    } catch (err) {
      return jsonResponse({ error: String(err) }, 500);
    }
  }
  if (req.method === "DELETE") {
    const task = db.prepare("SELECT tmux_session FROM tasks WHERE id = ?").get(tid) as { tmux_session: string } | undefined;
    if (task?.tmux_session) tmuxKillSession(task.tmux_session);
    db.prepare("UPDATE tasks SET tmux_session = '', terminal_started_at = '', updated_at = datetime('now') WHERE id = ?").run(tid);
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ error: "method not allowed" }, 405);
}

type WsData = {
  taskId: number;
  sessionName: string;
  proc: Subprocess<"pipe", "pipe", "pipe"> | null;
};

const activeSockets = new Set<ServerWebSocket<WsData>>();

const PTY_BRIDGE = join(import.meta.dir, "pty-bridge.py");

function attachScriptPty(sessionName: string): Subprocess<"pipe", "pipe", "pipe"> {
  // BSD `script(1)` calls tcgetattr on stdin and fails when Bun.spawn gives
  // it a non-TTY pipe. We use a tiny Python PTY bridge instead (uses the
  // stdlib `pty` module, which forks a real pseudo-terminal for tmux).
  const proc = Bun.spawn(
    ["python3", PTY_BRIDGE, "tmux", "attach-session", "-t", sessionName],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TERM: "xterm-256color" },
    },
  );
  return proc as Subprocess<"pipe", "pipe", "pipe">;
}

/** Send a resize control frame to the pty-bridge over stdin. */
function ptyBridgeResize(proc: Subprocess<"pipe", "pipe", "pipe">, cols: number, rows: number) {
  try {
    const payload = `\x1bCTRL:${JSON.stringify({ t: "resize", cols, rows })}\n`;
    proc.stdin.write(payload);
  } catch { /* best-effort */ }
}

async function pumpPtyToWs(proc: Subprocess<"pipe", "pipe", "pipe">, ws: ServerWebSocket<WsData>) {
  const reader = proc.stdout.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (ws.readyState !== 1) break;
      try { ws.send(value); } catch { break; }
    }
  } catch (err) {
    console.error("[ws] pty read error", err);
  } finally {
    try { ws.close(1000, "pty ended"); } catch {}
  }
}

// ===========================================================================
// /api/dashboard/layout — widget visibility + order + per-widget config
// ===========================================================================

type WidgetLayoutRow = {
  widget_id: string;
  visible: number;
  position: number;
  config: string;
};

type WidgetLayoutEntry = {
  widget_id: string;
  visible: boolean;
  position: number;
  config: Record<string, unknown>;
};

// Default layout — which widgets show and in which order on first run.
// The frontend registry is the source of truth for known widget_ids;
// server just stores per-id rows.
const DEFAULT_LAYOUT: Array<{ id: string; visible: boolean }> = [
  { id: "operator",          visible: true  },
  { id: "session",           visible: true  },
  { id: "vitals",            visible: true  },
  { id: "prs",               visible: true  },
  { id: "tasks",             visible: true  },
  { id: "claude",            visible: true  },
  // Upcoming — hidden by default, users add them via the gallery drawer.
  { id: "linear_inbox",      visible: false },
  { id: "google_calendar",   visible: false },
  { id: "photo_of_day",      visible: false },
  { id: "apple_health",      visible: false },
  { id: "tech_blogs",        visible: false },
  { id: "now_playing",       visible: false },
  { id: "twitter_bookmarks", visible: false },
];

function rowToEntry(r: WidgetLayoutRow): WidgetLayoutEntry {
  let config: Record<string, unknown> = {};
  try { config = JSON.parse(r.config || "{}"); } catch { /* noop */ }
  return {
    widget_id: r.widget_id,
    visible: r.visible === 1,
    position: r.position,
    config,
  };
}

function ensureDashboardSeed() {
  const n = (db.prepare("SELECT COUNT(*) AS n FROM dashboard_layout").get() as { n: number }).n;
  if (n > 0) return;
  const stmt = db.prepare(
    "INSERT INTO dashboard_layout (widget_id, visible, position, config) VALUES (?, ?, ?, '{}')"
  );
  DEFAULT_LAYOUT.forEach((w, i) => {
    stmt.run(w.id, w.visible ? 1 : 0, i);
  });
}

async function handleDashboardLayout(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  const patchMatch = p.match(/^\/api\/dashboard\/layout\/([a-z0-9_]+)$/i);

  if (p === "/api/dashboard/layout") {
    if (req.method === "GET") {
      ensureDashboardSeed();
      const rows = db.prepare(
        "SELECT widget_id, visible, position, config FROM dashboard_layout ORDER BY position ASC, widget_id ASC"
      ).all() as WidgetLayoutRow[];
      return jsonResponse({ layout: rows.map(rowToEntry) });
    }

    if (req.method === "PUT") {
      // Replace the entire layout. Body: { layout: [{widget_id, visible, position, config?}, ...] }
      const body = (await req.json().catch(() => ({}))) as {
        layout?: Array<{
          widget_id: string;
          visible?: boolean;
          position?: number;
          config?: Record<string, unknown>;
        }>;
      };
      if (!Array.isArray(body.layout)) {
        return jsonResponse({ error: "layout array required" }, 400);
      }
      const tx = db.transaction((entries: typeof body.layout) => {
        db.prepare("DELETE FROM dashboard_layout").run();
        const stmt = db.prepare(
          "INSERT INTO dashboard_layout (widget_id, visible, position, config) VALUES (?, ?, ?, ?)"
        );
        entries!.forEach((e, i) => {
          stmt.run(
            e.widget_id,
            e.visible === false ? 0 : 1,
            typeof e.position === "number" ? e.position : i,
            JSON.stringify(e.config ?? {}),
          );
        });
      });
      tx(body.layout);
      const rows = db.prepare(
        "SELECT widget_id, visible, position, config FROM dashboard_layout ORDER BY position ASC"
      ).all() as WidgetLayoutRow[];
      return jsonResponse({ layout: rows.map(rowToEntry) });
    }
  }

  if (patchMatch && req.method === "PATCH") {
    const widgetId = patchMatch[1]!;
    const patch = (await req.json().catch(() => ({}))) as {
      visible?: boolean;
      position?: number;
      config?: Record<string, unknown>;
    };
    // Upsert: insert with defaults if missing, then apply patch.
    db.prepare(
      "INSERT OR IGNORE INTO dashboard_layout (widget_id, visible, position, config) VALUES (?, 1, ?, '{}')"
    ).run(widgetId, Date.now());
    const fields: string[] = [];
    const values: unknown[] = [];
    if (typeof patch.visible === "boolean") {
      fields.push("visible = ?"); values.push(patch.visible ? 1 : 0);
    }
    if (typeof patch.position === "number") {
      fields.push("position = ?"); values.push(patch.position);
    }
    if (patch.config && typeof patch.config === "object") {
      fields.push("config = ?"); values.push(JSON.stringify(patch.config));
    }
    if (fields.length > 0) {
      db.prepare(
        `UPDATE dashboard_layout SET ${fields.join(", ")} WHERE widget_id = ?`
      ).run(...(values as any[]), widgetId);
    }
    const row = db.prepare(
      "SELECT widget_id, visible, position, config FROM dashboard_layout WHERE widget_id = ?"
    ).get(widgetId) as WidgetLayoutRow | undefined;
    return jsonResponse(row ? rowToEntry(row) : { error: "not found" }, row ? 200 : 404);
  }

  return jsonResponse({ error: "method not allowed" }, 405);
}

// ===========================================================================
// Router
// ===========================================================================
const server = Bun.serve<WsData, {}>({
  port: ENV.PORT,
  hostname: "127.0.0.1",
  websocket: {
    open(ws) {
      activeSockets.add(ws);
      const name = ws.data.sessionName;
      try {
        const proc = attachScriptPty(name);
        ws.data.proc = proc;
        pumpPtyToWs(proc, ws).catch((e) => console.error("[ws] pump err", e));
      } catch (err) {
        try { ws.send(`\r\n[chromext] attach failed: ${String(err)}\r\n`); } catch {}
        ws.close(1011, "pty spawn failed");
      }
    },
    message(ws, message) {
      const proc = ws.data.proc;
      if (!proc?.stdin) return;
      const text = typeof message === "string"
        ? message
        : new TextDecoder().decode(new Uint8Array(message as ArrayBuffer));

      // wterm canonical resize escape:  \x1b[RESIZE:cols;rows]
      const RESIZE_RE = /\x1b\[RESIZE:(\d+);(\d+)\]/;
      const m = RESIZE_RE.exec(text);
      if (m) {
        const cols = Number(m[1]);
        const rows = Number(m[2]);
        ptyBridgeResize(proc, cols, rows);
        Bun.spawnSync(["tmux", "resize-window", "-t", ws.data.sessionName, "-x", String(cols), "-y", String(rows)]);
        // strip the resize escape and forward any other bytes in the same frame
        const rest = text.replace(RESIZE_RE, "");
        if (rest) proc.stdin.write(rest);
        return;
      }
      proc.stdin.write(typeof message === "string" ? message : new Uint8Array(message as ArrayBuffer));
    },
    close(ws) {
      activeSockets.delete(ws);
      try { ws.data.proc?.kill(); } catch {}
    },
  },
  async fetch(req, srv) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(req.url);
    const p = url.pathname;

    // WebSocket upgrade for terminal
    const wsMatch = p.match(/^\/ws\/task\/(\d+)$/);
    if (wsMatch) {
      const taskId = Number(wsMatch[1]);
      try {
        // make sure the tmux session exists before upgrading
        const result = await startTaskTerminal(taskId, {});
        const upgraded = srv.upgrade(req, {
          data: { taskId, sessionName: result.session, proc: null } as WsData,
        });
        if (upgraded) return undefined as unknown as Response;
        return jsonResponse({ error: "ws upgrade failed" }, 500);
      } catch (err) {
        return jsonResponse({ error: "cannot start terminal", detail: String(err) }, 500);
      }
    }

    try {
      if (p === "/api/health") {
        const projectCount = (db.prepare("SELECT COUNT(*) AS n FROM projects").get() as any).n;
        const taskCount = (db.prepare("SELECT COUNT(*) AS n FROM tasks").get() as any).n;
        return jsonResponse({
          ok: true,
          version: "0.2.0",
          uhTokenConfigured: Boolean(ENV.UH_TOKEN),
          ghUser: ENV.GH_USER,
          repos: ENV.GH_REPOS,
          projectCount,
          taskCount,
        });
      }
      if (p === "/api/vitals")          return await handleVitals(req);
      if (p === "/api/prs")             return await handlePrs(req);
      if (p === "/api/claude-sessions") return await handleClaudeSessions();
      if (p === "/api/skills")          return await handleSkills();
      if (p === "/api/refresh")         return await handleRefresh(req);
      if (p === "/api/open-in-cursor")  return await handleOpenInCursor(req);
      if (p === "/api/pick-folder")     return await handlePickFolder(req);
      if (p === "/api/reset")           return await handleReset(req);

      // dashboard: /api/dashboard/layout (GET/PUT) + /api/dashboard/layout/:id (PATCH)
      if (/^\/api\/dashboard\/layout(\/[a-z0-9_]+)?$/i.test(p)) {
        return await handleDashboardLayout(req);
      }

      // projects: /api/projects  and /api/projects/:id
      if (/^\/api\/projects(\/\d+)?$/.test(p))          return await handleProjects(req);
      // nested repos: /api/projects/:pid/repos
      if (/^\/api\/projects\/\d+\/repos$/.test(p))      return await handleRepos(req);
      // direct repo: /api/repos/:id
      if (/^\/api\/repos\/\d+$/.test(p))                return await handleRepos(req);

      // tasks: /api/tasks, /api/tasks/:id, /api/tasks/:id/prompt, /api/tasks/:id/terminal, /api/tasks/:id/worktrees
      const termMatch = p.match(/^\/api\/tasks\/(\d+)\/terminal$/);
      if (termMatch) return await handleTaskTerminal(req, Number(termMatch[1]));
      const wtMatch = p.match(/^\/api\/tasks\/(\d+)\/worktrees$/);
      if (wtMatch) return await handleTaskWorktrees(req, Number(wtMatch[1]));
      if (p === "/api/tasks")                           return await handleTasks(req);
      if (/^\/api\/tasks\/\d+(\/prompt)?$/.test(p))     return await handleTasks(req);

      return jsonResponse({ error: "not found", path: p }, 404);
    } catch (err) {
      console.error("[server] handler error", p, err);
      return jsonResponse({ error: "internal", detail: String(err) }, 500);
    }
  },
});

console.log(`[chromext-server] listening on http://${server.hostname}:${server.port}`);
console.log(`[chromext-server] db: ${ENV.DATA_DB_PATH}`);
console.log(`[chromext-server] repos: ${ENV.GH_REPOS.join(", ")}`);
console.log(`[chromext-server] gh user: ${ENV.GH_USER || "(unset)"}`);
console.log(`[chromext-server] UH token: ${ENV.UH_TOKEN ? "configured" : "NOT SET"}`);
console.log(`[chromext-server] cache TTL: ${CACHE_TTL_SECONDS}s · bg refresh every ${CACHE_REFRESH_EVERY_SECONDS}s`);

startBackgroundRefresh();
