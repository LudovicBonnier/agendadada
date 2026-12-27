// CalDAV minimal (zéro dépendance) — en lecture/écriture sur les catégories de l'utilisateur.
// Montage : /caldav/  — auth Basic (email + token CalDAV dédié, généré automatiquement).
// Un calendrier CalDAV = une catégorie dont l'utilisateur est membre.
// AUCUNE route existante n'est modifiée : ce module n'est appelé que pour p.startsWith('/caldav').
const crypto = require('crypto');
const db = require('./db');

const DAV = 'DAV:';
const CAL = 'urn:ietf:params:xml:ns:caldav';

function xmlEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function xml(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'application/xml; charset=utf-8',
    'DAV': '1, 2, 3, calendar-access',
    'Allow': 'OPTIONS, PROPFIND, REPORT, GET, PUT, DELETE',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Depth',
    'Access-Control-Allow-Methods': 'OPTIONS, PROPFIND, REPORT, GET, PUT, DELETE'
  });
  res.end(body || '');
}

// Auth Basic : email + token CalDAV (généré à la volée si absent)
function authCaldav(req) {
  const h = req.headers['authorization'] || '';
  if (!h.startsWith('Basic ')) return null;
  let decoded;
  try { decoded = Buffer.from(h.slice(6), 'base64').toString('utf8'); } catch { return null; }
  const i = decoded.indexOf(':');
  if (i < 0) return null;
  const email = decoded.slice(0, i).trim().toLowerCase();
  const token = decoded.slice(i + 1);
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
  if (!user) return null;
  if (!user.caldav_token) {
    db.prepare('UPDATE users SET caldav_token = ? WHERE id = ?').run(crypto.randomUUID() + crypto.randomUUID(), user.id);
    user.caldav_token = db.prepare('SELECT caldav_token FROM users WHERE id = ?').get(user.id).caldav_token;
  }
  if (user.caldav_token !== token) return null;
  return user;
}

// ---- iCal helpers ----
function icsDate(iso, allDay) {
  const d = String(iso || '').replace(/[-:]/g, '').replace(/\.\d+Z?$/, '');
  return allDay ? d.slice(0, 8) : d;
}
function fold(line) {
  // repli des lignes > 75 octets (approx UTF-8)
  const out = [];
  let l = line;
  while (Buffer.byteLength(l, 'utf8') > 75) {
    let cut = 75;
    while (Buffer.byteLength(l.slice(0, cut), 'utf8') > 75) cut--;
    out.push(l.slice(0, cut));
    l = ' ' + l.slice(cut);
  }
  out.push(l);
  return out.join('\r\n');
}
function eventToICS(ev, user) {
  const isOwner = ev.created_by === user.id || user.role === 'admin';
  const masked = ev.private && !isOwner;
  const lines = [
    'BEGIN:VEVENT',
    'UID:' + ev.id + '@appdada',
    'DTSTAMP:' + icsDate(ev.updated_at || ev.created_at || new Date().toISOString()),
    'SUMMARY:' + (masked ? '🔒 Occupé' : (ev.title || '(sans titre)')),
    ev.all_day
      ? 'DTSTART;VALUE=DATE:' + icsDate(ev.start_time, true)
      : 'DTSTART:' + icsDate(ev.start_time),
    ev.all_day
      ? 'DTEND;VALUE=DATE:' + icsDate(ev.end_time || ev.start_time, true)
      : 'DTEND:' + icsDate(ev.end_time || ev.start_time),
    'DESCRIPTION:' + (masked ? '' : (ev.description || '')),
    'LOCATION:' + (masked ? '' : (ev.location || '')),
    'CLASS:' + (ev.private ? 'PRIVATE' : 'PUBLIC'),
    'END:VEVENT'
  ];
  return 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//AppDada//CalDAV//FR\r\n' + lines.map(fold).join('\r\n') + '\r\nEND:VCALENDAR\r\n';
}
function unfold(text) {
  return String(text).replace(/\r\n[ \t]/g, '').replace(/\r\n/g, '\n');
}
function parseICSEvent(text) {
  const t = unfold(text);
  const get = (name) => {
    const m = t.match(new RegExp('^' + name + '[^:\\n]*:(.*)$', 'm'));
    return m ? m[1].trim() : null;
  };
  const unesc = s => s ? s.replace(/\\,/g, ',').replace(/\\n/g, ' ').replace(/\\\\/g, '\\') : '';
  const parseDt = (v, params) => {
    if (!v) return null;
    const allDay = /VALUE=DATE/i.test(params || '');
    const d = v.replace(/[-:]/g, '').replace(/Z$/, '');
    if (allDay) return { iso: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) + 'T00:00:00', all_day: true };
    return { iso: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) + 'T' + d.slice(8, 10) + ':' + d.slice(10, 12) + ':' + (d.slice(12, 14) || '00'), all_day: false };
  };
  const dtstartLine = t.match(/^DTSTART([^:\n]*):(.*)$/m);
  const dtendLine = t.match(/^DTEND([^:\n]*):(.*)$/m);
  const ds = dtstartLine ? parseDt(dtstartLine[2].trim(), dtstartLine[1]) : null;
  const de = dtendLine ? parseDt(dtendLine[2].trim(), dtendLine[1]) : null;
  return {
    uid: get('UID'),
    summary: unesc(get('SUMMARY') || '') || '(sans titre)',
    description: unesc(get('DESCRIPTION') || ''),
    location: unesc(get('LOCATION') || ''),
    private: /CLASS\s*:\s*PRIVATE/i.test(t),
    start: ds, end: de && ds ? de : ds
  };
}

