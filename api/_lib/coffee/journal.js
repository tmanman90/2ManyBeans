import { FieldPath } from 'firebase-admin/firestore';
import { completedTrial, readBrew, validKey } from '../brewJournal.js';
import { lookupWindow, matchesBrewer } from '../brewLookup.js';
import { comparisonBefore } from '../ruphusBrewEvidence.js';
import { brewerName, cupFacts, isBrewed, reviewForBrew } from '../../../src/lib/brewJournal.js';
import { formatTimingMs, normalizeTimingHistory } from '../../../src/lib/brewTimingMemory.js';
import { digest, fail } from './access.js';
import { fits } from './wire.js';

const label = (v, n = 100) => typeof v === 'string' ? v.slice(0, n) : '';
const fields = ['name', 'status', 'jarSlot', 'roaster', 'origin', 'roastLevel', 'process', 'roastDate', 'bagSize'];
const pageSize = 8;
const inputKey = (kind, query) => kind + digest(JSON.stringify(query));
const byId = query => query.orderBy(FieldPath.documentId());
const jar = bean => bean?.status === 'ACTIVE' && Number.isSafeInteger(Number(bean.jarSlot)) && Number(bean.jarSlot) > 0
  ? Number(bean.jarSlot) : null;

function publicBean(ctx, doc) {
  const bean = doc.data();
  return { coffee: ctx.sign('bean', doc.id), name: label(bean.name), roaster: label(bean.roaster), currentJar: jar(bean),
    status: label(bean.status, 24), origin: label(bean.origin, 80), roast: label(bean.roastLevel, 40),
    process: label(bean.process, 80), roastDate: label(bean.roastDate, 20), bagGrams: Number(bean.bagSize) || null };
}

export async function listCoffees(ctx, { cursor, ...query }) {
  const { user, sign, resolve } = ctx;
  const purpose = inputKey('coffees', query);
  let beans = byId(user.collection('beans')).select(...fields);
  if (query.status) beans = beans.where('status', '==', query.status);
  if (cursor) beans = beans.startAfter(resolve(purpose, cursor));
  const { docs } = await beans.limit(41).get();
  const items = [];
  let visited = 0;
  for (const doc of docs.slice(0, 40)) {
    visited++;
    if (!validKey(doc.id)) continue;
    const bean = publicBean(ctx, doc);
    if (query.jar && bean.currentJar !== query.jar) continue;
    if (query.search && ![bean.name, bean.origin, bean.roaster].some(x => x.toLowerCase().includes(query.search.toLowerCase()))) continue;
    if (!fits({ items: [...items, bean], next: { ...query, cursor: sign(purpose, doc.id) } })) {
      visited--;
      break;
    }
    items.push(bean);
    if (items.length === pageSize) break;
  }
  return { items, next: docs.length > visited ? { ...query, cursor: sign(purpose, docs[visited - 1].id) } : null };
}

export async function readCoffee(ctx, ref, tx) {
  const id = ctx.resolve('bean', ref);
  if (!validKey(id)) fail('reference_unavailable', 404);
  const doc = ctx.user.collection('beans').doc(id);
  const snap = await (tx ? tx.get(doc) : doc.get());
  if (!snap.exists) fail('coffee_unavailable', 404);
  return { ...snap.data(), id };
}

export async function readCup(ctx, ref, tx) {
  const [bean, session] = ctx.resolve('cup', ref).split('.');
  try { return await readBrew(ctx.user, bean, session, tx); }
  catch (e) { if (e.status === 404) fail('brew_unavailable', 404); throw e; }
}

function timeRange(input, now) {
  const { date = 'today', timeZone, dose, mode, jar, brewer } = input;
  try {
    const range = lookupWindow({ date, timeZone, dose, mode, jar, brewer }, now);
    return input.date ? range : { day: null, start: 0, end: Infinity };
  } catch { fail('invalid_local_day_or_filter'); }
}

function match(event, q, range, beanId) {
  return isBrewed(event) && validKey(event.beanId) && validKey(event.sessionId) &&
    (!beanId || event.beanId === beanId) && event.createdAt >= range.start && event.createdAt < range.end &&
    (!q.dose || q.dose === event.doseGrams) && (!q.mode || q.mode === event.mode) && matchesBrewer(event, q.brewer);
}

