/* Projectpool — tablero personal
   Datos: localStorage (caché) + data.json en un repo privado de GitHub (sync). */
'use strict';

// ---------- Constantes ----------
const LS = { data: 'proyectos.data', cfg: 'proyectos.cfg', dirty: 'proyectos.dirty', local: 'proyectos.localOnly' };
const SERVICIOS_CFG = 'servicios.cfg';              // misma web (github.io) → mismo localStorage
const DEFAULT_REPO = 'lautarovolcan/projectpool-data';
const DATA_PATH = 'data.json';
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=Projectpool+app&description=Lee+y+escribe+data.json+en+projectpool-data&expires_in=365&contents=write';
const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#9a9aa2'];
const RECENT = '~recently', RECENT_MAX = 6;            // sección fija del principio: no es una columna, es una vista
const KEEP_DELETED = 120 * 864e5;                   // cuánto se recuerda un borrado para propagarlo a otros dispositivos

// ---------- Utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 7);
const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isDesktop = () => matchMedia('(min-width: 820px)').matches;
const color = c => PALETTE.includes(c) ? c : PALETTE[7];
function safeUrl(s) {
  s = String(s ?? '').trim(); if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) || /^[\w.-]+:\d+/.test(s)) s = 'https://' + s;
  try { const u = new URL(s); return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
const prettyUrl = u => u.replace(/^(https?:\/\/(www\.)?|mailto:)/, '').replace(/\/$/, '');
function linkName(u) {
  const { hostname, pathname, protocol } = new URL(u);
  if (protocol === 'mailto:') return prettyUrl(u);
  const h = hostname.replace(/^www\./, ''), p = pathname.split('/').filter(Boolean);
  if (h === 'github.com' && p[1]) return `GitHub · ${p[1]}`;
  if (h === 'drive.google.com' || h === 'docs.google.com') return 'Google Drive';
  if (h.endsWith('figma.com')) return 'Figma';
  return h;
}
const icon = (d, n = 16) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  clock: icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 19),
  x: icon('<path d="M6 6l12 12M18 6L6 18"/>', 15),
  check: icon('<path d="m5 12.5 4.5 4.5L19 7.5" stroke-width="2.6"/>', 14),
  grip: icon('<path d="M5 9h14M5 15h14"/>', 15),
  link: icon('<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>', 13),
  notes: icon('<path d="M5 7h14M5 12h14M5 17h8"/>', 13),
  open: icon('<path d="M8 16 17 7M9.5 7H17v7.5"/>', 18),
  dots: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>',
};

// ---------- Estado ----------
const emptyData = () => ({
  version: 1,
  columns: [{ id: 'ideas', name: 'Ideas' }, { id: 'porhacer', name: 'Por hacer' }, { id: 'encurso', name: 'En curso' }, { id: 'hecho', name: 'Hecho' }],
  columnsUpdatedAt: 0,
  labels: ['Web', 'App', 'Video', 'Diseño', 'Música', 'Negocio', 'Cliente', 'Personal'].map((name, i) => ({ id: norm(name), name, color: PALETTE[i] })),
  labelsUpdatedAt: 0,
  cards: {},
});
function loadJSON(k, fb) { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch { return fb; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio / modo privado */ } }

const state = {
  data: { ...emptyData(), ...loadJSON(LS.data, {}) },
  cfg: loadJSON(LS.cfg, {}) || {},
  dirty: loadJSON(LS.dirty, false),
  rev: 0,              // cuenta cambios locales, para no perder lo que se edita durante una sync
  q: '', filter: new Set(),
  composing: null, draft: '',
  open: null,          // id del proyecto abierto
  list: null,          // 'columns' | 'labels' | 'archive'
  sync: 'idle', lastSync: null,
};

function changed() { state.rev++; state.dirty = true; saveJSON(LS.dirty, true); saveJSON(LS.data, state.data); scheduleSync(); setSync(); }

// ---------- Modelo ----------
const card = id => state.data.cards[id];
const columns = () => state.data.columns;
const colOf = c => columns().some(k => k.id === c.col) ? c.col : columns()[0].id;
const allCards = () => Object.values(state.data.cards).filter(c => !c.deleted);
const activeCards = () => allCards().filter(c => !c.archived);
const inCol = id => activeCards().filter(c => colOf(c) === id).sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1));
const touch = c => { c.updatedAt = Math.max(Date.now(), (c.updatedAt || 0) + 1); c.usedAt = Date.now(); };
// Lo último que se abrió, editó o movió. Mientras no haya suficiente historial se completa con "En curso".
function recent() {
  const used = activeCards().filter(c => c.usedAt).sort((a, b) => b.usedAt - a.usedAt).slice(0, RECENT_MAX);
  return [...used, ...inCol('encurso').filter(c => !used.includes(c))].slice(0, RECENT_MAX);
}
const found = () => activeCards().filter(matches).sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0) || columns().findIndex(k => k.id === colOf(a)) - columns().findIndex(k => k.id === colOf(b)) || a.pos - b.pos);
const progress = c => ({ n: (c.tasks || []).length, done: (c.tasks || []).filter(t => t.done).length });
function matches(c) {
  if (state.filter.size && !(c.labels || []).some(l => state.filter.has(l))) return false;
  if (!state.q) return true;
  const hay = norm([c.title, c.notes, ...(c.tasks || []).map(t => t.text), ...(c.links || []).map(l => l.name + ' ' + l.url)].join(' '));
  return norm(state.q).split(/\s+/).every(w => hay.includes(w));
}
function addCard(title, col) {
  const last = inCol(col).at(-1), now = Date.now(), id = uid();
  state.data.cards[id] = { id, title, col, pos: (last?.pos ?? 0) + 1024, labels: [...state.filter], tasks: [], links: [], notes: '', createdAt: now, updatedAt: now, movedAt: now, usedAt: now };
  changed(); return id;
}
// Coloca el proyecto entre dos vecinos. La posición tiene su propia fecha: moverlo en un dispositivo no pisa lo editado en otro.
function placeCard(id, col, prevId, nextId) {
  const c = card(id), others = () => inCol(col).filter(x => x.id !== id);
  const bounds = () => {
    const l = others(), i = prevId ? l.findIndex(x => x.id === prevId) + 1 : nextId ? l.findIndex(x => x.id === nextId) : l.length;
    return [l[i - 1], l[i]];
  };
  let [a, b] = bounds();
  if (a && b && b.pos - a.pos < 1e-6) {             // sin hueco: se renumera la columna
    others().forEach((x, i) => { x.pos = (i + 1) * 1024; x.movedAt = Math.max(Date.now(), (x.movedAt || 0) + 1); });
    [a, b] = bounds();
  }
  c.pos = a && b ? (a.pos + b.pos) / 2 : a ? a.pos + 1024 : b ? b.pos - 1024 : 1024;
  c.col = col; c.movedAt = Math.max(Date.now(), (c.movedAt || 0) + 1);
  changed();
}
function normalize(d) {                             // por si el JSON viene editado a mano o importado
  const out = { ...emptyData(), ...d };
  if (!Array.isArray(out.columns) || !out.columns.length) out.columns = emptyData().columns;
  if (!Array.isArray(out.labels)) out.labels = [];
  const cards = {};
  for (const [id, c] of Object.entries(out.cards || {})) {
    if (!c || typeof c !== 'object') continue;
    if (c.deleted) { if (Date.now() - (c.updatedAt || 0) < KEEP_DELETED) cards[id] = c; continue; }
    cards[id] = { ...c, id, title: String(c.title ?? ''), pos: Number.isFinite(c.pos) ? c.pos : 1024 };
    for (const k of ['labels', 'tasks', 'links']) if (!Array.isArray(cards[id][k])) cards[id][k] = [];
  }
  out.cards = cards;
  return out;
}

