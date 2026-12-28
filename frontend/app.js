// ===== App Familiale Partagé - Application =====
const API = ''; // même origine
let token = localStorage.getItem('app_token');
let currentUser = JSON.parse(localStorage.getItem('app_user') || 'null');
let allMembers = [];
let allCategories = [];
let allExternalCals = [];
let visibleExternal = new Set(JSON.parse(localStorage.getItem('appdada_ext_visible') || 'null') || []);
let allEvents = [];
let visibleCalendars = new Set();   // ids membres
let visibleCategories = new Set();  // ids catégories
let showHolidays = false;
let currentDate = new Date(); // mois affiché
let selectedDay = new Date();
let viewMode = 'month'; // 'month' | 'week' | 'day'

const $ = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);

// ===== Helpers API =====
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': 'Bearer ' + token } : {}),
        ...(() => { const dn = localStorage.getItem('app_device_name'); return dn ? { 'X-Device-Name': dn } : {}; })(),
        ...(opts.headers || {})
      }
    });
  } catch (e) {
    // TypeError = échec réseau (serveur injoignable, DNS, TLS rejeté...)
    throw new Error('🌐 Serveur injoignable — vérifie ta connexion et réessaie dans un instant.');
  }
  if (res.status === 401 && token) { logout(); throw new Error('Session expirée'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}

const MONTHS = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
const DAYS = ['LUN.','MAR.','MER.','JEU.','VEN.','SAM.','DIM.'];
const DAYS_FULL = ['Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi','Dimanche'];

function fmtDate(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function toLocalInput(iso) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

// ===== Auth =====
async function login(email, password) {
  const headers = { 'Content-Type': 'application/json' };
  const devName = localStorage.getItem('app_device_name');
  if (devName) headers['X-Device-Name'] = devName;
  const data = await api('/api/login', { method: 'POST', headers, body: JSON.stringify({ email, password }) });
  token = data.token;
  currentUser = data.user;
  localStorage.setItem('app_token', token);
  localStorage.setItem('app_user', JSON.stringify(currentUser));
  showApp();
}

function logout() {
  api('/api/logout', { method: 'POST' }).catch(() => {});
  token = null; currentUser = null;
  localStorage.removeItem('app_token');
  localStorage.removeItem('app_user');
  $('#login-page').classList.remove('hidden');
  $('#app').classList.add('hidden');
}

async function showApp() {
  $('#login-page').classList.add('hidden');
  $('#app').classList.remove('hidden');
  renderTopbarAvatar();
  // Badge utilisateur (menu profil)
  const badge = $('#user-badge');
  badge.title = currentUser.name + ' (' + currentUser.role + ') — clic pour le thème';
  badge.style.border = `1px solid ${currentUser.color}`;
  // Admin voit la section admin
  if (currentUser.role === 'admin') $('#admin-section').classList.remove('hidden');
  // Charge les réglages (zone scolaire + SMTP)
  try {
    const s = await api('/api/settings');
    if (s.school_zone) { schoolZone = s.school_zone; const sel = $('#school-zone'); if (sel) sel.value = s.school_zone; const lbl = $('#holiday-zone-label'); if (lbl) lbl.textContent = 'Fériés & vacances Zone ' + s.school_zone; }
    const set = (id, v) => { const el = $(id); if (el && v) el.value = v; };
    set('#set-public-url', s.public_url);
    set('#set-smtp-host', s.smtp_host);
    set('#set-smtp-port', s.smtp_port);
    set('#set-smtp-secure', s.smtp_secure);
    set('#set-smtp-user', s.smtp_user);
    set('#set-smtp-from', s.smtp_from);
    // ne pas pré-remplir le mot de passe SMTP (laisse vide = inchangé)
  } catch {}
  await loadMembers();
  renderSidebar();
  await loadEvents();
  renderCalendar();
  renderMiniCal();
}

// ===== Membres =====
async function loadMembers() {
  allMembers = await api('/api/members');
  try { allCategories = await api('/api/categories'); } catch { allCategories = []; }
  try { allExternalCals = await api('/api/external-calendars'); } catch { allExternalCals = []; }
  visibleCalendars = new Set(allMembers.map(m => m.id));
  visibleCategories = new Set(allCategories.map(c => c.id));
  if (!localStorage.getItem('appdada_ext_visible')) visibleExternal = new Set(allExternalCals.map(c => c.id));
}

function renderSidebar() {
  const myList = $('#my-calendars');
  myList.innerHTML = '';
  allMembers.forEach(m => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="cal-dot" style="background:${m.color}"></span> ${m.name} <input type="checkbox" class="cal-check" ${visibleCalendars.has(m.id)?'checked':''} data-id="${m.id}">`;
    const cb = li.querySelector('input');
    cb.addEventListener('change', () => {
      if (cb.checked) visibleCalendars.add(m.id); else visibleCalendars.delete(m.id);
      renderCalendar();
    });
    // clic sur la ligne = coche/décoche la case (multi-sélection)
    li.addEventListener('click', (e) => {
      if (e.target !== cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); }
    });
    myList.appendChild(li);
  });
  // Catégories dans "Autres agendas" (l'entrée Fériés & vacances reste en haut de liste)
  const sharedList = $('#shared-calendars');
  if (sharedList) {
    const holidaysLi = $('#li-holidays');
    sharedList.innerHTML = '';
    if (holidaysLi) sharedList.appendChild(holidaysLi);
    allCategories.forEach(c => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="cal-dot" style="background:${c.color}"></span> ${c.name} <input type="checkbox" class="cal-check" ${visibleCategories.has(c.id)?'checked':''} data-cat="${c.id}">`;
      const cb = li.querySelector('input');
      cb.addEventListener('change', () => {
        if (cb.checked) visibleCategories.add(c.id); else visibleCategories.delete(c.id);
        renderCalendar();
      });
      li.addEventListener('click', (e) => { if (e.target !== cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); } });
      sharedList.appendChild(li);
    });
    // Calendriers externes (iCal)
    allExternalCals.forEach(c => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="cal-dot" style="background:${c.color}"></span> 🌐 ${c.name} <input type="checkbox" class="cal-check" ${visibleExternal.has(c.id)?'checked':''} data-ext="${c.id}">` +
        (currentUser.role === 'admin' || c.added_by === currentUser.id ? `<button class="mini-btn ext-del" data-id="${c.id}" title="Supprimer" style="margin-left:.3rem">🗑</button>` : '');
      const cb = li.querySelector('input');
      cb.addEventListener('change', () => {
        if (cb.checked) visibleExternal.add(c.id); else visibleExternal.delete(c.id);
        localStorage.setItem('appdada_ext_visible', JSON.stringify([...visibleExternal]));
        renderCalendar();
      });
      li.addEventListener('click', (e) => { if (e.target !== cb && !e.target.classList.contains('ext-del')) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); } });
      li.querySelectorAll('.ext-del').forEach(b => b.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('Supprimer ce calendrier externe ?')) return;
        await api(`/api/external-calendars/${b.dataset.id}`, { method: 'DELETE' });
        await loadMembers(); renderSidebar(); loadEvents().then(renderCalendar);
      }));
      sharedList.appendChild(li);
    });
  }
}

// ===== Événements =====
function viewRange() {
  const d = new Date(currentDate);
  if (viewMode === 'day') {
    const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
    const to = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59).toISOString();
    return { from, to };
  }
  if (viewMode === 'week') {
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return { from: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate()).toISOString(),
             to: new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate(), 23, 59).toISOString() };
  }
  if (viewMode === 'year') {
    return { from: new Date(d.getFullYear(), 0, 1).toISOString(), to: new Date(d.getFullYear(), 11, 31, 23, 59).toISOString() };
  }
  const year = d.getFullYear(), month = d.getMonth();
  return { from: new Date(year, month, 1).toISOString(), to: new Date(year, month + 1, 0, 23, 59).toISOString() };
}

async function loadEvents() {
  const { from, to } = viewRange();
  allEvents = await api(`/api/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
}

function visibleEventsForDay(dayStr) {
  return allEvents.filter(ev => {
    if (ev.start_time.slice(0, 10) !== dayStr) return false;
    if (ev.source === 'external') return visibleExternal.has(ev.ext_cal);
    // Événement avec catégorie : visible si la catégorie est cochée (indépendamment des membres)
    if (ev.category_id) return visibleCategories.has(ev.category_id);
    // Événement perso : visible si son créateur est coché
    return visibleCalendars.has(ev.created_by);
  });
}

function eventEl(ev) {
  const el = document.createElement('div');
  el.className = 'cal-event';
  if (ev.source === 'external') {
    el.style.background = ev.ext_cal_color || '#8899aa';
    el.textContent = `🌐 ${ev.all_day ? '' : fmtTime(ev.start_time) + ' '}${ev.title}`;
    el.title = `${ev.title}\n${fmtTime(ev.start_time)} - ${fmtTime(ev.end_time)}\nAgenda externe : ${ev.ext_cal_name}`;
    el.addEventListener('click', e => { e.stopPropagation(); alert(`🌐 ${ev.title}\n${ev.all_day ? 'Toute la journée' : fmtTime(ev.start_time) + ' – ' + fmtTime(ev.end_time)}\nAgenda externe : ${ev.ext_cal_name} (lecture seule)`); });
    return el;
  }
  const owner = ev.category ? ev.category.name : ev.creator_name;
  el.style.background = (ev.category && ev.category.color) || ev.creator_color || '#666';
  el.textContent = `${ev.all_day ? '' : fmtTime(ev.start_time) + ' '}${ev.title}`;
  el.title = `${ev.title}\n${fmtTime(ev.start_time)} - ${fmtTime(ev.end_time)}\nPropriétaire: ${owner}\nParticipants: ${ev.members.map(m=>m.name).join(', ')}`;
  el.addEventListener('click', e => { e.stopPropagation(); openEventModal(ev); });
  return el;
}

function renderCalendar() {
  if (viewMode === 'week') return renderWeekView();
  if (viewMode === 'day') return renderDayView();
  if (viewMode === 'year') return renderYearView();
  return renderMonthView();
}

function updateViewLabel() {
  const d = currentDate;
  if (viewMode === 'day') {
    $('#month-label').textContent = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  } else if (viewMode === 'week') {
    const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    $('#month-label').textContent = `${monday.getDate()} ${MONTHS[monday.getMonth()].slice(0,3)} – ${sunday.getDate()} ${MONTHS[sunday.getMonth()]} ${sunday.getFullYear()}`;
  } else if (viewMode === 'year') {
    $('#month-label').textContent = `${d.getFullYear()}`;
  } else {
    $('#month-label').textContent = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
}

function renderYearView() {
  updateViewLabel();
  const grid = $('#calendar');
  grid.innerHTML = '';
  grid.className = 'calendar-grid year-view';
  const year = currentDate.getFullYear();
  const today = new Date();
  const monthEvents = {};
  allEvents.forEach(ev => {
    const m = ev.start_time.slice(0, 7);
    if (!monthEvents[m]) monthEvents[m] = [];
    monthEvents[m].push(ev);
  });
  for (let mIdx = 0; mIdx < 12; mIdx++) {
    const cell = document.createElement('div');
    cell.className = 'year-month';
    if (year === today.getFullYear() && mIdx === today.getMonth()) cell.classList.add('current');
    cell.innerHTML = `<div class="year-month-title">${MONTHS[mIdx]}</div>`;
    const mini = document.createElement('div');
    mini.className = 'year-mini-grid';
    const firstDay = new Date(year, mIdx, 1);
    let offset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
    for (let i = 0; i < offset; i++) mini.appendChild(document.createElement('span'));
    const evDays = new Set((monthEvents[`${year}-${String(mIdx + 1).padStart(2, '0')}`] || [])
      .filter(ev => { if (ev.source === 'external') return visibleExternal.has(ev.ext_cal); if (ev.category_id) return visibleCategories.has(ev.category_id); return visibleCalendars.has(ev.created_by); })
      .map(ev => ev.start_time.slice(8, 10)));
    for (let d = 1; d <= daysInMonth; d++) {
      const s = document.createElement('span');
      s.className = 'year-day' + (evDays.has(String(d).padStart(2, '0')) ? ' has-ev' : '');
      if (year === today.getFullYear() && mIdx === today.getMonth() && d === today.getDate()) s.classList.add('today');
      s.textContent = d;
      mini.appendChild(s);
    }
    cell.appendChild(mini);
    cell.addEventListener('click', () => {
      currentDate = new Date(year, mIdx, 1);
      setView('month');
    });
    grid.appendChild(cell);
  }
}

function setView(v) {
  viewMode = v;
  $$('.view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
}

// Grille horaire : fraction de la journée entre dayStart et dayEnd
function dayBounds() {
  const s = Math.min(23, Math.max(0, parseInt(currentUser?.day_start ?? 8, 10) || 0));
  const e = Math.min(23, Math.max(s + 1, parseInt(currentUser?.day_end ?? 22, 10) || 22));
  return { start: s, end: e };
}
function hourFrac(iso, bounds) {
  const d = new Date(iso);
  return ((d.getHours() * 60 + d.getMinutes()) - bounds.start * 60) / ((bounds.end - bounds.start) * 60);
}

function timeGrid(days) {
  // days: [{date, label}]
  const bounds = dayBounds();
  const grid = $('#calendar');
  grid.innerHTML = '';
  grid.className = 'calendar-grid time-grid';
  grid.style.setProperty('--ndays', days.length);
  grid.style.setProperty('--nhours', bounds.end - bounds.start + 1);
  const head = document.createElement('div');
  head.className = 'tg-head';
  head.innerHTML = '<div class="tg-corner"></div>' + days.map((d, i) => `<div class="tg-dayhead${d.date.toDateString() === new Date().toDateString() ? ' today' : ''}" data-i="${i}">${d.label}</div>`).join('');
  head.querySelectorAll('.tg-dayhead').forEach(h => h.addEventListener('click', () => {
    selectedDay = new Date(days[+h.dataset.i].date);
    currentDate = new Date(days[+h.dataset.i].date);
    setView('day');
  }));
  grid.appendChild(head);
  const body = document.createElement('div');
  body.className = 'tg-body';
  const hoursCol = document.createElement('div');
  hoursCol.className = 'tg-hours';
  for (let h = bounds.start; h <= bounds.end; h++) {
    const l = document.createElement('div');
    l.className = 'tg-hour-label';
    l.textContent = h + 'h';
    hoursCol.appendChild(l);
  }
  body.appendChild(hoursCol);
  days.forEach((d, i) => {
    const col = document.createElement('div');
    col.className = 'tg-day' + (d.date.toDateString() === new Date().toDateString() ? ' today' : '');
    const dayStr = d.date.toISOString().slice(0, 10);
    const evs = visibleEventsForDay(dayStr);
    // événements "toute la journée" en haut
    const allday = evs.filter(e => e.all_day);
    if (allday.length) {
      const strip = document.createElement('div');
      strip.className = 'tg-allday';
      allday.forEach(ev => {
        const b = document.createElement('div');
        b.className = 'cal-event';
        b.style.background = ev.source === 'external' ? (ev.ext_cal_color || '#8899aa') : ((ev.category && ev.category.color) || ev.creator_color || '#666');
        b.textContent = '🎉 ' + ev.title;
        b.addEventListener('click', e => { e.stopPropagation(); if (ev.source === 'external') alert('🌐 ' + ev.title + ' — ' + ev.ext_cal_name); else openEventModal(ev); });
        strip.appendChild(b);
      });
      col.appendChild(strip);
    }
    evs.filter(e => !e.all_day).forEach(ev => {
      const f0 = Math.max(0, hourFrac(ev.start_time, bounds));
      const f1 = Math.min(1, Math.max(f0 + 0.02, hourFrac(ev.end_time, bounds)));
      const el = document.createElement('div');
      el.className = 'cal-event tg-event';
      el.style.top = (f0 * 100) + '%';
      el.style.height = ((f1 - f0) * 100) + '%';
      el.style.background = ev.source === 'external' ? (ev.ext_cal_color || '#8899aa') : ((ev.category && ev.category.color) || ev.creator_color || '#666');
      el.textContent = fmtTime(ev.start_time) + ' ' + ev.title;
      el.title = `${ev.title}\n${fmtTime(ev.start_time)} - ${fmtTime(ev.end_time)}`;
      el.addEventListener('click', e => { e.stopPropagation(); if (ev.source === 'external') alert('🌐 ' + ev.title + ' — ' + ev.ext_cal_name); else openEventModal(ev); });
      col.appendChild(el);
    });
    col.addEventListener('click', (e) => {
      // clic dans la grille à une heure donnée -> création d'événement à cette date/heure
      const rect = col.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      const hour = bounds.start + frac * (bounds.end - bounds.start);
      const dt = new Date(d.date);
      dt.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
      selectedDay = dt;
      openEventModal(null, dt);
    });
    body.appendChild(col);
  });
  grid.appendChild(body);
}

function renderWeekView() {
  updateViewLabel();
  const monday = new Date(currentDate);
  monday.setDate(currentDate.getDate() - ((currentDate.getDay() + 6) % 7));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const day = new Date(monday); day.setDate(monday.getDate() + i);
    days.push({ date: day, label: `${DAYS[i]} ${day.getDate()}` });
  }
  timeGrid(days);
}

function renderDayView() {
  updateViewLabel();
  const d = new Date(currentDate);
  timeGrid([{ date: d, label: `${DAYS[(d.getDay() + 6) % 7]} ${d.getDate()} ${MONTHS[d.getMonth()]}` }]);
}

function renderMonthView() {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  $('#month-label').textContent = `${MONTHS[month]} ${year}`;

  const grid = $('#calendar');
  grid.innerHTML = '';
  grid.className = 'calendar-grid';
  grid.style.removeProperty('--ndays');
  grid.style.removeProperty('--nhours');

  DAYS.forEach(d => {
    const el = document.createElement('div');
    el.className = 'cal-dow';
    el.textContent = d;
    grid.appendChild(el);
  });

  const firstDay = new Date(year, month, 1);
  // Lundi = 0 ... Dimanche = 6
  let startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date();

  const totalCells = 42;
  for (let i = 0; i < totalCells; i++) {
    const dayNum = i - startOffset + 1;
    const cellDate = new Date(year, month, dayNum);
    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    if (dayNum < 1 || dayNum > daysInMonth) {
      cell.classList.add('other-month');
      cellDate.setDate(dayNum);
    }
    const isToday = cellDate.toDateString() === today.toDateString();
    if (isToday) cell.classList.add('today');

    cell.innerHTML = `<span class="day-num">${cellDate.getDate()}</span>`;

    // Événements du jour visibles
    const dayStr = cellDate.toISOString().slice(0, 10);
    visibleEventsForDay(dayStr).forEach(ev => cell.appendChild(eventEl(ev)));

    // Jours fériés & vacances scolaires (Zone A)
    if (showHolidays) {
      const dayH = getHolidaysForMonth(year, month).find(h => h.date === dayStr);
      if (dayH) {
        const hEl = document.createElement('div');
        hEl.className = 'cal-holiday' + (dayH.type === 'vacances' ? ' cal-vacances' : '');
        hEl.textContent = dayH.type === 'ferie' ? '🏳️ ' + dayH.label : '🎒 ' + dayH.label;
        hEl.title = dayH.label + (dayH.type === 'vacances' ? ' (vacances scolaires Zone A)' : ' (jour férié)');
        cell.appendChild(hEl);
      }
    }

    cell.addEventListener('click', () => {
      // clic sur une cellule du mois -> ouvre la vue semaine de cette semaine
      selectedDay = new Date(cellDate);
      currentDate = new Date(cellDate);
      setView('week');
    });

    grid.appendChild(cell);
  }
}

// ===== Mini calendrier =====
function renderMiniCal() {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  $('#mini-month-label').textContent = `${MONTHS[month]} ${year}`;

  const grid = $('#mini-cal-grid');
  grid.innerHTML = '';
  ['L','M','M','J','V','S','D'].forEach(d => {
    const el = document.createElement('div');
    el.className = 'dow';
    el.textContent = d;
    grid.appendChild(el);
  });

  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date();

  for (let i = 0; i < 42; i++) {
    const dayNum = i - startOffset + 1;
    const el = document.createElement('div');
    if (dayNum < 1 || dayNum > daysInMonth) {
      el.className = 'day other-month';
      const d = new Date(year, month, dayNum);
      el.textContent = d.getDate();
    } else {
      el.className = 'day';
      el.textContent = dayNum;
      if (new Date(year, month, dayNum).toDateString() === today.toDateString()) el.classList.add('today');
      if (new Date(year, month, dayNum).toDateString() === selectedDay.toDateString()) el.classList.add('selected');
      el.addEventListener('click', () => {
        selectedDay = new Date(year, month, dayNum);
        currentDate = new Date(year, month, 1);
        loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
      });
    }
    grid.appendChild(el);
  }
}

// ===== Modale événement =====
function openEventModal(event, date) {
  const modal = $('#event-modal');
  $('#modal-title').textContent = event ? 'Modifier l\'événement' : 'Nouvel événement';
  $('#event-id').value = event ? event.id : '';
  // Sélecteur de catégorie (propriétaire de l'événement)
  const catSel = $('#event-category');
  catSel.innerHTML = '<option value="">— Moi (créateur) —</option>';
  allCategories.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name;
    opt.style.color = c.color;
    if (event && event.category_id === c.id) opt.selected = true;
    catSel.appendChild(opt);
  });
  // Par défaut à la création : la catégorie « Famille » si elle existe
  if (!event) {
    const fam = allCategories.find(c => (c.name || '').trim().toLowerCase() === 'famille');
    if (fam) catSel.value = fam.id;
  }
  if (!event && currentUser.role === 'enfant') catSel.disabled = true;
  $('#event-title').value = event ? event.title : '';
  $('#event-desc').value = event ? (event.description || '') : '';
  $('#event-location').value = event ? (event.location || '') : '';
  $('#event-allday').checked = event ? !!event.all_day : false;
  $('#event-private').checked = event ? !!event.private : false;

  const d = date || new Date();
  const start = event ? event.start_time : toLocalInput(d.toISOString());
  const end = event ? event.end_time : toLocalInput(new Date(d.getTime() + 3600000).toISOString());
  $('#event-start').value = toLocalInput(start);
  $('#event-end').value = toLocalInput(end);

  // Sélecteur de participants
  const picker = $('#event-members');
  picker.innerHTML = '';
  const selectedIds = event ? new Set(event.members.map(m => m.id)) : new Set([currentUser.id]);
  allMembers.forEach(m => {
    const lbl = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = m.id;
    cb.checked = selectedIds.has(m.id);
    if (currentUser.role === 'enfant') { cb.checked = (m.id === currentUser.id); cb.disabled = true; }
    lbl.appendChild(cb);
    lbl.appendChild(document.createTextNode(' '));
    const dot = document.createElement('span');
    dot.className = 'cal-dot';
    dot.style.background = m.color;
    lbl.appendChild(dot);
    lbl.appendChild(document.createTextNode(' ' + m.name + ` (${m.role})`));
    picker.appendChild(lbl);
  });

  $('#btn-delete-event').classList.toggle('hidden', !event);
  renderEventFiles(event);
  modal.classList.remove('hidden');
}

