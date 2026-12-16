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

const GROCERY_SECTIONS = ['Produce', 'Meat & seafood', 'Dairy & eggs', 'Bakery', 'Pantry', 'Spices & oils', 'Frozen', 'Other'];

function defaultState() {
  return {
    version: 1, tasks: [], goals: [], activity: {}, settings: { theme: null, name: '', mantras: [], debtMonthly: 0, debtStrategy: 'avalanche' },
    buckets: [], // task buckets you create: { id, name, createdAt }
    habits: [], habitLog: {}, // habitLog: { 'YYYY-MM-DD': [habitId, …] }
    meals: {}, // { 'YYYY-MM-DD': { breakfast, lunch, dinner } }
    debts: [], // credit cards: { id, name, balance, startBalance, apr, minPayment, dueDay, createdAt }
    debtPayments: [], // { id, debtId, amount, date, createdAt }
    kidIdeas: [], // toddler activity ideas: { id, title, category, notes, link, fav, createdAt }
    kidPlans: [], // { id, title, date, done, createdAt }
    groceries: [], // { id, name, qty, section, from, done, createdAt }
    mealRecipes: {}, // { 'YYYY-MM-DD|slot': recipeId } — planned meals that came from a recipe
    recipes: [], // saved recipes: { id, source: 'mealdb' | 'mine', extId, title, category, area, image, ingredients: [{ name, measure }], steps, link, video, savedAt }
    birthdays: [], // { id, name, month 1-12, day, year | null, note, createdAt }
    books: [], // { id, title, author, pages, page, status: 'reading' | 'done', startedAt, finishedAt }
    appointments: [], // { id, title, date, start 'HH:MM' | '' (all day), end 'HH:MM' | '', location, notes, createdAt, updatedAt, cal… }
    // Google Calendar: events is an offline cache; the script link is stored separately (never exported).
    calendar: { lastSync: 0, events: [], pendingDeletes: [] },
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
    bucket: text(t.bucket, 64) || null,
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

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOrEmpty = v => (typeof v === 'string' && TIME_RE.test(v) ? v : '');

function normalizeAppt(a) {
  if (!a || typeof a !== 'object' || !DATE_RE.test(a.date)) return null;
  const title = text(a.title, 200).trim();
  if (!title) return null;
  const start = timeOrEmpty(a.start);
  const end = start ? timeOrEmpty(a.end) : '';
  return {
    id: text(a.id, 64) || uid(),
    title,
    date: a.date,
    start,
    end: end > start ? end : '',
    location: text(a.location, 300).trim(),
    notes: text(a.notes, 5000),
    createdAt: timeOr(a.createdAt, Date.now()),
    updatedAt: timeOr(a.updatedAt, timeOr(a.createdAt, Date.now())),
    // Google Calendar link (see the Calendar section)
    calEventId: text(a.calEventId, 1024) || null,
    calRemoteUpdated: text(a.calRemoteUpdated, 64) || null,
    calLocalSynced: timeOr(a.calLocalSynced, 0),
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
  if (Array.isArray(s.appointments)) out.appointments = s.appointments.map(normalizeAppt).filter(Boolean).slice(-2000);
  if (s.activity && typeof s.activity === 'object') {
    for (const [day, n] of Object.entries(s.activity)) {
      if (DATE_RE.test(day) && Number.isFinite(n) && n > 0) out.activity[day] = Math.floor(n);
    }
  }
  if (s.settings && (s.settings.theme === 'light' || s.settings.theme === 'dark')) {
    out.settings.theme = s.settings.theme;
  }
  if (s.settings) out.settings.name = text(s.settings.name, 40).trim();
  if (s.settings && s.settings.groceriesMoved) out.settings.groceriesMoved = true;
  if (s.settings) out.settings.kidName = text(s.settings.kidName, 40).trim();
  if (s.settings) {
    const m = Number(s.settings.debtMonthly);
    out.settings.debtMonthly = Number.isFinite(m) && m > 0 ? Math.min(m, 1e7) : 0;
    out.settings.debtStrategy = s.settings.debtStrategy === 'snowball' ? 'snowball' : 'avalanche';
  }
  if (s.settings && Array.isArray(s.settings.mantras)) {
    out.settings.mantras = s.settings.mantras.map(m => text(m, 200).trim()).filter(Boolean).slice(0, 100);
  }
  if (Array.isArray(s.recipes)) {
    const https = v => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v) ? v.slice(0, 500) : '');
    out.recipes = s.recipes
      .filter(r => r && typeof r === 'object' && text(r.title, 120).trim())
      .slice(0, 300)
      .map(r => ({
        id: text(r.id, 64) || uid(),
        source: ['mine', 'web'].includes(r.source) ? r.source : 'mealdb',
        site: text(r.site, 60),
        extId: text(r.extId, 32),
        title: text(r.title, 120).trim(),
        category: text(r.category, 40),
        area: text(r.area, 40),
        image: https(r.image),
        ingredients: (Array.isArray(r.ingredients) ? r.ingredients : [])
          .filter(i => i && text(i.name, 120).trim()).slice(0, 60)
          .map(i => ({ name: text(i.name, 120).trim(), measure: text(i.measure, 60).trim() })),
        steps: (Array.isArray(r.steps) ? r.steps : []).map(x => text(x, 1000).trim()).filter(Boolean).slice(0, 60),
        link: https(r.link),
        video: https(r.video),
        savedAt: timeOr(r.savedAt, Date.now()),
      }));
  }
  if (s.mealRecipes && typeof s.mealRecipes === 'object') {
    const ids = new Set(out.recipes.map(r => r.id));
    for (const [key, id] of Object.entries(s.mealRecipes)) {
      if (/^\d{4}-\d{2}-\d{2}\|(breakfast|lunch|dinner)$/.test(key) && ids.has(id)) out.mealRecipes[key] = id;
    }
  }
  if (Array.isArray(s.debts)) {
    const num = (v, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n * 100) / 100, max) : 0; };
    out.debts = s.debts
      .filter(d => d && typeof d === 'object' && text(d.name, 40).trim())
      .slice(0, 50)
      .map(d => {
        const balance = num(d.balance, 1e8);
        const due = Math.round(Number(d.dueDay));
        return {
          id: text(d.id, 64) || uid(),
          name: text(d.name, 40).trim(),
          balance,
          startBalance: Math.max(balance, num(d.startBalance, 1e8)),
          apr: num(d.apr, 100),
          minPayment: num(d.minPayment, 1e7),
          dueDay: due >= 1 && due <= 31 ? due : null,
          createdAt: timeOr(d.createdAt, Date.now()),
        };
      });
    if (Array.isArray(s.debtPayments)) {
      const ids = new Set(out.debts.map(d => d.id));
      out.debtPayments = s.debtPayments
        .filter(p => p && ids.has(p.debtId) && DATE_RE.test(p.date) && Number(p.amount) > 0)
        .slice(-2000)
        .map(p => ({ id: text(p.id, 64) || uid(), debtId: p.debtId, amount: Math.round(Number(p.amount) * 100) / 100, date: p.date, createdAt: timeOr(p.createdAt, Date.now()) }));
    }
  }
  if (Array.isArray(s.kidIdeas)) {
    const cats = ['outdoor', 'outings', 'crafts', 'sensory', 'learning', 'music', 'indoor', 'kitchen', 'holiday'];
    out.kidIdeas = s.kidIdeas
      .filter(i => i && typeof i === 'object' && text(i.title, 100).trim())
      .slice(0, 500)
      .map(i => ({
        id: text(i.id, 64) || uid(),
        title: text(i.title, 100).trim(),
        category: cats.includes(i.category) ? i.category : 'indoor',
        notes: text(i.notes, 300).trim(),
        link: typeof i.link === 'string' && /^https:\/\/[^\s"'<>]+$/.test(i.link) ? i.link.slice(0, 500) : '',
        fav: Boolean(i.fav),
        createdAt: timeOr(i.createdAt, Date.now()),
      }));
  }
  if (Array.isArray(s.kidPlans)) {
    out.kidPlans = s.kidPlans
      .filter(p => p && typeof p === 'object' && text(p.title, 100).trim() && DATE_RE.test(p.date))
      .slice(-1000)
      .map(p => ({ id: text(p.id, 64) || uid(), title: text(p.title, 100).trim(), date: p.date, done: Boolean(p.done), createdAt: timeOr(p.createdAt, Date.now()) }));
  }
  if (Array.isArray(s.groceries)) {
    out.groceries = s.groceries
      .filter(g => g && typeof g === 'object' && text(g.name, 120).trim())
      .slice(0, 500)
      .map(g => ({
        id: text(g.id, 64) || uid(),
        name: text(g.name, 120).trim(),
        qty: text(g.qty, 80).trim(),
        section: GROCERY_SECTIONS.includes(g.section) ? g.section : 'Other',
        from: text(g.from, 200),
        done: Boolean(g.done),
        createdAt: timeOr(g.createdAt, Date.now()),
      }));
  }
  if (Array.isArray(s.birthdays)) {
    out.birthdays = s.birthdays
      .filter(b => b && typeof b === 'object' && text(b.name, 60).trim())
      .map(b => {
        const month = clamp(Math.round(Number(b.month)) || 1, 1, 12);
        const year = Number.isInteger(b.year) && b.year >= 1900 && b.year <= 2100 ? b.year : null;
        return {
          id: text(b.id, 64) || uid(),
          name: text(b.name, 60).trim(),
          month,
          day: clamp(Math.round(Number(b.day)) || 1, 1, new Date(2000, month, 0).getDate()),
          year,
          note: text(b.note, 200).trim(),
          createdAt: timeOr(b.createdAt, Date.now()),
        };
      }).slice(0, 500);
  }
  if (Array.isArray(s.habits)) {
    out.habits = s.habits
      .filter(h => h && typeof h === 'object' && text(h.title, 100).trim())
      .map(h => ({
        id: text(h.id, 64) || uid(),
        title: text(h.title, 100).trim(),
        createdAt: timeOr(h.createdAt, Date.now()),
      }));
  }
  if (Array.isArray(s.buckets)) {
    out.buckets = s.buckets
      .filter(b => b && typeof b === 'object' && text(b.name, 40).trim())
      .slice(0, 30)
      .map(b => ({ id: text(b.id, 64) || uid(), name: text(b.name, 40).trim(), createdAt: timeOr(b.createdAt, Date.now()) }));
  }
  const bucketIds = new Set(out.buckets.map(b => b.id));
  for (const t of out.tasks) if (t.bucket && !bucketIds.has(t.bucket)) t.bucket = null;
  if (Array.isArray(s.books)) {
    out.books = s.books
      .filter(b => b && typeof b === 'object' && text(b.title, 200).trim())
      .slice(0, 500)
      .map(b => {
        const pages = clamp(Math.round(Number(b.pages) || 0), 0, 100000);
        return {
          id: text(b.id, 64) || uid(),
          title: text(b.title, 200).trim(),
          author: text(b.author, 120).trim(),
          pages,
          page: clamp(Math.round(Number(b.page) || 0), 0, pages || 100000),
          status: b.status === 'done' ? 'done' : 'reading',
          startedAt: dateOrNull(b.startedAt) || todayStr(),
          finishedAt: b.status === 'done' ? dateOrNull(b.finishedAt) || todayStr() : null,
        };
      });
  }
  if (s.meals && typeof s.meals === 'object') {
    for (const [day, m] of Object.entries(s.meals)) {
      if (!DATE_RE.test(day) || !m || typeof m !== 'object') continue;
      const clean = {};
      for (const slot of ['breakfast', 'lunch', 'dinner']) {
        const v = text(m[slot], 200).trim();
        if (v) clean[slot] = v;
      }
      if (Object.keys(clean).length) out.meals[day] = clean;
    }
  }
  if (s.habitLog && typeof s.habitLog === 'object') {
    for (const [day, ids] of Object.entries(s.habitLog)) {
      if (DATE_RE.test(day) && Array.isArray(ids)) {
        const clean = ids.filter(id => typeof id === 'string').slice(0, 100);
        if (clean.length) out.habitLog[day] = clean;
      }
    }
  }
  const c = s.calendar;
  if (c && typeof c === 'object') {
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
const homeCards = [];     // extra render functions for Home cards
const settingsCards = []; // extra render functions for Settings cards
let currentView = 'home';
let lastSwipeAt = 0;

function showView(name) {
  if (!views[name]) name = views.home ? 'home' : Object.keys(views)[0];
  currentView = name;
  for (const sec of $$('.view')) sec.hidden = sec.dataset.view !== name;
  for (const tab of $$('.tab')) {
    if (tab.dataset.goto === (views[name].tab || name)) tab.setAttribute('aria-current', 'page');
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

function filterTasks(filter, bucket = 'all') {
  const today = todayStr();
  const inBucket = t => bucket === 'all' || (bucket === 'none' ? !t.bucket : t.bucket === bucket);
  const open = state.tasks.filter(t => !t.done && inBucket(t));
  const done = state.tasks.filter(t => t.done && inBucket(t));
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

function taskRow(t, opts = {}) {
  const today = todayStr();
  const meta = [`<span class="pill pri-${t.priority}">${cap(t.priority)}</span>`];
  const bucket = opts.bucket && bucketById(t.bucket);
  if (bucket) meta.push(bucketTag(bucket));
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
  if (taskBucket !== 'all' && taskBucket !== 'none' && !bucketById(taskBucket)) taskBucket = 'all';
  const { open, done } = filterTasks(taskFilter, taskBucket);
  for (const btn of $$('#task-filter button')) {
    const f = btn.dataset.filter;
    btn.setAttribute('aria-pressed', String(f === taskFilter));
    const n = filterTasks(f, taskBucket).open.length;
    $('.count', btn).textContent = n ? String(n) : '';
  }
  renderBucketBar();
  const empties = {
    today: ['Nothing due today', 'Enjoy the calm, or tap + to add a task.'],
    upcoming: ['Nothing upcoming', 'Tasks with a future due date show up here.'],
    all: ['No open tasks', 'Tap + to add your first one.'],
  };
  const grouped = taskBucket === 'all' && state.buckets.length > 0;
  $('#task-list').innerHTML = !open.length
    ? emptyRow(...empties[taskFilter])
    : grouped ? groupedTaskRows(open) : open.map(t => taskRow(t)).join('');
  $('#done-section').hidden = done.length === 0;
  $('#done-count').textContent = String(done.length);
  $('#done-list').innerHTML = done.map(t => taskRow(t, { bucket: taskBucket === 'all' })).join('');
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
  const bucketDefault = currentView === 'tasks' && bucketById(taskBucket) ? taskBucket : null;
  setTaskBucketChoice(t ? t.bucket : 'bucket' in defaults ? defaults.bucket : bucketDefault);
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
      bucket: bucketById(form.dataset.bucket) ? form.dataset.bucket : null,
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
  $('#task-bucket-chips').addEventListener('click', e => {
    const chip = e.target.closest('[data-bucket]');
    if (chip) setTaskBucketChoice(chip.dataset.bucket || null);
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
   Buckets — your own groups for tasks (Work, Home, Errands…)
   ========================================================= */
let taskBucket = 'all'; // 'all', 'none' or a bucket id
const BUCKET_COLORS = ['#a9675b', '#6f7f5c', '#a37a3f', '#5f7f8b', '#8b6a4c', '#86709b', '#b0788f', '#7a8a6a'];

const bucketById = id => (id ? state.buckets.find(b => b.id === id) : null) || null;
const bucketColor = b => BUCKET_COLORS[Math.max(0, state.buckets.indexOf(b)) % BUCKET_COLORS.length];
const bucketDot = b => `<span class="bucket-dot" style="background:${b ? bucketColor(b) : 'var(--border)'}" aria-hidden="true"></span>`;
const bucketTag = b => `<span class="bucket-tag">${bucketDot(b)}${esc(b.name)}</span>`;

function renderBucketBar() {
  const bar = $('#bucket-bar');
  const open = state.tasks.filter(t => !t.done);
  const chip = (value, label, count, dot = '') =>
    `<button type="button" class="chip bucket-chip${taskBucket === value ? ' on' : ''}" data-bucket-filter="${esc(value)}" aria-pressed="${taskBucket === value}">${dot}${label}${count ? ` <span class="count">${count}</span>` : ''}</button>`;
  const chips = [];
  if (state.buckets.length) {
    chips.push(chip('all', 'All buckets', 0));
    for (const b of state.buckets) chips.push(chip(b.id, esc(b.name), open.filter(t => t.bucket === b.id).length, bucketDot(b)));
    const loose = open.filter(t => !t.bucket).length;
    if (loose || taskBucket === 'none') chips.push(chip('none', 'No bucket', loose, bucketDot(null)));
  }
  chips.push(`<button type="button" class="chip bucket-chip add" data-action="manage-buckets" data-new="1">+ ${state.buckets.length ? 'New' : 'New bucket'}</button>`);
  if (state.buckets.length) chips.push(`<button type="button" class="chip bucket-chip add" data-action="manage-buckets" aria-label="Edit buckets">Edit</button>`);
  bar.innerHTML = chips.join('');
}

/* "All buckets" view: tasks grouped under each bucket's heading. */
function groupedTaskRows(open) {
  const groups = state.buckets.map(b => ({ b, tasks: open.filter(t => t.bucket === b.id) }));
  groups.push({ b: null, tasks: open.filter(t => !t.bucket) });
  return groups.filter(g => g.tasks.length).map(g => `
    <li class="bucket-head">${bucketDot(g.b)}<span>${esc(g.b ? g.b.name : 'No bucket')}</span><span class="count">${g.tasks.length}</span></li>
    ${g.tasks.map(t => taskRow(t)).join('')}`).join('');
}

/* Task editor: pick a bucket. */
function setTaskBucketChoice(id) {
  const form = $('#task-form');
  form.dataset.bucket = bucketById(id) ? id : '';
  $('#task-bucket-field').hidden = state.buckets.length === 0;
  $('#task-bucket-chips').innerHTML = [{ id: '', name: 'None' }, ...state.buckets].map(b => {
    const on = (b.id || '') === form.dataset.bucket;
    return `<button type="button" class="chip${on ? ' on' : ''}" data-bucket="${esc(b.id)}" aria-pressed="${on}">${b.id ? bucketDot(b) : ''}${esc(b.name)}</button>`;
  }).join('');
}

/* --- Manage buckets sheet --- */
function bucketEditorRow(b) {
  return `<li class="ms-row" data-bid="${esc(b.id)}">
    ${bucketDot(b.id ? b : { id: '' })}
    <input class="input" type="text" maxlength="40" value="${esc(b.name)}" placeholder="e.g. Work, Home, Errands" aria-label="Bucket name">
    <button type="button" class="icon-btn" data-remove-bucket aria-label="Delete bucket">${ICON.x}</button>
  </li>`;
}

function openBucketDialog(addNew) {
  $('#bucket-editor').innerHTML = state.buckets.map(bucketEditorRow).join('');
  if (addNew || !state.buckets.length) $('#bucket-editor').insertAdjacentHTML('beforeend', bucketEditorRow({ id: '', name: '' }));
  openDialog($('#bucket-dialog'));
  if (addNew || !state.buckets.length) setTimeout(() => $('#bucket-editor .ms-row:last-child input').focus(), 60);
}

actions['manage-buckets'] = el => openBucketDialog(Boolean(el.dataset.new));

inits.push(function initBuckets() {
  $('#bucket-bar').addEventListener('click', e => {
    const chip = e.target.closest('[data-bucket-filter]');
    if (!chip) return;
    taskBucket = chip.dataset.bucketFilter;
    render();
  });
  $('#bucket-add').addEventListener('click', () => {
    $('#bucket-editor').insertAdjacentHTML('beforeend', bucketEditorRow({ id: '', name: '' }));
    $('#bucket-editor .ms-row:last-child input').focus();
  });
  $('#bucket-editor').addEventListener('click', e => {
    const btn = e.target.closest('[data-remove-bucket]');
    if (btn) btn.closest('.ms-row').remove();
  });
  $('#bucket-editor').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('#bucket-add').click(); }
  });
  $('#bucket-form').addEventListener('submit', e => {
    e.preventDefault();
    const rows = $$('#bucket-editor .ms-row').map(row => ({ id: row.dataset.bid, name: $('input', row).value.trim().slice(0, 40) }));
    const kept = new Set(rows.filter(r => r.id && r.name).map(r => r.id));
    const removed = state.buckets.filter(b => !kept.has(b.id));
    let moved = 0;
    for (const t of state.tasks) if (t.bucket && !kept.has(t.bucket)) { t.bucket = null; t.updatedAt = Date.now(); moved++; }
    state.buckets = rows.filter(r => r.name).slice(0, 30).map(r => {
      const existing = bucketById(r.id);
      return existing ? { ...existing, name: r.name } : { id: uid(), name: r.name, createdAt: Date.now() };
    });
    if (taskBucket !== 'all' && taskBucket !== 'none' && !bucketById(taskBucket)) taskBucket = 'all';
    closeDialog($('#bucket-dialog'));
    commit();
    toast(removed.length && moved ? `Buckets saved · ${plural(moved, 'task')} moved to No bucket` : 'Buckets saved');
  });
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
const HERO_QUOTES = [ // from "25 Mantras for a Grounded Life" — a different one each day
  ['I can build a life that feels peaceful, free, connected, inspired, and grounded—', 'one choice at a time.'],
  ['Make room for calm.', 'Peaceful'],
  ['Choose your own direction.', 'Free'],
  ['Be present, and stay connected to yourself.', 'Connected'],
  ['Make space for curiosity and possibility.', 'Inspired'],
  ['Return to what is steady and true.', 'Grounded'],
];
const AFFIRMATIONS = [ // "25 Mantras for a Grounded Life" — one a week, in order
  // Peaceful
  'I do not have to solve everything today; I can take the next gentle step.',
  'I can pause before I react. Calm is something I can practice.',
  'I am allowed to protect my peace without explaining every choice.',
  'Not everything that feels urgent is mine to carry.',
  'I can let a hard moment be a hard moment—not a hard life.',
  // Free
  'I am allowed to build a life that reflects what matters to me.',
  'I can choose what deserves my energy, and release what does not.',
  'I do not need permission to change direction.',
  'My worth is not measured by how much I accomplish.',
  'I can make room for joy without earning it first.',
  // Connected
  'Being present matters more than making every moment perfect.',
  'Small moments of attention create a meaningful life.',
  'I can love my family deeply while still making space for myself.',
  'I can ask for what I need with honesty and kindness.',
  'I deserve relationships where care, respect, and effort go both ways.',
  // Inspired
  'My ideas are worth exploring, even before I know exactly where they will lead.',
  'I can create meaningful work at a pace that supports my life.',
  'I bring curiosity, compassion, and skill to the work I do.',
  'Progress is built through small, consistent acts of courage.',
  'I am allowed to want more—and to define what “more” means for me.',
  // Grounded
  'I can trust myself to meet what comes, one step at a time.',
  'I do not need to prove that I am good enough; I already belong.',
  'I can hold boundaries and still have a soft heart.',
  'I return to what is true: my values, my people, and the life I am building.',
  'I am becoming—not behind, not failing, simply becoming.',
];
function dayIndex() {
  const now = new Date();
  return Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(now.getFullYear(), 0, 0)) / 86400000);
}
const pick = list => list[dayIndex() % list.length];

/* Your own mantras (Settings) take turns, a new one each Monday.
   With none written yet, the built-in affirmations are used. */
function currentMantra() {
  const list = state.settings.mantras.length ? state.settings.mantras : AFFIRMATIONS;
  const weeks = Math.floor(daysBetween('2024-01-01', weekStart(todayStr())) / 7); // 2024-01-01 was a Monday
  return list[((weeks % list.length) + list.length) % list.length];
}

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
  $('#affirmation').textContent = currentMantra();

  const { top, dueNow } = topThree();
  renderGreeting(dueNow);
  $('#top3').innerHTML = top.length
    ? top.map(t => taskRow(t, { bucket: true })).join('')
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
  for (const fn of homeCards) fn();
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
    ${typeof weekHabitsCard === 'function' ? weekHabitsCard(days, today) : ''}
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

views.week = { title: 'This week', render: renderWeek, tab: 'more' };

/* =========================================================
   Settings — theme, export/import, reset
   ========================================================= */
function renderSettings() {
  const theme = document.documentElement.dataset.theme;
  $('#theme-switch').setAttribute('aria-checked', String(theme === 'dark'));
  $('#theme-note').innerHTML = state.settings.theme
    ? `Set manually · <button class="link-btn inline-link" type="button" id="theme-auto">use device setting</button>`
    : 'Following your device';
  $('#storage-note').textContent = storageAvailable
    ? `Saved on this device only · ${plural(state.tasks.length, 'task')}, ${plural(state.goals.length, 'goal')}`
    : 'Storage is blocked in this browser — changes won’t be kept.';
  if (document.activeElement !== $('#name-input')) $('#name-input').value = state.settings.name;
  if (document.activeElement !== $('#kid-name-input')) $('#kid-name-input').value = state.settings.kidName || '';
  if (typeof renderCalendarSettings === 'function') renderCalendarSettings();
  for (const fn of settingsCards) fn();
}

views.settings = { title: 'Settings', render: renderSettings, tab: 'more' };

function exportData() {
  const payload = { app: 'focus', exportedAt: new Date().toISOString(), ...state, photos };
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
  if (file.size > 25 * 1024 * 1024) { toast('That file is too large to be a Focus backup.'); return; }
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
  if (parsed.photos) { photos = normalizePhotos(parsed.photos); savePhotos(); }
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
  $('#kid-name-input').addEventListener('change', e => {
    state.settings.kidName = e.target.value.trim().slice(0, 40);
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
    if (typeof disconnectCalendar === 'function') disconnectCalendar({ ask: false });
    state = defaultState();
    photos = normalizePhotos(null);
    savePhotos();
    state.settings.theme = theme;
    commit();
    toast('All data erased');
  });
});

/* =========================================================
   Habits — a simple daily check-off (e.g. vitamins, water, stretching)
   ========================================================= */
const isHabitDone = (id, day) => (state.habitLog[day] || []).includes(id);

function setHabitDone(id, day, done) {
  const list = (state.habitLog[day] || []).filter(x => x !== id);
  if (done) list.push(id);
  if (list.length) state.habitLog[day] = list;
  else delete state.habitLog[day];
  commit();
}

function habitStreak(id) {
  let day = todayStr();
  if (!isHabitDone(id, day)) day = addDays(day, -1);
  let n = 0;
  while (isHabitDone(id, day)) { n++; day = addDays(day, -1); }
  return n;
}

/* In the order they were added. */
function sortedHabits() {
  return state.habits.slice().sort((a, b) => a.createdAt - b.createdAt);
}

/* --- Home card --- */
function renderHomeHabits() {
  const today = todayStr();
  const habits = sortedHabits();
  const done = habits.filter(h => isHabitDone(h.id, today)).length;
  $('#habits-card-link').textContent = habits.length ? `${done} of ${habits.length} · Edit` : 'Add';
  if (!habits.length) {
    $('#habits-today').innerHTML = `<li class="empty"><strong>No habits yet</strong>Add habits you want to do every day, like taking vitamins or a morning walk.</li>`;
    return;
  }
  $('#habits-today').innerHTML = habits.map(h => {
    const isDone = isHabitDone(h.id, today);
    const streak = habitStreak(h.id);
    return `<li><button class="habit-row${isDone ? ' done' : ''}" type="button" data-action="toggle-habit" data-hid="${esc(h.id)}" data-day="${today}" aria-pressed="${isDone}">
      <span class="tick">${ICON.check}</span>
      <span class="habit-name">${esc(h.title)}</span>
      ${streak > 1 ? `<span class="habit-time">${streak} days</span>` : ''}
    </button></li>`;
  }).join('');
}
homeCards.push(renderHomeHabits);

/* --- Habits tab: this week's grid for each habit --- */
function renderHabits() {
  const today = todayStr();
  const start = weekStart(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  $('#habits-week').textContent = `Week of ${formatDate(start, { day: 'numeric', month: 'long' })} · tap a day to check it off`;
  const habits = sortedHabits();
  if (!habits.length) {
    $('#habit-list').innerHTML = `<div class="card"><ul class="task-list">${emptyRow('Build your daily rhythm', 'Tap + to add something you want to do every day — vitamins, water, stretching, early sleep…')}</ul></div>`;
    return;
  }
  $('#habit-list').innerHTML = habits.map(h => {
    const count = days.filter(d => isHabitDone(h.id, d)).length;
    const streak = habitStreak(h.id);
    const meta = [streak > 1 ? `${streak}-day streak` : streak === 1 ? 'Done today — keep it going' : 'Tap today to check it off'];
    const dots = days.map(d => {
      const isDone = isHabitDone(h.id, d);
      const label = `${formatDate(d, { weekday: 'long' })}: ${isDone ? 'done' : 'not done'}`;
      return `<button class="day-dot${isDone ? ' done' : ''}${d === today ? ' today' : ''}" type="button"
        data-action="toggle-habit" data-hid="${esc(h.id)}" data-day="${d}" aria-pressed="${isDone}" aria-label="${esc(label)}" ${d > today ? 'disabled' : ''}>
        <span class="tick">${ICON.check}</span>${esc(formatDate(d, { weekday: 'narrow' }))}</button>`;
    }).join('');
    return `<article class="card habit" data-id="${esc(h.id)}">
      <div class="habit-head">
        <div><h3 class="habit-title">${esc(h.title)}</h3><p class="subtle" style="margin:2px 0 0">${esc(meta.join(' · '))}</p></div>
        <button class="icon-btn" type="button" data-action="edit-habit" aria-label="Edit ${esc(h.title)}">${ICON.edit}</button>
      </div>
      <div class="habit-week">${dots}</div>
      <div class="habit-foot"><div class="progress" aria-hidden="true"><span style="width:${Math.round((count / 7) * 100)}%"></span></div><span>${count} of 7 days</span></div>
    </article>`;
  }).join('');
}

/* Summary for the Week tab. */
function weekHabitsCard(days, today) {
  if (!state.habits.length) return '';
  const elapsed = days.filter(d => d <= today);
  const rows = sortedHabits().map(h => {
    const n = elapsed.filter(d => isHabitDone(h.id, d)).length;
    return `<li><span>${esc(h.title)}</span><span>${n} of ${elapsed.length} days</span></li>`;
  }).join('');
  const total = state.habits.length * elapsed.length;
  const done = state.habits.reduce((sum, h) => sum + elapsed.filter(d => isHabitDone(h.id, d)).length, 0);
  return `<div class="card">
      <div class="card-head"><h2>Habits</h2><span class="subtle">${total ? Math.round((done / total) * 100) : 0}% so far</span></div>
      <ul class="behind-list">${rows}</ul>
    </div>`;
}

views.habits = {
  title: 'Habits',
  render: renderHabits,
  fab: { label: 'Add habit', run: () => openHabitDialog() },
};

actions['toggle-habit'] = el => {
  const { hid, day } = el.dataset;
  if (!state.habits.some(h => h.id === hid) || !DATE_RE.test(day) || day > todayStr()) return;
  setHabitDone(hid, day, !isHabitDone(hid, day));
};
actions['edit-habit'] = el => openHabitDialog(el.closest('[data-id]').dataset.id);

/* --- Habit editor --- */
function openHabitDialog(id) {
  const h = id ? state.habits.find(x => x.id === id) : null;
  const form = $('#habit-form');
  form.reset();
  form.dataset.id = h ? h.id : '';
  $('#habit-dialog-title').textContent = h ? 'Edit habit' : 'New habit';
  $('#habit-title').value = h ? h.title : '';
  $('#habit-delete').hidden = !h;
  openDialog($('#habit-dialog'));
  if (!h) setTimeout(() => $('#habit-title').focus(), 60);
}

inits.push(function initHabits() {
  const form = $('#habit-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#habit-title').value.trim().slice(0, 100);
    if (!title) { $('#habit-title').focus(); return; }
    const existing = form.dataset.id && state.habits.find(x => x.id === form.dataset.id);
    if (existing) existing.title = title;
    else state.habits.push({ id: uid(), title, createdAt: Date.now() });
    closeDialog($('#habit-dialog'));
    commit();
    toast(existing ? 'Habit updated' : 'Habit added');
  });
  $('#habit-delete').addEventListener('click', () => {
    const index = state.habits.findIndex(x => x.id === form.dataset.id);
    closeDialog($('#habit-dialog'));
    if (index < 0) return;
    const [removed] = state.habits.splice(index, 1);
    commit();
    toast('Habit deleted', { label: 'Undo', run: () => { state.habits.splice(index, 0, removed); commit(); } });
  });
});

/* =========================================================
   Birthdays — sorted by who's next; also shown in Home's schedule
   ========================================================= */
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString([], { month: 'long' }));

/* The date of b's birthday in a given year (29 Feb → 28 Feb in other years). */
function birthdayIn(b, year) {
  const last = new Date(year, b.month, 0).getDate();
  return toDateStr(new Date(year, b.month - 1, Math.min(b.day, last)));
}
function nextBirthday(b, today = todayStr()) {
  const year = parseDate(today).getFullYear();
  const thisYear = birthdayIn(b, year);
  return thisYear >= today ? thisYear : birthdayIn(b, year + 1);
}
const turning = (b, date) => (b.year ? parseDate(date).getFullYear() - b.year : null);
const birthdaysOn = day => state.birthdays.filter(b => birthdayIn(b, parseDate(day).getFullYear()) === day);

function birthdayLine(b, date) {
  const n = turning(b, date);
  return `${b.name}’s birthday${n > 0 ? ` (${n})` : ''}`;
}

function renderBirthdays() {
  const today = todayStr();
  if (!state.birthdays.length) {
    $('#birthday-list').innerHTML = `<div class="card"><ul class="task-list">${emptyRow('Never miss a birthday', 'Tap + to add family and friends. Upcoming birthdays also show in your schedule on Home.')}</ul></div>`;
    return;
  }
  const list = state.birthdays.map(b => ({ b, date: nextBirthday(b, today) })).sort((x, y) => x.date.localeCompare(y.date) || x.b.name.localeCompare(y.b.name));
  let month = '';
  let html = '';
  for (const { b, date } of list) {
    const d = parseDate(date);
    const label = `${MONTHS[d.getMonth()]}${d.getFullYear() !== parseDate(today).getFullYear() ? ` ${d.getFullYear()}` : ''}`;
    if (label !== month) { html += `${month ? '</ul></div>' : ''}<div class="card"><h2>${esc(label)}</h2><ul class="bday-list">`; month = label; }
    const days = daysBetween(today, date);
    const when = days === 0 ? 'Today! 🎂' : days === 1 ? 'Tomorrow' : `in ${days} days`;
    const n = turning(b, date);
    html += `<li><button type="button" class="bday${days === 0 ? ' today' : days <= 7 ? ' soon' : ''}" data-action="edit-birthday" data-id="${esc(b.id)}">
      <span class="bday-date"><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString([], { month: 'short' }))}</span></span>
      <span class="bday-main"><span class="bday-name">${esc(b.name)}</span>
        <span class="subtle">${esc([n > 0 ? `Turns ${n}` : '', b.note].filter(Boolean).join(' · '))}</span></span>
      <span class="bday-when">${esc(when)}</span>
    </button></li>`;
  }
  $('#birthday-list').innerHTML = html + '</ul></div>';
}

views.birthdays = {
  title: 'Birthdays',
  tab: 'more',
  render: renderBirthdays,
  fab: { label: 'Add birthday', run: () => openBirthdayDialog() },
};
actions['edit-birthday'] = el => openBirthdayDialog(el.dataset.id);

/* --- Birthday editor --- */
function openBirthdayDialog(id) {
  const b = id ? state.birthdays.find(x => x.id === id) : null;
  const form = $('#birthday-form');
  form.reset();
  form.dataset.id = b ? b.id : '';
  $('#birthday-dialog-title').textContent = b ? 'Edit birthday' : 'New birthday';
  $('#bday-name').value = b ? b.name : '';
  $('#bday-month').value = b ? String(b.month) : '';
  $('#bday-day').value = b ? String(b.day) : '';
  $('#bday-year').value = b && b.year ? String(b.year) : '';
  $('#bday-note').value = b ? b.note : '';
  $('#birthday-delete').hidden = !b;
  openDialog($('#birthday-dialog'));
  if (!b) setTimeout(() => $('#bday-name').focus(), 60);
}

inits.push(function initBirthdays() {
  $('#bday-month').innerHTML = '<option value="" disabled>Month</option>' + MONTHS.map((m, i) => `<option value="${i + 1}">${esc(m)}</option>`).join('');
  $('#bday-day').innerHTML = '<option value="" disabled>Day</option>' + Array.from({ length: 31 }, (_, i) => `<option>${i + 1}</option>`).join('');
  const form = $('#birthday-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#bday-name').value.trim().slice(0, 60);
    const month = Number($('#bday-month').value);
    const day = Number($('#bday-day').value);
    const yearText = $('#bday-year').value.trim();
    const year = yearText ? Number(yearText) : null;
    if (!name) { $('#bday-name').focus(); return; }
    if (!month || !day) { toast('Pick the month and day'); return; }
    if (day > new Date(2000, month, 0).getDate()) { toast(`${MONTHS[month - 1]} doesn’t have ${day} days`); return; }
    if (year !== null && !(Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear())) { toast('That year doesn’t look right — or leave it empty'); return; }
    const fields = { name, month, day, year, note: $('#bday-note').value.trim().slice(0, 200) };
    const existing = form.dataset.id && state.birthdays.find(x => x.id === form.dataset.id);
    if (existing) Object.assign(existing, fields);
    else state.birthdays.push({ id: uid(), ...fields, createdAt: Date.now() });
    closeDialog($('#birthday-dialog'));
    commit();
    toast(existing ? 'Birthday updated' : 'Birthday added 🎂');
  });
  $('#birthday-delete').addEventListener('click', () => {
    const index = state.birthdays.findIndex(x => x.id === form.dataset.id);
    closeDialog($('#birthday-dialog'));
    if (index < 0) return;
    const [removed] = state.birthdays.splice(index, 1);
    commit();
    toast('Birthday deleted', { label: 'Undo', run: () => { state.birthdays.splice(index, 0, removed); commit(); } });
  });
});

