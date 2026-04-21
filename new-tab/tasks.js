// Task Manager v0.3 — kanban board + focus view + per-task git worktrees

const SERVER = "http://127.0.0.1:47321";
const WS_SERVER = "ws://127.0.0.1:47321";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  view: "kanban",          // "kanban" | "focus" | "project"
  projects: [],
  selectedProjectId: null,
  activeProject: null,
  tasks: [],
  activeTask: null,
  skills: [],
  sessions: [],
  sidecarOpen: true,       // default: sidecar visible in focus view
  newProjectDraft: { path: "", gitUrl: "" },
};

// Persisted across task opens so we don't reopen the term if already alive.
let currentTerm = null;
let currentWs = null;
let currentTermTaskId = null;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
async function api(path, opts = {}) {
  const res = await fetch(`${SERVER}${path}`, {
    headers: { "content-type": "application/json", ...(opts.headers || {}) },
    ...opts,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.payload = data;
    throw err;
  }
  return data;
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function priorityLabel(p) { return ["LOW", "MED", "HIGH"][p] ?? "MED"; }
function shortenPr(url) {
  const m = String(url).match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  return m ? `${m[2]}#${m[3]}` : String(url);
}
function debounce(fn, delay) {
  let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------
const THEME_KEY = "newtab.theme";
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem(THEME_KEY, t);
}
function initTheme() {
  applyTheme(localStorage.getItem(THEME_KEY) || "dark");
  $("#theme-toggle")?.addEventListener("click", () => {
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  });
}

// ---------------------------------------------------------------------------
// View switching
// ---------------------------------------------------------------------------
function switchView(view) {
  state.view = view;
  document.body.dataset.view = view;
  $("#view-kanban").hidden = view !== "kanban";
  $("#view-focus").hidden = view !== "focus";
  $("#view-project").hidden = view !== "project";
  // Clean up terminal if we're leaving focus view
  if (view !== "focus") disposeTerm();
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  initTheme();

  // Project picker
  $("#project-picker-btn").addEventListener("click", togglePickerMenu);
  document.addEventListener("click", (e) => {
    if (!$("#project-picker").contains(e.target)) $("#project-picker-menu").hidden = true;
  });
  $("#picker-new").addEventListener("click", openNewProjectModal);
  $("#empty-new-project")?.addEventListener("click", openNewProjectModal);

  // Kanban
  $("#btn-new-task").addEventListener("click", createAndOpenTask);
  $("#btn-edit-project").addEventListener("click", () => {
    if (state.activeProject) { renderProjectEditor(); switchView("project"); }
  });

  // Focus view controls
  $("#focus-back").addEventListener("click", () => { state.activeTask = null; switchView("kanban"); });
  $("#project-back").addEventListener("click", () => switchView("kanban"));
  $("#sidecar-toggle").addEventListener("click", toggleSidecar);
  $("#term-start-btn").addEventListener("click", () => startTerminal({ force: false }));
  $("#term-reattach-btn").addEventListener("click", () => attachTerminal());
  $("#term-stop-btn").addEventListener("click", stopTerminal);

  // Project modal
  $("#project-modal-close").addEventListener("click", closeNewProjectModal);
  $("#project-modal-cancel").addEventListener("click", closeNewProjectModal);
  $("#project-modal-create").addEventListener("click", submitNewProject);
  $("#new-project-browse").addEventListener("click", browseForNewProject);

  // Reset
  $("#reset-btn").addEventListener("click", openResetModal);
  $("#reset-modal-close").addEventListener("click", closeResetModal);
  $("#reset-modal-cancel").addEventListener("click", closeResetModal);
  $("#reset-modal-confirm").addEventListener("click", runReset);
  $("#reset-confirm-input").addEventListener("input", (e) => {
    $("#reset-modal-confirm").disabled = e.target.value.trim().toLowerCase() !== "reset";
  });

  // Prompt modal
  $("#prompt-close").addEventListener("click", () => $("#prompt-modal").hidden = true);
  $("#prompt-copy").addEventListener("click", copyPrompt);

  // Drag-and-drop on the kanban
  $$("#kanban-board .kanban-col-body").forEach((col) => {
    col.addEventListener("dragover", onDragOver);
    col.addEventListener("dragleave", onDragLeave);
    col.addEventListener("drop", onDrop);
  });

  // Global keys
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("#prompt-modal").hidden = true;
      $("#project-modal").hidden = true;
      $("#reset-modal").hidden = true;
      $("#project-picker-menu").hidden = true;
    }
  });

  await Promise.all([loadProjects(), loadSkills(), refreshServerState()]);
  if (state.projects.length > 0) {
    await selectProject(state.projects[0].id);
  } else {
    renderKanbanTitle(null);
    $("#kanban-empty").hidden = false;
    $("#btn-new-task").disabled = true;
    $("#btn-edit-project").disabled = true;
  }
  setInterval(refreshServerState, 30_000);
}

async function refreshServerState() {
  try {
    const h = await api("/api/health");
    $("#server-state-chip").textContent = "SERVER · ONLINE";
    $("#server-state-chip").style.color = "var(--accent-2)";
    $("#stat-projects").textContent = `${h.projectCount} PROJECTS`;
    $("#stat-tasks").textContent = `${h.taskCount} TASKS`;
  } catch {
    $("#server-state-chip").textContent = "SERVER · OFFLINE";
    $("#server-state-chip").style.color = "var(--danger)";
  }
}

// ---------------------------------------------------------------------------
// Project picker
// ---------------------------------------------------------------------------
function togglePickerMenu() {
  const menu = $("#project-picker-menu");
  menu.hidden = !menu.hidden;
  if (!menu.hidden) renderPickerList();
}

