// App Familiale - serveur 100% Node.js natif (zéro dépendance npm)
// Compatible hébergement mutualisé OVH (déploiement Git seul, sans npm install)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');
const dns = require('dns').promises;
const db = require('./db');

// IP publique du client (Apache renseigne X-Forwarded-For)
function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  let ip = xff ? xff.split(',')[0].trim() : (req.socket.remoteAddress || '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip || null;
}
function isPrivateIp(ip) {
  return !ip || ip === '127.0.0.1' || ip === '::1' || /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}
// Géolocalisation + hostname PTR, mis en cache dans data.json (cache 30 jours)
async function geoLookup(ip) {
  if (!ip) return null;
  const cached = db.getGeo(ip);
  if (cached && Date.now() - (cached.ts || 0) < 30 * 24 * 3600 * 1000) return cached;
  const out = { ip, city: null, country: null, hostname: null };
  if (isPrivateIp(ip)) { out.city = 'Réseau local'; out.country = 'FR'; db.setGeo(ip, out); return out; }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch('https://ipwho.is/' + encodeURIComponent(ip) + '?fields=city,country,country_code', { signal: ctrl.signal, headers: { 'User-Agent': 'Appdada/1.0' } });
    clearTimeout(t);
    if (res.ok) { const j = await res.json(); out.city = j.city || null; out.country = j.country || null; }
  } catch {}
  try { const ptr = await dns.reverse(ip); if (ptr && ptr[0]) out.hostname = ptr[0].replace(/\.$/, ''); } catch {}
  db.setGeo(ip, out);
  return out;
}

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

// Analyse un User-Agent en type d'appareil + modèle lisible (ex: "Smartphone · Samsung SM-A546B (Galaxy A54) · Chrome 159")
function parseDevice(ua) {
  ua = (ua || '').trim();
  if (!ua) return { type: 'unknown', icon: '❓', label: 'Inconnu', model: '' };
  let prefix = '';
  let rest = ua;
  const pm = ua.match(/^(Lien magique)\s*·\s*(.*)$/);
  if (pm) { prefix = 'Lien magique · '; rest = pm[2]; }
  else if (ua === 'test') { return { type: 'other', icon: '🧪', label: 'Test', model: '' }; }

  // Navigateur
  let browser = '';
  if (/Edg\/([\d.]+)/.test(rest)) browser = 'Edge ' + RegExp.$1;
  else if (/OPR\/([\d.]+)/.test(rest)) browser = 'Opera ' + RegExp.$1;
  else if (/Chrome\/([\d.]+)/.test(rest)) browser = 'Chrome ' + RegExp.$1;
  else if (/Firefox\/([\d.]+)/.test(rest)) browser = 'Firefox ' + RegExp.$1;
  else if (/Version\/([\d.]+).*Safari/.test(rest)) browser = 'Safari ' + RegExp.$1;

  // Modèle / OS
  let type = 'pc', icon = '💻', model = '', os = '';
  if (/iPad/.test(rest)) { type = 'tablet'; icon = '📱'; model = 'iPad'; os = 'iPadOS'; }
  else if (/iPhone/.test(rest)) { type = 'smartphone'; icon = '📱'; model = 'iPhone'; os = 'iOS'; }
  else if (/Android/.test(rest)) {
    type = /Mobile/.test(rest) ? 'smartphone' : 'tablet'; icon = type === 'tablet' ? '📱' : '📱';
    const am = rest.match(/Android [\d.]+;\s*([^;)]+?)\s*(?:Build|;)/);
    let m = am ? am[1].trim() : '';
    if (/^(mobile|wv|k|tablet)$/i.test(m)) m = '';
    // Nettoie le modèle Android (ex: "SAMSUNG SM-A546B" -> "Samsung SM-A546B")
    if (m) {
      const brandMap = { SAMSUNG: 'Samsung', Xiaomi: 'Xiaomi', HUAWEI: 'Huawei', HONOR: 'Honor', OPPO: 'Oppo', vivo: 'Vivo', OnePlus: 'OnePlus', Google: 'Pixel', realme: 'Realme', Motorola: 'Motorola', Sony: 'Sony', HTC: 'HTC', LG: 'LG' };
      for (const [k, v] of Object.entries(brandMap)) if (m.toUpperCase().startsWith(k.toUpperCase())) { m = v + ' ' + m.slice(k.length).trim(); break; }
      // Table de correspondance modèles Samsung courants
      const samsung = { 'SM-A546B': 'Galaxy A54', 'SM-A546E': 'Galaxy A54', 'SM-S928B': 'Galaxy S24 Ultra', 'SM-S918B': 'Galaxy S23 Ultra', 'SM-S911B': 'Galaxy S23', 'SM-A155F': 'Galaxy A15', 'SM-G991B': 'Galaxy S21', 'SM-A525F': 'Galaxy A52', 'SM-S901B': 'Galaxy S22' };
      if (samsung[m.replace(/^Samsung\s*/i, '')]) m = 'Samsung ' + samsung[m.replace(/^Samsung\s*/i, '')] + ' (' + m.replace(/^Samsung\s*/i, '') + ')';
    }
    model = m || '';
    os = 'Android ' + ((rest.match(/Android ([\d.]+)/) || [])[1] || '');
  }
  else if (/Windows NT 10/.test(rest)) { os = 'Windows 10/11'; model = 'PC Windows'; }
  else if (/Windows NT/.test(rest)) { os = 'Windows'; model = 'PC Windows'; }
  else if (/Macintosh/.test(rest)) { os = 'macOS'; const im = rest.match(/Mac OS X ([\d_]+)/); model = 'Mac' + (im ? ' (' + im[1].replace(/_/g, '.') + ')' : ''); }
  else if (/Linux/.test(rest)) { os = 'Linux'; model = 'PC Linux'; }
  else if (/CrOS/.test(rest)) { os = 'ChromeOS'; model = 'Chromebook'; }

  const label = prefix + (model ? model + (os && model !== os ? ' · ' + os : '') : (os || 'Appareil')) + (browser ? ' · ' + browser : '');
  return { type, icon, label, model, os, browser };
}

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

