// Read one local day of the signed-in owner's saved timer brews. The caller
// supplies the authenticated collection, never a model-selected user ID.
import { cupFacts, isBrewed } from '../../src/lib/brewJournal.js';
import { journalError, validKey } from './brewJournal.js';

const dayMs = 86400000;
const options = new Set(['date', 'timeZone', 'jar', 'dose', 'brewer', 'mode']);
const brewers = new Set(['v60', 'switch', 'kalita', 'kalita-155', 'kalita-185', 'sd1', 'chemex', 'aeropress', 'french-press']);

export function lookupWindow(input, now = Date.now()) {
  const invalid = () => journalError('Choose one local date and a valid brew filter.');
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !options.has(key))) throw invalid();
  const { date, timeZone, dose, jar, brewer, mode } = input;
  if (typeof date !== 'string' || date.length > 10 || typeof timeZone !== 'string' || !timeZone || timeZone.length > 64 ||
    (jar !== undefined && (!Number.isSafeInteger(jar) || jar <= 0)) ||
    (dose !== undefined && (!Number.isFinite(dose) || dose <= 0 || dose > 500)) ||
    (brewer !== undefined && !brewers.has(brewer)) || (mode !== undefined && !['hot', 'iced'].includes(mode))) throw invalid();
  let calendar;
  try {
    calendar = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch { throw invalid(); }
  const today = calendar.format(now);
  const day = date === 'today' ? today : date === 'yesterday'
    ? new Date(Date.parse(today) - dayMs).toISOString().slice(0, 10) : date;
  const utc = Date.parse(day);
  if (!/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) throw invalid();
  // Find local midnights separately. A DST transition can make a day 23 or
  // 25 hours long, and a fixed offset can select an adjacent day's coffee.
  function midnight(epoch) {
    const target = new Date(epoch).toISOString().slice(0, 10);
    let lo = epoch - dayMs;
    let hi = epoch + dayMs;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (calendar.format(mid) < target) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  return { day, start: midnight(utc), end: midnight(utc + dayMs) };
}

export function matchesBrewer(event, brewer) {
  if (!brewer) return true;
  if (brewer === 'switch' || brewer === 'v60') return event.device === 'v60' &&
    (event.v60Variant || 'classic') === (brewer === 'switch' ? 'switch' : 'classic');
  if (brewer.startsWith('kalita-')) return event.device === 'kalita' && String(event.kalitaSize) === brewer.slice(7);
  return event.device === brewer;
}

export function currentJar(bean) {
  const slot = Number(bean?.jarSlot);
  return bean?.status === 'ACTIVE' && Number.isSafeInteger(slot) && slot > 0 ? slot : null;
}

// Gather the day before applying any conversational reference. An older
// chat target cannot rule out a coffee the user just named.
export async function findDayBrews(user, input) {
  const { day, start, end } = lookupWindow(input);
  const { timeZone, jar, dose, brewer, mode } = input;
  const page = await user.collection('brewHistory').where('createdAt', '>=', start).where('createdAt', '<', end)
    .orderBy('createdAt', 'desc').limit(51).get();
  const candidates = page.docs.slice(0, 50).flatMap(doc => {
    const event = doc.data();
    return isBrewed(event) && validKey(event.beanId) && event.sessionId === doc.id &&
      (dose === undefined || event.doseGrams === dose) && (!mode || event.mode === mode) &&
      matchesBrewer(event, brewer) ? [event] : [];
  });
  const refs = [...new Set(candidates.map(event => event.beanId))].map(id => user.collection('beans').doc(id));
  const beans = new Map();
  if (refs.length) {
    const docs = await user.firestore.getAll(...refs, { fieldMask: ['name', 'jarSlot', 'status'] });
    for (const doc of docs) if (doc.exists) beans.set(doc.id, doc.data());
  }
  const matches = [];
  for (const event of candidates) {
    const bean = beans.get(event.beanId);
    if (!bean || (jar !== undefined && currentJar(bean) !== jar)) continue;
    matches.push({ coffee: String(bean.name || 'Unnamed coffee').slice(0, 120),
      currentJar: currentJar(bean), event });
  }
  return { date: day, timeZone, truncated: page.docs.length > 50 || matches.length > 10, matches: matches.slice(0, 10) };
}

export async function inspectBrews(user, input) {
  const { matches, ...page } = await findDayBrews(user, input);
  return { ...page, matches: matches.map(({ coffee, currentJar, event }) => ({ coffee, currentJar, ...cupFacts(event) })) };
}