function renderPickerList() {
  const ul = $("#picker-list");
  if (state.projects.length === 0) {
    ul.innerHTML = `<li class="picker-item is-active" style="cursor:default"><span>No projects yet</span></li>`;
    return;
  }
  ul.innerHTML = state.projects.map((p) => `
    <li class="picker-item ${p.id === state.selectedProjectId ? "is-active" : ""}" data-id="${p.id}">
      <span class="picker-item-name">${escapeHtml(p.name)}</span>
      <span class="picker-item-stats">${p.open_task_count}/${p.task_count} · ${p.repo_count} REPOS</span>
    </li>
  `).join("");
  ul.onclick = (e) => {
    const it = e.target.closest(".picker-item[data-id]");
    if (it) {
      selectProject(Number(it.dataset.id));
      $("#project-picker-menu").hidden = true;
    }
  };
}

function updatePickerLabel() {
  $("#picker-current").textContent = state.activeProject?.name ?? "No project";
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------
async function loadProjects() {
  const { projects } = await api("/api/projects");
  state.projects = projects;
}

async function selectProject(id) {
  state.selectedProjectId = id;
  state.activeProject = await api(`/api/projects/${id}`);
  await loadTasks();
  updatePickerLabel();
  renderKanbanTitle(state.activeProject);
  $("#btn-new-task").disabled = false;
  $("#btn-edit-project").disabled = false;
  renderKanban();
  switchView("kanban");
}

function renderKanbanTitle(project) {
  if (!project) {
    $("#kanban-title").textContent = "Create your first project";
    $("#kanban-sub").textContent = "Projects group tasks and their git repos.";
    $("#chrome-crumb").textContent = "TASK MANAGER";
    return;
  }
  $("#kanban-title").textContent = project.name;
  $("#kanban-sub").textContent = project.description || "Drag a card between columns to change its status.";
  $("#chrome-crumb").textContent = `TASK MANAGER · ${project.name.toUpperCase()}`;
}

// Project creation modal
function openNewProjectModal() {
  state.newProjectDraft = { path: "", gitUrl: "" };
  $("#new-project-name").value = "";
  $("#new-project-desc").value = "";
  $("#new-project-path").value = "";
  $("#new-project-category").value = "other";
  $("#new-project-detected").textContent = "We'll auto-detect the git remote and make this your first repo.";
  $("#project-modal").hidden = false;
  $("#project-picker-menu").hidden = true;
  setTimeout(() => $("#new-project-browse").focus(), 50);
}
function closeNewProjectModal() { $("#project-modal").hidden = true; }

async function browseForNewProject() {
  const btn = $("#new-project-browse");
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = "CHOOSING…";
  try {
    const r = await api("/api/pick-folder", {
      method: "POST",
      body: JSON.stringify({ prompt: "Pick the project's root folder" }),
    });
    if (r.cancelled) return;
    state.newProjectDraft = { path: r.path, gitUrl: r.git_url || "" };
    $("#new-project-path").value = r.path;
    if (!$("#new-project-name").value.trim()) $("#new-project-name").value = r.name;
    $("#new-project-detected").textContent = r.git_url
      ? `Detected git remote: ${r.git_url}`
      : "No git remote found — you can still work here, just without a URL.";
  } catch (err) {
    alert(`Folder pick failed: ${err.message}`);
  } finally {
    btn.disabled = false; btn.textContent = original;
  }
}

async function submitNewProject() {
  const name = $("#new-project-name").value.trim();
  if (!name) { alert("Name is required"); return; }
  const desc = $("#new-project-desc").value.trim();
  const p = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name, description: desc }),
  });
  if (state.newProjectDraft.path) {
    await api(`/api/projects/${p.id}/repos`, {
      method: "POST",
      body: JSON.stringify({
        name: state.newProjectDraft.path.split("/").filter(Boolean).pop() || name,
        url: state.newProjectDraft.gitUrl,
        category: $("#new-project-category").value || "other",
        local_path: state.newProjectDraft.path,
      }),
    });
  }
  closeNewProjectModal();
  await loadProjects();
  await selectProject(p.id);
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------
async function loadTasks() {
  if (!state.selectedProjectId) { state.tasks = []; return; }
  const { tasks } = await api(`/api/tasks?project_id=${state.selectedProjectId}`);
  state.tasks = tasks;
}

function renderKanban() {
  $("#kanban-empty").hidden = state.projects.length > 0;
  const byStatus = { todo: [], in_progress: [], blocked: [], done: [] };
  for (const t of state.tasks) {
    (byStatus[t.status] ?? byStatus.todo).push(t);
  }
  for (const [status, list] of Object.entries(byStatus)) {
    const col = document.querySelector(`#kanban-board .kanban-col-body[data-drop="${status}"]`);
    const countEl = document.querySelector(`#kanban-board .kanban-col[data-status="${status}"] [data-count]`);
    if (countEl) countEl.textContent = String(list.length);
    if (!col) continue;
    col.innerHTML = list.map(renderTaskCard).join("") ||
      `<div class="kanban-empty"><p class="ke-hint">empty</p></div>`;
  }
  // Wire card events
  $$("#kanban-board .task-card").forEach((card) => {
    card.addEventListener("click", () => openTask(Number(card.dataset.id)));
    card.addEventListener("dragstart", onDragStart);
    card.addEventListener("dragend", onDragEnd);
  });
}

function countCommits(summary) {
  const m = /\*\*Commits:\*\*\s*(\d+)/.exec(summary || "");
  return m ? Number(m[1]) : 0;
}