/* =========================================================
   Grocery list — grouped by store section; fill it from recipes
   or add items yourself. Separate from your to-dos.
   ========================================================= */
const SECTION_RULES = [ // first match wins, so the order matters
  ['Frozen', /\bfrozen\b/],
  ['Pantry', /\b(sun-?dried|broth|stock|canned|can of|tomato (paste|sauce)|marinara|salsa|peanut butter|almond butter|coconut milk|soy sauce|fish sauce|hot sauce|sriracha)\b/],
  ['Spices & oils', /\b(salt|black pepper|white pepper|peppercorns?|cayenne|red pepper flakes|chil(i|e) (powder|flakes)|cumin|paprika|turmeric|cinnamon|nutmeg|oregano|thyme|garam masala|curry powder|spices?|seasoning|bay leaf|bay leaves|oil|vinegar|vanilla|baking (soda|powder)|garlic powder|onion powder)\b/],
  ['Meat & seafood', /\b(chicken|beef|steak|pork|turkey|bacon|sausage|ham|lamb|salmon|shrimp|prawns?|fish|cod|halibut|tilapia|tuna|scallops?|chorizo|prosciutto|pancetta)\b/],
  ['Dairy & eggs', /\b(milk|butter|cheese|cheddar|parmesan|parmigiano|feta|ricotta|mozzarella|goat cheese|cream|yogh?urt|eggs?|ghee)\b/],
  ['Bakery', /\b(bread|buns?|tortillas?|pitas?|bagels?|rolls?|naan|baguette|croutons?|pie crusts?|puff pastry)\b/],
  ['Produce', /\b(lettuce|romaine|spinach|kale|arugula|greens|cabbage|tomato(es)?|onions?|shallots?|garlic|scallions?|leeks?|potato(es)?|sweet potato(es)?|carrots?|celery|peppers?|jalape(n|ñ)os?|cucumbers?|zucchini|squash|broccoli|cauliflower|mushrooms?|avocados?|lemons?|limes?|oranges?|apples?|bananas?|berries|strawberries|blueberries|peach(es)?|pears?|grapes|corn|peas|asparagus|beets?|ginger|cilantro|parsley|basil|dill|mint|rosemary|chives|herbs|fruit|edamame|brussels sprouts|green beans)\b/],
  ['Pantry', /\b(flour|sugar|rice|pasta|spaghetti|penne|orzo|noodles|quinoa|oats|beans|lentils|chickpeas|honey|maple|syrup|tahini|nuts|almonds|walnuts|pecans|cashews|peanuts|seeds|raisins|chocolate|cocoa|crackers|cereal|breadcrumbs|panko|cornstarch|yeast|mustard|mayo|mayonnaise|ketchup|jam)\b/],
];
const STAPLES = /^(salt|kosher salt|sea salt|black pepper|pepper|salt and pepper|water|ice|olive oil|extra virgin olive oil|vegetable oil|cooking spray)\b/i;