// --- Pièces jointes ---
function renderEventFiles(event) {
  const ul = $('#event-files-list');
  ul.innerHTML = '';
  (event?.files || []).forEach(f => {
    const li = document.createElement('li');
    li.innerHTML = `<a href="/api/events/${event.id}/files/${encodeURIComponent(f.name)}" target="_blank">📄 ${f.name}</a> <small>(${(f.size/1024).toFixed(0)} Ko, par ${f.uploaded_by})</small> <button class="mini-btn file-del" data-name="${f.name}">🗑</button>`;
    ul.appendChild(li);
  });
  ul.querySelectorAll('.file-del').forEach(b => b.addEventListener('click', async () => {
    await api(`/api/events/${event.id}/files/${encodeURIComponent(b.dataset.name)}`, { method: 'DELETE' });
    await loadEvents(); renderCalendar();
    const ev = allEvents.find(e => e.id === event.id);
    renderEventFiles(ev);
  }));
}

$('#event-files').addEventListener('change', async (e) => {
  const id = $('#event-id').value;
  if (!id) { alert('Enregistre d\'abord l\'événement, puis ajoute les documents.'); e.target.value=''; return; }
  for (const file of e.target.files) {
    const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result.split(',')[1]); r.readAsDataURL(file); });
    await api(`/api/events/${id}/files`, { method: 'POST', body: JSON.stringify({ name: file.name, data }) });
  }
  e.target.value = '';
  await loadEvents(); renderCalendar();
  renderEventFiles(allEvents.find(ev => ev.id === id));
});

