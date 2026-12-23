// Agenda Familial - serveur 100% Node.js natif (zéro dépendance npm)
// Compatible hébergement mutualisé OVH (déploiement Git seul, sans npm install)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const FRONTEND = path.join(__dirname, '..', 'frontend');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.ics': 'text/calendar; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};

// --- Sessions en mémoire ---
const sessions = {};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

function auth(req) {
  const h = req.headers['authorization'] || '';
  const token = h.replace('Bearer ', '');
  if (!token || !sessions[token]) return null;
  const user = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(sessions[token]);
  return user || null;
}

function toICSDateTime(localStr) {
  const d = new Date(localStr);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth()+1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
function toICSDateOnly(localStr) {
  const d = new Date(localStr);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}`;
}
function escapeICS(s) {
  return (s || '').replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (m === 'OPTIONS') return json(res, 204, {});

  // ===== API =====
  if (p === '/api/login' && m === 'POST') {
    const { email, password } = await readBody(req);
    const user = db.prepare('SELECT * FROM users WHERE email = ? AND password = ?').get(email, password);
    if (!user) return json(res, 401, { error: 'Identifiants incorrects' });
    const token = crypto.randomUUID();
    sessions[token] = user.id;
    return json(res, 200, { token, user: { id: user.id, name: user.name, email: user.email, role: user.role, color: user.color } });
  }

  if (p === '/api/register' && m === 'POST') {
    const b = await readBody(req);
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(b.email)) return json(res, 409, { error: 'Email déjà utilisé' });
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO users (id, name, email, password, role, color, ics_token) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, b.name, b.email, b.password, b.role || 'enfant', b.color || '#3b82f6', crypto.randomUUID() + crypto.randomUUID());
    return json(res, 201, { id, name: b.name, email: b.email, role: b.role, color: b.color });
  }

  // --- Routes protégées ---
  const user = auth(req);
  const protectedRoutes = p.startsWith('/api/') || p.startsWith('/ics/');
  if (p.startsWith('/api/') && !user && p !== '/api/login' && p !== '/api/register') return json(res, 401, { error: 'Non authentifié' });

  if (p === '/api/members' && m === 'GET') {
    return json(res, 200, db.prepare('SELECT id, name, email, role, color FROM users ORDER BY role, name').all());
  }

  if (p === '/api/events' && m === 'GET') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to'), member = url.searchParams.get('member');
    return json(res, 200, db.getEventsWithMembers(from, to, member));
  }

  if (p === '/api/events' && m === 'POST') {
    const b = await readBody(req);
    if (!b.title || !b.start_time || !b.end_time) return json(res, 400, { error: 'Titre, début et fin requis' });
    let members = b.member_ids || [user.id];
    if (user.role === 'enfant') members = [user.id];
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO events (id, title, description, start_time, end_time, all_day, location, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, b.title, b.description || '', b.start_time, b.end_time, b.all_day ? 1 : 0, b.location || '', user.id);
    for (const mm of members) db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(id, mm);
    return json(res, 201, db.prepare('SELECT * FROM events WHERE id = ?').get(id));
  }

  let mm = p.match(/^\/api\/events\/([a-f0-9-]+)$/);
  if (mm && m === 'PUT') {
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (user.role !== 'admin' && ev.created_by !== user.id) return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    db.prepare('UPDATE events SET title=?, description=?, start_time=?, end_time=?, all_day=?, location=? WHERE id=?')
      .run(b.title || ev.title, b.description ?? ev.description, b.start_time || ev.start_time, b.end_time || ev.end_time, b.all_day !== undefined ? (b.all_day?1:0) : ev.all_day, b.location ?? ev.location, mm[1]);
    if (b.member_ids) {
      let ids = b.member_ids;
      if (user.role === 'enfant') ids = [user.id];
      db.prepare('DELETE FROM event_members WHERE event_id = ?').run(mm[1]);
      for (const x of ids) db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(mm[1], x);
    }
    return json(res, 200, db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]));
  }
  if (mm && m === 'DELETE') {
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (user.role !== 'admin' && ev.created_by !== user.id) return json(res, 403, { error: 'Droits insuffisants' });
    db.prepare('DELETE FROM events WHERE id = ?').run(mm[1]);
    return json(res, 200, { success: true });
  }

  if (p === '/api/admin/users' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    return json(res, 200, db.prepare('SELECT id, name, email, role, color, ics_token FROM users').all());
  }
  mm = p.match(/^\/api\/admin\/users\/([a-f0-9-]+)$/);
  if (mm && m === 'PUT') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(mm[1]);
    if (!u) return json(res, 404, { error: 'Utilisateur introuvable' });
    const b = await readBody(req);
    if (b.email && b.email !== u.email && db.prepare('SELECT id FROM users WHERE email = ?').get(b.email))
      return json(res, 409, { error: 'Cet email est déjà utilisé par un autre membre' });
    db.prepare('UPDATE users SET name=?, email=?, role=?, color=?, password=COALESCE(?, password) WHERE id=?')
      .run(b.name || u.name, b.email || u.email, b.role || u.role, b.color || u.color, b.password || null, mm[1]);
    return json(res, 200, { success: true });
  }
  if (mm && m === 'DELETE') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    if (mm[1] === user.id) return json(res, 400, { error: 'Impossible de se supprimer soi-même' });
    db.prepare('DELETE FROM users WHERE id = ?').run(mm[1]);
    return json(res, 200, { success: true });
  }

  if (p === '/api/my-ics' && m === 'GET') {
    const u = db.prepare('SELECT ics_token, name FROM users WHERE id = ?').get(user.id);
    const os = require('os');
    let localIP = 'localhost';
    for (const name of Object.keys(os.networkInterfaces()))
      for (const net of os.networkInterfaces()[name] || [])
        if (net.family === 'IPv4' && !net.internal) localIP = net.address;
    return json(res, 200, {
      ics_url: `/ics/${u.ics_token}.ics`,
      full_url: `https://agenda.bonnier.fr/ics/${u.ics_token}.ics`,
      name: u.name
    });
  }

  // ===== Flux iCal public =====
  mm = p.match(/^\/ics\/([a-f0-9-]+)\.ics$/);
  if (mm) {
    const u = db.prepare('SELECT * FROM users WHERE ics_token = ?').get(mm[1]);
    if (!u) { res.writeHead(404); return res.end('Calendrier introuvable'); }
    const events = db.getEventsForUser(u.id);
    let ics = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Agenda Familial//FR','CALSCALE:GREGORIAN','METHOD:PUBLISH',
      `X-WR-CALNAME:Agenda de ${escapeICS(u.name)}`,'X-WR-TIMEZONE:Europe/Paris','X-PUBLISHED-TTL:PT1H'];
    for (const ev of events) {
      const lines = ['BEGIN:VEVENT', `UID:${ev.id}@agenda-familial`, `DTSTAMP:${toICSDateTime(new Date().toISOString())}`, 'SEQUENCE:0', 'STATUS:CONFIRMED'];
      if (ev.all_day) {
        const endEx = new Date(ev.end_time); endEx.setDate(endEx.getDate() + 1);
        const pad = n => String(n).padStart(2, '0');
        lines.push(`DTSTART;VALUE=DATE:${toICSDateOnly(ev.start_time)}`);
        lines.push(`DTEND;VALUE=DATE:${endEx.getFullYear()}${pad(endEx.getMonth()+1)}${pad(endEx.getDate())}`);
      } else {
        lines.push(`DTSTART;TZID=Europe/Paris:${ev.start_time.replace(/[-:]/g, '').slice(0, 15)}`);
        lines.push(`DTEND;TZID=Europe/Paris:${ev.end_time.replace(/[-:]/g, '').slice(0, 15)}`);
      }
      lines.push(`SUMMARY:${escapeICS(ev.title)}`);
      if (ev.description) lines.push(`DESCRIPTION:${escapeICS(ev.description)}`);
      if (ev.location) lines.push(`LOCATION:${escapeICS(ev.location)}`);
      lines.push('END:VEVENT');
      ics.push(...lines);
    }
    ics.push('END:VCALENDAR');
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-cache, must-revalidate', 'Access-Control-Allow-Origin': '*' });
    return res.end(ics.join('\r\n'));
  }

  // ===== Fichiers statiques (frontend) =====
  let filePath = path.join(FRONTEND, p === '/' ? 'index.html' : p);
  if (!filePath.startsWith(FRONTEND)) { res.writeHead(403); return res.end(); }
  fs.readFile(filePath, (err, content) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(content);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ AgendaDada démarré sur le port ${PORT}`);
});