// --- Chiffrement AES-256-GCM du secret SMTP (clé locale, hors repo) ---
const KEY_FILE = path.join(__dirname, '.appkey');
function appKey() {
  if (fs.existsSync(KEY_FILE)) return fs.readFileSync(KEY_FILE);
  const k = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, k, { mode: 0o600 });
  try { fs.chmodSync(KEY_FILE, 0o600); } catch {}
  return k;
}
function encSecret(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', appKey(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'enc:v1:' + iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + ct.toString('base64');
}
function decSecret(stored) {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored; // ancien clair -> re-chiffré à la prochaine sauvegarde
  try {
    const parts = stored.split(':'); // enc : v1 : iv : tag : ct
    const iv = parts[2], tag = parts[3], ct = parts[4];
    const d = crypto.createDecipheriv('aes-256-gcm', appKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    console.error('decSecret: déchiffrement impossible (clé changée ?) — mot de passe SMTP à resaisir');
    return '';
  }
}

// --- Envoi de mail SMTP minimal (zéro dépendance) ---
// cfg: { host, port, secure ('tls' = 465 implicite / 'starttls' = 587), user, pass, from }
function smtpSend(cfg, to, subject, text, html) {
  return new Promise((resolve, reject) => {
    if (!cfg || !cfg.host) return reject(new Error('SMTP non configuré (voir Réglages admin)'));
    const port = parseInt(cfg.port || '465', 10);
    const useImplicitTLS = cfg.secure !== 'starttls';
    let sock = null, buf = '', mode = 'greet';
    const fail = (e) => { try { sock && sock.destroy(); } catch {}; reject(e); };
    const send = (l) => sock.write(l + '\r\n');
    const from = cfg.from || cfg.user || 'appdada@localhost';

    function handle(line) {
      const code = line.slice(0, 3);
      const ok = (re) => { if (!re.test(code)) throw new Error('SMTP ' + code + ' inattendu (état ' + mode + ')'); };
      try {
        switch (mode) {
          case 'greet':   ok(/^220/); mode = 'ehlo1'; send('EHLO appdada.local'); break;
          case 'ehlo1':
            ok(/^250/);
            if (!useImplicitTLS) { mode = 'starttls'; send('STARTTLS'); }
            else if (cfg.user) { mode = 'auth_user'; send('AUTH LOGIN'); }
            else { mode = 'mail'; send('MAIL FROM:<' + from + '>'); }
            break;
          case 'starttls':
            ok(/^220/);
            {
              const plain = sock;
              sock = tls.connect({ socket: plain, servername: cfg.host }, () => {
                buf = ''; mode = 'ehlo2'; send('EHLO appdada.local');
              });
              sock.on('data', onData);
              sock.on('error', fail);
            }
            break;
          case 'ehlo2':
            ok(/^250/);
            if (cfg.user) { mode = 'auth_user'; send('AUTH LOGIN'); }
            else { mode = 'mail'; send('MAIL FROM:<' + from + '>'); }
            break;
          case 'auth_user': ok(/^334/); mode = 'auth_pass'; send(Buffer.from(cfg.user, 'utf8').toString('base64')); break;
          case 'auth_pass': ok(/^334/); mode = 'auth_ok'; send(Buffer.from(cfg.pass || '', 'utf8').toString('base64')); break;
          case 'auth_ok':   ok(/^235/); mode = 'mail'; send('MAIL FROM:<' + from + '>'); break;
          case 'mail':  ok(/^250/); mode = 'rcpt'; send('RCPT TO:<' + to + '>'); break;
          case 'rcpt':  ok(/^250/); mode = 'data'; send('DATA'); break;
          case 'data':
            ok(/^354/); mode = 'body';
            send('From: ' + from + '\r\nTo: ' + to + '\r\nSubject: ' + subject +
                 '\r\nMIME-Version: 1.0\r\nContent-Type: ' + (html ? 'text/html' : 'text/plain') + '; charset=utf-8\r\n\r\n' + (html || text) + '\r\n.');
            break;
          case 'body': ok(/^250/); send('QUIT'); resolve(true); break;
          default: throw new Error('état SMTP inconnu ' + mode);
        }
      } catch (e) { fail(e); }
    }

    function onData(chunk) {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        if (line[3] === '-') continue; // réponse multi-lignes
        handle(line);
        if (buf === '') return;
      }
    }

    try {
      sock = useImplicitTLS
        ? tls.connect({ host: cfg.host, port, servername: cfg.host })
        : net.connect({ host: cfg.host, port });
      sock.on('data', onData);
      sock.on('error', fail);
      setTimeout(() => fail(new Error('Timeout SMTP')), 15000);
    } catch (e) { reject(e); }
  });
}

