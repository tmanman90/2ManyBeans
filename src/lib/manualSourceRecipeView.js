// View-only envelope for rendering an admitted manual source in the ordinary
// recipe sheet. The source projection remains the authority for execution,
// timing, units, and lineage; this module only supplies the fields the shared
// recipe renderer already understands.

import { adaptedDoseBounds } from './ruphus/techniqueOptions.js';
import { glitchBedCue, glitchLiftWindow, manualSourceDisplay } from './manualSourceProjection.js';
import { GLITCH_BED_CUE } from './pourOverCoaching.js';
import { brewRoastBand } from './recipeEvidence.js';
import { pullWindowSeconds } from './brewTimerSteps.js';

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

function quantityLabel(quantity) {
  if (!quantity || !quantity.unit || quantity.value == null) return null;
  const value = quantity.value;
  const rendered = value && typeof value === 'object' && finite(value.min) && finite(value.max)
    ? `${value.min}–${value.max}`
    : value;
  return `${rendered}${quantity.unit}`;
}

function triggerLabel(trigger, clockOrigin) {
  if (!trigger) return null;
  if (trigger.type === 'manual') return 'Begin when ready';
  if (trigger.type === 'condition') return `When observed: ${trigger.condition}`;
  if (trigger.type === 'after') {
    const event = String(trigger.event || '').replace(/:complete$/, '').replace(/[-_]/g, ' ');
    return trigger.seconds === 0
      ? `Immediately after ${event} finishes`
      : `${trigger.seconds}s after ${event} finishes`;
  }
  if (trigger.type === 'elapsed' && finite(trigger.seconds)) {
    const origin = clockOrigin === 'first-water'
      ? 'from the first water'
      : clockOrigin ? `from ${String(clockOrigin).replaceAll('-', ' ')}` : 'on the source clock';
    const minutes = Math.floor(trigger.seconds / 60);
    const seconds = String(trigger.seconds % 60).padStart(2, '0');
    return `At ${minutes}:${seconds} ${origin}`;
  }
  return null;
}

function temperatureLabel(temperature) {
  if (!temperature) return null;
  const value = temperature.value;
  const unit = temperature.unit || 'C';
  if (finite(value)) return `${value}°${unit}`;
  if (value && finite(value.min) && finite(value.max)) return `${value.min}–${value.max}°${unit}`;
  if (temperature.description) return temperature.description;
  return null;
}

// A kettle setting is advice, not a change to the original card, its
// execution snapshot or its recipe hash. Respect single-temperature edits.
export function sourceTemperatureGuidance(projection, roastLevel) {
  const source = projection?.sourceSnapshot;
  const execution = projection?.sourceExecution || projection;
  const published = source?.temperature;
  const range = published?.value;
  if (source?.admission?.status !== 'ready' || source.mode !== 'hot'
      || !['C', 'F'].includes(published?.unit) || !finite(range?.min) || !finite(range?.max)
      || range.min >= range.max || execution.stages?.some(s => s.temperature != null || s.temperatureC != null)) return null;
  const current = projection.temperature || execution.temperature || published;
  if (finite(current.value)) return { setting: temperatureLabel(current), publishedRange: temperatureLabel(published), recommended: false };
  if (current.unit !== published.unit || current.value?.min !== range.min || current.value?.max !== range.max) return null;
  // Use the upper, middle or lower part of the published range. Glitch's
  // card is for light roasts, so an unclassified Glitch starts at 90°C too.
  const roast = brewRoastBand(roastLevel) || (source.id?.startsWith('glitch-origami-') ? 'light' : 'medium');
  const fraction = roast === 'light' ? 2 / 3 : roast === 'dark' ? 1 / 3 : 1 / 2;
  const target = Math.round(range.min + (range.max - range.min) * fraction);
  const value = Math.max(range.min, Math.min(range.max, target));
  return { setting: temperatureLabel({ value, unit: published.unit }), publishedRange: temperatureLabel(published), recommended: true };
}

function sourceDoseBounds(projection) {
  const source = projection?.sourceSnapshot || projection?.sourceExecution || {};
  const sourceDose = finite(source.coffeeGrams) ? source.coffeeGrams : null;
  const adapted = adaptedDoseBounds(projection?.sourceSnapshot);
  if (!adapted || sourceDose == null) return sourceDose == null ? null : [sourceDose, sourceDose];
  const outside = sourceDose < adapted[0] || sourceDose > adapted[1];
  const currentDose = finite(projection?.coffeeGrams) ? projection.coffeeGrams : sourceDose;
  const within = currentDose >= adapted[0] && currentDose <= adapted[1];
  return outside && !within ? [sourceDose, sourceDose] : adapted;
}

