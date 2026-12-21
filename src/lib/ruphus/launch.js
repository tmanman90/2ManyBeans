import { HAND_BREW_SLOT_KEYS, SLOT_KEYS, slotDevice, slotForDevice, slotStoragePath } from '../brewSlots.js';

const RECORDED_SLOTS = new Set(SLOT_KEYS);

export function resolveTastingLaunchMethod(tasting = {}) {
  const recordedSlot = [tasting.cupContext?.method, tasting.agentProvenance?.slotKey, tasting.provenance?.slotKey, tasting.brewAttempt?.slotKey, tasting.slotKey]
    .map(value => String(value || '').trim().toLowerCase())
    .find(value => RECORDED_SLOTS.has(value));
  if (recordedSlot) return recordedSlot;
  const method = String(tasting.method || tasting.brewMethod || tasting.attemptMethod || '').trim().toLowerCase();
  const mode = String(tasting.mode || tasting.brewMode || tasting.attemptMode || '').trim().toLowerCase();
  if (method === 'aiden') return 'aiden';
  if (!HAND_BREW_SLOT_KEYS.some((key) => slotDevice(key) === method) || (mode !== 'hot' && mode !== 'iced')) return null;
  try { return slotForDevice(method, mode); } catch { return null; }
}

export function buildRecipeLaunchContext({ coffeeRef, surface, slot, ref } = {}) {
  const context = { coffeeRef, surface };
  if (ref && RECORDED_SLOTS.has(slot)) context.launchItem = { kind: 'recipe', ref, method: slot };
  return context;
}

// An attempt owns its original revision. An ordinary generated recipe must
// match the saved copy before the sheet can link it to a saved revision.
export function handBrewRevisionReady(bean, slot, displayed, attemptId) {
  if (attemptId || !HAND_BREW_SLOT_KEYS.includes(slot) || !bean?.activeRevisionIds?.[slot]) return true;
  const saved = slotStoragePath(slot).reduce((value, key) => value?.[key], bean);
  if (!saved) return !displayed?.generatedAt;
  if (slot === 'v60_hot' && (saved.variant || 'classic') !== (displayed?.variant || 'classic')) return false;
  return !displayed?.generatedAt || displayed.generatedAt === saved.generatedAt;
}
