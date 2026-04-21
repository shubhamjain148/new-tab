// Personal New Tab — client
// Polls the companion server on 127.0.0.1:47321 and renders cards.
// No secrets here; anything sensitive lives in the server's .env.

const SERVER = "http://127.0.0.1:47321";
const POLL_INTERVAL_MS = 60_000;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
const fmt = new Intl.NumberFormat("en-US");

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return fmt.format(Math.round(n));
}

function fmtHours(minutes) {
  if (!Number.isFinite(minutes)) return "—";
  const h = minutes / 60;
  return h.toFixed(1);
}

function fmtAge(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

function setCircleProgress(el, pct) {
  if (!el) return;
  const clamped = Math.max(0, Math.min(100, pct || 0));
  const circumference = 163.363; // 2πr for r=26
  const offset = circumference * (1 - clamped / 100);
  el.style.strokeDashoffset = String(offset);
}

async function fetchJson(path, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${SERVER}${path}`, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { ok: res.ok, status: res.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
const THEME_KEY = "newtab.theme";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme || "dark";
  applyTheme(current === "dark" ? "light" : "dark");
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  applyTheme(saved || "dark");
  $("#theme-toggle")?.addEventListener("click", toggleTheme);
}

// ---------------------------------------------------------------------------
// Clock / Session card
// ---------------------------------------------------------------------------
function pad(n) { return String(n).padStart(2, "0"); }

function updateClock() {
  const now = new Date();
  const h = pad(now.getHours());
  const m = pad(now.getMinutes());
  const s = pad(now.getSeconds());

  const clock = $("#session-clock");
  if (clock) {
    clock.querySelector(".clock-h").textContent = h;
    clock.querySelector(".clock-m").textContent = m;
    clock.querySelector(".clock-s").textContent = s;
  }

  const greetEl = $("#session-greet");
  if (greetEl) {
    const hh = now.getHours();
    const part = hh < 12 ? "morning" : hh < 17 ? "afternoon" : "evening";
    greetEl.innerHTML = `Good <em>${part}</em>, Shubham.`;
  }

  const dateEl = $("#session-date");
  if (dateEl) {
    const weekday = now.toLocaleDateString("en-US", { weekday: "long" });
    const monthDay = now.toLocaleDateString("en-US", { month: "long", day: "numeric" });
    const year = now.getFullYear();
    const day = dayOfYear(now);
    dateEl.textContent = `${weekday} · ${monthDay}, ${year} · Day ${day} of 365`;
  }

  const tzEl = $("#session-tz");
  if (tzEl) {
    const off = -now.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const oh = pad(Math.floor(Math.abs(off) / 60));
    const om = pad(Math.abs(off) % 60);
    tzEl.textContent = `UTC ${sign}${oh}:${om}`;
  }

  const stampEl = $("#meta-stamp");
  if (stampEl) {
    const y = now.getFullYear();
    const mo = pad(now.getMonth() + 1);
    const d = pad(now.getDate());
    stampEl.textContent = `${y}${mo}${d} · ${h}${m}`;
  }
}

function dayOfYear(date) {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date - start;
  return Math.floor(diff / 86_400_000);
}

// ---------------------------------------------------------------------------
// Health (meta bar)
// ---------------------------------------------------------------------------
async function refreshHealth() {
  const { ok, data } = await fetchJson("/api/health", 3000);
  const stateEl = $("#server-state");
  if (stateEl) {
    stateEl.textContent = ok ? "ONLINE" : "OFFLINE";
    stateEl.style.color = ok
      ? "var(--accent-2)"
      : "var(--danger)";
  }
  if (data?.ghUser) $("#meta-location").textContent = `@${data.ghUser}`;
  return { ok, data };
}

// ---------------------------------------------------------------------------
// Vitals card
// ---------------------------------------------------------------------------
// Ultrahuman payload shape (from /api/vitals):
//   { date, data: { data: { metrics: { "<YYYY-MM-DD>": [ {type, object}, ... ] }, latest_time_zone } } }
// Each metric item is { type, object: { ...varies by type... } }. See
// progress.txt for the full type map.

function findMetric(items, type) {
  if (!Array.isArray(items)) return null;
  return items.find((m) => m && m.type === type) ?? null;
}

function findQuickMetric(sleepObj, type) {
  const qm = sleepObj?.quick_metrics;
  if (!Array.isArray(qm)) return null;
  return qm.find((q) => q && q.type === type) ?? null;
}

function extractVitals(payload) {
  const items = (() => {
    const byDate = payload?.data?.data?.metrics;
    if (!byDate || typeof byDate !== "object") return [];
    const firstKey = Object.keys(byDate)[0];
    return firstKey ? byDate[firstKey] : [];
  })();

  const stepsObj = findMetric(items, "steps")?.object;
  const steps = typeof stepsObj?.total === "number" ? stepsObj.total : null;

  const hrObj = findMetric(items, "hr")?.object;
  // last_reading is current HR; during sleep we fall back to sleep avg_hr
  let hr = typeof hrObj?.last_reading === "number" ? hrObj.last_reading : null;

  const hrvObj = findMetric(items, "hrv")?.object;
  const hrv = typeof hrvObj?.avg === "number" ? hrvObj.avg : null;

  const recoveryObj = findMetric(items, "recovery_index")?.object;
  const recovery = typeof recoveryObj?.value === "number" ? recoveryObj.value : null;

  const movementObj = findMetric(items, "movement_index")?.object;
  const movement = typeof movementObj?.value === "number" ? movementObj.value : null;

  const activeObj = findMetric(items, "active_minutes")?.object;
  const activeMinutes = typeof activeObj?.value === "number" ? activeObj.value : null;

  const sleepObj = findMetric(items, "sleep")?.object;
  const totalSleepQm = findQuickMetric(sleepObj, "total_sleep");
  const efficiencyQm = findQuickMetric(sleepObj, "sleep_efic");
  const avgHrQm = findQuickMetric(sleepObj, "avg_hr");
  // total_sleep.value is in seconds
  const sleepHours = typeof totalSleepQm?.value === "number"
    ? totalSleepQm.value / 3600
    : null;
  const sleepEfficiency = typeof efficiencyQm?.value === "number"
    ? efficiencyQm.value
    : null;

  if (hr === null && typeof avgHrQm?.value === "number") {
    hr = avgHrQm.value;
  }

  return {
    steps,
    hr,
    hrv,
    sleepHours,
    recovery,
    movement,
    activeMinutes,
    sleepEfficiency,
    goal: 10_000,
  };
}

function renderVitals(v, err) {
  const statusEl = $("#vitals-status");
  if (err) {
    statusEl.textContent = "OFFLINE";
    statusEl.style.color = "var(--danger)";
    return;
  }
  statusEl.textContent = "LIVE";
  statusEl.style.color = "";

  $("#vitals-steps").textContent = fmtNum(v.steps);
  const pct = v.steps ? Math.min(100, Math.round((v.steps / v.goal) * 100)) : 0;
  $("#vitals-steps-sub").textContent = `today · goal ${fmtNum(v.goal)} · ${pct}%`;

  $("#vitals-hr").innerHTML = `${fmtNum(v.hr)}<span class="tile-unit"> bpm</span>`;
  $("#vitals-sleep").innerHTML = `${v.sleepHours !== null ? v.sleepHours.toFixed(1) : "—"}<span class="tile-unit"> hrs</span>`;
  $("#vitals-hrv").innerHTML = `${fmtNum(v.hrv)}<span class="tile-unit"> ms</span>`;
  $("#vitals-recovery").innerHTML = `${fmtNum(v.recovery)}<span class="tile-unit"> /100</span>`;

  // Rings
  setCircleProgress($("#ring-move-fg"), Math.min(100, ((v.steps || 0) / v.goal) * 100));
  setCircleProgress($("#ring-exercise-fg"), v.movement ?? 0);
  const sleepRingPct = v.sleepEfficiency ?? (v.sleepHours ? Math.min(100, (v.sleepHours / 8) * 100) : 0);
  setCircleProgress($("#ring-sleep-fg"), sleepRingPct);

  $("#ring-move-value").textContent = v.steps !== null ? `${pct}%` : "—";
  $("#ring-exercise-value").textContent = v.movement !== null
    ? `${Math.round(v.movement)}%`
    : (v.activeMinutes !== null ? `${v.activeMinutes}m` : "—");
  $("#ring-sleep-value").textContent = v.sleepEfficiency !== null
    ? `${Math.round(v.sleepEfficiency)}%`
    : (v.sleepHours !== null ? `${v.sleepHours.toFixed(1)}h` : "—");
}

async function refreshVitals() {
  const res = await fetchJson("/api/vitals");
  if (!res.ok) {
    const body = $(".card-vitals .vitals-body");
    if (body) {
      body.innerHTML = `
        <p class="error">VITALS UNAVAILABLE · ${res.data?.error ?? res.error ?? res.status}
          <span class="error-hint d-block">${res.data?.detail ?? "Check UH_TOKEN in server/.env."}</span>
        </p>
      `;
    }
    renderVitals({}, true);
    return;
  }
  const vitals = extractVitals(res.data);
  renderVitals(vitals);
  updateCacheChip("#vitals-status", res.data?._cache, "LIVE");
}

function updateCacheChip(selector, cacheMeta, liveLabel = "LIVE") {
  const el = $(selector);
  if (!el) return;
  if (!cacheMeta) { el.textContent = liveLabel; return; }
  const age = cacheMeta.ageSeconds ?? 0;
  const label = cacheMeta.source === "live"
    ? "JUST NOW"
    : cacheMeta.source === "cache-stale"
      ? `STALE ${Math.round(age / 60)}M`
      : age < 60 ? `CACHED ${age}S`
      : `CACHED ${Math.round(age / 60)}M`;
  el.textContent = label;
  el.style.color = cacheMeta.source === "cache-stale" ? "var(--danger)" : "";
}

async function triggerRefresh(target) {
  try {
    await fetchJson(`/api/refresh?target=${target}`, 10_000);
  } catch { /* best effort */ }
  if (target === "vitals" || target === "all") await refreshVitals();
  if (target === "prs" || target === "all") await refreshPrs();
  stampRefresh();
}

// ---------------------------------------------------------------------------
// PRs card
// ---------------------------------------------------------------------------
function relativeAge(iso) {
  if (!iso) return "";
  const delta = Date.now() - new Date(iso).getTime();
  const d = Math.floor(delta / 86_400_000);
  if (d < 1) {
    const h = Math.floor(delta / 3_600_000);
    if (h < 1) return `${Math.max(1, Math.floor(delta / 60_000))}m`;
    return `${h}h`;
  }
  return `${d}d`;
}

function prItem(pr, opts = {}) {
  const age = relativeAge(pr.updatedAt || pr.createdAt);
  const labels = Array.isArray(pr.labels) ? pr.labels.slice(0, 2) : [];
  const pills = [];
  if (pr.isDraft) pills.push(`<span class="pill pill-draft">draft</span>`);
  for (const l of labels) {
    pills.push(`<span class="pill">${escapeHtml(l.name)}</span>`);
  }
  if (opts.showAuthor && pr.author?.login) {
    pills.push(`<span class="pill">@${escapeHtml(pr.author.login)}</span>`);
  }
  return `
    <a class="pr" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener">
      <span class="pr-num">#${pr.number}</span>
      <span class="pr-title">${escapeHtml(pr.title)}</span>
      <span class="pr-meta">${age}</span>
      <span class="pr-sub">${pills.join("")}</span>
    </a>
  `;
}

function renderRepoSection(repo) {
  const hasAny = (repo.mine?.length || 0) + (repo.review?.length || 0) > 0;
  const mineHtml = (repo.mine || []).map((p) => prItem(p)).join("");
  const reviewHtml = (repo.review || []).map((p) => prItem(p, { showAuthor: true })).join("");
  return `
    <div class="prs-repo">
      <div class="prs-repo-head">
        <span class="repo-name">${escapeHtml(repo.short || repo.repo || "repo")}</span>
        <span class="repo-count">${(repo.mine?.length || 0) + (repo.review?.length || 0)} open</span>
      </div>
      ${repo.error ? `<p class="error">GH ERROR · ${escapeHtml(repo.error.slice(0, 140))}</p>` : ""}
      ${repo.mine?.length
        ? `<p class="prs-subhead">Mine · ${repo.mine.length}</p>${mineHtml}`
        : ""}
      ${repo.review?.length
        ? `<p class="prs-subhead">For my review · ${repo.review.length}</p>${reviewHtml}`
        : ""}
      ${!hasAny && !repo.error ? `<p class="placeholder">Queue is clear.</p>` : ""}
    </div>
  `;
}

async function refreshPrs() {
  const body = $("#prs-body");
  const res = await fetchJson("/api/prs", 15_000);
  if (!res.ok) {
    body.innerHTML = `<p class="error">PRs UNAVAILABLE · ${res.data?.error ?? res.error ?? res.status}
      <span class="error-hint">Is the server running and is <code>gh</code> authenticated?</span>
    </p>`;
    $("#prs-status").textContent = "OFFLINE";
    return;
  }
  const repos = res.data?.repos ?? [];
  const totalOpen = repos.reduce(
    (n, r) => n + (r.mine?.length || 0) + (r.review?.length || 0),
    0,
  );
  const openLabel = `${totalOpen} OPEN`;
  const cache = res.data?._cache;
  const cacheLabel = cache
    ? (cache.source === "live" ? "LIVE"
        : cache.source === "cache-stale" ? `STALE ${Math.round((cache.ageSeconds||0)/60)}M`
        : (cache.ageSeconds || 0) < 60 ? `CACHED ${cache.ageSeconds}S`
        : `CACHED ${Math.round((cache.ageSeconds||0)/60)}M`)
    : "";
  $("#prs-status").textContent = cacheLabel ? `${openLabel} · ${cacheLabel}` : openLabel;
  body.innerHTML = repos.map(renderRepoSection).join("");
}

// ---------------------------------------------------------------------------
// Claude sessions card
// ---------------------------------------------------------------------------
function sessionItem(s) {
  const cwdShort = s.shortCwd || (s.cwd || "").replace(/^\/Users\/[^/]+/, "~");
  const modelShort = (s.model || "").replace(/^claude-/, "").replace(/-20\d{6}$/, "");
  const repoLabel = s.matchedRepo?.name
    ? `${s.matchedProject?.name ?? ""}/${s.matchedRepo.name}`
    : (s.repoHint || s.project || "—");
  const worktreeBadge = s.isWorktree
    ? `<span class="badge badge-wt">WT · ${escapeHtml(s.worktreeId || "")}</span>`
    : "";
  return `
    <div class="session" data-cwd="${escapeHtml(s.cwd || "")}">
      <span class="session-dot" aria-hidden="true"></span>
      <span class="session-project">${escapeHtml(repoLabel)}${worktreeBadge}</span>
      <span class="session-age">${fmtAge(s.ageSeconds)}</span>
      <span class="session-cwd">${escapeHtml(cwdShort || "—")}</span>
      <span class="session-actions">
        <button class="session-btn" data-action="cursor" data-path="${escapeHtml(s.cwd || "")}" title="Open in Cursor">CURSOR</button>
        <span class="session-model">${escapeHtml(modelShort || "")}</span>
      </span>
    </div>
  `;
}

async function openInCursor(path) {
  if (!path) return { ok: false, error: "no path" };
  try {
    const res = await fetch(`${SERVER}/api/open-in-cursor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path }),
    });
    return await res.json();
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function refreshClaude() {
  const body = $("#claude-body");
  const res = await fetchJson("/api/claude-sessions");
  if (!res.ok) {
    body.innerHTML = `<p class="error">CLAUDE SCAN FAILED · ${res.data?.error ?? res.error ?? res.status}</p>`;
    $("#claude-status").textContent = "—";
    return;
  }
  const sessions = res.data?.sessions ?? [];
  $("#claude-status").textContent = `${sessions.length} ACTIVE`;
  if (sessions.length === 0) {
    body.innerHTML = `<p class="placeholder">No sessions active in the last ${Math.round((res.data?.activeWindowSeconds ?? 180) / 60)}m.</p>`;
    return;
  }
  body.innerHTML = sessions.map(sessionItem).join("");
  body.onclick = async (e) => {
    const btn = e.target.closest(".session-btn[data-action='cursor']");
    if (!btn) return;
    const path = btn.dataset.path;
    const original = btn.textContent;
    btn.textContent = "OPENING…";
    btn.disabled = true;
    const r = await openInCursor(path);
    btn.textContent = r?.ok ? "OPENED" : "FAILED";
    setTimeout(() => { btn.textContent = original; btn.disabled = false; }, 1500);
  };
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function stampRefresh() {
  const n = new Date();
  $("#last-refresh").textContent =
    `LAST · ${pad(n.getHours())}${pad(n.getMinutes())}${pad(n.getSeconds())}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function refreshAll() {
  const [health] = await Promise.all([
    refreshHealth(),
    refreshVitals(),
    refreshPrs(),
    refreshClaude(),
    refreshTasks(),
  ]);
  stampRefresh();
  return health;
}

async function refreshTasks() {
  const body = $("#tasks-card-body");
  const res = await fetchJson("/api/tasks?status=todo", 5_000);
  const inProg = await fetchJson("/api/tasks?status=in_progress", 5_000);
  if (!res.ok || !inProg.ok) {
    body.innerHTML = `<p class="placeholder">Tasks unavailable.</p>`;
    return;
  }
  const all = [...(inProg.data?.tasks ?? []), ...(res.data?.tasks ?? [])]
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      const ad = a.due_date || "9999-12-31";
      const bd = b.due_date || "9999-12-31";
      return ad.localeCompare(bd);
    })
    .slice(0, 4);
  if (all.length === 0) {
    body.innerHTML = `<p class="placeholder">Queue is clear.</p>`;
    return;
  }
  // Need project names — fetch once (lightweight)
  let projectNames = {};
  const projRes = await fetchJson("/api/projects", 5_000);
  if (projRes.ok) for (const p of projRes.data.projects) projectNames[p.id] = p.name;
  body.innerHTML = all.map((t) => {
    const due = t.due_date ? `DUE ${t.due_date}` : (t.status === "in_progress" ? "IN PROGRESS" : "TODO");
    return `
      <a class="tasks-card-row" href="tasks.html" data-priority="${t.priority}">
        <span class="pri" aria-hidden="true"></span>
        <span class="title">${escapeHtml(t.title)}</span>
        <span class="due">${due}</span>
        <span class="project">${escapeHtml(projectNames[t.project_id] || "")}</span>
      </a>
    `;
  }).join("");
}

function start() {
  initTheme();
  updateClock();
  setInterval(updateClock, 1000);

  refreshAll();
  setInterval(refreshAll, POLL_INTERVAL_MS);

  // Force-refresh button in the footer
  $("#force-refresh")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.dataset.busy = "true";
    btn.textContent = "↻ REFRESHING…";
    await triggerRefresh("all");
    btn.dataset.busy = "false";
    btn.textContent = "↻ REFRESH";
  });

  // Refresh when the tab comes back into focus
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshAll();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start);
} else {
  start();
}
