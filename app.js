'use strict';
/*
 * Focus — a personal goals & to-do dashboard.
 * Plain JavaScript, no dependencies, no build step.
 *
 * Sections: storage · helpers · app shell · tasks · home · goals · week · settings · PWA
 * Each feature registers a view in `views`, click handlers in `actions`
 * and setup code in `inits`. `boot()` runs once the page has loaded.
 */

/* =========================================================
   Storage — every localStorage read/write is wrapped in try/catch
   ========================================================= */
const STORAGE_KEY = 'focus.v1';
const PRIORITIES = ['high', 'medium', 'low'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let storageAvailable = true;

function defaultState() {
  return {
    version: 1, tasks: [], goals: [], activity: {}, settings: { theme: null, name: '' },
    // Google Calendar: clientId is your OAuth client ID (not a secret); events is an offline cache.
    calendar: { clientId: '', lastSync: 0, events: [], pendingDeletes: [] },
  };
}

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    storageAvailable = false;
    console.warn('Could not read from localStorage', err);
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.warn('Could not write to localStorage', err);
    return false;
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key);
    return true;
  } catch (err) {
    console.warn('Could not remove from localStorage', err);
    return false;
  }
}

function loadState() {
  const raw = readStorage(STORAGE_KEY);
  if (!raw) return defaultState();
  try {
    return normalizeState(JSON.parse(raw));
  } catch (err) {
    // Keep the unreadable copy so nothing is silently lost.
    console.warn('Saved data could not be parsed; starting fresh', err);
    writeStorage(STORAGE_KEY + '.corrupt-' + Date.now(), raw);
    return defaultState();
  }
}

let saveFailedShown = false;
function saveState() {
  let json;
  try {
    json = JSON.stringify(state);
  } catch (err) {
    console.error('Could not serialise data', err);
    return false;
  }
  const ok = writeStorage(STORAGE_KEY, json);
  if (!ok && !saveFailedShown) {
    saveFailedShown = true;
    toast('Couldn’t save — storage is full or blocked.');
  }
  if (ok) saveFailedShown = false;
  return ok;
}

/* Clean up anything loaded from storage or imported from a file. */
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const dateOrNull = v => (typeof v === 'string' && DATE_RE.test(v) ? v : null);
const timeOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);

function normalizeTask(t) {
  if (!t || typeof t !== 'object') return null;
  const title = text(t.title, 200).trim();
  if (!title) return null;
  const done = Boolean(t.done);
  return {
    id: text(t.id, 64) || uid(),
    title,
    priority: PRIORITIES.includes(t.priority) ? t.priority : 'medium',
    due: dateOrNull(t.due),
    notes: text(t.notes, 5000),
    done,
    doneAt: done ? dateOrNull(t.doneAt) || todayStr() : null,
    createdAt: timeOr(t.createdAt, Date.now()),
    updatedAt: timeOr(t.updatedAt, timeOr(t.createdAt, Date.now())),
    // Google Calendar link (see the Calendar section)
    calEventId: text(t.calEventId, 1024) || null,
    calRemoteUpdated: text(t.calRemoteUpdated, 64) || null,
    calLocalSynced: timeOr(t.calLocalSynced, 0),
    calSync: t.calSync !== false,
  };
}

function normalizeGoal(g) {
  if (!g || typeof g !== 'object') return null;
  const title = text(g.title, 200).trim();
  if (!title) return null;
  const milestones = Array.isArray(g.milestones) ? g.milestones : [];
  return {
    id: text(g.id, 64) || uid(),
    title,
    target: text(g.target, 200).trim(),
    deadline: dateOrNull(g.deadline),
    progress: clamp(Math.round(Number(g.progress) || 0), 0, 100),
    milestones: milestones
      .filter(m => m && typeof m === 'object' && text(m.title, 200).trim())
      .map(m => ({ id: text(m.id, 64) || uid(), title: text(m.title, 200).trim(), done: Boolean(m.done) })),
    createdAt: timeOr(g.createdAt, Date.now()),
  };
}

function normalizeState(s) {
  const out = defaultState();
  if (!s || typeof s !== 'object') return out;
  if (Array.isArray(s.tasks)) out.tasks = s.tasks.map(normalizeTask).filter(Boolean);
  if (Array.isArray(s.goals)) out.goals = s.goals.map(normalizeGoal).filter(Boolean);
  if (s.activity && typeof s.activity === 'object') {
    for (const [day, n] of Object.entries(s.activity)) {
      if (DATE_RE.test(day) && Number.isFinite(n) && n > 0) out.activity[day] = Math.floor(n);
    }
  }
  if (s.settings && (s.settings.theme === 'light' || s.settings.theme === 'dark')) {
    out.settings.theme = s.settings.theme;
  }
  if (s.settings) out.settings.name = text(s.settings.name, 40).trim();
  const c = s.calendar;
  if (c && typeof c === 'object') {
    out.calendar.clientId = text(c.clientId, 200).trim();
    out.calendar.lastSync = timeOr(c.lastSync, 0);
    if (Array.isArray(c.events)) {
      out.calendar.events = c.events
        .filter(e => e && typeof e === 'object' && typeof e.start === 'string')
        .slice(0, 500)
        .map(e => ({ id: text(e.id, 1024), title: text(e.title, 300) || '(No title)', start: e.start, end: text(e.end, 40), allDay: Boolean(e.allDay), link: text(e.link, 2000) }));
    }
    if (Array.isArray(c.pendingDeletes)) out.calendar.pendingDeletes = c.pendingDeletes.filter(id => typeof id === 'string').slice(0, 500);
  }
  return out;
}

/* =========================================================
   Helpers
   ========================================================= */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function esc(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function uid() {
  // crypto.randomUUID only exists on HTTPS/localhost, so keep a fallback.
  if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/* Dates are local "YYYY-MM-DD" strings. */
const pad = n => String(n).padStart(2, '0');
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toDateStr(new Date());

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}
function daysBetween(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / 86400000);
}
function formatDate(s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return parseDate(s).toLocaleDateString(undefined, opts);
}
function relDay(s) {
  const diff = daysBetween(todayStr(), s);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return formatDate(s);
}