async function saveEvent(e) {
  e.preventDefault();
  const id = $('#event-id').value;
  const memberIds = [...$$('#event-members input:checked')].map(i => i.value);
  const body = {
    title: $('#event-title').value,
    description: $('#event-desc').value,
    start_time: new Date($('#event-start').value).toISOString(),
    end_time: new Date($('#event-end').value).toISOString(),
    all_day: $('#event-allday').checked,
    private: $('#event-private').checked,
    location: $('#event-location').value,
    member_ids: memberIds,
    category_id: $('#event-category').value || null
  };
  if (id) await api(`/api/events/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  else await api('/api/events', { method: 'POST', body: JSON.stringify(body) });
  $('#event-modal').classList.add('hidden');
  await loadEvents();
  renderCalendar();
  renderMiniCal();
}

async function deleteEvent() {
  const id = $('#event-id').value;
  if (!id || !confirm('Supprimer cet événement ?')) return;
  await api(`/api/events/${id}`, { method: 'DELETE' });
  $('#event-modal').classList.add('hidden');
  await loadEvents();
  renderCalendar();
  renderMiniCal();
}

// ===== Admin =====
async function openAdmin() {
  await loadMembers();
  const users = await api('/api/admin/users');
  window.usersCache = users;
  const tbody = $('#admin-users-body');
  tbody.innerHTML = '';
  users.forEach(u => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="color" value="${u.color}" data-field="color" data-id="${u.id}" class="admin-color"></td>
      <td><input type="text" value="${u.name}" data-field="name" data-id="${u.id}" class="admin-name admin-input"></td>
      <td><input type="email" value="${u.email}" data-field="email" data-id="${u.id}" class="admin-email admin-input"></td>
      <td><select data-field="role" data-id="${u.id}" class="admin-role">
        <option value="admin" ${u.role==='admin'?'selected':''}>Admin</option>
        <option value="parent" ${u.role==='parent'?'selected':''}>Parent</option>
        <option value="enfant" ${u.role==='enfant'?'selected':''}>Enfant</option>
      </select></td>
      <td><div class="pwd-cell">
          <input type="password" placeholder="Nouveau MDP" data-field="password" data-id="${u.id}" class="admin-input admin-pwd">
          <input type="password" placeholder="Confirmer" data-field="password2" data-id="${u.id}" class="admin-input admin-pwd2">
        </div><span class="pwd-msg" data-id="${u.id}"></span></td>
      <td><button class="mini-btn admin-save-pwd" data-id="${u.id}" title="Enregistrer le mot de passe">💾</button>
          <button class="mini-btn admin-magic" data-id="${u.id}" title="Générer un lien magique de connexion">🔗</button>
          <button class="mini-btn admin-del" data-id="${u.id}" ${u.id===currentUser.id?'disabled':''} title="Supprimer">🗑</button></td>
    `;
    tbody.appendChild(tr);
  });
  // Écouteurs
  // Bouton global "Enregistrer" (unique, grisé tant qu'aucune modif) : sauvegarde membres + catégories
  $('#btn-save-all').addEventListener('click', async () => {
    const btn = $('#btn-save-all');
    btn.textContent = '⏳...'; btn.disabled = true;
    let ok = 0, err = 0;
    for (const u of (window.usersCache || [])) {
      const id = u.id;
      const name = document.querySelector(`.admin-name[data-id="${id}"]`)?.value;
      const email = document.querySelector(`.admin-email[data-id="${id}"]`)?.value;
      const role = document.querySelector(`.admin-role[data-id="${id}"]`)?.value;
      const color = document.querySelector(`.admin-color[data-id="${id}"]`)?.value;
      try {
        await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ name, email, role, color }) });
        ok++;
      } catch { err++; }
    }
    // Catégories : nom, couleur, membres cochés
    const catsBody = $('#admin-cats-body');
    if (catsBody) {
      for (const c of allCategories) {
        const name = catsBody.querySelector(`[data-cat-name="${c.id}"]`)?.value;
        const color = catsBody.querySelector(`[data-cat-color="${c.id}"]`)?.value;
        const members = allMembers.filter(mm => {
          const el = catsBody.querySelector(`input[data-cat="${c.id}"][value="${mm.id}"]`);
          return el && el.checked;
        }).map(mm => mm.id);
        try {
          await api(`/api/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ name, color, member_ids: members }) });
          ok++;
        } catch { err++; }
      }
    }
    // Réglages généraux (zone scolaire, URL publique, SMTP) — onglet Réglages
    const zoneSel = $('#school-zone');
    if (zoneSel) {
      try {
        const body = { school_zone: zoneSel.value };
        const pub = $('#set-public-url'); if (pub) body.public_url = pub.value;
        const host = $('#set-smtp-host'); if (host) body.smtp_host = host.value;
        const port = $('#set-smtp-port'); if (port) body.smtp_port = port.value;
        const sec = $('#set-smtp-secure'); if (sec) body.smtp_secure = sec.value;
        const user = $('#set-smtp-user'); if (user) body.smtp_user = user.value;
        const from = $('#set-smtp-from'); if (from) body.smtp_from = from.value;
        const pass = $('#set-smtp-pass'); if (pass && pass.value) body.smtp_pass = pass.value;
        await api('/api/settings', { method: 'PUT', body: JSON.stringify(body) });
        schoolZone = zoneSel.value;
        const lbl = $('#holiday-zone-label'); if (lbl) lbl.textContent = 'Fériés & vacances Zone ' + schoolZone;
        if (pass) pass.value = '';
        renderCalendar();
        ok++;
      } catch { err++; }
    }
    btn.textContent = err ? `⚠ ${ok} ok, ${err} erreurs` : `✅ ${ok} enregistrés`;
    await loadMembers(); renderSidebar();
    setTimeout(() => { btn.textContent = '💾 Enregistrer'; btn.disabled = true; }, 2500);
  });
  // Toute modification sur la page admin active le bouton Enregistrer
  const adminPage = $('#admin-page');
  if (adminPage) {
    const markDirty = () => { const b = $('#btn-save-all'); if (b && b.textContent.includes('Enregistrer')) b.disabled = false; };
    adminPage.addEventListener('input', markDirty);
    adminPage.addEventListener('change', markDirty);
  }
  // Les champs membres ne se sauvegardent plus seuls : toute modif active le bouton global "Enregistrer"
  // (le tracking est assuré par les écouteurs input/change sur #admin-page)
  $$('.admin-save-pwd').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.id;
    const p1 = document.querySelector(`.admin-pwd[data-id="${id}"]`).value;
    const p2 = document.querySelector(`.admin-pwd2[data-id="${id}"]`).value;
    const msg = document.querySelector(`.pwd-msg[data-id="${id}"]`);
    if (!p1) { msg.textContent = '⚠ vide'; msg.style.color = '#e74c3c'; return; }
    if (p1 !== p2) { msg.textContent = '⚠ MDP différents'; msg.style.color = '#e74c3c'; return; }
    await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify({ password: p1 }) });
    msg.textContent = '✅ enregistré'; msg.style.color = '#22c55e';
    document.querySelector(`.admin-pwd[data-id="${id}"]`).value = '';
    document.querySelector(`.admin-pwd2[data-id="${id}"]`).value = '';
  }));
  // Le rôle se sauvegarde via le bouton global "Enregistrer" (le change remonte à #admin-page et active le bouton)
  $$('.admin-magic').forEach(btn => btn.addEventListener('click', async () => {
    try {
      const r = await api(`/api/admin/users/${btn.dataset.id}/magic`, { method: 'POST' });
      alert('📧 Lien magique envoyé par mail à ' + r.email + ' (valable 5 minutes, usage unique).');
    } catch (err) { alert('❌ ' + err.message); }
  }));
  $$('.admin-del').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Supprimer ce membre ?')) return;
    await api(`/api/admin/users/${btn.dataset.id}`, { method: 'DELETE' });
    openAdmin();
    await loadMembers();
    renderSidebar();
  }));
  $('#admin-page').classList.remove('hidden');
  $('.main-layout').classList.add('hidden');
  $('#fab-add').style.display = 'none';
  renderAdminFiles();
  renderAdminCategories();
  renderAdminDevices();
  renderAdminAudit();
}
function closeAdmin() {
  $('#admin-page').classList.add('hidden');
  $('.main-layout').classList.remove('hidden');
  $('#fab-add').style.display = '';
}

// --- Onglets de la modale admin ---
$$('.admin-tab-btn').forEach(btn => btn.addEventListener('click', () => {
  $$('.admin-tab-btn').forEach(b => b.classList.toggle('active', b === btn));
  $$('.admin-tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === btn.dataset.tab));
  if (btn.dataset.tab === 'audit') renderAdminAudit();
  if (btn.dataset.tab === 'devices') renderAdminDevices();
  if (btn.dataset.tab === 'categories') renderAdminCategories();
  if (btn.dataset.tab === 'files') renderAdminFiles();
}));

// --- Traçabilité (admin) ---
const AUDIT_LABELS = {
  login: 'Connexion', logout: 'Déconnexion', magic_request: 'Demande lien magique',
  magic_login: 'Connexion lien magique', magic_sent: 'Lien magique envoyé',
  event_create: 'Événement créé', event_update: 'Événement modifié', event_delete: 'Événement supprimé',
  file_upload: 'Document déposé', file_delete: 'Document supprimé',
  category_create: 'Catégorie créée', category_update: 'Catégorie modifiée', category_delete: 'Catégorie supprimée',
  settings_update: 'Réglages modifiés', device_revoke: 'Session révoquée', user_update: 'Membre modifié'
};
async function renderAdminAudit() {
  const tbody = $('#admin-audit-body'), recent = $('#admin-audit-recent-body');
  if (!tbody || !recent) return;
  tbody.innerHTML = '<tr><td colspan="11">Chargement…</td></tr>';
  let data;
  try { data = await api('/api/admin/audit'); } catch { tbody.innerHTML = '<tr><td colspan="11">Erreur</td></tr>'; return; }
  const fmt = iso => iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  tbody.innerHTML = '';
  data.per_user.forEach(u => {
    const a = u.by_action;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="cal-dot" style="background:${u.color}"></span> ${u.name}</td>
      <td>${u.role}</td>
      <td>${(a.login||0) + (a.magic_login||0)}</td>
      <td>${(a.magic_request||0) + (a.magic_login||0) + (a.magic_sent||0)}</td>
      <td>${a.event_create||0}</td>
      <td>${a.event_update||0}</td>
      <td>${a.event_delete||0}</td>
      <td>${a.file_upload||0}</td>
      <td>${u.active_sessions}</td>
      <td>${fmt(u.last_seen)}</td>
      <td>${fmt(u.last_action)}</td>`;
    tbody.appendChild(tr);
  });
  recent.innerHTML = '';
  data.recent.forEach(r => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td style="white-space:nowrap">${fmt(r.ts)}</td><td>${r.user}</td><td>${AUDIT_LABELS[r.action] || r.action}</td><td>${r.detail || ''}</td>`;
    recent.appendChild(tr);
  });
}

// --- Appareils connus / sessions actives (admin) ---
async function renderAdminDevices() {
  const tbody = $('#admin-devices-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="8">Chargement…</td></tr>';
  let devices = [];
  try { devices = await api('/api/admin/devices'); } catch { tbody.innerHTML = '<tr><td colspan="8">Erreur de chargement</td></tr>'; return; }
  tbody.innerHTML = '';
  if (!devices.length) { tbody.innerHTML = '<tr><td colspan="8" style="color:var(--text-dim)">Aucune session active</td></tr>'; return; }
  const fmt = iso => iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  const esc = s => (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  devices.forEach(d => {
    const tr = document.createElement('tr');
    const ipTxt = d.ip ? d.ip + (d.city ? `<br><small style="color:var(--text-dim)">${esc(d.city)}${d.country ? ', ' + esc(d.country) : ''}</small>` : '') : '—';
    tr.innerHTML = `
      <td>${d.user ? esc(d.user.name) + '<br><small style="color:var(--text-dim)">' + esc(d.user.email) + '</small>' : '—'}</td>
      <td title="${esc(d.device)}">${d.parsed ? d.parsed.icon + ' ' + esc(d.parsed.label) : esc(d.device || '—')}</td>
      <td>${d.hostname ? esc(d.hostname) : '<small style="color:var(--text-dim)">—</small>'}</td>
      <td>${ipTxt}</td>
      <td>${d.sessions > 1 ? d.sessions + ' sessions' : '1'}</td>
      <td>${fmt(d.last_seen)}</td>
      <td>${fmt(d.expires_at)}</td>
      <td><button class="mini-btn dev-revoke" data-tokens="${d.tokens.map(t => encodeURIComponent(t)).join(',')}" title="Révoquer toutes les sessions de cet appareil (déconnexion forcée)">🚫</button></td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('.dev-revoke').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Révoquer toutes les sessions de cet appareil ? Il devra se réidentifier.')) return;
    for (const t of btn.dataset.tokens.split(',')) await api(`/api/admin/devices/${t}`, { method: 'DELETE' });
    renderAdminDevices();
  }));
}

