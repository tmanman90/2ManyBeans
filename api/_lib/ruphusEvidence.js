import { projectBrewEvidence } from './ruphusBrewEvidence.js';
import { canonicalHash, clone } from '../../src/lib/ruphus/contracts.js';
import { SLOT_DISPLAY } from '../../src/lib/brewSlots.js';
import { savedRecipeSlots } from '../../src/lib/ruphus/legacyRecipeResolver.js';
import { formatBrewContext, isMilkDrink, snapshotBrewContext } from '../../src/lib/brewContext.js';
import { daysSinceRoast, effectivePeakEnd, getPeakStatus } from '../../src/lib/peakStatus.js';
import { sanitizeUserText } from '../../src/lib/sanitizeUserText.js';

export const DEFAULT_HISTORY_DAYS = 14;
export const MAX_SNAPSHOT_LINES = 12;
// E1/E3 concrete bounds from the approved requirements: twelve snapshot
// lines/about 600 characters and eight ledger entries/about 4 KB.
export const MAX_SNAPSHOT_CHARS = 600;
// The sealed shelf has its own budget so unopened bags never squeeze out the
// rotation lines above.
export const MAX_SEALED_SHELF_BAGS = 8;
export const MAX_SEALED_SHELF_CHARS = 1000;
export const MAX_LEDGER_ENTRIES = 8;
export const MAX_LEDGER_BYTES = 4096;
export const MAX_READS_PER_TURN = 6;
export const MAX_TOOL_ROUNDS = 2;
export const READ_TIMEOUT_MS = 1500;

const text = (value) => String(value ?? '').trim();
const asDate = (value) => value instanceof Date ? value : new Date(value);
const daysAgo = (value, now = Date.now()) => { const date = asDate(value); return Number.isFinite(date.getTime()) ? Math.max(0, Math.round((now - date.getTime()) / 86400000)) : null; };
const slotDisplay = SLOT_DISPLAY;
const LEDGER_FIELDS = Object.freeze(['kind', 'status', 'summary', 'windowDays', 'count', 'at', 'namedCoffees', 'coffee', 'evidence', 'methodFocus']);
const COFFEE_FIELDS = Object.freeze(['name', 'roaster', 'origin', 'process']);
const METHOD_FOCUS_NAMES = new Set(Object.values(SLOT_DISPLAY));
const methodFocusName = (value) => {
  const displayName = text(value);
  return METHOD_FOCUS_NAMES.has(displayName)
    || /^(?:hot|iced) Switch (?:02|03)$/.test(displayName)
    || /^(?:hot|iced) Kalita (?:155|185)$/.test(displayName)
    ? displayName : null;
};
const RECIPE_CONFIGURATION_FIELDS = Object.freeze(['method', 'device', 'mode', 'variant', 'v60Variant', 'v60Size', 'kalitaSize', 'size']);
const SOURCE_CONFIGURATION_FIELDS = Object.freeze(['device', 'variant', 'mode', 'size', 'model', 'filter', 'material']);
const byteLength = (value) => new TextEncoder().encode(value).byteLength;

function publicTastingContext(record = {}) {
  const raw = record.cupContext || record.brewContext || null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const context = snapshotBrewContext(raw);
  return context.method === 'unknown' && !context.equipment && !context.recipeSnapshot ? null : context;
}

function tastingContextLine(record = {}) {
  const context = publicTastingContext(record);
  if (!context) return 'not linked to a specific brew (legacy tasting; cup context unknown).';
  return `${formatBrewContext(context)}${isMilkDrink(context) ? '; milk sensory notes are drink context, not pure-bean preference evidence' : ''}`;
}