const sectionFor = name => (SECTION_RULES.find(([, re]) => re.test(name.toLowerCase())) || ['Other'])[0];
const groceryKey = name => name.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().replace(/(es|s)$/, '');

/* "1 1/2 lbs chicken breast" → { qty: '1 1/2 lbs', name: 'chicken breast' } */
const QTY_RE = /^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?|[½⅓⅔¼¾⅛]|a|an|one|two|three|four)(?:\s*(?:-|–|to)\s*(?:\d+\/\d+|\d+(?:\.\d+)?))?\s*(?:\([^)]*\)\s*)?(cups?|c\.|tablespoons?|tbsps?\.?|tbs\.?|teaspoons?|tsps?\.?|lbs?\.?|pounds?|oz\.?|ounces?|grams?|g|kg|ml|l|liters?|litres?|cloves?|cans?|jars?|packages?|pkgs?\.?|bunch(?:es)?|heads?|pinch(?:es)?|dash(?:es)?|slices?|sticks?|sprigs?|handfuls?|stalks?|pieces?|sheets?|fillets?|breasts?|bags?|boxes?|containers?)?\.?\s+(?:(?:large|medium|small|whole|heaping|scant)\s+)?(?:of\s+)?(.+)$/i;
/* Drop cooking notes: "garlic, minced" → "garlic"; "salt, to taste" → "salt". */
const groceryName = s => s.replace(/\s*\((?:optional|divided|for serving|about [^)]*)\)\s*/gi, ' ').split(/,\s*|\s+(?:to taste|for (?:serving|garnish)|plus more\b)/i)[0].replace(/\s+/g, ' ').trim() || s.trim();
function splitIngredient(line, measure = '') {
  const clean = line.replace(/\s+/g, ' ').trim();
  if (measure) return { qty: measure.trim().slice(0, 40), name: groceryName(clean).slice(0, 120) };
  const m = QTY_RE.exec(clean);
  if (!m) return { qty: '', name: groceryName(clean).slice(0, 120) };
  const qty = /^(a|an)$/i.test(m[1]) && !m[2] ? '' : clean.slice(0, clean.length - m[3].length).trim().replace(/\s+of$/i, '');
  return { qty: qty.slice(0, 40), name: groceryName(m[3]).slice(0, 120) };
}

/* "1 cup" + "1/2 cup" → "1 1/2 cups"; amounts in different units are kept side by side. */
const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };
function parseAmount(s) {
  const m = /^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?|[½⅓⅔¼¾⅛])\s*([a-z]*)\.?$/i.exec(s.trim());
  if (!m) return null;
  const n = m[1] in FRACTIONS ? FRACTIONS[m[1]] : m[1].split(/\s+/).reduce((sum, part) => {
    const [a, b] = part.split('/').map(Number);
    return sum + (b ? a / b : a);
  }, 0);
  return { n, unit: m[2].toLowerCase().replace(/(ch|sh|x|ss)es$/, '$1').replace(/(?<!s)s$/, '') };
}
function formatAmount(n, unit) {
  const whole = Math.floor(n + 1e-9);
  const rest = n - whole;
  const frac = [[0.125, '1/8'], [0.25, '1/4'], [1 / 3, '1/3'], [0.5, '1/2'], [2 / 3, '2/3'], [0.75, '3/4']].find(([v]) => Math.abs(v - rest) < 0.02);
  const num = rest < 0.02 ? String(whole) : frac ? `${whole ? whole + ' ' : ''}${frac[1]}` : String(Math.round(n * 100) / 100);
  if (!unit) return num;
  const plural = n <= 1 || /^(oz|g|kg|ml|l|tsp|tbsp|c)$/.test(unit) ? unit : /(ch|sh|x|ss)$/.test(unit) ? unit + 'es' : unit + 's';
  return `${num} ${plural}`;
}
function mergeQty(a, b) {
  if (!a) return b;
  if (!b) return a;
  const add = parseAmount(b);
  const parts = a.split(' + ');
  if (add) {
    for (let i = 0; i < parts.length; i++) {
      const have = parseAmount(parts[i]);
      if (have && have.unit === add.unit) { parts[i] = formatAmount(have.n + add.n, add.unit); return parts.join(' + '); }
    }
  }
  return [...parts, b].join(' + ');
}

/* Add an item, or add to the quantity of one already on the list. Returns 'added' | 'merged'. */
function putGrocery({ name, qty = '', section = '', from = '' }) {
  const key = groceryKey(name);
  const same = state.groceries.find(g => !g.done && groceryKey(g.name) === key);
  if (same) {
    if (qty) same.qty = mergeQty(same.qty, qty).slice(0, 80);
    if (from && !same.from.split(', ').includes(from)) same.from = (same.from ? `${same.from}, ${from}` : from).slice(0, 200);
    return 'merged';
  }
  name = name.charAt(0).toUpperCase() + name.slice(1);
  state.groceries.push({ id: uid(), name: name.slice(0, 120), qty: qty.slice(0, 80), section: section || sectionFor(name), from: from.slice(0, 200), done: false, createdAt: Date.now() });
  return 'added';
}

function groceryRow(g) {
  return `<li class="g-item${g.done ? ' done' : ''}">
    <button type="button" class="check" data-action="toggle-grocery" data-id="${esc(g.id)}" aria-pressed="${g.done}" aria-label="${g.done ? 'Put back on the list' : 'In the cart'}: ${esc(g.name)}"><span>${ICON.check}</span></button>
    <button type="button" class="g-main" data-action="edit-grocery" data-id="${esc(g.id)}">
      <span class="g-name">${esc(g.name)}${g.qty ? ` <span class="g-qty">${esc(g.qty)}</span>` : ''}</span>
      ${g.from ? `<span class="g-from">${esc(g.from)}</span>` : ''}
    </button></li>`;
}

function renderGroceries() {
  const open = state.groceries.filter(g => !g.done);
  const done = state.groceries.filter(g => g.done);
  $('#grocery-count').textContent = state.groceries.length ? `${plural(open.length, 'item')} to buy${done.length ? ` · ${done.length} in the cart` : ''}` : '';
  let html = '';
  if (!state.groceries.length) {
    html = `<div class="card"><ul class="task-list">${emptyRow('Your grocery list is empty', 'Add items above, or open a recipe and tap 🛒 Add to grocery list.')}</ul></div>`;
  }
  for (const section of GROCERY_SECTIONS) {
    const items = open.filter(g => g.section === section).sort((a, b) => a.name.localeCompare(b.name));
    if (items.length) html += `<div class="card"><h2>${esc(section)}</h2><ul class="g-list">${items.map(groceryRow).join('')}</ul></div>`;
  }
  if (done.length) {
    html += `<div class="card g-cart"><div class="card-head"><h2>In the cart</h2><button type="button" class="link-btn" data-action="clear-cart">Clear</button></div><ul class="g-list">${done.map(groceryRow).join('')}</ul></div>`;
  }
  $('#grocery-list').innerHTML = html;
  $('#grocery-tools').hidden = !state.groceries.length;
}

views.groceries = { title: 'Grocery list', render: renderGroceries, tab: 'recipes' };

/* Home card */
function renderHomeGroceries() {
  const open = state.groceries.filter(g => !g.done);
  $('#home-groceries-card').hidden = !open.length;
  if (!open.length) return;
  $('#home-groceries-count').textContent = `${open.length} to buy`;
  $('#home-groceries').textContent = open.slice(0, 6).map(g => g.name).join(' · ') + (open.length > 6 ? ` · +${open.length - 6} more` : '');
}
homeCards.push(renderHomeGroceries);

actions['toggle-grocery'] = el => {
  const g = state.groceries.find(x => x.id === el.dataset.id);
  if (!g) return;
  g.done = !g.done;
  commit();
};
actions['clear-cart'] = () => {
  const removed = state.groceries.filter(g => g.done);
  state.groceries = state.groceries.filter(g => !g.done);
  commit();
  toast(`Cleared ${plural(removed.length, 'item')}`, { label: 'Undo', run: () => { state.groceries.push(...removed); commit(); } });
};
actions['edit-grocery'] = el => openGroceryDialog(el.dataset.id);

function openGroceryDialog(id) {
  const g = state.groceries.find(x => x.id === id);
  if (!g) return;
  const form = $('#grocery-form');
  form.dataset.id = g.id;
  $('#grocery-name').value = g.name;
  $('#grocery-qty').value = g.qty;
  $('#grocery-section').value = g.section;
  $('#grocery-from').textContent = g.from ? `For ${g.from}` : '';
  openDialog($('#grocery-dialog'));
}

function groceryText() {
  const open = state.groceries.filter(g => !g.done);
  return GROCERY_SECTIONS.map(section => {
    const items = open.filter(g => g.section === section);
    return items.length ? `${section.toUpperCase()}\n${items.map(g => `☐ ${g.name}${g.qty ? ` (${g.qty})` : ''}`).join('\n')}` : '';
  }).filter(Boolean).join('\n\n');
}

/* --- From a recipe: choose which ingredients you need --- */
function openShopPicker() {
  const r = openRecipe;
  if (!r.ingredients.length) { toast('This recipe has no ingredients listed'); return; }
  $('#recipe-plan').hidden = true;
  $('#recipe-shop-list').innerHTML = r.ingredients.map((i, n) => {
    const { qty, name } = splitIngredient(i.name, i.measure);
    const onList = state.groceries.some(g => !g.done && groceryKey(g.name) === groceryKey(name));
    return `<li><label><input type="checkbox" data-n="${n}" ${STAPLES.test(name) ? '' : 'checked'}><span>${qty ? `<b>${esc(qty)}</b> ` : ''}${esc(name)}${onList ? ' <small>· already on list</small>' : ''}</span></label></li>`;
  }).join('');
  updateShopButton();
  $('#recipe-shop').hidden = false;
  $('#recipe-shop').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function updateShopButton() {
  const n = $$('#recipe-shop-list input:checked').length;
  $('#recipe-shop-add').textContent = n ? `Add ${plural(n, 'item')}` : 'Pick items';
  $('#recipe-shop-add').disabled = !n;
}
function addPickedToGroceries() {
  const r = openRecipe;
  const before = JSON.stringify(state.groceries);
  let added = 0, merged = 0;
  for (const box of $$('#recipe-shop-list input:checked')) {
    const i = r.ingredients[Number(box.dataset.n)];
    if (!i) continue;
    const { qty, name } = splitIngredient(i.name, i.measure);
    if (putGrocery({ name, qty, from: r.title }) === 'added') added++; else merged++;
  }
  commit();
  $('#recipe-shop').hidden = true;
  toast(`${plural(added + merged, 'item')} on your grocery list${merged ? ` (${merged} combined)` : ''}`, {
    label: 'Undo', run: () => { state.groceries = JSON.parse(before); commit(); },
  });
}

/* Older versions put ingredients into a "Groceries" task bucket: move those over once. */
function migrateGroceryTasks() {
  const bucket = state.buckets.find(b => b.name.toLowerCase() === 'groceries');
  if (!bucket || state.settings.groceriesMoved) return;
  for (const t of state.tasks.filter(x => x.bucket === bucket.id && !x.done)) {
    const m = /^(.*?)(?: \(([^)]*)\))?$/.exec(t.title);
    putGrocery({ name: m[1], qty: m[2] || '', from: (t.notes || '').replace(/^For /, '') });
  }
  state.tasks = state.tasks.filter(x => x.bucket !== bucket.id);
  state.buckets = state.buckets.filter(b => b.id !== bucket.id);
  state.settings.groceriesMoved = true;
  saveState();
}

