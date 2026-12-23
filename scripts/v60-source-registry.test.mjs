import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { V60_SOURCES, V60_TECHNIQUES, validateV60Registry, V60_SOURCE_REGISTRY_VERSION } from '../src/data/v60SourceRegistry.js';
const result = validateV60Registry();
assert.equal(result.valid, true, result.errors.join(', '));
assert.equal(V60_SOURCE_REGISTRY_VERSION, 'v60-hot-sources-v7');
assert.ok(Object.keys(V60_TECHNIQUES).length >= 6);
assert.ok(V60_SOURCES.every((source) => source.evidenceType === 'primary' || (source.evidenceType === 'observed' && source.observedAt)));
const mameya = V60_SOURCES.find((source) => source.id === 'mameya-three-pour-observed-v1');
assert.equal(mameya.evidenceType, 'observed');
// Both Mameya recipe cards say "60ml x3 / 35sec" and both videos show pours
// 35 s apart; the staff's spoken "every 30 seconds" was rounded.
assert.deepEqual(mameya.pourTargets, [{ seconds: 0, grams: 60 }, { seconds: 35, grams: 120 }, { seconds: 70, grams: 180 }]);
assert.equal(mameya.intervalSeconds, 35);
assert.match(mameya.grind, /medium to medium-fine/);
assert.deepEqual(mameya.staffTotals.map((point) => [point.doseGrams, point.waterGrams, point.totalSeconds]), [[12, 180, 90], [20, 300, 100]]);
assert.equal(mameya.doseGrams * mameya.ratio, 180);
assert.equal(mameya.temperatureC, 90);
assert.equal(mameya.fixedTemperature, true);
assert.equal(mameya.assumedFields, undefined, 'no Mameya value is an app guess any more');
assert.match(readFileSync(new URL('../docs/data/mameya-v60-observation-2026-11-27.md', import.meta.url), 'utf8'), /lifts the dripper off/);
const leaves = V60_SOURCES.find((source) => source.id === 'leaves-v60-card-v1');
assert.equal(leaves.evidenceType, 'primary');
// Leaves' own V60 card: 13g to 200g at 92C; 30g, to 130g at 0:30, to 200g
// at 0:45 in the center, at 7.5 / 15 / 10 g/s; brew done in 1:30-2:00.
assert.deepEqual(leaves.pourTargets, [{ seconds: 0, grams: 30, gramsPerSecond: 7.5 }, { seconds: 30, grams: 130, gramsPerSecond: 15 }, { seconds: 45, grams: 200, gramsPerSecond: 10 }]);
assert.equal(leaves.doseGrams, 13);
assert.equal(Math.round(leaves.doseGrams * leaves.ratio), 200);
assert.equal(leaves.temperatureC, 92);
assert.equal(leaves.fixedTemperature, true);
assert.equal(leaves.secondKettleC, undefined, 'the home card uses one kettle');
assert.deepEqual(leaves.guideRangeSeconds, [90, 120]);
assert.equal(leaves.earlyPull, true);
assert.equal(leaves.brewerAdapted, true, 'the card is written for the V60 01');
assert.match(leaves.geometry, /spiral.*center/);
assert.equal(V60_SOURCES.some((source) => source.id === 'leaves-two-kettle-v1'), false, 'the competition routine is retired');
const glitch = V60_SOURCES.find((source) => source.id === 'glitch-card-v1');
// Glitch's card: 15g/240g, 86-92C, 40g / to 140g / to 240g at 0:00 / 0:35 / 1:20, finish 2:20-2:30 at 185-190g.
assert.deepEqual(glitch.pourTargets.map(({ seconds, grams, pourSeconds }) => ({ seconds, grams, pourSeconds })), [{ seconds: 0, grams: 40, pourSeconds: 10 }, { seconds: 35, grams: 140, pourSeconds: 15 }, { seconds: 80, grams: 240, pourSeconds: 15 }]);
// Glitch's own V60 recipe on its web brew guide (read 2026-12-10), verbatim:
// Hario 01, 86-90C, 15.5g, yield 200-210g; 0:00-0:10 60g stir 5 times;
// 0:30-0:40 110g (170g); 1:20-1:30 90g (260g).
const glitchV60 = V60_SOURCES.find((source) => source.id === 'glitch-v60-guide-v1');
assert.deepEqual(glitchV60.pourTargets.map(({ seconds, grams, pourSeconds }) => [seconds, grams, pourSeconds]), [[0, 60, 10], [30, 170, 10], [80, 260, 10]]);
assert.deepEqual([glitchV60.doseGrams, Math.round(glitchV60.doseGrams * glitchV60.ratio), glitchV60.temperatureC], [15.5, 260, 90]);
assert.deepEqual(glitchV60.temperatureRangeC, [86, 90]);
assert.deepEqual(glitchV60.yieldGrams, [200, 210]);
assert.match(glitchV60.agitation, /stir 5 times/);
assert.equal(glitchV60.canonicalUrl, 'https://shop.glitchcoffee.com/pages/brew-guide');
// Mameya's per-bean cards: equal pours, 5 light / 6 dark, 14g/210g, 90C.
for (const [id, count, finish] of [['mameya-card-five-v1', 5, 140], ['mameya-card-six-v1', 6, 180]]) {
  const card = V60_SOURCES.find((source) => source.id === id);
  assert.deepEqual([card.doseGrams, card.doseGrams * card.ratio, card.temperatureC, card.equalPours.count, card.equalPours.bloomRestSeconds, card.equalPours.finishSeconds], [14, 210, 90, count, 30, finish]);
  assert.match(card.inferredCadence, /the app spaces them 25 seconds apart/, `${id} says which timing is the app's`);
}
assert.deepEqual([glitch.doseGrams, glitch.doseGrams * glitch.ratio, glitch.temperatureC], [15, 240, 90]);
assert.deepEqual(glitch.temperatureRangeC, [86, 92]);
assert.deepEqual(glitch.guideRangeSeconds, [140, 150]);
assert.deepEqual(glitch.yieldGrams, [185, 190]);
assert.match(readFileSync(new URL('../docs/data/leaves-pour-over-observation-2026-11-28.md', import.meta.url), 'utf8'), /V60 card/);
assert.deepEqual(V60_SOURCES.find((source) => source.id === 'hoffmann-large-batch-v1').pourTargets, [{ seconds: 45, grams: 300 }, { seconds: 75, grams: 500 }]);
assert.equal(V60_SOURCES.find((source) => source.id === 'hoffmann-large-batch-v1').guideSeconds, 210);
assert.equal(V60_SOURCES.find((source) => source.id === 'hoffmann-one-cup-v1').guideSeconds, 180);
assert.equal(V60_SOURCES.find((source) => source.id === 'hoffmann-one-cup-v1').executableCadence, true);
assert.equal(V60_SOURCES.find((source) => source.id === 'rao-two-stage-v1').temperatureC, 97);
assert.equal(V60_SOURCES.find((source) => source.id === 'heart-continuous-v1').doseGrams, 22);
assert.deepEqual(V60_SOURCES.find((source) => source.id === 'heart-continuous-v1').guideRangeSeconds, [140, 150]);
assert.equal(V60_SOURCES.find((source) => source.id === 'rao-two-stage-v1').grind, null);
assert.deepEqual(V60_SOURCES.find((source) => source.id === 'heart-continuous-v1').bloomRangeGrams, [40, 50]);
assert.deepEqual(V60_SOURCES.find((source) => source.id === 'heart-continuous-v1').pourEndRangeSeconds, [110, 120]);
assert.match(V60_SOURCES.find((source) => source.id === 'heart-continuous-v1').agitation, /vigorous bloom stir.*final stir/i);
const kurasu = V60_SOURCES.find((source) => source.id === 'kurasu-controlled-pulses-v1');
assert.equal(kurasu.supportedV60_02, false);
assert.equal(kurasu.ratio, null);
assert.match(readFileSync(new URL('../docs/data/v60-source-registry.md', import.meta.url), 'utf8'), /hoffmann-one-cup-v1/);
const audit = readFileSync(new URL('../docs/data/v60-source-registry.md', import.meta.url), 'utf8');
for (const source of V60_SOURCES) {
  assert.match(audit, new RegExp('`' + source.id + '`'));
  assert.match(audit, new RegExp(source.canonicalUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(audit, new RegExp(`\\| ${source.status} \\|`));
}
console.log(`v60 source registry passed (${V60_SOURCES.length} sources, ${Object.keys(V60_TECHNIQUES).length} techniques)`);
