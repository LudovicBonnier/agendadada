// Serveur API Agenda Familial Partagé
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { v4: uuidv4 } = require('uuid');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(bodyParser.json());

// --- Authentification simple (session par token en mémoire) ---
const sessions = {}; // token -> userId

function auth(req, res, next) {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  if (!token || !sessions[token]) return res.status(401).json({ error: 'Non authentifié' });
  const user = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(sessions[token]);
  if (!user) return res.status(401).json({ error: 'Session invalide' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Droits insuffisants' });
    next();
  };
}

// --- Routes publiques ---

// Connexion
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND password = ?').get(email, password);
  if (!user) return res.status(401).json({ error: 'Identifiants incorrects' });
  const token = uuidv4();
  sessions[token] = user.id;
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role, color: user.color } });
});

// Inscription
app.post('/api/register', (req, res) => {
  const { name, email, password, role, color } = req.body;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return res.status(409).json({ error: 'Email déjà utilisé' });
  const id = uuidv4();
  const icsToken = uuidv4() + uuidv4();
  db.prepare('INSERT INTO users (id, name, email, password, role, color, ics_token) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, name, email, password, role || 'enfant', color || '#3b82f6', icsToken);
  res.status(201).json({ id, name, email, role, color });
});

// --- Routes protégées ---

// Liste des membres
app.get('/api/members', auth, (req, res) => {
  res.json(db.prepare('SELECT id, name, email, role, color FROM users ORDER BY role, name').all());
});

// Liste des événements
app.get('/api/events', auth, (req, res) => {
  const { from, to, member } = req.query;
  const events = db.getEventsWithMembers(from, to, member);
  res.json(events);
});

// Créer un événement
app.post('/api/events', auth, (req, res) => {
  const { title, description, start_time, end_time, all_day, location, member_ids } = req.body;
  if (!title || !start_time || !end_time) return res.status(400).json({ error: 'Titre, début et fin requis' });

  let members = member_ids || [req.user.id];
  if (req.user.role === 'enfant') members = [req.user.id];

  const id = uuidv4();
  db.prepare('INSERT INTO events (id, title, description, start_time, end_time, all_day, location, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, title, description || '', start_time, end_time, all_day ? 1 : 0, location || '', req.user.id);
  for (const m of members) {
    db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(id, m);
  }

  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  res.status(201).json(event);
});

// Modifier un événement
app.put('/api/events/:id', auth, (req, res) => {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Événement introuvable' });
  if (req.user.role !== 'admin' && ev.created_by !== req.user.id)
    return res.status(403).json({ error: 'Vous ne pouvez modifier que vos propres événements' });

  const { title, description, start_time, end_time, all_day, location, member_ids } = req.body;
  db.prepare('UPDATE events SET title=?, description=?, start_time=?, end_time=?, all_day=?, location=?, updated_at=datetime(\'now\') WHERE id=?')
    .run(title || ev.title, description ?? ev.description, start_time || ev.start_time, end_time || ev.end_time,
         all_day !== undefined ? (all_day ? 1 : 0) : ev.all_day, location ?? ev.location, req.params.id);

  if (member_ids) {
    if (req.user.role === 'enfant') member_ids = [req.user.id];
    db.prepare('DELETE FROM event_members WHERE event_id = ?').run(req.params.id);
    for (const m of member_ids) {
      db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(req.params.id, m);
    }
  }
  res.json(db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id));
});

// Supprimer un événement
app.delete('/api/events/:id', auth, (req, res) => {
  const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Événement introuvable' });
  if (req.user.role !== 'admin' && ev.created_by !== req.user.id)
    return res.status(403).json({ error: 'Vous ne pouvez supprimer que vos propres événements' });
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// Gestion des membres (admin)
app.get('/api/admin/users', auth, requireRole('admin'), (req, res) => {
  res.json(db.prepare('SELECT id, name, email, role, color, ics_token FROM users').all());
});

app.put('/api/admin/users/:id', auth, requireRole('admin'), (req, res) => {
  const { name, email, role, color, password } = req.body;
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  // Vérifier l'unicité de l'email si modifié
  if (email && email !== u.email) {
    const dup = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (dup) return res.status(409).json({ error: 'Cet email est déjà utilisé par un autre membre' });
  }
  db.prepare('UPDATE users SET name=?, email=?, role=?, color=?, password=COALESCE(?, password) WHERE id=?')
    .run(name || u.name, email || u.email, role || u.role, color || u.color, password || null, req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/users/:id', auth, requireRole('admin'), (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Impossible de se supprimer soi-même' });
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// --- Flux iCal (.ics) pour Outlook / Google Calendar ---
// Convertit une date locale (sans fuseau, ex: "2027-01-15T18:30:00") en UTC ICS avec Z
// ou en format DATE (jour entier) pour les événements all_day.
function toICSDateTime(localStr) {
  // localStr ex: "2027-01-15T18:30:00" -> interprété comme heure locale du serveur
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

app.get('/ics/:token.ics', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE ics_token = ?').get(req.params.token);
  if (!user) return res.status(404).send('Calendrier introuvable');

  const events = db.getEventsForUser(user.id);

  let ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Agenda Familial//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:Agenda de ${escapeICS(user.name)}`,
    'X-WR-TIMEZONE:Europe/Paris',
    'X-PUBLISHED-TTL:PT1H',
  ];

  for (const ev of events) {
    const lines = [
      'BEGIN:VEVENT',
      `UID:${ev.id}@agenda-familial`,
      `DTSTAMP:${toICSDateTime(new Date().toISOString())}`,
      `SEQUENCE:0`,
      `STATUS:CONFIRMED`,
    ];
    if (ev.all_day) {
      // Événement journée entière : DTSTART/DTEND en VALUE=DATE (DTEND exclusif = lendemain)
      const endExclusive = new Date(ev.end_time);
      endExclusive.setDate(endExclusive.getDate() + 1);
      const pad = n => String(n).padStart(2, '0');
      const endDateOnly = `${endExclusive.getFullYear()}${pad(endExclusive.getMonth()+1)}${pad(endExclusive.getDate())}`;
      lines.push(`DTSTART;VALUE=DATE:${toICSDateOnly(ev.start_time)}`);
      lines.push(`DTEND;VALUE=DATE:${endDateOnly}`);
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

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="agenda-${user.name.replace(/\s+/g, '-')}.ics"`);
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.send(ics.join('\r\n'));
});

// Token ICS personnel
app.get('/api/my-ics', auth, (req, res) => {
  const u = db.prepare('SELECT ics_token, name FROM users WHERE id = ?').get(req.user.id);
  // Construire l'URL avec l'IP locale du serveur (pas localhost, inaccessible depuis Outlook/Exchange)
  const os = require('os');
  const nets = os.networkInterfaces();
  let localIP = 'localhost';
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) { localIP = net.address; break; }
    }
  }
  const port = process.env.PORT || 3000;
  const fullUrl = `http://${localIP}:${port}/ics/${u.ics_token}.ics`;
  res.json({
    ics_url: `/ics/${u.ics_token}.ics`,
    full_url: fullUrl,
    local_url: `http://localhost:${port}/ics/${u.ics_token}.ics`,
    name: u.name
  });
});

// Servir le frontend statique
app.use(express.static(require('path').join(__dirname, '..', 'frontend')));

app.listen(PORT, '0.0.0.0', () => {
  const os = require('os');
  const nets = os.networkInterfaces();
  let localIP = 'localhost';
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) { localIP = net.address; break; }
    }
  }
  console.log(`✅ Agenda familial démarré :`);
  console.log(`   Local   : http://localhost:${PORT}`);
  console.log(`   Réseau  : http://${localIP}:${PORT}  ← utiliser cette URL pour l'abonnement iCal dans Outlook`);
});