inits.push(function initGroceries() {
  migrateGroceryTasks();
  $('#grocery-section').innerHTML = GROCERY_SECTIONS.map(s => `<option>${esc(s)}</option>`).join('');
  $('#grocery-add').addEventListener('submit', e => {
    e.preventDefault();
    const raw = $('#grocery-input').value.trim();
    if (!raw) return;
    let n = 0;
    for (const part of raw.split(/\s*[,\n]\s*/).filter(Boolean)) { // "milk, eggs, bread" adds three
      const { qty, name } = splitIngredient(part);
      putGrocery({ name, qty }); n++;
    }
    $('#grocery-input').value = '';
    commit();
    if (n > 1) toast(`Added ${n} items`);
  });
  $('#grocery-share').addEventListener('click', async () => {
    const text = groceryText();
    if (!text) { toast('Nothing left to buy'); return; }
    if (navigator.share) { try { await navigator.share({ title: 'Grocery list', text }); return; } catch (err) { if (err.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(text); toast('List copied — paste it into a text or note'); } catch { toast('Couldn’t copy the list on this device'); }
  });
  $('#grocery-clear-all').addEventListener('click', () => {
    if (!state.groceries.length || !confirm('Clear the whole grocery list?')) return;
    const before = state.groceries;
    state.groceries = [];
    commit();
    toast('List cleared', { label: 'Undo', run: () => { state.groceries = before; commit(); } });
  });
  const form = $('#grocery-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const g = state.groceries.find(x => x.id === form.dataset.id);
    const name = $('#grocery-name').value.trim().slice(0, 120);
    if (!g) { closeDialog($('#grocery-dialog')); return; }
    if (!name) { $('#grocery-name').focus(); return; }
    Object.assign(g, { name, qty: $('#grocery-qty').value.trim().slice(0, 80), section: $('#grocery-section').value });
    closeDialog($('#grocery-dialog'));
    commit();
  });
  $('#grocery-delete').addEventListener('click', () => {
    const index = state.groceries.findIndex(x => x.id === form.dataset.id);
    closeDialog($('#grocery-dialog'));
    if (index < 0) return;
    const [removed] = state.groceries.splice(index, 1);
    commit();
    toast('Item removed', { label: 'Undo', run: () => { state.groceries.splice(index, 0, removed); commit(); } });
  });
  $('#recipe-shop-list').addEventListener('change', updateShopButton);
  $('#recipe-shop-add').addEventListener('click', addPickedToGroceries);
});

/* =========================================================
   Toddler — activity ideas and a simple plan for the week
   ========================================================= */
const KID_CATEGORIES = [
  ['outdoor', '🌳', 'Outdoors'], ['outings', '🚗', 'Outings'], ['crafts', '🎨', 'Arts & crafts'], ['sensory', '🫧', 'Sensory play'],
  ['learning', '📚', 'Learning'], ['music', '🎵', 'Music & movement'], ['indoor', '🏠', 'Indoor play'], ['kitchen', '🧁', 'Kitchen helper'],
  ['holiday', '🎄', 'Holiday crafts'],
];
/* Holiday crafts are suggested from November to early January. */
const HOLIDAY_STARTERS = [ // for about age 3
  ['Decorate sugar cookies', 'holiday', 'Store-bought cookies or dough, frosting and sprinkles — the messier the better'],
  ['Paper chain countdown', 'holiday', 'Glue-stick strips of red and green paper; tear one off each day'],
  ['Paint your own wrapping paper', 'holiday', 'Stamp brown kraft paper with cookie cutters or halved apples dipped in paint'],
  ['Salt dough ornaments', 'holiday', 'She rolls and cuts shapes with cookie cutters; you bake. The dough is very salty — not for eating'],
  ['Handprint reindeer', 'holiday', 'Brown paint handprint (fingers are the antlers); she adds a red nose with a thumbprint'],
  ['Pipe-cleaner candy canes', 'holiday', 'Thread big red and white beads onto a pipe cleaner, then bend the top — supervise'],
  ['Paper snowflakes', 'holiday', 'You fold the paper; she snips little cuts with safety scissors'],
  ['Sticker Christmas tree', 'holiday', 'A big green paper triangle; she decorates it with stickers and draws a star'],
  ['Paper plate wreath', 'holiday', 'Tear green and red tissue paper and glue it onto a paper plate ring'],
  ['Cotton ball snowman', 'holiday', 'Glue cotton balls onto dark paper; she draws the face and scarf'],
  ['Sticky-paper snowflake window', 'holiday', 'Contact paper sticky side out on the window; she presses on tissue paper squares'],
  ['Painted pinecones', 'holiday', 'Paint and glitter glue on big pinecones; add a ribbon to hang them'],
  ['Make cards for family', 'holiday', 'She draws and adds stickers; she “signs” her name, you write the note'],
  ['Jingle bell shaker', 'holiday', 'Large bells sealed tight inside a plastic bottle — shake along to holiday songs'],
];
function seasonalStarters() {
  const d = new Date();
  const holidaySeason = d.getMonth() >= 10 || (d.getMonth() === 0 && d.getDate() <= 6);
  return holidaySeason ? [...HOLIDAY_STARTERS, ...KID_STARTERS] : KID_STARTERS;
}
const kidCat = id => KID_CATEGORIES.find(c => c[0] === id) || KID_CATEGORIES[6];
const KID_STARTERS = [ // ideas for about age 3
  ['Bubbles in the yard', 'outdoor', 'Let her blow them herself, then chase and pop'],
  ['Nature scavenger hunt', 'outdoor', 'Picture list: a leaf, a rock, a pinecone, something red'],
  ['Puddle jumping', 'outdoor', 'Rain boots on, after a rainy day'],
  ['Painting with water', 'outdoor', 'A brush and a cup of water on the sidewalk or fence'],
  ['Sidewalk chalk hopscotch', 'outdoor', 'Draw big squares; count as she hops'],
  ['Backyard obstacle course', 'outdoor', 'Crawl under, jump over, walk the line'],
  ['Plant seeds in a cup', 'outdoor', 'Beans or sunflowers; she waters them each day'],
  ['Playground visit', 'outings', 'Swings, slides, sandbox'],
  ['Library story time', 'outings', 'Check the library’s calendar; let her choose a book to borrow'],
  ['Visit a farm or petting zoo', 'outings', ''],
  ['Children’s museum', 'outings', 'Great for rainy days'],
  ['Finger painting', 'crafts', 'Washable paint, big paper, old T-shirt as a smock'],
  ['Color mixing', 'crafts', 'Give her just red, yellow and blue — what happens when they mix?'],
  ['Safety-scissor snipping', 'crafts', 'Strips of paper to snip into confetti; glue them onto a picture'],
  ['Glue-stick collage', 'crafts', 'Old magazines, fabric scraps and paper shapes'],
  ['Playdough and cookie cutters', 'sensory', 'Add a rolling pin and plastic knife'],
  ['Water play with cups and funnels', 'sensory', 'Pouring and scooping in a bin or the bath'],
  ['Wash the toy dishes', 'sensory', 'A bin of soapy water and plastic dishes'],
  ['Thread big pasta on a string', 'learning', 'Rigatoni on a shoelace makes a necklace — supervise'],
  ['Sort and count', 'learning', 'Sort toys or snacks by color, then count each pile'],
  ['Letter hunt', 'learning', 'Find the first letter of her name around the house'],
  ['Matching game', 'learning', 'A simple memory or picture-matching game'],
  ['Read and ask “what happens next?”', 'learning', ''],
  ['Dance party', 'music', 'Freeze dance when the music stops'],
  ['Pots-and-pans band', 'music', 'Wooden spoons as drumsticks'],
  ['Animal walks', 'music', 'Hop like a bunny, waddle like a duck, stomp like an elephant'],
  ['Blanket fort', 'indoor', 'Read a book inside with a flashlight'],
  ['Pretend play: shop or doctor', 'indoor', 'Play money and a toy register, or a teddy who needs a check-up'],
  ['Block city', 'indoor', 'Build roads and towers for her toy cars and animals'],
  ['Stir the muffin batter', 'kitchen', 'Let her measure, pour and stir; you handle the oven'],
  ['Make a fruit kebab snack', 'kitchen', 'Soft fruit on a blunt skewer or straw'],
];
let kidFilter = 'all';
let kidSuggestion = 0; // which idea "Idea for today" shows

const kidTitle = () => (state.settings.kidName ? `${state.settings.kidName}’s plans` : 'Toddler plans');
const kidPlansOn = day => state.kidPlans.filter(p => p.date === day);

/* Rainy, snowy or cold today → suggest indoor ideas. */
function badWeatherToday() {
  const w = typeof readWeather === 'function' ? readWeather() : null;
  if (!w || w.day !== todayStr()) return false;
  return w.rain >= 50 || w.code >= 51 || w.high < 40;
}

function kidPlanRow(p, showDay) {
  return `<li class="kid-plan${p.done ? ' done' : ''}">
    <button type="button" class="check" data-action="toggle-kid-plan" data-id="${esc(p.id)}" aria-pressed="${p.done}" aria-label="${p.done ? 'Not done' : 'Done'}: ${esc(p.title)}"><span>${ICON.check}</span></button>
    <span class="kid-plan-title">${showDay ? `<small>${esc(relDay(p.date))}</small>` : ''}${esc(p.title)}</span>
    <button type="button" class="icon-btn" data-action="remove-kid-plan" data-id="${esc(p.id)}" aria-label="Remove ${esc(p.title)} from the plan">${ICON.x}</button>
  </li>`;
}

function renderKid() {
  $('#view-title').textContent = kidTitle();
  const today = todayStr();

  // Today: what's planned, or an idea that suits the weather
  const todays = kidPlansOn(today);
  let todayHtml = todays.length ? `<ul class="kid-plans">${todays.map(p => kidPlanRow(p)).join('')}</ul>` : '';
  const pool = state.kidIdeas.length ? state.kidIdeas : seasonalStarters().map(([title, category, notes]) => ({ id: '', title, category, notes }));
  const indoorOnly = badWeatherToday();
  const fits = pool.filter(i => !indoorOnly || i.category !== 'outdoor');
  const pick = fits.length ? fits[(dayIndex() + kidSuggestion) % fits.length] : null;
  if (pick && !todays.length) {
    const [, emoji] = kidCat(pick.category);
    todayHtml += `<div class="kid-suggest">
      <span class="kid-emoji" aria-hidden="true">${emoji}</span>
      <div><span class="kid-suggest-label">${indoorOnly ? 'Rainy or cold today — an indoor idea' : 'Idea for today'}</span>
        <strong>${esc(pick.title)}</strong>${pick.notes ? `<span class="subtle">${esc(pick.notes)}</span>` : ''}</div>
    </div>
    <div class="kid-suggest-actions">
      <button type="button" class="btn btn-primary" data-action="plan-kid" data-title="${esc(pick.title)}" data-day="${today}">Do it today</button>
      <button type="button" class="btn" data-action="next-kid-idea">Another idea</button>
    </div>`;
  }
  $('#kid-today').innerHTML = todayHtml || `<p class="subtle" style="margin:0">Nothing planned yet.</p>`;

  // The rest of the week
  $('#kid-week').innerHTML = Array.from({ length: 6 }, (_, i) => addDays(today, i + 1)).map(day => {
    const plans = kidPlansOn(day);
    return `<li class="kid-day">
      <div class="kid-day-head"><span>${esc(formatDate(day, { weekday: 'long', day: 'numeric', month: 'short' }))}</span>
        <button type="button" class="link-btn" data-action="plan-kid" data-day="${day}" aria-label="Plan something for ${esc(formatDate(day, { weekday: 'long' }))}">+ Plan</button></div>
      ${plans.length ? `<ul class="kid-plans">${plans.map(p => kidPlanRow(p)).join('')}</ul>` : ''}
    </li>`;
  }).join('');

  // Ideas
  const chip = (value, label) => `<button type="button" class="chip bucket-chip${kidFilter === value ? ' on' : ''}" data-kid-filter="${value}" aria-pressed="${kidFilter === value}">${label}</button>`;
  const used = new Set(state.kidIdeas.map(i => i.category));
  $('#kid-filters').innerHTML = state.kidIdeas.length ? [chip('all', 'All'), chip('fav', '♥ Favorites'),
    ...KID_CATEGORIES.filter(([id]) => used.has(id)).map(([id, emoji, label]) => chip(id, `${emoji} ${esc(label)}`))].join('') : '';
  const ideas = state.kidIdeas.filter(i => kidFilter === 'all' || (kidFilter === 'fav' ? i.fav : i.category === kidFilter))
    .sort((a, b) => (b.fav - a.fav) || a.title.localeCompare(b.title));
  $('#kid-ideas').innerHTML = !state.kidIdeas.length
    ? `<li class="empty"><strong>Your idea bank is empty</strong>Tap + to add activities you want to try, or add some from “Need ideas?” below.</li>`
    : ideas.length ? ideas.map(i => {
      const [, emoji, label] = kidCat(i.category);
      return `<li class="kid-idea">
        <button type="button" class="kid-idea-main" data-action="edit-kid-idea" data-id="${esc(i.id)}">
          <span class="kid-emoji" aria-hidden="true">${emoji}</span>
          <span><span class="kid-idea-title">${esc(i.title)}</span><span class="subtle">${esc(i.notes || label)}</span></span>
        </button>
        <button type="button" class="icon-btn kid-fav${i.fav ? ' on' : ''}" data-action="fav-kid-idea" data-id="${esc(i.id)}" aria-pressed="${i.fav}" aria-label="Favorite">${i.fav ? '♥' : '♡'}</button>
        <button type="button" class="chip" data-action="plan-kid" data-title="${esc(i.title)}">Plan</button>
      </li>`;
    }).join('') : `<li class="empty">Nothing here yet.</li>`;

  // Starter ideas not yet in the bank
  const have = new Set(state.kidIdeas.map(i => i.title.toLowerCase()));
  const starters = seasonalStarters().filter(([title]) => !have.has(title.toLowerCase()));
  $('#kid-starters-wrap').hidden = !starters.length;
  const holidays = starters.some(([, c]) => c === 'holiday');
  $('#kid-starters-note').textContent = holidays ? '🎄 Holiday crafts and other simple activities to add' : 'Simple toddler activities to add';
  let lastGroup = '';
  $('#kid-starters').innerHTML = starters.map(([title, category, notes]) => {
    const group = !holidays ? '' : category === 'holiday' ? 'Holiday crafts' : 'Everyday ideas';
    const head = group && group !== lastGroup ? `<li class="bucket-head">${group}</li>` : '';
    lastGroup = group;
    return `${head}<li class="kid-idea">
      <span class="kid-emoji" aria-hidden="true">${kidCat(category)[1]}</span>
      <span class="kid-starter-text"><span class="kid-idea-title">${esc(title)}</span>${notes ? `<span class="subtle">${esc(notes)}</span>` : ''}</span>
      <button type="button" class="chip" data-action="add-kid-starter" data-title="${esc(title)}">+ Add</button>
    </li>`;
  }).join('');
}

views.kid = {
  title: 'Toddler plans',
  render: renderKid,
  fab: { label: 'Add an activity idea', run: () => openKidIdeaDialog() },
};

actions['toggle-kid-plan'] = el => { const p = state.kidPlans.find(x => x.id === el.dataset.id); if (p) { p.done = !p.done; commit(); } };
actions['remove-kid-plan'] = el => {
  const index = state.kidPlans.findIndex(x => x.id === el.dataset.id);
  if (index < 0) return;
  const [removed] = state.kidPlans.splice(index, 1);
  commit();
  toast('Removed from the plan', { label: 'Undo', run: () => { state.kidPlans.splice(index, 0, removed); commit(); } });
};
actions['next-kid-idea'] = () => { kidSuggestion++; renderKid(); };
actions['fav-kid-idea'] = el => { const i = state.kidIdeas.find(x => x.id === el.dataset.id); if (i) { i.fav = !i.fav; commit(); } };
actions['edit-kid-idea'] = el => openKidIdeaDialog(el.dataset.id);
actions['add-kid-starter'] = el => {
  const s = [...HOLIDAY_STARTERS, ...KID_STARTERS].find(([title]) => title === el.dataset.title);
  if (!s) return;
  state.kidIdeas.push({ id: uid(), title: s[0], category: s[1], notes: s[2], link: '', fav: false, createdAt: Date.now() });
  commit();
  toast('Added to your ideas');
};
actions['plan-kid'] = el => openKidPlanDialog(el.dataset.day || '', el.dataset.title || '');

function openKidIdeaDialog(id) {
  const i = id ? state.kidIdeas.find(x => x.id === id) : null;
  const form = $('#kid-idea-form');
  form.reset();
  form.dataset.id = i ? i.id : '';
  $('#kid-idea-dialog-title').textContent = i ? 'Edit idea' : 'New activity idea';
  $('#kid-idea-title').value = i ? i.title : '';
  $('#kid-idea-category').value = i ? i.category : 'indoor';
  $('#kid-idea-notes').value = i ? i.notes : '';
  $('#kid-idea-link').value = i ? i.link : '';
  $('#kid-idea-delete').hidden = !i;
  openDialog($('#kid-idea-dialog'));
  if (!i) setTimeout(() => $('#kid-idea-title').focus(), 60);
}

function openKidPlanDialog(day, title) {
  const today = todayStr();
  $('#kid-plan-day').innerHTML = Array.from({ length: 14 }, (_, n) => addDays(today, n))
    .map(d => `<option value="${d}">${esc(d === today ? `Today · ${formatDate(d, { weekday: 'long' })}` : d === addDays(today, 1) ? `Tomorrow · ${formatDate(d, { weekday: 'long' })}` : formatDate(d, { weekday: 'long', day: 'numeric', month: 'short' }))}</option>`).join('');
  $('#kid-plan-day').value = day || today;
  $('#kid-plan-title').value = title;
  $('#kid-plan-options').innerHTML = state.kidIdeas.map(i => `<option value="${esc(i.title)}"></option>`).join('');
  openDialog($('#kid-plan-dialog'));
  if (!title) setTimeout(() => $('#kid-plan-title').focus(), 60);
}

inits.push(function initKid() {
  $('#kid-idea-category').innerHTML = KID_CATEGORIES.map(([id, emoji, label]) => `<option value="${id}">${emoji} ${esc(label)}</option>`).join('');
  $('#kid-filters').addEventListener('click', e => {
    const chip = e.target.closest('[data-kid-filter]');
    if (chip) { kidFilter = chip.dataset.kidFilter; renderKid(); }
  });
  const ideaForm = $('#kid-idea-form');
  ideaForm.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#kid-idea-title').value.trim().slice(0, 100);
    if (!title) { $('#kid-idea-title').focus(); return; }
    const fields = { title, category: $('#kid-idea-category').value, notes: $('#kid-idea-notes').value.trim().slice(0, 300), link: httpsOrEmpty($('#kid-idea-link').value) };
    const existing = ideaForm.dataset.id && state.kidIdeas.find(x => x.id === ideaForm.dataset.id);
    if (existing) Object.assign(existing, fields);
    else state.kidIdeas.push({ id: uid(), ...fields, fav: false, createdAt: Date.now() });
    closeDialog($('#kid-idea-dialog'));
    commit();
    toast(existing ? 'Idea updated' : 'Idea added');
  });
  $('#kid-idea-delete').addEventListener('click', () => {
    const index = state.kidIdeas.findIndex(x => x.id === ideaForm.dataset.id);
    closeDialog($('#kid-idea-dialog'));
    if (index < 0) return;
    const [removed] = state.kidIdeas.splice(index, 1);
    commit();
    toast('Idea deleted', { label: 'Undo', run: () => { state.kidIdeas.splice(index, 0, removed); commit(); } });
  });
  $('#kid-plan-form').addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#kid-plan-title').value.trim().slice(0, 100);
    const date = $('#kid-plan-day').value;
    if (!title) { $('#kid-plan-title').focus(); return; }
    if (!DATE_RE.test(date)) return;
    state.kidPlans.push({ id: uid(), title, date, done: false, createdAt: Date.now() });
    closeDialog($('#kid-plan-dialog'));
    commit();
    toast(`Planned for ${relDay(date) === 'Today' || relDay(date) === 'Tomorrow' ? relDay(date).toLowerCase() : formatDate(date, { weekday: 'long' })}`);
  });
});

/* =========================================================
   More — the pages that don't fit in the tab bar
   ========================================================= */
views.more = {
  title: 'More',
  render() {
    const open = state.groceries.filter(g => !g.done).length;
    const next = state.birthdays.map(b => nextBirthday(b)).sort()[0];
    $('#more-groceries-note').textContent = open ? `${open} to buy` : '';
    const owed = openDebts().reduce((s, d) => s + d.balance, 0);
    $('#more-money-note').textContent = state.debts.length ? (owed ? `${money0(owed)} to go` : 'Debt-free 🎉') : 'Debt payoff plan';
    $('#more-birthdays-note').textContent = next ? `Next: ${relDay(next)}` : '';
  },
};

/* =========================================================
   Money — credit card payoff planner (avalanche or snowball).
   Everything stays on this device.
   ========================================================= */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const money = n => usd.format(Math.round(n * 100) / 100);
const money0 = n => usd0.format(Math.round(n));
const MAX_MONTHS = 600; // 50 years: treat as "never"

const openDebts = () => state.debts.filter(d => d.balance > 0.005);
const debtMonthly = () => state.settings.debtMonthly || openDebts().reduce((s, d) => s + d.minPayment, 0);

function monthLabel(offset) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return d.toLocaleDateString([], { month: 'short', year: 'numeric' });
}

/* Month by month: interest is added, every card gets its minimum, and
   whatever is left goes to the target card (then the next, and so on). */
function simulateDebts(debts, monthly, strategy) {
  const cards = debts.filter(d => d.balance > 0.005).map(d => ({ id: d.id, bal: d.balance, apr: d.apr, min: d.minPayment, paidMonth: null }));
  const order = () => cards.filter(c => c.bal > 0.005).sort((a, b) => strategy === 'snowball'
    ? a.bal - b.bal || b.apr - a.apr
    : b.apr - a.apr || a.bal - b.bal);
  let interest = 0;
  let firstMonth = null;
  for (let m = 0; m < MAX_MONTHS; m++) {
    const live = order();
    if (!live.length) return { months: m, interest, payoff: Object.fromEntries(cards.map(c => [c.id, c.paidMonth])), firstMonth };
    const pay = Object.fromEntries(cards.map(c => [c.id, 0]));
    for (const c of live) { const i = c.bal * c.apr / 100 / 12; c.bal += i; interest += i; }
    let left = monthly;
    for (const c of live) { const p = Math.min(c.min, c.bal, left); c.bal -= p; pay[c.id] += p; left -= p; }
    for (const c of order()) { if (left <= 0.005) break; const p = Math.min(c.bal, left); c.bal -= p; pay[c.id] += p; left -= p; }
    for (const c of cards) if (c.paidMonth === null && c.bal <= 0.005) { c.bal = 0; c.paidMonth = m; }
    if (m === 0) firstMonth = pay;
  }
  return { months: Infinity, interest, payoff: {}, firstMonth };
}

function renderMoney() {
  const debts = state.debts;
  const open = openDebts();
  const strategy = state.settings.debtStrategy;
  const monthly = debtMonthly();
  const minimums = open.reduce((s, d) => s + d.minPayment, 0);
  const total = open.reduce((s, d) => s + d.balance, 0);
  const start = debts.reduce((s, d) => s + d.startBalance, 0);
  const paid = Math.max(0, start - debts.reduce((s, d) => s + d.balance, 0));

  $('#money-empty').hidden = debts.length > 0;
  $('#money-main').hidden = debts.length === 0;
  if (!debts.length) return;

  const plan = simulateDebts(debts, monthly, strategy);
  const other = simulateDebts(debts, monthly, strategy === 'snowball' ? 'avalanche' : 'snowball');

  // Summary
  $('#debt-total').textContent = money0(total);
  $('#debt-paid').textContent = paid > 0 ? `${money0(paid)} paid off so far` : 'Log payments to see your progress';
  $('#debt-progress').style.width = `${start ? Math.min(100, (paid / start) * 100) : 0}%`;
  $('#debt-free').innerHTML = !open.length
    ? '🎉 <strong>Debt-free!</strong> Every card is paid off.'
    : plan.months === Infinity
      ? `⚠️ At ${money0(monthly)} a month the balances keep growing. Pay more than the interest to make progress.`
      : `Debt-free by <strong>${esc(monthLabel(plan.months - 1))}</strong> · ${plural(plan.months, 'month')} · about ${money0(plan.interest)} in interest`;

  // Monthly amount + strategy
  const input = $('#debt-monthly');
  if (document.activeElement !== input) input.value = state.settings.debtMonthly ? String(state.settings.debtMonthly) : '';
  input.placeholder = minimums ? String(Math.ceil(minimums)) : '';
  $('#debt-monthly-note').textContent = !open.length ? ''
    : monthly < minimums - 0.005 ? `⚠️ That’s less than your minimums (${money(minimums)}). Late fees and penalty interest can follow.`
    : state.settings.debtMonthly ? `Minimums add up to ${money(minimums)}; the extra ${money(monthly - minimums)} goes to your target card.`
    : `Using your minimums (${money(minimums)}). Enter more to pay off faster.`;
  for (const b of $$('#debt-strategy button')) b.setAttribute('aria-pressed', String(b.dataset.strategy === strategy));
  $('#debt-strategy-note').textContent = strategy === 'snowball'
    ? 'Snowball: smallest balance first — quick wins that keep you motivated.'
    : 'Avalanche: highest interest rate first — saves the most money.';
  let compare = '';
  if (open.length > 1 && plan.months !== Infinity && other.months !== Infinity) {
    const diff = other.interest - plan.interest;
    const monthsDiff = other.months - plan.months;
    compare = Math.abs(diff) < 5 && monthsDiff === 0 ? 'Both strategies come out about the same for your cards.'
      : diff > 0 ? `This saves about ${money0(diff)} compared with ${strategy === 'snowball' ? 'avalanche' : 'snowball'}${monthsDiff > 0 ? ` and finishes ${plural(monthsDiff, 'month')} sooner` : ''}.`
      : `${strategy === 'snowball' ? 'Avalanche' : 'Snowball'} would save about ${money0(-diff)} more in interest${monthsDiff < 0 ? ` and finish ${plural(-monthsDiff, 'month')} sooner` : ''}.`;
  }
  $('#debt-compare').textContent = compare;
  if (open.some(d => !d.apr)) $('#debt-compare').textContent += `${compare ? ' ' : ''}Add each card’s APR for an accurate plan.`;

  // This month's plan
  const ordered = open.slice().sort((a, b) => (plan.payoff[a.id] ?? 1e9) - (plan.payoff[b.id] ?? 1e9) || (plan.firstMonth?.[b.id] || 0) - (plan.firstMonth?.[a.id] || 0));
  const target = ordered.find(d => (plan.firstMonth?.[d.id] || 0) > d.minPayment + 0.005) || ordered[0];
  $('#debt-plan').innerHTML = open.length ? ordered.map(d => {
    const amount = plan.firstMonth ? plan.firstMonth[d.id] || 0 : d.minPayment;
    const paidThisMonth = state.debtPayments.filter(p => p.debtId === d.id && p.date.slice(0, 7) === todayStr().slice(0, 7)).reduce((s, p) => s + p.amount, 0);
    return `<li class="debt-plan-row${d === target ? ' target' : ''}">
      <span class="debt-plan-name">${esc(d.name)}${d === target ? ' <span class="pill">Focus here</span>' : ''}
        <small>${d.dueDay ? `Due on the ${ordinal(d.dueDay)}` : ''}${paidThisMonth ? `${d.dueDay ? ' · ' : ''}${money(paidThisMonth)} paid this month ✓` : ''}</small></span>
      <strong>${money(amount)}</strong>
    </li>`;
  }).join('') : '';
  $('#debt-plan-card').hidden = !open.length;

  // Cards
  const row = d => {
    const pct = d.startBalance ? Math.min(100, ((d.startBalance - d.balance) / d.startBalance) * 100) : 0;
    const when = d.balance <= 0.005 ? 'Paid off 🎉' : plan.payoff[d.id] != null ? `Paid off by ${monthLabel(plan.payoff[d.id])}` : '';
    return `<li class="debt">
      <div class="debt-head"><span class="debt-name">${esc(d.name)}</span><span class="debt-bal">${money(d.balance)}</span></div>
      <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <div class="debt-meta subtle">${esc([d.apr ? `${d.apr}% APR` : 'APR not set', d.minPayment ? `min ${money(d.minPayment)}` : '', when].filter(Boolean).join(' · '))}</div>
      <div class="debt-actions">
        ${d.balance > 0.005 ? `<button type="button" class="chip" data-action="log-debt-payment" data-id="${esc(d.id)}">Log payment</button>` : ''}
        <button type="button" class="chip" data-action="edit-debt" data-id="${esc(d.id)}">Edit</button>
      </div>
    </li>`;
  };
  $('#debt-list').innerHTML = debts.slice().sort((a, b) => (a.balance <= 0.005) - (b.balance <= 0.005) || b.balance - a.balance).map(row).join('');

  // What if you paid more?
  const ifs = open.length && plan.months !== Infinity ? [50, 100, 200].map(extra => {
    const r = simulateDebts(debts, monthly + extra, strategy);
    const sooner = plan.months - r.months;
    return sooner > 0 || plan.interest - r.interest >= 1
      ? `<li><span>+${money0(extra)} a month</span><span>${sooner > 0 ? `${plural(sooner, 'month')} sooner` : 'same month'} · save ${money0(plan.interest - r.interest)}</span></li>` : '';
  }).join('') : '';
  $('#debt-whatif').innerHTML = ifs;
  $('#debt-whatif-card').hidden = !ifs;

  // Recent payments
  const recent = state.debtPayments.slice().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 8);
  $('#debt-history').innerHTML = recent.map(p => {
    const d = state.debts.find(x => x.id === p.debtId);
    return `<li><span>${esc(formatDate(p.date))} · ${esc(d ? d.name : 'Deleted card')}</span><span>${money(p.amount)}</span></li>`;
  }).join('');
  $('#debt-history-card').hidden = !recent.length;
}