function smtpSendHtml(cfg, to, subject, html) { return smtpSend(cfg, to, subject, '', html); }

function smtpConfig() {
  const s = db.getSettings();
  return {
    host: s.smtp_host, port: s.smtp_port || '465', secure: s.smtp_secure || 'tls',
    user: s.smtp_user, pass: decSecret(s.smtp_pass), from: s.smtp_from || s.smtp_user
  };
}
function publicBaseUrl() {
  const s = db.getSettings();
  return (s.public_url || 'https://appdada.bonnier.fr:7443').replace(/\/$/, '');
}
async function sendMagicLinkMail(user, mtoken) {
  const url = publicBaseUrl() + '/magic?token=' + mtoken;
  const apkUrl = 'https://github.com/LudovicBonnier/agendadada/releases/download/apk-latest/app-debug.apk';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = `Bonjour ${esc(user.name)},<br><br>
Voici ton <b>lien magique de connexion</b> à Appdada (valable 5 minutes, usage unique) :<br><br>
<a href="${url}" style="display:inline-block;background:#f59e0b;color:#1a1a2e;font-weight:bold;padding:12px 22px;border-radius:10px;text-decoration:none">🔗 Se connecter à Appdada</a><br>
<span style="font-size:12px;color:#666">Si le bouton ne marche pas, copie ce lien : ${esc(url)}</span><br><br>
📱 Application Android (APK) à installer si ce n'est pas déjà fait :<br>
<a href="${apkUrl}" style="color:#f59e0b">${esc(apkUrl)}</a><br><br>
Si tu n'es pas à l'origine de cette demande, ignore ce mail.<br><br>
— Appdada, t'en es fada !`;
  await smtpSendHtml(smtpConfig(), user.email, 'Appdada — lien de connexion', body);
}