function reportedMeasurements(record = {}) {
  const actuals = record.actuals && typeof record.actuals === 'object' ? record.actuals : record.measurements && typeof record.measurements === 'object' ? record.measurements : {};
  const dose = actuals.doseGrams ?? actuals.dose ?? record.doseGrams ?? record.dose;
  const output = actuals.yieldGrams ?? actuals.outputGrams ?? actuals.output ?? record.yieldGrams ?? record.outputGrams ?? record.output;
  const elapsed = actuals.elapsedSeconds ?? actuals.measuredElapsedSeconds ?? record.elapsedSeconds ?? record.measuredElapsedSeconds;
  const grind = actuals.grind ?? record.grind;
  const temperature = actuals.temperatureC ?? actuals.temperatureF ?? record.temperatureC ?? record.temperatureF;
  return [Number.isFinite(Number(dose)) ? `${dose}g in` : null, Number.isFinite(Number(output)) ? `${output}g out` : null, Number.isFinite(Number(elapsed)) ? `${elapsed}s measured` : null, typeof grind === 'string' ? grind.trim() : null, typeof temperature === 'number' ? `${temperature}°` : null].filter(Boolean).join(', ');
}

function safeLedgerValue(value) {
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').map((item) => text(item)).filter(Boolean);
  return undefined;
}

/** Public ledger projection. IDs, records, refs, and authority fields never enter replayed context. */
export function sanitizeLedgerEntry(entry = {}) {
  const result = {};
  for (const key of LEDGER_FIELDS) {
    if (!Object.hasOwn(entry, key)) continue;
    if (key === 'coffee') {
      if (!entry.coffee || typeof entry.coffee !== 'object') continue;
      const coffee = Object.fromEntries(COFFEE_FIELDS.filter((field) => text(entry.coffee[field])).map((field) => [field, text(entry.coffee[field])]));
      if (Object.keys(coffee).length) result.coffee = coffee;
      continue;
    }
    if (key === 'evidence') {
      if (!Array.isArray(entry.evidence)) continue;
      result.evidence = entry.evidence.map((item) => sanitizeLedgerEntry(item)).map((item) => Object.fromEntries(['kind', 'status', 'summary', 'windowDays', 'count'].filter((field) => Object.hasOwn(item, field)).map((field) => [field, item[field]])));
      continue;
    }
    if (key === 'methodFocus') {
      const displayName = methodFocusName(entry.methodFocus?.displayName);
      if (displayName) result.methodFocus = { displayName };
      continue;
    }
    const clean = safeLedgerValue(entry[key]);
    if (clean !== undefined) result[key] = clean;
  }
  if (result.namedCoffees) result.namedCoffees = [...new Set(result.namedCoffees)].slice();
  if (result.summary) result.summary = text(result.summary);
  result.at = typeof result.at === 'string' ? result.at : new Date().toISOString();
  return result;
}

function publicRecipeConfiguration(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const result = {};
  for (const key of RECIPE_CONFIGURATION_FIELDS) {
    const value = record[key];
    if (typeof value === 'string' && text(value)) result[key] = text(value);
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
  }
  const source = record.sourceConfiguration;
  if (source && typeof source === 'object' && !Array.isArray(source)) {
    const configuration = Object.fromEntries(SOURCE_CONFIGURATION_FIELDS
      .filter((key) => typeof source[key] === 'string' && text(source[key]))
      .map((key) => [key, text(source[key])]));
    if (Object.keys(configuration).length) result.sourceConfiguration = configuration;
  }
  const rawSlot = text(record.slotKey || record.slot);
  const methodSlot = `${text(record.method)}_${text(record.mode || (record.isIced ? 'iced' : 'hot'))}`;
  const display = slotDisplay[rawSlot] || slotDisplay[methodSlot];
  if (display) result.slot = display;
  return Object.keys(result).length ? result : null;
}

