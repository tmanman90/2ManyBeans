import { ENRICHABLE_FIELDS } from './beanFields.js';
import { drinkingWindow, readRoastDate, windowTiming } from './beanDates.js';

export const FILL_FIELDS = ['roaster', 'brand', 'origin', 'bagNotes', 'bagSize', ...ENRICHABLE_FIELDS, 'components', 'drinkingWindow']
  .filter(key => key !== 'redditNotes');
const LOT_FIELDS = ['farm', 'variety', 'process', 'producer', 'region', 'origin'];
export const cleanText = (value, limit = 160) => typeof value === 'string'
  ? value.trim().replace(/\s+/g, ' ').slice(0, limit) : '';

export function bagGrams(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) value = Number(value);
  return Number.isFinite(value) && value >= 1 ? value : null;
}

export function normalizeComponents(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 8).map(lot => {
    const item = {};
    for (const key of LOT_FIELDS) {
      const value = cleanText(lot?.[key], 100);
      if (value) item[key] = value;
    }
    return item;
  }).filter(item => item.farm || item.producer || item.variety || item.process);
}

export function componentSummary(lots) {
  return normalizeComponents(lots).map(item => Object.values(item).join(', ')).join(' | ');
}

export function factKey(field, text) {
  const value = cleanText(text, 500).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return field === 'farm' ? value.replace(/^(?:finca|farm|estate) /, '') : value;
}

function mergedLots(original, additions) {
  if (!original.length) return additions;
  // Never align by array position. Require a unique match on both sides.
  const ids = ['farm', 'producer', 'variety'];
  return original.map(lot => {
    for (const key of ids) {
      const same = other => factKey(key, other[key]) === factKey(key, lot[key]);
      if (!lot[key] || original.filter(same).length !== 1) continue;
      const matches = additions.filter(same);
      if (matches.length !== 1) continue;
      const [other] = matches;
      if (ids.some(k => lot[k] && other[k] && factKey(k, lot[k]) !== factKey(k, other[k]))) return lot;
      return { ...other, ...lot };
    }
    return lot;
  });
}

export function lotFields(lots) {
  const facts = {};
  for (const key of LOT_FIELDS) {
    const values = [...new Set(lots.map(lot => lot[key]).filter(Boolean))];
    if (values.length && lots.every(lot => lot[key])) facts[key] = values.join(' + ');
  }
  return facts;
}

export function normalizeScan(parsed, today, photoCount) {
  const scan = {};
  for (const key of ['roaster', 'name', 'brand', 'edition', 'origin', 'bagNotes', 'shelfLife', ...ENRICHABLE_FIELDS]) {
    if (key !== 'redditNotes') scan[key] = cleanText(parsed[key], 400);
  }
  scan.bagSize = bagGrams(parsed.bagSize);
  const { roastDate, dateEvidence } = readRoastDate(parsed.roastDateEvidence, today, photoCount);
  scan.roastDate = roastDate;
  const index = parsed.frontPhotoIndex;
  scan.scanEvidence = { frontPhotoIndex: Number.isInteger(index) && index >= 0 && index < photoCount ? index : 0 };
  if (dateEvidence) scan.scanEvidence.date = dateEvidence;
  const window = drinkingWindow(parsed.drinkingWindow);
  if (window) scan.drinkingWindow = window;
  const lots = normalizeComponents(parsed.components);
  if (lots.length > 1) {
    scan.components = lots;
    for (const [key, value] of Object.entries(lotFields(lots))) {
      if (!scan[key]) scan[key] = value;
    }
  }
  return scan;
}

export function sameCoffee(a, b) {
  return ['name', 'roaster', 'brand', 'edition'].every(key => cleanText(a[key]).toLowerCase() === cleanText(b[key]).toLowerCase());
}

// Called on the latest state, not the snapshot that initiated the search.
// Only allowlisted, grounded facts enter a bean. In particular no web date.
export function enrichmentPatch(current, research, { requested = current, now = new Date().toISOString() } = {}) {
  if (!research?.webEvidence || !sameCoffee(current, requested)) return {};
  const protectedFields = new Set(current.clearedFields || []);
  const updates = {};
  const incoming = { ...research };
  // Keep a legacy single identity intact without duplicating it into
  // both roles. Never silently relabel a user's existing roaster.
  if (current.roaster && factKey('brand', current.roaster) === factKey('brand', incoming.brand)) delete incoming.brand;
  if (current.brand && factKey('roaster', current.brand) === factKey('roaster', incoming.roaster)) delete incoming.roaster;
  const lots = normalizeComponents(current.components);
  const matched = mergedLots(lots, normalizeComponents(research.components));
  if (matched.length > 1) {
    // Do not collapse a partial web listing into a whole-blend assertion.
    for (const key of LOT_FIELDS) {
      if (key !== 'origin') delete incoming[key];
    }
    Object.assign(incoming, lotFields(matched));
    if (JSON.stringify(normalizeComponents(matched)) !== JSON.stringify(lots)) updates.components = matched;
  }
  for (const key of FILL_FIELDS) {
    if (key === 'components' || protectedFields.has(key)) continue;
    const before = current[key];
    if (before && !(key === 'bagNotes' && before === '(not logged)')) continue;
    if (requested[key] && !before) continue;
    const value = key === 'bagSize' ? bagGrams(incoming[key])
      : key === 'drinkingWindow' ? drinkingWindow(incoming[key]) : cleanText(incoming[key], 500);
    if (value) updates[key] = value;
  }
  const appliedFields = Object.keys(updates);
  if (!appliedFields.length) return {};
  if (updates.drinkingWindow && current.peakStart != null) {
    Object.assign(updates, windowTiming(updates.drinkingWindow, current));
  }
  updates.webEvidence = { ...research.webEvidence, appliedFields };
  updates.enrichedAt = now;
  return updates;
}