// --- Catégories d'événements (admin) ---
async function renderAdminCategories() {
  const tbody = $('#admin-cats-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  for (const c of allCategories) {
    const tr = document.createElement('tr');
    const membersTd = document.createElement('div');
    membersTd.className = 'cat-members-cell';
    allMembers.forEach(m => {
      const lbl = document.createElement('label');
      lbl.style.cssText = 'display:inline-flex;align-items:center;gap:.25rem;margin-right:.6rem;font-size:.8rem;cursor:pointer';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = (c.member_ids || (c.members||[]).map(x => x.id || x)).includes(m.id);
      cb.addEventListener('change', async () => {
        const members = allMembers.filter(mm => {
          const el = tbody.querySelector(`input[data-cat="${c.id}"][value="${mm.id}"]`);
          return el && el.checked;
        }).map(mm => mm.id);
        await api(`/api/categories/${c.id}`, { method: 'PUT', body: JSON.stringify({ member_ids: members }) });
        await loadMembers(); renderSidebar();
      });
      cb.dataset.cat = c.id; cb.value = m.id;
      lbl.appendChild(cb);
      const dot = document.createElement('span');
      dot.className = 'cal-dot'; dot.style.background = m.color;
      lbl.appendChild(dot);
      lbl.appendChild(document.createTextNode(m.name));
      membersTd.appendChild(lbl);
    });
    tr.innerHTML = `
      <td><input type="color" value="${c.color}" data-cat-color="${c.id}"></td>
      <td><input type="text" value="${c.name.replace(/"/g,'&quot;')}" data-cat-name="${c.id}" class="admin-input"></td>
      <td class="cat-members"></td>
      <td><button class="mini-btn cat-import" data-id="${c.id}" title="Importer un fichier iCal (.ics) dans cette catégorie">📥</button>
          <button class="mini-btn cat-del" data-id="${c.id}" title="Supprimer">🗑</button>
          <input type="file" accept=".ics,text/calendar" multiple class="cat-import-file" data-id="${c.id}" style="display:none"></td>`;
    tr.querySelector('.cat-members').appendChild(membersTd);
    tbody.appendChild(tr);
  }
  // (les catégories sont enregistrées par le bouton global "Enregistrer")
  tbody.querySelectorAll('.cat-import').forEach(btn => btn.addEventListener('click', () => {
    tbody.querySelector(`.cat-import-file[data-id="${btn.dataset.id}"]`).click();
  }));
  tbody.querySelectorAll('.cat-import-file').forEach(inp => inp.addEventListener('change', async () => {
    const fs = [...inp.files]; if (!fs.length) return;
    inp.value = '';
    try {
      const files = [];
      for (const f of fs) files.push({ name: f.name, ics: await f.text() });
      const r = await api('/api/import-ics', { method: 'POST', body: JSON.stringify({ category_id: inp.dataset.id, files }) });
      const detail = Object.entries(r.by_category || {}).map(([k, v]) => `${v} → ${k}`).join(', ');
      alert(`📥 Import terminé : ${r.imported} événement(s) importé(s), ${r.skipped} doublon(s) ignoré(s).\n${detail}`);
      loadEvents().then(renderCalendar);
    } catch (e) { alert('❌ ' + e.message); }
  }));
  tbody.querySelectorAll('.cat-del').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Supprimer cette catégorie ? Les événements associés repassent sur leur créateur.')) return;
    await api(`/api/categories/${btn.dataset.id}`, { method: 'DELETE' });
    await loadMembers(); renderSidebar();
    renderAdminCategories();
  }));
}