function renderTaskCard(t) {
  const isDone = t.status === "done";
  const commits = isDone ? countCommits(t.summary) : 0;
  const metaBits = [
    priorityLabel(t.priority),
    t.due_date ? `DUE ${t.due_date}` : "",
    isDone
      ? (commits > 0 ? `${commits} COMMIT${commits === 1 ? "" : "S"}` : "NO COMMITS")
      : ((t.worktrees?.length ?? 0) > 0 ? "WT" : ""),
    !isDone && t.tmux_session ? "LIVE" : "",
  ].filter(Boolean);
  const metaHtml = metaBits.map((b) => `<span>${escapeHtml(b)}</span>`).join(`<span class="dot">·</span>`);

  const tags = [];
  if (!isDone && t.tmux_session) tags.push(`<span class="tag tag--live">tmux</span>`);
  if (!isDone && (t.worktrees?.length ?? 0) > 0) tags.push(`<span class="tag tag--wt">worktree</span>`);
  for (const s of (t.selected_skills || []).slice(0, 2)) {
    tags.push(`<span class="tag">${escapeHtml(s)}</span>`);
  }
  return `
    <article class="task-card"
      draggable="true"
      data-id="${t.id}"
      data-priority="${t.priority}"
      data-status="${t.status}"
      tabindex="0"
      aria-label="${escapeHtml(t.title)}">
      <span class="card-bar" aria-hidden="true"></span>
      <h4 class="card-title">${escapeHtml(t.title)}</h4>
      <div class="card-meta">${metaHtml}</div>
      ${tags.length ? `<div class="card-tags">${tags.join("")}</div>` : ""}
    </article>
  `;
}

// Minimal, safe markdown → HTML for rendering task summaries.
// Handles: headings (#, ##, ###), **bold**, `inline`, ```code```,
// bullet lists (- ), and preserves paragraph breaks. Everything is
// escape-html'd first so content is never trusted as raw markup.
function renderMarkdown(md) {
  if (!md) return "";
  const lines = String(md).split("\n");
  const out = [];
  let inCode = false;
  let inList = false;
  const flushList = () => { if (inList) { out.push("</ul>"); inList = false; } };
  for (const raw of lines) {
    if (/^```/.test(raw)) {
      flushList();
      if (inCode) { out.push("</code></pre>"); inCode = false; }
      else { out.push(`<pre class="md-pre"><code>`); inCode = true; }
      continue;
    }
    if (inCode) {
      out.push(escapeHtml(raw));
      continue;
    }
    if (/^-\s+/.test(raw)) {
      if (!inList) { out.push(`<ul class="md-ul">`); inList = true; }
      out.push(`<li>${mdInline(raw.replace(/^-\s+/, ""))}</li>`);
      continue;
    }
    flushList();
    const h = /^(#{1,3})\s+(.*)$/.exec(raw);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level + 2} class="md-h md-h-${level}">${mdInline(h[2])}</h${level + 2}>`);
      continue;
    }
    if (raw.trim() === "") { out.push(""); continue; }
    out.push(`<p class="md-p">${mdInline(raw)}</p>`);
  }
  flushList();
  if (inCode) out.push("</code></pre>");
  return out.join("\n");
}
function mdInline(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

async function createAndOpenTask() {
  if (!state.selectedProjectId) return;
  const t = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      project_id: state.selectedProjectId,
      title: "Untitled task",
      description: "",
      priority: 1,
      selected_repo_ids: (state.activeProject?.repos ?? []).map((r) => r.id),
    }),
  });
  await loadTasks();
  renderKanban();
  await openTask(t.id);
  setTimeout(() => $("#sc-title")?.select(), 80);
}

// ---------------------------------------------------------------------------
// Drag-and-drop
// ---------------------------------------------------------------------------
let dragTaskId = null;

