// Jours fériés France + vacances scolaires (zones A/B/C) — zone choisie dans l'admin (défaut A = Grenoble/St-Étienne)
let schoolZone = 'A';

function easterDate(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function fmt(d) { return d.toISOString().slice(0, 10); }

function holidaysFR(year) {
  const p = easterDate(year);
  return [
    [`${year}-01-01`, "Jour de l'an"], [`${year}-05-01`, "Fête du Travail"],
    [`${year}-05-08`, "Victoire 1945"], [`${year}-07-14`, "Fête nationale"],
    [`${year}-08-15`, "Assomption"], [`${year}-11-01`, "Toussaint"],
    [`${year}-11-11`, "Armistice 1918"], [`${year}-12-25`, "Noël"],
    [fmt(addDays(p, 1)), "Lundi de Pâques"], [fmt(addDays(p, 39)), "Ascension"],
    [fmt(addDays(p, 50)), "Lundi de Pentecôte"],
  ];
}

// Vacances scolaires par zone — [début, fin, libellé] (d'après le calendrier officiel Éducation nationale)
const SCHOOL_HOLIDAYS = {
  "2025-2026": {
    A: [["2025-10-18","2025-11-03","Toussaint"],["2025-12-20","2026-01-05","Noël"],["2026-02-07","2026-02-23","Hiver"],["2026-04-04","2026-04-20","Printemps"],["2026-07-04","2026-09-01","Été"]],
    B: [["2025-10-18","2025-11-03","Toussaint"],["2025-12-20","2026-01-05","Noël"],["2026-02-14","2026-03-01","Hiver"],["2026-04-11","2026-04-27","Printemps"],["2026-07-04","2026-09-01","Été"]],
    C: [["2025-10-18","2025-11-03","Toussaint"],["2025-12-20","2026-01-05","Noël"],["2026-02-21","2026-03-09","Hiver"],["2026-04-18","2026-05-04","Printemps"],["2026-07-04","2026-09-01","Été"]],
  },
  "2026-2027": {
    A: [["2026-10-17","2026-11-02","Toussaint"],["2026-12-19","2027-01-04","Noël"],["2027-02-20","2027-03-08","Hiver"],["2027-04-17","2027-05-03","Printemps"],["2027-07-03","2027-09-01","Été"]],
    B: [["2026-10-17","2026-11-02","Toussaint"],["2026-12-19","2027-01-04","Noël"],["2027-02-06","2027-02-22","Hiver"],["2027-04-24","2027-05-10","Printemps"],["2027-07-03","2027-09-01","Été"]],
    C: [["2026-10-17","2026-11-02","Toussaint"],["2026-12-19","2027-01-04","Noël"],["2027-02-13","2027-03-01","Hiver"],["2027-05-01","2027-05-17","Printemps"],["2027-07-03","2027-09-01","Été"]],
  },
};

function getHolidaysForMonth(year, month) {
  const out = [];
  for (const y of [year - 1, year, year + 1]) {
    for (const [d, label] of holidaysFR(y)) {
      const dt = new Date(d + 'T00:00:00');
      if (dt.getFullYear() === year && dt.getMonth() === month) out.push({ date: d, label, type: 'ferie' });
    }
  }
  const key = year <= 2026 ? "2025-2026" : "2026-2027";
  for (const [s, e, label] of (SCHOOL_HOLIDAYS[key]?.[schoolZone] || SCHOOL_HOLIDAYS[key]?.A || [])) {
    let d = new Date(s + 'T00:00:00');
    const end = new Date(e + 'T00:00:00');
    while (d <= end) {
      if (d.getFullYear() === year && d.getMonth() === month) out.push({ date: fmt(d), label: 'Vacances ' + label + ' (Zone ' + schoolZone + ')', type: 'vacances' });
      d = addDays(d, 1);
    }
  }
  return out;
}