const svg = paths => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const ICON = {
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  note: svg('<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h5"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
};

/* =========================================================
   App shell — views, actions, theme, dialogs, toast
   ========================================================= */
let state = defaultState();
const views = {};   // name -> { title, render(), fab?: { label, run() } }
const actions = {}; // data-action name -> handler(element, event)
const inits = [];   // setup functions run once at boot
let currentView = 'home';
let lastSwipeAt = 0;

function showView(name) {
  if (!views[name]) name = views.home ? 'home' : Object.keys(views)[0];
  currentView = name;
  for (const sec of $$('.view')) sec.hidden = sec.dataset.view !== name;
  for (const tab of $$('.tab')) {
    if (tab.dataset.goto === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  $('#view-title').textContent = views[name].title;
  $('#view-sub').textContent = views[name].subtitle || '';
  $('.app').dataset.view = name;
  const fab = $('#fab');
  fab.hidden = !views[name].fab;
  if (views[name].fab) fab.setAttribute('aria-label', views[name].fab.label);
  views[name].render();
  window.scrollTo(0, 0);
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}

function render() {
  if (views[currentView]) views[currentView].render();
}

/* Save, then redraw the current view. */
function commit() {
  saveState();
  render();
  if (typeof scheduleCalendarSync === 'function') scheduleCalendarSync();
}

function applyTheme() {
  const prefersDark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = state.settings.theme || (prefersDark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#1c1814' : '#f4eee6';
}

function openDialog(dlg) {
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}
function closeDialog(dlg) {
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
}

let toastTimer = null;
function toast(message, action) {
  const el = $('#toast');
  el.textContent = '';
  const span = document.createElement('span');
  span.textContent = message;
  el.append(span);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { hideToast(); action.run(); });
    el.append(btn);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 5000 : 2200);
}
function hideToast() {
  $('#toast').classList.remove('show');
}

function onDocumentClick(e) {
  const go = e.target.closest('[data-goto]');
  if (go) {
    if (go.dataset.filter && typeof setTaskFilter === 'function') setTaskFilter(go.dataset.filter, false);
    showView(go.dataset.goto);
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  if (Date.now() - lastSwipeAt < 400) { e.preventDefault(); return; } // ignore the click that ends a swipe
  actions[el.dataset.action](el, e);
}

inits.push(function initShell() {
  document.addEventListener('click', onDocumentClick);
  $('#fab').addEventListener('click', () => {
    const fab = views[currentView] && views[currentView].fab;
    if (fab) fab.run();
  });
  // Dialogs: close on Cancel and on backdrop tap.
  for (const dlg of $$('dialog.sheet')) {
    dlg.addEventListener('click', e => {
      if (e.target === dlg || e.target.closest('[data-close]')) closeDialog(dlg);
    });
  }
  // Redraw when returning to the app (the date may have changed).
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  // Keep several open tabs in sync.
  window.addEventListener('storage', e => {
    if (e.key !== STORAGE_KEY) return;
    state = loadState();
    applyTheme();
    render();
  });
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!state.settings.theme) { applyTheme(); render(); } };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }
});

/* =========================================================
   Tasks
   ========================================================= */
let taskFilter = 'today';
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

function compareDue(a, b) {
  if (a.due === b.due) return 0;
  if (!a.due) return 1;
  if (!b.due) return -1;
  return a.due < b.due ? -1 : 1;
}

/* by: 'priority' (priority, then date) or 'date' (date, then priority) */
function sortTasks(list, by = 'date') {
  return list.slice().sort((a, b) => {
    const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    const due = compareDue(a, b);
    return (by === 'priority' ? pr || due : due || pr) || a.createdAt - b.createdAt;
  });
}

function filterTasks(filter) {
  const today = todayStr();
  const open = state.tasks.filter(t => !t.done);
  const done = state.tasks.filter(t => t.done);
  const byDoneDate = (a, b) => (b.doneAt || '').localeCompare(a.doneAt || '') || b.createdAt - a.createdAt;
  if (filter === 'today') {
    return {
      open: sortTasks(open.filter(t => t.due && t.due <= today), 'priority'),
      done: done.filter(t => t.doneAt === today).sort(byDoneDate),
    };
  }
  if (filter === 'upcoming') {
    return {
      open: sortTasks(open.filter(t => t.due && t.due > today)),
      done: done.filter(t => t.due && t.due > today).sort(byDoneDate),
    };
  }
  return { open: sortTasks(open), done: done.sort(byDoneDate) };
}

function newTask(data) {
  const now = Date.now();
  return normalizeTask({ id: uid(), ...data, done: false, createdAt: now, updatedAt: now });
}

function bumpActivity(day, n) {
  const next = (state.activity[day] || 0) + n;
  if (next > 0) state.activity[day] = next;
  else delete state.activity[day];
}

function setTaskDone(id, done) {
  const t = state.tasks.find(x => x.id === id);
  if (!t || t.done === done) return;
  t.updatedAt = Date.now();
  if (done) {
    t.done = true;
    t.doneAt = todayStr();
    bumpActivity(t.doneAt, 1);
  } else {
    if (t.doneAt) bumpActivity(t.doneAt, -1);
    t.done = false;
    t.doneAt = null;
  }
  commit();
  if (done) toast('Nice — task done', { label: 'Undo', run: () => setTaskDone(id, false) });
}

function taskRow(t) {
  const today = todayStr();
  const meta = [`<span class="pill pri-${t.priority}">${cap(t.priority)}</span>`];
  if (t.done && t.doneAt) {
    const r = relDay(t.doneAt);
    meta.push(`<span>Done ${esc(['Today', 'Yesterday'].includes(r) ? r.toLowerCase() : r)}</span>`);
  } else if (t.due) {
    const overdue = t.due < today;
    meta.push(`<span class="${overdue ? 'overdue' : ''}">${overdue ? 'Overdue · ' : ''}${esc(relDay(t.due))}</span>`);
  }
  if (t.notes) meta.push(`<span>${ICON.note} Notes</span>`);
  if (t.calEventId) meta.push(`<span title="In Google Calendar">${ICON_CAL}<span class="sr-only">In Google Calendar</span></span>`);
  const label = t.done ? 'Mark as not done' : 'Mark as done';
  return `
    <li class="task${t.done ? ' done' : ''}" data-id="${esc(t.id)}" data-pri="${t.priority}">
      <div class="swipe-hint" aria-hidden="true">${ICON.check}<span>${t.done ? 'Undo' : 'Done'}</span></div>
      <div class="task-inner">
        <button class="check" type="button" data-action="toggle-task" aria-label="${label}: ${esc(t.title)}"><span>${ICON.check}</span></button>
        <button class="task-body" type="button" data-action="edit-task">
          <span class="task-title">${esc(t.title)}</span>
          <span class="task-meta">${meta.join('')}</span>
        </button>
      </div>
    </li>`;
}

function emptyRow(title, detail) {
  return `<li class="empty"><strong>${esc(title)}</strong>${esc(detail)}</li>`;
}

function setTaskFilter(filter, redraw = true) {
  if (!['today', 'upcoming', 'all'].includes(filter)) return;
  taskFilter = filter;
  if (redraw) render();
}

function renderTasks() {
  const { open, done } = filterTasks(taskFilter);
  for (const btn of $$('#task-filter button')) {
    const f = btn.dataset.filter;
    btn.setAttribute('aria-pressed', String(f === taskFilter));
    const n = filterTasks(f).open.length;
    $('.count', btn).textContent = n ? String(n) : '';
  }
  const empties = {
    today: ['Nothing due today', 'Enjoy the calm, or tap + to add a task.'],
    upcoming: ['Nothing upcoming', 'Tasks with a future due date show up here.'],
    all: ['No open tasks', 'Tap + to add your first one.'],
  };
  $('#task-list').innerHTML = open.length ? open.map(taskRow).join('') : emptyRow(...empties[taskFilter]);
  $('#done-section').hidden = done.length === 0;
  $('#done-count').textContent = String(done.length);
  $('#done-list').innerHTML = done.map(taskRow).join('');
  $('.swipe-tip').hidden = open.length === 0;
}