// --- Vue globale des documents (admin) ---
async function renderAdminFiles() {
  const tbody = $('#admin-files-body');
  tbody.innerHTML = '<tr><td colspan="6">Chargement…</td></tr>';
  let files = [];
  try { files = await api('/api/admin/files'); } catch { tbody.innerHTML = '<tr><td colspan="6">Erreur de chargement</td></tr>'; return; }
  const onlyObs = $('#files-only-obsolete').checked;
  const list = onlyObs ? files.filter(f => f.past) : files;
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="6">Aucun document</td></tr>'; return; }
  tbody.innerHTML = '';
  for (const f of list) {
    const tr = document.createElement('tr');
    if (f.past) tr.classList.add('file-obsolete');
    tr.innerHTML = `
      <td><a href="/api/events/${f.event_id}/files/${encodeURIComponent(f.name)}" target="_blank">📄 ${f.name}</a></td>
      <td>${f.event_title}</td>
      <td>${new Date(f.event_start).toLocaleDateString('fr-FR')}</td>
      <td>${(f.size/1024).toFixed(0)} Ko</td>
      <td>${f.uploaded_by}</td>
      <td><button class="mini-btn file-del-admin" data-ev="${f.event_id}" data-name="${f.name}">🗑</button></td>`;
    tbody.appendChild(tr);
  }
  tbody.querySelectorAll('.file-del-admin').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Supprimer ce document ?')) return;
    await api(`/api/events/${b.dataset.ev}/files/${encodeURIComponent(b.dataset.name)}`, { method: 'DELETE' });
    renderAdminFiles();
  }));
}