const ordinal = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');

views.money = {
  title: 'Money',
  tab: 'more',
  render: renderMoney,
  fab: { label: 'Add a credit card', run: () => openDebtDialog() },
};

/* Home: a small debt card, and payment due dates in the schedule. */
function renderHomeMoney() {
  const open = openDebts();
  $('#home-debt-card').hidden = !state.debts.length;
  if (!state.debts.length) return;
  const start = state.debts.reduce((s, d) => s + d.startBalance, 0);
  const paid = Math.max(0, start - state.debts.reduce((s, d) => s + d.balance, 0));
  const plan = simulateDebts(state.debts, debtMonthly(), state.settings.debtStrategy);
  $('#home-debt-total').textContent = open.length ? `${money0(open.reduce((s, d) => s + d.balance, 0))} to go` : 'Debt-free! 🎉';
  $('#home-debt-progress').style.width = `${start ? Math.min(100, (paid / start) * 100) : 0}%`;
  $('#home-debt-note').textContent = !open.length ? '' : `${paid > 0 ? `${money0(paid)} paid off · ` : ''}${plan.months !== Infinity ? `debt-free by ${monthLabel(plan.months - 1)}` : 'pay more than the interest to make progress'}`;
}
homeCards.push(renderHomeMoney);

function debtsDueOn(day) {
  const d = parseDate(day);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return openDebts().filter(x => x.dueDay && Math.min(x.dueDay, last) === d.getDate());
}

/* --- Card editor --- */
function openDebtDialog(id) {
  const d = id ? state.debts.find(x => x.id === id) : null;
  const form = $('#debt-form');
  form.reset();
  form.dataset.id = d ? d.id : '';
  $('#debt-dialog-title').textContent = d ? 'Edit card' : 'Add a credit card';
  $('#debt-name').value = d ? d.name : '';
  $('#debt-balance').value = d ? String(Math.round(d.balance * 100) / 100) : '';
  $('#debt-apr').value = d && d.apr ? String(d.apr) : '';
  $('#debt-min').value = d && d.minPayment ? String(d.minPayment) : '';
  $('#debt-due').value = d && d.dueDay ? String(d.dueDay) : '';
  $('#debt-delete').hidden = !d;
  openDialog($('#debt-dialog'));
  if (!d) setTimeout(() => $('#debt-name').focus(), 60);
}

function openPaymentDialog(id) {
  const d = state.debts.find(x => x.id === id);
  if (!d) return;
  const plan = simulateDebts(state.debts, debtMonthly(), state.settings.debtStrategy);
  const form = $('#payment-form');
  form.reset();
  form.dataset.id = d.id;
  $('#payment-dialog-title').textContent = `Payment · ${d.name}`;
  $('#payment-amount').value = String(Math.round((plan.firstMonth?.[d.id] || d.minPayment || 0) * 100) / 100 || '');
  $('#payment-date').value = todayStr();
  $('#payment-note').textContent = `Balance now ${money(d.balance)}`;
  openDialog($('#payment-dialog'));
}

actions['add-debt'] = () => openDebtDialog();
actions['edit-debt'] = el => openDebtDialog(el.dataset.id);
actions['log-debt-payment'] = el => openPaymentDialog(el.dataset.id);

const amountIn = sel => {
  const n = Number(String($(sel).value).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
};

inits.push(function initMoney() {
  $('#debt-strategy').addEventListener('click', e => {
    const b = e.target.closest('[data-strategy]');
    if (!b) return;
    state.settings.debtStrategy = b.dataset.strategy;
    commit();
  });
  $('#debt-monthly').addEventListener('change', e => {
    const n = amountIn('#debt-monthly');
    state.settings.debtMonthly = Number.isFinite(n) && n > 0 ? Math.min(n, 1e7) : 0;
    commit();
  });
  const form = $('#debt-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#debt-name').value.trim().slice(0, 40);
    const balance = amountIn('#debt-balance');
    const apr = $('#debt-apr').value.trim() ? amountIn('#debt-apr') : 0;
    const minPayment = $('#debt-min').value.trim() ? amountIn('#debt-min') : 0;
    const dueDay = Number($('#debt-due').value) || null;
    if (!name) { $('#debt-name').focus(); return; }
    if (!Number.isFinite(balance)) { toast('Enter the balance as a number, like 2450.75'); return; }
    if (!Number.isFinite(apr) || apr > 100) { toast('Enter the APR as a percent, like 24.99'); return; }
    if (!Number.isFinite(minPayment)) { toast('Enter the minimum payment as a number'); return; }
    if (dueDay !== null && !(dueDay >= 1 && dueDay <= 31)) { toast('Due day should be 1–31'); return; }
    const existing = form.dataset.id && state.debts.find(x => x.id === form.dataset.id);
    if (existing) {
      // A higher balance (new charges) raises the starting point so progress stays honest.
      if (balance > existing.balance) existing.startBalance += balance - existing.balance;
      Object.assign(existing, { name, balance, apr, minPayment, dueDay });
    } else {
      state.debts.push({ id: uid(), name, balance, startBalance: balance, apr, minPayment, dueDay, createdAt: Date.now() });
    }
    closeDialog($('#debt-dialog'));
    commit();
    toast(existing ? 'Card updated' : 'Card added');
  });
  $('#debt-delete').addEventListener('click', () => {
    const index = state.debts.findIndex(x => x.id === form.dataset.id);
    closeDialog($('#debt-dialog'));
    if (index < 0) return;
    const [removed] = state.debts.splice(index, 1);
    commit();
    toast('Card removed', { label: 'Undo', run: () => { state.debts.splice(index, 0, removed); commit(); } });
  });
  const pform = $('#payment-form');
  pform.addEventListener('submit', e => {
    e.preventDefault();
    const d = state.debts.find(x => x.id === pform.dataset.id);
    const amount = amountIn('#payment-amount');
    const date = $('#payment-date').value;
    if (!d) { closeDialog($('#payment-dialog')); return; }
    if (!(amount > 0)) { toast('Enter how much you paid'); return; }
    if (!DATE_RE.test(date)) { toast('Pick the payment date'); return; }
    const before = d.balance;
    const p = { id: uid(), debtId: d.id, amount, date, createdAt: Date.now() };
    d.balance = Math.max(0, Math.round((d.balance - amount) * 100) / 100);
    state.debtPayments.push(p);
    closeDialog($('#payment-dialog'));
    commit();
    toast(d.balance === 0 ? `🎉 ${d.name} is paid off!` : `${money(amount)} logged · ${money(d.balance)} left`, {
      label: 'Undo', run: () => { d.balance = before; state.debtPayments = state.debtPayments.filter(x => x !== p); commit(); },
    });
  });
});

/* =========================================================
   Meals — today's meals on Home, a weekly planner
   ========================================================= */
const MEAL_SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
let mealsWeek = null; // Monday of the week shown in the planner

function renderHomeMeals() {
  const day = todayStr();
  const m = state.meals[day] || {};
  if (!MEAL_SLOTS.some(([slot]) => m[slot] || mealPhoto(day, slot))) {
    $('#meals-today').innerHTML = `<dt>Today</dt><dd class="none">Nothing planned yet — tap “Plan week”.</dd>`;
    return;
  }
  $('#meals-today').innerHTML = MEAL_SLOTS.map(([slot, label]) => {
    const photo = mealPhoto(day, slot);
    const recipe = recipeById(state.mealRecipes[`${day}|${slot}`]);
    const name = !m[slot] ? '—' : recipe && recipe.title.slice(0, 200) === m[slot]
      ? `<button type="button" class="link-btn meal-recipe" data-action="open-recipe" data-recipe-id="${esc(recipe.id)}">${esc(m[slot])} <span aria-hidden="true">📖</span></button>`
      : esc(m[slot]);
    return `<dt>${label}</dt><dd class="${m[slot] ? '' : 'none'}"><span>${name}</span>${photo
      ? `<button type="button" class="meal-thumb" data-meal-photo="${day}|${slot}" style="background-image:url('${photo}')" aria-label="${label} photo"></button>` : ''}</dd>`;
  }).join('');
}
homeCards.push(renderHomeMeals);

function renderMeals() {
  const today = todayStr();
  if (!mealsWeek) mealsWeek = weekStart(today);
  $('#meals-week').textContent = `Week of ${formatDate(mealsWeek, { day: 'numeric', month: 'long' })}`;
  $('#meal-days').innerHTML = Array.from({ length: 7 }, (_, i) => addDays(mealsWeek, i)).map(day => {
    const m = state.meals[day] || {};
    const slots = MEAL_SLOTS.map(([slot, label]) => {
      const photo = mealPhoto(day, slot);
      return `
      <div class="meal-slot"><label for="meal-${day}-${slot}">${label}</label>
        <input class="input" id="meal-${day}-${slot}" type="text" maxlength="200" data-day="${day}" data-slot="${slot}" value="${esc(m[slot] || '')}" placeholder="—" enterkeyhint="next">
        <button type="button" class="meal-thumb${photo ? '' : ' empty'}" data-meal-photo="${day}|${slot}"${photo ? ` style="background-image:url('${photo}')"` : ''} aria-label="${photo ? `${label} photo` : `Add a photo of ${label.toLowerCase()}`}">${photo ? '' : ICON_CAMERA}</button>
      </div>`;
    }).join('');
    return `<div class="card meal-day${day === today ? ' today' : ''}">
      <h3>${esc(formatDate(day, { weekday: 'long', day: 'numeric', month: 'short' }))}${day === today ? '<small>Today</small>' : ''}</h3>${slots}</div>`;
  }).join('');
}

views.meals = { title: 'Meal planner', render: renderMeals, tab: 'home' };

function setMeal(day, slot, value) {
  const m = { ...(state.meals[day] || {}) };
  if (value) m[slot] = value; else delete m[slot];
  if (Object.keys(m).length) state.meals[day] = m;
  else delete state.meals[day];
  saveState(); // no redraw, so typing isn't interrupted
}

inits.push(function initMeals() {
  $('#meal-days').addEventListener('change', e => {
    const input = e.target.closest('input[data-slot]');
    if (input) setMeal(input.dataset.day, input.dataset.slot, input.value.trim().slice(0, 200));
  });
  $('#meals-prev').addEventListener('click', () => { mealsWeek = addDays(mealsWeek, -7); renderMeals(); });
  $('#meals-next').addEventListener('click', () => { mealsWeek = addDays(mealsWeek, 7); renderMeals(); });
  $('#meals-copy').addEventListener('click', () => {
    let copied = 0;
    for (let i = 0; i < 7; i++) {
      const day = addDays(mealsWeek, i);
      const prev = state.meals[addDays(day, -7)] || {};
      for (const [slot] of MEAL_SLOTS) {
        if (prev[slot] && !(state.meals[day] || {})[slot]) { setMeal(day, slot, prev[slot]); copied++; }
      }
    }
    renderMeals();
    toast(copied ? `Copied ${plural(copied, 'meal')}` : 'Nothing to copy from last week');
  });
  // Opening the planner from Home always starts at this week.
  document.addEventListener('click', e => { if (e.target.closest('[data-goto="meals"]')) mealsWeek = null; }, true);

  // Meal photos: tap the camera to add one, tap a photo to see, change or remove it.
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-meal-photo]');
    if (!btn) return;
    mealPhotoTarget = btn.dataset.mealPhoto;
    if (photos.meals[mealPhotoTarget]) openMealPhoto(mealPhotoTarget);
    else $('#meal-photo-input').click();
  });
  $('#meal-photo-input').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !mealPhotoTarget) return;
    const key = mealPhotoTarget;
    try {
      const src = await compressImage(file, 480, 0.7);
      if (updatePhotos(p => { p.meals[key] = src; }, 'Meal photo added')) closeDialog($('#meal-photo-dialog'));
    } catch (err) { toast(err.message); }
  });
  $('#meal-photo-remove').addEventListener('click', () => {
    const key = mealPhotoTarget;
    const old = photos.meals[key];
    closeDialog($('#meal-photo-dialog'));
    if (!old) return;
    updatePhotos(p => { delete p.meals[key]; });
    toast('Photo removed', { label: 'Undo', run: () => updatePhotos(p => { p.meals[key] = old; }) });
  });
});

let mealPhotoTarget = null; // 'YYYY-MM-DD|slot'
const mealPhoto = (day, slot) => photos.meals[`${day}|${slot}`] || null;
const ICON_CAMERA = svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>');

function openMealPhoto(key) {
  const [day, slot] = key.split('|');
  const label = (MEAL_SLOTS.find(([s]) => s === slot) || [, 'Meal'])[1];
  const name = (state.meals[day] || {})[slot];
  $('#meal-photo-title').textContent = name || label;
  $('#meal-photo-sub').textContent = `${label} · ${formatDate(day, { weekday: 'long', day: 'numeric', month: 'short' })}`;
  $('#meal-photo-img').src = photos.meals[key];
  openDialog($('#meal-photo-dialog'));
}

/* =========================================================
   Recipes — find recipes (TheMealDB, free, no key), save favourites,
   add your own, put them on the meal plan and send ingredients to
   the grocery list.
   ========================================================= */
const MEALDB = 'https://www.themealdb.com/api/json/v1/1/';
const RECIPE_CATEGORIES = ['Chicken', 'Beef', 'Seafood', 'Vegetarian', 'Pasta', 'Breakfast', 'Dessert', 'Side'];
let recipeMode = 'saved';   // 'saved' | 'picks' | 'search' | 'category' | 'random' | 'import'
let recipeQuery = '';
let recipeResults = [];     // [{ extId, title, image, category?, area? }]
let recipeStatus = '';      // '', 'loading', or an error message
let recipeRequest = 0;      // ignore answers to older searches
const recipeCache = new Map(); // extId → full recipe from TheMealDB
let openRecipe = null;      // recipe shown in the dialog

async function mealdb(path) {
  if (!navigator.onLine) throw new Error('You’re offline — your saved recipes still work.');
  let res;
  try { res = await fetch(MEALDB + path); } catch { throw new Error('Couldn’t reach the recipe service. Try again in a moment.'); }
  if (!res.ok) throw new Error('The recipe service isn’t answering right now.');
  const data = await res.json();
  return Array.isArray(data.meals) ? data.meals : [];
}

const httpsOrEmpty = v => (typeof v === 'string' && /^https:\/\/[^\s"'<>]+$/.test(v.trim()) ? v.trim() : '');

/* TheMealDB's shape → ours. */
function fromMealDB(m) {
  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const name = (m['strIngredient' + i] || '').trim();
    if (name) ingredients.push({ name, measure: (m['strMeasure' + i] || '').trim() });
  }
  const steps = String(m.strInstructions || '').split(/\r?\n+/)
    .map(s => s.trim().replace(/^(step\s*)?\d+[.):]?\s*/i, ''))
    .filter(s => s.length > 1 && !/^step\s*\d*$/i.test(s));
  return {
    id: '', source: 'mealdb', extId: String(m.idMeal), title: String(m.strMeal || 'Recipe'),
    category: m.strCategory || '', area: m.strArea || '', image: httpsOrEmpty(m.strMealThumb),
    ingredients, steps, link: httpsOrEmpty(m.strSource), video: httpsOrEmpty(m.strYoutube),
  };
}

const recipeMeta = r => (r.source === 'mine' ? 'My recipe' : r.source === 'web' ? [r.site, r.category].filter(Boolean).join(' · ') : [r.category, r.area].filter(Boolean).join(' · '));
const savedRecipe = extId => state.recipes.find(r => r.extId && r.extId === extId) || null;
const recipeById = id => state.recipes.find(r => r.id === id) || null;

async function loadRecipes(mode, query = '') {
  recipeMode = mode; recipeQuery = query;
  if (mode === 'saved' || mode === 'picks') { recipeStatus = ''; render(); return; }
  const ticket = ++recipeRequest;
  recipeStatus = 'loading'; recipeResults = []; render();
  try {
    let list;
    if (mode === 'search') list = (await mealdb('search.php?s=' + encodeURIComponent(query))).map(fromMealDB);
    else if (mode === 'category') list = (await mealdb('filter.php?c=' + encodeURIComponent(query))).map(m => ({ extId: String(m.idMeal), title: m.strMeal, image: httpsOrEmpty(m.strMealThumb) }));
    else { // a handful of random ideas
      let failure = null;
      const got = await Promise.all(Array.from({ length: 6 }, () => mealdb('random.php').catch(err => { failure = err; return []; })));
      if (!got.flat().length && failure) throw failure;
      list = [...new Map(got.flat().map(m => [m.idMeal, fromMealDB(m)])).values()];
    }
    for (const r of list) if (r.steps) recipeCache.set(r.extId, r);
    if (ticket !== recipeRequest) return;
    recipeResults = list.slice(0, 60);
    recipeStatus = '';
  } catch (err) {
    if (ticket !== recipeRequest) return;
    recipeStatus = err.message;
  }
  render();
}

function recipeCard(r, saved) {
  const meta = recipeMeta(r);
  const fromMealDB = !r.source || r.source === 'mealdb';
  const img = !r.image ? `<span class="recipe-ph" aria-hidden="true">🍽️</span>`
    : fromMealDB ? `<img src="${esc(r.image)}/preview" alt="" loading="lazy" onerror="this.onerror=null;this.src='${esc(r.image)}'">`
    : `<img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'recipe-ph',textContent:'🍽️'}))">`;
  const attr = saved ? `data-recipe-id="${esc(r.id)}"` : `data-recipe-ext="${esc(r.extId)}"`;
  const fav = saved || savedRecipe(r.extId) ? '<span class="recipe-fav" aria-label="Saved">♥</span>' : '';
  return `<button type="button" class="recipe-card" ${attr}>${img}${fav}<span class="recipe-card-title">${esc(r.title)}</span>${meta ? `<span class="recipe-card-meta">${esc(meta)}</span>` : ''}</button>`;
}

function renderRecipes() {
  const chip = (mode, value, label) => {
    const on = recipeMode === mode && (mode !== 'category' || recipeQuery === value);
    return `<button type="button" class="chip bucket-chip${on ? ' on' : ''}" data-recipe-mode="${mode}" data-value="${esc(value)}" aria-pressed="${on}">${label}</button>`;
  };
  const toBuy = state.groceries.filter(g => !g.done).length;
  $('#recipe-cats').innerHTML = [`<button type="button" class="chip bucket-chip" data-goto="groceries">🛒 Grocery list${toBuy ? ` <span class="count">${toBuy}</span>` : ''}</button>`, chip('saved', '', `♥ Saved${state.recipes.length ? ` <span class="count">${state.recipes.length}</span>` : ''}`), chip('picks', '', '✦ Picks for you'), chip('random', '', '✨ Ideas'),
    ...RECIPE_CATEGORIES.map(c => chip('category', c, esc(c)))].join('');
  const out = $('#recipe-results');
  if (recipeMode === 'saved') {
    const list = state.recipes.slice().sort((a, b) => b.savedAt - a.savedAt);
    out.innerHTML = list.length
      ? `<div class="recipe-grid">${list.map(r => recipeCard(r, true)).join('')}</div>`
      : `<div class="card"><ul class="task-list">${emptyRow('Your recipe box is empty', 'Search above, tap ✨ Ideas or a category, then tap ♥ to save. Or tap + to add your own.')}</ul></div>`;
    return;
  }
  if (recipeMode === 'picks') { out.innerHTML = picksHtml(); return; }
  if (recipeStatus === 'loading') { out.innerHTML = `<p class="hint recipe-status">${recipeMode === 'import' ? 'Reading that page…' : 'Finding recipes…'}</p>`; return; }
  if (recipeStatus === 'setup') {
    out.innerHTML = `<div class="card"><h2>One-time setup</h2><p>To turn links into recipes, Focus uses your free Google Apps Script — the same one as Google Calendar. Websites don’t let other websites read their pages directly, so the script reads the page for you.</p>
      <button type="button" class="btn btn-primary" data-goto="settings">Set it up in Settings</button></div>`;
    return;
  }
  if (recipeStatus) { out.innerHTML = `<div class="card"><ul class="task-list">${emptyRow(recipeMode === 'import' ? 'Couldn’t import that link' : 'No recipes right now', recipeStatus)}</ul></div>`; return; }
  const title = recipeMode === 'search' ? `Results for “${recipeQuery}”` : recipeMode === 'category' ? recipeQuery : 'Ideas for you';
  out.innerHTML = recipeResults.length
    ? `<p class="recipe-status"><span>${esc(title)}</span>${recipeMode === 'random' ? '<button type="button" class="link-btn" data-recipe-mode="random" data-value="">More ideas</button>' : ''}</p><div class="recipe-grid">${recipeResults.map(r => recipeCard(r, false)).join('')}</div>`
    : `<div class="card"><ul class="task-list">${emptyRow('Nothing found', `No recipes match “${recipeQuery}”. Try one ingredient, like chicken or lentils.`)}</ul></div>`;
}

