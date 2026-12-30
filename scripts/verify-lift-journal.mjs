// FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/verify-lift-journal.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { priorLift, readBrew, recordBrew } from '../api/_lib/brewJournal.js';
import { liftReference, liftSchedule, matchingLiftEvent } from '../src/lib/brewJournal.js';
import { buildTimerSteps } from '../src/lib/brewTimerSteps.js';
import { TIMING_MEMORY_LIMIT, timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { generateV60RecipeForTechnique } from '../src/lib/v60Adapter.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';

assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/, 'Local emulator required');
const app = initializeApp({ projectId: 'demo-lift-qa' });
const db = getFirestore(app);
const user = db.collection('users').doc(randomUUID());
const other = db.collection('users').doc(randomUUID());
const beanId = 'test-coffee';
const bean = user.collection('beans').doc(beanId);
const classic = dose => generateV60RecipeForTechnique('mameya-three-pour', {}, { dose });
const source = (id, device, dose, options = {}) => generateManualSourceTechniqueOption(id, {}, {
  device, mode: 'hot', dose, grinder: 'fellow-ode-gen2', ...options,
}).recipe;
let time = Date.now() - 600000;
async function save(recipe) {
  const context = { ...timingContextFromRecipe({ beanId, recipe }), liftSchedule: liftSchedule(buildTimerSteps(recipe)) };
  const sessionId = randomUUID();
  const createdAt = ++time;
  const actualElapsedMs = context.targetMs + 4000;
  const event = { ...context, createdAt, sessionId, actualElapsedMs, completionKind: 'userFinished', liftConfirmed: true,
    sourceEvents: { 'first-water': createdAt, 'extraction:complete': createdAt + actualElapsedMs } };
  await recordBrew(db, user, { event, recipe });
  const { event: saved } = await readBrew(user, beanId, sessionId);
  assert.equal(saved.liftConfirmed, true);
  assert.equal(saved.liftSchedule, context.liftSchedule);
  return { context, sessionId, actualElapsedMs };
}

try {
  await bean.set({ name: 'Test coffee' });
  await other.collection('beans').doc(beanId).set({ name: 'Test coffee' });
  await save(classic(15)); // An older, otherwise identical cup.
  const brews = [
    await save(classic(15)),
    await save(source('kasuya-switch-open-bloom-15', 'v60', 15, { variant: 'switch' })),
    await save(source('glitch-origami-wave-155-2026', 'kalita', 15, { size: '155' })),
    await save(source('mameya-sd1-kakeru-10', 'sd1', 10)),
  ];
  const recent = (await bean.get()).data().handBrewTimingMemory;
  for (const { context, sessionId } of brews) assert.equal(matchingLiftEvent(recent, context).sessionId, sessionId);
  for (let i = 0; i < TIMING_MEMORY_LIMIT; i += 1) await save(classic(20));
  const full = (await bean.get()).data().handBrewTimingMemory;
  assert.equal(full.length, TIMING_MEMORY_LIMIT);
  for (const { context, sessionId, actualElapsedMs } of brews) {
    assert.equal(matchingLiftEvent(full, context), null);
    const previous = await priorLift(user, context);
    assert.equal(previous.sessionId, sessionId);
    assert.deepEqual(liftReference(previous, [{ beanId, brewSessionId: sessionId, rating: 4.5 }]), {
      confirmed: true, dose: context.doseGrams, elapsedMs: actualElapsedMs, rating: 4.5,
    });
    assert.equal(await priorLift(other, context), null);
    assert.equal(await priorLift(user, { ...context, liftSchedule: 'different' }), null);
  }
  await assert.rejects(priorLift(user, { ...brews[0].context, beanId: 'missing' }), { status: 404 });
  await assert.rejects(priorLift(user, { ...brews[0].context, doseGrams: null }), { status: 400 });
  console.log('All four brewers matched before and after rollover. Other accounts and schedules stayed separate.');
} finally {
  await Promise.all([db.recursiveDelete(user), db.recursiveDelete(other)]);
  await deleteApp(app);
}