async function addUser(e) {
  e.preventDefault();
  const errEl = $('#add-user-error');
  errEl.textContent = '';
  const p1 = $('#new-password').value, p2 = $('#new-password2').value;
  if (p1 !== p2) { errEl.textContent = '⚠ Les deux mots de passe doivent être identiques'; return; }
  await api('/api/register', {
    method: 'POST',
    body: JSON.stringify({
      name: $('#new-name').value,
      email: $('#new-email').value,
      password: p1,
      role: $('#new-role').value,
      color: $('#new-color').value
    })
  });
  $('#add-user-form').reset();
  openAdmin();
  await loadMembers();
  renderSidebar();
}

// ===== Lien iCal =====
// CalDAV : ouvre DAVx⁵ (si installé) avec l'URL préremplie, et copie l'URL + le token
async function openCaldavSync() {
  const data = await api('/api/profile/caldav-token');
  const base = data.full_url.replace(/\/caldav\/$/, '');
  const url = data.full_url;
  try { await navigator.clipboard.writeText(url); } catch {}
  // Essaie d'ouvrir DAVx⁵ (package at.bitfire.davx5) via intent
  try { window.location.href = 'intent://#Intent;package=at.bitfire.davx5;action=android.intent.action.VIEW;end'; } catch {}
  alert(
    '🔄 Synchronisation CalDAV (sans compte Google)\n\n' +
    '1. Installe DAVx⁵ depuis F-Droid (s\'il n\'est pas ouvert automatiquement).\n' +
    '2. Dans DAVx⁵ : ＋ > « Se connecter » puis saisis :\n' +
    '   • Serveur : ' + url + '\n' +
    '   • Utilisateur : ' + currentUser.email + '\n' +
    '   • Mot de passe : ' + data.token + '\n' +
    '3. Coche les calendriers à synchroniser.\n\n' +
    '✅ L\'URL du serveur est copiée dans le presse-papiers.\n' +
    'Le compte apparaîtra ensuite dans Réglages Android > Comptes > DAVx⁵.'
  );
}