views.recipes = {
  title: 'Recipes',
  render: renderRecipes,
  fab: { label: 'Add your own recipe', run: () => openRecipeEditor() },
};

/* --- Recipe dialog --- */
async function showRecipe({ id, extId }) {
  let r = id ? recipeById(id) : savedRecipe(extId) || recipeCache.get(extId);
  if (!r && extId) {
    try {
      const [m] = await mealdb('lookup.php?i=' + encodeURIComponent(extId));
      if (!m) throw new Error('That recipe isn’t available any more.');
      r = fromMealDB(m);
      recipeCache.set(extId, r);
    } catch (err) { toast(err.message); return; }
  }
  if (!r) return;
  openRecipe = r;
  fillRecipeDialog();
  $('#recipe-plan').hidden = true;
  $('#recipe-shop').hidden = true;
  openDialog($('#recipe-dialog'));
  $('#recipe-dialog').scrollTop = 0;
}

function fillRecipeDialog() {
  const r = openRecipe;
  const saved = r.id ? recipeById(r.id) : savedRecipe(r.extId);
  $('#recipe-img').hidden = !r.image;
  if (r.image) $('#recipe-img').src = r.image;
  $('#recipe-title').textContent = r.title;
  $('#recipe-meta').textContent = recipeMeta(r);
  $('#recipe-save').textContent = saved ? '♥ Saved' : '♡ Save';
  $('#recipe-save').classList.toggle('on', Boolean(saved));
  $('#recipe-edit').hidden = r.source === 'mealdb';
  $('#recipe-ingredients').innerHTML = r.ingredients.length
    ? r.ingredients.map(i => `<li><label><input type="checkbox"><span>${i.measure ? `<b>${esc(i.measure)}</b> ` : ''}${esc(i.name)}</span></label></li>`).join('')
    : '<li class="subtle">No ingredients listed.</li>';
  $('#recipe-steps').innerHTML = r.steps.length ? r.steps.map(s => `<li>${esc(s)}</li>`).join('') : '<li class="subtle">No steps listed.</li>';
  const links = [];
  if (r.link) links.push(`<a class="link-btn" href="${esc(r.link)}" target="_blank" rel="noopener">${r.source === 'web' && r.site ? `Open on ${esc(r.site)}` : 'Original recipe'} ↗</a>`);
  if (r.video) links.push(`<a class="link-btn" href="${esc(r.video)}" target="_blank" rel="noopener">Watch the video ↗</a>`);
  $('#recipe-links').innerHTML = links.join('');
  $('#recipe-links').hidden = !links.length;
}

/* Keep a recipe in the box; returns the saved copy. */
function keepRecipe(r) {
  const existing = r.id ? recipeById(r.id) : savedRecipe(r.extId);
  if (existing) return existing;
  const copy = { ...r, id: uid(), savedAt: Date.now() };
  state.recipes.unshift(copy);
  return copy;
}

function openPlanPicker() {
  const today = todayStr();
  $('#recipe-shop').hidden = true;
  $('#recipe-plan-day').innerHTML = Array.from({ length: 14 }, (_, i) => addDays(today, i))
    .map(d => `<option value="${d}">${esc(relDay(d) === 'Today' || relDay(d) === 'Tomorrow' ? `${relDay(d)} · ${formatDate(d, { weekday: 'long' })}` : formatDate(d, { weekday: 'long', day: 'numeric', month: 'short' }))}</option>`).join('');
  $('#recipe-plan').hidden = false;
  $('#recipe-plan').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function addToPlan(day, slot) {
  const r = keepRecipe(openRecipe);
  openRecipe = r;
  state.meals[day] = { ...(state.meals[day] || {}), [slot]: r.title.slice(0, 200) };
  state.mealRecipes[`${day}|${slot}`] = r.id;
  commit();
  fillRecipeDialog();
  $('#recipe-plan').hidden = true;
  const label = MEAL_SLOTS.find(([s]) => s === slot)[1].toLowerCase();
  toast(`Added to ${relDay(day) === 'Today' || relDay(day) === 'Tomorrow' ? relDay(day).toLowerCase() : formatDate(day, { weekday: 'long' })}’s ${label}`);
}

/* --- Import a recipe from a link (any site), through your Google Apps Script --- */
const firstLink = s => { const m = /https?:\/\/[^\s<>"']+/i.exec(s); return m ? m[0].replace(/[).,;!?]+$/, '') : ''; };
/* Same page, ignoring tracking bits: for spotting links you already saved. */
function sameLink(a, b) {
  const key = u => {
    try {
      const x = new URL(u);
      return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase();
    } catch { return String(u); }
  };
  return Boolean(a && b) && key(a) === key(b);
}
const asList = v => (Array.isArray(v) ? v : v == null ? [] : [v]);

/* Turn HTML or entity-encoded text into plain text (DOMParser never runs scripts). */
function plainText(v, keepLines = false) {
  let s = String(v == null ? '' : v);
  if (keepLines) s = s.replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, '\n');
  const doc = new DOMParser().parseFromString(s, 'text/html');
  s = doc.body ? doc.body.textContent : s;
  return keepLines
    ? s.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
    : s.replace(/\s+/g, ' ').trim();
}

function findRecipeNode(ldStrings) {
  const visit = node => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) { for (const n of node) { const hit = visit(n); if (hit) return hit; } return null; }
    if (asList(node['@type']).some(t => String(t).toLowerCase() === 'recipe')) return node;
    return visit(node['@graph']) || visit(node.mainEntity) || null;
  };
  for (const raw of ldStrings || []) {
    try { const hit = visit(JSON.parse(String(raw).trim())); if (hit) return hit; } catch { /* skip broken blocks */ }
  }
  return null;
}

function instructionLines(x) {
  const out = [];
  for (const item of asList(x)) {
    if (typeof item === 'string') out.push(...plainText(item, true).split('\n'));
    else if (item && typeof item === 'object') {
      if (item.itemListElement) out.push(...instructionLines(item.itemListElement));
      else if (item.text || item.name) out.push(...plainText(item.text || item.name, true).split('\n'));
    }
  }
  return out.map(s => s.replace(/^(step\s*)?\d+[.):]\s*/i, '').trim()).filter(s => s.length > 1);
}

function imageUrl(x) {
  for (const item of asList(x)) {
    const url = typeof item === 'string' ? item : item && (item.url || item.contentUrl);
    if (httpsOrEmpty(url)) return httpsOrEmpty(url);
  }
  return '';
}

/* Build a recipe from what the script read on the page. */
function recipeFromPage(data, url) {
  const meta = data.meta || {};
  const node = findRecipeNode(data.ld);
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep empty */ }
  const site = plainText(meta['og:site_name']) || host;
  const base = { id: uid(), source: 'web', extId: '', site: site.slice(0, 60), link: httpsOrEmpty(url), video: '', savedAt: Date.now() };
  if (node) {
    return {
      ...base,
      title: (plainText(node.name) || plainText(meta['og:title']) || 'Recipe').slice(0, 120),
      category: plainText(asList(node.recipeCategory)[0] || '').slice(0, 40),
      area: plainText(asList(node.recipeCuisine)[0] || '').slice(0, 40),
      image: imageUrl(node.image) || httpsOrEmpty(plainText(meta['og:image'])),
      ingredients: asList(node.recipeIngredient || node.ingredients).map(i => plainText(i)).filter(Boolean).slice(0, 60).map(name => ({ name: name.slice(0, 120), measure: '' })),
      steps: instructionLines(node.recipeInstructions).slice(0, 60).map(s => s.slice(0, 1000)),
      complete: true,
    };
  }
  // No recipe card on the page (e.g. an Instagram post): keep its title, photo and text.
  const textLines = plainText(meta['og:description'] || meta.description || '', true).split('\n').filter(Boolean);
  let title = plainText(meta['og:title']) || plainText(meta.title) || host || 'Saved link';
  // Instagram: 'Name on Instagram: "caption…"' → the caption's first line, by Name
  const insta = /^(.+?) on Instagram: ["“](.+?)["”]?$/s.exec(title);
  if (insta) {
    title = insta[2].split('\n')[0].replace(/[.!…]+$/, '').trim() || 'Instagram post';
    if (title.length > 70) title = title.slice(0, 70).replace(/\s+\S*$/, '') + '…';
    base.site = `${insta[1].slice(0, 40)} · Instagram`;
  }
  return {
    ...base,
    title: title.slice(0, 120),
    category: '', area: '',
    image: httpsOrEmpty(plainText(meta['og:image'])),
    ingredients: [],
    steps: textLines.slice(0, 60).map(s => s.slice(0, 1000)),
    complete: false,
  };
}

async function importRecipe(url) {
  if (!calSetUp()) {
    recipeMode = 'import'; recipeStatus = 'setup'; render();
    return;
  }
  const already = state.recipes.find(r => sameLink(r.link, url));
  if (already) { recipeMode = 'saved'; render(); showRecipe({ id: already.id }); toast('Already in your recipes'); return; }
  const ticket = ++recipeRequest;
  recipeMode = 'import'; recipeStatus = 'loading'; render();
  try {
    const data = await calCall({ action: 'recipe', url });
    const { complete, ...r } = recipeFromPage(data, url);
    if (!r.steps.length && !r.ingredients.length && !r.image) throw new Error('Couldn’t find a recipe on that page.');
    state.recipes.unshift(r);
    if (ticket === recipeRequest) { recipeMode = 'saved'; recipeStatus = ''; }
    commit();
    $('#recipe-q').value = '';
    showRecipe({ id: r.id });
    toast(complete ? 'Recipe saved ♥' : 'No recipe card on that page — saved its text and link instead');
  } catch (err) {
    if (ticket !== recipeRequest) return;
    recipeStatus = /unknown action/.test(err.message)
      ? 'Your Google script needs the newest code to read recipe links. Copy it again from Settings → Google Calendar, paste it over the old code, then Deploy → Manage deployments → ✎ → New version.'
      : err.message;
    render();
  }
}

/* Hand-picked healthy lunches and dinners from favourite sites (Dec 2026).
   Tap Save to import the full recipe through the Google script, or open the site. */
const RECIPE_PICKS = [
  // Lunch
  { meal: 'Lunch', site: 'What’s Gaby Cooking', title: 'Easy Chickpea Chopped Salad', link: 'https://whatsgabycooking.com/easy-chickpea-chopped-salad/', note: 'Make-ahead, packed with protein and veggies, bright lemony dressing' },
  { meal: 'Lunch', site: 'What’s Gaby Cooking', title: 'The New Go-To Kale Salad', link: 'https://whatsgabycooking.com/the-new-go-to-kale-salad/', note: 'Kale with flaked salmon' },
  { meal: 'Lunch', site: 'Love and Lemons', title: 'Mediterranean Quinoa Bowl', link: 'https://www.loveandlemons.com/quinoa-bowl/', note: 'Quinoa, chickpeas, cucumber, avocado and garlic yogurt sauce' },
  { meal: 'Lunch', site: 'Love and Lemons', title: 'Easy Power Lunch Bowls', link: 'https://www.loveandlemons.com/easy-power-lunch-bowls/', note: 'Roasted sweet potato, marinated chickpeas, kale and avocado · vegan' },
  { meal: 'Lunch', site: 'Half Baked Harvest', title: 'Glowing Citrus, Avocado, Quinoa and Blackened Salmon Salad', link: 'https://www.halfbakedharvest.com/glowing-citrus-avocado-quinoa-blackened-salmon-salad/', note: 'Winter citrus with quinoa and blackened salmon' },
  // Dinner
  { meal: 'Dinner', site: 'What’s Gaby Cooking', title: 'Chicken Larb Bowls', link: 'https://whatsgabycooking.com/chicken-larb-bowls/', note: 'Ground chicken over coconut lime rice · 25 minutes · her most popular bowl' },
  { meal: 'Dinner', site: 'What’s Gaby Cooking', title: 'Black Bean Sweet Potato Chili', link: 'https://whatsgabycooking.com/black-bean-sweet-potato-chili/', note: 'Vegetarian chili with quinoa · freezes well' },
  { meal: 'Dinner', site: 'What’s Gaby Cooking', title: 'Greek Chicken Bowls', link: 'https://whatsgabycooking.com/greek-chicken-bowls/', note: 'Chicken, tomatoes, cucumber salad and dill · 30 minutes' },
  { meal: 'Dinner', site: 'Love and Lemons', title: 'Curry Lentil Soup', link: 'https://www.loveandlemons.com/curry-lentil-soup/', note: 'One-pot, vegan, about 30 minutes · freezes well' },
  { meal: 'Dinner', site: 'Love and Lemons', title: 'Crispy Tofu Bowls', link: 'https://www.loveandlemons.com/tofu-bowl/', note: 'Brown rice, crispy tofu, roasted broccoli and carrot ginger dressing' },
  { meal: 'Dinner', site: 'Half Baked Harvest', title: 'Sheet Pan Chipotle Salmon with Cilantro Lime Sauce', link: 'https://www.halfbakedharvest.com/chipotle-salmon/', note: 'Salmon and veggies on one pan, over quinoa · good for meal prep' },
  { meal: 'Dinner', site: 'The Wholesome Dish', title: 'The Best Classic Chicken Pot Pie', link: 'https://www.thewholesomedish.com/the-best-classic-chicken-pot-pie/', note: 'Comfort food · rated 4.99/5 by about 500 cooks' },
  { meal: 'Dinner', site: 'Half Baked Harvest', title: 'Sheet Pan Salmon with Citrus Avocado Salsa', link: 'https://www.halfbakedharvest.com/sheet-pan-salmon/', note: 'Citrus-herb salmon with baby potatoes and arugula · about 494 calories' },
];

function picksHtml() {
  const row = p => {
    const saved = state.recipes.find(r => sameLink(r.link, p.link));
    return `<li class="pick">
      <div class="pick-main"><span class="pick-site">${esc(p.site)}</span><span class="pick-title">${esc(p.title)}</span><span class="subtle">${esc(p.note)}</span></div>
      <div class="pick-actions">
        ${saved ? `<button type="button" class="chip on" data-action="open-recipe" data-recipe-id="${esc(saved.id)}">♥ Saved</button>`
          : `<button type="button" class="chip" data-pick-save="${esc(p.link)}">♡ Save</button>`}
        <a class="link-btn" href="${esc(p.link)}" target="_blank" rel="noopener">Open ↗</a>
      </div></li>`;
  };
  return ['Lunch', 'Dinner'].map(meal => `<div class="card"><h2>${meal}</h2><ul class="pick-list">${RECIPE_PICKS.filter(p => p.meal === meal).map(row).join('')}</ul></div>`).join('')
    + `<p class="hint">Hand-picked recipes, mostly healthy. ♡ Save brings in the full recipe and photo (uses your Google script).</p>`;
}

/* --- Your own recipe --- */
function openRecipeEditor(id) {
  const r = id ? recipeById(id) : null;
  const form = $('#my-recipe-form');
  form.reset();
  form.dataset.id = r ? r.id : '';
  $('#my-recipe-dialog-title').textContent = r ? 'Edit recipe' : 'Add your own recipe';
  $('#my-recipe-title').value = r ? r.title : '';
  $('#my-recipe-ingredients').value = r ? r.ingredients.map(i => (i.measure ? `${i.measure} ${i.name}` : i.name)).join('\n') : '';
  $('#my-recipe-steps').value = r ? r.steps.join('\n') : '';
  $('#my-recipe-link').value = r ? r.link : '';
  $('#my-recipe-delete').hidden = !r;
  openDialog($('#my-recipe-dialog'));
  if (!r) setTimeout(() => $('#my-recipe-title').focus(), 60);
}

actions['open-recipe'] = el => showRecipe({ id: el.dataset.recipeId });

inits.push(function initRecipes() {
  $('#recipe-search').addEventListener('submit', e => {
    e.preventDefault();
    const value = $('#recipe-q').value.trim();
    const link = firstLink(value);
    $('#recipe-q').blur();
    if (link) importRecipe(link);
    else if (value) loadRecipes('search', value.slice(0, 60));
  });
  document.addEventListener('click', e => {
    const mode = e.target.closest('[data-recipe-mode]');
    if (mode) { loadRecipes(mode.dataset.recipeMode, mode.dataset.value); return; }
    const pick = e.target.closest('[data-pick-save]');
    if (pick) { importRecipe(pick.dataset.pickSave); return; }
    const card = e.target.closest('.recipe-card');
    if (card) showRecipe({ id: card.dataset.recipeId, extId: card.dataset.recipeExt });
  });
  $('#recipe-save').addEventListener('click', () => {
    const saved = openRecipe.id ? recipeById(openRecipe.id) : savedRecipe(openRecipe.extId);
    if (saved && saved.source !== 'mealdb') { toast('To remove this recipe, tap ✎ Edit, then Delete'); return; }
    if (saved) {
      state.recipes = state.recipes.filter(r => r !== saved);
      openRecipe = { ...saved, id: '' };
      toast('Removed from saved recipes');
    } else {
      openRecipe = keepRecipe(openRecipe);
      toast('Saved to your recipes ♥');
    }
    commit();
    fillRecipeDialog();
  });
  $('#recipe-plan-open').addEventListener('click', openPlanPicker);
  $('#recipe-plan').addEventListener('click', e => {
    const b = e.target.closest('[data-plan-slot]');
    if (b) addToPlan($('#recipe-plan-day').value, b.dataset.planSlot);
  });
  $('#recipe-groceries').addEventListener('click', openShopPicker);
  $('#recipe-edit').addEventListener('click', () => { const id = openRecipe.id; closeDialog($('#recipe-dialog')); openRecipeEditor(id); });

  const form = $('#my-recipe-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#my-recipe-title').value.trim().slice(0, 120);
    if (!title) { $('#my-recipe-title').focus(); return; }
    const lines = v => v.split('\n').map(s => s.trim()).filter(Boolean);
    const fields = {
      title,
      ingredients: lines($('#my-recipe-ingredients').value).slice(0, 60).map(s => ({ name: s.slice(0, 120), measure: '' })),
      steps: lines($('#my-recipe-steps').value).slice(0, 60).map(s => s.slice(0, 1000)),
      link: httpsOrEmpty($('#my-recipe-link').value),
    };
    const existing = form.dataset.id && recipeById(form.dataset.id);
    if (existing) Object.assign(existing, fields);
    else state.recipes.unshift({ id: uid(), source: 'mine', extId: '', category: '', area: '', image: '', video: '', ...fields, savedAt: Date.now() });
    closeDialog($('#my-recipe-dialog'));
    recipeMode = 'saved';
    commit();
    toast(existing ? 'Recipe updated' : 'Recipe added to your box');
  });
  $('#my-recipe-delete').addEventListener('click', () => {
    const index = state.recipes.findIndex(r => r.id === form.dataset.id);
    closeDialog($('#my-recipe-dialog'));
    if (index < 0) return;
    const [removed] = state.recipes.splice(index, 1);
    commit();
    toast('Recipe deleted', { label: 'Undo', run: () => { state.recipes.splice(index, 0, removed); commit(); } });
  });
});

/* =========================================================
   Photos — banner, mood board and book covers.
   Shrunk to small JPEGs and kept in their own localStorage key
   (browsers allow roughly 5 MB per site in total).
   ========================================================= */
const PHOTOS_KEY = 'focus.photos';
const MOOD_MAX = 9;
const MEAL_PHOTO_KEY_RE = /^\d{4}-\d{2}-\d{2}\|(breakfast|lunch|dinner)$/;
const DATA_IMG_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
let photos = normalizePhotos(null);

