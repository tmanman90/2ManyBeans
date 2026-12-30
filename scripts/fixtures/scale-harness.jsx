// Brew timer with the fake scale (served with VITE_FAKE_SCALE=1) for
// scripts/verify-scale-ui.mjs. A Kalita 185 recipe, 20 g, with one earlier
// scale brew of the bean so the summary draws the dotted reference line.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
// The app's own fonts and box sizing, so text wraps where it does on a phone.
import '../../src/styles/global.css';
import { BrewTimer } from '../../src/components/BrewTimer.jsx';
import { HandBrewModal } from '../../src/components/HandBrewModal.jsx';
import { UserPreferencesContext } from '../../src/contexts/UserPreferencesContext.js';
import { AuthContext } from '../../src/contexts/AuthContext.jsx';
import { generateV60HotWithFallback } from '../../src/lib/v60Generation.js';
import { generateV60RecipeForTechnique } from '../../src/lib/v60Adapter.js';
import { generateKalitaRecipe } from '../../src/lib/kalitaAdapter.js';
import { generateManualSourceTechniqueOption } from '../../src/lib/ruphus/techniqueOptions.js';
import { buildTimingEvent, timingContextFromRecipe } from '../../src/lib/brewTimingMemory.js';
import { buildTimerSteps } from '../../src/lib/brewTimerSteps.js';
import { liftSchedule } from '../../src/lib/brewJournal.js';
import { readBrewTimerSession } from '../../src/lib/brewTimerSession.js';

const params = new URLSearchParams(location.search);
const recipe = params.has('kasuya')
  ? generateV60HotWithFallback({ configuration: { variant: 'switch', dose: Number(params.get('kasuya')) || 20 } }).recipe
  : params.has('glitchV60') || params.has('mameyaV60')
  ? generateV60RecipeForTechnique(params.has('glitchV60') ? 'glitch-v60-guide' : 'mameya-three-pour', {}, { dose: Number(params.get('glitchV60') || params.get('mameyaV60')) || 20 })
  : params.has('leaves20')
  ? generateV60RecipeForTechnique('leaves-v60-card', {}, { dose: 20, grinder: 'fellow-ode-gen2' })
  : params.has('leavesWave')
  ? generateManualSourceTechniqueOption('leaves-pinn-wave-185-guide', {}, {
    device: 'kalita', size: '185', mode: 'hot', dose: 20, grinder: 'fellow-ode-gen2',
  }).recipe
  : params.has('glitchCard')
  ? generateV60RecipeForTechnique('glitch-card', {}, { dose: Number(params.get('glitchCard')) || 12 })
  : params.has('sd1')
  ? generateManualSourceTechniqueOption('mameya-sd1-kakeru-10', {}, { device: 'sd1', mode: 'hot', dose: 10 }).recipe
  : params.has('openBloom')
  ? generateManualSourceTechniqueOption('kasuya-switch-open-bloom-15', {}, {
    device: 'v60', variant: 'switch', dose: Number(params.get('openBloom')), grinder: 'fellow-ode-gen2',
  }).recipe
  : params.has('glitch20')
  ? generateManualSourceTechniqueOption('glitch-origami-wave-185-guide', {}, {
    device: 'kalita', size: '185', mode: 'hot', dose: 20, grinder: 'fellow-ode-gen2',
  }).recipe
  : params.has('waveLesson')
  ? generateManualSourceTechniqueOption('mameya-wave-155-six-pour-guide', {}, {
    device: 'kalita', size: '155', mode: 'hot', dose: 12.5, grinder: 'fellow-ode-gen2',
  }).recipe
  : params.has('glitch12') || params.has('glitch15')
  ? generateManualSourceTechniqueOption('glitch-origami-wave-155-2026', {}, {
    device: 'kalita', size: '155', mode: 'hot', dose: params.has('glitch15') ? 15 : 12, grinder: 'fellow-ode-gen2',
  }).recipe
  : generateKalitaRecipe({}, { size: '185', dose: Number(params.get('dose')) || 20, grinder: 'fellow-ode-gen2' });
// Simulate a 28s or 5s final pour while keeping the planned 9s step.
if (params.has('finalRate')) recipe.steps.find(step => step.name === 'Close and pour').gramsPerSecond = Number(params.get('finalRate'));
// Finish a V60 recipe's last pour faster or slower than planned.
if (params.has('lastRate')) recipe.steps[2].gramsPerSecond = Number(params.get('lastRate'));
// A slow third pour runs into the kettle countdown, so the fake scale's last
// pour, which keeps the recipe's clock, starts before that countdown ends.
if (params.has('thirdRate')) recipe.steps.find(step => step.name === 'Pour 3').gramsPerSecond = Number(params.get('thirdRate'));
const earlierCurve = Array.from({ length: 200 }, (_, second) => Math.min(318, second < 12 ? second * 5 : second < 40 ? 60 : second < 58 ? 60 + (second - 40) * 4.6 : second < 90 ? 144 : 144 + (second - 90) * 5));
const bean = {
  id: 'fixture-kenya',
  name: params.has('leaves20') || params.has('leavesWave') ? 'Mexico La Joya' : 'Kenya AA, washed',
  handBrewTimingMemory: [{
    sessionId: 'earlier', beanId: 'fixture-kenya', device: 'kalita', mode: 'hot', createdAt: 1000,
    scaleSummary: { protocol: 'fake', firstWaterAtMs: 1000, curve: earlierCurve, perStep: [], finalWaterG: 318 },
  }],
};

const tastings = [{ beanId: bean.id, brewSessionId: 'another-cup', rating: 2 }];
if (params.has('prior')) {
  const context = timingContextFromRecipe({ beanId: bean.id, recipe });
  const actualElapsedMs = context.device === 'v60' && context.v60Variant === 'classic' ? 110000 : context.targetMs - 5000;
  bean.handBrewTimingMemory.push(buildTimingEvent({
    ...context, sessionId: 'previous', createdAt: 1000, actualElapsedMs, completionKind: 'userFinished',
    sourceEvents: { 'first-water': 0, 'extraction:complete': actualElapsedMs },
    ...(params.get('prior') === 'legacy' ? {} : { liftSchedule: liftSchedule(buildTimerSteps(recipe)), liftConfirmed: true }),
  }));
  if (params.get('prior') === 'rated') tastings.push({ beanId: bean.id, brewSessionId: 'previous', rating: 4.5 });
}
const restoredSession = params.has('restore') ? readBrewTimerSession('demo') : null;

function Harness() {
  const [open, setOpen] = useState(true);
  window.__saved = window.__saved || [];
  if (params.has('preview')) return (
    <HandBrewModal open={open} onClose={() => setOpen(false)} recipe={recipe} bean={bean}
      deviceKey={recipe.device} userCoffeeGrams={recipe.coffeeGrams} tastings={tastings} />
  );
  return (
    <>
      <button id="reopen" onClick={() => setOpen(true)}>Reopen</button>
      <BrewTimer
        open={open}
        recipe={recipe}
        bean={bean}
        tastings={tastings}
        restoredSession={restoredSession}
        onClose={() => setOpen(false)}
        onStartTasting={() => setOpen(false)}
        onSaveTimingEvent={async (event) => { window.__saved.push(event); return { status: 'saved' }; }}
      />
    </>
  );
}

createRoot(document.getElementById('root')).render(
  <AuthContext.Provider value={{ user: null }}>
    <UserPreferencesContext.Provider value={{ preferences: { temperatureUnit: params.get('unit') } }}>
      <Harness />
    </UserPreferencesContext.Provider>
  </AuthContext.Provider>,
);