function onDragStart(e) {
  const card = e.currentTarget;
  dragTaskId = Number(card.dataset.id);
  card.classList.add("is-dragging");
  e.dataTransfer.effectAllowed = "move";
  try { e.dataTransfer.setData("text/plain", String(dragTaskId)); } catch {}
}
function onDragEnd(e) {
  e.currentTarget.classList.remove("is-dragging");
  dragTaskId = null;
  $$("#kanban-board .kanban-col-body").forEach((c) => c.classList.remove("is-drop-target"));
}
function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  e.currentTarget.classList.add("is-drop-target");
}
function onDragLeave(e) {
  if (!e.currentTarget.contains(e.relatedTarget)) {
    e.currentTarget.classList.remove("is-drop-target");
  }
}
async function onDrop(e) {
  e.preventDefault();
  const col = e.currentTarget;
  col.classList.remove("is-drop-target");
  const status = col.dataset.drop;
  const id = dragTaskId ?? Number(e.dataTransfer.getData("text/plain"));
  if (!id || !status) return;
  const task = state.tasks.find((t) => t.id === id);
  if (!task || task.status === status) return;
  try {
    const updated = await api(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
    Object.assign(task, updated);
    renderKanban();
    if (state.activeTask && state.activeTask.id === id) state.activeTask = updated;
  } catch (err) {
    console.warn("drop failed", err);
    alert(`Couldn't move task: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Focus view
// ---------------------------------------------------------------------------
async function openTask(id) {
  state.activeTask = await api(`/api/tasks/${id}`);
  switchView("focus");
  renderFocus();
  await ensureSessions();
  renderSidecar();
  syncTerminalStatus();
}

function renderFocus() {
  const t = state.activeTask;
  if (!t) return;
  const projectName = state.activeProject?.name ?? "—";
  $("#focus-crumb").textContent = `${projectName} / ${t.title}`;
  const branch = t.worktrees?.[0]?.branch || (t.branch_slug ? `newtab/${t.branch_slug}` : "");
  $("#focus-branch").textContent = branch ? `⎇ ${branch}` : "⎇ no worktree yet";
  const pill = $("#focus-status-pill");
  pill.dataset.status = t.status;
  pill.textContent = t.status.replace("_", " ");

  // Terminal/summary region: done tasks show the harvested summary in place
  // of the live terminal (tmux + worktree are already cleaned up by the
  // server's PATCH status=done hook).
  const host = $("#terminal-host");
  const termActions = $(".focus-term-actions");

  if (t.status === "done") {
    disposeTerm();
    // Hide terminal buttons; keep only the INFO toggle.
    $("#term-start-btn").style.display = "none";
    $("#term-reattach-btn").style.display = "none";
    $("#term-stop-btn").style.display = "none";
    host.classList.add("is-summary");
    host.innerHTML = `
      <div class="task-summary">
        <div class="task-summary-chrome">
          <span class="ts-label">SUMMARY</span>
          ${t.completed_at ? `<span class="ts-ts">COMPLETED ${escapeHtml(t.completed_at)}</span>` : ""}
          <span class="ts-spacer"></span>
          <button class="mini-btn" id="summary-reopen" type="button">REOPEN</button>
        </div>
        <div class="task-summary-body">
          ${t.summary ? renderMarkdown(t.summary) : `
            <p class="field-hint">No summary captured. This usually means the task never went through In progress.</p>
          `}
        </div>
      </div>
    `;
    $("#summary-reopen")?.addEventListener("click", async () => {
      if (!confirm("Reopen this task? That moves it back to In progress and spawns a fresh worktree + tmux session.")) return;
      state.activeTask.status = "in_progress";
      await saveTask();
      await syncTerminalStatus();
    });
  } else {
    host.classList.remove("is-summary");
    // Keep whatever is in host (either the "click START" empty state or
    // an attached wterm). If the task just became non-done and host still
    // shows a summary, restore the placeholder.
    if (host.querySelector(".task-summary")) {
      host.innerHTML = `
        <p class="terminal-empty">
          Click <strong>START</strong> (or drag this task to <strong>IN PROGRESS</strong> on the board)
          to spawn a tmux session and drop <code>claude</code> into a fresh git worktree.
        </p>
      `;
    }
  }

  applySidecarVisibility();
}

function toggleSidecar() {
  state.sidecarOpen = !state.sidecarOpen;
  applySidecarVisibility();
  // give wterm a chance to re-measure
  setTimeout(() => currentTerm?.resize?.(currentTerm.cols, currentTerm.rows), 120);
}
function applySidecarVisibility() {
  $("#focus-sidecar").hidden = !state.sidecarOpen;
  $("#sidecar-toggle").textContent = state.sidecarOpen ? "HIDE INFO" : "INFO";
}

function renderSidecar() {
  const t = state.activeTask;
  if (!t) return;
  const repos = state.activeProject?.repos ?? [];
  const skillsSet = new Set(t.selected_skills);
  const wt = t.worktrees?.[0];

  const body = $("#sidecar-body");
  body.innerHTML = `
    <input type="text" class="editor-title-input" id="sc-title" value="${escapeHtml(t.title)}" placeholder="Untitled task" />

    <div class="editor-meta-row">
      <label class="field">
        <span class="field-label">STATUS</span>
        <select id="sc-status">
          <option value="todo" ${t.status==="todo"?"selected":""}>To do</option>
          <option value="in_progress" ${t.status==="in_progress"?"selected":""}>In progress</option>
          <option value="blocked" ${t.status==="blocked"?"selected":""}>Blocked</option>
          <option value="done" ${t.status==="done"?"selected":""}>Done</option>
        </select>
      </label>
      <label class="field">
        <span class="field-label">PRIORITY</span>
        <select id="sc-priority">
          <option value="0" ${t.priority===0?"selected":""}>Low</option>
          <option value="1" ${t.priority===1?"selected":""}>Medium</option>
          <option value="2" ${t.priority===2?"selected":""}>High</option>
        </select>
      </label>
      <label class="field">
        <span class="field-label">DUE</span>
        <input type="date" id="sc-due" value="${escapeHtml(t.due_date || "")}" />
      </label>
    </div>

    ${wt ? `
    <div class="sidecar-row">
      <div class="k">Worktree</div>
      <div class="v">
        <code style="font-family:var(--font-mono);font-size:11px;">${escapeHtml(wt.worktree_path.replace(/^\/Users\/[^/]+/, "~"))}</code>
        <br>
        <button class="mini-btn" data-cursor-path="${escapeHtml(wt.worktree_path)}" type="button" style="margin-top:6px">OPEN IN CURSOR</button>
      </div>
    </div>
    ` : ""}

    <label class="field">
      <span class="field-label">DETAILS</span>
      <textarea id="sc-description" placeholder="What needs to happen?">${escapeHtml(t.description)}</textarea>
    </label>

    <section class="editor-section">
      <h3>Repositories</h3>
      <div class="repo-grid" id="sc-repo-grid">
        ${repos.map((r) => `
          <label class="repo-check ${t.selected_repo_ids.includes(r.id) ? "is-checked" : ""}">
            <input type="checkbox" value="${r.id}" ${t.selected_repo_ids.includes(r.id) ? "checked" : ""} />
            <span class="repo-check-body">
              <span class="repo-check-name">${escapeHtml(r.name)}</span>
              <span class="repo-check-cat">${escapeHtml(r.category)}</span>
            </span>
          </label>
        `).join("") || `<p class="field-hint">No repos — add some in the project editor.</p>`}
      </div>
    </section>

    <section class="editor-section">
      <h3>Skills</h3>
      <div class="chip-row" id="sc-skills-row">
        ${Array.from(skillsSet).map((s) => `
          <span class="chip">${escapeHtml(s)}<button class="chip-x" data-skill="${escapeHtml(s)}" type="button" aria-label="remove">×</button></span>
        `).join("")}
        <span class="chip-input-wrap">
          <input class="chip-input" id="sc-skill-input" placeholder="Add skill… (enter to add)" autocomplete="off" />
          <div class="suggest-list" id="sc-skill-suggest" hidden></div>
        </span>
      </div>
    </section>

    <section class="editor-section">
      <h3>Linked PRs</h3>
      <div class="chip-row" id="sc-pr-row">
        ${(t.linked_pr_urls || []).map((u) => `
          <span class="chip">${escapeHtml(shortenPr(u))}<button class="chip-x" data-pr="${escapeHtml(u)}" type="button" aria-label="remove">×</button></span>
        `).join("")}
        <input class="chip-input" id="sc-pr-input" placeholder="Paste GitHub PR URL + enter" />
      </div>
    </section>

    <section class="editor-section">
      <h3>Active Claude sessions</h3>
      <div class="session-picker" id="sc-session-picker">
        ${state.sessions.length === 0
          ? `<p class="field-hint">No sessions active right now.</p>`
          : state.sessions.map((s) => `
            <label class="session-option ${(t.linked_session_ids || []).includes(s.sessionId) ? "is-linked" : ""}">
              <input type="checkbox" value="${escapeHtml(s.sessionId)}" ${(t.linked_session_ids || []).includes(s.sessionId) ? "checked" : ""} />
              <span>
                <span class="name">${escapeHtml(s.project)}</span>
                <br><span class="cwd">${escapeHtml((s.cwd || "").replace(/^\/Users\/[^/]+/, "~"))}</span>
              </span>
              <span class="age">${s.ageSeconds}s</span>
            </label>
          `).join("")}
      </div>
    </section>

    <div class="editor-actions">
      <button class="primary-btn" id="sc-gen-prompt" type="button">Generate prompt</button>
      <button class="ghost-btn" id="sc-refresh-sessions" type="button">Refresh sessions</button>
      <button class="danger-btn" id="sc-delete-task" type="button">Delete task</button>
    </div>
  `;

  // Bindings
  $("#sc-title").addEventListener("input", (e) => { state.activeTask.title = e.target.value; saveTaskDebounced(); });
  $("#sc-description").addEventListener("input", (e) => { state.activeTask.description = e.target.value; saveTaskDebounced(); });
  $("#sc-status").addEventListener("change", (e) => { state.activeTask.status = e.target.value; saveTask(); });
  $("#sc-priority").addEventListener("change", (e) => { state.activeTask.priority = Number(e.target.value); saveTask(); });
  $("#sc-due").addEventListener("change", (e) => { state.activeTask.due_date = e.target.value; saveTask(); });

  $("#sc-repo-grid").addEventListener("change", (e) => {
    const cb = e.target.closest("input[type=checkbox]");
    if (!cb) return;
    const id = Number(cb.value);
    const set = new Set(state.activeTask.selected_repo_ids);
    cb.checked ? set.add(id) : set.delete(id);
    state.activeTask.selected_repo_ids = [...set];
    cb.closest(".repo-check").classList.toggle("is-checked", cb.checked);
    saveTask();
  });

  const skillInput = $("#sc-skill-input");
  const suggestEl = $("#sc-skill-suggest");
  skillInput.addEventListener("input", () => renderSkillSuggest(skillInput.value));
  skillInput.addEventListener("focus", () => renderSkillSuggest(skillInput.value));
  skillInput.addEventListener("blur", () => setTimeout(() => suggestEl.hidden = true, 150));
  skillInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && skillInput.value.trim()) {
      e.preventDefault();
      addSkill(skillInput.value.trim());
      skillInput.value = ""; suggestEl.hidden = true;
    }
  });
  $("#sc-skills-row").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip-x[data-skill]");
    if (btn) removeSkill(btn.dataset.skill);
  });

  $("#sc-pr-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.value.trim()) {
      e.preventDefault();
      addPr(e.target.value.trim());
      e.target.value = "";
    }
  });
  $("#sc-pr-row").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip-x[data-pr]");
    if (btn) removePr(btn.dataset.pr);
  });

  $("#sc-session-picker").addEventListener("change", (e) => {
    const cb = e.target.closest("input[type=checkbox]");
    if (!cb) return;
    const set = new Set(state.activeTask.linked_session_ids);
    cb.checked ? set.add(cb.value) : set.delete(cb.value);
    state.activeTask.linked_session_ids = [...set];
    cb.closest(".session-option").classList.toggle("is-linked", cb.checked);
    saveTask();
  });

  $("#sc-gen-prompt").addEventListener("click", generatePrompt);
  $("#sc-refresh-sessions").addEventListener("click", async () => { await ensureSessions(); renderSidecar(); });
  $("#sc-delete-task").addEventListener("click", deleteCurrentTask);

  body.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-cursor-path]");
    if (!btn) return;
    btn.textContent = "OPENING…";
    await fetch(`${SERVER}/api/open-in-cursor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: btn.dataset.cursorPath }),
    }).catch(() => {});
    btn.textContent = "OPEN IN CURSOR";
  });
}