function normalizePhotos(p) {
  const ok = v => typeof v === 'string' && v.length < 1500000 && DATA_IMG_RE.test(v);
  const out = { banner: null, mood: [], covers: {}, meals: {} };
  if (!p || typeof p !== 'object') return out;
  if (ok(p.banner)) out.banner = p.banner;
  if (Array.isArray(p.mood)) {
    out.mood = p.mood.filter(m => m && ok(m.src)).slice(0, MOOD_MAX).map(m => ({ id: text(m.id, 64) || uid(), src: m.src }));
  }
  if (p.covers && typeof p.covers === 'object') {
    for (const [id, src] of Object.entries(p.covers)) if (ok(src)) out.covers[text(id, 64)] = src;
  }
  if (p.meals && typeof p.meals === 'object') {
    for (const [key, src] of Object.entries(p.meals)) if (MEAL_PHOTO_KEY_RE.test(key) && ok(src)) out.meals[key] = src;
  }
  return out;
}

function loadPhotos() {
  const raw = readStorage(PHOTOS_KEY);
  if (!raw) return;
  try { photos = normalizePhotos(JSON.parse(raw)); } catch (err) { console.warn('Photos could not be read', err); }
  // Tidy up covers of books that were deleted.
  const ids = new Set(state.books.map(b => b.id));
  if (Object.keys(photos.covers).some(id => !ids.has(id))) {
    for (const id of Object.keys(photos.covers)) if (!ids.has(id)) delete photos.covers[id];
    savePhotos();
  }
}

/* Returns false (and keeps the old photos) when the browser is out of space. */
function savePhotos() {
  return writeStorage(PHOTOS_KEY, JSON.stringify(photos));
}

/* Change photos safely: if saving fails, undo and explain. */
function updatePhotos(change, okMessage) {
  const before = JSON.stringify(photos);
  change(photos);
  if (!savePhotos()) {
    photos = JSON.parse(before);
    toast('Not enough space on this device for that photo. Try removing a few.');
    return false;
  }
  render();
  if (okMessage) toast(okMessage);
  return true;
}

function compressImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file couldn’t be opened as a photo.')); };
    img.src = url;
  });
}

const ICON_PLUS = svg('<path d="M12 5v14M5 12h14"/>');

/* --- Home --- */
function renderHomePhotos() {
  const hero = $('.hero');
  hero.classList.toggle('has-photo', Boolean(photos.banner));
  hero.style.backgroundImage = photos.banner
    ? `linear-gradient(rgba(40, 30, 22, .35), rgba(40, 30, 22, .5)), url("${photos.banner}")`
    : '';
  const tiles = photos.mood.map(m => `<img src="${m.src}" alt="" loading="lazy">`);
  if (photos.mood.length < MOOD_MAX) {
    tiles.push(`<label class="mood-tile" for="mood-input">${photos.mood.length ? ICON_PLUS : `<span>${ICON_PLUS}<br>Add photos</span>`}</label>`);
  }
  $('#mood-grid').innerHTML = tiles.join('');
}
homeCards.push(renderHomePhotos);

/* --- Settings --- */
function renderPhotoSettings() {
  $('#banner-thumb').style.backgroundImage = photos.banner ? `url("${photos.banner}")` : '';
  $('#banner-remove').hidden = !photos.banner;
  $('#mood-manage').innerHTML = photos.mood.map(m => `
    <div class="mood-item"><img src="${m.src}" alt="">
      <button class="mood-remove" type="button" data-action="remove-mood" data-mid="${esc(m.id)}" aria-label="Remove photo">${ICON.x}</button>
    </div>`).join('') || '<p class="subtle" style="grid-column:1/-1;margin:0">No photos yet.</p>';
  const kb = Math.round((readStorage(PHOTOS_KEY) || '').length / 1024);
  $('#photo-usage').textContent = `Photos use about ${kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'} of this device’s ~5 MB app storage. They’re included in backups.`;
}
settingsCards.push(renderPhotoSettings);

actions['remove-mood'] = el => {
  const id = el.dataset.mid;
  updatePhotos(p => { p.mood = p.mood.filter(m => m.id !== id); }, 'Photo removed');
};

inits.push(function initPhotos() {
  loadPhotos();
  $('#banner-input').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const src = await compressImage(file, 1400, 0.72);
      updatePhotos(p => { p.banner = src; }, 'Banner updated ♡');
    } catch (err) { toast(err.message); }
  });
  $('#banner-remove').addEventListener('click', () => updatePhotos(p => { p.banner = null; }, 'Banner removed'));
  $('#mood-input').addEventListener('change', async e => {
    const files = Array.from(e.target.files).slice(0, MOOD_MAX - photos.mood.length);
    e.target.value = '';
    if (!files.length) { if (photos.mood.length >= MOOD_MAX) toast('The mood board holds 9 photos. Remove one first.'); return; }
    let added = 0;
    for (const file of files) {
      try {
        const src = await compressImage(file, 700, 0.7);
        if (!updatePhotos(p => { p.mood.push({ id: uid(), src }); })) break;
        added++;
      } catch (err) { toast(err.message); }
    }
    if (added) toast(`Added ${plural(added, 'photo')} ♡`);
  });
  // "Edit" on the mood board jumps to the Photos settings.
  document.addEventListener('click', e => {
    const link = e.target.closest('[data-scroll]');
    if (link) setTimeout(() => { const el = document.getElementById(link.dataset.scroll); if (el) el.scrollIntoView({ block: 'start' }); }, 0);
  });
});

/* =========================================================
   Currently reading
   ========================================================= */
let pendingCover; // undefined = unchanged, null = remove, string = new photo

function bookPct(b) {
  return b.pages ? Math.round((Math.min(b.page, b.pages) / b.pages) * 100) : 0;
}

function coverHtml(b, src) {
  return src
    ? `<div class="book-cover" style="background-image:url('${src}')" aria-hidden="true"></div>`
    : `<div class="book-cover" aria-hidden="true">${esc(b.title.slice(0, 40))}</div>`;
}

function renderHomeReading() {
  const reading = state.books.filter(b => b.status === 'reading');
  const year = todayStr().slice(0, 4);
  const finished = state.books.filter(b => b.status === 'done' && (b.finishedAt || '').startsWith(year)).length;
  let html = reading.map(b => {
    const pct = bookPct(b);
    const meta = b.pages ? `Page ${b.page} of ${b.pages} · ${pct}%` : `Page ${b.page}`;
    return `<div class="book" data-id="${esc(b.id)}">
      ${coverHtml(b, photos.covers[b.id])}
      <div class="book-info">
        <p class="book-title">${esc(b.title)}</p>
        ${b.author ? `<p class="book-author">by ${esc(b.author)}</p>` : ''}
        ${b.pages ? `<div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>` : ''}
        <p class="book-meta">${esc(meta)}</p>
        <div class="book-actions">
          <button class="btn btn-sm" type="button" data-action="book-plus">+10 pages</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="edit-book">Update</button>
        </div>
      </div>
    </div>`;
  }).join('');
  if (!reading.length) html = `<ul class="task-list">${emptyRow('What are you reading?', 'Add a book to track your progress.')}</ul>`;
  if (finished) html += `<p class="reading-done">${plural(finished, 'book')} finished in ${year} ♡</p>`;
  $('#reading-list').innerHTML = html;
}
homeCards.push(renderHomeReading);

const bookFor = el => state.books.find(b => b.id === el.closest('[data-id]').dataset.id);

actions['add-book'] = () => openBookDialog();
actions['edit-book'] = el => openBookDialog(bookFor(el).id);
actions['book-plus'] = el => {
  const b = bookFor(el);
  if (!b) return;
  b.page = b.pages ? Math.min(b.pages, b.page + 10) : b.page + 10;
  commit();
  if (b.pages && b.page >= b.pages) toast('Last page! Tap Update → Finished! when you’re done ♡');
};

function setCoverPreview(src) {
  const el = $('#book-cover-preview');
  el.style.backgroundImage = src ? `url('${src}')` : '';
  el.textContent = src ? '' : ($('#book-title').value.trim() || 'Cover').slice(0, 40);
  $('#book-cover-remove').hidden = !src;
}

function openBookDialog(id) {
  const b = id ? state.books.find(x => x.id === id) : null;
  const form = $('#book-form');
  form.reset();
  form.dataset.id = b ? b.id : '';
  pendingCover = undefined;
  $('#book-dialog-title').textContent = b ? 'Update book' : 'New book';
  $('#book-title').value = b ? b.title : '';
  $('#book-author').value = b ? b.author : '';
  $('#book-page').value = b ? b.page : 0;
  $('#book-pages').value = b && b.pages ? b.pages : '';
  $('#book-delete').hidden = !b;
  $('#book-finish').hidden = !b;
  setCoverPreview(b ? photos.covers[b.id] : null);
  openDialog($('#book-dialog'));
  if (!b) setTimeout(() => $('#book-title').focus(), 60);
}

function readBookForm() {
  const pages = clamp(Math.round(Number($('#book-pages').value) || 0), 0, 100000);
  return {
    title: $('#book-title').value.trim().slice(0, 200),
    author: $('#book-author').value.trim().slice(0, 120),
    pages,
    page: clamp(Math.round(Number($('#book-page').value) || 0), 0, pages || 100000),
  };
}

function saveBook(extra = {}) {
  const form = $('#book-form');
  const data = readBookForm();
  if (!data.title) { $('#book-title').focus(); return null; }
  let book = form.dataset.id && state.books.find(x => x.id === form.dataset.id);
  if (book) Object.assign(book, data, extra);
  else { book = { id: uid(), ...data, status: 'reading', startedAt: todayStr(), finishedAt: null, ...extra }; state.books.push(book); }
  if (pendingCover !== undefined) {
    updatePhotos(p => { if (pendingCover) p.covers[book.id] = pendingCover; else delete p.covers[book.id]; });
  }
  closeDialog($('#book-dialog'));
  commit();
  return book;
}

inits.push(function initReading() {
  $('#book-form').addEventListener('submit', e => {
    e.preventDefault();
    const isNew = !$('#book-form').dataset.id;
    if (saveBook()) toast(isNew ? 'Happy reading ♡' : 'Book updated');
  });
  $('#book-finish').addEventListener('click', () => {
    const pages = Number($('#book-pages').value) || 0;
    if (saveBook({ status: 'done', finishedAt: todayStr(), ...(pages ? { page: pages } : {}) })) toast('Another one finished! 📚');
  });
  $('#book-delete').addEventListener('click', () => {
    const index = state.books.findIndex(x => x.id === $('#book-form').dataset.id);
    closeDialog($('#book-dialog'));
    if (index < 0) return;
    const [removed] = state.books.splice(index, 1);
    commit();
    toast('Book removed', { label: 'Undo', run: () => { state.books.splice(index, 0, removed); commit(); } });
  });
  $('#book-title').addEventListener('input', () => { if (!pendingCover && !photos.covers[$('#book-form').dataset.id]) setCoverPreview(null); });
  $('#book-cover-remove').addEventListener('click', () => { pendingCover = null; setCoverPreview(null); });
  $('#cover-input').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      pendingCover = await compressImage(file, 320, 0.75);
      setCoverPreview(pendingCover);
    } catch (err) { toast(err.message); }
  });
});

/* =========================================================
   Mantras — your own list, rotated weekly (see currentMantra)
   ========================================================= */
function renderMantraSettings() {
  const input = $('#mantras-input');
  if (document.activeElement !== input) input.value = state.settings.mantras.join('\n');
  $('#mantra-now').textContent = state.settings.mantras.length
    ? `${plural(state.settings.mantras.length, 'mantra')} · this week: “${currentMantra()}”`
    : `Using the 25 built-in mantras · this week: “${currentMantra()}”`;
}
settingsCards.push(renderMantraSettings);

inits.push(function initMantras() {
  $('#mantras-input').addEventListener('change', e => {
    state.settings.mantras = e.target.value.split('\n').map(m => m.trim().slice(0, 200)).filter(Boolean).slice(0, 100);
    commit();
    toast(state.settings.mantras.length ? 'Mantras saved ♡' : 'Back to the built-in mantras');
  });
});

/* =========================================================
   Google Calendar — two-way sync through a small Google Apps Script
   that you add to your own Google account (Settings shows the steps).

   • Tasks with a due date ⇄ all-day events in your default calendar.
     Each event is tagged with the task id.
   • When both sides changed since the last sync, the newer change wins.
   • "✓ " at the start of an event title means the task is done.
   • An event deleted in Google stops syncing that task (the task is kept).
   • Your other events are cached for the Home screen (works offline).
   The script link and its secret key live in localStorage under their
   own key: they are never included in exports.
   ========================================================= */
const CAL_LINK_KEY = 'focus.calendarLink';
const DONE_MARK = '✓ ';
const ICON_CAL = svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>');
const SCRIPT_URL_RE = /^https:\/\/script\.google(usercontent)?\.com\/.+\/exec$/;

let calSyncing = false;
let calError = '';
let calSyncTimer = null;

/* ---------- The link: { url, key } ---------- */
function getCalLink() {
  const raw = readStorage(CAL_LINK_KEY);
  if (!raw) return {};
  try {
    const link = JSON.parse(raw);
    return link && typeof link === 'object' ? link : {};
  } catch (err) {
    return {};
  }
}
function saveCalLink(link) {
  writeStorage(CAL_LINK_KEY, JSON.stringify(link));
}
function calKey() {
  const link = getCalLink();
  if (typeof link.key === 'string' && link.key.length >= 32) return link.key;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  link.key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  saveCalLink(link);
  return link.key;
}
const calSetUp = () => Boolean(getCalLink().url);

/* The script you paste into script.google.com lives in calendar-script.txt
   (the same for everyone, so it can be copied from any device). It answers only
   the first app that connects to it: that app's secret key is the password. */
const SCRIPT_FILE = 'calendar-script.txt';
const scriptFileUrl = () => new URL(SCRIPT_FILE, location.href).href.split('#')[0];
let scriptCode = '';
function loadScriptCode() {
  return fetch(SCRIPT_FILE)
    .then(res => (res.ok ? res.text() : ''))
    .then(code => { scriptCode = code; return code; })
    .catch(() => '');
}

/* ---------- Talking to the script ---------- */
class SetupError extends Error {}

async function calCall(payload) {
  const link = getCalLink();
  if (!link.url) throw new SetupError('Not connected');
  let res;
  try {
    // No custom headers: a plain text POST avoids a CORS preflight, which Apps Script doesn't answer.
    res = await fetch(link.url, { method: 'POST', body: JSON.stringify({ ...payload, key: link.key }) });
  } catch (err) {
    throw new SetupError('Couldn’t reach your Google script. Check that “Who has access” is set to “Anyone”.');
  }
  if (!res.ok) throw new Error(`Google replied ${res.status}`);
  let data;
  try {
    data = await res.json();
  } catch (err) {
    throw new SetupError('That link didn’t answer like the Focus script. Check the Web app URL.');
  }
  if (data.error === 'unauthorized') throw new SetupError('That script is already linked to another device. In the script, open Project Settings → Script Properties, delete FOCUS_KEY, then connect again.');
  if (data.error) throw new Error(data.error);
  return data;
}

async function connectCalendar() {
  const url = $('#gcal-url').value.trim();
  if (!SCRIPT_URL_RE.test(url)) {
    toast('Paste the Web app URL — it starts with https://script.google.com and ends with /exec');
    $('#gcal-url').focus();
    return;
  }
  const link = getCalLink();
  saveCalLink({ ...link, key: calKey(), url });
  calError = '';
  const btn = $('#gcal-connect');
  btn.disabled = true;
  btn.textContent = 'Connecting…';
  try {
    await calCall({ action: 'ping' });
    toast('Connected to Google Calendar ♡');
    render();
    await syncCalendar({ interactive: true });
  } catch (err) {
    saveCalLink({ key: calKey() }); // keep the key, forget the bad link
    calError = err.message;
    toast(err.message);
  } finally {
    btn.disabled = false;
    render();
  }
}

function disconnectCalendar({ ask = true } = {}) {
  if (ask && !confirm('Disconnect Google Calendar?\n\nEvents already created stay in your calendar.')) return;
  saveCalLink({ key: calKey() });
  for (const t of state.tasks) Object.assign(t, { calEventId: null, calRemoteUpdated: null, calLocalSynced: 0, calSync: true });
  for (const a of state.appointments) unlink(a);
  Object.assign(state.calendar, { lastSync: 0, events: [], pendingDeletes: [] });
  calError = '';
  commit();
  if (ask) toast('Google Calendar disconnected');
}

/* ---------- Mapping ---------- */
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

function markLinked(t, ev) {
  t.calEventId = ev.id;
  t.calRemoteUpdated = ev.updated;
  t.calLocalSynced = Date.now();
}
function unlink(t) {
  Object.assign(t, { calEventId: null, calRemoteUpdated: null, calLocalSynced: 0 });
}

function applyRemote(t, ev) {
  const { title, done } = parseSummary(ev.title);
  if (title) t.title = title.slice(0, 200);
  if (dateOrNull(ev.date)) t.due = ev.date;
  t.notes = plainText(ev.description).slice(0, 5000);
  if (done !== t.done) {
    if (done) { t.done = true; t.doneAt = todayStr(); bumpActivity(t.doneAt, 1); }
    else { if (t.doneAt) bumpActivity(t.doneAt, -1); t.done = false; t.doneAt = null; }
  }
}

function eventFields(t) {
  return { title: (t.done ? DONE_MARK : '') + t.title, description: t.notes, priority: t.priority };
}

function apptFields(a) {
  return { title: a.title, description: a.notes, location: a.location, date: a.date, start: a.start, end: a.end };
}
function applyRemoteAppt(a, ev) {
  if (ev.title) a.title = String(ev.title).slice(0, 200);
  if (dateOrNull(ev.date)) a.date = ev.date;
  a.start = ev.allDay ? '' : timeOrEmpty(ev.start);
  a.end = a.start && timeOrEmpty(ev.end) > a.start ? ev.end : '';
  a.location = text(ev.location, 300).trim();
  a.notes = plainText(ev.description).slice(0, 5000);
}
let calScriptOld = false; // the pasted script predates appointments