export function publicEvidence(evidence = {}) {
  const result = {};
  for (const kind of ['coffee', 'recipe', 'brews', 'tastings']) {
    const value = evidence[kind];
    if (!value || typeof value !== 'object') continue;
    result[kind] = Object.fromEntries(['kind', 'status', 'summary', 'windowDays', 'count'].filter((key) => Object.hasOwn(value, key)).map((key) => [key, clone(value[key])]));
    if (kind === 'tastings' && Array.isArray(value.contexts) && value.contexts.length) result[kind].contexts = clone(value.contexts.slice(0, 4));
    if (value.coffee && typeof value.coffee === 'object') result[kind].coffee = Object.fromEntries(COFFEE_FIELDS.filter((field) => text(value.coffee[field])).map((field) => [field, text(value.coffee[field])]));
    if (kind === 'recipe' && Array.isArray(value.records)) {
      const configurations = value.records.map(publicRecipeConfiguration).filter(Boolean);
      if (configurations.length) result[kind].configurations = configurations;
      if (Array.isArray(value.unavailableSlots) && value.unavailableSlots.length) {
        const unavailableSlots = value.unavailableSlots.map((item) => {
          const slot = slotDisplay[text(item?.slotKey || item?.slot)];
          return slot ? { slot, status: 'unavailable' } : null;
        }).filter(Boolean);
        if (unavailableSlots.length) result[kind].unavailableSlots = unavailableSlots;
      }
      if (Array.isArray(value.invalidSlots) && value.invalidSlots.length) {
        const invalidSlots = value.invalidSlots.map((item) => {
          const slot = slotDisplay[text(item?.slotKey || item?.slot)];
          return slot ? { slot, status: 'invalid' } : null;
        }).filter(Boolean);
        if (invalidSlots.length) result[kind].invalidSlots = invalidSlots;
      }
    }
  }
  return { ...result, windowDays: evidence.windowDays, readAt: evidence.readAt, unavailable: Array.isArray(evidence.unavailable) ? evidence.unavailable.slice() : [] };
}

export function ledgerEntryFromEvidence(evidence = {}, { coffee = null } = {}) {
  const categories = ['coffee', 'recipe', 'brews', 'tastings'].map((kind) => {
    const value = evidence[kind];
    return value ? { kind, status: value.status, summary: value.summary, windowDays: value.windowDays, ...(Number.isFinite(value.count) ? { count: value.count } : {}) } : null;
  }).filter(Boolean);
  const named = coffee?.name ? [text(coffee.name)] : evidence.coffee?.coffee?.name ? [text(evidence.coffee.coffee.name)] : [];
  return sanitizeLedgerEntry({ kind: 'evidence_read', status: evidence.unavailable?.length ? 'partial' : 'available', windowDays: evidence.windowDays, namedCoffees: named, ...(coffee ? { coffee } : {}), evidence: categories });
}

/**
 * Where a saved coffee is. The rotation is the numbered jars and nothing else,
 * so an opened coffee with no jar is saved but off rotation. Every place the
 * agent is told about a coffee reads this, so it never has to guess from a
 * status word: anything outside a jar carries `inRotation: false`.
 * `atmosSlot` is the old name of `jarSlot` on beans the app has not rewritten
 * yet (the same fallback as `useAppData.js`).
 */
export function coffeePlacement(coffee) {
  if (coffee?.status === 'SEALED') return { inRotation: false, jar: null, summary: 'is sealed on your shelf and not opened yet.' };
  if (coffee?.status === 'FINISHED') return { inRotation: false, jar: null, summary: 'is finished and in your archive, not in a jar.' };
  const jar = Number(coffee?.jarSlot ?? coffee?.atmosSlot);
  return Number.isInteger(jar) && jar > 0
    ? { inRotation: true, jar, summary: 'is in your rotation.' }
    : { inRotation: false, jar: null, summary: 'is saved but not in a jar, so it is not in your rotation.' };
}

function safeCoffee(coffee, refKey) {
  // Keep the descriptor fields needed for deterministic Aiden family
  // selection, while continuing to omit owner IDs, raw records, and private
  // fields from the provider-facing rotation snapshot.
  const notes = text(coffee?.notes || coffee?.bagNotes);
  const region = text(coffee?.region);
  const variety = text(coffee?.variety);
  const roastLevel = text(coffee?.roastLevel);
  const altitude = text(coffee?.altitude);
  const placement = coffeePlacement(coffee);
  return {
    refKey,
    name: text(coffee?.name || coffee?.coffeeName),
    roaster: text(coffee?.roaster),
    // A curator such as Koffee Mameya: the V60 adapter picks its recipes.
    ...(text(coffee?.sourcedBy) ? { sourcedBy: text(coffee?.sourcedBy) } : {}),
    origin: text(coffee?.origin),
    process: text(coffee?.process),
    ...(region ? { region } : {}),
    ...(variety ? { variety } : {}),
    ...(roastLevel ? { roastLevel } : {}),
    ...(notes ? { notes, bagNotes: notes } : {}),
    ...(altitude ? { altitude } : {}),
    jarSlot: placement.jar,
    ...(placement.inRotation ? {} : { inRotation: false }),
    status: coffee?.status || null,
    daysOffRoast: daysAgo(coffee?.roastDate),
    recipes: [...new Set([coffee?.recipes, coffee?.recipeSlots, savedRecipeSlots(coffee)]
      .filter(Array.isArray).flat().filter(item => typeof item === 'string')
      .map(item => Object.hasOwn(slotDisplay, item) ? slotDisplay[item] : text(item)).filter(Boolean))],
    lastBrewDate: coffee?.lastBrewDate || null,
  };
}