// ---------- Tablero ----------
const boardEl = $('#board'), tabsEl = $('#tabs');

function cardHTML(c, where) {
  const p = progress(c), next = (c.tasks || []).find(t => !t.done);
  const labels = state.data.labels.filter(l => (c.labels || []).includes(l.id));
  const links = (c.links || []).length, notes = !!(c.notes || '').trim();
  return `<article class="card" data-id="${esc(c.id)}" tabindex="0" role="button">
    ${labels.length || where ? `<div class="card-labels">${labels.map(l => `<span><i class="dot" style="--c:${color(l.color)}"></i>${esc(l.name)}</span>`).join('')}${where ? `<em>${esc(where)}</em>` : ''}</div>` : ''}
    <div class="card-title">${esc(c.title) || 'Sin título'}</div>
    ${next ? `<div class="card-next"><i class="tick" data-tick="${esc(next.id)}" title="Marcar como hecha"></i><span>${esc(next.text)}</span></div>` : ''}
    ${p.n || links || notes ? `<div class="card-meta">
      ${p.n ? `<span class="bar ${p.done === p.n ? 'full' : ''}"><b style="width:${p.done / p.n * 100}%"></b></span><span aria-label="${p.done} de ${p.n} tareas">${p.done}/${p.n}</span>` : ''}
      ${links ? `<span class="ic" aria-label="${links} links">${I.link}${links}</span>` : ''}
      ${notes ? `<span class="ic" aria-label="Tiene notas">${I.notes}</span>` : ''}
    </div>` : ''}
  </article>`;
}

function renderBoard() {
  if (drag) { drag.stale = true; return; }
  const left = boardEl.scrollLeft, tops = Object.fromEntries($$('.col', boardEl).map(e => [e.dataset.col, $('.col-list', e).scrollTop]));
  const filtering = state.q || state.filter.size;
  const first = filtering ? found() : recent(), name = Object.fromEntries(columns().map(k => [k.id, k.name]));
  boardEl.innerHTML = `<section class="col recent" data-col="${RECENT}" aria-label="${filtering ? 'Resultados' : 'Recently'}">
      <header class="col-head"><h2 class="col-name">${filtering ? 'Resultados' : 'Recently'}</h2>${filtering ? `<span class="col-count">${first.length}</span>` : ''}</header>
      <div class="col-list">${first.map(c => cardHTML(c, name[colOf(c)])).join('')}<p class="col-empty">${filtering ? 'Nada coincide con el filtro.' : 'Los proyectos que abras van a aparecer acá.'}</p></div>
    </section>` + columns().map(k => {
    const all = inCol(k.id), vis = all.filter(matches);
    return `<section class="col" data-col="${esc(k.id)}" aria-label="${esc(k.name)}">
      <header class="col-head"><h2 class="col-name">${esc(k.name)}</h2><span class="col-count">${filtering ? `${vis.length} de ${all.length}` : all.length}</span>
        <button class="icon-btn" data-list="columns" aria-label="Editar columnas">${I.dots}</button></header>
      <div class="col-list">${vis.map(c => cardHTML(c)).join('')}<p class="col-empty">${filtering && all.length ? 'Nada coincide con el filtro.' : 'Sin proyectos.'}</p></div>
      <div class="col-foot">${state.composing === k.id ? `<form class="composer" data-compose="${esc(k.id)}">
          <textarea rows="2" placeholder="Nombre del proyecto" aria-label="Nombre del proyecto" enterkeyhint="done">${esc(state.draft)}</textarea>
          <div class="row"><button class="btn primary">Añadir</button><button type="button" class="icon-btn" data-cancel aria-label="Cancelar">✕</button></div>
        </form>` : `<button class="add-btn" data-add="${esc(k.id)}">+ Añadir proyecto</button>`}</div>
    </section>`;
  }).join('') + '<button class="new-col" data-list="columns" aria-label="Añadir columna" title="Añadir columna">+</button>';
  boardEl.scrollLeft = left;
  $$('.col', boardEl).forEach(e => { $('.col-list', e).scrollTop = tops[e.dataset.col] || 0; });
  renderTabs();
}
function renderTabs() {
  const i = currentCol();
  tabsEl.innerHTML = `<button class="tab tab-recent" data-tab="0" aria-label="Recently" aria-current="${i === 0}">${I.clock}</button>` + columns().map((k, n) => `<button class="tab" data-tab="${n + 1}" data-col="${esc(k.id)}" aria-current="${n + 1 === i}">${esc(k.name)}<small>${inCol(k.id).filter(matches).length}</small></button>`).join('');
}
function renderFilters() {
  const used = new Set(activeCards().flatMap(c => c.labels || []));
  for (const id of [...state.filter]) if (!state.data.labels.some(l => l.id === id)) state.filter.delete(id);
  $('#filters').innerHTML = state.data.labels.filter(l => used.has(l.id) || state.filter.has(l.id)).map(l =>
    `<button class="chip" data-filter="${esc(l.id)}" aria-pressed="${state.filter.has(l.id)}" style="--c:${color(l.color)}"><i></i>${esc(l.name)}</button>`).join('')
    + '<button class="chip plain" data-list="labels">Etiquetas</button>';
}
function render() { renderFilters(); renderBoard(); setSync(); }

