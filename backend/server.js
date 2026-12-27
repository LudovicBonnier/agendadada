// App Familiale - serveur 100% Node.js natif (zéro dépendance npm)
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

// --- Sessions persistantes (90 jours) stockées dans data.json via db ---
// (plus de sessions purement en mémoire : elles survivent au redémarrage)

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

// --- Hash mots de passe : sha256$sel$hash ---
function hashPwd(pwd, sel) {
  sel = sel || crypto.randomBytes(16).toString('hex');
  return 'sha256$' + sel + '$' + crypto.createHash('sha256').update(sel + pwd).digest('hex');
}
function checkPwd(pwd, stored) {
  if (typeof stored === 'string' && stored.startsWith('sha256$')) {
    const parts = stored.split('$');
    return crypto.createHash('sha256').update(parts[1] + pwd).digest('hex') === parts[2];
  }
  return stored === pwd; // ancien MDP en clair (sera re-hashé au login)
}

// --- Rate limit : 5 tentatives / 5 min par IP sur /api/login ---
const loginAttempts = {};
function rateLimitLogin(req, res, next) {
  const ip = req.socket.remoteAddress;
  const now = Date.now();
  if (!loginAttempts[ip] || loginAttempts[ip].reset < now) loginAttempts[ip] = { count: 0, reset: now + 5 * 60 * 1000 };
  loginAttempts[ip].count++;
  if (loginAttempts[ip].count > 5) return json(res, 429, { error: 'Trop de tentatives, réessaie dans 5 min' });
  next();
}

function readBody(req, limit = 15e6) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

const UPLOADS = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