async function copyIcsLink() {
  const data = await api('/api/my-ics');
  // Pour Outlook/Exchange, utiliser l'URL réseau (IP locale), pas localhost
  const url = data.full_url;
  try { await navigator.clipboard.writeText(url); } catch {}
  alert(
    '✅ Lien iCal copié dans le presse-papiers !\n\n' +
    url + '\n\n' +
    '📋 Dans Outlook :\n' +
    '  1. Clic droit sur "Mes calendriers" > "Ajouter un calendrier" > "S\'abonner à partir du web"\n' +
    '  2. Coller l\'URL ci-dessus\n' +
    '  3. Nommer "App de ' + (currentUser.name.split(' ')[0]) + '" > Enregistrer\n\n' +
    '⚠️ Utiliser l\'adresse IP (pas localhost) pour qu\'Outlook puisse joindre le serveur.\n' +
    '🔄 Les événements apparaîtront à la prochaine synchronisation (Envoyer/Recevoir, ou ~1h).'
  );
}

// ===== Événements UI =====
// ===== Thème (sombre / clair / système) =====
function applyTheme(t) {
  if (t === 'system') {
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } else {
    document.documentElement.dataset.theme = t;
  }
}
function initTheme() {
  const t = localStorage.getItem('appdada_theme') || 'dark';
  applyTheme(t);
  markThemeBtns(t);
}
function markThemeBtns(t) {
  $$('.theme-btn').forEach(b => b.classList.toggle('active', b.dataset.theme === t));
}

// ===== Détection mise à jour APK (uniquement en natif Capacitor) =====
async function checkAppUpdate() {
  try {
    if (!window.Capacitor || !window.Capacitor.isNativePlatform || !window.Capacitor.isNativePlatform()) return;
    const { App } = Capacitor.Plugins;
    if (!App || !App.getInfo) return;
    const info = await App.getInfo();
    const res = await fetch('/version.txt');
    const serverSha = (await res.text()).trim();
    if (serverSha && serverSha !== 'unknown' && info.version !== serverSha) {
      $('#update-banner').classList.remove('hidden');
    }
  } catch {}
}

function renderTopbarAvatar() {
  const img = $('#topbar-avatar'), fb = $('#topbar-avatar-fallback');
  if (currentUser && currentUser.avatar) {
    img.src = `/api/avatar/${currentUser.id}?t=${Date.now()}`;
    img.classList.remove('hidden'); fb.classList.add('hidden');
  } else {
    img.classList.add('hidden'); fb.classList.remove('hidden');
  }
}

async function openProfile() {
  $('#profile-dropdown').classList.add('hidden');
  $('#profile-name').value = currentUser.name;
  $('#profile-email').value = currentUser.email;
  $('#profile-day-start').value = currentUser.day_start ?? 8;
  $('#profile-day-end').value = currentUser.day_end ?? 22;
  $('#profile-device-name').value = localStorage.getItem('app_device_name') || '';
  // Token CalDAV affiché dans le profil (récupéré une fois, mis en cache)
  try {
    const ct = await api('/api/profile/caldav-token');
    const inp = $('#profile-caldav-token');
    if (inp) inp.value = ct.token;
  } catch {}
  const prev = $('#profile-avatar-preview'), ph = $('#profile-avatar-placeholder');
  if (currentUser.avatar) { prev.src = `/api/avatar/${currentUser.id}`; prev.classList.remove('hidden'); ph.classList.add('hidden'); }
  else { prev.classList.add('hidden'); ph.classList.remove('hidden'); }
  $('#profile-msg').textContent = '';
  $('#profile-modal').classList.remove('hidden');
}