/* ---------- Sync: one read, then one batch of writes ---------- */
async function syncCalendar({ interactive = false } = {}) {
  if (calSyncing || !calSetUp()) return;
  if (!navigator.onLine) { if (interactive) toast('You’re offline — sync will run when you’re back online.'); return; }
  calSyncing = true;
  calError = '';
  render();
  const stats = { pushed: 0, pulled: 0, imported: 0, removed: 0 };
  try {
    const today = todayStr();
    const iso = day => parseDate(day).toISOString();
    const pulled = await calCall({
      action: 'pull',
      from: iso(addDays(today, -365)), to: iso(addDays(today, 730)),
      upFrom: iso(today), upTo: iso(addDays(today, 8)),
    });

    const remote = new Map();
    for (const ev of pulled.focus || []) if (ev && ev.taskId) remote.set(ev.taskId, ev);

    const ops = state.calendar.pendingDeletes.map(id => ({ op: 'delete', id }));
    for (const t of state.tasks) {
      const ev = remote.get(t.id);
      remote.delete(t.id);
      const wanted = Boolean(t.due) && t.calSync;

      if (!wanted) {
        if (ev) ops.push({ op: 'delete', id: ev.id });
        if (t.calEventId) unlink(t);
        continue;
      }
      if (!ev) {
        if (t.calEventId) { t.calSync = false; unlink(t); continue; } // deleted in Google: keep the task, stop syncing
        ops.push({ op: 'create', ref: t.id, taskId: t.id, date: t.due, ...eventFields(t) });
        continue;
      }
      const remoteChanged = ev.updated !== t.calRemoteUpdated;
      const localChanged = t.updatedAt > t.calLocalSynced;
      if (remoteChanged && (!localChanged || Date.parse(ev.updated) >= t.updatedAt)) {
        applyRemote(t, ev);
        markLinked(t, ev);
        stats.pulled++;
      } else if (localChanged) {
        ops.push({ op: 'update', ref: t.id, id: ev.id, ...(ev.date !== t.due ? { date: t.due } : {}), ...eventFields(t) });
      } else {
        markLinked(t, ev);
      }
    }

    // Appointments ⇄ timed events. Only once the script knows about them (it then sends `appts`).
    calScriptOld = !Array.isArray(pulled.appts);
    if (!calScriptOld) {
      const from = addDays(today, -365), to = addDays(today, 730);
      const remoteAppts = new Map();
      for (const ev of pulled.appts) if (ev && ev.apptId) remoteAppts.set(ev.apptId, ev);
      for (const a of [...state.appointments]) {
        if (a.date < from || a.date > to) continue;
        const ev = remoteAppts.get(a.id);
        remoteAppts.delete(a.id);
        if (!ev) {
          if (a.calEventId) { state.appointments = state.appointments.filter(x => x !== a); stats.removed++; continue; } // deleted in Google
          ops.push({ op: 'apptCreate', ref: a.id, apptId: a.id, ...apptFields(a) });
          continue;
        }
        const remoteChanged = ev.updated !== a.calRemoteUpdated;
        const localChanged = a.updatedAt > a.calLocalSynced;
        if (remoteChanged && (!localChanged || Date.parse(ev.updated) >= a.updatedAt)) {
          applyRemoteAppt(a, ev);
          markLinked(a, ev);
          stats.pulled++;
        } else if (localChanged) {
          ops.push({ op: 'apptUpdate', ref: a.id, id: ev.id, ...apptFields(a) });
        } else {
          markLinked(a, ev);
        }
      }
      for (const [apptId, ev] of remoteAppts) {
        const a = normalizeAppt({ id: apptId, title: ev.title || '(No title)', date: ev.date, createdAt: Date.parse(ev.created) || Date.now(), updatedAt: Date.parse(ev.updated) || Date.now() });
        if (!a) continue;
        applyRemoteAppt(a, ev);
        markLinked(a, ev);
        state.appointments.push(a);
        stats.imported++;
      }
    }

    // Events for tasks this device doesn't have (e.g. added on another device).
    for (const [taskId, ev] of remote) {
      const { title, done } = parseSummary(ev.title);
      const t = normalizeTask({
        id: taskId, title: title || '(No title)', priority: ev.priority, due: ev.date, notes: plainText(ev.description),
        done, doneAt: done ? ev.date : null, createdAt: Date.parse(ev.created) || Date.now(), updatedAt: Date.parse(ev.updated) || Date.now(),
      });
      if (!t || !t.due) continue;
      markLinked(t, ev);
      state.tasks.push(t);
      stats.imported++;
    }

    if (ops.length) {
      const { results = [] } = await calCall({ action: 'push', ops });
      ops.forEach((op, i) => {
        const r = results[i] || { error: 'no result' };
        if (op.op === 'delete') {
          if (!r.error) { state.calendar.pendingDeletes = state.calendar.pendingDeletes.filter(id => id !== op.id); stats.removed++; }
          return;
        }
        const t = (op.op.startsWith('appt') ? state.appointments : state.tasks).find(x => x.id === op.ref);
        if (!t) return;
        if (r.error === 'missing' && op.op === 'apptUpdate') { unlink(t); return; } // recreated next sync
        if (r.error === 'missing') { t.calSync = false; unlink(t); return; }
        if (r.error) return; // try again next sync
        markLinked(t, r);
        stats.pushed++;
      });
    }

    state.calendar.events = (pulled.upcoming || [])
      .filter(e => e && typeof e.start === 'string')
      .map(e => ({ id: String(e.id || ''), title: e.title || '(No title)', start: e.start, end: e.end || '', allDay: Boolean(e.allDay), link: '' }));
    state.calendar.lastSync = Date.now();
    saveState();
    if (interactive) {
      const changes = stats.pushed + stats.pulled + stats.imported + stats.removed;
      toast(changes ? `Synced · ${plural(changes, 'change')}` : 'Calendar is up to date');
    }
  } catch (err) {
    saveState(); // keep whatever was linked before the error
    calError = err instanceof SetupError ? err.message : `Sync failed (${err.message}). Will retry.`;
    console.warn('Calendar sync failed', err);
    if (interactive) toast(calError);
  } finally {
    calSyncing = false;
    render();
  }
}

/* Sync a few seconds after local changes, and when the app comes back into view. */
function scheduleCalendarSync(delay = 4000) {
  if (!calSetUp()) return;
  clearTimeout(calSyncTimer);
  calSyncTimer = setTimeout(() => syncCalendar(), delay);
}
function syncIfStale() {
  if (calSetUp() && Date.now() - state.calendar.lastSync > 2 * 60 * 1000) syncCalendar();
}

/* ---------- Home: schedule — today, tomorrow and the week at a glance ---------- */
function eventsOn(day) {
  return state.calendar.events.filter(e => {
    if (e.allDay) return e.start <= day && (e.end ? e.end > day : e.start === day);
    return toDateStr(new Date(e.start)) === day;
  }).sort((a, b) => (b.allDay - a.allDay) || String(a.start).localeCompare(String(b.start)));
}
const timeOf = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function timeAgo(ms) {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} h ago` : formatDate(toDateStr(new Date(ms)));
}

/* Google events and your own appointments for a day, all-day first, then by time. */
function eventItems(day, { timedOnly = false } = {}) {
  const google = calSetUp() ? eventsOn(day).filter(e => !timedOnly || !e.allDay).map(e => ({
    when: e.allDay ? 'All day' : timeOf(e.start), title: e.title, kind: 'event',
    sort: e.allDay ? '' : new Date(e.start).toTimeString().slice(0, 5),
  })) : [];
  const mine = state.appointments.filter(a => a.date === day).map(a => ({
    when: a.start ? hhmmLabel(a.start) : 'All day', title: a.title, where: a.location, kind: 'event appt', id: a.id, sort: a.start,
  }));
  return [...google, ...mine].sort((a, b) => a.sort.localeCompare(b.sort));
}

/* Week at a glance: Google events with a time, and all your appointments. */
function appointmentsOn(day) {
  return eventItems(day, { timedOnly: true });
}

/* Today and Tomorrow: birthdays, calendar events and open tasks due that day. */
function agendaFor(day) {
  const events = eventItems(day);
  const birthdays = birthdaysOn(day).map(b => ({ when: '🎂', title: birthdayLine(b, day), kind: 'birthday' }));
  const kid = state.kidPlans.filter(p => p.date === day && !p.done).map(p => ({ when: '🧸', title: p.title, kind: 'kid' }));
  const bills = debtsDueOn(day).map(d => ({ when: '💳', title: `${d.name} payment due`, kind: 'bill' }));
  const tasks = sortTasks(state.tasks.filter(t => !t.done && t.due === day))
    .map(t => ({ when: 'To-do', title: t.title, kind: 'task' }));
  return [...birthdays, ...bills, ...events, ...kid, ...tasks];
}

function agendaRow(item) {
  const inner = `<span class="event-time">${esc(item.when)}</span><span class="event-title">${esc(item.title)}${item.where ? `<span class="event-where">${esc(item.where)}</span>` : ''}</span>`;
  return item.id
    ? `<li><button type="button" class="event ${item.kind}" data-action="edit-appt" data-id="${esc(item.id)}">${inner}</button></li>`
    : `<li><div class="event ${item.kind}">${inner}</div></li>`;
}

function renderHomeCalendar() {
  const today = todayStr();
  const connected = calSetUp();
  $('#schedule-days').innerHTML = [[today, 'Today'], [addDays(today, 1), 'Tomorrow']].map(([day, label]) => {
    const items = agendaFor(day);
    return `<h3 class="sched-day">${label}<small>${esc(formatDate(day, { weekday: 'long', day: 'numeric', month: 'short' }))}</small></h3>
      <ul class="events">${items.length ? items.map(agendaRow).join('') : `<li class="subtle event-empty">Nothing scheduled.</li>`}</ul>`;
  }).join('');
  $('#week-glance').innerHTML = Array.from({ length: 7 }, (_, i) => addDays(today, i)).map(day => {
    const items = appointmentsOn(day);
    const d = parseDate(day);
    const date = `<span class="glance-date"><b>${esc(d.toLocaleDateString([], { weekday: 'short' }))}</b><span>${d.getDate()}</span></span>`;
    if (!items.length) return `<li class="glance-day free${day === today ? ' today' : ''}"><div class="glance-sum">${date}<span class="glance-titles">Free</span></div></li>`;
    return `<li class="glance-day${day === today ? ' today' : ''}"><details><summary class="glance-sum">${date}
        <span class="glance-titles">${items.map(it => esc(it.title)).join(' · ')}</span><span class="count">${items.length}</span></summary>
      <ul class="events">${items.map(agendaRow).join('')}</ul></details></li>`;
  }).join('');
  $('#schedule-connect').hidden = connected;
  $('#cal-card-note').textContent = !connected ? '' : calSyncing ? 'Syncing…' : state.calendar.lastSync ? `Updated ${timeAgo(state.calendar.lastSync)}` : '';
}

/* ---------- Appointments: your own events, added right here ---------- */
const hhmmLabel = hm => { const [h, m] = hm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };

actions['add-appt'] = () => openApptDialog();
actions['edit-appt'] = el => openApptDialog(el.dataset.id);

function openApptDialog(id) {
  const a = id ? state.appointments.find(x => x.id === id) : null;
  const form = $('#appt-form');
  form.reset();
  form.dataset.id = a ? a.id : '';
  $('#appt-dialog-title').textContent = a ? 'Edit appointment' : 'New appointment';
  $('#appt-title').value = a ? a.title : '';
  $('#appt-date').value = a ? a.date : todayStr();
  $('#appt-start').value = a ? a.start : '';
  $('#appt-end').value = a ? a.end : '';
  $('#appt-location').value = a ? a.location : '';
  $('#appt-notes').value = a ? a.notes : '';
  $('#appt-delete').hidden = !a;
  const note = $('#appt-cal-note');
  note.hidden = !calSetUp();
  note.textContent = calScriptOld
    ? 'To add appointments to Google Calendar, update your Google script: copy the setup code again from Settings → Google Calendar, paste it over the old code, then Deploy → Manage deployments → ✎ → New version.'
    : 'Also saved to your Google Calendar.';
  openDialog($('#appt-dialog'));
  if (!a) setTimeout(() => $('#appt-title').focus(), 60);
}

function deleteAppt(id) {
  const index = state.appointments.findIndex(x => x.id === id);
  if (index < 0) return;
  const [removed] = state.appointments.splice(index, 1);
  if (removed.calEventId) state.calendar.pendingDeletes.push(removed.calEventId);
  commit();
  toast('Appointment deleted', {
    label: 'Undo',
    run: () => {
      state.appointments.splice(index, 0, removed);
      state.calendar.pendingDeletes = state.calendar.pendingDeletes.filter(x => x !== removed.calEventId);
      commit();
    },
  });
}

inits.push(function initAppointments() {
  const form = $('#appt-form');
  $('#appt-date-chips').addEventListener('click', e => {
    const chip = e.target.closest('[data-days]');
    if (chip) $('#appt-date').value = addDays(todayStr(), Number(chip.dataset.days));
  });
  $('#appt-start').addEventListener('change', () => { if (!$('#appt-start').value) $('#appt-end').value = ''; });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = $('#appt-title').value.trim().slice(0, 200);
    const date = $('#appt-date').value;
    const start = timeOrEmpty($('#appt-start').value);
    const end = start ? timeOrEmpty($('#appt-end').value) : '';
    if (!title) { $('#appt-title').focus(); return; }
    if (!DATE_RE.test(date)) { toast('Pick a date'); $('#appt-date').focus(); return; }
    if (!start && $('#appt-end').value) { toast('Add a start time too — or clear the end time'); return; }
    if (end && end <= start) { toast('The end time is before the start time'); return; }
    const fields = { title, date, start, end, location: $('#appt-location').value.trim().slice(0, 300), notes: $('#appt-notes').value.trim().slice(0, 5000), updatedAt: Date.now() };
    const existing = form.dataset.id && state.appointments.find(x => x.id === form.dataset.id);
    if (existing) Object.assign(existing, fields);
    else state.appointments.push({ id: uid(), ...fields, createdAt: Date.now(), calEventId: null, calRemoteUpdated: null, calLocalSynced: 0 });
    closeDialog($('#appt-dialog'));
    commit();
    toast(existing ? 'Appointment updated' : `Added for ${relDay(date) === 'Today' || relDay(date) === 'Tomorrow' ? relDay(date).toLowerCase() : formatDate(date, { weekday: 'long', day: 'numeric', month: 'short' })}${start ? ` at ${hhmmLabel(start)}` : ''} 📅`);
  });
  $('#appt-delete').addEventListener('click', () => {
    closeDialog($('#appt-dialog'));
    deleteAppt(form.dataset.id);
  });
});

/* ---------- Settings ---------- */
function renderCalendarSettings() {
  const connected = calSetUp();
  $('#gcal-setup').hidden = connected;
  $('#gcal-connect').hidden = connected;
  $('#gcal-sync').hidden = !connected;
  $('#gcal-sync').disabled = calSyncing;
  $('#gcal-disconnect-row').hidden = !connected;
  $('#gcal-status-title').textContent = connected ? 'Connected' : 'Not connected';
  const status = connected
    ? calSyncing ? 'Syncing…' : state.calendar.lastSync ? `Last synced ${timeAgo(state.calendar.lastSync)}` : 'Ready to sync'
    : 'Follow the 4 steps above — it takes about 5 minutes.';
  const oldScript = connected && calScriptOld && state.appointments.length
    ? ' · To sync appointments, copy the setup code again, paste it over the old code and deploy a new version.' : '';
  $('#gcal-status').textContent = (calError ? `${status} · ${calError}` : status) + oldScript;
}

async function copySetupCode() {
  const box = $('#gcal-code');
  const code = scriptCode || (await loadScriptCode());
  if (!code) { toast('Couldn’t load the setup code — are you offline?'); return; }
  try {
    await navigator.clipboard.writeText(code);
    box.hidden = true;
    toast('Setup code copied ✓');
  } catch (err) {
    // Clipboard blocked: show the code so it can be selected and copied by hand.
    box.value = code;
    box.hidden = false;
    box.focus();
    box.select();
    toast('Select all the code in the box and copy it.');
  }
}

inits.push(function initCalendar() {
  $('#gcal-copy').addEventListener('click', copySetupCode);
  $('#gcal-file').textContent = scriptFileUrl().replace(/^https?:\/\//, '');
  $('#gcal-file').href = scriptFileUrl();
  loadScriptCode(); // ready before the tap, so copying works on iPhone
  $('#gcal-connect').addEventListener('click', connectCalendar);
  $('#gcal-url').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); connectCalendar(); } });
  $('#gcal-sync').addEventListener('click', () => syncCalendar({ interactive: true }));
  $('#gcal-disconnect').addEventListener('click', () => disconnectCalendar());

  window.addEventListener('storage', e => { if (e.key === CAL_LINK_KEY) render(); });
  window.addEventListener('online', syncIfStale);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncIfStale(); });
  setTimeout(syncIfStale, 500);
});

/* =========================================================
   Weather — Linwood, NJ, from Open-Meteo (free, no key).
   Kept in localStorage so it still shows offline; refreshed every 30 min.
   ========================================================= */
const WEATHER_PLACE = { name: 'Linwood, NJ', lat: 39.3398, lon: -74.5752 };
const WEATHER_KEY = 'focus.weather';
const WEATHER_MAX_AGE = 30 * 60 * 1000;
let weatherLoading = false;

function weatherLook(code, isDay) {
  if (code === 0) return [isDay ? '☀️' : '🌙', 'Clear'];
  if (code <= 2) return [isDay ? '🌤️' : '☁️', code === 1 ? 'Mostly clear' : 'Partly cloudy'];
  if (code === 3) return ['☁️', 'Cloudy'];
  if (code <= 48) return ['🌫️', 'Fog'];
  if (code <= 57) return ['🌦️', 'Drizzle'];
  if (code <= 67) return ['🌧️', code >= 66 ? 'Freezing rain' : 'Rain'];
  if (code <= 77) return ['❄️', 'Snow'];
  if (code <= 82) return ['🌦️', 'Showers'];
  if (code <= 86) return ['🌨️', 'Snow showers'];
  return ['⛈️', 'Thunderstorms'];
}

function readWeather() {
  try {
    const w = JSON.parse(readStorage(WEATHER_KEY));
    return w && typeof w.at === 'number' && typeof w.temp === 'number' ? w : null;
  } catch { return null; }
}

const TOMORROW_FROM_HOUR = 20; // from 8 pm, the card shows tomorrow's forecast

function renderWeather() {
  const el = $('#weather');
  const w = readWeather();
  if (!w) { el.hidden = true; return; }
  const deg = n => `${Math.round(n)}°`;
  el.hidden = false;
  const t = w.tomorrow;
  if (t && w.day === todayStr() && new Date().getHours() >= TOMORROW_FROM_HOUR) {
    const [icon, label] = weatherLook(t.code, true);
    el.classList.add('tomorrow');
    el.innerHTML = `
    <span class="weather-icon" aria-hidden="true">${icon}</span>
    <span class="weather-text">
      <span class="weather-when">Tomorrow</span>
      <span class="weather-label">${esc(label)}${t.rain >= 20 ? ` · ${Math.round(t.rain)}% rain` : ''}</span>
      <span class="weather-place">${esc(WEATHER_PLACE.name)} · now ${deg(w.temp)}</span>
    </span>
    <span class="weather-range"><span>H ${deg(t.high)}</span><span>L ${deg(t.low)}</span></span>`;
    el.setAttribute('aria-label', `Tomorrow in ${WEATHER_PLACE.name}: ${label}, high ${deg(t.high)}, low ${deg(t.low)}${t.rain >= 20 ? `, ${Math.round(t.rain)}% chance of rain` : ''}`);
    return;
  }
  el.classList.remove('tomorrow');
  const [icon, label] = weatherLook(w.code, w.isDay);
  el.innerHTML = `
    <span class="weather-icon" aria-hidden="true">${icon}</span>
    <span class="weather-temp">${deg(w.temp)}</span>
    <span class="weather-text">
      <span class="weather-label">${esc(label)}${w.rain >= 20 ? ` · ${Math.round(w.rain)}% rain` : ''}</span>
      <span class="weather-place">${esc(WEATHER_PLACE.name)}</span>
    </span>
    <span class="weather-range"><span>H ${deg(w.high)}</span><span>L ${deg(w.low)}</span></span>`;
  el.setAttribute('aria-label', `Weather in ${WEATHER_PLACE.name}: ${deg(w.temp)}, ${label}, high ${deg(w.high)}, low ${deg(w.low)}`);
}
homeCards.push(renderWeather);

async function updateWeather(force) {
  const old = readWeather();
  const fresh = old && old.tomorrow && old.day === todayStr() && Date.now() - old.at < WEATHER_MAX_AGE;
  if (weatherLoading || !navigator.onLine || (!force && fresh)) return;
  weatherLoading = true;
  try {
    const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
      latitude: WEATHER_PLACE.lat, longitude: WEATHER_PLACE.lon,
      current: 'temperature_2m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      temperature_unit: 'fahrenheit', timezone: 'America/New_York', forecast_days: 2,
    });
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const w = {
      at: Date.now(),
      temp: Number(d.current.temperature_2m),
      code: Number(d.current.weather_code),
      isDay: Boolean(d.current.is_day),
      high: Number(d.daily.temperature_2m_max[0]),
      low: Number(d.daily.temperature_2m_min[0]),
      rain: Number(d.daily.precipitation_probability_max[0]) || 0,
      day: todayStr(),
      tomorrow: {
        code: Number(d.daily.weather_code?.[1]),
        high: Number(d.daily.temperature_2m_max?.[1]),
        low: Number(d.daily.temperature_2m_min?.[1]),
        rain: Number(d.daily.precipitation_probability_max?.[1]) || 0,
      },
    };
    if ([w.temp, w.code, w.high, w.low].some(n => !Number.isFinite(n))) throw new Error('Unexpected weather data');
    if ([w.tomorrow.code, w.tomorrow.high, w.tomorrow.low].some(n => !Number.isFinite(n))) delete w.tomorrow;
    writeStorage(WEATHER_KEY, JSON.stringify(w));
    renderWeather();
  } catch (err) {
    console.warn('Weather unavailable', err); // keep showing the last reading, if any
  } finally {
    weatherLoading = false;
  }
}

inits.push(function initWeather() {
  updateWeather();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) updateWeather(); });
  window.addEventListener('online', () => updateWeather());
  // Switch to tomorrow's forecast at 8 pm even if the app stays open.
  setInterval(() => { if (currentView === 'home' && !document.hidden) renderWeather(); }, 60 * 1000);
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
  state = loadState();
  applyTheme();
  for (const init of inits) init();
  showView(location.hash.slice(1) || 'home');
}

document.addEventListener('DOMContentLoaded', boot);