// Bag fields are user-controlled and land in the developer prompt
// (lessons.md: system prompt injection), so strip control and markup
// characters before clipping.
const promptField = (value, max = 48) => {
  const clean = sanitizeUserText(String(value ?? '')).replace(/[`<>{}]/g, '').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

// Peak state comes from the app's own getPeakStatus phase, so the agent and
// the Inventory tab never disagree about where a bag is in its window.
function sealedPeak(coffee) {
  if (!text(coffee?.roastDate)) return { state: 'unknown', label: 'roast date unknown' };
  const peakStart = coffee?.peakStart;
  const peakEnd = effectivePeakEnd(coffee || {});
  if (!finite(peakStart) || !finite(peakEnd)) return { state: 'unknown', label: 'peak window unknown' };
  const { phase } = getPeakStatus(coffee);
  const days = daysSinceRoast(coffee.roastDate, coffee);
  if (phase === 'frozen') return { state: 'frozen', label: 'frozen' };
  if (!finite(days) || phase === 'unknown') return { state: 'unknown', label: 'peak window unknown' };
  if (phase === 'degassing' || phase === 'resting') return { state: 'before', daysUntilPeak: peakStart - days, label: `${phase}, peak in ${peakStart - days} days` };
  if (phase === 'peak') return { state: 'in', daysLeftInPeak: peakEnd - days, label: `in peak, ${peakEnd - days} days left` };
  return { state: 'past', daysPastPeak: days - peakEnd, label: `past peak by ${days - peakEnd} days` };
}

// "Who needs opening soonest": past peak (longest past first), then in peak
// (fewest days left first), then resting (closest to peak first); frozen and
// undated bags last. Variety against the jars is the agent's call, not ours.
const PEAK_URGENCY = Object.freeze({ past: 0, in: 1, before: 2, frozen: 3, unknown: 4 });
function urgencyKey(peak) {
  if (peak.state === 'past') return -peak.daysPastPeak;
  if (peak.state === 'in') return peak.daysLeftInPeak;
  if (peak.state === 'before') return peak.daysUntilPeak;
  return 0;
}
function bySoonestToOpen(a, b) {
  return PEAK_URGENCY[a.peak.state] - PEAK_URGENCY[b.peak.state]
    || urgencyKey(a.peak) - urgencyKey(b.peak)
    || a.name.localeCompare(b.name);
}

function sealedLine(bag, rank) {
  const identity = [bag.name || 'unnamed coffee', bag.roaster, bag.origin, bag.process].filter(Boolean).join(', ');
  const age = finite(bag.daysOffRoast) ? `${bag.daysOffRoast} days off roast, ` : '';
  return `${rank}. ${identity}; ${age}${bag.peak.label}.`;
}

/** Unopened bags, soonest to open first, with their own ref keys and character budget. */
export function buildSealedShelf(coffees = [], refs = {}) {
  const ordered = (Array.isArray(coffees) ? coffees : []).filter((coffee) => coffee?.status === 'SEALED').map((coffee) => ({
    id: coffee?.id || null,
    bag: {
      refKey: `c${canonicalHash({ id: coffee?.id || coffee?.name, shelf: 'sealed' }).slice(0, 8)}`,
      opened: false,
      status: 'SEALED',
      name: promptField(coffee?.name || coffee?.coffeeName),
      roaster: promptField(coffee?.roaster),
      origin: promptField(coffee?.origin),
      process: promptField(coffee?.process),
      roastDate: text(coffee?.roastDate) || null,
      daysOffRoast: text(coffee?.roastDate) ? daysSinceRoast(coffee.roastDate, coffee) : null,
      peak: sealedPeak(coffee),
    },
  })).sort((a, b) => bySoonestToOpen(a.bag, b.bag));
  if (!ordered.length) return { sealedShelf: [], sealedLines: [], sealedText: '', sealedMore: 0 };
  const header = 'Sealed shelf (not opened yet), soonest to open first:';
  const moreLine = (count) => `+${count} more sealed ${count === 1 ? 'bag' : 'bags'} (not opened yet).`;
  const sealedShelf = [];
  const sealedLines = [header];
  let chars = header.length;
  for (const { id, bag } of ordered.slice(0, MAX_SEALED_SHELF_BAGS)) {
    // Never let a sealed key shadow a rotation key for a different bag.
    if (refs[bag.refKey] && refs[bag.refKey] !== id) continue;
    const line = sealedLine(bag, sealedShelf.length + 1);
    const remainingAfter = ordered.length - sealedShelf.length - 1;
    const reserve = remainingAfter > 0 ? 1 + moreLine(remainingAfter).length : 0;
    if (chars + 1 + line.length + reserve > MAX_SEALED_SHELF_CHARS) break;
    refs[bag.refKey] = id;
    sealedShelf.push(bag);
    sealedLines.push(line);
    chars += 1 + line.length;
  }
  const sealedMore = ordered.length - sealedShelf.length;
  if (sealedMore > 0) sealedLines.push(moreLine(sealedMore));
  return { sealedShelf, sealedLines, sealedText: sealedLines.join('\n'), sealedMore };
}

export function buildRotationSnapshot({ coffees = [], setup = {} } = {}) {
  const refs = {};
  const visible = (Array.isArray(coffees) ? coffees : []).filter((coffee) => coffee?.status !== 'FINISHED' && coffee?.status !== 'SEALED').sort((a, b) => Number(a?.jarSlot || 99) - Number(b?.jarSlot || 99)).slice(0, 3).map((coffee, index) => {
    const refKey = `c${canonicalHash({ id: coffee?.id || coffee?.name, index }).slice(0, 8)}`;
    refs[refKey] = coffee?.id || null;
    return safeCoffee(coffee, refKey);
  });
  const setupLine = `Setup: ${slotDisplay[setup.defaultMethod] || text(setup.defaultMethod || 'default method not set')}, ${text(setup.grinder || 'grinder not set')}, ${text(setup.units || 'metric')}.`;
  const lines = [setupLine, ...visible.map((coffee) => `${coffee.jarSlot == null ? 'Saved, not in a jar' : `Jar ${coffee.jarSlot}`}: ${coffee.name || 'unnamed coffee'}${coffee.roaster ? `, ${coffee.roaster}` : ''}${coffee.origin ? `, ${coffee.origin}` : ''}; ${coffee.recipes.join(', ') || 'recipe status unverified'}.`), `Rotation: ${visible.filter((coffee) => coffee.jarSlot != null).length} active jars.`];
  const boundedLines = [];
  let chars = 0;
  for (const line of lines.slice(0, MAX_SNAPSHOT_LINES)) {
    const separator = boundedLines.length ? 1 : 0;
    const remaining = MAX_SNAPSHOT_CHARS - chars - separator;
    if (remaining <= 0) break;
    const value = line.length <= remaining ? line : `${line.slice(0, Math.max(0, remaining - 1)).trimEnd()}…`;
    boundedLines.push(value); chars += separator + value.length;
    if (value.length < line.length) break;
  }
  const shelf = buildSealedShelf(coffees, refs);
  return { version: 1, setup: { defaultMethod: setup.defaultMethod || null, ...(['155', '185'].includes(setup.kalitaSize) ? { kalitaSize: setup.kalitaSize } : {}), grinder: setup.grinder || null, units: setup.units || 'metric', espressoMachine: setup.espressoMachine || null, espressoMachineName: setup.espressoMachineName || null, espressoBasketDoseGrams: setup.espressoBasketDoseGrams ?? null, espressoBasket: setup.espressoBasket || null, espressoGrinder: setup.espressoGrinder || null, espressoGrinderModel: setup.espressoGrinderModel || null, espressoGrinderCustomName: setup.espressoGrinderCustomName || null, espressoSetupConfirmed: setup.espressoSetupConfirmed === true }, coffees: visible, refs, lines: boundedLines, text: boundedLines.join('\n'), ...(shelf.sealedShelf.length ? shelf : {}), sealedCount: Number(setup.sealedCount || 0), finishedCount: Number(setup.finishedCount || 0) };
}

function recipeFailureMarker(record, launchItem = null) {
  const code = text(record?.code);
  if (record?.validationStatus === 'invalid') {
    const slotKey = text(record?.slotKey || record?.slot || launchItem?.method || launchItem?.slot);
    return { ...(slotKey ? { slotKey } : {}), state: 'invalid', code: 'recipe_invalid' };
  }
  if (!code || code === 'recipe_missing') return null;
  const slotKey = text(record?.slotKey || record?.slot || launchItem?.method || launchItem?.slot);
  const state = code === 'legacy_recipe_ambiguous' ? 'invalid' : 'unavailable';
  return { ...(slotKey ? { slotKey } : {}), state, code };
}

export function summarizeEvidence(kind, records = [], { windowDays = DEFAULT_HISTORY_DAYS, now = Date.now(), unavailable = false, launchItem = null } = {}) {
  const scope = windowDays == null ? 'available history' : `last ${windowDays} days`;
  if (unavailable) return { kind, status: 'unavailable', summary: `I couldn't check ${kind} in the ${scope} right now.`, windowDays };
  const envelope = kind === 'recipe' && records && typeof records === 'object'
    && ((Array.isArray(records) && (Array.isArray(records.unavailableSlots) || Array.isArray(records.invalidSlots)))
      || (!Array.isArray(records) && Array.isArray(records.records)));
  const rawValues = !Array.isArray(records) && envelope ? records.records : Array.isArray(records) ? records : records && typeof records === 'object' ? [records] : [];
  const values = rawValues.filter((value) => !(kind === 'recipe' && value && typeof value === 'object' && (value.code || value.validationStatus === 'invalid')));
  const unavailableSlots = envelope && Array.isArray(records.unavailableSlots)
    ? records.unavailableSlots.filter((item) => item && typeof item === 'object' && (item.slotKey || item.slot)).map((item) => ({ slotKey: text(item.slotKey || item.slot), state: 'unavailable' }))
    : [];
  const invalidSlots = envelope && Array.isArray(records.invalidSlots)
    ? records.invalidSlots.filter((item) => item && typeof item === 'object' && (item.slotKey || item.slot)).map((item) => ({ slotKey: text(item.slotKey || item.slot), state: 'invalid' }))
    : [];
  if (kind === 'recipe') {
    for (const marker of rawValues.map((value) => recipeFailureMarker(value, launchItem)).filter(Boolean)) {
      const destination = marker.state === 'invalid' ? invalidSlots : unavailableSlots;
      if (!destination.some((item) => item.slotKey && marker.slotKey && item.slotKey === marker.slotKey && item.state === marker.state)) destination.push(marker);
    }
  }
  if (!values.length) {
    if (unavailableSlots.length) return {
      kind,
      status: 'unavailable',
      summary: `I couldn't verify every saved recipe in the ${scope} right now.`,
      windowDays,
      count: 0,
      records: [],
      unavailableSlots,
      ...(invalidSlots.length ? { invalidSlots } : {}),
    };
    if (invalidSlots.length) return {
      kind,
      status: 'invalid',
      summary: `I couldn't validate every saved recipe in the ${scope} right now.`,
      windowDays,
      count: 0,
      records: [],
      invalidSlots,
    };
    return { kind, status: 'empty', summary: `No ${kind} in the ${scope}.`, windowDays };
  }
  const summary = values.slice(0, 4).map((record) => {
    const method = slotDisplay[record.slotKey || record.slot || record.method] || record.method || record.device || '';
    const date = daysAgo(record.date || record.createdAt || record.updatedAt, now);
    const age = date == null ? '' : `${date} days ago`;
    const temperature = typeof record.temperature === 'number' ? `${record.temperature}°` : record.temperature && typeof record.temperature === 'object' && Number.isInteger(record.temperature.offsetF) ? `machine default ${record.temperature.offsetF >= 0 ? '+' : ''}${record.temperature.offsetF}°F` : null;
    const espresso = [record.slotKey, record.slot, record.method, record.snapshot?.slotKey, record.snapshot?.method].includes('espresso');
    const ratio = espresso && record.ratio != null
      ? `1:${String(record.ratio).replace(/^1:/, '')}`
      : null;
    const numbers = [record.dose != null ? `${record.dose}g` : record.doseGrams != null ? `${record.doseGrams}g in` : null, record.water != null ? `${record.water}g` : record.yieldGrams != null ? `${record.yieldGrams}g out` : null, ratio, typeof record.grind === 'string' ? record.grind : null, temperature, record.drawdown || null, record.notes || record.note || null].filter(Boolean).join(', ');
    if (kind === 'brews') return ['BREW', record.snapshot ? (record.completed ? 'completed' : 'not completed') : null, method, age, numbers].filter(Boolean).join(' — ');
    if (kind === 'tastings') {
      const measured = reportedMeasurements(record);
      return ['TASTING', age, tastingContextLine(record), measured || null, record.oneWord || record.notes || record.note || null].filter(Boolean).join(' — ');
    }
    return [method, numbers, age].filter(Boolean).join(': ');
  }).join(' | ');
  const tastingContexts = kind === 'tastings' ? values.slice(0, 4).map(publicTastingContext).filter(Boolean) : [];
  if (unavailableSlots.length) {
    return {
      kind,
      status: 'unavailable',
      summary: `${summary} I couldn't verify every saved recipe right now.`,
      windowDays,
      count: values.length,
      records: clone(values.slice(0, 4)),
      ...(tastingContexts.length ? { contexts: tastingContexts } : {}),
      unavailableSlots,
      ...(invalidSlots.length ? { invalidSlots } : {}),
    };
  }
  if (invalidSlots.length) {
    return {
      kind,
      status: 'invalid',
      summary: `${summary} I couldn't validate every saved recipe right now.`,
      windowDays,
      count: values.length,
      records: clone(values.slice(0, 4)),
      ...(tastingContexts.length ? { contexts: tastingContexts } : {}),
      invalidSlots,
    };
  }
  return { kind, status: 'available', summary, windowDays, count: values.length, records: clone(values.slice(0, 4)), ...(tastingContexts.length ? { contexts: tastingContexts } : {}) };
}

export function appendLedger(ledger, entry, { maxBytes = MAX_LEDGER_BYTES, maxEntries = MAX_LEDGER_ENTRIES } = {}) {
  const entries = Array.isArray(ledger?.entries) ? ledger.entries.slice() : [];
  entries.push(sanitizeLedgerEntry(entry));
  while ((Number.isFinite(maxBytes) && byteLength(JSON.stringify(entries)) > maxBytes || Number.isFinite(maxEntries) && entries.length > maxEntries) && entries.length > 1) entries.shift();
  if (Number.isFinite(maxBytes) && byteLength(JSON.stringify(entries)) > maxBytes) return { version: 1, entries: [], namedCoffees: [], bytes: 0 };
  const named = [...new Set(entries.flatMap((item) => Array.isArray(item.namedCoffees) ? item.namedCoffees : item.coffee?.name ? [item.coffee.name] : []))];
  return { version: 1, entries, namedCoffees: named, bytes: byteLength(JSON.stringify(entries)) };
}
export function clearLedger() { return { version: 1, entries: [], namedCoffees: [], bytes: 0 }; }
export function boundLedger(ledger, options = {}) { return (Array.isArray(ledger?.entries) ? ledger.entries : []).reduce((value, entry) => appendLedger(value, entry, options), clearLedger()); }
export const rebuildLedger = (entries = [], options = {}) => entries.reduce((value, entry) => appendLedger(value, entry, options), clearLedger());
export function shouldWidenHistory({ userText = '', correction = false, olderReference = false } = {}) { return correction || olderReference || /\b(?:older|last month|three weeks?|weeks? ago|before that|historical|earlier)\b/i.test(userText); }

function withTimeout(promise, timeoutMs = READ_TIMEOUT_MS) {
  if (timeoutMs == null) return promise;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('evidence read timed out'), { code: 'read_timeout' })), timeoutMs);
    Promise.resolve(promise).then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

