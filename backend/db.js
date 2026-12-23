// Stockage JSON simple avec écriture ATOMIQUE (tmp + rename)
// Sur le serveur Linux (OVH), SQLite est utilisé automatiquement si better-sqlite3 est installé.
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

// --- Choisir SQLite (prod Linux) si better-sqlite3 est disponible, sinon JSON (dev Windows) ---
let useSqlite = false;
try {
  require.resolve('better-sqlite3');
  useSqlite = true;
} catch { useSqlite = false; }

if (useSqlite) {
  module.exports = require('./db-sqlite');
} else {
  initJsonDb();
}

function initJsonDb() {
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_FILE = path.join(__dirname, 'data.json');
const TMP_FILE = DATA_FILE + '.tmp';

function load() {
  if (fs.existsSync(DATA_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch {
      return { users: [], events: [], event_members: [] };
    }
  }
  return { users: [], events: [], event_members: [] };
}

// Écriture atomique : écrire dans .tmp puis renommer (évite la corruption si crash)
function save(data) {
  fs.writeFileSync(TMP_FILE, JSON.stringify(data, null, 2));
  fs.renameSync(TMP_FILE, DATA_FILE);
}

// Initialisation avec données de démo
let db = load();

if (db.users.length === 0) {
  const defaultUsers = [
    { id: uuidv4(), name: 'Ludovic BONNIER',  email: 'ludovic@famille.local', password: 'admin123',  role: 'admin',  color: '#f59e0b', ics_token: uuidv4() + uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'yula bonnier',     email: 'yula@famille.local',    password: 'parent123', role: 'parent', color: '#ef4444', ics_token: uuidv4() + uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'Audrey BERTHOMIER', email: 'audrey@famille.local', password: 'parent123', role: 'parent', color: '#22c55e', ics_token: uuidv4() + uuidv4(), created_at: new Date().toISOString() },
    { id: uuidv4(), name: 'Enfant',           email: 'enfant@famille.local',  password: 'enfant123', role: 'enfant', color: '#3b82f6', ics_token: uuidv4() + uuidv4(), created_at: new Date().toISOString() },
  ];
  db.users = defaultUsers;

  const ludovic = defaultUsers[0];
  const yula = defaultUsers[1];

  const sampleEvents = [
    { title: 'Boom de la nouvelle année !', start: '2027-01-01T00:00:00', end: '2027-01-01T23:59:00', all_day: 1, by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Récit de voyage de Bernard', start: '2027-01-15T18:30:00', end: '2027-01-15T19:30:00', by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Osons le vélo',             start: '2027-01-21T18:30:00', end: '2027-01-21T19:00:00', by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Copil réa',                  start: '2027-01-28T14:00:00', end: '2027-01-28T15:00:00', by: yula.id,    members: [ludovic.id, yula.id] },
  ];

  for (const ev of sampleEvents) {
    const eid = uuidv4();
    db.events.push({
      id: eid, title: ev.title, description: '', start_time: ev.start,
      end_time: ev.end, all_day: ev.all_day ? 1 : 0, location: '', created_by: ev.by,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString()
    });
    for (const m of ev.members) {
      db.event_members.push({ event_id: eid, user_id: m });
    }
  }
  save(db);
}

// API de commodité façon "db.prepare().get()/all()/run()"
module.exports = {
  _data: db,
  _save: () => save(db),

  prepare(sql) {
    // On émule les requêtes nécessaires avec des filtres JS
    return {
      get: (...params) => {
        if (sql.includes('FROM users WHERE email = ? AND password = ?'))
          return db.users.find(u => u.email === params[0] && u.password === params[1]);
        if (sql.includes('FROM users WHERE email = ?'))
          return db.users.find(u => u.email === params[0]);
        if (sql.includes('FROM users WHERE id = ?'))
          return db.users.find(u => u.id === params[0]);
        if (sql.includes('FROM users WHERE ics_token = ?'))
          return db.users.find(u => u.ics_token === params[0]);
        if (sql.includes('FROM events WHERE id = ?'))
          return db.events.find(e => e.id === params[0]);
        return undefined;
      },
      all: (...params) => {
        if (sql.includes('SELECT id, name, email, role, color FROM users ORDER BY'))
          return [...db.users].sort((a,b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name))
            .map(({id,name,email,role,color}) => ({id,name,email,role,color}));
        if (sql.includes('SELECT id, name, email, role, color, ics_token FROM users'))
          return db.users.map(u => ({id:u.id,name:u.name,email:u.email,role:u.role,color:u.color,ics_token:u.ics_token}));
        return [];
      },
      run: (...params) => {
        if (sql.startsWith('INSERT OR IGNORE INTO users') || sql.startsWith('INSERT INTO users')) {
          db.users.push({ id: params[0], name: params[1], email: params[2], password: params[3], role: params[4], color: params[5], ics_token: params[6], created_at: new Date().toISOString() });
        } else if (sql.startsWith('INSERT INTO events') || sql.startsWith('INSERT OR IGNORE INTO events')) {
          db.events.push({ id: params[0], title: params[1], description: params[2], start_time: params[3], end_time: params[4], all_day: params[5], location: params[6], created_by: params[7], created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        } else if (sql.startsWith('INSERT INTO event_members') || sql.startsWith('INSERT OR IGNORE INTO event_members')) {
          db.event_members.push({ event_id: params[0], user_id: params[1] });
        } else if (sql.startsWith('UPDATE events SET')) {
          const ev = db.events.find(e => e.id === params[7]);
          if (ev) { ev.title=params[0]; ev.description=params[1]; ev.start_time=params[2]; ev.end_time=params[3]; ev.all_day=params[4]; ev.location=params[5]; ev.updated_at=new Date().toISOString(); }
        } else if (sql.startsWith('UPDATE users SET')) {
          const u = db.users.find(x => x.id === params[5]);
          if (u) { u.name=params[0]; u.email=params[1]; u.role=params[2]; u.color=params[3]; if(params[4]) u.password=params[4]; }
        } else if (sql.startsWith('DELETE FROM events WHERE id = ?')) {
          db.events = db.events.filter(e => e.id !== params[0]);
          db.event_members = db.event_members.filter(em => em.event_id !== params[0]);
        } else if (sql.startsWith('DELETE FROM event_members WHERE event_id = ?')) {
          db.event_members = db.event_members.filter(em => em.event_id !== params[0]);
        } else if (sql.startsWith('DELETE FROM users WHERE id = ?')) {
          db.users = db.users.filter(u => u.id !== params[0]);
        }
        save(db);
        return { changes: 1 };
      }
    };
  },

  // Requête custom pour les événements avec jointures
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
        const members = db.event_members
          .filter(em => em.event_id === e.id)
          .map(em => db.users.find(u => u.id === em.user_id))
          .filter(Boolean)
          .map(u => ({ id: u.id, name: u.name, color: u.color }));
        return { ...e, creator_name: creator?.name, creator_color: creator?.color, members };
      });
  },

  getEventsForUser(userId) {
    return db.events
      .filter(e => db.event_members.some(em => em.event_id === e.id && em.user_id === userId))
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
};

} // fin initJsonDb()