function finishRange(projection) {
  const finish = glitchLiftWindow(projection) || projection?.finish;
  if (!finite(finish?.minSeconds) || !finite(finish?.maxSeconds)) return null;
  return [finish.minSeconds, finish.maxSeconds];
}

function finishLabel(projection, range) {
  if (projection.sourceExecution?.drainCue) return projection.sourceExecution.drainCue.instruction;
  if (!range) return null;
  const [min, max] = range;
  const clockOrigin = projection?.clock?.origin;
  const format = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  if (glitchBedCue(projection)) return `${GLITCH_BED_CUE} Usually around ${format(min)}–${format(max)}.`;
  if (glitchLiftWindow(projection)) return `Lift at ${format(min)}–${format(max)} while a shallow pool still covers the grounds.`;
  const target = min === max ? format(min) : `${format(min)}–${format(max)}`;
  const origin = clockOrigin === 'first-water' ? 'from first water' : clockOrigin ? `from ${String(clockOrigin).replaceAll('-', ' ')}` : 'on the source clock';
  // A pull on the clock (Glitch lifts the dripper, Mameya lifts the SD1's
  // paper out) ends on time, before the bed drains.
  if (projection?.finish?.cue === 'clock') {
    return projection?.equipment?.brewer === 'sd1'
      ? `Lift the paper filter out at ${target} ${origin}, even if coffee is still in it.`
      : `Lift the dripper off at ${target} ${origin}, even if coffee is still on the bed.`;
  }
  if (projection.sourceSnapshot?.guideNote) return `Aim for a natural drain around ${target} ${origin}. The timer is a guide.`;
  return `Source finish target: around ${target} ${origin}. Confirm the bed has drained; this is not an automatic stop.`;
}

function scaledReasoning(projection) {
  if (projection.sourceSnapshot?.timedAtSourceDoseOnly) return null; // guideNote says it
  const longerPours = (projection.adaptation?.changes || []).some((change) => /\.durationSeconds$/.test(change?.path || '') && change.value > change.original);
  if (glitchBedCue(projection)) return `This ${projection.coffeeGrams}g adaptation can drain quickly. Let the water level decide when to lift. The time is a guide.`;
  if (glitchLiftWindow(projection)) return `This ${projection.coffeeGrams}g adaptation can drain quickly. Lift while a shallow pool still covers the grounds.`;
  if (projection.sourceId?.startsWith('leaves-pinn-wave-')) return 'Keep the middle pour quick and finish in the center. Lift at the time shown, even if water remains.';
  if (projection.sourceId === 'japan-switch-03-hybrid') return 'Let the water fall to the grounds before closing. If the bed is still flooded, wait and shift the release by the same delay.';
  const pours = longerPours
    ? 'keeping the original pour pattern and pour speed, so the bigger pours run a few seconds longer'
    : 'keeping the original pour pattern and timing';
  const end = projection.finish?.cue === 'clock'
    ? 'Lift on the clock at the finish time shown, even if coffee is still on the bed.'
    : 'Treat the timing as a guide and finish when the coffee has drained.';
  return `Scaled to your dose, ${pours}. ${end}`;
}