// ---------------------------------------------------------------------------
// Skills & PR chip logic
// ---------------------------------------------------------------------------
async function loadSkills() {
  try { const { skills } = await api("/api/skills"); state.skills = skills; }
  catch { state.skills = []; }
}
function renderSkillSuggest(query) {
  const list = $("#sc-skill-suggest");
  if (!list) return;
  const q = (query || "").trim().toLowerCase();
  const items = state.skills.filter((s) =>
    !state.activeTask.selected_skills.includes(s.name) &&
    (!q || s.name.toLowerCase().includes(q) || (s.description || "").toLowerCase().includes(q)),
  ).slice(0, 12);
  if (items.length === 0) { list.hidden = true; return; }
  list.hidden = false;
  list.innerHTML = items.map((s) => `
    <div class="suggest-item" data-name="${escapeHtml(s.name)}">
      ${escapeHtml(s.name)}
      <small>${escapeHtml(s.description || "")}</small>
    </div>
  `).join("");
  list.onclick = (e) => {
    const it = e.target.closest(".suggest-item");
    if (it) { addSkill(it.dataset.name); $("#sc-skill-input").value = ""; list.hidden = true; $("#sc-skill-input").focus(); }
  };
}
function addSkill(name) {
  const set = new Set(state.activeTask.selected_skills);
  set.add(name);
  state.activeTask.selected_skills = [...set];
  renderSidecar(); saveTask();
}
function removeSkill(name) {
  state.activeTask.selected_skills = state.activeTask.selected_skills.filter((s) => s !== name);
  renderSidecar(); saveTask();
}
function addPr(url) {
  if (state.activeTask.linked_pr_urls.includes(url)) return;
  state.activeTask.linked_pr_urls = [...state.activeTask.linked_pr_urls, url];
  renderSidecar(); saveTask();
}
function removePr(url) {
  state.activeTask.linked_pr_urls = state.activeTask.linked_pr_urls.filter((u) => u !== url);
  renderSidecar(); saveTask();
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
async function ensureSessions() {
  try { const { sessions } = await api("/api/claude-sessions"); state.sessions = sessions; }
  catch { state.sessions = []; }
}

// ---------------------------------------------------------------------------
// Save helpers
// ---------------------------------------------------------------------------
function markSaving() {
  const el = $("#save-state"); if (!el) return;
  el.dataset.visible = "true"; el.dataset.tone = "busy"; el.textContent = "SAVING…";
}
function markSaved() {
  const el = $("#save-state"); if (!el) return;
  el.dataset.tone = "ok"; el.textContent = "SAVED";
  setTimeout(() => { el.dataset.visible = "false"; }, 1200);
}
function markError(msg) {
  const el = $("#save-state"); if (!el) return;
  el.dataset.visible = "true"; el.dataset.tone = "error"; el.textContent = `ERR · ${msg}`;
}

const saveTaskDebounced = debounce(saveTask, 400);

async function saveTask() {
  if (!state.activeTask) return;
  const t = state.activeTask;
  markSaving();
  try {
    const res = await api(`/api/tasks/${t.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: t.title, description: t.description,
        status: t.status, priority: t.priority, due_date: t.due_date,
        selected_repo_ids: t.selected_repo_ids,
        selected_skills: t.selected_skills,
        linked_pr_urls: t.linked_pr_urls,
        linked_session_ids: t.linked_session_ids,
      }),
    });
    state.activeTask = res;
    markSaved();
    await loadTasks();
    renderKanban();
    renderFocus();  // status pill may have changed
  } catch (err) { markError(err.message); }
}

// ---------------------------------------------------------------------------
// Prompt generation
// ---------------------------------------------------------------------------
async function generatePrompt() {
  if (!state.activeTask) return;
  const res = await api(`/api/tasks/${state.activeTask.id}/prompt`, { method: "POST" });
  $("#prompt-textarea").value = res.prompt || "";
  $("#prompt-modal").hidden = false;
}
async function copyPrompt() {
  const text = $("#prompt-textarea").value;
  try {
    await navigator.clipboard.writeText(text);
    $("#prompt-copy").textContent = "COPIED";
    setTimeout(() => $("#prompt-copy").textContent = "COPY", 1200);
  } catch {
    $("#prompt-textarea").select(); document.execCommand("copy");
  }
}

async function deleteCurrentTask() {
  if (!state.activeTask) return;
  if (!confirm(`Delete "${state.activeTask.title}"?\n\nThis will also kill its tmux session and remove its git worktree.`)) return;
  await api(`/api/tasks/${state.activeTask.id}`, { method: "DELETE" });
  state.activeTask = null;
  await Promise.all([loadTasks(), loadProjects()]);
  renderKanban();
  switchView("kanban");
}

// ---------------------------------------------------------------------------
// Terminal (wterm over WebSocket)
// ---------------------------------------------------------------------------
function setTermState(state_, sessionName) {
  const pill = $("#focus-status-pill");
  if (!pill) return;
  $("#term-start-btn").style.display = state_ === "dead" ? "" : "none";
  $("#term-reattach-btn").style.display = state_ === "live" || state_ === "booting" ? "" : "none";
  $("#term-stop-btn").style.display = state_ === "live" || state_ === "booting" ? "" : "none";
}

function disposeTerm() {
  try { currentWs?.close(); } catch {}
  try { currentTerm?.destroy(); } catch {}
  currentWs = null; currentTerm = null; currentTermTaskId = null;
}

async function syncTerminalStatus() {
  if (!state.activeTask) return;
  try {
    const r = await api(`/api/tasks/${state.activeTask.id}/terminal`);
    if (r.alive) {
      setTermState("live", r.session);
      if (currentTermTaskId !== state.activeTask.id) attachTerminal();
    } else {
      setTermState("dead", null);
    }
  } catch { setTermState("dead", null); }
}

async function startTerminal(opts = {}) {
  if (!state.activeTask) return;
  const taskId = state.activeTask.id;
  setTermState("booting", null);
  try {
    // Ensure worktrees first so the tmux cwd is the worktree path.
    await api(`/api/tasks/${taskId}/worktrees`, { method: "POST" }).catch((e) => console.warn("worktree setup", e));
    const result = await api(`/api/tasks/${taskId}/terminal`, {
      method: "POST",
      body: JSON.stringify({ cols: 120, rows: 36, force: opts.force ?? false }),
    });
    setTermState("booting", result.session);
    // refresh task to pick up worktrees + tmux_session fields
    state.activeTask = await api(`/api/tasks/${taskId}`);
    renderFocus();
    renderSidecar();
    attachTerminal();
  } catch (err) {
    setTermState("dead", null);
    $("#terminal-host").innerHTML = `<p class="terminal-empty">TERMINAL START FAILED · ${escapeHtml(err.message)}</p>`;
  }
}

async function stopTerminal() {
  if (!state.activeTask) return;
  disposeTerm();
  try { await api(`/api/tasks/${state.activeTask.id}/terminal`, { method: "DELETE" }); } catch {}
  setTermState("dead", null);
  $("#terminal-host").innerHTML = `<p class="terminal-empty">Terminal stopped. Click START to spawn a fresh tmux session.</p>`;
}

function attachTerminal() {
  if (!state.activeTask) return;
  if (!window.WTerm) {
    $("#terminal-host").innerHTML = `<p class="terminal-empty">WTERM BUNDLE NOT LOADED · run <code>cd new-tab && bun install && bun run build</code></p>`;
    return;
  }
  const taskId = state.activeTask.id;
  disposeTerm();
  currentTermTaskId = taskId;

  const host = $("#terminal-host");
  host.innerHTML = "";

  const safeSend = (payload) => {
    if (currentWs && currentWs.readyState === WebSocket.OPEN) {
      try { currentWs.send(payload); } catch (e) { console.warn("[term] send failed", e); }
    }
  };

  const term = new window.WTerm(host, {
    cols: 120,
    rows: 36,
    autoResize: true,
    cursorBlink: true,
    onData: (data) => safeSend(data),
    onResize: (cols, rows) => safeSend(`\x1b[RESIZE:${cols};${rows}]`),
    onTitle: (title) => { void title; },
  });
  currentTerm = term;

  (async () => {
    try { await term.init(); } catch (e) {
      host.innerHTML = `<p class="terminal-empty">WTERM INIT FAILED · ${escapeHtml(String(e))}</p>`;
      return;
    }

    try {
      const el = term.element ?? host.querySelector(".wterm");
      if (el) {
        el.classList.remove("theme-default", "theme-solarized-dark", "theme-monokai", "theme-light");
        el.classList.add("theme-chromext");
      }
    } catch {}

    const ws = new WebSocket(`${WS_SERVER}/ws/task/${taskId}`);
    ws.binaryType = "arraybuffer";
    currentWs = ws;

    ws.onopen = () => {
      setTermState("live", `chromext-task-${taskId}`);
      const cols = term.cols ?? 120;
      const rows = term.rows ?? 36;
      safeSend(`\x1b[RESIZE:${cols};${rows}]`);
      term.focus?.();
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") term.write(ev.data);
      else term.write(new Uint8Array(ev.data));
    };
    ws.onclose = (ev) => {
      console.info("[term] ws closed", ev.code, ev.reason);
      setTermState("dead", null);
      try { term.write("\r\n\x1b[90m[session ended]\x1b[0m\r\n"); } catch {}
    };
    ws.onerror = (ev) => { console.warn("[term] ws error", ev); setTermState("dead", null); };
  })();
}

// ---------------------------------------------------------------------------
// Project editor (secondary view)
// ---------------------------------------------------------------------------
function renderProjectEditor() {
  if (!state.activeProject) return;
  const p = state.activeProject;
  $("#project-crumb").textContent = `PROJECT · ${p.name.toUpperCase()}`;

  const body = $("#project-body");
  body.innerHTML = `
    <div class="editor-title-row">
      <input type="text" class="editor-title-input" id="project-name" value="${escapeHtml(p.name)}" />
    </div>
    <label class="field">
      <span class="field-label">DESCRIPTION</span>
      <input type="text" id="project-desc" value="${escapeHtml(p.description || "")}" placeholder="one-liner" />
    </label>

    <section class="editor-section">
      <div class="sub-head">
        <h3>Repositories</h3>
        <button class="mini-btn primary" id="add-repo-btn" type="button">+ ADD REPO</button>
      </div>
      <div class="repo-list" id="repo-list">
        ${(p.repos || []).map(renderRepoItem).join("") || `<p class="field-hint">No repos. Add one.</p>`}
      </div>
    </section>

    <div class="editor-actions">
      <button class="ghost-btn" id="back-to-board" type="button">← Back to board</button>
      <button class="danger-btn" id="delete-project-btn" type="button">Delete project</button>
    </div>
  `;

  const saveProjectDebounced = debounce(async () => {
    markSaving();
    try {
      const res = await api(`/api/projects/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: $("#project-name").value, description: $("#project-desc").value }),
      });
      state.activeProject = { ...state.activeProject, ...res };
      updatePickerLabel();
      renderKanbanTitle(state.activeProject);
      markSaved();
      await loadProjects();
    } catch (err) { markError(err.message); }
  }, 400);

  $("#project-name").addEventListener("input", saveProjectDebounced);
  $("#project-desc").addEventListener("input", saveProjectDebounced);
  $("#add-repo-btn").addEventListener("click", addRepo);
  $("#delete-project-btn").addEventListener("click", deleteProject);
  $("#back-to-board").addEventListener("click", () => switchView("kanban"));

  $("#repo-list").addEventListener("input", handleRepoInput);
  $("#repo-list").addEventListener("change", handleRepoInput);
  $("#repo-list").addEventListener("click", async (e) => {
    const del = e.target.closest(".repo-delete-btn");
    if (del) { deleteRepo(Number(del.dataset.id)); return; }
    const browse = e.target.closest(".repo-browse-btn");
    if (browse) {
      const rid = Number(browse.dataset.id);
      const original = browse.textContent;
      browse.disabled = true; browse.textContent = "CHOOSING…";
      try {
        const r = await api("/api/pick-folder", {
          method: "POST",
          body: JSON.stringify({ prompt: "Pick the local folder for this repo" }),
        });
        if (!r.cancelled && r.path) {
          const patch = { local_path: r.path };
          if (r.git_url) patch.url = r.git_url;
          const updated = await api(`/api/repos/${rid}`, { method: "PATCH", body: JSON.stringify(patch) });
          const idx = state.activeProject.repos.findIndex((rr) => rr.id === rid);
          if (idx >= 0) state.activeProject.repos[idx] = updated;
          renderProjectEditor();
        }
      } catch (err) { alert(`Folder pick failed: ${err.message}`); }
      finally { browse.disabled = false; browse.textContent = original; }
    }
  });
}

