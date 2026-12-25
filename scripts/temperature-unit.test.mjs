// Tal (2026-12-25): "it shouldn't say 80c when my profile is set to Fahrenheit".
// Every temperature the app shows follows one unit, saved recipes included.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formatTemperature, temperatureText, temperatureUnit } from '../src/lib/temperatureUnit.js';
import { generateKasuyaSwitch } from '../src/lib/v60SwitchAdapter.js';
import { aidenProfileRows } from '../src/lib/ruphus/aidenProfilePreview.js';

const inRegion = (language, run) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { language }, configurable: true });
  try { return run(); } finally { Object.defineProperty(globalThis, 'navigator', original); }
};

test('the Settings choice wins, and the phone region decides until there is one', () => {
  for (const [language, unit] of [['en-US', 'F'], ['en-GB', 'C'], ['ja-JP', 'C'], ['en', 'C'], [undefined, 'C']]) {
    assert.equal(inRegion(language, () => temperatureUnit({})), unit, language);
    assert.equal(inRegion(language, () => temperatureUnit(null)), unit, language);
  }
  assert.equal(inRegion('en-US', () => temperatureUnit({ temperatureUnit: 'C' })), 'C');
  assert.equal(inRegion('ja-JP', () => temperatureUnit({ temperatureUnit: 'F' })), 'F');
});

test('recipe text reads in the chosen unit', () => {
  for (const [saved, fahrenheit, celsius = saved] of [
    ['Pour to 225g at 80°C in about 7s (10–12 g/s).', 'Pour to 225g at 176°F in about 7s (10–12 g/s).'],
    ['86–92°C', '187–198°F'],
    ['96 → 95.5 → 94°C', '205 → 204 → 201°F'],
    ['Heat to 90 degrees Celsius', 'Heat to 194°F'],
    ['At 1:15, stir at 95 °C; add 250g.', 'At 1:15, stir at 203°F; add 250g.'],
    // Both units saved in one line: keep the wanted one, once.
    ['96–98°C / 205–208°F', '205–208°F', '96–98°C'],
    ['Brew at 93°C (199°F).', 'Brew at 199°F.', 'Brew at 93°C.'],
    ['198°F', '198°F', '92°C'],
    // A change is not a temperature: no 32 is added.
    ['Go 1–2°C hotter', 'Go 2–4°F hotter'],
    ['machine default +2°F', 'machine default +2°F', 'machine default +1°C'],
    ['1:15, 15g, 0:45', '1:15, 15g, 0:45'],
  ]) {
    assert.equal(temperatureText(saved, 'F'), fahrenheit);
    assert.equal(temperatureText(saved, 'C'), celsius);
  }
  assert.equal(temperatureText(undefined, 'F'), undefined);
  assert.equal(formatTemperature(80, 'F'), '176°F');
  assert.equal(formatTemperature(80, 'C'), '80°C');
});

test('no Celsius is left in a Kasuya recipe or an Aiden profile', () => {
  const recipe = generateKasuyaSwitch({}, { dose: 15 });
  const lines = [recipe.tips, recipe.reasoning, ...[...recipe.prepSteps, ...recipe.steps].map((step) => step.action),
    ...aidenProfileRows({ bloomEnabled: true, bloomRatio: 2, bloomDuration: 40, bloomTemperature: 94,
      ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 20, ssPulseTemperatures: [94, 93] }).map(([, value]) => value)];
  assert.ok(lines.some((line) => line.includes('°C')));
  for (const line of lines) assert.doesNotMatch(temperatureText(line, 'F'), /°C/);
});

// Screens that show recipe text or a temperature. A new one belongs here and
// goes through useTemperature.
test('every recipe screen shows temperatures through useTemperature', () => {
  for (const file of [
    'components/BrewTimer.jsx', 'components/HandBrewModal.jsx', 'components/AidenModal.jsx', 'components/EspressoModal.jsx',
    'components/RecipeProvenanceStrip.jsx', 'components/scale/ScalePrebrew.jsx', 'components/chat/RecipeCard.jsx',
    'components/chat/RuphusMessage.jsx', 'components/chat/StreamingBubble.jsx', 'components/chat/artifacts/CurrentRecipeCard.jsx',
    'components/chat/artifacts/RecipeProposalCard.jsx', 'components/chat/artifacts/ActionReceiptCard.jsx', 'hooks/useBrewLiveActivity.js', 'tabs/ChatTab.jsx',
  ]) assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), /useTemperature\(\)/, file);
});
