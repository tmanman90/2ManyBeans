// Date evidence is transcribed from the package. A listing, edition year or
// model-normalized ISO date alone cannot date an individual roast.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE_LABEL = /\b(?:r\s*[./-]?\s*d|roast(?:ed|ing)?(?:\s+(?:date|on))?|date roasted|tostado|tueste|torrefa[cç][aã]o|röst(?:datum|tag))\b|焙煎日/i;
const EXCLUDED = /best|before|expir|expiry|\b(?:bb|bbe|exp|lot|by|use|crop|packed|harvest|arrival|competition|auction|selected|batch|packing)\b/i;

function calendarDate(year, month, day) {
  if (year < 2000 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : '';
}

function dateParts(raw) {
  const s = raw.toLowerCase().replace(/(\d)(?:st|nd|rd|th)\b/g, '$1').replace(/[,\s]+/g, ' ').trim();
  let match = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(s);
  if (match) return [[+match[2], +match[3], +match[1]]];
  match = /^(\d{1,2})\s*[./-]\s*(\d{1,2})(?:\s*[./-]\s*(\d{4}|\d{2}))?$/.exec(s);
  if (match) {
    const [, a, b, y] = match;
    const year = y ? (y.length === 2 ? 2000 + +y : +y) : null;
    const candidates = [[+a, +b, year], [+b, +a, year]];
    // 26-12-16 could be a two-digit year at either end. Never silently
    // turn a December 2026 stamp into a date in 2016.
    if (a.length === 2 && +a > 12 && y?.length === 2 && +y <= 31) candidates.push([+b, +y, 2000 + +a]);
    return candidates.filter(([month, day]) => month <= 12 && day <= 31);
  }
  const parts = s.replace(/[./-]/g, ' ').split(/\s+/);
  if (parts.length !== 2 && parts.length !== 3) return [];
  if (parts.length === 3 && /^\d{4}$/.test(parts[0])) parts.push(parts.shift());
  const monthIndex = parts.findIndex(p => /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/.test(p));
  if (monthIndex < 0 || monthIndex > 1) return [];
  const month = MONTHS.indexOf(parts[monthIndex].slice(0, 3)) + 1;
  const day = parts[1 - monthIndex];
  if (!/^\d{1,2}$/.test(day) || (parts[2] && !/^\d{2}(?:\d{2})?$/.test(parts[2]))) return [];
  return [[month, +day, parts[2] ? +(parts[2].length === 2 ? '20' + parts[2] : parts[2]) : null]];
}

export function readRoastDate(evidence, today, photoCount) {
  const empty = { roastDate: '', dateEvidence: null };
  const { label, raw, photoIndex, confidence } = evidence || {};
  if (typeof label !== 'string' || label.length > 48 || !DATE_LABEL.test(label) || EXCLUDED.test(label)
    || typeof raw !== 'string' || raw.length > 36 || EXCLUDED.test(raw)
    || !Number.isInteger(photoIndex) || photoIndex < 0 || photoIndex >= photoCount) return empty;

  const candidates = dateParts(raw);
  const currentYear = Number(today.slice(0, 4));
  const dates = new Set();
  for (const [month, day, year] of candidates) {
    let date = calendarDate(year ?? currentYear, month, day);
    if (!year && (!date || date > today)) date = calendarDate(currentYear - 1, month, day);
    if (date && date <= today) dates.add(date);
  }
  const choices = [...dates];
  const ambiguous = new Set(candidates.map(parts => parts.join('/'))).size > 1;
  const confirmed = choices.length === 1 && candidates[0][2] && !ambiguous && confidence === 'high';
  return {
    roastDate: confirmed ? choices[0] : '',
    dateEvidence: { raw: raw.trim(), label: label.trim(), photoIndex, choices: confirmed ? [] : choices },
  };
}

// A drinking window has TWO boundaries. A shelf-life limit or a degas
// duration on its own is not evidence for the start of peak.
export function drinkingWindow(value) {
  if (!value) return null;
  let { start, end } = value;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase().replace(/[–—]/g, '-');
    const match = /^(?:(?:best|peak|drink|enjoy|between|from|days?|weeks?)\s+)*(\d{1,3})\s*(?:-|to|and|through)\s*(\d{1,3})(?:\s+(days?|weeks?))?(?:\s+(?:after roast(?:ing)?|post[- ]roast|off roast))?$/.exec(s);
    if (!match) return null;
    const units = match[3] || s.match(/\b(days?|weeks?)\b/)?.[1];
    if (!units) return null;
    const scale = units.startsWith('week') ? 7 : 1;
    start = Number(match[1]) * scale;
    end = Number(match[2]) * scale;
  }
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= 730
    ? { start, end } : null;
}

export function windowTiming(window, profile) {
  const { start, end } = window;
  const degasMin = Math.min(profile.degasMin ?? start, start);
  const degasMax = Math.min(profile.degasMax ?? start, start);
  return { degasMin, degasMax, peakStart: start, peakEnd: end, guidance: `Best on days ${start} to ${end} after roast` };
}