views.tasks = {
  title: 'Tasks',
  render: renderTasks,
  fab: { label: 'Add task', run: () => openTaskDialog() },
};

/* Tick animation, then save. */
actions['toggle-task'] = el => {
  const li = el.closest('.task');
  const wasDone = li.classList.contains('done');
  li.classList.add('completing');
  setTimeout(() => setTaskDone(li.dataset.id, !wasDone), 180);
};
actions['edit-task'] = el => openTaskDialog(el.closest('.task').dataset.id);

/* --- Task editor --- */
function setDueChips() {
  const due = $('#task-due').value;
  for (const chip of $$('#due-chips .chip')) {
    const d = chip.dataset.days;
    const value = d === '' ? '' : addDays(todayStr(), Number(d));
    chip.classList.toggle('on', value === due);
  }
}

function openTaskDialog(id, defaults = {}) {
  const t = id ? state.tasks.find(x => x.id === id) : null;
  const form = $('#task-form');
  form.reset();
  form.dataset.id = t ? t.id : '';
  $('#task-dialog-title').textContent = t ? 'Edit task' : 'New task';
  $('#task-title').value = t ? t.title : defaults.title || '';
  const priority = t ? t.priority : defaults.priority || 'medium';
  $(`#task-form input[name="priority"][value="${priority}"]`).checked = true;
  let due = t ? t.due || '' : todayStr();
  if (!t && 'due' in defaults) due = defaults.due || '';
  else if (!t && taskFilter === 'upcoming' && currentView === 'tasks') due = addDays(todayStr(), 1);
  $('#task-due').value = due;
  $('#task-notes').value = t ? t.notes : '';
  $('#task-delete').hidden = !t;
  setDueChips();
  openDialog($('#task-dialog'));
  if (!t) setTimeout(() => $('#task-title').focus(), 60);
}

function deleteTask(id) {
  const index = state.tasks.findIndex(x => x.id === id);
  if (index < 0) return;
  const [removed] = state.tasks.splice(index, 1);
  if (removed.calEventId) state.calendar.pendingDeletes.push(removed.calEventId);
  commit();
  toast('Task deleted', {
    label: 'Undo',
    run: () => {
      state.tasks.splice(index, 0, removed);
      state.calendar.pendingDeletes = state.calendar.pendingDeletes.filter(id => id !== removed.calEventId);
      commit();
    },
  });
}

inits.push(function initTaskEditor() {
  const form = $('#task-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#task-title').value.trim();
    if (!title) { $('#task-title').focus(); return; }
    const checked = $('#task-form input[name="priority"]:checked');
    const data = {
      title: title.slice(0, 200),
      priority: checked ? checked.value : 'medium',
      due: dateOrNull($('#task-due').value),
      notes: $('#task-notes').value.trim().slice(0, 5000),
    };
    const existing = form.dataset.id && state.tasks.find(x => x.id === form.dataset.id);
    if (existing) Object.assign(existing, data, { updatedAt: Date.now(), calSync: true }); // editing re-enables calendar sync
    else state.tasks.push(newTask(data));
    closeDialog($('#task-dialog'));
    commit();
    toast(existing ? 'Task updated' : 'Task added');
  });
  $('#task-delete').addEventListener('click', () => {
    const id = form.dataset.id;
    closeDialog($('#task-dialog'));
    if (id) deleteTask(id);
  });
  $('#task-due').addEventListener('input', setDueChips);
  $('#due-chips').addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const d = chip.dataset.days;
    $('#task-due').value = d === '' ? '' : addDays(todayStr(), Number(d));
    setDueChips();
  });
  $('#task-filter').addEventListener('click', e => {
    const btn = e.target.closest('button[data-filter]');
    if (btn) setTaskFilter(btn.dataset.filter);
  });
});

/* --- Swipe right to complete (pointer events work for touch and mouse) --- */
inits.push(function initSwipe() {
  let drag = null;

  document.addEventListener('pointerdown', e => {
    const inner = e.target.closest('.task-inner');
    if (!inner || e.button > 0) return;
    drag = { inner, li: inner.closest('.task'), x: e.clientX, y: e.clientY, dx: 0, active: false, pointer: e.pointerId };
  });

  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.active) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // vertical scroll
      if (Math.abs(dx) < 10) return;
      drag.active = true;
      drag.inner.classList.add('dragging');
      drag.li.classList.add('swiping');
      try { drag.inner.setPointerCapture(e.pointerId); } catch (err) { /* not critical */ }
    }
    drag.dx = Math.max(0, dx);
    drag.inner.style.transform = `translateX(${drag.dx}px)`;
    drag.li.classList.toggle('armed', drag.dx > threshold(drag.inner));
  });

  const threshold = inner => Math.min(110, inner.offsetWidth * 0.35);

  function end(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag;
    drag = null;
    if (!d.active) return;
    lastSwipeAt = Date.now();
    d.inner.classList.remove('dragging');
    if (e.type === 'pointerup' && d.dx > threshold(d.inner)) {
      d.inner.style.transform = 'translateX(100%)';
      const wasDone = d.li.classList.contains('done');
      setTimeout(() => setTaskDone(d.li.dataset.id, !wasDone), 160);
    } else {
      d.inner.style.transform = '';
      d.li.classList.remove('armed');
      setTimeout(() => d.li.classList.remove('swiping'), 220);
    }
  }
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
});

/* =========================================================
   Home — today's Top 3
   ========================================================= */

/* Most important open tasks for today: due today/overdue by priority,
   then undated tasks by priority to fill any empty slots. */
function topThree() {
  const today = todayStr();
  const open = state.tasks.filter(t => !t.done);
  const dueNow = sortTasks(open.filter(t => t.due && t.due <= today), 'priority');
  const undated = sortTasks(open.filter(t => !t.due), 'priority');
  return { top: dueNow.concat(undated).slice(0, 3), dueNow: dueNow.length };
}

/* Words for the day: they change at midnight and repeat through the year. */
const HERO_QUOTES = [
  ['Your whole life can change in one year.', 'Make this the one.'],
  ['Small steps every day', 'add up to big things.'],
  ['Progress, not perfection.', 'One thing at a time.'],
  ['Make today count.', 'Gently, but surely.'],
  ['Begin where you are.', 'Use what you have.'],
  ['Slow growth is still growth.', 'Keep going.'],
  ['Future you will thank you.', 'Start today.'],
];
const AFFIRMATIONS = [
  'Small progress is still progress.',
  'I am allowed to rest and begin again.',
  'Every day is a fresh start.',
  'I am building a life I love.',
  'Done is better than perfect.',
  'I do what I can, with what I have.',
  'I trust the process.',
  'My pace is the right pace.',
];
function dayIndex() {
  const now = new Date();
  return Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(now.getFullYear(), 0, 0)) / 86400000);
}
const pick = list => list[dayIndex() % list.length];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const ICON_SPARK = svg('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>');

