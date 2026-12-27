// Stockage JSON atomique - zéro dépendance, fonctionne partout (OVH mutualisé sans SSH)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const uuidv4 = () => crypto.randomUUID();

const DATA_FILE = path.join(__dirname, 'data.json');
const TMP_FILE = DATA_FILE + '.tmp';

function load() {
  const empty = { users: [], events: [], event_members: [], categories: [], external_calendars: [], sessions: {}, magic_tokens: {}, audit: [], settings: { school_zone: 'A' }, geoip: {} };
  if (fs.existsSync(DATA_FILE)) {
    try {
      const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (!d.categories) d.categories = [];
      if (!d.external_calendars) d.external_calendars = [];
      if (!d.sessions) d.sessions = {};
      if (!d.magic_tokens) d.magic_tokens = {};
      if (!d.audit) d.audit = [];
      if (!d.geoip) d.geoip = {};
      // Purge des sessions expirées au chargement
      const now = Date.now();
      for (const t of Object.keys(d.sessions)) if (!d.sessions[t].expires_at || d.sessions[t].expires_at < now) delete d.sessions[t];
      for (const t of Object.keys(d.magic_tokens)) if (!d.magic_tokens[t].expires_at || d.magic_tokens[t].expires_at < now) delete d.magic_tokens[t];
      return d;
    }
    catch { return empty; }
  }
  return empty;
}

// Écriture atomique : .tmp puis rename (pas de corruption si crash)
function save(data) {
  fs.writeFileSync(TMP_FILE, JSON.stringify(data, null, 2));
  fs.renameSync(TMP_FILE, DATA_FILE);
}

const db = load();