const currentCol = () => Math.min(columns().length,      // 0 = Recently
  Math.max(0, Math.round(boardEl.scrollLeft / (boardEl.clientWidth || 1))));
function goCol(i, smooth = true) {
  const el = $$('.col', boardEl)[i]; if (!el) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  boardEl.scrollTo({ left: el.offsetLeft - boardEl.offsetLeft, behavior: smooth && !reduce ? 'smooth' : 'instant' });
}
boardEl.addEventListener('scroll', () => {
  if (isDesktop()) return;
  const i = currentCol();
  $$('.tab', tabsEl).forEach((t, n) => {
    const on = n === i, was = t.getAttribute('aria-current') === 'true';
    t.setAttribute('aria-current', on);
    if (on && !was && !drag?.hover) tabsEl.scrollTo({ left: t.offsetLeft - (tabsEl.clientWidth - t.offsetWidth) / 2, behavior: 'smooth' });
  });
}, { passive: true });
tabsEl.addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) goCol(+t.dataset.tab); });

// ---------- Añadir ----------
function compose(col) {
  if (state.composing !== col) state.draft = '';
  state.composing = col; renderBoard();
  const ta = $('.composer textarea'); ta?.focus({ preventScroll: !isDesktop() });
  if (ta && isDesktop()) ta.closest('.col').scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function submitComposer() {
  const col = state.composing, title = state.draft.trim().replace(/\s+/g, ' ');
  if (!title) return;
  state.q = ''; $('#q').value = '';
  addCard(title, col); state.draft = '';
  renderFilters(); compose(col);
  const l = $(`.col[data-col="${CSS.escape(col)}"] .col-list`); l.scrollTop = l.scrollHeight;
}
function tickTask(id, taskId) {
  const set = v => { const c = card(id), t = c?.tasks?.find(x => x.id === taskId); if (t) { t.done = v; touch(c); changed(); renderBoard(); } };
  set(true); toast('Tarea hecha', () => set(false));
}
function closeComposer() { state.composing = null; state.draft = ''; renderBoard(); }

boardEl.addEventListener('click', e => {
  if (suppressClick) { suppressClick = false; return; }
  const add = e.target.closest('[data-add]'); if (add) return compose(add.dataset.add);
  if (e.target.closest('[data-cancel]')) return closeComposer();
  const c = e.target.closest('.card'); if (!c) return;
  const tick = e.target.closest('[data-tick]'); if (tick) return tickTask(c.dataset.id, tick.dataset.tick);
  openCard(c.dataset.id);
});
boardEl.addEventListener('submit', e => { e.preventDefault(); submitComposer(); });
boardEl.addEventListener('input', e => { if (e.target.closest('.composer')) state.draft = e.target.value; });
boardEl.addEventListener('keydown', e => {
  if (e.target.closest('.composer')) {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitComposer(); }
    if (e.key === 'Escape') closeComposer();
  } else if (e.target.classList.contains('card') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openCard(e.target.dataset.id); }
});
$('#filters').addEventListener('click', e => {
  const b = e.target.closest('[data-filter]'); if (!b) return;
  const id = b.dataset.filter; state.filter.has(id) ? state.filter.delete(id) : state.filter.add(id);
  const x = $('#filters').scrollLeft; render(); $('#filters').scrollLeft = x;
});
$('#q').addEventListener('input', e => { state.q = e.target.value.trim(); e.target.closest('.search').classList.toggle('on', !!state.q); renderBoard(); });
$('#q').addEventListener('keydown', e => {
  if (e.key === 'Enter') e.target.blur();
  if (e.key === 'Escape') { e.target.value = ''; state.q = ''; e.target.closest('.search').classList.remove('on'); renderBoard(); e.target.blur(); }
});
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('dialog[open]') || e.target.matches('input, textarea')) return;
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
  if (e.key === 'n') { e.preventDefault(); const i = isDesktop() ? 0 : Math.max(0, currentCol() - 1); if (!isDesktop()) goCol(i + 1, false); compose(columns()[i].id); }
});
document.addEventListener('click', e => { const b = e.target.closest('[data-list]'); if (b) openList(b.dataset.list); });

// ---------- Arrastrar ----------
// Ratón: se arrastra directamente. Táctil: mantener pulsado, para no chocar con el scroll.
let drag = null, press = null, suppressClick = false;