export function manualSourceRecipeView(recipe, { dose = null, roastLevel = null } = {}) {
  const projection = recipe?.sourceProjection;
  if (!projection) return recipe || null;
  const execution = projection.sourceExecution || projection;
  const display = manualSourceDisplay(projection);
  const source = projection.sourceSnapshot || execution;
  const sourceConfiguration = projection.sourceConfiguration || projection.equipment || source.equipment || {};
  const displayedDose = finite(dose) ? dose : (finite(recipe.coffeeGrams) ? recipe.coffeeGrams : projection.coffeeGrams ?? source.coffeeGrams);
  const water = display.water || projection.water || null;
  const sourceStages = display.stages || [];
  const steps = sourceStages.map((stage) => {
    const waterLabel = quantityLabel(stage.water);
    const timingLabel = triggerLabel(stage.trigger, projection.clock?.origin);
    const action = stage.label || (waterLabel ? `Add water to ${waterLabel}` : 'Continue the source method');
    return {
      ...stage,
      name: ({ pour: 'Pour', valve: 'Valve', finish: 'Finish', agitate: 'Action', press: 'Press', dilute: 'Dilute' }[stage.kind] || 'Source step'),
      action,
      time: timingLabel || 'When ready',
      ...(finite(stage.trigger?.seconds) ? { timeSeconds: stage.trigger.seconds } : {}),
      ...(stage.water && finite(stage.water.value) ? { waterTotal: stage.water.value, waterUnit: stage.water.unit } : {}),
      sourceTimingLabel: timingLabel,
      sourceQuantityLabel: waterLabel,
    };
  });
  const sourceLineage = {
    ...(projection.sourceLineage || {}),
    ...(recipe.sourceLineage || {}),
    ...(projection.adaptation?.disclosure && !recipe.sourceLineage?.adaptation
      ? { adaptation: projection.adaptation.disclosure }
      : {}),
  };
  const sourceAuthor = source.author || sourceLineage.author || null;
  const sourceWaterLabel = quantityLabel(water);
  const sourceIceValue = execution.water?.iceGrams ?? source.water?.iceGrams;
  const sourceIceLabel = finite(sourceIceValue) ? `${sourceIceValue}g` : null;
  // A general finish estimate can start before the actual lift instruction.
  // Use the same clock as the timer without changing the source record.
  const range = pullWindowSeconds(recipe) || finishRange(projection);
  const prepSteps = (projection.preparation || execution.preparation || []).map((step) => ({ action: typeof step === 'string' ? step : step.action }));
  const postBrewSteps = (projection.aftercare || execution.aftercare || []).map((step) => ({ action: typeof step === 'string' ? step : step.action }));
  const guidance = sourceTemperatureGuidance(projection, roastLevel);
  const sourceGrind = recipe.grindSize || projection.grind || source.grind || null;

  return {
    ...recipe,
    // The projection is deliberately carried through unchanged: shared timer
    // execution and timing persistence read it as the source authority.
    sourceProjection: projection,
    sourceLineage,
    device: recipe.device || sourceConfiguration.device || (sourceConfiguration.brewer === 'switch' ? 'v60' : sourceConfiguration.brewer),
    variant: recipe.variant || (sourceConfiguration.variant || (sourceConfiguration.brewer === 'switch' ? 'switch' : undefined)),
    v60Size: recipe.v60Size || (sourceConfiguration.size && sourceConfiguration.device === 'v60' ? sourceConfiguration.size : undefined),
    title: recipe.title || source.title || 'Source recipe',
    mode: recipe.mode || projection.mode || source.mode || 'hot',
    isIced: recipe.isIced === true || projection.mode === 'iced' || source.mode === 'iced',
    techniqueLabel: recipe.techniqueLabel || source.title || 'Source-backed method',
    sourceAuthor,
    sourceWater: water,
    sourceWaterLabel,
    sourceIceLabel,
    coffeeGrams: displayedDose,
    waterGrams: water?.unit === 'g' && finite(water.value) ? water.value : undefined,
    waterMilliliters: water?.unit === 'mL' && finite(water.value) ? water.value : undefined,
    ratio: water?.unit === 'g' && finite(water.value) && finite(displayedDose) ? `1:${Number((water.value / displayedDose).toFixed(1))}` : null,
    waterTemp: undefined,
    sourceTemperatureLabel: guidance?.setting || temperatureLabel(projection.temperature || execution.temperature || source.temperature),
    sourceTemperatureRange: guidance?.publishedRange,
    sourceTemperatureRecommended: guidance?.recommended,
    grindSize: sourceGrind,
    prepSteps,
    steps,
    postBrewSteps,
    guideRangeSeconds: range && range[0] !== range[1] ? range : undefined,
    totalBrewTimeSeconds: range ? range[1] : undefined,
    totalBrewTime: undefined,
    sourceFinishLabel: finishLabel(projection, range),
    timerReady: projection.timerReady === true && Boolean(projection.sourceExecution),
    sourceDoseBounds: sourceDoseBounds(projection),
    // Source-backed qualitative methods must not inherit candidate copy from
    // a generic recipe envelope.
    candidate: false,
    generationStatus: undefined,
    reasoning: recipe.reasoning || (source.guideNote && [
      source.guideNote,
      execution.waveSchedule && projection.adaptation?.status === 'scaled'
        ? `The app adjusted the pours for ${displayedDose}g.` : null,
      projection.adaptation?.status === 'scaled' && (source.finish?.cue === 'clock' || source.id === 'japan-switch-03-hybrid') ? scaledReasoning(projection) : null,
    ].filter(Boolean).join(' ')) || (projection.adaptation?.disclosure
      ? scaledReasoning(projection)
      : sourceLineage.disclosure || null),
    tips: recipe.tips || execution.drainCue?.guidance || projection.finish?.guidance || null,
    sourceConfiguration,
  };
}

// The brewer a source recipe runs on, in words ("V60 Switch 03", "Suprima SD1").
export function sourceBrewerLabel(projection) {
  const configuration = projection?.sourceConfiguration || projection?.equipment || {};
  const brewer = configuration.device === 'v60' && configuration.variant === 'switch' ? 'V60 Switch'
    : configuration.device === 'sd1' ? 'Suprima SD1'
      : configuration.device || configuration.brewer || 'Source brewer';
  return `${brewer}${configuration.size ? ` ${configuration.size}` : ''}`;
}

export default manualSourceRecipeView;