function renderGreeting(dueNow) {
  const name = state.settings.name;
  $('#greeting-title').innerHTML = `Hello there${name ? ', ' + esc(name) : ''} <span class="heart" aria-hidden="true">♡</span>`;
  $('#greeting-line').textContent = `${greeting()} — here’s your day at a glance.`;
  const { current } = typeof streaks === 'function' ? streaks() : { current: 0 };
  const tags = [
    `${ICON_CAL}${esc(new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }))}`,
    `${ICON.check}${dueNow ? `${dueNow} to do today` : 'Nothing due today'}`,
  ];
  if (current) tags.push(`${ICON_SPARK}${plural(current, 'day')} streak`);
  $('#greeting-tags').innerHTML = tags.map(t => `<span class="tag">${t}</span>`).join('');
}

function renderHome() {
  const today = todayStr();
  const [quote, script] = pick(HERO_QUOTES);
  $('#hero-quote').textContent = quote;
  $('#hero-script').textContent = script;
  $('#affirmation').textContent = pick(AFFIRMATIONS);

  const { top, dueNow } = topThree();
  renderGreeting(dueNow);
  $('#top3').innerHTML = top.length
    ? top.map(taskRow).join('')
    : emptyRow('All clear for today', 'Add a task above, or plan ahead in Tasks.');

  const more = dueNow - top.filter(t => t.due && t.due <= today).length;
  const moreBtn = $('#top3-more');
  moreBtn.hidden = more <= 0;
  moreBtn.textContent = `+${more} more due today →`;

  const doneToday = state.activity[today] || 0;
  const total = doneToday + dueNow;
  $('#day-summary').textContent = total ? `${doneToday} of ${total} done` : '';
  $('#day-progress').hidden = total === 0;
  $('#day-progress > span').style.width = `${total ? Math.round((doneToday / total) * 100) : 0}%`;

  if (typeof renderHomeGoals === 'function') renderHomeGoals();
  if (typeof renderHomeCalendar === 'function') renderHomeCalendar();
}

views.home = {
  title: 'My Life Dashboard',
  subtitle: 'Be intentional. Be consistent. Be you.',
  render: renderHome, // the inline quick-add replaces the floating button here
};

inits.push(function initQuickAdd() {
  $('#quick-add').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('#quick-title');
    const title = input.value.trim();
    if (!title) { openTaskDialog(null, { due: todayStr() }); return; }
    state.tasks.push(newTask({ title: title.slice(0, 200), priority: 'medium', due: todayStr(), notes: '' }));
    input.value = '';
    commit();
    toast('Added for today');
  });
});

/* =========================================================
   Goals
   ========================================================= */
function goalProgress(g) {
  if (!g.milestones.length) return g.progress;
  return Math.round((g.milestones.filter(m => m.done).length / g.milestones.length) * 100);
}

/* On track = progress is no more than 10 points behind the share of time elapsed. */
function goalStatus(g) {
  const p = goalProgress(g);
  if (p >= 100) return { key: 'done', label: 'Complete' };
  if (!g.deadline) return { key: 'none', label: 'No deadline' };
  const today = todayStr();
  const start = toDateStr(new Date(g.createdAt));
  if (today > g.deadline) return { key: 'behind', label: 'Overdue', expected: 100 };
  const total = Math.max(1, daysBetween(start, g.deadline));
  const expected = Math.round(clamp(daysBetween(start, today) / total, 0, 1) * 100);
  return p >= expected - 10
    ? { key: 'ontrack', label: 'On track', expected }
    : { key: 'behind', label: 'Behind', expected };
}

