// Base de données SQLite (production Linux/OVH) - better-sqlite3 compile nativement sur Linux
const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const db = new Database(path.join(__dirname, 'agenda.db'));
db.pragma('journal_mode = WAL'); // écritures concurrentes sûres

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'enfant',
    color TEXT NOT NULL DEFAULT '#3b82f6',
    ics_token TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    all_day INTEGER DEFAULT 0,
    location TEXT DEFAULT '',
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS event_members (
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_events_start ON events(start_time);
  CREATE INDEX IF NOT EXISTS idx_event_members_user ON event_members(user_id);
`);

// Données de démo si base vide
const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
if (count === 0) {
  const defaultUsers = [
    { name: 'Ludovic BONNIER',  email: 'ludovic@famille.local', password: 'admin123',  role: 'admin',  color: '#f59e0b' },
    { name: 'yula bonnier',     email: 'yula@famille.local',    password: 'parent123', role: 'parent', color: '#ef4444' },
    { name: 'Audrey BERTHOMIER', email: 'audrey@famille.local', password: 'parent123', role: 'parent', color: '#22c55e' },
    { name: 'Enfant',           email: 'enfant@famille.local',  password: 'enfant123', role: 'enfant', color: '#3b82f6' },
  ];
  const insU = db.prepare('INSERT INTO users (id,name,email,password,role,color,ics_token) VALUES (?,?,?,?,?,?,?)');
  const users = defaultUsers.map(u => { const id = uuidv4(); insU.run(id, u.name, u.email, u.password, u.role, u.color, uuidv4()+uuidv4()); return { ...u, id }; });
  const ludovic = users[0], yula = users[1];

  const insE = db.prepare('INSERT INTO events (id,title,description,start_time,end_time,all_day,location,created_by) VALUES (?,?,?,?,?,?,?,?)');
  const insM = db.prepare('INSERT INTO event_members (event_id,user_id) VALUES (?,?)');
  const samples = [
    { title: 'Boom de la nouvelle année !', start: '2027-01-01T00:00:00', end: '2027-01-01T23:59:00', all_day: 1, by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Récit de voyage de Bernard', start: '2027-01-15T18:30:00', end: '2027-01-15T19:30:00', by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Osons le vélo',              start: '2027-01-21T18:30:00', end: '2027-01-21T19:00:00', by: ludovic.id, members: [ludovic.id, yula.id] },
    { title: 'Copil réa',                   start: '2027-01-28T14:00:00', end: '2027-01-28T15:00:00', by: yula.id,    members: [ludovic.id, yula.id] },
  ];
  for (const ev of samples) {
    const eid = uuidv4();
    insE.run(eid, ev.title, '', ev.start, ev.end, ev.all_day ? 1 : 0, '', ev.by);
    for (const m of ev.members) insM.run(eid, m);
  }
}

module.exports = {
  prepare: (sql) => db.prepare(sql),
  getEventsWithMembers(from, to, memberId) {
    let sql = `SELECT e.*, u.name AS creator_name, u.color AS creator_color
               FROM events e JOIN users u ON e.created_by = u.id`;
    const conds = [], params = [];
    if (from) { conds.push('e.start_time >= ?'); params.push(from); }
    if (to)   { conds.push('e.end_time <= ?');   params.push(to); }
    if (memberId) { sql += ' JOIN event_members em ON e.id = em.event_id'; conds.push('em.user_id = ?'); params.push(memberId); }
    if (conds.length) sql += ' WHERE ' + conds.join(' AND ');
    sql += ' ORDER BY e.start_time';
    const events = db.prepare(sql).all(...params);
    const getMembers = db.prepare('SELECT u.id, u.name, u.color FROM event_members em JOIN users u ON em.user_id = u.id WHERE em.event_id = ?');
    return events.map(e => ({ ...e, members: getMembers.all(e.id) }));
  },
  getEventsForUser(userId) {
    return db.prepare(`SELECT e.* FROM events e JOIN event_members em ON e.id = em.event_id
                       WHERE em.user_id = ? ORDER BY e.start_time`).all(userId);
  }
};