boardEl.addEventListener('pointerdown', e => {
  suppressClick = false;
  const el = e.target.closest('.card');
  if (!el || e.button !== 0 || drag || press) return;
  press = { el, id: el.dataset.id, pid: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
  if (press.touch) press.timer = setTimeout(() => { if (press) startDrag(press.x, press.y); }, 260);
});
function cancelPress() { clearTimeout(press?.timer); press = null; }

function startDrag(x, y) {
  const { el, id, pid, touch: isTouch } = press; cancelPress();
  if (!el.isConnected) return;
  const r = el.getBoundingClientRect(), ghost = el.cloneNode(true), slot = document.createElement('div');
  ghost.classList.add('ghost-card'); ghost.removeAttribute('data-id'); ghost.setAttribute('aria-hidden', 'true');
  ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px';
  slot.className = 'slot'; slot.style.height = r.height + 'px';
  document.body.append(ghost); el.after(slot);
  const twins = $$('.card', boardEl).filter(c => c.dataset.id === id); twins.forEach(c => { c.style.display = 'none'; });   // en Recently hay una copia
  drag = { el, id, pid, ghost, slot, isTouch, dx: x - r.left, dy: y - r.top, x, y, edge: 0, hover: null };
  document.body.classList.add('dragging');
  suppressClick = true;
  if (isTouch) navigator.vibrate?.(12);
  moveDrag(x, y); drag.raf = requestAnimationFrame(autoScroll);
}
function moveDrag(x, y) {
  drag.x = x; drag.y = y;
  drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px) rotate(1.5deg)`;
  const under = document.elementFromPoint(x, y);
  // soltar sobre una pestaña (móvil): tras una pausa el tablero va a esa columna
  const tab = under?.closest('.tab[data-col]');
  if (tab !== drag.hover) {
    drag.hover?.classList.remove('drop'); clearTimeout(drag.tabTimer); drag.hover = tab || null;
    if (tab) { tab.classList.add('drop'); drag.tabTimer = setTimeout(() => goCol(+tab.dataset.tab), 380); }
  }
  if (tab) return;
  let col = under?.closest('.col:not(.recent)');
  if (!col && isDesktop()) col = $$('.col:not(.recent)', boardEl).find(c => { const r = c.getBoundingClientRect(); return x >= r.left - 7 && x <= r.right + 7; });
  if (!col) return;
  const list = $('.col-list', col);
  const before = $$('.card', list).filter(c => c.dataset.id !== drag.id).find(c => { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; });
  const ref = before || $('.col-empty', list);
  if (drag.slot.nextElementSibling !== ref || drag.slot.parentElement !== list) list.insertBefore(drag.slot, ref);
}
function autoScroll() {
  if (!drag) return;
  const { x, y } = drag, b = boardEl.getBoundingClientRect();
  if (isDesktop()) {
    const dx = x < b.left + 70 ? -1 : x > b.right - 70 ? 1 : 0;
    if (dx) { boardEl.scrollLeft += dx * 12; moveDrag(x, y); }
  } else {
    const edge = drag.hover ? 0 : x < 34 ? -1 : x > innerWidth - 34 ? 1 : 0;
    if (edge !== drag.edge) { drag.edge = edge; drag.edgeAt = performance.now(); }
    else if (edge && performance.now() - drag.edgeAt > 480) { drag.edgeAt = performance.now() + 350; goCol(currentCol() + edge); }
    const moved = boardEl.scrollLeft; if (moved !== drag.lastLeft) { drag.lastLeft = moved; moveDrag(x, y); }
  }
  const list = drag.slot.parentElement, r = list.getBoundingClientRect();
  if (y > r.top - 60 && y < r.bottom + 60 && x > r.left && x < r.right) {
    const dy = y < r.top + 50 ? -1 : y > r.bottom - 50 ? 1 : 0, t = list.scrollTop;
    if (dy) { list.scrollTop += dy * 9; if (list.scrollTop !== t) moveDrag(x, y); }
  }
  drag.raf = requestAnimationFrame(autoScroll);
}
function endDrag(commit) {
  const d = drag; drag = null;
  cancelAnimationFrame(d.raf); clearTimeout(d.tabTimer);
  document.body.classList.remove('dragging');
  let target = null;
  if (commit) {
    if (d.hover) { const id = d.hover.dataset.col; if (colOf(card(d.id)) !== id) target = { col: id }; }   // al final de esa columna
    else if (!d.slot.closest('.recent')) {
      const sib = (dir) => { let n = d.slot[dir]; while (n && (n.dataset.id === d.id || !n.classList.contains('card'))) n = n[dir]; return n?.dataset.id; };
      target = { col: d.slot.closest('.col').dataset.col, prev: sib('previousElementSibling'), next: sib('nextElementSibling') };
    }
  }
  d.ghost.remove(); d.slot.remove();
  const c = card(d.id);
  if (target && c && !c.deleted) {
    const l = inCol(target.col).filter(matches), i = l.indexOf(c);
    const samePlace = i >= 0 && !d.hover && l[i - 1]?.id === target.prev && l[i + 1]?.id === target.next;
    if (!samePlace) c.usedAt = Date.now();
    if (!samePlace) placeCard(d.id, target.col, target.prev, target.next);
  }
  render();
  setTimeout(() => { suppressClick = false; }, 60);
}
addEventListener('pointermove', e => {
  if (press && e.pointerId === press.pid) {
    const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.touch) { if (far > 9) cancelPress(); }
    else if (far > 5) startDrag(press.x, press.y);
  }
  if (drag && e.pointerId === drag.pid) moveDrag(e.clientX, e.clientY);
});
addEventListener('pointerup', e => { if (press?.pid === e.pointerId) cancelPress(); if (drag?.pid === e.pointerId) endDrag(true); });
addEventListener('pointercancel', e => { if (press?.pid === e.pointerId) cancelPress(); if (drag?.pid === e.pointerId) endDrag(false); });
addEventListener('keydown', e => { if (drag && e.key === 'Escape') { e.preventDefault(); endDrag(false); } }, true);
addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });   // ya levantada: el dedo mueve la tarjeta, no la página
boardEl.addEventListener('contextmenu', e => { if (drag || press?.touch) e.preventDefault(); });

// Reordenar filas (tareas, columnas, etiquetas) desde el tirador, o con ↑ ↓
function sortable(root, onMove) {
  let s = null;
  const ids = ul => $$('[data-row]', ul).map(x => x.dataset.row);
  root.addEventListener('pointerdown', e => {
    const g = e.target.closest('.grip'); if (!g || e.button !== 0) return;
    const li = g.closest('[data-row]'); s = { li, ul: li.parentElement, pid: e.pointerId, before: ids(li.parentElement).join() };
    document.activeElement?.blur(); li.classList.add('lift'); g.setPointerCapture(e.pointerId); e.preventDefault();
  });
  root.addEventListener('pointermove', e => {
    if (!s || e.pointerId !== s.pid) return;
    const rows = $$('[data-row]', s.ul), i = rows.indexOf(s.li);
    const up = rows[i - 1], dn = rows[i + 1], mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    if (up && e.clientY < mid(up)) s.ul.insertBefore(s.li, up);
    else if (dn && e.clientY > mid(dn)) s.ul.insertBefore(dn, s.li);
  });
  const end = e => {
    if (!s || e.pointerId !== s.pid) return;
    const { li, ul, before } = s; s = null; li.classList.remove('lift');
    if (ids(ul).join() !== before) onMove(ids(ul));
  };
  root.addEventListener('pointerup', end); root.addEventListener('pointercancel', end);
  root.addEventListener('keydown', e => {
    const g = e.target.closest?.('.grip'); if (!g || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const li = g.closest('[data-row]'), rows = $$('[data-row]', li.parentElement), o = rows[rows.indexOf(li) + (e.key === 'ArrowUp' ? -1 : 1)];
    if (!o) return;
    li.parentElement.insertBefore(...(e.key === 'ArrowUp' ? [li, o] : [o, li]));
    onMove(ids(li.parentElement)); g.focus();
  });
}
const reorder = (arr, ids) => ids.map(id => arr.find(x => x.id === id)).filter(Boolean);

// ---------- Proyecto ----------
const cardDlg = $('#cardDlg'), cardBody = $('#cardBody');
const fit = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };

const taskRow = t => `<li class="row-item ${t.done ? 'done' : ''}" data-row="${esc(t.id)}">
  <button class="grip" aria-label="Reordenar tarea">${I.grip}</button>
  <button class="check" role="checkbox" aria-checked="${!!t.done}" aria-label="Hecha"><i>${I.check}</i></button>
  <textarea rows="1" data-task aria-label="Tarea" enterkeyhint="done">${esc(t.text)}</textarea>
  <button class="row-act" data-del-task aria-label="Eliminar tarea">${I.x}</button></li>`;
const linkRow = l => { const u = safeUrl(l.url); return `<li class="row-item mid" data-link="${esc(l.id)}">
  <div class="link-main"><input data-link-name value="${esc(l.name)}" aria-label="Nombre del link" autocomplete="off" enterkeyhint="done"><small>${esc(prettyUrl(l.url))}</small></div>
  ${u ? `<a class="row-act link-open" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir ${esc(l.name)}">${I.open}</a>` : ''}
  <button class="row-act" data-del-link aria-label="Eliminar link">${I.x}</button></li>`; };

function renderCard() {
  const c = card(state.open); if (!c) return;
  const top = cardBody.scrollTop;
  cardBody.innerHTML = `
    <div class="sheet-head"><div class="seg" role="group" aria-label="Columna">${columns().map(k => `<button data-move="${esc(k.id)}" aria-pressed="${k.id === colOf(c)}">${esc(k.name)}</button>`).join('')}</div>
      <button class="icon-btn" data-close aria-label="Cerrar">✕</button></div>
    <textarea class="title-input" id="cTitle" rows="1" placeholder="Nombre del proyecto" aria-label="Nombre" enterkeyhint="done">${esc(c.title)}</textarea>
    <div class="field">
      <div class="field-head"><span>Etiquetas</span><button class="link-btn" data-list="labels">Editar</button></div>
      <div class="chips">${state.data.labels.map(l => `<button class="chip" data-label="${esc(l.id)}" aria-pressed="${c.labels.includes(l.id)}" style="--c:${color(l.color)}"><i></i>${esc(l.name)}</button>`).join('')}</div>
    </div>
    <div class="field">
      <div class="field-head"><span>Tareas</span><span class="bar"><b></b></span><small id="cCount"></small></div>
      <ul class="rows" id="cTasks">${c.tasks.map(taskRow).join('')}
        <li class="row-item row-add"><span class="plus" aria-hidden="true">+</span><textarea rows="1" id="cNewTask" placeholder="Añadir tarea" aria-label="Añadir tarea" enterkeyhint="enter"></textarea></li></ul>
    </div>
    <div class="field">
      <div class="field-head"><span>Links</span></div>
      <ul class="rows" id="cLinks">${c.links.map(linkRow).join('')}
        <li class="row-item row-add"><span class="plus" aria-hidden="true">+</span><input id="cNewLink" type="text" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="Pegar un link" aria-label="Pegar un link" enterkeyhint="done"></li></ul>
      <p class="small err" id="cLinkErr" role="status" hidden></p>
    </div>
    <div class="field">
      <div class="field-head"><span>Notas</span></div>
      <textarea class="notes" id="cNotes" aria-label="Notas" placeholder="Ideas, contexto, próximos pasos…">${esc(c.notes)}</textarea>
    </div>
    <div class="field"><div class="row-btns" style="margin:0"><button class="btn ghost" data-archive>Archivar</button><button class="btn ghost red" data-delete>Eliminar</button></div></div>`;
  updateCount();
  $$('textarea', cardBody).forEach(fit);
  cardBody.scrollTop = top;
}
function updateCount() {
  const p = progress(card(state.open)), bar = $('.field-head .bar', cardBody);
  bar.hidden = !p.n; bar.classList.toggle('full', p.n > 0 && p.done === p.n);
  $('b', bar).style.width = p.n ? p.done / p.n * 100 + '%' : 0;
  $('#cCount').textContent = p.n ? `${p.done}/${p.n}` : '';
}
function openCard(id) {
  if (!card(id) || card(id).deleted) return;
  state.open = id; renderCard(); cardDlg.showModal(); cardBody.scrollTop = 0;
  $$('textarea', cardBody).forEach(fit);
  card(id).usedAt = Date.now(); changed();
}
function editCard(fn) { const c = card(state.open); if (!c) return; fn(c); touch(c); changed(); }

// lo que quedó escrito sin confirmar también se guarda
function flushCard() {
  if (!state.open) return;
  addTasks($('#cNewTask')?.value); if ($('#cNewLink')?.value.trim()) addLink(true);
}
function addTasks(text) {
  const lines = String(text || '').split('\n').map(s => s.replace(/^\s*(?:[-*•]\s+)?(?:\[[ x]?\]\s+)?/i, '').trim()).filter(Boolean);
  if (!lines.length) return;
  const items = lines.map(t => ({ id: uid(), text: t, done: false }));
  editCard(c => c.tasks.push(...items));
  const add = $('#cTasks .row-add');
  add.insertAdjacentHTML('beforebegin', items.map(taskRow).join(''));
  $$('#cTasks [data-task]').slice(-items.length).forEach(fit);
  $('#cNewTask').value = ''; fit($('#cNewTask')); updateCount();
}
function addLink(quiet) {
  const i = $('#cNewLink'), url = safeUrl(i.value), err = $('#cLinkErr');
  if (!i.value.trim()) { err.hidden = true; return; }
  if (!url || !/[.:@]/.test(i.value.trim())) { if (!quiet) { err.textContent = 'Eso no parece un link. Probá con la dirección completa.'; err.hidden = false; } return; }
  const l = { id: uid(), name: linkName(url), url };
  editCard(c => c.links.push(l));
  $('#cLinks .row-add').insertAdjacentHTML('beforebegin', linkRow(l));
  i.value = ''; err.hidden = true;
}

cardBody.addEventListener('input', e => {
  const t = e.target;
  if (t.tagName === 'TEXTAREA') fit(t);
  if (t.id === 'cTitle') editCard(c => { c.title = t.value.replace(/\s*\n\s*/g, ' '); });
  else if (t.id === 'cNotes') editCard(c => { c.notes = t.value; });
  else if (t.id === 'cNewTask' && t.value.includes('\n')) addTasks(t.value);       // pegar una lista crea varias tareas
  else if (t.matches('[data-task]')) editCard(c => { const x = c.tasks.find(k => k.id === t.closest('li').dataset.row); if (x) x.text = t.value.replace(/\n/g, ' '); });
  else if (t.matches('[data-link-name]')) editCard(c => { const x = c.links.find(k => k.id === t.closest('li').dataset.link); if (x) x.name = t.value; });
});
cardBody.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const t = e.target;
  if (t.id === 'cNewTask') { e.preventDefault(); addTasks(t.value); t.focus(); }
  else if (t.id === 'cNewLink') { e.preventDefault(); addLink(); }
  else if (t.id === 'cTitle' || t.matches('[data-task], [data-link-name]')) { e.preventDefault(); t.blur(); }
});
cardBody.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'cNewLink') addLink();
  if (t.matches('[data-task]') && !t.value.trim()) removeTask(t.closest('li'));
});
function removeTask(li) {
  const id = li.dataset.row; if (!li.isConnected) return;
  li.remove(); editCard(c => { c.tasks = c.tasks.filter(t => t.id !== id); }); updateCount();
}
cardBody.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const c = card(state.open);
  if (b.dataset.move) {
    if (b.dataset.move !== colOf(c)) c.usedAt = Date.now(), placeCard(c.id, b.dataset.move);
    $$('[data-move]', cardBody).forEach(x => x.setAttribute('aria-pressed', x === b));
  } else if (b.dataset.label) {
    const id = b.dataset.label, on = !c.labels.includes(id);
    editCard(c => { c.labels = on ? [...c.labels, id] : c.labels.filter(x => x !== id); });
    b.setAttribute('aria-pressed', on);
  } else if (b.classList.contains('check')) {
    const li = b.closest('li'), on = b.getAttribute('aria-checked') !== 'true';
    editCard(c => { const t = c.tasks.find(t => t.id === li.dataset.row); if (t) t.done = on; });
    b.setAttribute('aria-checked', on); li.classList.toggle('done', on); updateCount();
  } else if ('delTask' in b.dataset) removeTask(b.closest('li'));
  else if ('delLink' in b.dataset) { const li = b.closest('li'); editCard(c => { c.links = c.links.filter(l => l.id !== li.dataset.link); }); li.remove(); }
  else if ('archive' in b.dataset) {
    flushCard(); editCard(c => { c.archived = true; }); cardDlg.close();
    toast('Proyecto archivado', () => { const k = card(c.id); k.archived = false; touch(k); changed(); render(); });
  } else if ('delete' in b.dataset) { flushCard(); cardDlg.close(); deleteCard(c.id); }
});
sortable(cardBody, ids => editCard(c => { c.tasks = reorder(c.tasks, ids); }));
cardDlg.addEventListener('close', () => { flushCard(); state.open = null; render(); });

function deleteCard(id) {
  const old = card(id);
  state.data.cards[id] = { id, deleted: true, updatedAt: Math.max(Date.now(), (old.updatedAt || 0) + 1) };
  changed(); render();
  toast('Proyecto eliminado', () => { const now = card(id)?.updatedAt || 0; state.data.cards[id] = { ...old }; state.data.cards[id].updatedAt = Math.max(Date.now(), now + 1); changed(); render(); if (state.list === 'archive') renderList(); });
}

// ---------- Columnas, etiquetas, archivados ----------
const listDlg = $('#listDlg'), listBody = $('#listBody');
const stamp = k => { state.data[k + 'UpdatedAt'] = Math.max(Date.now(), (state.data[k + 'UpdatedAt'] || 0) + 1); changed(); };

function openList(kind) { state.list = kind; renderList(); if (!listDlg.open) listDlg.showModal(); listBody.scrollTop = 0; }
function renderList() {
  const head = t => `<div class="sheet-head"><h2>${t}</h2><button class="icon-btn" data-close aria-label="Cerrar">✕</button></div>`;
  const add = ph => `<li class="row-item row-add"><span class="plus" aria-hidden="true">+</span><input id="lNew" placeholder="${ph}" aria-label="${ph}" autocomplete="off" enterkeyhint="done"></li>`;
  if (state.list === 'archive') {
    const l = allCards().filter(c => c.archived).sort((a, b) => b.updatedAt - a.updatedAt);
    listBody.innerHTML = head('Archivados') + (l.length ? `<ul class="rows">${l.map(c => `<li class="row-item mid" data-arch="${esc(c.id)}"><div class="arch-main">${esc(c.title) || 'Sin título'}</div><button class="link-btn" data-restore>Restaurar</button><button class="row-act" data-arch-del aria-label="Eliminar">${I.x}</button></li>`).join('')}</ul>` : '<p class="muted">Cuando archives un proyecto va a aparecer acá, por si lo querés recuperar.</p>');
  } else if (state.list === 'columns') {
    listBody.innerHTML = head('Columnas') + `<ul class="rows">${columns().map(k => `<li class="row-item mid" data-row="${esc(k.id)}"><button class="grip" aria-label="Reordenar columna">${I.grip}</button><input data-name value="${esc(k.name)}" aria-label="Nombre de la columna" autocomplete="off" enterkeyhint="done">${columns().length > 1 ? `<button class="row-act" data-del aria-label="Eliminar ${esc(k.name)}">${I.x}</button>` : ''}</li>`).join('')}${add('Añadir columna')}</ul>
      <p class="small muted">Si eliminás una columna, sus proyectos pasan a la de al lado.</p>`;
  } else {
    listBody.innerHTML = head('Etiquetas') + `<ul class="rows">${state.data.labels.map(l => `<li class="row-item mid" data-row="${esc(l.id)}"><button class="grip" aria-label="Reordenar etiqueta">${I.grip}</button><button class="swatch" data-color style="--c:${color(l.color)}" aria-label="Cambiar color"><i></i></button><input data-name value="${esc(l.name)}" aria-label="Nombre de la etiqueta" autocomplete="off" enterkeyhint="done"><button class="row-act" data-del aria-label="Eliminar ${esc(l.name)}">${I.x}</button></li>`).join('')}${add('Añadir etiqueta')}</ul>
      <p class="small muted">Tocá el círculo para cambiar el color.</p>`;
  }
}
const listArr = () => state.data[state.list];
function addToList() {
  const i = $('#lNew', listBody), name = i?.value.trim(); if (!name) return false;
  const used = state.data.labels.map(l => l.color);
  listArr().push(state.list === 'columns' ? { id: uid(), name } : { id: uid(), name, color: PALETTE.find(c => !used.includes(c)) || PALETTE[listArr().length % PALETTE.length] });
  stamp(state.list); renderList(); return true;
}
listBody.addEventListener('input', e => {
  if (!e.target.matches('[data-name]') || !e.target.value.trim()) return;
  const x = listArr().find(k => k.id === e.target.closest('li').dataset.row); if (x) { x.name = e.target.value.trim(); stamp(state.list); }
});
listBody.addEventListener('change', e => {
  if (e.target.matches('[data-name]') && !e.target.value.trim()) e.target.value = listArr().find(k => k.id === e.target.closest('li').dataset.row)?.name || '';
});
listBody.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  if (e.target.id === 'lNew') { if (addToList()) $('#lNew', listBody).focus(); } else e.target.blur();
});
listBody.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const arch = b.closest('[data-arch]')?.dataset.arch;
  if ('restore' in b.dataset) { const c = card(arch); c.archived = false; touch(c); changed(); renderList(); return; }
  if ('archDel' in b.dataset) { deleteCard(arch); renderList(); return; }
  const id = b.closest('[data-row]')?.dataset.row, arr = listArr(), i = arr?.findIndex(k => k.id === id);
  if ('color' in b.dataset) {
    const l = arr[i]; l.color = PALETTE[(PALETTE.indexOf(color(l.color)) + 1) % PALETTE.length];
    b.style.setProperty('--c', l.color); stamp('labels');
  } else if ('del' in b.dataset) {
    const kind = state.list, gone = arr[i];
    let moved = [];
    if (kind === 'columns') {
      const to = (arr[i - 1] || arr[i + 1]).id; moved = inCol(id).map(c => ({ id: c.id, pos: c.pos }));
      moved.forEach(m => placeCard(m.id, to));
    }
    arr.splice(arr.indexOf(gone), 1); stamp(kind); renderList();
    toast(kind === 'columns' ? 'Columna eliminada' : 'Etiqueta eliminada', () => {
      state.data[kind].splice(i, 0, gone);
      moved.forEach(m => { const c = card(m.id); if (c && !c.deleted) { c.col = id; c.pos = m.pos; c.movedAt = Math.max(Date.now(), c.movedAt + 1); } });
      stamp(kind); if (state.list === kind) renderList(); if (state.open) renderCard(); render();
    });
  }
});
sortable(listBody, ids => { state.data[state.list] = reorder(listArr(), ids); stamp(state.list); });
listDlg.addEventListener('close', () => { if (state.list !== 'archive') addToList(); state.list = null; if (state.open) renderCard(); render(); });

// ---------- Aviso con deshacer ----------
let toastTimer, undoFn;
function toast(msg, undo) {
  const t = $('#toast'); ([...$$('dialog[open]')].at(-1) || document.body).append(t);   // dentro del diálogo abierto, si no queda inerte
  $('#toastMsg').textContent = msg; undoFn = undo; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() { $('#toast').hidden = true; undoFn = null; }
$('#toastUndo').addEventListener('click', () => { const f = undoFn; hideToast(); f?.(); });

// ---------- Diálogos ----------
$$('dialog.sheet').forEach(d => {
  let down = null;
  d.addEventListener('pointerdown', e => { down = e.target; });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) d.close();
    else if (e.target === d && down === d && d.id !== 'welcome') d.close();          // tocar fuera cierra
  });
  d.addEventListener('close', () => { if (d.contains($('#toast'))) document.body.append($('#toast')); });
});
// teclado en pantalla: deja sitio para que el campo no quede tapado
const vv = window.visualViewport;
vv?.addEventListener('resize', () => {
  const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop);
  document.documentElement.style.setProperty('--kb', (kb > 80 ? kb : 0) + 'px');
  if (kb > 80) document.activeElement?.closest?.('.sheet-inner') && document.activeElement.scrollIntoView({ block: 'center' });
});

// ---------- Sync con GitHub ----------
function b64enc(str) { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
function b64dec(b64) { const s = atob(b64.replace(/\s/g, '')); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); }
const gh = (path, opts = {}) => fetch(`https://api.github.com/repos/${state.cfg.repo}/contents/${path}`, {
  cache: 'no-store', ...opts,
  headers: { Authorization: `Bearer ${state.cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
});
async function pull() {
  const r = await gh(DATA_PATH);
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error(r.status === 401 ? 'Token inválido o vencido' : r.status === 403 ? 'El token no tiene acceso al repo' : `GitHub respondió ${r.status}`);
  const j = await r.json();
  return { data: JSON.parse(b64dec(j.content)), sha: j.sha };
}
// Se combina proyecto por proyecto: gana la versión más nueva de cada uno; contenido y posición por separado.
function merge(local, remote) {
  if (!remote) return normalize(local);
  const r = normalize(remote), out = { ...r, cards: { ...r.cards } };
  for (const [id, l] of Object.entries(local.cards)) {
    const o = r.cards[id];
    if (!o) { if (!l.deleted || Date.now() - l.updatedAt < KEEP_DELETED) out.cards[id] = l; continue; }
    const content = (l.updatedAt || 0) > (o.updatedAt || 0) ? l : o;
    if (content.deleted || l.deleted || o.deleted) { out.cards[id] = content; continue; }
    const place = (l.movedAt || 0) > (o.movedAt || 0) ? l : o, usedAt = Math.max(l.usedAt || 0, o.usedAt || 0);
    out.cards[id] = content === place ? content : { ...content, col: place.col, pos: place.pos, movedAt: place.movedAt };
    if ((out.cards[id].usedAt || 0) !== usedAt) out.cards[id] = { ...out.cards[id], usedAt };
  }
  for (const k of ['columns', 'labels']) if ((local[k + 'UpdatedAt'] || 0) > (r[k + 'UpdatedAt'] || 0)) { out[k] = local[k]; out[k + 'UpdatedAt'] = local[k + 'UpdatedAt']; }
  return out;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let syncing = null, syncTimer = null, syncErr = '';
function scheduleSync() { clearTimeout(syncTimer); if (state.cfg.token) syncTimer = setTimeout(sync, 2500); }
function sync() {
  if (!state.cfg.token || !state.cfg.repo) { setSync(); return Promise.resolve(); }
  return syncing ??= doSync().finally(() => { syncing = null; setSync(); if (state.dirty && state.sync === 'ok') scheduleSync(); });
}
async function doSync() {
  clearTimeout(syncTimer);
  state.sync = 'busy'; setSync();
  try {
    let merged, rev;
    for (let attempt = 0; ; attempt++) {
      const { data: remote, sha } = await pull();
      rev = state.rev; merged = merge(state.data, remote);
      if (remote && same(merged, remote)) break;
      const r = await gh(DATA_PATH, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Projectpool: actualización ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, content: b64enc(JSON.stringify(merged, null, 1) + '\n'), ...(sha ? { sha } : {}) }) });
      if (r.ok) break;
      if ((r.status === 409 || r.status === 422) && attempt < 3) { await new Promise(f => setTimeout(f, 300 * (attempt + 1))); continue; }   // otro dispositivo guardó en el medio
      throw new Error(r.status === 403 || r.status === 404 ? `El token no tiene acceso de escritura a ${state.cfg.repo}` : `Error al guardar (${r.status})`);
    }
    const before = JSON.stringify(state.data);
    state.data = rev === state.rev ? merged : merge(state.data, merged);
    saveJSON(LS.data, state.data);
    state.dirty = rev !== state.rev; saveJSON(LS.dirty, state.dirty);
    state.sync = 'ok'; syncErr = ''; state.lastSync = new Date();
    if (JSON.stringify(state.data) !== before) refresh();
  } catch (e) {
    state.sync = navigator.onLine ? 'err' : 'offline';
    syncErr = navigator.onLine ? (e instanceof TypeError ? 'No se pudo conectar con GitHub' : e.message || 'Error') : 'Sin conexión';
  }
}
// llegaron cambios de otro dispositivo: se repinta sin cortar lo que se esté escribiendo
function refresh() {
  const typing = document.activeElement?.matches('input, textarea') ? document.activeElement : null;
  if (!typing?.closest('#board')) { renderFilters(); renderBoard(); }
  if (state.open) { if (!card(state.open) || card(state.open).deleted) { state.open = null; cardDlg.close(); } else if (!typing) renderCard(); }
  if (state.list && !typing) renderList();
}
function setSync() {
  const b = $('#syncBtn'), l = $('#syncLabel');
  let st, txt;
  if (!state.cfg.token) { st = 'local'; txt = 'Solo local'; }
  else if (state.sync === 'busy') { st = 'busy'; txt = 'Sincronizando'; }
  else if (state.sync === 'err' || state.sync === 'offline') { st = 'err'; txt = state.sync === 'offline' ? 'Sin conexión' : 'Error'; }
  else if (state.dirty) { st = 'dirty'; txt = 'Sin guardar'; }
  else if (state.sync === 'ok') { st = 'ok'; txt = 'Guardado'; }
  else { st = 'idle'; txt = '—'; }
  b.dataset.state = st; l.textContent = txt;
  b.title = syncErr || (state.lastSync ? `Última sincronización ${state.lastSync.toLocaleTimeString('es-ES')}` : txt);
}
$('#syncBtn').addEventListener('click', () => { if (!state.cfg.token || state.sync === 'err') openSettings(); if (state.cfg.token) sync(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' || state.dirty) sync(); });
addEventListener('focus', () => { if (!state.lastSync || Date.now() - state.lastSync > 15000) sync(); });
addEventListener('online', sync);

// ---------- Ajustes y bienvenida ----------
const settingsDlg = $('#settings'), welcomeDlg = $('#welcome');
$$('[data-token-link]').forEach(a => { a.href = TOKEN_URL; });
function openSettings() {
  $('#cfgRepo').value = state.cfg.repo || DEFAULT_REPO;
  $('#cfgToken').value = state.cfg.token || '';
  $('#cfgStatus').textContent = syncErr || (state.cfg.token ? (state.lastSync ? `Sincronizado a las ${state.lastSync.toLocaleTimeString('es-ES')}` : '') : 'Sin token: los datos solo viven en este dispositivo.');
  if (!settingsDlg.open) settingsDlg.showModal();
}
$('#openSettings').addEventListener('click', openSettings);

async function connect(repo, token, statusEl) {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, '');
  token = token.replace(/[\s\u200B-\u200D\uFEFF"'`]/g, '').replace(/^Bearer/i, '');  // limpia espacios, caracteres invisibles y comillas al pegar
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { statusEl.textContent = 'Repo con formato usuario/repo'; return false; }
  if (!token) { statusEl.textContent = 'Falta el token'; return false; }
  await syncing;
  state.cfg = { repo, token }; saveJSON(LS.cfg, state.cfg);
  statusEl.textContent = 'Conectando…';
  await sync();
  if (state.sync === 'ok') { statusEl.textContent = 'Conectado ✓'; render(); return true; }
  statusEl.textContent = syncErr; return false;
}
$('#cfgSave').addEventListener('click', () => connect($('#cfgRepo').value, $('#cfgToken').value, $('#cfgStatus')));
$('#forgetBtn').addEventListener('click', () => {
  state.cfg = {}; saveJSON(LS.cfg, {}); state.sync = 'idle'; syncErr = '';
  $('#cfgToken').value = ''; $('#cfgStatus').textContent = 'Token borrado de este dispositivo.'; setSync();
});
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.data, null, 1)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `projectpool-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#importInput').addEventListener('change', async e => {
  const f = e.target.files?.[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d || typeof d.cards !== 'object' || !Array.isArray(d.columns)) throw new Error();
    const now = Date.now(), n = normalize(d);
    for (const c of Object.values(n.cards)) c.updatedAt = c.movedAt = now;
    for (const id of Object.keys(state.data.cards)) n.cards[id] ??= { id, deleted: true, updatedAt: now };   // importar reemplaza el tablero
    n.columnsUpdatedAt = n.labelsUpdatedAt = now;
    const old = state.data; state.data = n; changed(); render(); $('#cfgStatus').textContent = '';
    toast('Tablero importado', () => {
      const t = Date.now() + 1, back = structuredClone(old);
      for (const c of Object.values(back.cards)) { c.updatedAt = t; if (!c.deleted) c.movedAt = t; }
      for (const id of Object.keys(state.data.cards)) back.cards[id] ??= { id, deleted: true, updatedAt: t };
      back.columnsUpdatedAt = back.labelsUpdatedAt = t; state.data = back; changed(); render();
    });
  } catch { $('#cfgStatus').textContent = 'El archivo no tiene el formato esperado.'; }
  e.target.value = '';
});

const wStatus = $('#wStatus');
const serviciosToken = () => loadJSON(SERVICIOS_CFG, {})?.token;
async function welcomeConnect(token) { if (await connect($('#wRepo').value, token, wStatus)) welcomeDlg.close(); }
$('#wConnect').addEventListener('click', () => welcomeConnect($('#wToken').value));
$('#wReuseBtn').addEventListener('click', () => welcomeConnect(serviciosToken() || ''));
$('#wLocal').addEventListener('click', () => { state.cfg = {}; saveJSON(LS.cfg, {}); syncErr = ''; state.sync = 'idle'; setSync(); saveJSON(LS.local, true); welcomeDlg.close(); });
$('#wToken').addEventListener('keydown', e => { if (e.key === 'Enter') welcomeConnect(e.target.value); });

// ---------- Inicio ----------
state.data = normalize(state.data);
render();
if (state.cfg.token) sync();
else if (!loadJSON(LS.local, false)) {
  $('#wRepo').value = DEFAULT_REPO; $('#wReuse').hidden = !serviciosToken();
  welcomeDlg.showModal();
}
let wide = isDesktop(), rT;
addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (wide !== isDesktop()) { wide = isDesktop(); renderBoard(); } }, 150); });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
