import { drainsUntilDone } from '../brewTimerSteps.js';

const clock = (seconds) => Number.isFinite(seconds)
  ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : null;

export function recipeChanges(before, after) {
  if (!before) return ['Ruphus saved the first recipe for this brew method.'];
  const changes = [];
  const compare = (label, get, suffix = '') => {
    const prior = get(before);
    const next = get(after);
    if (prior == null || next == null || String(prior) === String(next)) return;
    changes.push(`${label} · ${prior}${suffix} → ${next}${suffix}`);
  };
  compare('Method', r => r.techniqueLabel);
  compare('Coffee', r => r.coffeeGrams ?? r.doseGrams, ' g');
  compare('Water', r => r.waterGrams, ' g');
  compare('Yield', r => r.yieldGrams, ' g');
  compare('Grind', r => r.grindSize?.setting ?? r.grinderSetting?.value);
  compare('Temperature', r => r.waterTemp?.celsius, '°C');
  compare('Ratio', r => r.ratio);
  compare('Bloom', r => r.bloomDuration, ' s');
  compare('Single pulses', r => r.ssPulsesNumber);
  compare('Batch pulses', r => r.batchPulsesNumber);
  compare('Steps', r => r.steps?.length);
  if (before.steps?.length === after.steps?.length && before.technique === after.technique) {
    after.steps?.forEach((step, index) => {
      if (step.name === 'Lift the dripper') return;
      const label = step.name || `Step ${index + 1}`;
      compare(label, r => clock(r.steps[index].timeSeconds));
      compare(`${label} duration`, r => r.steps[index].pourSeconds, ' s');
      compare(`${label} target`, r => r.steps[index].waterTotal, ' g');
    });
  }
  compare(after.steps?.at(-1)?.name === 'Lift the dripper' ? 'Lift' : 'Finish',
    r => clock(r.guideTargetSeconds ?? r.totalBrewTimeSeconds) ?? (drainsUntilDone(r.steps?.at(-1)) ? 'until it drains' : null));
  if (changes.length) return changes;
  const instructions = after.steps?.filter((step, i) => step.action && step.action !== before.steps?.[i]?.action) || [];
  return instructions.length ? instructions.map(step => step.action) : ['No changes to the settings shown here.'];
}

export async function loadRecipeChanges({ revisionId, slotKey }, coffeeId) {
  const [{ auth, db }, { doc, getDoc }] = await Promise.all([import('../../firebase.js'), import('firebase/firestore')]);
  const uid = auth.currentUser?.uid;
  async function read(id) {
    if (!uid || !coffeeId || !id || id.includes('/')) throw new Error('Missing recipe history');
    const snapshot = await getDoc(doc(db, 'users', uid, 'recipeRevisions', id));
    const data = snapshot.data();
    if (auth.currentUser?.uid !== uid || data?.ownerId !== uid || data.coffeeId !== coffeeId
      || data.slotKey !== slotKey || !data.snapshot) throw new Error('Recipe history unavailable');
    return data;
  }
  const current = await read(revisionId);
  const parent = current.parentId ? await read(current.parentId) : null;
  return recipeChanges(parent?.snapshot, current.snapshot);
}