function isWithinWindow(record, windowDays, now, launchItem) {
  const launchRef = text(launchItem?.ref);
  const recordRef = text(record?.ref || record?.id || record?.attemptId || record?.tastingId);
  if (launchRef && recordRef && launchRef === recordRef) return true;
  if (launchItem?.kind === 'brew' && launchRef &&
    [record?.brewSessionId, record?.cupContext?.brewSessionId, record?.sessionId].includes(launchRef)) return true;
  const value = record?.date || record?.createdAt || record?.updatedAt || record?.timestamp;
  const date = Date.parse(value || '');
  if (!Number.isFinite(date)) return true;
  return windowDays == null || !Number.isFinite(now) || now - date <= windowDays * 86400000;
}

function scopeHistory(kind, value, windowDays, now, launchItem) {
  if (kind === 'recipe' || !Array.isArray(value)) return value;
  return value.filter((record) => isWithinWindow(record, windowDays, now, launchItem));
}

export async function readCoffeeEvidence({ uid, coffeeId, launchItem = null, readers = {}, windowDays = DEFAULT_HISTORY_DAYS, now = Date.now(), timeoutMs = READ_TIMEOUT_MS } = {}) {
  if (!uid || !coffeeId) throw Object.assign(new Error('owner and coffee are required'), { code: 'coffee_required' });
  windowDays = windowDays === null ? null : Number.isFinite(Number(windowDays)) && Number(windowDays) > 0 ? Number(windowDays) : DEFAULT_HISTORY_DAYS;
  timeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : READ_TIMEOUT_MS;
  const read = async (kind, reader, fallback = []) => {
    if (typeof reader !== 'function') return summarizeEvidence(kind, fallback, { windowDays, now, launchItem });
    try {
      const value = await withTimeout(reader({ uid, coffeeId, windowDays, launchItem, slotKey: launchItem?.method || launchItem?.slot || null }), timeoutMs);
      const scoped = scopeHistory(kind, value, windowDays, now, launchItem);
      if (kind === 'brews' || kind === 'tastings') return { ...summarizeEvidence(kind, scoped, { windowDays, now, launchItem }), rawRecords: Array.isArray(scoped) ? scoped : [] };
      return summarizeEvidence(kind, scoped, { windowDays, now, launchItem });
    } catch (error) {
      return { kind, status: 'unavailable', summary: `I couldn't check ${kind} in the ${windowDays == null ? 'available history' : `last ${windowDays} days`} right now.`, windowDays, errorCode: error.code || 'read_failed' };
    }
  };
  let [coffee, recipe, brews, tastings] = await Promise.all([
    typeof readers.readCoffee === 'function' ? withTimeout(readers.readCoffee({ uid, coffeeId }), timeoutMs).then((value) => ({ kind: 'coffee', status: value ? 'available' : 'empty', coffee: clone(value), summary: value?.name ? `${value.name} ${coffeePlacement(value).summary}` : 'No coffee matched that reference.' })).catch((error) => ({ kind: 'coffee', status: 'unavailable', summary: "I couldn't check that coffee right now.", errorCode: error.code || 'read_failed' })) : { kind: 'coffee', status: 'empty', summary: 'No coffee matched that reference.' },
    read('recipe', readers.readRecipe),
    read('brews', readers.readBrews || readers.readAttempts),
    read('tastings', readers.readTastings),
  ]);
  if (brews.rawRecords) {
    const projected = projectBrewEvidence(brews.rawRecords, coffee.coffee?.handBrewTimingMemory || [], tastings.rawRecords || []);
    brews = summarizeEvidence('brews', projected, { windowDays, now, launchItem });
    // Ephemeral server-only history lets the tool filter the resolved brewer
    // and equipment before bounding to four; it never enters public evidence.
    Object.defineProperty(brews, 'projectedRecords', { value: projected });
  }
  delete tastings.rawRecords;
  return { coffee, recipe, brews, tastings, windowDays, readAt: new Date(now).toISOString(), launchItem: clone(launchItem), unavailable: [coffee, recipe, brews, tastings].filter((item) => item.status === 'unavailable').map((item) => item.kind) };
}

export const buildEvidenceSnapshot = buildRotationSnapshot;
export const readEvidence = readCoffeeEvidence;