function renderRepoItem(r) {
  return `
    <div class="repo-item" data-id="${r.id}">
      <div class="repo-item-head">
        <span class="repo-item-name">${escapeHtml(r.name)}</span>
        <span>·</span>
        <span>${escapeHtml(r.category)}</span>
        <button class="mini-btn repo-delete-btn" data-id="${r.id}" type="button">DELETE</button>
      </div>
      <label class="field">
        <span class="field-label">NAME</span>
        <input type="text" data-field="name" value="${escapeHtml(r.name)}" />
      </label>
      <label class="field">
        <span class="field-label">CATEGORY</span>
        <select data-field="category">
          <option ${r.category==="frontend"?"selected":""} value="frontend">Frontend</option>
          <option ${r.category==="backend"?"selected":""} value="backend">Backend</option>
          <option ${r.category==="mobile"?"selected":""} value="mobile">Mobile</option>
          <option ${r.category==="other"?"selected":""} value="other">Other</option>
        </select>
      </label>
      <label class="field full">
        <span class="field-label">GITHUB URL</span>
        <input type="url" data-field="url" value="${escapeHtml(r.url || "")}" placeholder="https://github.com/org/repo" />
      </label>
      <label class="field full">
        <span class="field-label">LOCAL PATH (used as worktree base + for session matching)</span>
        <div class="path-row">
          <input type="text" data-field="local_path" value="${escapeHtml(r.local_path || "")}" placeholder="/Users/you/Documents/OptionX/phoenix" />
          <button class="mini-btn primary repo-browse-btn" data-id="${r.id}" type="button">BROWSE…</button>
        </div>
      </label>
      <label class="field full">
        <span class="field-label">SOUL · per-repo context that enriches generated prompts</span>
        <textarea data-field="soul" placeholder="Describe conventions, invariants, key modules, current initiatives — anything Claude should know to do good work here.">${escapeHtml(r.soul || "")}</textarea>
      </label>
    </div>
  `;
}