async function saveProfile(e) {
  e.preventDefault();
  const msg = $('#profile-msg');
  msg.textContent = '⏳…'; msg.style.color = 'var(--text-dim)';
  try {
    // avatar d'abord si un fichier est choisi
    const f = $('#profile-avatar-input').files[0];
    if (f) {
      const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      await api('/api/profile/avatar', { method: 'POST', body: JSON.stringify({ data }) });
    }
    const r = await api('/api/profile', { method: 'PUT', body: JSON.stringify({
      name: $('#profile-name').value,
      day_start: parseInt($('#profile-day-start').value, 10),
      day_end: parseInt($('#profile-day-end').value, 10)
    }) });
    currentUser = { ...currentUser, ...r };
    localStorage.setItem('app_user', JSON.stringify(currentUser));
    const dn = $('#profile-device-name').value.trim();
    if (dn) localStorage.setItem('app_device_name', dn); else localStorage.removeItem('app_device_name');
    renderTopbarAvatar();
    msg.textContent = '✅ Enregistré'; msg.style.color = '#22c55e';
    await loadMembers(); renderSidebar();
    setTimeout(() => $('#profile-modal').classList.add('hidden'), 600);
  } catch (err) {
    msg.textContent = '❌ ' + err.message; msg.style.color = '#e74c3c';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  // menu profil
  const badge = $('#user-badge'), dd = $('#profile-dropdown');
  if (badge && dd) {
    badge.addEventListener('click', e => { e.stopPropagation(); dd.classList.toggle('hidden'); });
    dd.addEventListener('click', e => e.stopPropagation()); // ne pas fermer quand on clique dans le menu
  }
  document.addEventListener('click', () => dd && dd.classList.add('hidden'));
  const onThemeChange = v => {
    localStorage.setItem('appdada_theme', v);
    applyTheme(v);
    markThemeBtns(v);
  };
  $$('.theme-btn').forEach(b => b.addEventListener('click', () => {
    onThemeChange(b.dataset.theme);
    $('#profile-dropdown').classList.add('hidden');
  }));
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if ((localStorage.getItem('appdada_theme') || 'dark') === 'system') applyTheme('system');
  });

  if (token && currentUser) showApp();
  checkAppUpdate();

  $('#update-dismiss').addEventListener('click', () => $('#update-banner').classList.add('hidden'));

  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try { await login($('#login-email').value, $('#login-password').value); }
    catch (err) { $('#login-error').textContent = err.message; }
  });

  $('#btn-magic-link').addEventListener('click', async () => {
    const msg = $('#magic-msg');
    msg.textContent = '';
    const email = $('#login-email').value || prompt('Email du compte pour lequel envoyer un lien magique ?');
    if (!email) return;
    try {
      const r = await api('/api/magic-login', { method: 'POST', body: JSON.stringify({ email }) });
      msg.textContent = '📧 ' + (r.message || 'Lien envoyé par mail (valable 5 min).');
    } catch (err) { msg.textContent = err.message; }
  });

  // Les réglages (zone + SMTP) sont sauvegardés par le bouton global "Enregistrer"
  $('#btn-mail-test').addEventListener('click', async () => {
    const msg = $('#smtp-msg');
    msg.textContent = 'Envoi…'; msg.style.color = 'var(--text-dim)';
    try {
      const r = await api('/api/admin/mail-test', { method: 'POST' });
      msg.textContent = '✅ Mail de test envoyé à ' + r.email; msg.style.color = '#22c55e';
    } catch (e) { msg.textContent = '❌ ' + e.message; msg.style.color = '#e74c3c'; }
  });

  $('#logout-btn').addEventListener('click', logout);

  function navigate(dir) {
    if (viewMode === 'day') currentDate.setDate(currentDate.getDate() + dir);
    else if (viewMode === 'week') currentDate.setDate(currentDate.getDate() + dir * 7);
    else if (viewMode === 'year') currentDate.setFullYear(currentDate.getFullYear() + dir);
    else currentDate.setMonth(currentDate.getMonth() + dir);
    loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
  }
  $('#today-btn').addEventListener('click', () => {
    currentDate = new Date();
    selectedDay = new Date();
    loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
  });
  $('#prev-month').addEventListener('click', () => navigate(-1));
  $('#next-month').addEventListener('click', () => navigate(1));
  $('#mini-prev').addEventListener('click', () => navigate(-1));
  $('#mini-next').addEventListener('click', () => navigate(1));

  // Bascule Mois / Semaine / Jour / Année
  $$('.view-btn').forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));

  // Ajouter un calendrier externe iCal (bouton ＋ de "Autres agendas")
  $('#add-shared')?.addEventListener('click', async () => {
    const url = prompt('URL du calendrier iCal (https://...) :');
    if (!url || !/^https?:\/\//i.test(url)) return;
    const name = prompt('Nom de cet agenda :', 'Agenda externe') || 'Agenda externe';
    const color = prompt('Couleur (code hexa) :', '#8899aa') || '#8899aa';
    try {
      await api('/api/external-calendars', { method: 'POST', body: JSON.stringify({ name, url, color }) });
      await loadMembers(); renderSidebar();
      loadEvents().then(renderCalendar);
    } catch (e) { alert('❌ ' + e.message); }
  });

  // FAB mobile "+"
  $('#fab-add').addEventListener('click', () => openEventModal(null, selectedDay));

  // Tiroir "Agendas" (mobile)
  const sidebar = $('#sidebar'), overlay = $('#sidebar-overlay');
  const closeSidebar = () => { sidebar.classList.remove('open'); overlay.classList.remove('show'); };
  $('#btn-agendas').addEventListener('click', () => { sidebar.classList.add('open'); overlay.classList.add('show'); });
  overlay.addEventListener('click', closeSidebar);
  // Swipe vers la gauche sur le tiroir pour le fermer
  let touchX = null, touchY = null;
  sidebar.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
  sidebar.addEventListener('touchend', e => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    if (dx < -60 && Math.abs(dy) < 80) closeSidebar(); // swipe gauche > 60px
    touchX = touchY = null;
  }, { passive: true });
  // Swipe vers la droite depuis le bord gauche de l'écran pour ouvrir le tiroir
  let edgeX = null;
  document.addEventListener('touchstart', e => {
    if (e.touches[0].clientX < 24) edgeX = e.touches[0].clientX;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (edgeX === null) return;
    if (e.changedTouches[0].clientX - edgeX > 80) { sidebar.classList.add('open'); overlay.classList.add('show'); }
    edgeX = null;
  }, { passive: true });
  $$('.sidebar-section h3').forEach(h => h.addEventListener('click', () => {
    const ul = h.parentElement.querySelector('.cal-list, .btn-block, select');
    if (ul) ul.classList.toggle('collapsed');
  }));

  $('#btn-new-event').addEventListener('click', () => openEventModal(null, selectedDay));
  $('#event-form').addEventListener('submit', saveEvent);
  $('#btn-delete-event').addEventListener('click', deleteEvent);
  $$('.modal-close').forEach(b => b.addEventListener('click', () => b.closest('.modal').classList.add('hidden')));
  $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));

  $('#btn-my-profile').addEventListener('click', openProfile);
  $('#profile-form').addEventListener('submit', saveProfile);
  $('#profile-avatar-input').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => { const p = $('#profile-avatar-preview'); p.src = r.result; p.classList.remove('hidden'); $('#profile-avatar-placeholder').classList.add('hidden'); };
    r.readAsDataURL(f);
  });

  // Swipes sur le planning :
  //  - vertical (haut->bas ou bas->haut) > 90px -> actualise les événements
  //  - horizontal (gauche/droite) > 60px -> change de jour/semaine/mois/année selon la vue
  // NB: on écoute aussi touchcancel (le WebView Android y bascule quand il scrolle)
  let swipeStart = null;
  const calArea = $('.calendar-area');
  if (calArea) {
    calArea.addEventListener('touchstart', e => {
      swipeStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    const onSwipeEnd = e => {
      if (!swipeStart) return;
      const dx = e.changedTouches[0].clientX - swipeStart.x;
      const dy = e.changedTouches[0].clientY - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dy) > 90 && Math.abs(dy) > Math.abs(dx)) {
        loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
      } else if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
        navigate(dx < 0 ? 1 : -1); // swipe gauche = suivant, droite = précédent
      }
    };
    calArea.addEventListener('touchend', onSwipeEnd, { passive: true });
    calArea.addEventListener('touchcancel', onSwipeEnd, { passive: true });
  }

  $('#btn-admin').addEventListener('click', openAdmin);
  $('#btn-close-admin').addEventListener('click', closeAdmin);
  // Logo + titre -> retour à l'accueil (calendrier)
  $('#app-logo').addEventListener('click', () => {
    closeAdmin();
    $('#sidebar').classList.remove('open');
    $('#sidebar-overlay').classList.remove('show');
    currentDate = new Date();
    selectedDay = new Date();
    loadEvents().then(() => { renderCalendar(); renderMiniCal(); });
  });
  $('#files-only-obsolete').addEventListener('change', renderAdminFiles);
  $('#chk-holidays').addEventListener('change', e => { showHolidays = e.target.checked; renderCalendar(); });
  // La zone scolaire est sauvegardée par le bouton global "Enregistrer"
  $('#add-user-form').addEventListener('submit', addUser);
  $('#add-cat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await api('/api/categories', { method: 'POST', body: JSON.stringify({
      name: $('#new-cat-name').value,
      color: $('#new-cat-color').value,
      member_ids: allMembers.map(m => m.id)
    }) });
    $('#new-cat-name').value = '';
    await loadMembers(); renderSidebar();
    renderAdminCategories();
  });
  $('#btn-ics').addEventListener('click', copyIcsLink);
  const btnCaldav = $('#btn-caldav');
  if (btnCaldav) btnCaldav.addEventListener('click', openCaldavSync);
  const btnCopyCt = $('#btn-copy-caldav');
  if (btnCopyCt) btnCopyCt.addEventListener('click', async () => {
    const inp = $('#profile-caldav-token');
    if (!inp || !inp.value) return;
    try { await navigator.clipboard.writeText(inp.value); } catch {}
    btnCopyCt.textContent = '✅';
    setTimeout(() => btnCopyCt.textContent = '📋', 1200);
  });
});