function auth(req) {
  const h = req.headers['authorization'] || '';
  const token = h.replace('Bearer ', '');
  const sess = token ? db.getSession(token) : null;
  if (!sess) return null;
  // Met à jour last_seen au plus une fois par minute par session
  if (!sess._touched || Date.now() - sess._touched > 60000) { sess._touched = Date.now(); db.touchSession(token); }
  const user = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(sess.user_id);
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

function canEditEvent(user, ev) {
  if (user.role === 'admin') return true;
  if (ev.created_by === user.id) return true;
  if (ev.category_id) { const c = db.getCategory(ev.category_id); if (c && (c.member_ids || []).includes(user.id)) return true; }
  return false;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (m === 'OPTIONS') return json(res, 204, {});

  // ===== API =====
  if (p === '/api/login' && m === 'POST') {
    rateLimitLogin(req, res, () => {});
    if (res.headersSent) return;
    const { email, password } = await readBody(req);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !checkPwd(password, user.password)) return json(res, 401, { error: 'Identifiants incorrects' });
    // Migration : si l'ancien MDP était en clair, on le re-hash maintenant
    if (typeof user.password === 'string' && !user.password.startsWith('sha256$')) {
      db.prepare('UPDATE users SET name=?, email=?, role=?, color=?, password=? WHERE id=?')
        .run(user.name, user.email, user.role, user.color, hashPwd(password), user.id);
    }
    const token = db.createSession(user.id, req.headers['user-agent']);
    return json(res, 200, { token, user: { id: user.id, name: user.name, email: user.email, role: user.role, color: user.color } });
  }

  // --- Lien magique : demande de lien (rate-limité comme le login) ---
  if (p === '/api/magic-login' && m === 'POST') {
    rateLimitLogin(req, res, () => {});
    if (res.headersSent) return;
    const { email } = await readBody(req);
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (!user) return json(res, 404, { error: 'Aucun compte avec cet email' });
    const mtoken = db.createMagicToken(user.id);
    // Pas de serveur mail sur le Pi : le lien est renvoyé au demandeur (à partager à la personne concernée)
    return json(res, 200, { magic_url: `/magic?token=${mtoken}` });
  }

  // --- Lien magique : consommation -> crée une session 90 jours ---
  if (p === '/magic' && m === 'GET') {
    const mtoken = url.searchParams.get('token') || '';
    const mt = db.getMagicToken(mtoken);
    if (!mt) { res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<h1>❌ Lien invalide ou expiré</h1>'); }
    db.consumeMagicToken(mtoken);
    const token = db.createSession(mt.user_id, 'Lien magique · ' + (req.headers['user-agent'] || ''));
    const user = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(mt.user_id);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Appdada</title></head><body style="font-family:sans-serif;background:#1a1a2e;color:#eee;text-align:center;padding-top:3rem">
      <h1>✅ Connexion réussie</h1><p>Redirection…</p>
      <script>
        localStorage.setItem('app_token', ${JSON.stringify(token)});
        localStorage.setItem('app_user', ${JSON.stringify(JSON.stringify(user || {}))});
        location.href = '/';
      </script></body></html>`);
  }

  if (p === '/api/register' && m === 'POST') {
    const b = await readBody(req);
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(b.email)) return json(res, 409, { error: 'Email déjà utilisé' });
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO users (id, name, email, password, role, color, ics_token) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, b.name, b.email, hashPwd(b.password), b.role || 'enfant', b.color || '#3b82f6', crypto.randomUUID() + crypto.randomUUID());
    return json(res, 201, { id, name: b.name, email: b.email, role: b.role, color: b.color });
  }

  // --- Routes protégées ---
  const user = auth(req);
  const protectedRoutes = p.startsWith('/api/') || p.startsWith('/ics/');
  if (p.startsWith('/api/') && !user && p !== '/api/login' && p !== '/api/register') return json(res, 401, { error: 'Non authentifié' });

  if (p === '/api/settings' && m === 'GET') {
    return json(res, 200, db.getSettings());
  }
  if (p === '/api/settings' && m === 'PUT') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    if (b.school_zone) db.setSetting('school_zone', b.school_zone);
    return json(res, 200, db.getSettings());
  }

  if (p === '/api/members' && m === 'GET') {
    return json(res, 200, db.prepare('SELECT id, name, email, role, color FROM users ORDER BY role, name').all());
  }

  // --- Déconnexion : révoque la session courante côté serveur ---
  if (p === '/api/logout' && m === 'POST') {
    const h = req.headers['authorization'] || '';
    db.deleteSession(h.replace('Bearer ', ''));
    return json(res, 200, { success: true });
  }

  // --- Appareils connus / sessions actives (admin) ---
  if (p === '/api/admin/devices' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const list = Object.entries(db.listSessions()).map(([token, s]) => {
      const u = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(s.user_id);
      return { token: token.slice(0, 8) + '…', full_token: token, user: u ? { name: u.name, email: u.email, role: u.role } : null,
               device: s.device, created_at: s.created_at, last_seen: s.last_seen, expires_at: new Date(s.expires_at).toISOString() };
    }).sort((a, b) => (b.last_seen || '').localeCompare(a.last_seen || ''));
    return json(res, 200, list);
  }
  const dm = p.match(/^\/api\/admin\/devices\/(.+)$/);
  if (dm && m === 'DELETE') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    db.deleteSession(decodeURIComponent(dm[1]));
    return json(res, 200, { success: true });
  }

  // --- Lien magique pour un membre (admin) ---
  const um = p.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/magic$/);
  if (um && m === 'POST') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(um[1]);
    if (!u) return json(res, 404, { error: 'Membre introuvable' });
    const mtoken = db.createMagicToken(um[1]);
    return json(res, 200, { magic_url: `/magic?token=${mtoken}` });
  }

  if (p === '/api/events' && m === 'GET') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to'), member = url.searchParams.get('member');
    return json(res, 200, db.getEventsWithMembers(from, to, member));
  }

  // --- Catégories d'événements (admin gère, tous les membres voient) ---
  if (p === '/api/categories' && m === 'GET') {
    return json(res, 200, db.getCategories().map(c => ({ ...c, members: (c.member_ids||[]).map(id => { const u = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(id); return u; }).filter(Boolean) })));
  }
  if (p === '/api/categories' && m === 'POST') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    const cat = { id: crypto.randomUUID(), name: b.name, color: b.color || '#8b5cf6', member_ids: b.member_ids || [] };
    db.addCategory(cat);
    return json(res, 201, cat);
  }
  let cm = p.match(/^\/api\/categories\/([a-f0-9-]+)$/);
  if (cm && m === 'PUT') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    db.updateCategory(cm[1], { name: b.name, color: b.color, member_ids: b.member_ids });
    return json(res, 200, { success: true });
  }
  if (cm && m === 'DELETE') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    db.deleteCategory(cm[1]);
    return json(res, 200, { success: true });
  }

  if (p === '/api/events' && m === 'POST') {
    const b = await readBody(req);
    if (!b.title || !b.start_time || !b.end_time) return json(res, 400, { error: 'Titre, début et fin requis' });
    let members = b.member_ids || [user.id];
    if (user.role === 'enfant') members = [user.id];
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO events (id, title, description, start_time, end_time, all_day, location, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, b.title, b.description || '', b.start_time, b.end_time, b.all_day ? 1 : 0, b.location || '', user.id);
    // catégorie propriétaire (si choisie)
    if (b.category_id && db.getCategory(b.category_id)) db._data.events.find(e => e.id === id).category_id = b.category_id;
    db._save();
    for (const mm of members) db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(id, mm);
    return json(res, 201, db.prepare('SELECT * FROM events WHERE id = ?').get(id));
  }

  let mm = p.match(/^\/api\/events\/([a-f0-9-]+)$/);

  // --- Pièces jointes d'un événement ---
  let fm = p.match(/^\/api\/events\/([a-f0-9-]+)\/files$/);
  if (fm && m === 'POST') { // upload (JSON base64)
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(fm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (user.role !== 'admin' && ev.created_by !== user.id) return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    if (!b.name || !b.data) return json(res, 400, { error: 'name et data requis' });
    const safeName = String(b.name).replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 120);
    const dir = path.join(UPLOADS, fm[1]);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, safeName), Buffer.from(b.data, 'base64'));
    if (!ev.files) ev.files = [];
    ev.files.push({ name: safeName, size: Buffer.from(b.data, 'base64').length, uploaded_by: user.name, at: new Date().toISOString() });
    db.prepare('UPDATE events SET title=?, description=?, start_time=?, end_time=?, all_day=?, location=? WHERE id=?')
      .run(ev.title, ev.description, ev.start_time, ev.end_time, ev.all_day, ev.location, fm[1]);
    // persistance du champ files via db interne
    db._data.events.find(e => e.id === fm[1]).files = ev.files; db._save();
    return json(res, 201, ev.files);
  }
  fm = p.match(/^\/api\/events\/([a-f0-9-]+)\/files\/(.+)$/);
  if (fm && m === 'GET') { // téléchargement
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(fm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    const fpath = path.join(UPLOADS, fm[1], decodeURIComponent(fm[2]));
    if (!fpath.startsWith(UPLOADS) || !fs.existsSync(fpath)) return json(res, 404, { error: 'Fichier introuvable' });
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${fm[2]}"` });
    return fs.createReadStream(fpath).pipe(res);
  }
  if (fm && m === 'DELETE') {
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(fm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (user.role !== 'admin' && ev.created_by !== user.id) return json(res, 403, { error: 'Droits insuffisants' });
    const name = decodeURIComponent(fm[2]);
    try { fs.unlinkSync(path.join(UPLOADS, fm[1], name)); } catch {}
    const e2 = db._data.events.find(e => e.id === fm[1]);
    e2.files = (e2.files || []).filter(f => f.name !== name); db._save();
    return json(res, 200, { success: true });
  }

  if (mm && m === 'PUT') {
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (!canEditEvent(user, ev)) return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    db.prepare('UPDATE events SET title=?, description=?, start_time=?, end_time=?, all_day=?, location=? WHERE id=?')
      .run(b.title || ev.title, b.description ?? ev.description, b.start_time || ev.start_time, b.end_time || ev.end_time, b.all_day !== undefined ? (b.all_day?1:0) : ev.all_day, b.location ?? ev.location, mm[1]);
    if (b.category_id !== undefined) {
      const e2 = db._data.events.find(e => e.id === mm[1]);
      if (b.category_id && db.getCategory(b.category_id)) e2.category_id = b.category_id; else delete e2.category_id;
      db._save();
    }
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
    if (!canEditEvent(user, ev)) return json(res, 403, { error: 'Droits insuffisants' });
    db.prepare('DELETE FROM events WHERE id = ?').run(mm[1]);
    return json(res, 200, { success: true });
  }

  if (p === '/api/admin/users' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    return json(res, 200, db.prepare('SELECT id, name, email, role, color, ics_token FROM users').all());
  }

  // Liste globale des documents (admin) avec flag "passé"
  if (p === '/api/admin/files' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const now = new Date().toISOString();
    const out = [];
    for (const e of db.getEventsWithMembers()) {
      for (const f of (e.files || [])) {
        out.push({ ...f, event_id: e.id, event_title: e.title, event_start: e.start_time, past: e.end_time < now });
      }
    }
    out.sort((a, b) => (a.past === b.past) ? b.at.localeCompare(a.at) : (a.past ? 1 : -1));
    return json(res, 200, out);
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
      .run(b.name || u.name, b.email || u.email, b.role || u.role, b.color || u.color, b.password ? hashPwd(b.password) : null, mm[1]);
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
      full_url: `https://app.bonnier.fr/ics/${u.ics_token}.ics`,
      name: u.name
    });
  }

  // ===== Flux iCal public =====
  mm = p.match(/^\/ics\/([a-f0-9-]+)\.ics$/);
  if (mm) {
    const u = db.prepare('SELECT * FROM users WHERE ics_token = ?').get(mm[1]);
    if (!u) { res.writeHead(404); return res.end('Calendrier introuvable'); }
    const events = db.getEventsForUser(u.id);
    let ics = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//App Familiale//FR','CALSCALE:GREGORIAN','METHOD:PUBLISH',
      `X-WR-CALNAME:App de ${escapeICS(u.name)}`,'X-WR-TIMEZONE:Europe/Paris','X-PUBLISHED-TTL:PT1H'];
    for (const ev of events) {
      const lines = ['BEGIN:VEVENT', `UID:${ev.id}@app-familial`, `DTSTAMP:${toICSDateTime(new Date().toISOString())}`, 'SEQUENCE:0', 'STATUS:CONFIRMED'];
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

  // Version courante du serveur (sha git local) — pour détecter une APK à mettre à jour
  if (p === '/version.txt') {
    try {
      const sha = require('child_process').execSync('git -C ' + path.join(__dirname, '..') + ' log -1 --format=%h').toString().trim();
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      return res.end(sha);
    } catch { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('unknown'); }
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
  console.log(`✅ AppDada démarré sur le port ${PORT}`);
});