// ---- Collections ----
function userCategories(user) {
  return db.getCategories().filter(c => user.role === 'admin' || (c.member_ids || []).includes(user.id));
}
function canWriteCat(user, cat) {
  return user.role === 'admin' || (cat.member_ids || []).includes(user.id);
}

async function handleCaldav(req, res, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/caldav';
  const m = req.method;
  const user = authCaldav(req);

  if (m === 'OPTIONS') return xml(res, 200, '');
  if (!user) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="AppDada CalDAV"', 'Content-Type': 'text/plain' });
    return res.end('Authentification CalDAV requise (email + token CalDAV)');
  }

  const homePath = '/caldav/' + user.id + '/';

  // ---- PROPFIND ----
  if (m === 'PROPFIND') {
    const depth = req.headers['depth'] || '1';
    // Racine -> home-set
    if (p === '/caldav' || p === '/caldav/') {
      return xml(res, 207, `<?xml version="1.0" encoding="utf-8"?>
<multistatus xmlns="${DAV}" xmlns:C="${CAL}">
 <response><href>/caldav/</href><propstat><prop>
  <current-user-principal><href>/caldav/${user.id}/</href></current-user-principal>
  <C:calendar-home-set><href>/caldav/${user.id}/</href></C:calendar-home-set>
 </prop><status>HTTP/1.1 200 OK</status></propstat></response>
</multistatus>`);
    }
    // Home -> liste des calendriers (catégories)
    if (p === '/caldav/' + user.id) {
      const cats = userCategories(user);
      const responses = cats.map(c => ` <response><href>${homePath}${c.id}/</href><propstat><prop>
  <resourcetype><collection/><C:calendar/></resourcetype>
  <displayname>${xmlEsc(c.name)}</displayname>
  <C:calendar-color>${xmlEsc(c.color || '')}</C:calendar-color>
 </prop><status>HTTP/1.1 200 OK</status></propstat></response>`).join('\n');
      return xml(res, 207, `<?xml version="1.0" encoding="utf-8"?>
<multistatus xmlns="${DAV}" xmlns:C="${CAL}">
 <response><href>${homePath}</href><propstat><prop><resourcetype><collection/></resourcetype></prop><status>HTTP/1.1 200 OK</status></propstat></response>
${responses}
</multistatus>`);
    }
    // Calendrier (catégorie) -> propriétés + liste des événements si depth 1
    const cm = p.match(/^\/caldav\/([^/]+)\/([^/]+)$/);
    if (cm && cm[1] === user.id) {
      const cat = db.getCategory(cm[2]);
      if (!cat || !canWriteCat(user, cat)) return xml(res, 404, '');
      let evResponses = '';
      if (depth !== '0') {
        const evs = db._data.events.filter(e => e.category_id === cat.id);
        evResponses = evs.map(e => ` <response><href>${homePath}${cat.id}/${e.id}.ics</href><propstat><prop>
  <getetag>"${e.updated_at || e.created_at}"</getetag>
  <getcontenttype>text/calendar</getcontenttype>
 </prop><status>HTTP/1.1 200 OK</status></propstat></response>`).join('\n');
      }
      return xml(res, 207, `<?xml version="1.0" encoding="utf-8"?>
<multistatus xmlns="${DAV}" xmlns:C="${CAL}">
 <response><href>${homePath}${cat.id}/</href><propstat><prop>
  <resourcetype><collection/><C:calendar/></resourcetype>
  <displayname>${xmlEsc(cat.name)}</displayname>
 </prop><status>HTTP/1.1 200 OK</status></propstat></response>
${evResponses}
</multistatus>`);
    }
    return xml(res, 404, '');
  }

  // ---- REPORT calendar-query ----
  if (m === 'REPORT') {
    const cm = p.match(/^\/caldav\/([^/]+)\/([^/]+)\/?$/);
    if (cm && cm[1] === user.id) {
      const cat = db.getCategory(cm[2]);
      if (!cat || !canWriteCat(user, cat)) return xml(res, 404, '');
      const evs = db._data.events.filter(e => e.category_id === cat.id);
      const data = evs.map(e => {
        const ics = eventToICS(e, user);
        const inner = ics.split('\r\n').slice(3, -2).join('\r\n'); // contenu du VEVENT seul
        return ` <response><href>${homePath}${cat.id}/${e.id}.ics</href><propstat><prop><C:calendar-data>${xmlEsc(inner)}</C:calendar-data><getetag>"${e.updated_at || e.created_at || ''}"</getetag></prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
      }).join('\n');
      return xml(res, 207, `<?xml version="1.0" encoding="utf-8"?>
<multistatus xmlns="${DAV}" xmlns:C="${CAL}">
${data}
</multistatus>`);
    }
    return xml(res, 404, '');
  }

  // ---- GET / PUT / DELETE d'un événement ----
  const em = p.match(/^\/caldav\/([^/]+)\/([^/]+)\/([^/]+)\.ics$/);
  if (em && em[1] === user.id) {
    const cat = db.getCategory(em[2]);
    if (!cat || !canWriteCat(user, cat)) return xml(res, 404, '');
    const evId = em[3];
    const ev = db._data.events.find(e => e.id === evId && e.category_id === cat.id);

    if (m === 'GET') {
      if (!ev) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'ETag': `"${ev.updated_at || ev.created_at}"` });
      return res.end(eventToICS(ev, user));
    }
    if (m === 'DELETE') {
      if (!ev) { res.writeHead(404); return res.end(); }
      if (user.role !== 'admin' && ev.created_by !== user.id && !canWriteCat(user, cat)) { res.writeHead(403); return res.end(); }
      db.prepare('DELETE FROM events WHERE id = ?').run(evId);
      db.prepare('DELETE FROM event_members WHERE event_id = ?').run(evId);
      db._save();
      res.writeHead(204); return res.end();
    }
    if (m === 'PUT') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = parseICSEvent(body);
      if (!parsed.uid || !parsed.start) { res.writeHead(400); return res.end('VEVENT invalide'); }
      // UID attendu = <id>@appdada ; l'id de l'URL fait foi
      const existing = db._data.events.find(e => e.id === evId && e.category_id === cat.id);
      const now = new Date().toISOString();
      if (existing) {
        if (user.role !== 'admin' && existing.created_by !== user.id && !canWriteCat(user, cat)) { res.writeHead(403); return res.end(); }
        db.prepare('UPDATE events SET title=?, description=?, start_time=?, end_time=?, all_day=?, location=?, updated_at=? WHERE id=?')
          .run(parsed.summary, parsed.description, parsed.start.iso, (parsed.end || parsed.start).iso, parsed.start.all_day ? 1 : 0, parsed.location, now, evId);
        const cur = db._data.events.find(e => e.id === evId);
        cur.private = parsed.private ? 1 : 0;
        db._save();
      } else {
        db.prepare('INSERT INTO events (id, title, description, start_time, end_time, all_day, location, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(evId, parsed.summary, parsed.description, parsed.start.iso, (parsed.end || parsed.start).iso, parsed.start.all_day ? 1 : 0, parsed.location, user.id, now, now);
        const cur = db._data.events.find(e => e.id === evId);
        cur.category_id = cat.id;
        if (parsed.private) cur.private = 1;
        db._save();
        db.prepare('INSERT OR IGNORE INTO event_members (event_id, user_id) VALUES (?, ?)').run(evId, user.id);
      }
      res.writeHead(existing ? 204 : 201, { 'ETag': `"${now}"` });
      return res.end();
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('CalDAV: not found');
}

module.exports = { handleCaldav };