function deadlineText(deadline) {
  if (!deadline) return '';
  const diff = daysBetween(todayStr(), deadline);
  if (diff < 0) return `${plural(-diff, 'day')} overdue`;
  if (diff === 0) return 'Due today';
  if (diff === 1) return 'Due tomorrow';
  const sameYear = deadline.slice(0, 4) === todayStr().slice(0, 4);
  const date = formatDate(deadline, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${date} · ${diff} days left`;
}

function sortedGoals() {
  return state.goals.slice().sort((a, b) => {
    const doneA = goalProgress(a) >= 100, doneB = goalProgress(b) >= 100;
    if (doneA !== doneB) return doneA ? 1 : -1;
    return compareDue({ due: a.deadline }, { due: b.deadline }) || a.createdAt - b.createdAt;
  });
}

function goalCard(g) {
  const p = goalProgress(g);
  const s = goalStatus(g);
  const body = g.milestones.length
    ? `<ul class="milestones">${g.milestones.map(m => `
        <li><label class="milestone">
          <input type="checkbox" data-action="toggle-milestone" data-mid="${esc(m.id)}" ${m.done ? 'checked' : ''}>
          <span>${esc(m.title)}</span>
        </label></li>`).join('')}</ul>`
    : `<div class="goal-steps">
        <button class="btn" type="button" data-action="goal-step" data-step="-10" aria-label="Decrease progress by 10%">−10%</button>
        <button class="btn" type="button" data-action="goal-step" data-step="10" aria-label="Increase progress by 10%">+10%</button>
      </div>`;
  return `
    <article class="card goal status-${s.key}" data-id="${esc(g.id)}">
      <div class="goal-head">
        <div>
          <h3 class="goal-title">${esc(g.title)}</h3>
          ${g.target ? `<p class="goal-target">Target: ${esc(g.target)}</p>` : ''}
        </div>
        <button class="icon-btn" type="button" data-action="edit-goal" aria-label="Edit goal: ${esc(g.title)}">${ICON.edit}</button>
      </div>
      <div class="progress" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><span style="width:${p}%"></span></div>
      <div class="goal-foot">
        <span class="goal-pct">${p}%</span>
        <span class="pill status-pill">${s.label}</span>
        <span class="subtle">${esc(deadlineText(g.deadline))}</span>
      </div>
      ${body}
    </article>`;
}

function renderGoals() {
  $('#goal-list').innerHTML = state.goals.length
    ? sortedGoals().map(goalCard).join('')
    : `<div class="card"><ul class="task-list">${emptyRow('No goals yet', 'Tap + to set your first goal. Break it into milestones to track progress automatically.')}</ul></div>`;
}

/* Small snapshot on the Home screen. */
function renderHomeGoals() {
  const active = sortedGoals().filter(g => goalProgress(g) < 100).slice(0, 3);
  $('#home-goals-card').hidden = active.length === 0;
  $('#home-goals').innerHTML = active.map(g => {
    const p = goalProgress(g);
    return `<li class="status-${goalStatus(g).key}">
      <button class="mini-goal" type="button" data-goto="goals">
        <span class="mini-goal-top"><span>${esc(g.title)}</span><span>${p}%</span></span>
        <span class="progress"><span style="width:${p}%"></span></span>
      </button></li>`;
  }).join('');
}

views.goals = {
  title: 'Goals',
  render: renderGoals,
  fab: { label: 'Add goal', run: () => openGoalDialog() },
};

const goalFor = el => state.goals.find(g => g.id === el.closest('[data-id]').dataset.id);

actions['toggle-milestone'] = el => {
  const g = goalFor(el);
  const m = g && g.milestones.find(x => x.id === el.dataset.mid);
  if (!m) return;
  const before = goalProgress(g);
  m.done = el.checked;
  commit();
  if (before < 100 && goalProgress(g) >= 100) toast(`Goal complete: ${g.title} 🎉`);
};

actions['goal-step'] = el => {
  const g = goalFor(el);
  if (!g) return;
  const before = g.progress;
  g.progress = clamp(g.progress + Number(el.dataset.step), 0, 100);
  if (g.progress === before) return;
  commit();
  if (g.progress >= 100) toast(`Goal complete: ${g.title} 🎉`);
};

actions['edit-goal'] = el => openGoalDialog(el.closest('[data-id]').dataset.id);

/* --- Goal editor --- */
function milestoneEditorRow(m) {
  return `<li class="ms-row" data-mid="${esc(m.id)}" data-done="${m.done ? '1' : ''}">
    <input class="input" type="text" maxlength="200" value="${esc(m.title)}" aria-label="Milestone" placeholder="Milestone">
    <button type="button" class="icon-btn" data-remove-ms aria-label="Remove milestone">${ICON.x}</button>
  </li>`;
}

function syncProgressField() {
  const hasMilestones = $$('#ms-editor .ms-row input').some(i => i.value.trim());
  const range = $('#goal-progress');
  range.disabled = hasMilestones;
  $('#goal-progress-hint').hidden = !hasMilestones;
  $('#goal-progress-out').textContent = hasMilestones ? 'auto' : `${range.value}%`;
}

function openGoalDialog(id) {
  const g = id ? state.goals.find(x => x.id === id) : null;
  const form = $('#goal-form');
  form.reset();
  form.dataset.id = g ? g.id : '';
  $('#goal-dialog-title').textContent = g ? 'Edit goal' : 'New goal';
  $('#goal-title').value = g ? g.title : '';
  $('#goal-target').value = g ? g.target : '';
  $('#goal-deadline').value = g ? g.deadline || '' : '';
  $('#goal-progress').value = g ? g.progress : 0;
  $('#ms-editor').innerHTML = g ? g.milestones.map(milestoneEditorRow).join('') : '';
  $('#goal-delete').hidden = !g;
  syncProgressField();
  openDialog($('#goal-dialog'));
  if (!g) setTimeout(() => $('#goal-title').focus(), 60);
}

function deleteGoal(id) {
  const index = state.goals.findIndex(g => g.id === id);
  if (index < 0) return;
  const [removed] = state.goals.splice(index, 1);
  commit();
  toast('Goal deleted', { label: 'Undo', run: () => { state.goals.splice(index, 0, removed); commit(); } });
}

inits.push(function initGoalEditor() {
  const form = $('#goal-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#goal-title').value.trim();
    if (!title) { $('#goal-title').focus(); return; }
    const milestones = $$('#ms-editor .ms-row')
      .map(row => ({ id: row.dataset.mid || uid(), title: $('input', row).value.trim().slice(0, 200), done: row.dataset.done === '1' }))
      .filter(m => m.title);
    const data = {
      title: title.slice(0, 200),
      target: $('#goal-target').value.trim().slice(0, 200),
      deadline: dateOrNull($('#goal-deadline').value),
      progress: clamp(Number($('#goal-progress').value) || 0, 0, 100),
      milestones,
    };
    const existing = form.dataset.id && state.goals.find(g => g.id === form.dataset.id);
    if (existing) Object.assign(existing, data);
    else state.goals.push({ id: uid(), ...data, createdAt: Date.now() });
    closeDialog($('#goal-dialog'));
    commit();
    toast(existing ? 'Goal updated' : 'Goal added');
  });
  $('#goal-delete').addEventListener('click', () => {
    const id = form.dataset.id;
    closeDialog($('#goal-dialog'));
    if (id) deleteGoal(id);
  });
  $('#ms-add').addEventListener('click', () => {
    $('#ms-editor').insertAdjacentHTML('beforeend', milestoneEditorRow({ id: '', title: '', done: false }));
    $('#ms-editor .ms-row:last-child input').focus();
    syncProgressField();
  });
  $('#ms-editor').addEventListener('click', e => {
    const btn = e.target.closest('[data-remove-ms]');
    if (!btn) return;
    btn.closest('.ms-row').remove();
    syncProgressField();
  });
  // Enter in a milestone field adds the next one instead of submitting.
  $('#ms-editor').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('#ms-add').click(); }
  });
  $('#ms-editor').addEventListener('input', syncProgressField);
  $('#goal-progress').addEventListener('input', syncProgressField);
});

/* =========================================================
   Week — completed tasks, goal health and streak
   ========================================================= */
function weekStart(day) {
  const d = parseDate(day);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // weeks start on Monday
  return toDateStr(d);
}

/* A streak is consecutive days with at least one completed task.
   Today not being done yet doesn't break it. */
function streaks() {
  const days = Object.keys(state.activity).filter(d => state.activity[d] > 0).sort();
  const has = new Set(days);
  const today = todayStr();
  let current = 0;
  let day = has.has(today) ? today : addDays(today, -1);
  while (has.has(day)) { current++; day = addDays(day, -1); }
  let best = 0, run = 0, prev = null;
  for (const d of days) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best, doneToday: has.has(today) };
}

function renderWeek() {
  const today = todayStr();
  const start = weekStart(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const counts = days.map(d => state.activity[d] || 0);
  const total = counts.reduce((a, b) => a + b, 0);
  const lastWeek = Array.from({ length: 7 }, (_, i) => state.activity[addDays(start, i - 7)] || 0).reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...counts);
  const { current, best, doneToday } = streaks();

  const active = state.goals.filter(g => goalProgress(g) < 100);
  const statuses = active.map(g => ({ g, s: goalStatus(g) }));
  const behind = statuses.filter(x => x.s.key === 'behind');
  const onTrack = statuses.length - behind.length;
  const completedGoals = state.goals.length - active.length;
  const openThisWeek = state.tasks.filter(t => !t.done && t.due && t.due <= days[6]).length;

  const delta = total - lastWeek;
  const deltaText = lastWeek || total
    ? `<span class="${delta >= 0 ? 'delta-up' : 'delta-down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}</span> vs last week`
    : 'Complete a task to get started';
  const streakText = current === 0
    ? 'Complete a task today to start one'
    : doneToday ? `Best: ${plural(best, 'day')}` : 'Finish a task today to keep it going';

  const bars = days.map((d, i) => {
    const cls = ['bar', counts[i] ? 'has' : '', d === today ? 'today' : '', d > today ? 'future' : ''].join(' ');
    const h = d > today ? 4 : Math.max(4, Math.round((counts[i] / max) * 100));
    const name = formatDate(d, { weekday: 'narrow' });
    return `<div class="${cls}" aria-label="${esc(formatDate(d, { weekday: 'long' }))}: ${plural(counts[i], 'task')}">
      <span class="bar-val">${counts[i] || ''}</span>
      <span class="bar-fill" style="height:${h}%"></span>
      <span class="bar-day">${esc(name)}</span>
    </div>`;
  }).join('');

  const behindList = behind.length
    ? `<ul class="behind-list">${behind.map(({ g, s }) => `<li><span>${esc(g.title)}</span><span>${goalProgress(g)}% · ${s.key === 'behind' && s.label === 'Overdue' ? 'overdue' : `aim ${s.expected}%`}</span></li>`).join('')}</ul>`
    : '';

  $('#week').innerHTML = `
    <p class="eyebrow">Week of ${esc(formatDate(start, { day: 'numeric', month: 'long' }))}</p>
    <div class="stat-grid">
      <div class="card">
        <h2>Completed</h2>
        <div class="stat-value">${total}</div>
        <div class="stat-label">${deltaText}</div>
      </div>
      <div class="card">
        <h2>Streak</h2>
        <div class="stat-value">${current} <small>${current === 1 ? 'day' : 'days'}</small></div>
        <div class="stat-label">${esc(streakText)}</div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Tasks done per day</h2><span class="subtle">${plural(openThisWeek, 'task')} left this week</span></div>
      <div class="bars">${bars}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Goals</h2>${completedGoals ? `<span class="subtle">${completedGoals} complete</span>` : ''}</div>
      ${active.length ? `
        <div class="goal-split">
          <div class="ok"><div class="num">${onTrack}</div><div class="lbl">On track</div></div>
          <div class="late"><div class="num">${behind.length}</div><div class="lbl">Behind</div></div>
        </div>${behindList}`
        : `<p class="subtle">No active goals. <button class="link-btn" type="button" data-goto="goals">Add one →</button></p>`}
    </div>`;
}

views.week = { title: 'This week', render: renderWeek };

/* =========================================================
   Settings — theme, export/import, reset
   ========================================================= */
function renderSettings() {
  const theme = document.documentElement.dataset.theme;
  $('#theme-switch').setAttribute('aria-checked', String(theme === 'dark'));
  $('#theme-note').innerHTML = state.settings.theme
    ? `Set manually · <button class="link-btn inline-link" type="button" id="theme-auto">use device setting</button>`
    : 'Following your device';
  const n = (state.tasks.length + state.goals.length);
  $('#storage-note').textContent = storageAvailable
    ? `Saved on this device only · ${plural(state.tasks.length, 'task')}, ${plural(state.goals.length, 'goal')}`
    : 'Storage is blocked in this browser — changes won’t be kept.';
  $('#reset-btn').disabled = n === 0 && !Object.keys(state.activity).length;
  if (document.activeElement !== $('#name-input')) $('#name-input').value = state.settings.name;
  if (typeof renderCalendarSettings === 'function') renderCalendarSettings();
}

views.settings = { title: 'Settings', render: renderSettings };

function exportData() {
  const payload = { app: 'focus', exportedAt: new Date().toISOString(), ...state };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `focus-backup-${todayStr()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Backup downloaded');
}

async function importData(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toast('That file is too large to be a Focus backup.'); return; }
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (err) {
    toast('Couldn’t read that file — is it a JSON backup?');
    return;
  }
  if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.tasks) && !Array.isArray(parsed.goals))) {
    toast('That file doesn’t look like a Focus backup.');
    return;
  }
  const next = normalizeState(parsed);
  const ok = confirm(`Replace your current data with this backup?\n\n${plural(next.tasks.length, 'task')} and ${plural(next.goals.length, 'goal')} will be imported. This can’t be undone.`);
  if (!ok) return;
  state = next;
  applyTheme();
  commit();
  toast('Backup imported');
}

inits.push(function initSettings() {
  $('#theme-switch').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    state.settings.theme = dark ? 'light' : 'dark';
    applyTheme();
    commit();
  });
  $('#theme-note').addEventListener('click', e => {
    if (!e.target.closest('#theme-auto')) return;
    state.settings.theme = null;
    applyTheme();
    commit();
  });
  $('#name-input').addEventListener('change', e => {
    state.settings.name = e.target.value.trim().slice(0, 40);
    saveState();
    toast(state.settings.name ? `Hello, ${state.settings.name} ♡` : 'Name cleared');
  });
  $('#export-btn').addEventListener('click', exportData);
  $('#import-file').addEventListener('change', async e => {
    await importData(e.target.files[0]);
    e.target.value = ''; // allow picking the same file again
  });
  $('#reset-btn').addEventListener('click', () => {
    if (!confirm('Erase all tasks, goals and history from this device? This can’t be undone.')) return;
    const theme = state.settings.theme;
    const clientId = state.calendar.clientId;
    state = defaultState();
    state.settings.theme = theme;
    state.calendar.clientId = clientId;
    commit();
    toast('All data erased');
  });
});

/* =========================================================
   Google Calendar — two-way sync in plain JS (no Google libraries)

   • Tasks with a due date ⇄ all-day events in your primary calendar.
     Each event carries the task id in a private extended property.
   • When both sides changed since the last sync, the newer change wins.
   • "✓ " at the start of an event title means the task is done.
   • An event deleted in Google stops syncing that task (the task is kept).
   • Your other events are cached for the Home screen (works offline).
   Sign-in uses Google's OAuth token flow; the token lives in
   localStorage under its own key (never exported) and expires in ~1 hour.
   ========================================================= */
const GCAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const GCAL_EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const TOKEN_KEY = 'focus.googleToken';
const OAUTH_STATE_KEY = 'focus.oauthState';
const DONE_MARK = '✓ ';
const ICON_CAL = svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>');

let calSyncing = false;
let calError = '';
let calSyncTimer = null;
let pendingOAuthResult = null;

const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

function getToken() {
  const raw = readStorage(TOKEN_KEY);
  if (!raw) return null;
  try {
    const t = JSON.parse(raw);
    return t && typeof t.token === 'string' && t.expiresAt > Date.now() + 60000 ? t.token : null;
  } catch (err) {
    return null;
  }
}
function saveToken(token, expiresIn) {
  writeStorage(TOKEN_KEY, JSON.stringify({ token, expiresAt: Date.now() + (Number(expiresIn) || 3600) * 1000 }));
}
const clearToken = () => removeStorage(TOKEN_KEY);
const calSetUp = () => Boolean(state.calendar.clientId);
const calWasConnected = () => calSetUp() && state.calendar.lastSync > 0;

/* ---------- Sign-in ---------- */
function connectGoogle() {
  const clientId = state.calendar.clientId;
  if (!clientId) { toast('Add your Google client ID first.'); return; }
  if (!window.isSecureContext) { toast('Google sign-in needs HTTPS (or localhost).'); return; }
  const nonce = uid();
  writeStorage(OAUTH_STATE_KEY, nonce);
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: GCAL_SCOPE,
    state: nonce,
    include_granted_scopes: 'true',
  });
  // Installed apps sign in in the same window; browsers use a popup.
  const standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  const popup = standalone ? null : window.open(url, 'focus-google-signin', 'width=480,height=640');
  if (!popup) location.assign(url);
}

/* Called first thing at boot. Google sends us back to this page with the token in the hash. */
function handleOAuthReturn() {
  const hash = location.hash.slice(1);
  if (!/(^|&)(access_token|error)=/.test(hash)) return null;
  const params = new URLSearchParams(hash);
  const expected = readStorage(OAUTH_STATE_KEY);
  removeStorage(OAUTH_STATE_KEY);
  history.replaceState(null, '', location.pathname + '#settings');
  let result;
  if (params.get('error')) result = { ok: false, error: params.get('error') };
  else if (!expected || params.get('state') !== expected) result = { ok: false, error: 'state_mismatch' };
  else { saveToken(params.get('access_token'), params.get('expires_in')); result = { ok: true }; }

  if (window.opener && window.opener !== window) {
    // We're the popup: tell the app (the token is already in shared storage) and close.
    try { window.opener.postMessage({ type: 'focus-oauth', ok: result.ok, error: result.error }, location.origin); } catch (err) { /* ignore */ }
    document.body.textContent = result.ok ? 'Connected — you can close this window.' : 'Sign-in failed — you can close this window.';
    window.close();
    return 'popup';
  }
  pendingOAuthResult = result;
  return 'redirect';
}

function onOAuthResult(result) {
  if (result.ok) {
    calError = '';
    toast('Connected to Google Calendar');
    syncCalendar({ interactive: true });
  } else {
    toast(result.error === 'access_denied' ? 'Calendar access wasn’t granted.' : 'Google sign-in failed — please try again.');
  }
  render();
}

function disconnectGoogle() {
  if (!confirm('Disconnect Google Calendar?\n\nEvents already created stay in your calendar.')) return;
  const token = getToken();
  clearToken();
  if (token) {
    fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'token=' + encodeURIComponent(token),
    }).catch(() => {});
  }
  for (const t of state.tasks) Object.assign(t, { calEventId: null, calRemoteUpdated: null, calLocalSynced: 0, calSync: true });
  Object.assign(state.calendar, { lastSync: 0, events: [], pendingDeletes: [] });
  calError = '';
  commit();
  toast('Google Calendar disconnected');
}

/* ---------- API ---------- */
class AuthError extends Error {}

async function gcal(path, { method = 'GET', query, body } = {}) {
  const token = getToken();
  if (!token) throw new AuthError('Not signed in');
  const url = new URL(GCAL_EVENTS + path);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { clearToken(); throw new AuthError('Sign-in expired'); }
  if (method === 'DELETE' && [204, 404, 410].includes(res.status)) return null;
  if (!res.ok) throw new Error(`Google Calendar replied ${res.status}`);
  return res.status === 204 ? null : res.json();
}

async function listAll(query) {
  const items = [];
  let pageToken = '';
  do {
    const page = await gcal('', { query: { ...query, ...(pageToken ? { pageToken } : {}) } });
    items.push(...(page.items || []));
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  return items;
}

/* ---------- Mapping ---------- */
function eventDate(ev) {
  if (!ev.start) return null;
  if (ev.start.date) return ev.start.date;
  return ev.start.dateTime ? toDateStr(new Date(ev.start.dateTime)) : null;
}

function plainText(html) {
  if (!html) return '';
  const withBreaks = String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n');
  return (new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent || '').trim();
}

function parseSummary(summary) {
  const s = (summary || '').trim();
  const done = s.startsWith('✓');
  return { done, title: done ? s.replace(/^✓\s*/, '') : s };
}

function taskToEvent(t, existing) {
  const body = {
    summary: (t.done ? DONE_MARK : '') + t.title,
    description: t.notes,
    transparency: 'transparent', // all-day tasks don't block your time
    extendedProperties: { private: { focusApp: '1', focusTaskId: t.id, focusPriority: t.priority } },
  };
  // Only send the date when it changed, so an event you made "timed" in Google stays timed.
  if (!existing || eventDate(existing) !== t.due) {
    body.start = { date: t.due };
    body.end = { date: addDays(t.due, 1) };
  }
  return body;
}

function markLinked(t, ev) {
  t.calEventId = ev.id;
  t.calRemoteUpdated = ev.updated;
  t.calLocalSynced = Date.now();
}
function unlink(t) {
  Object.assign(t, { calEventId: null, calRemoteUpdated: null, calLocalSynced: 0 });
}

function applyRemote(t, ev) {
  const { title, done } = parseSummary(ev.summary);
  if (title) t.title = title.slice(0, 200);
  const due = eventDate(ev);
  if (due) t.due = due;
  t.notes = plainText(ev.description).slice(0, 5000);
  if (done !== t.done) {
    if (done) { t.done = true; t.doneAt = todayStr(); bumpActivity(t.doneAt, 1); }
    else { if (t.doneAt) bumpActivity(t.doneAt, -1); t.done = false; t.doneAt = null; }
  }
}

/* ---------- Sync ---------- */
async function syncCalendar({ interactive = false } = {}) {
  if (calSyncing || !calSetUp()) return;
  if (!getToken()) { if (interactive) connectGoogle(); return; }
  if (!navigator.onLine) { if (interactive) toast('You’re offline — sync will run when you’re back online.'); return; }
  calSyncing = true;
  calError = '';
  render();
  const stats = { created: 0, updated: 0, pulled: 0, imported: 0, removed: 0 };
  try {
    // 1. Deletions made in the app.
    for (const id of state.calendar.pendingDeletes.slice()) {
      await gcal('/' + encodeURIComponent(id), { method: 'DELETE' });
      state.calendar.pendingDeletes = state.calendar.pendingDeletes.filter(x => x !== id);
      stats.removed++;
    }

    // 2. All events this app created (including ones deleted in Google).
    const remote = new Map();
    for (const ev of await listAll({ privateExtendedProperty: 'focusApp=1', showDeleted: 'true', maxResults: '2500' })) {
      const id = ev.extendedProperties && ev.extendedProperties.private && ev.extendedProperties.private.focusTaskId;
      if (id) remote.set(id, ev);
    }

    // 3. Walk the tasks.
    for (const t of state.tasks) {
      const ev = remote.get(t.id);
      remote.delete(t.id);
      const live = ev && ev.status !== 'cancelled';
      const wanted = Boolean(t.due) && t.calSync;

      if (!wanted) {
        if (live && t.calEventId) { await gcal('/' + encodeURIComponent(ev.id), { method: 'DELETE' }); stats.removed++; }
        if (t.calEventId) unlink(t);
        continue;
      }
      if (!live) {
        if (t.calEventId) { t.calSync = false; unlink(t); continue; } // deleted in Google: stop syncing, keep the task
        markLinked(t, await gcal('', { method: 'POST', body: taskToEvent(t) }));
        stats.created++;
        continue;
      }
      const remoteChanged = ev.updated !== t.calRemoteUpdated;
      const localChanged = t.updatedAt > t.calLocalSynced;
      if (remoteChanged && (!localChanged || Date.parse(ev.updated) >= t.updatedAt)) {
        applyRemote(t, ev);
        markLinked(t, ev);
        stats.pulled++;
      } else if (localChanged) {
        markLinked(t, await gcal('/' + encodeURIComponent(ev.id), { method: 'PATCH', body: taskToEvent(t, ev) }));
        stats.updated++;
      } else {
        markLinked(t, ev);
      }
    }

    // 4. Events for tasks this device doesn't have (e.g. added on another device).
    for (const [taskId, ev] of remote) {
      if (ev.status === 'cancelled' || !eventDate(ev)) continue;
      const { title, done } = parseSummary(ev.summary);
      const pri = ev.extendedProperties.private.focusPriority;
      const t = normalizeTask({
        id: taskId, title: title || '(No title)', priority: pri, due: eventDate(ev), notes: plainText(ev.description),
        done, doneAt: done ? eventDate(ev) : null, createdAt: Date.parse(ev.created) || Date.now(), updatedAt: Date.parse(ev.updated) || Date.now(),
      });
      if (!t) continue;
      markLinked(t, ev);
      state.tasks.push(t);
      stats.imported++;
    }

    // 5. Your other events, today and the coming week, for the Home screen.
    const start = parseDate(todayStr());
    const end = parseDate(addDays(todayStr(), 8));
    const upcoming = await gcal('', { query: { timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' } });
    state.calendar.events = (upcoming.items || [])
      .filter(ev => ev.status !== 'cancelled' && !(ev.extendedProperties && ev.extendedProperties.private && ev.extendedProperties.private.focusApp))
      .map(ev => ({
        id: ev.id,
        title: ev.summary || '(No title)',
        start: ev.start.dateTime || ev.start.date,
        end: (ev.end && (ev.end.dateTime || ev.end.date)) || '',
        allDay: Boolean(ev.start.date),
        link: typeof ev.htmlLink === 'string' && ev.htmlLink.startsWith('https://') ? ev.htmlLink : '',
      }));

    state.calendar.lastSync = Date.now();
    saveState();
    if (interactive) {
      const changes = stats.created + stats.updated + stats.pulled + stats.imported + stats.removed;
      toast(changes ? `Synced · ${plural(changes, 'change')}` : 'Calendar is up to date');
    }
  } catch (err) {
    saveState(); // keep whatever was linked before the error
    calError = err instanceof AuthError ? 'Google sign-in expired — reconnect to sync.' : `Sync failed (${err.message}). Will retry.`;
    console.warn('Calendar sync failed', err);
    if (interactive) toast(calError);
  } finally {
    calSyncing = false;
    render();
  }
}

/* Sync a few seconds after local changes, and when the app comes back into view. */
function scheduleCalendarSync(delay = 4000) {
  if (!calSetUp() || !getToken()) return;
  clearTimeout(calSyncTimer);
  calSyncTimer = setTimeout(() => syncCalendar(), delay);
}
function syncIfStale() {
  if (calSetUp() && getToken() && Date.now() - state.calendar.lastSync > 2 * 60 * 1000) syncCalendar();
}

/* ---------- Home: today's calendar ---------- */
function eventsOn(day) {
  return state.calendar.events.filter(e => {
    if (e.allDay) return e.start <= day && (e.end ? e.end > day : e.start === day);
    return toDateStr(new Date(e.start)) === day;
  });
}
const timeOf = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function timeAgo(ms) {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} h ago` : formatDate(toDateStr(new Date(ms)));
}

function eventRow(e, showDay) {
  const when = e.allDay ? 'All day' : timeOf(e.start);
  const day = showDay ? `${esc(relDay(e.allDay ? e.start : toDateStr(new Date(e.start))))} · ` : '';
  const inner = `<span class="event-time">${day}${esc(when)}</span><span class="event-title">${esc(e.title)}</span>`;
  return `<li>${e.link ? `<a class="event" href="${esc(e.link)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="event">${inner}</div>`}</li>`;
}

function renderHomeCalendar() {
  const card = $('#cal-card');
  card.hidden = !calWasConnected();
  if (card.hidden) return;
  const today = todayStr();
  const todays = eventsOn(today);
  let html = todays.map(e => eventRow(e, false)).join('');
  if (!todays.length) {
    const next = state.calendar.events.find(e => (e.allDay ? e.start : toDateStr(new Date(e.start))) > today);
    html = `<li class="subtle event-empty">Nothing else scheduled today.</li>${next ? eventRow(next, true) : ''}`;
  }
  $('#cal-events').innerHTML = html;
  const expired = !getToken();
  $('#cal-reconnect').hidden = !expired;
  $('#cal-card-note').textContent = calSyncing ? 'Syncing…' : expired ? 'Offline copy' : `Updated ${timeAgo(state.calendar.lastSync)}`;
}

/* ---------- Settings ---------- */
function renderCalendarSettings() {
  const input = $('#gcal-client');
  if (document.activeElement !== input) input.value = state.calendar.clientId;
  $('#gcal-redirect').textContent = redirectUri();
  const token = getToken();
  let title, status;
  if (!calSetUp()) { title = 'Not set up'; status = 'Paste your client ID above, then connect.'; }
  else if (token) {
    title = 'Connected';
    status = calSyncing ? 'Syncing…' : state.calendar.lastSync ? `Last synced ${timeAgo(state.calendar.lastSync)}` : 'Ready to sync';
  } else if (calWasConnected()) { title = 'Sign-in expired'; status = 'Google sign-ins last about an hour. Reconnect to sync.'; }
  else { title = 'Not connected'; status = 'Connect to start syncing.'; }
  $('#gcal-status-title').textContent = title;
  $('#gcal-status').textContent = calError ? `${status} · ${calError}` : status;
  $('#gcal-connect').hidden = Boolean(token);
  $('#gcal-connect').disabled = !calSetUp();
  $('#gcal-connect').textContent = calWasConnected() ? 'Reconnect' : 'Connect';
  $('#gcal-sync').hidden = !token;
  $('#gcal-sync').disabled = calSyncing;
  $('#gcal-disconnect-row').hidden = !(token || calWasConnected());
}

inits.push(function initCalendar() {
  $('#gcal-client').addEventListener('change', e => {
    const id = e.target.value.trim();
    if (id && !/\.apps\.googleusercontent\.com$/.test(id)) toast('That doesn’t look like a Google client ID (…apps.googleusercontent.com).');
    if (id !== state.calendar.clientId) {
      state.calendar.clientId = id;
      clearToken();
      commit();
    }
  });
  $('#gcal-connect').addEventListener('click', connectGoogle);
  $('#gcal-sync').addEventListener('click', () => syncCalendar({ interactive: true }));
  $('#gcal-disconnect').addEventListener('click', disconnectGoogle);
  $('#cal-reconnect').addEventListener('click', connectGoogle);

  window.addEventListener('message', e => {
    if (e.origin !== location.origin || !e.data || e.data.type !== 'focus-oauth') return;
    onOAuthResult(e.data);
  });
  window.addEventListener('storage', e => { if (e.key === TOKEN_KEY) render(); });
  window.addEventListener('online', syncIfStale);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncIfStale(); });

  if (pendingOAuthResult) setTimeout(() => onOAuthResult(pendingOAuthResult), 0);
  else setTimeout(syncIfStale, 500);
});

/* =========================================================
   PWA — service worker for offline use and installing
   ========================================================= */
inits.push(function initPwa() {
  // Service workers need HTTPS (or localhost); skip quietly elsewhere.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service worker registration failed', err));
    });
  }
  // Home-screen shortcut "Add task" opens straight into the editor.
  const params = new URLSearchParams(location.search);
  if (params.get('add') === 'task') {
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => openTaskDialog(), 0);
  }
});

/* =========================================================
   Boot
   ========================================================= */
function boot() {
  // Returning from Google sign-in? (handled before anything else is drawn)
  if (typeof handleOAuthReturn === 'function' && handleOAuthReturn() === 'popup') return;
  state = loadState();
  applyTheme();
  for (const init of inits) init();
  showView(location.hash.slice(1) || 'home');
}

document.addEventListener('DOMContentLoaded', boot);