// The app also displays completed trials and old timer entries that predate
// brewHistory. Page through each source once, giving the journal precedence.
async function sourcePage(user, phase, range, after, beanId) {
  const primary = phase === 0;
  const collection = user.collection(['brewHistory', 'brewAttempts', 'beans'][phase]);
  if (phase === 2 && beanId) {
    const doc = await collection.doc(beanId).get();
    return { rows: normalizeTimingHistory(doc.data()?.handBrewTimingMemory).filter(e => e.beanId === beanId), more: '' };
  }
  const clock = primary ? 'createdAt' : 'completedAt';
  let page = phase === 2 ? byId(collection) : collection.orderBy(clock, 'desc');
  if (primary && range.day) page = page.where('createdAt', '>=', range.start).where('createdAt', '<', range.end);
  // completedAt is written with Date.toISOString. Check status after the
  // single-index range query so no new composite index is required.
  if (phase === 1 && range.day) page = page.where('completedAt', '>=', new Date(range.start).toISOString())
    .where('completedAt', '<', new Date(range.end).toISOString());
  if (after) {
    const anchor = await collection.doc(after).get();
    if (!anchor.exists) fail('restart_history_search', 409);
    page = page.startAfter(anchor);
  }
  if (primary) page = page.select('sessionId', 'beanId', 'device', 'mode', 'v60Variant', 'kalitaSize', 'doseGrams',
    'createdAt', 'actualElapsedMs', 'completionKind', 'attemptId');
  if (phase === 2) page = page.select('handBrewTimingMemory');
  const size = phase === 2 ? 40 : 25;
  const docs = (await page.limit(size + 1).get()).docs;
  const rows = [];
  for (const doc of docs.slice(0, size)) {
    if (!validKey(doc.id)) continue;
    const data = doc.data();
    if (primary && data.sessionId === doc.id) rows.push(data);
    if (phase === 1 && data.id === doc.id) {
      const trial = completedTrial(user.id, data);
      if (trial) rows.push(trial);
    }
    if (phase === 2) rows.push(...normalizeTimingHistory(data.handBrewTimingMemory).filter(e => e.beanId === doc.id));
  }
  return { rows, more: docs.length > size ? docs[size - 1].id : '' };
}

async function filterOlder(user, phase, rows) {
  if (!phase || !rows.length) return rows;
  const present = new Set();
  for (const coll of phase === 2 ? ['brewHistory', 'brewAttempts'] : ['brewHistory']) {
    const refs = rows.map(e => user.collection(coll).doc(e.sessionId));
    const docs = await user.firestore.getAll(...refs, { fieldMask: ['status'] });
    for (const d of docs) if (d.exists && (coll === 'brewHistory' || ['completed', 'tasted'].includes(d.data()?.status))) present.add(d.id);
  }
  return rows.filter(e => !present.has(e.sessionId));
}

export async function listBrews(ctx, { cursor, ...filter }) {
  const { user, sign, resolve } = ctx;
  const bean = filter.coffee ? await readCoffee(ctx, filter.coffee) : null;
  const range = timeRange(filter, ctx.p.now());
  const query = range.day ? { ...filter, date: range.day } : filter;
  const purpose = inputKey('brews', query);
  let [phase, after, offset, anchor] = cursor ? JSON.parse(resolve(purpose, cursor)) : [0, '', 0];
  const nextPage = () => ({ ...query, cursor: sign(purpose, JSON.stringify([phase, after, offset, anchor])) });
  const identity = event => event && digest(JSON.stringify([event.beanId, event.sessionId, event.createdAt]));
  const items = [];
  const time = new Intl.DateTimeFormat('en-US', { timeZone: query.timeZone, dateStyle: 'medium', timeStyle: 'long' });
  let missing = 0;
  for (let pages = 0; phase < 3 && pages < 3; pages++) {
    const { rows, more } = await sourcePage(user, phase, range, after, bean?.id);
    if (offset && identity(rows[offset - 1]) !== anchor) fail('restart_history_search', 409);
    function resume(index) {
      if (phase !== 2 && index) {
        // One document per session. Newer brews cannot shift the cursor.
        after = rows[index - 1].sessionId;
        offset = 0;
      } else {
        // Legacy beans store several brews together. Detect a changed array.
        offset = index;
      }
      anchor = offset ? identity(rows[offset - 1]) : null;
    }
    const matches = rows.slice(offset).filter(e => match(e, query, range, bean?.id)).slice(0, 25);
    const selected = await filterOlder(user, phase, matches);
    const ids = [...new Set(selected.map(e => e.beanId))];
    const snapshots = ids.length ? await user.firestore.getAll(...ids.map(id => user.collection('beans').doc(id)),
      { fieldMask: ['name', 'jarSlot', 'status'] }) : [];
    const coffees = new Map(snapshots.map(d => [d.id, d.data()]));
    for (const event of selected) {
      const coffee = coffees.get(event.beanId);
      if (!coffee) { missing++; continue; }
      if (filter.jar && jar(coffee) !== filter.jar) continue;
      const item = { brew: sign('cup', event.beanId + '.' + event.sessionId), coffee: sign('bean', event.beanId),
        name: label(coffee.name), currentJar: jar(coffee), when: time.format(event.createdAt),
        brewer: brewerName(event), dose: event.doseGrams, finishedSec: Number.isFinite(event.actualElapsedMs) ? Math.round(event.actualElapsedMs / 1000) : null };
      // Reserve the complete cursor, filter and envelope on every page.
      if (!fits({ items: [...items, item], date: range.day, timeZone: query.timeZone, missingCoffeeCount: missing,
        next: { ...query, cursor: sign(purpose, JSON.stringify([phase, 'x'.repeat(160), rows.length, 'x'.repeat(64)])) } })) {
        resume(rows.indexOf(event));
        return { items, date: range.day, timeZone: query.timeZone, missingCoffeeCount: missing,
          next: nextPage() };
      }
      items.push(item);
      if (items.length === pageSize) { resume(rows.indexOf(event) + 1); break; }
    }
    if (items.length === pageSize) break;
    if (matches.length === 25) { resume(rows.indexOf(matches.at(-1)) + 1); continue; }
    offset = 0;
    anchor = null;
    after = more;
    if (!more) phase++;
  }
  return { items, date: range.day, timeZone: query.timeZone, missingCoffeeCount: missing,
    next: phase < 3 ? nextPage() : null };
}