function auth(req) {
  const h = req.headers['authorization'] || '';
  const token = h.replace('Bearer ', '');
  const sess = token ? db.getSession(token) : null;
  if (!sess) return null;
  // Met à jour last_seen au plus une fois par minute par session (+ IP/hostname si fournis)
  if (!sess._touched || Date.now() - sess._touched > 60000) {
    sess._touched = Date.now();
    db.touchSession(token, clientIp(req), req.headers['x-device-name'] || null);
  }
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

// --- Traçabilité ---
function log(user, action, detail) {
  try { db.addAudit(user ? user.id : null, action, detail); } catch {}
}

// --- Calendriers externes iCal ---
const icsCache = {}; // url -> { ts, events }
function unfoldICS(text) {
  return text.replace(/\r?\n[ \t]/g, '');
}
function parseICSDate(val, params) {
  // val: 20270115T183000Z | 20270115T183000 | 20270115
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(val);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) { // date seule
    const dt = new Date(+y, +mo - 1, +d);
    return { iso: dt.toISOString(), all_day: true };
  }
  if (z === 'Z') return { iso: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString(), all_day: false };
  const dt = new Date(+y, +mo - 1, +d, +h, +mi, +s); // heure flottante = locale serveur
  return { iso: dt.toISOString(), all_day: false };
}
function parseICS(text) {
  const lines = unfoldICS(text).split(/\r?\n/);
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur && cur.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const nameParams = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const name = nameParams.split(';')[0].toUpperCase();
    const params = nameParams.slice(name.length);
    if (name === 'UID') cur.uid = value;
    else if (name === 'SUMMARY') cur.title = value.replace(/\\,/g, ',').replace(/\\n/g, ' ').replace(/\\\\/g, '\\');
    else if (name === 'DTSTART') { const p = parseICSDate(value, params); if (p) { cur.start = p.iso; cur.all_day = p.all_day; } }
    else if (name === 'DTEND') { const p = parseICSDate(value, params); if (p) cur.end = p.iso; }
    else if (name === 'DESCRIPTION') cur.description = value.replace(/\\n/g, ' ').slice(0, 300);
  }
  return events.map((e, i) => ({
    id: 'ext:' + (e.uid || i), title: e.title || '(sans titre)', description: e.description || '',
    start_time: e.start, end_time: e.end || e.start, all_day: e.all_day ? 1 : 0,
    source: 'external', ext_cal: null
  })).filter(e => e.start_time);
}
async function fetchExternalEvents(cal) {
  const now = Date.now();
  if (icsCache[cal.url] && now - icsCache[cal.url].ts < 10 * 60 * 1000) return icsCache[cal.url].events;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(cal.url, { signal: ctrl.signal, headers: { 'User-Agent': 'Appdada/1.0' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const events = parseICS(text).map(e => ({ ...e, ext_cal: cal.id, ext_cal_name: cal.name, ext_cal_color: cal.color }));
    icsCache[cal.url] = { ts: now, events };
    return events;
  } finally { clearTimeout(t); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (m === 'OPTIONS' && !(p === '/caldav' || p.startsWith('/caldav/') || p.startsWith('/.well-known/caldav'))) return json(res, 204, {});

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
    const token = db.createSession(user.id, req.headers['user-agent'], clientIp(req), req.headers['x-device-name'] || null);
    log(user, 'login', (req.headers['user-agent'] || '').slice(0, 120));
    return json(res, 200, { token, user: { id: user.id, name: user.name, email: user.email, role: user.role, color: user.color, avatar: user.avatar || null, day_start: user.day_start ?? 8, day_end: user.day_end ?? 22 } });
  }

  // --- Lien magique : envoyé PAR MAIL à l'adresse du compte (jamais affiché), valable 5 min ---
  if (p === '/api/magic-login' && m === 'POST') {
    rateLimitLogin(req, res, () => {});
    if (res.headersSent) return;
    const { email } = await readBody(req);
    const user = db.prepare('SELECT id, name, email FROM users WHERE email = ?').get(email);
    // Réponse générique pour ne pas révéler quels emails ont un compte
    if (user) {
      log(user, 'magic_request', 'demande de lien magique pour ' + email);
      try {
        const mtoken = db.createMagicToken(user.id);
        await sendMagicLinkMail(user, mtoken);
      } catch (e) { console.error('magic-login mail:', e.message); }
    }
    return json(res, 200, { sent: true, message: 'Si un compte existe pour cet email, un lien de connexion (valable 5 min) vient d\'être envoyé par mail.' });
  }

  // --- Lien magique : consommation -> crée une session 90 jours ---
  if (p === '/magic' && m === 'GET') {
    const mtoken = url.searchParams.get('token') || '';
    const mt = db.getMagicToken(mtoken);
    if (!mt) { res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<h1>❌ Lien invalide ou expiré</h1>'); }
    db.consumeMagicToken(mtoken);
    const token = db.createSession(mt.user_id, 'Lien magique · ' + (req.headers['user-agent'] || ''), clientIp(req), req.headers['x-device-name'] || null);
    const user = db.prepare('SELECT id, name, email, role, color FROM users WHERE id = ?').get(mt.user_id);
    log(user, 'magic_login', 'connexion via lien magique');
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

  // --- CalDAV (module dédié, auth Basic email + token CalDAV) : aucune route existante modifiée ---
  // well-known : les clients CalDAV (DAVx⁵…) sondent /.well-known/caldav à la racine pour découvrir le serveur
  // -> on y répond directement comme /caldav/ (GET: redirect 301, PROPFIND/OPTIONS: réponse CalDAV)
  if (p === '/.well-known/caldav' || p === '/.well-known/caldav/') {
    if (m === 'GET' || m === 'HEAD') {
      res.writeHead(301, { 'Location': '/caldav/' });
      return res.end();
    }
    const { handleCaldav } = require('./caldav');
    const url2 = new URL(req.url, 'http://x');
    url2.pathname = '/caldav/';
    return handleCaldav(req, res, url2);
  }
  if (p === '/caldav' || p.startsWith('/caldav/')) {
    const { handleCaldav } = require('./caldav');
    return handleCaldav(req, res, url);
  }

  // --- Routes protégées ---
  const user = auth(req);
  const protectedRoutes = p.startsWith('/api/') || p.startsWith('/ics/');
  // avatar public (servi dans une balise <img>, pas de header Authorization possible)
  if (p.startsWith('/api/') && !user && !p.startsWith('/api/avatar/') && p !== '/api/login' && p !== '/api/register' && p !== '/api/magic-login') return json(res, 401, { error: 'Non authentifié' });

  if (p === '/api/settings' && m === 'GET') {
    const s = db.getSettings();
    const safe = { ...s };
    // ne jamais renvoyer le secret SMTP en clair (masqué si renseigné)
    safe.smtp_pass = s.smtp_pass ? '••••••••' : '';
    return json(res, 200, safe);
  }
  if (p === '/api/settings' && m === 'PUT') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    if (b.school_zone) db.setSetting('school_zone', b.school_zone);
    for (const k of ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_from', 'public_url']) {
      if (b[k] !== undefined) db.setSetting(k, b[k]);
    }
    if (b.smtp_pass !== undefined) db.setSetting('smtp_pass', b.smtp_pass ? encSecret(b.smtp_pass) : '');
    log(user, 'settings_update', Object.keys(b).join(','));
    return json(res, 200, db.getSettings());
  }

  if (p === '/api/members' && m === 'GET') {
    return json(res, 200, db.prepare('SELECT id, name, email, role, color, avatar FROM users ORDER BY role, name').all()
      .map(u => ({ ...u, avatar: (db._data.users.find(x => x.id === u.id) || {}).avatar || null })));
  }

  // --- Profil utilisateur (nom + avatar) ---
  // Token CalDAV personnel (pour DAVx⁵) — généré à la volée si absent
  if (p === '/api/profile/caldav-token' && m === 'GET') {
    const u = db._data.users.find(x => x.id === user.id);
    if (!u.caldav_token) { u.caldav_token = crypto.randomUUID() + crypto.randomUUID(); db._save(); }
    return json(res, 200, { token: u.caldav_token, url: '/caldav/', full_url: (db.getSettings().public_url || '') + '/caldav/' });
  }
  if (p === '/api/profile' && m === 'PUT') {
    const b = await readBody(req);
    const u = db._data.users.find(x => x.id === user.id);
    if (!u) return json(res, 404, { error: 'Introuvable' });
    if (b.name) u.name = String(b.name).slice(0, 60);
    if (b.day_start !== undefined) u.day_start = Math.min(23, Math.max(0, parseInt(b.day_start, 10) || 0));
    if (b.day_end !== undefined) u.day_end = Math.min(23, Math.max(1, parseInt(b.day_end, 10) || 23));
    if (u.day_start >= u.day_end) { u.day_start = 8; u.day_end = 22; }
    db._save();
    log(user, 'profile_update', 'name=' + u.name + ' hours=' + u.day_start + '-' + u.day_end);
    return json(res, 200, { id: u.id, name: u.name, email: u.email, role: u.role, color: u.color, avatar: u.avatar || null, day_start: u.day_start ?? 8, day_end: u.day_end ?? 22 });
  }
  if (p === '/api/profile/avatar' && m === 'POST') {
    const b = await readBody(req, 3e6);
    const m = /^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,(.+)$/s.exec(b.data || '');
    if (!m) return json(res, 400, { error: 'Image base64 invalide (png/jpeg/gif/webp/svg, max ~2 Mo)' });
    const ext = { png: 'png', 'jpeg': 'jpg', 'jpg': 'jpg', gif: 'gif', 'webp': 'webp', 'svg+xml': 'svg' }[m[1]];
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 2e6) return json(res, 400, { error: 'Image trop lourde (max 2 Mo)' });
    const dir = path.join(UPLOADS, 'avatars');
    fs.mkdirSync(dir, { recursive: true });
    // supprime l'ancien avatar
    const u = db._data.users.find(x => x.id === user.id);
    if (u.avatar) { try { fs.unlinkSync(path.join(dir, u.avatar)); } catch {} }
    const fname = user.id + '.' + ext;
    fs.writeFileSync(path.join(dir, fname), buf);
    u.avatar = fname; db._save();
    log(user, 'avatar_update', fname);
    return json(res, 200, { avatar: fname });
  }
  // Sert l'avatar d'un membre (public, mais URL non listable)
  const avm = p.match(/^\/api\/avatar\/([a-f0-9-]+)$/);
  if (avm && m === 'GET') {
    const u = db._data.users.find(x => x.id === avm[1]);
    if (!u || !u.avatar) return json(res, 404, { error: 'Pas d\'avatar' });
    const fp = path.join(UPLOADS, 'avatars', u.avatar);
    if (!fp.startsWith(path.join(UPLOADS, 'avatars')) || !fs.existsSync(fp)) return json(res, 404, { error: 'Pas d\'avatar' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
    return fs.createReadStream(fp).pipe(res);
  }

  // --- Déconnexion : révoque la session courante côté serveur ---
  if (p === '/api/logout' && m === 'POST') {
    const h = req.headers['authorization'] || '';
    db.deleteSession(h.replace('Bearer ', ''));
    log(user, 'logout', '');
    return json(res, 200, { success: true });
  }

  // --- Appareils connus / sessions actives (admin) ---
  if (p === '/api/admin/devices' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    // Regroupe les sessions par appareil (membre + UA normalisé) pour éviter les doublons
    const groups = {};
    for (const [token, s] of Object.entries(db.listSessions())) {
      const parsed = parseDevice(s.device || '');
      const key = s.user_id + '|' + (parsed.model || parsed.label) + '|' + (parsed.os || '') + '|' + (parsed.browser || '');
      if (!groups[key]) groups[key] = { user_id: s.user_id, device: s.device, parsed, tokens: [], ips: new Set(), hostnames: new Set(), created_at: s.created_at, last_seen: s.last_seen, expires_at: s.expires_at };
      const g = groups[key];
      g.tokens.push(token);
      if (s.ip) g.ips.add(s.ip);
      if (s.hostname) g.hostnames.add(s.hostname);
      if (s.created_at < g.created_at) g.created_at = s.created_at;
      if ((s.last_seen || '') > (g.last_seen || '')) g.last_seen = s.last_seen;
      if (s.expires_at > g.expires_at) g.expires_at = s.expires_at;
    }
    const list = await Promise.all(Object.values(groups).map(async g => {
      const u = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(g.user_id);
      const ips = [...g.ips];
      const geos = await Promise.all(ips.map(ip => geoLookup(ip)));
      const geo = geos.find(x => x && (x.city || x.country)) || null;
      const cached = ips.length ? db.getGeo(ips[0]) : null;
      return { key: Buffer.from(Object.keys(groups).find(k => groups[k] === g)).toString('base64url'),
               user: u ? { name: u.name, email: u.email, role: u.role } : null,
               device: g.device, parsed: g.parsed,
               hostname: [...g.hostnames][0] || (cached && cached.hostname) || (geo && geo.hostname) || null,
               ip: ips[0] || null, city: geo && geo.city, country: geo && geo.country,
               sessions: g.tokens.length, tokens: g.tokens,
               created_at: g.created_at, last_seen: g.last_seen, expires_at: new Date(g.expires_at).toISOString() };
    }));
    list.sort((a, b) => (b.last_seen || '').localeCompare(a.last_seen || ''));
    return json(res, 200, list);
  }
  const dm = p.match(/^\/api\/admin\/devices\/(.+)$/);
  if (dm && m === 'DELETE') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    db.deleteSession(decodeURIComponent(dm[1]));
    log(user, 'device_revoke', 'session révoquée ' + decodeURIComponent(dm[1]).slice(0, 8) + '…');
    return json(res, 200, { success: true });
  }

  // --- Lien magique pour un membre (admin) : envoyé par mail à son adresse de profil ---
  const um = p.match(/^\/api\/admin\/users\/([a-f0-9-]+)\/magic$/);
  if (um && m === 'POST') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const u = db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(um[1]);
    if (!u) return json(res, 404, { error: 'Membre introuvable' });
    const mtoken = db.createMagicToken(u.id);
    log(user, 'magic_sent', 'lien magique envoyé par mail à ' + u.email);
    try {
      await sendMagicLinkMail(u, mtoken);
      return json(res, 200, { sent: true, email: u.email });
    } catch (e) {
      return json(res, 500, { error: 'Envoi du mail échoué : ' + e.message });
    }
  }

  // --- Test d'envoi de mail (admin) ---
  if (p === '/api/admin/mail-test' && m === 'POST') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    try {
      await smtpSend(smtpConfig(), user.email, 'Appdada — test d\'envoi', 'Si tu lis ce mail, la configuration SMTP fonctionne ✅');
      return json(res, 200, { sent: true, email: user.email });
    } catch (e) {
      return json(res, 500, { error: 'Échec : ' + e.message });
    }
  }

  if (p === '/api/events' && m === 'GET') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to'), member = url.searchParams.get('member');
    let events = db.getEventsWithMembers(from, to, member);
    // Événements privés : masqués (titre/détails) pour ceux qui ne sont ni créateur ni membre de la catégorie
    events = events.map(ev => {
      if (!ev.private) return ev;
      const isOwner = ev.created_by === user.id || user.role === 'admin';
      const inCat = ev.category && (ev.category.member_ids || []).includes(user.id);
      if (isOwner || inCat) return ev;
      return { ...ev, title: '🔒 Occupé', description: '', location: '', private_masked: true };
    });
    // Fusion des calendriers externes (iCal) — privés : uniquement ceux ajoutés par l'utilisateur courant
    const extCals = db.getExternalCalendars().filter(c => c.added_by === user.id);
    const extEvents = (await Promise.all(extCals.map(c => fetchExternalEvents(c).catch(() => []))))
      .flat()
      .filter(e => (!from || e.end_time >= from) && (!to || e.start_time <= to));
    return json(res, 200, [...events, ...extEvents]);
  }

  // --- Import iCal dans une catégorie ---
  if (p === '/api/import-ics' && m === 'POST') {
    const b = await readBody(req, 30e6);
    // Accepte { category_id, ics } (fichier unique) ou { category_id, files: [{name, ics}] } (plusieurs calendriers)
    const files = Array.isArray(b.files) && b.files.length ? b.files : (b.ics ? [{ name: 'import.ics', ics: b.ics }] : []);
    if (!files.length) return json(res, 400, { error: 'Contenu iCal requis (champ ics ou files)' });
    const fallbackCat = b.category_id ? db.getCategory(b.category_id) : null;
    if (b.category_id && !fallbackCat) return json(res, 404, { error: 'Catégorie introuvable' });
    if (fallbackCat && user.role !== 'admin' && !(fallbackCat.member_ids || []).includes(user.id)) return json(res, 403, { error: 'Droits insuffisants sur cette catégorie' });
    let imported = 0, skipped = 0;
    const byCat = {};
    for (const f of files) {
      // Calendrier Google "Famille.ics" -> catégorie "Famille" si elle existe, sinon catégorie de repli
      const calName = String(f.name || '').replace(/\.ics$/i, '').trim();
      const cat = db.getCategories().find(c => (c.name || '').trim().toLowerCase() === calName.toLowerCase()) || fallbackCat;
      if (cat && user.role !== 'admin' && !(cat.member_ids || []).includes(user.id) && cat !== fallbackCat) continue;
      const parsed = parseICS(f.ics || '');
      const memberIds = cat ? (cat.member_ids && cat.member_ids.length ? cat.member_ids : [user.id]) : [user.id];
      const normT = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
      const evKey = e => normT(e.title) + '|' + Math.round(new Date(e.start_time).getTime() / 3600000);
      const existingKeys = new Set(db._data.events.map(evKey));
      for (const e of parsed) {
        // dédoublonnage : UID iCal OU même titre normalisé + même heure (±1h)
        if (db._data.events.some(ev => ev.import_uid === e.id) || existingKeys.has(evKey(e))) { skipped++; continue; }
        const id = crypto.randomUUID();
        const ev = { id, title: e.title, description: e.description || '', start_time: e.start_time,
          end_time: e.end_time || e.start_time, all_day: e.all_day ? 1 : 0, location: '',
          created_by: user.id, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          import_uid: e.id };
        if (cat) ev.category_id = cat.id;
        db._data.events.push(ev);
        for (const m of memberIds) db._data.event_members.push({ event_id: id, user_id: m });
        imported++;
        byCat[cat ? cat.name : '(sans catégorie)'] = (byCat[cat ? cat.name : '(sans catégorie)'] || 0) + 1;
      }
    }
    db._save();
    log(user, 'ics_import', `${imported} importés, ${skipped} doublons — ${Object.entries(byCat).map(([k, v]) => k + ':' + v).join(', ')}`);
    return json(res, 200, { imported, skipped, by_category: byCat });
  }

  // --- Calendriers externes iCal ---
  if (p === '/api/external-calendars' && m === 'GET') {
    // Privé : chaque membre ne voit que ses propres calendriers externes
    return json(res, 200, db.getExternalCalendars().filter(c => c.added_by === user.id).map(c => ({ id: c.id, name: c.name, url: c.url, color: c.color, added_by: c.added_by })));
  }
  if (p === '/api/external-calendars' && m === 'POST') {
    const b = await readBody(req);
    if (!b.url || !/^https?:\/\//i.test(b.url)) return json(res, 400, { error: 'URL iCal (http/https) requise' });
    const cal = { id: crypto.randomUUID(), name: (b.name || 'Agenda externe').slice(0, 60), url: b.url.slice(0, 500), color: b.color || '#8899aa', added_by: user.id, added_at: new Date().toISOString() };
    db.addExternalCalendar(cal);
    log(user, 'extcal_add', cal.name + ' ' + cal.url);
    return json(res, 201, cal);
  }
  const xm = p.match(/^\/api\/external-calendars\/([a-f0-9-]+)$/);
  if (xm && m === 'DELETE') {
    const cal = db.getExternalCalendar(xm[1]);
    if (!cal) return json(res, 404, { error: 'Calendrier introuvable' });
    if (cal.added_by !== user.id && user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    db.deleteExternalCalendar(xm[1]);
    log(user, 'extcal_delete', cal.name);
    return json(res, 200, { success: true });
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
    log(user, 'category_create', b.name);
    return json(res, 201, cat);
  }
  let cm = p.match(/^\/api\/categories\/([a-f0-9-]+)$/);
  if (cm && m === 'PUT') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const b = await readBody(req);
    db.updateCategory(cm[1], { name: b.name, color: b.color, member_ids: b.member_ids });
    log(user, 'category_update', (b.name || cm[1]));
    return json(res, 200, { success: true });
  }
  if (cm && m === 'DELETE') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    db.deleteCategory(cm[1]);
    log(user, 'category_delete', cm[1]);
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
    // catégorie propriétaire (si choisie) + flag privé
    const newEv = db._data.events.find(e => e.id === id);
    if (b.category_id && db.getCategory(b.category_id)) newEv.category_id = b.category_id;
    if (b.private) newEv.private = 1;
    db._save();
    for (const mm of members) db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(id, mm);
    log(user, 'event_create', b.title);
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
    log(user, 'file_upload', safeName + ' → événement ' + fm[1].slice(0, 8));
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
    log(user, 'file_delete', name + ' → événement ' + fm[1].slice(0, 8));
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
      if (b.private !== undefined) { if (b.private) e2.private = 1; else delete e2.private; }
      db._save();
    }
    if (b.member_ids) {
      let ids = b.member_ids;
      if (user.role === 'enfant') ids = [user.id];
      db.prepare('DELETE FROM event_members WHERE event_id = ?').run(mm[1]);
      for (const x of ids) db.prepare('INSERT INTO event_members (event_id, user_id) VALUES (?, ?)').run(mm[1], x);
    }
    log(user, 'event_update', (b.title || ev.title || mm[1]));
    return json(res, 200, db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]));
  }
  if (mm && m === 'DELETE') {
    const ev = db.prepare('SELECT * FROM events WHERE id = ?').get(mm[1]);
    if (!ev) return json(res, 404, { error: 'Événement introuvable' });
    if (!canEditEvent(user, ev)) return json(res, 403, { error: 'Droits insuffisants' });
    db.prepare('DELETE FROM events WHERE id = ?').run(mm[1]);
    log(user, 'event_delete', ev.title);
    return json(res, 200, { success: true });
  }

  // --- Traçabilité : usage par personne + journal récent (admin) ---
  if (p === '/api/admin/audit' && m === 'GET') {
    if (user.role !== 'admin') return json(res, 403, { error: 'Droits insuffisants' });
    const audit = db.getAudit();
    const users = db.prepare('SELECT id, name, email, role, color, ics_token FROM users').all();
    const sessions = db.listSessions();
    const perUser = users.map(u => {
      const entries = audit.filter(a => a.user_id === u.id);
      const byAction = {};
      entries.forEach(a => { byAction[a.action] = (byAction[a.action] || 0) + 1; });
      const sess = Object.values(sessions).filter(s => s.user_id === u.id);
      const lastSeen = sess.reduce((m, s) => (!m || (s.last_seen || '') > m) ? (s.last_seen || '') : m, '');
      const lastAction = entries.length ? entries[entries.length - 1].ts : null;
      return { id: u.id, name: u.name, email: u.email, role: u.role, color: u.color,
               total_actions: entries.length, by_action: byAction,
               active_sessions: sess.length, last_seen: lastSeen, last_action: lastAction };
    });
    const recent = audit.slice(-60).reverse().map(a => {
      const u = users.find(x => x.id === a.user_id);
      return { ts: a.ts, user: u ? u.name : '(inconnu)', action: a.action, detail: a.detail };
    });
    return json(res, 200, { per_user: perUser, recent });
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

  // Redirection vers la dernière APK publiée (toujours à jour via la release apk-latest)
  if (p === '/apk' || p === '/apk.apk') {
    res.writeHead(302, { 'Location': 'https://github.com/LudovicBonnier/agendadada/releases/download/apk-latest/app-debug.apk' });
    return res.end();
  }

  // ===== Fichiers statiques (frontend) =====
  // favicon.ico -> logo.svg (évite les 404 du navigateur/WebView)
  if (p === '/favicon.ico') {
    const logo = path.join(FRONTEND, 'logo.svg');
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    return fs.createReadStream(logo).pipe(res);
  }
  let filePath = path.join(FRONTEND, p === '/' ? 'index.html' : p);
  if (!filePath.startsWith(FRONTEND)) { res.writeHead(403); return res.end(); }
  fs.readFile(filePath, (err, content) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(filePath);
    // HTML/JS/CSS : jamais en cache (évite les vieux scripts dans la WebView Android)
    const cc = /\.(html|js|css)$/.test(ext) ? 'no-cache, must-revalidate' : 'public, max-age=3600';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cc });
    res.end(content);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ AppDada démarré sur le port ${PORT}`);
});
