// Guard: a brewer the app does not recognise must never be sent down the V60
// path, and slot lists come from src/lib/brewSlots.js. Before the registry,
// eleven places turned an unknown brewer into V60 with "|| 'v60'" or a final
// ": 'v60'" ternary (found adding the Suprima SD1, 2026-12-10). Every
// remaining fallback below is listed with why it is legitimate; a new one
// fails this test until it is fixed or added here with its reason.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const REGISTRY = 'src/lib/brewSlots.js';

const PATTERNS = Object.freeze([
  ['V60 fallback', /\|\|\s*'v60(?:_hot)?'|\?\?\s*'v60(?:_hot)?'|['")\]]\s*:\s*'v60(?:_hot)?'|:\s*`v60_\$\{|\|\|\s*`v60_/],
  ['slot list outside the registry', /\[\s*'(?:aiden|v60_hot|v60_iced|kalita_hot|kalita_iced|espresso|sd1_hot)'\s*,\s*'(?:aiden|v60_hot|v60_iced|kalita_hot|kalita_iced|espresso|sd1_hot)'/],
]);

const LEGACY_DEVICE = 'a hand-brew recipe saved before recipes named their device is a V60 recipe';
const ALLOWED = Object.freeze([
  ['src/components/HandBrewModal.jsx', "sourceProjection?.sourceConfiguration?.device || 'v60'", 'no recipe and no brewer yet (loading): the pre-device default for labels only'],
  ['src/components/QuickRecipeFlow.jsx', "[handBrewForSave.device || 'v60']", LEGACY_DEVICE],
  ['src/components/QuickRecipeFlow.jsx', "[icedForSave.device || 'v60']", LEGACY_DEVICE],
  ['src/components/QuickRecipeFlow.jsx', "const dev = hotRecipe.device || 'v60'", LEGACY_DEVICE],
  ['src/components/QuickRecipeFlow.jsx', "[icedRecipe.device || 'v60']", LEGACY_DEVICE],
  ['src/hooks/useUserProfile.jsx', "'preferences.brewMethod': 'v60'", "migrates the retired 'handbrew' preference, which was the V60"],
  ['src/hooks/useHandBrew.js', "slotKey: attempt.slotKey || 'v60_hot'", 'attempts written before attempts named their slot were V60 attempts'],
  ['src/hooks/useHandBrew.js', "(legacyRecipe.device || 'v60') === device", LEGACY_DEVICE],
  ['src/hooks/useHandBrew.js', "const dev = handBrewRecipe?.device || 'v60'", `${LEGACY_DEVICE} (non-source dose save; an SD1 recipe is always a source recipe)`],
  ['src/hooks/useHandBrew.js', "${handBrewRecipe?.device || 'v60'}:${newDose}", 'a request fingerprint string, not a route'],
  ['src/lib/flashBrewTransform.js', "if ((hotRecipe?.device || 'v60') === 'v60')", `${LEGACY_DEVICE} (iced flash brew is never offered for the SD1)`],
  ['src/lib/flashBrewTransform.js', "const device = hotRecipe.device || 'v60'", LEGACY_DEVICE],
  ['src/lib/brewTimingMemory.js', "stringOrNull(recipe?.device) || 'v60',\n", LEGACY_DEVICE],
  ['src/lib/brewTimingMemory.js', "stringOrNull(sourceDevice) || stringOrNull(recipe?.device) || 'v60'", `${LEGACY_DEVICE}; SD1 timing is rejected by timingMemoryLearns`],
  ['src/lib/recipeCommands.js', "(bean.handBrewRecipe?.device || 'v60')", LEGACY_DEVICE],
  ['src/lib/recipeCommands.js', "`${device || 'v60'}_iced` : `${device || 'v60'}_hot`", LEGACY_DEVICE],
  ['src/lib/recipeCommands.js', "`${recipe.device || 'v60'}_iced` : `${recipe?.device || 'v60'}_hot`", `${LEGACY_DEVICE}; a dotted slot path (handBrewRecipes.sd1) names its own slot first`],
  ['src/lib/ruphus/methodResolver.js', "valueText.startsWith('iced_') ? 'v60_iced' : 'v60_hot'", 'the user named a Switch, which is a V60'],
  ['src/lib/ruphus/methodResolver.js', "valueText.includes('iced') ? 'v60_iced' : 'v60_hot'", 'the user named a V60'],
  ['src/lib/ruphus/methodResolver.js', "explicitMode(value) === 'iced' ? 'v60_iced' : 'v60_hot'", 'the user named a Switch, which is a V60'],
  ['src/lib/claude.js', 'const VALID_BREW_METHODS = new Set([', 'Settings brewer keys, not slots'],
]);

function sourceFiles(directory) {
  return readdirSync(join(root, directory)).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(join(root, path)).isDirectory()) return sourceFiles(path);
    return /\.(?:js|jsx|mjs)$/.test(name) ? [path] : [];
  });
}

function hits() {
  const found = [];
  for (const file of [...sourceFiles('src'), ...sourceFiles('api')]) {
    if (file === REGISTRY) continue;
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const [kind, pattern] of PATTERNS) if (pattern.test(line)) found.push({ file: relative('.', file), line: index + 1, text: `${line}\n`, kind });
    });
  }
  return found;
}

test('no new V60 fallback or slot list outside the registry', () => {
  const unexplained = hits().filter((hit) => !ALLOWED.some(([file, snippet]) => hit.file === file && hit.text.includes(snippet)));
  assert.deepEqual(unexplained.map((hit) => `${hit.file}:${hit.line} ${hit.kind}: ${hit.text.trim()}`), []);
});

test('every allowlisted fallback still exists (remove entries for code that is gone)', () => {
  const found = hits();
  const stale = ALLOWED.filter(([file, snippet]) => !found.some((hit) => hit.file === file && hit.text.includes(snippet)));
  assert.deepEqual(stale.map(([file, snippet]) => `${file}: ${snippet}`), []);
});

test('the guard catches the misroutes it was written for', () => {
  const [, fallback] = PATTERNS[0];
  const [, slotList] = PATTERNS[1];
  for (const misroute of [
    "const method = slotKey.startsWith('kalita') ? 'kalita' : 'v60';",
    "const mapKey = slotMethod(slotKey) === 'kalita' ? 'kalita' : 'v60';",
    "return { device: recipe.device || 'v60' };",
    "const slot = method ?? 'v60_hot';",
    "const requested = slotKey || (method === 'kalita' ? `kalita_${mode}` : `v60_${mode}`);",
  ]) assert.match(misroute, fallback, misroute);
  assert.match("if (!['v60_hot', 'kalita_hot'].includes(slotKey)) return null;", slotList);
  assert.doesNotMatch("return { device: 'v60', method: 'v60' };", fallback, 'a recipe that is a V60 is not a fallback');
});