const repoSavers = new Map();
function handleRepoInput(e) {
  const item = e.target.closest(".repo-item");
  if (!item) return;
  const id = Number(item.dataset.id);
  const field = e.target.dataset.field;
  if (!field) return;
  if (!repoSavers.has(id)) {
    repoSavers.set(id, debounce(async () => {
      const patch = {};
      for (const inp of item.querySelectorAll("[data-field]")) {
        patch[inp.dataset.field] = inp.value;
      }
      markSaving();
      try {
        const res = await api(`/api/repos/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
        const idx = state.activeProject.repos.findIndex((r) => r.id === id);
        if (idx >= 0) state.activeProject.repos[idx] = res;
        markSaved();
      } catch (err) { markError(err.message); }
    }, 400));
  }
  repoSavers.get(id)();
}

async function addRepo() {
  const name = prompt("Repo name (e.g. phoenix)");
  if (!name) return;
  const url = prompt("GitHub URL (optional)") || "";
  const category = prompt("Category: frontend, backend, mobile, other", "other") || "other";
  await api(`/api/projects/${state.activeProject.id}/repos`, {
    method: "POST",
    body: JSON.stringify({ name, url, category }),
  });
  await selectProject(state.activeProject.id);
  switchView("project");
  renderProjectEditor();
}

async function deleteRepo(id) {
  if (!confirm("Delete this repo config?")) return;
  await api(`/api/repos/${id}`, { method: "DELETE" });
  state.activeProject.repos = state.activeProject.repos.filter((r) => r.id !== id);
  renderProjectEditor();
  await loadProjects();
}

async function deleteProject() {
  if (!state.activeProject) return;
  if (!confirm(`Delete project "${state.activeProject.name}" and all its tasks?\n\nThis also kills every tmux session + removes every worktree for this project's tasks.`)) return;
  await api(`/api/projects/${state.activeProject.id}`, { method: "DELETE" });
  state.activeProject = null; state.selectedProjectId = null;
  state.activeTask = null;
  state.tasks = [];
  await loadProjects();
  if (state.projects.length > 0) {
    await selectProject(state.projects[0].id);
  } else {
    updatePickerLabel();
    renderKanbanTitle(null);
    $("#kanban-empty").hidden = false;
    $("#btn-new-task").disabled = true;
    $("#btn-edit-project").disabled = true;
    renderKanban();
    switchView("kanban");
  }
}

// ---------------------------------------------------------------------------
// Reset modal
// ---------------------------------------------------------------------------
function openResetModal() {
  $("#reset-confirm-input").value = "";
  $("#reset-modal-confirm").disabled = true;
  $("#reset-modal").hidden = false;
  setTimeout(() => $("#reset-confirm-input").focus(), 50);
}
function closeResetModal() { $("#reset-modal").hidden = true; }
async function runReset() {
  const btn = $("#reset-modal-confirm");
  btn.disabled = true; btn.textContent = "Wiping…";
  try {
    await api("/api/reset", { method: "POST", body: JSON.stringify({ confirm: "yes-wipe-everything" }) });
    closeResetModal();
    state.selectedProjectId = null;
    state.activeProject = null;
    state.activeTask = null;
    state.tasks = [];
    state.projects = [];
    updatePickerLabel();
    renderKanbanTitle(null);
    renderKanban();
    $("#kanban-empty").hidden = false;
    $("#btn-new-task").disabled = true;
    $("#btn-edit-project").disabled = true;
    switchView("kanban");
    await loadProjects();
  } catch (err) {
    alert(`Reset failed: ${err.message}`);
    btn.disabled = false; btn.textContent = "Wipe everything";
  }
}

boot();