export const tasteFields = ['aroma', 'firstSip', 'sweetness', 'acidity', 'body', 'finish', 'changeTomorrow', 'notes'];
export function publicReview(r, limit = 2400) {
  if (!r) return null;
  const review = { rating: Number.isFinite(r.rating) && r.rating > 0 && r.rating <= 5 ? r.rating : null };
  for (const k of tasteFields) {
    if (typeof r[k] !== 'string') continue;
    review[k] = label(r[k], Math.min(k === 'notes' ? 2400 : 500, limit));
    if (r[k] !== review[k]) review.truncated = true;
  }
  return review;
}

export async function linkedReviews(user, event, tx) {
  const source = user.collection('tastings').where('beanId', '==', event.beanId);
  const links = [['brewSessionId', event.sessionId], ['cupContext.brewSessionId', event.sessionId]];
  if (event.attemptId) links.push(['attemptId', event.attemptId]);
  const matches = new Map();
  await Promise.all(links.map(async ([field, value]) => {
    const query = source.where(field, '==', value).limit(11);
    const { docs } = await (tx ? tx.get(query) : query.get());
    if (docs.length > 10) fail('too_many_linked_reviews', 409);
    for (const doc of docs) if (reviewForBrew(event, [doc.data()])) matches.set(doc.id, doc);
  }));
  return [...matches.values()];
}

export async function getBrew(ctx, { brew }) {
  const { user } = ctx;
  const { event } = await readCup(ctx, brew);
  const cup = cupFacts(event);
  const [bean, reviews, comparison] = await Promise.all([
    user.collection('beans').doc(event.beanId).get(), linkedReviews(user, event),
    comparisonBefore(user, event, cup),
  ]);
  if (!bean.exists) fail('coffee_unavailable', 404);
  if (cup.liftTap) cup.liftTap.clock = formatTimingMs(cup.liftTap.atSec * 1000);
  const review = reviews.length === 1 ? reviews[0].data() : null;
  const result = { ...publicBean(ctx, bean), brew, ...cup, review: publicReview(review),
    ...(reviews.length > 1 ? { reviewStatus: 'ambiguous', reviewCount: reviews.length } : {}),
    comparisonWithinLast30: comparison, guidance: 'Starts are planned. Reached is an alert within 2 g of target. Only liftTap confirms a lift. Settling times are estimates. Poured grams are input. Ask how it tasted before changing the recipe.' };
  for (let limit = 500; review && limit >= 15 && !fits(result); limit = Math.floor(limit / 2)) {
    result.review = publicReview(review, limit);
  }
  if (!fits(result)) {
    delete result.comparisonWithinLast30;
    result.comparisonOmitted = true;
  }
  return result;
}