if (db.users.length === 0) {
  // Mots de passe par défaut : définis par variables d'environnement, sinon valeurs de démo
  // ⚠️ Change-les immédiatement après le premier déploiement (admin de l'appli ou en éditant data.json)
  const pwd = (name) => process.env['PWD_' + name.toUpperCase()] || 'CHANGE_ME_' + name;
  db.users = [
    { id: uuidv4(), name: 'Ludovic BONNIER',  email: process.env.ADMIN_EMAIL || 'ludovic@famille.local', password: pwd('admin'),  role: 'admin',  color: '#f59e0b', ics_token: uuidv4()+uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'yula bonnier',     email: 'yula@famille.local',    password: pwd('parent'), role: 'parent', color: '#ef4444', ics_token: uuidv4()+uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'Audrey BERTHOMIER', email: 'audrey@famille.local', password: pwd('parent'), role: 'parent', color: '#22c55e', ics_token: uuidv4()+uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'Enfant',           email: 'enfant@famille.local',  password: pwd('enfant'), role: 'enfant', color: '#3b82f6', ics_token: uuidv4()+uuidv4(), created_at: new Date().toISOString() },
  ];
  const ludovic = db.users[0], yula = db.users[1];
  const samples = [
    { title: 'Boom de la nouvelle année !', start: '2027-01-01T00:00:00', end: '2027-01-01T23:59:00', all_day: 1, by: ludovic.id, mem: [ludovic.id, yula.id] },
    { title: 'Récit de voyage de Bernard', start: '2027-01-15T18:30:00', end: '2027-01-15T19:30:00', by: ludovic.id, mem: [ludovic.id, yula.id] },
    { title: 'Osons le vélo',              start: '2027-01-21T18:30:00', end: '2027-01-21T19:00:00', by: ludovic.id, mem: [ludovic.id, yula.id] },
    { title: 'Copil réa',                   start: '2027-01-28T14:00:00', end: '2027-01-28T15:00:00', by: yula.id,    mem: [ludovic.id, yula.id] },
  ];
  for (const ev of samples) {
    const eid = uuidv4();
    db.events.push({ id: eid, title: ev.title, description: '', start_time: ev.start, end_time: ev.end, all_day: ev.all_day?1:0, location: '', created_by: ev.by, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    for (const m of ev.mem) db.event_members.push({ event_id: eid, user_id: m });
  }
  save(db);
}

module.exports = {
  _data: db,
  _save: () => save(db),
  getSettings() { return db.settings || { school_zone: 'A' }; },
  setSetting(key, value) { if (!db.settings) db.settings = {}; db.settings[key] = value; save(db); },
  // Catégories
  getCategories() { return db.categories; },
  getCategory(id) { return db.categories.find(c => c.id === id); },
  addCategory(cat) { db.categories.push(cat); save(db); },
  updateCategory(id, fields) { const c = db.categories.find(x => x.id === id); if (c) { Object.assign(c, fields); save(db); } },
  deleteCategory(id) { db.categories = db.categories.filter(c => c.id !== id); db.events.forEach(e => { if (e.category_id === id) delete e.category_id; }); save(db); },
  // Sessions persistantes (durée de vie 90 jours) + liens magiques
  SESSION_TTL_MS: 90 * 24 * 3600 * 1000,
  MAGIC_TTL_MS: 5 * 60 * 1000,
  createSession(userId, device, ip, hostname) {
    const token = crypto.randomUUID() + crypto.randomUUID();
    const now = Date.now();
    db.sessions[token] = { user_id: userId, device: (device || 'Appareil inconnu').slice(0, 180), ip: ip || null, hostname: hostname || null, created_at: new Date(now).toISOString(), last_seen: new Date(now).toISOString(), expires_at: now + this.SESSION_TTL_MS };
    save(db);
    return token;
  },
  // Cache géo / PTR par IP publique (évite d'appeler un service externe à chaque requête)
  getGeo(ip) { return db.geoip[ip] || null; },
  setGeo(ip, data) { if (ip) { db.geoip[ip] = { ...data, ts: Date.now() }; save(db); } },
  getSession(token) {
    const s = db.sessions[token];
    if (!s) return null;
    if (!s.expires_at || s.expires_at < Date.now()) { delete db.sessions[token]; save(db); return null; }
    return s;
  },
  touchSession(token, ip, hostname) {
    const s = db.sessions[token];
    if (s) { s.last_seen = new Date().toISOString(); if (ip) s.ip = ip; if (hostname) s.hostname = hostname; save(db); }
  },
  deleteSession(token) { if (db.sessions[token]) { delete db.sessions[token]; save(db); } },
  listSessions() { return db.sessions; },
  createMagicToken(userId) {
    const token = crypto.randomUUID() + crypto.randomUUID();
    db.magic_tokens[token] = { user_id: userId, created_at: new Date().toISOString(), expires_at: Date.now() + this.MAGIC_TTL_MS, used: false };
    save(db);
    return token;
  },
  getMagicToken(token) {
    const t = db.magic_tokens[token];
    if (!t || t.used || !t.expires_at || t.expires_at < Date.now()) return null;
    return t;
  },
  consumeMagicToken(token) { if (db.magic_tokens[token]) { db.magic_tokens[token].used = true; save(db); } },
  // Journal de traçabilité (plafonné à 3000 entrées)
  addAudit(userId, action, detail) {
    if (!db.audit) db.audit = [];
    db.audit.push({ ts: new Date().toISOString(), user_id: userId || null, action, detail: (detail || '').slice(0, 300) });
    if (db.audit.length > 3000) db.audit = db.audit.slice(-3000);
    save(db);
  },
  getAudit() { return db.audit || []; },
  // Calendriers externes (iCal)
  getExternalCalendars() { return db.external_calendars; },
  getExternalCalendar(id) { return db.external_calendars.find(c => c.id === id); },
  addExternalCalendar(c) { db.external_calendars.push(c); save(db); },
  deleteExternalCalendar(id) { db.external_calendars = db.external_calendars.filter(c => c.id !== id); save(db); },
  prepare(sql) {
    return {
      get: (...params) => {
        if (sql.includes('FROM users WHERE email = ? AND password = ?')) return db.users.find(u => u.email === params[0] && u.password === params[1]);
        if (sql.includes('FROM users WHERE email = ?')) return db.users.find(u => u.email === params[0]);
        if (sql.includes('FROM users WHERE id = ?')) return db.users.find(u => u.id === params[0]);
        if (sql.includes('FROM users WHERE ics_token = ?')) return db.users.find(u => u.ics_token === params[0]);
        if (sql.includes('FROM events WHERE id = ?')) return db.events.find(e => e.id === params[0]);
        return undefined;
      },
      all: (...params) => {
        if (sql.includes('ORDER BY role, name')) return [...db.users].sort((a,b)=>a.role.localeCompare(b.role)||a.name.localeCompare(b.name)).map(({id,name,email,role,color})=>({id,name,email,role,color}));
        if (sql.includes('ics_token FROM users')) return db.users.map(u=>({id:u.id,name:u.name,email:u.email,role:u.role,color:u.color,ics_token:u.ics_token}));
        return [];
      },
      run: (...params) => {
        if (sql.startsWith('INSERT INTO users')) db.users.push({ id: params[0], name: params[1], email: params[2], password: params[3], role: params[4], color: params[5], ics_token: params[6], created_at: new Date().toISOString() });
        else if (sql.startsWith('INSERT INTO events')) db.events.push({ id: params[0], title: params[1], description: params[2], start_time: params[3], end_time: params[4], all_day: params[5], location: params[6], created_by: params[7], created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        else if (sql.startsWith('INSERT INTO event_members')) db.event_members.push({ event_id: params[0], user_id: params[1] });
        else if (sql.startsWith('UPDATE events SET')) { const ev = db.events.find(e => e.id === params[6]); if (ev) { ev.title=params[0]; ev.description=params[1]; ev.start_time=params[2]; ev.end_time=params[3]; ev.all_day=params[4]; ev.location=params[5]; ev.updated_at=new Date().toISOString(); } }
        else if (sql.startsWith('UPDATE users SET')) { const u = db.users.find(x => x.id === params[5]); if (u) { u.name=params[0]; u.email=params[1]; u.role=params[2]; u.color=params[3]; if(params[4]) u.password=params[4]; } }
        else if (sql.startsWith('DELETE FROM events WHERE id = ?')) { db.events = db.events.filter(e => e.id !== params[0]); db.event_members = db.event_members.filter(em => em.event_id !== params[0]); }
        else if (sql.startsWith('DELETE FROM event_members WHERE event_id = ?')) db.event_members = db.event_members.filter(em => em.event_id !== params[0]);
        else if (sql.startsWith('DELETE FROM users WHERE id = ?')) db.users = db.users.filter(u => u.id !== params[0]);
        save(db);
        return { changes: 1 };
      }
    };
  },
  getEventsWithMembers(from, to, memberId) {
    return db.events
      .filter(e => {
        if (from && e.start_time < from) return false;
        if (to && e.end_time > to) return false;
        if (memberId && !db.event_members.some(em => em.event_id === e.id && em.user_id === memberId)) return false;
        return true;
      })
      .sort((a, b) => a.start_time.localeCompare(b.start_time))
      .map(e => {
        const creator = db.users.find(u => u.id === e.created_by);
        const members = db.event_members.filter(em => em.event_id === e.id).map(em => db.users.find(u => u.id === em.user_id)).filter(Boolean).map(u => ({ id: u.id, name: u.name, color: u.color }));
        return { ...e, creator_name: creator?.name, creator_color: creator?.color,
                 category: e.category_id ? (db.categories.find(c => c.id === e.category_id) || null) : null,
                 files: e.files || [], members };
      });
  },
  getEventsForUser(userId) {
    return db.events.filter(e => db.event_members.some(em => em.event_id === e.id && em.user_id === userId)).sort((a,b)=>a.start_time.localeCompare(b.start_time));
  }
};
