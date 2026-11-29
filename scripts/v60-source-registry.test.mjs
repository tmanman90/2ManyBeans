import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { V60_SOURCES, V60_TECHNIQUES, validateV60Registry, V60_SOURCE_REGISTRY_VERSION } from '../src/data/v60SourceRegistry.js';
const result = validateV60Registry();
assert.equal(result.valid, true, result.errors.join(', '));
assert.equal(V60_SOURCE_REGISTRY_VERSION, 'v60-hot-sources-v4');
assert.ok(Object.keys(V60_TECHNIQUES).length >= 6);
assert.ok(V60_SOURCES.every((source) => source.evidenceType === 'primary' || (source.evidenceType === 'observed' && source.observedAt)));
const mameya = V60_SOURCES.find((source) => source.id === 'mameya-three-pour-observed-v1');
assert.equal(mameya.evidenceType, 'observed');
// Staff timing (pours on a 30 s clock) wins over the ~35 s gaps seen on video,
// where the barista was pouring other guests' brewers in between.
assert.deepEqual(mameya.pourTargets, [{ seconds: 0, grams: 60 }, { seconds: 30, grams: 120 }, { seconds: 60, grams: 180 }]);
assert.deepEqual(mameya.staffTotals.map((point) => [point.doseGrams, point.waterGrams, point.totalSeconds]), [[12, 180, 90], [20, 300, 95]]);
assert.equal(mameya.doseGrams * mameya.ratio, 180);
assert.equal(mameya.temperatureC, 90);
assert.equal(mameya.fixedTemperature, true);
assert.equal(mameya.assumedFields, undefined, 'no Mameya value is an app guess any more');
assert.match(readFileSync(new URL('../docs/data/mameya-v60-observation-2026-11-27.md', import.meta.url), 'utf8'), /lifts the dripper off/);
const leaves = V60_SOURCES.find((source) => source.id === 'leaves-two-kettle-v1');
assert.equal(leaves.evidenceType, 'primary');
// Leaves' routine as shown in Acaia's video: 35g + 65g at 95C, 80g at 78C.
assert.deepEqual(leaves.pourTargets, [{ seconds: 0, grams: 35 }, { seconds: 25, grams: 100 }, { seconds: 45, grams: 180 }]);
assert.equal(leaves.doseGrams, 13);
assert.equal(Math.round(leaves.doseGrams * leaves.ratio), 180);
assert.equal(leaves.temperatureC, 95);
assert.equal(leaves.secondKettleC, 78);
assert.equal(leaves.fixedTemperature, true);
assert.equal(leaves.brewerAdapted, true, 'Leaves brews on the Origami Pinn, not a V60');
assert.match(leaves.geometry, /small circles/);
assert.match(readFileSync(new URL('../docs/data/leaves-pour-over-observation-2026-11-28.md', import.meta.url), 'utf8'), /That was wrong/);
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
