// Hand brew recipe modal — step-by-step pour-over guide with editorial warm aesthetic
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { C, fonts, type, shadows, radius } from '../styles/theme';
import { m } from '../lib/motion';
import { fadeUp, spring } from '../lib/motion';
import { Modal } from './Modal';
import { Btn } from './Btn';
import { GrindEditor } from './GrindEditor';
import { brewerName, liftReference, recipeWithGrind, timerHistoryContext } from '../lib/brewJournal';
import { useBrewMemory } from '../hooks/useBrewMemory';
import { BrewTimer } from './BrewTimer';
import { shopForWaveSource, waveSourceForShop } from '../data/waveSchedules.js';
import { isLightRoast } from '../lib/recipeEvidence.js';
import { DoseStepperCard } from './DoseStepperCard';
import { Coffee, Droplets, Thermometer, RefreshCw, Play, Scale, Snowflake, ArrowLeft, Pencil } from 'lucide-react';
import { usePreferences } from '../hooks/useUserProfile';
import { useTemperature } from '../hooks/useTemperature.js';
import { useMessageInView } from '../hooks/useMessageInView.js';
import { GRINDER_LABELS } from '../lib/brewMethods';
import { timerRecipeForMode } from '../lib/brewTimerRecipe';
import { transformToFlashBrew } from '../lib/flashBrewTransform';
import { isDeterministicV60Hot } from '../lib/v60Generation';
import { kalitaDrainedBy, kalitaFinishEstimated } from '../lib/kalitaAdapter';
import { estimatedFinishFrom, mameyaHomeVariation, usesShopDoseSchedule } from '../lib/v60Adapter';
import { isDeterministicKalitaHot } from '../lib/kalitaIcedAdapter';
import { kalitaDoseBounds } from '../data/kalitaConfiguration';
import { KASUYA_HYBRID, KASUYA_OPEN_BLOOM } from '../lib/v60SwitchAdapter';
import { V60_DOSE_BOUNDS } from '../data/v60Configuration';
import { V60_SWITCH_DOSE_BOUNDS } from '../data/v60SwitchConfiguration';
import { formatCompletedTime, formatTimingMs, selectTimingMemory, timingContextFromRecipe } from '../lib/brewTimingMemory';
import { buildTimerSteps, drainsUntilDone, liftsOnBed, normalizeRecipePhases, pullWindowSeconds } from '../lib/brewTimerSteps';
import { RecipeProvenanceStrip } from './RecipeProvenanceStrip';
import { buildRecipeLaunchContext, handBrewQuestion, handBrewRevisionReady } from '../lib/ruphus/launch.js';
import { adaptedDoseBounds } from '../lib/ruphus/techniqueOptions.js';
import { manualSourceDisplay, manualSourceGrindGuidance } from '../lib/manualSourceProjection.js';
import { manualSourceRecipeView, sourceBrewerLabel } from '../lib/manualSourceRecipeView.js';
import { currentPourOverTips, smallDoseTip, waveGrindAdvice } from '../lib/pourOverCoaching.js';
import { slotForRecipe } from '../lib/brewSlots.js';

const ICE_RULE       = C.frostBorder;
const ICE_PAPER_GRAD = `linear-gradient(160deg, ${C.frostBg} 0%, ${C.frostSoft} 100%)`;
const ICE_TILE_BG    = C.frostSoft;
const sourcePrimaryButtonStyle = {
  width: '100%',
  minHeight: 52,
  padding: '16px 20px',
  borderRadius: radius.md,
  background: `linear-gradient(160deg, #C4844A 0%, ${C.accent} 100%)`,
  color: '#FFF8F0',
  border: `1px solid ${C.accent}`,
  fontSize: 16,
  fontWeight: 700,
  fontFamily: fonts.body,
  cursor: 'pointer',
  boxShadow: `${shadows.button}, 0 4px 14px rgba(168,106,56,0.22)`,
  WebkitTapHighlightColor: 'transparent',
};

// ── Eyebrow label ─────────────────────────────────────────────────────────────
const SectionLabel = ({ children, style }) => (
  <div style={{ ...type.label, color: C.textMuted, ...style }}>{children}</div>
);

const SmallDoseTip = ({ recipe }) => {
  const tip = smallDoseTip(recipe);
  return tip && <div role="note" style={{ ...type.body, color: C.text, marginTop: 8, lineHeight: 1.45 }}>{tip}</div>;
};

const TimingMemoryHint = ({ memory, tastings }) => {
  if (!memory?.event) return null;
  const event = memory.event;
  const previous = liftReference(event, tastings);
  return (
    <div role="note" aria-label="Prior brew" style={{ background: C.amberBg, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${C.accentLight}` }}>
      <SectionLabel style={{ color: C.accent, marginBottom: 5 }}>Prior brew · {brewerName(event)} · {previous.dose} g</SectionLabel>
      <div style={{ ...type.body, color: C.text, lineHeight: 1.5 }}>
        {previous.confirmed ? 'Lifted' : 'Finished'} at <strong>{formatCompletedTime(previous.elapsedMs)}</strong>
        {previous.rating != null && <strong> · {previous.rating}/5</strong>}
      </div>
      {memory.range && (
        <div style={{ ...type.caption, color: C.textMuted, marginTop: 5 }}>
          Your last {memory.range.sampleCount} comparable brews took {formatTimingMs(memory.range.minMs)}–{formatTimingMs(memory.range.maxMs)} (median {formatTimingMs(memory.range.medianMs)}).
        </div>
      )}
    </div>
  );
};

const sourceStageQuantity = (stage) => {
  if (stage?.water?.value != null && stage?.water?.unit) {
    const value = stage.water.value;
    const rendered = value && typeof value === 'object' && Number.isFinite(value.min) && Number.isFinite(value.max)
      ? `${value.min}–${value.max}`
      : value;
    return `${rendered}${stage.water.unit}`;
  }
  if (stage?.waterToGrams != null) return `${stage.waterToGrams}g`;
  if (stage?.waterToMilliliters != null) return `${stage.waterToMilliliters}mL`;
  return null;
};

const sourceTriggerLabel = (stage, projection) => {
  const trigger = stage?.trigger;
  if (!trigger) return null;
  if (trigger.type === 'manual') return 'Begin when ready';
  if (trigger.type === 'condition') return `When observed: ${trigger.condition}`;
  if (trigger.type === 'after') {
    const event = String(trigger.event || '').replace(/:complete$/, '').replace(/[-_]/g, ' ');
    return trigger.seconds === 0
      ? `Immediately after ${event} finishes`
      : `${formatTimingMs(trigger.seconds * 1000)} after ${event} finishes`;
  }
  if (trigger.type === 'elapsed') {
    const origin = projection?.clock?.origin;
    const clock = origin === 'after-main-pour'
      ? 'after the main pour finishes'
      : origin === 'after-bloom-pour'
        ? 'after the bloom pour finishes'
        : origin === 'first-water'
          ? 'from the first water'
          : 'source clock';
    return `At ${formatTimingMs(trigger.seconds * 1000)} ${clock}`;
  }
  return null;
};


// Projection field names are useful for source validation but are not user
// language. Keep this presentation-only copy separate from the hashed
// projection/disclosure stored with the recipe.
const readableSourceDisclosure = (value) => String(value || '').replace(/\bsourceSnapshot\b/g, 'the original source wording');

const sourceFinishGuidance = (finish, clockOrigin, brewer) => {
  if (!Number.isFinite(finish?.minSeconds) || !Number.isFinite(finish?.maxSeconds)) return null;
  const target = formatTimingMs(finish.minSeconds * 1000);
  const range = finish.maxSeconds === finish.minSeconds
    ? target
    : `${target}–${formatTimingMs(finish.maxSeconds * 1000)}`;
  const origin = clockOrigin === 'first-water' ? 'from first water' : clockOrigin ? `from ${clockOrigin.replaceAll('-', ' ')}` : 'on the source clock';
  // Glitch lifts the dripper and Mameya lifts the SD1's paper out on the
  // clock, while coffee is still on the bed; waiting for the drawdown would
  // brew a different cup.
  if (finish.cue === 'clock') return brewer === 'sd1'
    ? `Lift the paper filter out at ${range} ${origin}, even if coffee is still in it.`
    : `Lift the dripper off at ${range} ${origin}, even if coffee is still on the bed.`;
  return `Finish the drawdown around ${range} ${origin}. Confirm the bed has drained; this is a source target, not an automatic stop.`;
};

const SourceProjectionPreview = ({ projection, grinderKey, grinderName, preferences, onStart, onCoffeeGramsChange, onPreviewSave, disabled, previewPending, previewError, previewDoseError, previewStale, previewMode, error, onClose, attemptId, extraFooter }) => {
  const { text } = useTemperature();
  const errorRef = useMessageInView(error);
  const source = projection?.sourceSnapshot || projection?.sourceExecution || {};
  const display = manualSourceDisplay(projection);
  const stages = display.stages?.length
    ? display.stages
    : Array.isArray(projection?.stages) ? projection.stages : [];
  const displayWater = display.water || projection?.water;
  const water = displayWater?.value == null ? null : `${displayWater.value}${displayWater.unit}`;
  const ready = projection?.timerReady === true && Boolean(projection?.sourceExecution);
  const sourceDose = Number.isFinite(source?.coffeeGrams) ? source.coffeeGrams : null;
  const dose = Number.isFinite(projection?.coffeeGrams) ? projection.coffeeGrams : sourceDose;
  const adaptedBounds = adaptedDoseBounds(projection?.sourceSnapshot);
  const originalOutsideAdaptation = sourceDose != null && adaptedBounds
    && (sourceDose < adaptedBounds[0] || sourceDose > adaptedBounds[1]);
  const currentDoseWithinAdaptation = dose != null && adaptedBounds
    && dose >= adaptedBounds[0] && dose <= adaptedBounds[1];
  const doseBounds = adaptedBounds
    ? (originalOutsideAdaptation && !currentDoseWithinAdaptation ? [sourceDose, sourceDose] : adaptedBounds)
    : sourceDose == null ? null : [sourceDose, sourceDose];
  const doseChange = (nextDose) => {
    if (previewPending || previewStale || !Number.isFinite(nextDose)) return;
    if (sourceDose != null && nextDose !== sourceDose && adaptedBounds
      && (nextDose < adaptedBounds[0] || nextDose > adaptedBounds[1])) return;
    onCoffeeGramsChange?.(nextDose);
  };
  const grind = projection?.grind || source?.grind;
  const nativeGrind = grind?.native;
  const nativeGrindLabel = nativeGrind && typeof nativeGrind === 'object'
    ? [nativeGrind.grinder, nativeGrind.setting, nativeGrind.generation].filter(Boolean).join(': ')
    : typeof nativeGrind === 'string' ? nativeGrind : null;
  const grindGuidance = manualSourceGrindGuidance(grind, { ...preferences, grinder: grinderKey, grinderCustomName: grinderName });
  const grindLabel = grindGuidance.displayMode === 'setting' && grindGuidance.setting
    ? `${grindGuidance.grinderName || grinderName}: ${grindGuidance.setting}`
    : grindGuidance.displayMode === 'microns' && Number.isFinite(grindGuidance.sourceMicrons)
      ? `~${grindGuidance.sourceMicrons}µm`
      : grindGuidance.sourceDescription || (Number.isFinite(grind?.microns) ? `~${grind.microns}µm` : null);
  const sourceMicronLabel = Number.isFinite(grindGuidance.sourceMicrons) ? `Source reference: ~${grindGuidance.sourceMicrons}µm` : null;
  const approximateSettingLabel = grindGuidance.displayMode === 'microns' && grindGuidance.setting
    ? `Approximate ${grindGuidance.grinderName || grinderName} setting: ${grindGuidance.setting}`
    : null;
  const finishGuidance = projection?.sourceExecution?.drainCue?.instruction
    || sourceFinishGuidance(projection?.finish, projection?.clock?.origin, projection?.equipment?.brewer);
  return (
    <m.div {...fadeUp}>
      <div style={{ marginBottom: 16 }}>
        <SectionLabel style={{ marginBottom: 6 }}>Source recipe · {sourceBrewerLabel(projection)}</SectionLabel>
        <div style={{ fontFamily: fonts.heading, fontSize: 24, fontWeight: 600, color: C.text, lineHeight: 1.1 }}>{source.title || 'Source recipe'}</div>
        <div style={{ ...type.caption, color: C.textMuted, marginTop: 5 }}>{source.author || 'Named source'} · {projection?.mode === 'iced' ? 'Iced' : 'Hot'}</div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: water ? '1fr 1fr' : '1fr', gap: 8, marginBottom: 14 }}>
        {!attemptId && dose != null && doseBounds && onCoffeeGramsChange
          ? <DoseStepperCard
            dose={dose}
            referenceDose={projection?.sourceExecution?.referenceDose}
            min={doseBounds[0]}
            max={doseBounds[1]}
            onChange={doseChange}
          />
          : <ParamCard label="Coffee" value={dose == null ? 'Source amount' : `${dose}g`} icon={Coffee} iconColor={C.accent} />}
        {water && <ParamCard label="Water" value={water} icon={Droplets} iconColor={C.blue} />}
      </div>

      {previewMode && previewDoseError && <div role="alert" data-preview-dose-error style={{ ...type.body, color: C.red, background: C.redBg, borderRadius: radius.md, padding: '10px 12px', marginBottom: 14 }}>{previewDoseError}</div>}

      {(grindLabel || nativeGrindLabel) && (
        <div style={{ background: C.amberBg, border: `1px solid ${C.accentLight}`, borderRadius: radius.lg, padding: '12px 14px', marginBottom: 14, boxShadow: shadows.e1 }}>
          <SectionLabel style={{ marginBottom: 5 }}>Grind · {grindGuidance.grinderName || grinderName || 'your grinder'}</SectionLabel>
          {grindLabel && <div style={{ ...type.body, color: C.text, lineHeight: 1.45 }}>{grindLabel}</div>}
          {grindGuidance.approximate && <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>Approximate starting point from the source micron note; adjust by taste.</div>}
          {approximateSettingLabel && <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>{approximateSettingLabel}</div>}
          {!grindGuidance.approximate && grindGuidance.status === 'source-microns-only' && <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>No calibration is available for this grinder, so use the source micron reference without an invented dial setting.</div>}
          {!grindGuidance.approximate && grindGuidance.status === 'qualitative' && <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>The source gives a qualitative grind only; no numeric setting is invented.</div>}
          {sourceMicronLabel && <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>{sourceMicronLabel}</div>}
          {nativeGrindLabel && <div style={{ ...type.caption, color: C.textMuted, marginTop: grindLabel ? 3 : 0 }}>Source setting: {nativeGrindLabel}</div>}
        </div>
      )}

      {projection?.preparation?.length > 0 && (
        <div role="note" style={{ background: C.amberBg, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${C.accentLight}` }}>
          <SectionLabel style={{ color: C.accent, marginBottom: 6 }}>Prepare before the clock</SectionLabel>
          <ol style={{ margin: 0, paddingLeft: 20, color: C.text, lineHeight: 1.5 }}>
            {projection.preparation.map((instruction, index) => <li key={index}>{text(instruction)}</li>)}
          </ol>
        </div>
      )}

      <div style={{ background: C.cream, border: `1px solid ${C.borderLight}`, borderRadius: radius.lg, padding: 14, marginBottom: 14, boxShadow: shadows.e1 }}>
        <SectionLabel style={{ marginBottom: 8 }}>Source schedule</SectionLabel>
        <ol style={{ display: 'grid', gap: 10, margin: 0, paddingLeft: 22, color: C.text }}>
          {stages.map((stage) => (
            <li key={stage.id} style={{ paddingLeft: 2, lineHeight: 1.45 }}>
              <div style={{ fontSize: 14 }}>{text(stage.label)}</div>
              <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>
                {sourceStageQuantity(stage) && <span>{sourceStageQuantity(stage)} · </span>}
                {stage.valve && <span>Valve {stage.valve} · </span>}
                {text(sourceTriggerLabel(stage, projection))}
              </div>
            </li>
          ))}
        </ol>
      </div>

      {finishGuidance && (
        <div role="note" data-source-finish-guidance style={{ ...type.body, color: C.textMuted, background: C.bgDeep, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          {finishGuidance}
        </div>
      )}

      {projection?.temperature && (
        <div style={{ ...type.body, color: C.textMuted, margin: '-2px 4px 12px' }}>
          Water temperature: {text(projection.temperature.value == null ? projection.temperature.description : `${projection.temperature.value}°${projection.temperature.unit}`)}
        </div>
      )}

      {projection?.adaptation?.disclosure && (
        <div role="note" style={{ ...type.caption, color: C.textMuted, background: C.bgDeep, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          {text(readableSourceDisclosure(projection.adaptation.disclosure))}
        </div>
      )}

      {previewMode && previewError && (
        <div role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          {previewError}
          {previewStale && <Btn variant="secondary" onClick={onClose} style={{ width: '100%', justifyContent: 'center', marginTop: 10, minHeight: 44 }} aria-label="Back to chat">Back to chat</Btn>}
        </div>
      )}
      {error && !previewMode && attemptId && (
        <div ref={errorRef} role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          Could not start this brew: {error}
        </div>
      )}

      {!ready && (
        <div role="status" style={{ ...type.body, color: C.textMuted, background: C.bgDeep, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          This source remains readable, but guided execution is unavailable until its timing and configuration are validated.
          {projection?.readiness?.blockers?.length > 0 && <div style={{ ...type.caption, marginTop: 5 }}>Reason: {projection.readiness.blockers.join('; ')}</div>}
        </div>
      )}

      {ready && (
        <m.button
          type="button"
          onClick={onStart}
          disabled={disabled || previewStale}
          aria-label="Start source brew guide"
          whileTap={{ scale: 0.97 }}
          transition={spring.snappy}
          style={{ ...sourcePrimaryButtonStyle, marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: disabled || previewStale ? 0.55 : 1 }}
        >
          <Play size={16} fill="currentColor" aria-hidden="true" /> {previewPending ? 'Preparing…' : (previewMode ? 'Start brew' : 'Start source guide')}
        </m.button>
      )}

      {previewMode && onPreviewSave && (
        <Btn variant="secondary" onClick={onPreviewSave} disabled={previewPending || previewStale || !ready} style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }} aria-label="Save recipe">
          {previewPending ? 'Preparing…' : 'Save recipe'}
        </Btn>
      )}

      {extraFooter}
    </m.div>
  );
};

// ── Parameter tile ─────────────────────────────────────────────────────────────
const ParamCard = ({ label, value, sub, icon: Icon, iconColor }) => (
  <div style={{
    background: C.card,
    borderRadius: radius.md,
    padding: '10px 12px',
    textAlign: 'center',
    border: `1px solid ${C.borderLight}`,
    boxShadow: shadows.e1,
  }}>
    {Icon && <Icon size={14} color={iconColor || C.accent} style={{ marginBottom: 4 }} />}
    <SectionLabel style={{ marginBottom: 4 }}>{label}</SectionLabel>
    <div style={{ fontFamily: fonts.heading, fontSize: 18, fontWeight: 600, color: C.text }}>{value}</div>
    {sub && <div style={{ ...type.caption, color: C.textLight, marginTop: 2 }}>{sub}</div>}
  </div>
);

const KalitaSizeSwitch = ({ value, onChange, disabled }) => {
  const selected = value === '155' ? '155' : '185';
  return (
    <div
      role="group"
      aria-label="Kalita Wave size"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 12px',
        marginBottom: 14,
        background: C.amberBg,
        border: `1px solid ${C.accentLight}`,
        borderRadius: radius.lg,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <SectionLabel style={{ color: C.accentDark }}>Wave size</SectionLabel>
      </div>
      <div
        style={{
          display: 'flex',
          flexShrink: 0,
          padding: 3,
          gap: 2,
          background: C.card,
          border: `1px solid ${C.borderLight}`,
          borderRadius: radius.pill,
          boxShadow: shadows.e1,
        }}
      >
        {['155', '185'].map((size) => {
          const active = selected === size;
          return (
            <m.button
              key={size}
              type="button"
              onClick={() => onChange?.(size)}
              disabled={disabled || active}
              whileTap={disabled || active ? undefined : { scale: 0.94 }}
              transition={spring.snappy}
              aria-pressed={active}
              aria-label={`Use Kalita Wave ${size}`}
              style={{
                minWidth: 52,
                minHeight: 44,
                padding: '0 12px',
                border: 'none',
                borderRadius: radius.pill,
                background: active ? C.accent : 'transparent',
                color: active ? C.cream : C.textMuted,
                fontFamily: fonts.body,
                fontSize: 14,
                fontWeight: 800,
                cursor: disabled || active ? 'default' : 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {size}
            </m.button>
          );
        })}
      </div>
    </div>
  );
};

const V60_VARIANT_LABELS = { classic: 'Classic', switch: 'Switch' };

const V60VariantSwitch = ({ value, onChange, disabled }) => {
  const selected = value === 'switch' ? 'switch' : 'classic';
  return (
    <div
      role="group"
      aria-label="V60 variant"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        padding: '10px 12px',
        marginBottom: 14,
        background: C.amberBg,
        border: `1px solid ${C.accentLight}`,
        borderRadius: radius.lg,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <SectionLabel style={{ color: C.accentDark }}>V60 variant</SectionLabel>
      </div>
      <div
        style={{
          display: 'flex',
          flexShrink: 0,
          padding: 3,
          gap: 2,
          background: C.card,
          border: `1px solid ${C.borderLight}`,
          borderRadius: radius.pill,
          boxShadow: shadows.e1,
        }}
      >
        {['classic', 'switch'].map((variant) => {
          const active = selected === variant;
          return (
            <m.button
              key={variant}
              type="button"
              onClick={() => onChange?.(variant)}
              disabled={disabled || active}
              whileTap={disabled || active ? undefined : { scale: 0.94 }}
              transition={spring.snappy}
              aria-pressed={active}
              aria-label={`Use V60 ${V60_VARIANT_LABELS[variant]}`}
              style={{
                minWidth: 52,
                minHeight: 44,
                padding: '0 12px',
                border: 'none',
                borderRadius: radius.pill,
                background: active ? C.accent : 'transparent',
                color: active ? C.cream : C.textMuted,
                fontFamily: fonts.body,
                fontSize: 14,
                fontWeight: 800,
                cursor: disabled || active ? 'default' : 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {V60_VARIANT_LABELS[variant]}
            </m.button>
          );
        })}
      </div>
    </div>
  );
};

const CHILLING_METHOD_LABELS = {
  'brew-over-ice': 'Brew over ice',
  'chill-after': 'Chill after',
};

const KalitaIcedChillingSwitch = ({ value, recommended, overrideApplied, fallback, onChange, disabled }) => {
  const selected = CHILLING_METHOD_LABELS[value] ? value : 'chill-after';
  const recommendedMethod = CHILLING_METHOD_LABELS[recommended] ? recommended : selected;
  const isOverride = overrideApplied === true;
  return (
    <div
      role="group"
      aria-label="Kalita iced chilling method"
      style={{
        padding: 10,
        marginBottom: 14,
        background: ICE_TILE_BG,
        border: `1px solid ${ICE_RULE}`,
        borderRadius: radius.lg,
      }}
    >
      <SectionLabel style={{ color: C.frost, margin: '0 2px 8px' }}>Chilling method</SectionLabel>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {Object.entries(CHILLING_METHOD_LABELS).map(([method, label]) => {
          const active = selected === method;
          return (
            <m.button
              key={method}
              type="button"
              onClick={() => !active && onChange?.(method)}
              disabled={disabled}
              whileTap={disabled || active ? undefined : { scale: 0.97 }}
              transition={spring.snappy}
              aria-pressed={active}
              aria-label={`${label}${recommendedMethod === method ? ', recommended starting point for this Wave size and dose' : ''}`}
              style={{
                minHeight: 44,
                padding: '8px 10px',
                border: `1px solid ${active ? C.frost : ICE_RULE}`,
                borderRadius: radius.md,
                background: active ? C.frost : C.card,
                color: active ? C.cream : C.textMuted,
                fontFamily: fonts.body,
                fontSize: 14,
                fontWeight: 750,
                cursor: disabled || active ? 'default' : 'pointer',
                opacity: disabled ? 0.65 : 1,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {label}
            </m.button>
          );
        })}
      </div>
      <div aria-live="polite" style={{ ...type.caption, color: C.textMuted, lineHeight: 1.45, margin: '7px 2px 0' }}>
        {fallback && !isOverride
          ? 'Using the conservative fallback for this Wave size and dose.'
          : isOverride
          ? `Recommended for this Wave size and dose: ${CHILLING_METHOD_LABELS[recommendedMethod]}. Your choice uses its complete source-backed recipe.`
          : 'Recommended starting point for this Wave size and dose.'}
      </div>
    </div>
  );
};

const TECHNIQUE_LABELS = {
  hoffmann: 'Hoffmann Classic',
  'kasuya-46': 'Kasuya 4:6',
  'center-pour': 'Center Pour',
  'low-agitation-center': 'Low-Agitation Center Pour',
  'center-to-spiral-pulse': 'Center-to-Spiral Pulse',
  'bloom-led-pulse': 'Bloom-Led Pulse',
  'low-agitation-no-swirl': 'Low-Agitation, No Swirl',
};

const phaseMessages = {
  research: {
    title: 'Researching your bean...',
    subtitle: 'Learning about origin, altitude, and processing details',
  },
  recipe: {
    title: 'Crafting your brew recipe...',
    subtitle: 'Building a custom pour-over tailored to this bean',
  },
};

const renderGuideRange = (recipe) => {
  const range = recipe?.guideRangeSeconds;
  if (Array.isArray(range) && range.length === 2 && range.every(Number.isFinite)) {
    return `${formatTimingMs(range[0] * 1000)}–${formatTimingMs(range[1] * 1000)}`;
  }
  return recipe?.totalBrewTime || null;
};

const GrindDisplay = ({ grindSize, grinderName, preferences, accentColor, onEdit }) => {
  const Tag = onEdit ? 'button' : 'div';
  const hasMicrons = Number.isFinite(grindSize.microns);
  const isMicrons = preferences?.grindSizeDisplay === 'microns' && hasMicrons;
  const primary = isMicrons ? `~${grindSize.microns}µm` : grindSize.setting || (hasMicrons ? `~${grindSize.microns}µm` : 'Source');
  const secondary = isMicrons
    ? (grindSize.setting ? `${grinderName}: ${grindSize.setting}` : null)
    : (hasMicrons ? `~${grindSize.microns}µm` : null);
  return (
    <Tag {...(onEdit ? { type: 'button', onClick: onEdit, 'aria-label': 'Edit grind, ' + primary } : {})}
      style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: 0, minHeight: 44,
        textAlign: 'left', border: 0, background: 'none', cursor: onEdit ? 'pointer' : undefined }}>
      <div style={{
        fontFamily: fonts.heading,
        fontSize: 30,
        fontWeight: 600,
        color: accentColor,
        letterSpacing: '-0.02em',
      }}>{primary}</div>
      <div>
        <div style={{ fontFamily: fonts.body, fontSize: 14, fontWeight: 600, color: C.text }}>{grindSize.description}</div>
        {secondary && <div style={{ ...type.caption, color: C.textMuted, marginTop: 2 }}>{secondary}</div>}
      </div>
      {onEdit && <Pencil size={17} aria-hidden style={{ marginLeft: 'auto', color: C.accentDark, flexShrink: 0 }} />}
    </Tag>
  );
};

// ── Refined step timeline with numbered spine ──────────────────────────────────
const StepTimeline = ({ steps, timelineColor, accentColor, iceAccent, text }) => {
  // Cues in words ("Begin when ready") vary in length. One shared width keeps
  // the instructions lined up; clock times keep their own narrow column.
  const cueWidth = (steps || []).some((step) => String(step.time || '').length > 11) ? 92 : undefined;
  return (
  <div style={{ marginBottom: 14 }}>
    <SectionLabel style={{ marginBottom: 12 }}>Steps</SectionLabel>
    <div style={{ position: 'relative', paddingLeft: 32 }}>
      {/* Vertical spine */}
      <div style={{
        position: 'absolute',
        left: 11,
        top: 10,
        bottom: 6,
        width: 2,
        background: timelineColor,
        borderRadius: 1,
      }} />
      {(steps || []).map((step, i) => {
        const dotColor = step.isIceStep
          ? (iceAccent || C.frost)
          : (i === 0 ? accentColor : C.accentLight);
        return (
          <m.div
            key={i}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...spring.soft, delay: i * 0.04 }}
            style={{
              position: 'relative',
              marginBottom: i < steps.length - 1 ? 18 : 0,
            }}
          >
            {/* Step number dot */}
            <div style={{
              position: 'absolute',
              left: -24,
              top: 2,
              width: 22,
              height: 22,
              borderRadius: '50%',
              background: dotColor,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: `0 0 0 3px ${C.card}`,
            }}>
              <span style={{
                fontFamily: fonts.body,
                fontSize: 10,
                fontWeight: 800,
                color: '#fff',
                lineHeight: 1,
              }}>{i + 1}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              <div style={{
                ...type.caption,
                fontFamily: fonts.body,
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 700,
                color: step.isIceStep ? (iceAccent || C.frost) : accentColor,
                minWidth: 46,
                width: cueWidth,
                flexShrink: 0,
                paddingTop: 3,
              }}>
                {step.time}
              </div>
              <div data-step-body style={{ flex: 1, minWidth: 0 }}>
                {step.name && (
                  <div style={{ ...type.caption, color: C.textMuted, fontWeight: 800, marginBottom: 2 }}>
                    {step.name}
                  </div>
                )}
                <div style={{ ...type.bodyL, color: C.text, lineHeight: 1.4 }}>{text(step.action)}</div>
                {step.waterTotal > 0 && (
                  <div style={{ ...type.caption, color: C.textMuted, marginTop: 3 }}>
                    Total water: {step.waterTotal}{step.waterUnit || 'g'}
                  </div>
                )}
              </div>
            </div>
          </m.div>
        );
      })}
    </div>
  </div>
  );
};

export const HandBrewModal = ({
  open, onClose, recipe, icedRecipe: icedRecipeProp, icedLoading = false, icedError = null, icedUnsupported = false, onRetryIced, onOpenSavedIced, loading, error, errorCount = 0, phase, onRetry, onRetrySave = null, onRegenerate,
  extraFooter, bean, tastings, attemptId = null, revisionId = null, provenanceSource = null, recipeProvenance = null, onStartTasting, onOpenRuphus = null, onDismissAttempt = null,
  userCoffeeGrams, onCoffeeGramsChange, onPersistDose, onSaveGrind,
  deviceKey, onKalitaSizeChange, onV60VariantChange, onKalitaIcedChillingMethodChange, onSaveTimingEvent, onSourceCoffeeGramsChange,
  previewMode: proposalView = false, savedDose = null, previewPending = false, previewError = null, previewDoseError = null, previewStale = false, onPreviewStart, onPreviewSave, onTimerStart, autoStartAttempt = false,
  sourceTimerState = null, onSourceTimerStateChange = null, sourceTimerBinding = null,
}) => {
  const { preferences } = usePreferences();
  const { text, format } = useTemperature();
  // A saved card opened from chat has the same fixed equipment as
  // a proposal, but starts the standard timer without creating a trial.
  const savedView = Number.isFinite(savedDose);
  const previewMode = proposalView || savedView;
  const errorRef = useMessageInView(error, errorCount);
  const icedErrorRef = useMessageInView(icedError);
  // Older saved recipes hold the number as text, such as "93°C".
  const renderTemp = (waterTemp) => format(Number(String(waterTemp.celsius).replace(/[^\d.]/g, '')));
  const grinderKey = preferences?.grinder || 'fellow-ode-gen2';
  const grinderName = GRINDER_LABELS[grinderKey] || preferences?.grinderCustomName || 'Grinder';
  const msg = phaseMessages[phase] || phaseMessages.recipe;
  const [timerOpen, setTimerOpen] = useState(false);
  const [editingGrind, setEditingGrind] = useState(false);
  const [trialGrind, setTrialGrind] = useState(null);
  useEffect(() => {
    if (!open) { setEditingGrind(false); setTrialGrind(null); }
  }, [open]);
  const [homeTiming, setHomeTiming] = useState(false);
  const [icedMode, setIcedMode] = useState(false);
  const [timerRecipeOverride, setTimerRecipeOverride] = useState(null);
  const modalContentRef = useRef(null);
  const autoStartConsumedRef = useRef(false);
  const startRequestRef = useRef(0);
  const sourceProjection = recipe?.sourceProjection || null;
  const sourceExecution = sourceProjection?.sourceExecution || null;
  const waveShop = shopForWaveSource(sourceProjection?.sourceId);

  useEffect(() => {
    startRequestRef.current += 1;
    setTimerOpen(false);
    if (open) {
      setIcedMode(false);
      setTimerRecipeOverride(null);
      if (!autoStartAttempt) autoStartConsumedRef.current = false;
    }
  }, [open, attemptId, autoStartAttempt]);

  const effectiveDose = typeof userCoffeeGrams === 'number' && userCoffeeGrams > 0
    ? userCoffeeGrams
    : recipe?.coffeeGrams;
  const doseUpdating = !attemptId && recipe?.candidate === true && typeof effectiveDose === 'number' && effectiveDose !== recipe.coffeeGrams;

  const scaledRecipe = useMemo(
    () => (sourceProjection ? recipe : (recipe?.candidate && recipe?.doseTimingPolicy === 'generated-dose-v60-v1' && !attemptId
      ? recipe
      : timerRecipeForMode({ recipe, attemptId, effectiveDose }))),
    [recipe, attemptId, effectiveDose, sourceProjection]
  );
  const roastLevel = bean?.roastLevel || bean?.beanResearch?.roastLevel;
  const baseRecipe = useMemo(
    () => sourceProjection
      ? manualSourceRecipeView(recipe, { dose: effectiveDose, roastLevel })
      : normalizeRecipePhases(scaledRecipe),
    [recipe, effectiveDose, scaledRecipe, sourceProjection, roastLevel]
  );
  const homeRecipe = useMemo(() => !previewMode && !attemptId && !doseUpdating && !sourceProjection
    ? mameyaHomeVariation(baseRecipe) : null, [previewMode, attemptId, doseUpdating, sourceProjection, baseRecipe]);
  const usingHome = homeTiming && !!homeRecipe;
  const displayRecipe = usingHome ? homeRecipe : baseRecipe;
  useEffect(() => { setHomeTiming(false); }, [open, bean?.id, effectiveDose, recipe?.technique, attemptId]);
  // Chat and persisted attempts open their exact recipe directly, including
  // iced recipes. They do not enter the optional hot-to-iced browsing flow.
  const directIcedRecipe = displayRecipe?.mode === 'iced' || displayRecipe?.isIced === true;
  const kasuya = displayRecipe?.technique === KASUYA_HYBRID && displayRecipe.waterTemp2;
  const displayRatio = usesShopDoseSchedule(displayRecipe) && typeof displayRecipe.ratio === 'string'
    && displayRecipe.sourceLineage.parameterSources?.ratio === displayRecipe.sourceLineage.sourceIds?.[0]
    ? displayRecipe.ratio.replace(/^1:(\d+\.\d{2,})$/, (_, value) => `1:${Math.round(Number(value) * 10) / 10}`)
    : displayRecipe?.ratio;
  const displayedTechniqueReasoning = useMemo(() => {
    const reasoning = displayRecipe?.reasoning;
    if (!directIcedRecipe || recipe?.device !== 'v60' || typeof reasoning !== 'string') return reasoning;
    // Iced dose previews preserve the source cadence and lineage while their
    // quantities are scaled. Keep the recipe immutable, but do not leave the
    // source's single-cup profile label attached to a displayed larger dose.
    // Recipes saved before the 10g minimum say 12.
    if (displayRecipe.coffeeGrams > 20) {
      return reasoning.replace(/single cup\s+1[02]\s+20 dose/i, 'larger dose (21–30g)');
    }
    return reasoning;
  }, [directIcedRecipe, displayRecipe, recipe?.device]);
  const hotGuideRange = useMemo(() => renderGuideRange(displayRecipe), [displayRecipe]);
  // Glitch, Leaves and Mameya end by lifting the dripper on the clock: show
  // that lift, not a drawdown window (Leaves' window opens 25 s earlier).
  const liftWindowLabel = useMemo(() => {
    const window = displayRecipe?.sourceProjection ? null : pullWindowSeconds(displayRecipe);
    if (!window) return null;
    const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    return window[0] === window[1] ? clock(window[0]) : `${clock(window[0])}–${clock(window[1])}`;
  }, [displayRecipe]);
  const hotTimerSteps = useMemo(() => buildTimerSteps(displayRecipe), [displayRecipe]);
  const timerReady = Boolean(hotTimerSteps);
  const bedLift = liftsOnBed(hotTimerSteps);
  const estimatedFrom = estimatedFinishFrom(displayRecipe);
  const sourceTimerReady = Boolean(sourceProjection?.timerReady === true && sourceExecution);
  const effectiveTimerReady = sourceProjection ? sourceTimerReady : timerReady && !doseUpdating;
  const sourceDoseBounds = displayRecipe?.sourceDoseBounds || null;
  const handleDisplayDoseChange = useCallback((nextDose) => {
    if (sourceProjection && sourceDoseBounds
      && (nextDose < sourceDoseBounds[0] || nextDose > sourceDoseBounds[1])) return;
    if (sourceProjection) {
      // Preview callers may supply the validated source-preview adapter. A
      // saved source has no generic regeneration fallback: preserving its
      // source identity is safer than silently replacing it with a candidate.
      (onSourceCoffeeGramsChange || (previewMode ? onCoffeeGramsChange : null))?.(nextDose);
      return;
    }
    onCoffeeGramsChange?.(nextDose);
  }, [onCoffeeGramsChange, onSourceCoffeeGramsChange, previewMode, sourceDoseBounds, sourceProjection]);
  const displayWaterLabel = displayRecipe?.sourceWaterLabel || (displayRecipe?.waterGrams != null ? `${displayRecipe.waterGrams}g` : null);

  const device = deviceKey || recipe?.device || sourceProjection?.sourceConfiguration?.device || 'v60';
  const mainMode = directIcedRecipe ? 'iced' : 'hot';
  const mainSlot = slotForRecipe({ device, mode: mainMode });
  const mainRecipeReady = !doseUpdating && handBrewRevisionReady(bean, mainSlot, recipe, attemptId);
  const recipeLaunchContext = (mode, displayedRecipe) => {
    const slot = slotForRecipe({ device, mode });
    const ref = attemptId ? revisionId || displayedRecipe?.revisionId
      : bean?.activeRevisionIds?.[slot] || displayedRecipe?.revisionId || (mode === mainMode ? recipeProvenance?.revisionId : null);
    return buildRecipeLaunchContext({ coffeeRef: bean?.id, surface: 'recipe_kalita_v60', slot, ref });
  };
  const askAboutRecipe = (mode, displayedRecipe, ready) => onOpenRuphus && (
    <Btn variant="ghost" disabled={!ready}
      onClick={() => onOpenRuphus(recipeLaunchContext(mode, displayedRecipe), handBrewQuestion(displayedRecipe, device, mode))}
      style={{ width: '100%', justifyContent: 'center', marginBottom: 10, color: C.accentDark, minHeight: 44 }}>
      {ready ? 'Ask Ruphus about this recipe' : onRetrySave ? 'Save this recipe to ask Ruphus' : 'Waiting for this recipe to sync'}
    </Btn>
  );

  const icedRecipe = useMemo(
    () => {
      if (!icedMode) return null;
      // Defense in depth: iced Switch is out of scope. Even if icedMode were
      // somehow entered stale (e.g. a variant flip mid-session), never
      // render an iced recipe for a Switch hot request.
      if (icedUnsupported) return null;
      if (icedRecipeProp?.candidate) return normalizeRecipePhases(icedRecipeProp);
      if (icedRecipeProp?.mode === 'iced' || icedRecipeProp?.isIced) return normalizeRecipePhases(icedRecipeProp);
      if (waveShop || isDeterministicV60Hot(displayRecipe) || isDeterministicKalitaHot(displayRecipe)) return null;
      return displayRecipe ? transformToFlashBrew(displayRecipe, device, effectiveDose) : null;
    },
    [icedMode, icedRecipeProp, displayRecipe, device, effectiveDose, icedUnsupported, waveShop]
  );

  // Hot shop recipes have their own clock. Keep the separate iced recipe
  // available after a resize without converting a hot source to flash brew.
  const waveIced = !!waveShop && !icedRecipeProp?.sourceProjection;
  const savedIcedSource = bean?.handBrewIcedRecipes?.kalita?.sourceProjection;
  useEffect(() => {
    if (open && icedMode && waveIced && !savedIcedSource && !icedRecipeProp && !icedLoading && !icedError) onRetryIced?.();
  }, [open, icedMode, waveIced, savedIcedSource, icedRecipeProp, icedLoading, icedError, onRetryIced]);

  const handleEnterIced = () => {
    setIcedMode(true);
    modalContentRef.current?.closest('[role="dialog"]')?.scrollTo?.({ top: 0 });
  };

  const handleBackToHot = () => {
    setIcedMode(false);
    setTimerRecipeOverride(null);
    modalContentRef.current?.closest('[role="dialog"]')?.scrollTo?.({ top: 0 });
  };

  const [refreshed, setRefreshed] = useState(null);
  const handleRegenerate = async (technique) => {
    setIcedMode(false);
    setHomeTiming(false);
    setRefreshed(null);
    modalContentRef.current?.closest('[role="dialog"]')?.scrollTo?.({ top: 0 });
    const generatedAt = await onRegenerate?.(technique);
    if (generatedAt) setRefreshed(generatedAt);
  };

  const persistIfChanged = useCallback(() => {
    if (previewMode || attemptId) return;
    if (onPersistDose && typeof effectiveDose === 'number') {
      const stored = recipe?.userCoffeeGrams;
      if (effectiveDose !== stored) {
        onPersistDose(effectiveDose);
      }
    }
  }, [attemptId, onPersistDose, effectiveDose, recipe?.userCoffeeGrams, previewMode]);

  const handleClose = useCallback(() => {
    startRequestRef.current += 1;
    persistIfChanged();
    onClose?.();
  }, [persistIfChanged, onClose]);

  const handleStartBrew = useCallback(async () => {
    const requestToken = ++startRequestRef.current;
    if (previewMode && !savedView) {
      await onPreviewStart?.();
      return;
    }
    if (attemptId && onTimerStart && !(await onTimerStart())) return;
    if (!open || requestToken !== startRequestRef.current) return;
    persistIfChanged();
    setTimerOpen(true);
  }, [attemptId, onPreviewStart, onTimerStart, open, persistIfChanged, previewMode, savedView]);

  const handleStartIcedBrew = useCallback(() => {
    setTimerRecipeOverride(icedRecipe);
    setTimerOpen(true);
  }, [icedRecipe]);

  // A deliberate close is a durable dismissal for both the source-backed and
  // generated timer. Keep this separate from tasting, which advances the
  // attempt and must not dismiss its recovery receipt.
  const handleTimerClose = useCallback(() => {
    setTimerOpen(false);
    setTimerRecipeOverride(null);
    onDismissAttempt?.(attemptId);
  }, [attemptId, onDismissAttempt]);

  // Recipe-sheet dismissal is distinct from the programmatic close used when
  // handing the attempt into tasting. Preserve the receipt until the user
  // explicitly closes this sheet, including the source preview's back action.
  const handleDismiss = useCallback(() => {
    handleClose();
    onDismissAttempt?.(attemptId);
  }, [attemptId, handleClose, onDismissAttempt]);

  useEffect(() => {
    // An explicit timer request opens the normal ready screen. Previews
    // still require a confirmed attempt before they can start.
    if (!open || proposalView || previewStale || !autoStartAttempt || autoStartConsumedRef.current
      || (!attemptId && !savedView) || !effectiveTimerReady) return;
    autoStartConsumedRef.current = true;
    handleStartBrew();
  }, [autoStartAttempt, attemptId, effectiveTimerReady, handleStartBrew, open, previewStale, proposalView, savedView]);

  const timerRecipe = icedMode ? (timerRecipeOverride || icedRecipe) : displayRecipe;
  const grindBase = icedMode ? icedRecipe : recipe;
  const oneCup = trialGrind?.recipe && trialGrind.recipe === grindBase ? trialGrind.setting : null;
  const shownGrind = oneCup ? recipeWithGrind(grindBase, oneCup, grinderKey, { forSave: false }).grindSize : null;
  const editGrind = !proposalView && bean?.id && grindBase?.grindSize?.setting != null
    ? () => setEditingGrind(true) : null;
  const icedTimerSteps = useMemo(() => buildTimerSteps(icedRecipe), [icedRecipe]);
  const icedTimerReady = Boolean(icedTimerSteps) && !doseUpdating && icedRecipe.coffeeGrams === effectiveDose;
  const timingContext = useMemo(() => timerHistoryContext(bean?.id, displayRecipe, attemptId),
    [bean?.id, displayRecipe, attemptId]);
  const timingMemory = useBrewMemory(bean?.handBrewTimingMemory, open && !icedMode && !doseUpdating ? timingContext : null);
  const icedTimingContext = useMemo(
    () => timingContextFromRecipe({ beanId: bean?.id, recipe: icedRecipe, mode: 'iced' }),
    [bean?.id, icedRecipe]
  );
  const icedTimingMemory = useMemo(
    () => selectTimingMemory(bean?.handBrewTimingMemory, icedTimingContext),
    [bean?.handBrewTimingMemory, icedTimingContext]
  );

  return (
    <>
    <Modal
      open={open && !timerOpen}
      onClose={handleDismiss}
      title={icedMode ? (icedRecipe?.icedModeLabel || (device === 'kalita' ? 'Iced Kalita' : 'Iced Flash Brew')) : 'Hand Brew Recipe'}
    >
      {/* Loading state */}
      {loading && !recipe && (
        <m.div {...fadeUp} style={{ textAlign: 'center', padding: '40px 0' }}>
          <Coffee size={32} color={C.accent} style={{ marginBottom: 14, animation: 'pulse 1.5s ease-in-out infinite' }} />
          <div style={{ fontFamily: fonts.heading, fontSize: 17, fontWeight: 600, color: C.text, marginBottom: 4 }}>{msg.title}</div>
          <div style={{ ...type.body, color: C.textMuted }}>{msg.subtitle}</div>
        </m.div>
      )}

      {/* Error state */}
      {error && !recipe && (
        <m.div
          {...fadeUp}
          style={{
            background: C.redBg,
            borderRadius: radius.lg,
            padding: 16,
            border: `1px solid ${C.red}30`,
          }}
        >
          <div style={{ fontSize: 14, color: C.red, fontWeight: 700, marginBottom: 4 }}>Couldn't generate a recipe</div>
          <div style={{ ...type.body, color: C.text }}>{error}</div>
          {onRetry && (
            <Btn variant="small" onClick={onRetry} style={{ marginTop: 10 }} aria-label="Retry recipe generation">
              <RefreshCw size={12} /> Try Again
            </Btn>
          )}
        </m.div>
      )}
      {/* Quick Recipe's brewer picker, so a failed recipe is not a dead end */}
      {error && !recipe && extraFooter}

      {/* The recipe is on screen, but saving it (or its brewer setting) failed */}
      {error && recipe && !previewMode && !attemptId && (
        <div ref={errorRef} role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
          {error}
          {onRetrySave && <Btn variant="secondary" onClick={onRetrySave} style={{ width: '100%', justifyContent: 'center', marginTop: 10, minHeight: 44 }}>Try saving again</Btn>}
        </div>
      )}

      {/* Hot recipe display */}
      {recipe && !icedMode && (
        <m.div ref={modalContentRef} {...fadeUp}>
          {/* Recipe header */}
          <div style={{ marginBottom: 16 }}>
            <SectionLabel style={{ marginBottom: 6 }}>
              {recipe.device === 'v60'
                ? (directIcedRecipe
                  ? `V60 ${recipe.v60Size || '02'} · Iced`
                  : (recipe.variant === 'switch' ? 'V60 03 Switch · Hot' : 'V60 02 · Hot'))
                : (recipe.device === 'kalita'
                  ? `Wave ${recipe.kalitaSize || '185'} · ${directIcedRecipe ? 'Iced' : 'Hot'}`
                  : recipe.device === 'sd1' ? 'Suprima SD1 · Hot' : 'Hand brew recipe')}
            </SectionLabel>
            <div style={{
              fontFamily: fonts.heading,
              fontSize: 24,
              fontWeight: 600,
              color: C.text,
              lineHeight: 1.1,
              letterSpacing: '-0.01em',
            }}>
              {displayRecipe.title || 'Pour-Over Recipe'}
            </div>
            {displayRecipe.techniqueLabel !== displayRecipe.title && (displayRecipe.techniqueLabel || (displayRecipe.technique && TECHNIQUE_LABELS[displayRecipe.technique])) && (
              <div style={{ ...type.caption, color: C.textMuted, marginTop: 4 }}>
              {displayRecipe.techniqueLabel || TECHNIQUE_LABELS[displayRecipe.technique]} method
              </div>
            )}
            {displayRecipe.sourceAuthor && (
              <div data-source-attribution style={{ ...type.caption, color: C.textMuted, marginTop: 5 }}>
                {waveShop === 'glitch'
                  ? `Based on GLITCH’s ${sourceExecution?.waveSchedule === 'glitch-four' ? 20 : 15}g Origami S recipe`
                  : `${displayRecipe.sourceAuthor} · source-backed method`}
              </div>
            )}
          </div>
          {refreshed && refreshed === recipe.generatedAt && (
            <div role="status" style={{ ...type.caption, color: C.textLight, marginBottom: 8 }}>Recipe refreshed at {recipe.coffeeGrams} g.</div>
          )}
          {!usingHome && mainRecipeReady && <RecipeProvenanceStrip coffeeId={bean?.id} provenance={attemptId ? { revisionId, source: provenanceSource, slotKey: mainSlot } : recipeProvenance} />}
          {!usingHome && askAboutRecipe(mainMode, recipe, mainRecipeReady)}

          {recipe.device === 'kalita' && (!sourceProjection || (waveShop && onKalitaSizeChange)) && !previewMode && !attemptId && (
            <KalitaSizeSwitch
              value={recipe.kalitaSize}
              onChange={onKalitaSizeChange}
              disabled={loading}
            />
          )}
          {recipe.device === 'v60' && !sourceProjection && !previewMode && !attemptId && (
            <V60VariantSwitch
              value={recipe.variant}
              onChange={onV60VariantChange}
              disabled={loading}
            />
          )}

          {homeRecipe && (
            <div role="group" aria-label="Mameya timing for this brew" style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
              {['Mameya · 1:40', 'Home · 2:05'].map((label, index) => {
                const selected = usingHome === (index === 1);
                return <button key={label} type="button" aria-pressed={selected} onClick={() => setHomeTiming(index === 1)}
                  style={{ ...type.body, flex: 1, minHeight: 46, fontWeight: 700, fontSize: 14, borderRadius: radius.lg,
                    border: `1px solid ${selected ? C.accent : C.hairline}`, color: selected ? '#fff' : C.textMuted,
                    background: selected ? C.accent : C.card }}>{label}</button>;
              })}
            </div>
          )}

          {recipe.variant === 'switch' && !kasuya && !previewMode && !attemptId && onV60VariantChange && (
            <button type="button" disabled={loading} onClick={() => onV60VariantChange('switch')}
              style={{ ...type.body, width: '100%', marginBottom: 14, minHeight: 46, background: C.amberBg,
                color: C.accent, border: `1px solid ${C.accentLight}`, borderRadius: radius.lg, fontWeight: 800 }}>
              Use Kasuya Hybrid · {format(90)} → {format(80)}
            </button>
          )}

          {/* Param tiles */}
          <div style={{ display: 'grid', gridTemplateColumns: directIcedRecipe || !(displayRecipe.ratio || displayRecipe.hotExtractionRatio) ? '1fr 1fr' : '1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
            {attemptId || (sourceProjection && !previewMode && !onSourceCoffeeGramsChange) ? <ParamCard label="Coffee" value={`${displayRecipe.coffeeGrams}g`} icon={Coffee} iconColor={C.accent} /> : <DoseStepperCard
              dose={displayRecipe.coffeeGrams}
              referenceDose={sourceExecution?.referenceDose}
              onChange={previewPending ? () => {} : handleDisplayDoseChange}
              {...(sourceProjection && sourceDoseBounds ? { min: sourceDoseBounds[0], max: sourceDoseBounds[1] } : device === 'v60' ? { min: V60_DOSE_BOUNDS.minDose, max: V60_DOSE_BOUNDS.maxDose } : device === 'kalita' ? {
                min: kalitaDoseBounds(displayRecipe.kalitaSize).minDose,
                max: kalitaDoseBounds(displayRecipe.kalitaSize).maxDose,
              } : {})}
              {...(device === 'v60' && recipe.variant === 'switch' ? {
                min: V60_SWITCH_DOSE_BOUNDS.minDose,
                max: V60_SWITCH_DOSE_BOUNDS.maxDose,
              } : {})}
            />}
            <ParamCard label={directIcedRecipe ? 'Brew water' : 'Water'} value={displayWaterLabel || 'Source amount'} icon={Droplets} iconColor={C.blue} />
            {directIcedRecipe && (!sourceProjection || displayRecipe.sourceIceLabel) && <ParamCard label="Recipe ice" value={displayRecipe.sourceIceLabel || `${displayRecipe.iceGrams}g`} icon={Snowflake} iconColor={C.frost} />}
            {(displayRecipe.ratio || displayRecipe.hotExtractionRatio) && <ParamCard label={directIcedRecipe ? (displayRecipe.ratio ? 'Total ratio' : 'Hot extraction ratio') : 'Ratio'} value={displayRatio || displayRecipe.hotExtractionRatio} icon={Scale} />}
          </div>
          {savedView && displayRecipe.coffeeGrams !== savedDose && (
            <div role="status" style={{ ...type.caption, color: C.textMuted, margin: '-4px 4px 14px' }}>
              This brew only. Your saved recipe stays at {savedDose}g.
            </div>
          )}
          {directIcedRecipe && <div style={{ ...type.caption, color: C.textMuted, marginBottom: 14 }}>
            {sourceProjection
              ? `Source brew water: ${displayWaterLabel || 'native source amount'}.${displayRecipe.sourceIceLabel ? ` Source recipe ice: ${displayRecipe.sourceIceLabel}.` : ''} Native units are preserved; no mass equivalent is assumed.`
              : `Brew water + recipe ice: ${displayRecipe.waterGrams + displayRecipe.iceGrams}g input. ${displayRecipe.ratio ? '' : 'Final strength depends on ice melt; a total beverage ratio is not assumed. '}Serving ice is separate; follow the chilling instructions below.`}
          </div>}
          {previewMode && previewDoseError && <div role="alert" data-preview-dose-error style={{ ...type.body, color: C.red, background: C.redBg, borderRadius: radius.md, padding: '10px 12px', marginBottom: 14 }}>{previewDoseError}</div>}
          {recipe.device === 'kalita' && !sourceProjection && (
            <div style={{ ...type.caption, color: C.textMuted, margin: '-4px 4px 14px', lineHeight: 1.5 }}>
              Wave {recipe.kalitaSize || '185'} · {recipe.doseProfile || 'legacy profile'}
              {recipe.candidate ? ' · Bean-specific engine' : ''}
              {recipe.generationStatus === 'fallback' ? ' · GPT fallback' : ''}
            </div>
          )}
          {recipe.device === 'v60' && recipe.variant === 'switch' && !sourceProjection && !kasuya && (
            <div style={{ ...type.caption, color: C.textMuted, margin: '-4px 4px 14px', lineHeight: 1.5 }}>
              Switch 03 · {recipe.doseProfile || recipe.roastPreset || 'hybrid'}
              {recipe.candidate ? ' · Bean-specific engine' : ''}
              {recipe.fallback ? ' · Conservative baseline' : ''}
            </div>
          )}

          {recipe.device === 'kalita' && recipe.techniqueInstruction && (
            <div
              role="note"
              style={{
                background: C.amberBg,
                borderRadius: radius.lg,
                padding: '12px 16px',
                marginBottom: 14,
                border: `1px solid ${C.accentLight}`,
              }}
            >
              <SectionLabel style={{ color: C.accent, marginBottom: 5 }}>Pouring technique</SectionLabel>
              <div style={{ ...type.body, color: C.text, lineHeight: 1.5 }}>{text(recipe.techniqueInstruction)}</div>
            </div>
          )}

          {displayRecipe.candidate && displayedTechniqueReasoning && (
            <div role="note" style={{ background: C.amberBg, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${C.accentLight}` }}>
              <SectionLabel style={{ color: C.accent, marginBottom: 5 }}>Why this technique</SectionLabel>
              <div style={{ ...type.body, color: C.text, lineHeight: 1.5 }}>{text(displayedTechniqueReasoning)}</div>
              {displayRecipe.sourceLineage?.adaptation && <div style={{ ...type.caption, color: C.textMuted, marginTop: 5 }}>{text(displayRecipe.sourceLineage.adaptation)}</div>}
            </div>
          )}

          {error && recipe && !previewMode && attemptId && <div ref={errorRef} role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12 }}>Could not start this brew: {error}</div>}

          {/* Grind card */}
          {displayRecipe.grindSize && (
            <div style={{
              background: C.amberBg,
              borderRadius: radius.lg,
              padding: '14px 18px',
              marginBottom: 14,
              border: `1px solid ${C.accentLight}`,
              boxShadow: shadows.e1,
            }}>
              <SectionLabel style={{ marginBottom: 8 }}>{displayRecipe.grindSize.grinderSpecific === false ? 'Grind' : `${grinderName} Grind`}</SectionLabel>
              <GrindDisplay
                grindSize={shownGrind || displayRecipe.grindSize}
                onEdit={editGrind}
                grinderName={grinderName}
                preferences={preferences}
                accentColor={C.amber}
              />
              {oneCup && <div style={{ ...type.caption, color: C.accentDark }}>This brew only</div>}
              {!oneCup && displayRecipe.sourceLineage?.grindAdaptation?.disclosure && (
                <div data-grind-adaptation-disclosure style={{ ...type.caption, color: C.textMuted, marginTop: 8, lineHeight: 1.45 }}>
                  {displayRecipe.sourceLineage.grindAdaptation.userAdjusted
                    ? 'Your saved setting for this coffee and grinder.'
                    : <>Estimated starting grind for this technique and grinder. {waveGrindAdvice(displayRecipe) || 'Adjust to taste.'}</>}
                </div>
              )}
              {recipe.recipePreview?.grindNormalization?.grinder === 'fellow-ode-gen2' && (
                <div data-grind-normalization style={{ ...type.body, color: C.textMuted, marginTop: 8 }}>
                  The old setting {recipe.recipePreview.grindNormalization.from} falls between clicks. This preview uses the nearest Ode Gen 2 click, {recipe.recipePreview.grindNormalization.to}.
                </div>
              )}
              <SmallDoseTip recipe={displayRecipe} />
            </div>
          )}

          {(displayRecipe.waterTemp || displayRecipe.sourceTemperatureLabel) && (
            <div style={{
              background: C.card,
              borderRadius: radius.lg,
              padding: '12px 14px',
              marginBottom: 14,
              border: `1px solid ${C.borderLight}`,
              boxShadow: shadows.e1,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}>
              <Thermometer size={18} color={C.accent} />
              <div style={{ flex: 1 }}>
                <SectionLabel>{displayRecipe.sourceTemperatureRecommended ? 'Recommended water temperature' : 'Water temperature'}</SectionLabel>
                {kasuya ? [
                  ['Pours 1–3', displayRecipe.waterTemp],
                  [`Final pour · ${displayRecipe.steps.find(step => step.waterTotal === displayRecipe.waterGrams)?.time}`, displayRecipe.waterTemp2],
                ].map(([label, temp], index) => (
                  <div key={label} style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between',
                    gap: 4, alignItems: 'center', marginTop: 7, color: index ? '#25546B' : C.text }}>
                    <span style={{ fontSize: 14, fontWeight: 700 }}>{label}</span>
                    <strong style={{ fontFamily: fonts.heading, fontSize: 16 }}>{renderTemp(temp)}</strong>
                  </div>
                )) : (
                  <div style={{ fontFamily: fonts.heading, fontSize: 16, fontWeight: 600, color: C.text, marginTop: 2 }}>
                    {text(displayRecipe.sourceTemperatureLabel) || (displayRecipe.waterTemp2
                      ? `${renderTemp(displayRecipe.waterTemp)} → ${renderTemp(displayRecipe.waterTemp2)}`
                      : renderTemp(displayRecipe.waterTemp))}
                  </div>
                )}
                {displayRecipe.sourceTemperatureRange && (
                  <div style={{ ...type.caption, color: C.textMuted, marginTop: 4 }}>
                    Published range {text(displayRecipe.sourceTemperatureRange)}
                  </div>
                )}
              </div>
            </div>
          )}

          {displayRecipe.prepSteps?.length > 0 && (
            <div role="note" style={{ background: C.cardMuted, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${C.borderLight}` }}>
              <SectionLabel style={{ marginBottom: 6 }}>Prepare before the clock</SectionLabel>
              <ol style={{ margin: 0, paddingLeft: 20, color: C.text, lineHeight: 1.5 }}>
                {displayRecipe.prepSteps.map((step, index) => <li key={index}>{text(step.action)}</li>)}
              </ol>
            </div>
          )}

          {/* Steps */}
          <StepTimeline
            text={text}
            steps={displayRecipe.steps}
            timelineColor={C.borderLight}
            accentColor={C.accent}
          />

          {(directIcedRecipe || sourceProjection) && displayRecipe.postBrewSteps?.length > 0 && <section aria-label="After brewing" style={{ marginBottom: 14 }}>
            <SectionLabel>{sourceProjection ? 'After the source method' : 'After brewing'}</SectionLabel>
            <ol style={{ margin: 0, paddingLeft: 20, color: C.text, lineHeight: 1.5 }}>
              {displayRecipe.postBrewSteps.map((step, index) => <li key={index}>{text(step.action)}</li>)}
            </ol>
          </section>}

          {/* Total brew time */}
          {(displayRecipe.totalBrewTime || displayRecipe.sourceFinishLabel) && (
            <div style={{
              textAlign: 'center',
              ...type.body,
              color: C.textMuted,
              marginBottom: 14,
              paddingTop: 4,
            }}>
              {displayRecipe.sourceFinishLabel || (drainsUntilDone(displayRecipe.steps?.at(-1)) ? 'Finish when the coffee has drained.' : liftWindowLabel
                ? <>{bedLift ? 'Lift at a thin layer of water, usually around ' : 'Lift the dripper: '}<strong style={{ color: C.text, fontFamily: fonts.heading }}>{liftWindowLabel}</strong></>
                : <>{kalitaDrainedBy(displayRecipe) ? 'Drained by ' : 'Expected drawdown: '}<strong style={{ color: C.text, fontFamily: fonts.heading }}>{hotGuideRange}</strong></>)}
              {estimatedFrom && <div style={{ ...type.caption, color: C.textMuted, marginTop: 4 }}>
                This time is our estimate for {displayRecipe.coffeeGrams}g. The card is written for {estimatedFrom}g.
              </div>}
              {kalitaFinishEstimated(displayRecipe) && <div style={{ ...type.caption, color: C.textMuted, marginTop: 4 }}>
                This time is our estimate for {displayRecipe.coffeeGrams}g on a Wave {displayRecipe.kalitaSize}. We found no published recipe for it.
              </div>}
            </div>
          )}

          <TimingMemoryHint memory={timingMemory} tastings={tastings} />

          {/* Tasting tip */}
          {displayRecipe.tips && (
            <div style={{
              background: C.greenBg,
              borderRadius: radius.lg,
              padding: '12px 16px',
              marginBottom: 14,
              border: `1px solid ${C.green}22`,
              boxShadow: shadows.e1,
            }}>
              <SectionLabel style={{ color: C.green, marginBottom: 6 }}>{displayRecipe.device === 'v60' ? 'Drawdown tip' : 'Tasting tip'}</SectionLabel>
              <div style={{ ...type.body, color: C.text, lineHeight: 1.5 }}>{text(currentPourOverTips(displayRecipe))}</div>
            </div>
          )}

          {/* Reasoning */}
          {displayRecipe.reasoning && !displayRecipe.candidate && (
            <div style={{
              ...type.caption,
              color: C.textMuted,
              fontStyle: 'italic',
              marginBottom: 14,
              lineHeight: 1.6,
              padding: '0 4px',
            }}>
              {text(displayRecipe.reasoning)}
            </div>
          )}

          {previewMode && previewError && <div role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12 }}>
            <div>{previewError}</div>
            {previewStale && <Btn variant="secondary" onClick={onClose} style={{ width: '100%', justifyContent: 'center', marginTop: 10, minHeight: 44 }} aria-label="Back to chat">Back to chat</Btn>}
          </div>}

          {sourceProjection && !effectiveTimerReady && (
            <div role="status" data-source-execution-unavailable style={{ ...type.body, color: C.textMuted, background: C.bgDeep, borderRadius: radius.md, padding: '10px 12px', marginBottom: 12, lineHeight: 1.45 }}>
              This source remains readable, but guided execution is unavailable until its timing and configuration are validated.
              {sourceProjection.readiness?.blockers?.length > 0 && <div style={{ ...type.caption, marginTop: 5 }}>Reason: {sourceProjection.readiness.blockers.join('; ')}</div>}
            </div>
          )}

          {/* Start Brew button */}
          {effectiveTimerReady && (
            <m.button
              onClick={handleStartBrew}
              disabled={previewPending || previewStale}
              aria-label="Start brew timer"
              whileTap={{ scale: 0.97 }}
              transition={spring.snappy}
              style={{
                width: '100%',
                padding: '16px 20px',
                borderRadius: radius.md,
                background: `linear-gradient(160deg, #C4844A 0%, ${C.accent} 100%)`,
                color: '#FFF8F0',
                border: 'none',
                fontSize: 16,
                fontWeight: 700,
                fontFamily: fonts.body,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                marginBottom: 10,
                minHeight: 52,
                boxShadow: `${shadows.button}, 0 4px 14px rgba(168,106,56,0.28)`,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <Play size={16} fill="#FFF8F0" strokeWidth={0} /> {previewPending ? 'Preparing…' : (previewMode ? 'Start brew' : (displayRecipe.phaseContractVersion ? 'Start Bloom & Timer' : 'Start Brew'))}
            </m.button>
          )}

          {previewMode && onPreviewSave && (
            <Btn variant="secondary" onClick={onPreviewSave} disabled={previewPending || previewStale || !effectiveTimerReady} style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }} aria-label="Save recipe">
              {previewPending ? 'Preparing…' : 'Save recipe'}
            </Btn>
          )}

          {onRegenerate && mainMode === 'hot' && device === 'v60' && recipe.variant !== 'switch'
            && !sourceProjection && !previewMode && !attemptId && recipe.technique !== 'mameya-three-pour' && (
            <Btn variant="secondary" disabled={doseUpdating} onClick={() => handleRegenerate('mameya-three-pour')}
              style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }}>
              Use Mameya Three-Pour
            </Btn>
          )}

          {onRegenerate && device === 'v60' && recipe.variant === 'switch' && !sourceProjection && !previewMode && !attemptId && (
            <Btn variant="secondary" disabled={doseUpdating} onClick={() => handleRegenerate(KASUYA_OPEN_BLOOM)}
              style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }}>
              Use Kasuya Open Bloom · {format(93)}
            </Btn>
          )}

          {onRegenerate && device === 'kalita' && !sourceProjection && mainMode === 'hot' && isLightRoast(roastLevel) && !previewMode && !attemptId && (
            <Btn variant="secondary" disabled={doseUpdating} onClick={() => handleRegenerate(waveSourceForShop('glitch', recipe.kalitaSize || '185'))}
              style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }}>
              Use GLITCH Wave recipe
            </Btn>
          )}
          {onRegenerate && waveShop && sourceProjection.sourceRevision === 1 && !previewMode && !attemptId && (
            <Btn variant="secondary" disabled={doseUpdating} onClick={() => handleRegenerate(sourceProjection.sourceId)}
              style={{ width: '100%', justifyContent: 'center', marginBottom: 10, minHeight: 44 }}>
              Use updated {waveShop === 'glitch' ? 'GLITCH' : 'Mameya'} Wave recipe
            </Btn>
          )}
          {onRegenerate && !sourceProjection && !previewMode && !attemptId && (
            <Btn variant="ghost" onClick={() => handleRegenerate()} disabled={doseUpdating} style={{ width: '100%', justifyContent: 'center' }} aria-label="Regenerate hand brew recipe">
              <RefreshCw size={14} /> Regenerate Recipe
            </Btn>
          )}

          {/* Iced entry point — hidden (not offered) for the Switch variant;
              iced Switch is out of scope for this slice (plan Scope
              Boundaries). A short note explains why instead of silently
              omitting the option. */}
          {!sourceProjection && !previewMode && !attemptId && effectiveTimerReady && icedUnsupported && (
            <div style={{ ...type.caption, color: C.textLight, textAlign: 'center', marginTop: 10 }}>
              Iced isn't available yet for the Switch — switch to classic V60 for an iced recipe.
            </div>
          )}
          {(!sourceProjection || (waveIced && (icedRecipeProp || onRetryIced))) && !previewMode && !attemptId && !directIcedRecipe && effectiveTimerReady && !icedUnsupported && (
            <m.button
              onClick={handleEnterIced}
              whileTap={{ scale: 0.97 }}
              transition={spring.snappy}
              style={{
                width: '100%',
                marginTop: 10,
                padding: '13px 16px',
                borderRadius: radius.md,
                background: ICE_PAPER_GRAD,
                border: `1px solid ${ICE_RULE}`,
                color: C.text,
                fontSize: 14,
                fontWeight: 700,
                fontFamily: fonts.body,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                minHeight: 48,
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              <Snowflake size={16} color={C.frost} />
              {icedRecipeProp?.icedEntryLabel || (device === 'kalita' ? 'Iced Kalita for this coffee' : 'Iced flash brew this bean')}
            </m.button>
          )}

          {extraFooter}
        </m.div>
      )}

      {/* Iced mode view */}
      {recipe && icedMode && icedRecipe && (
        <m.div ref={modalContentRef} {...fadeUp}>
          <m.button
            onClick={handleBackToHot}
            whileTap={{ scale: 0.97 }}
            transition={spring.snappy}
            style={{
              background: 'none',
              border: 'none',
              padding: '6px 0',
              marginBottom: 14,
              fontSize: 13,
              color: C.accent,
              fontWeight: 600,
              fontFamily: fonts.body,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              cursor: 'pointer',
              minHeight: 44,
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <ArrowLeft size={14} /> Back to hot recipe
          </m.button>

          <div style={{ marginBottom: 16 }}>
            <div style={{ ...type.label, color: C.frost, marginBottom: 6 }}>
              {icedRecipe.device === 'kalita' ? `Wave ${icedRecipe.kalitaSize} · Iced` : 'Iced Mode'}
            </div>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontFamily: fonts.heading,
              fontSize: 24,
              fontWeight: 600,
              color: C.text,
              letterSpacing: '-0.01em',
            }}>
              <Snowflake size={20} color={C.frost} />
              {icedRecipe.icedModeLabel || 'Iced Flash Brew'}
            </div>
            {(icedRecipe.techniqueLabel || (icedRecipe.technique && TECHNIQUE_LABELS[icedRecipe.technique])) && (
              <div style={{ ...type.caption, color: C.textMuted, marginTop: 4 }}>
                {icedRecipe.techniqueLabel || TECHNIQUE_LABELS[icedRecipe.technique]} method
              </div>
            )}
            {icedRecipe.reasoning && (
              <div role="note" style={{ ...type.body, color: C.textMuted, lineHeight: 1.5, marginTop: 8 }}>
                {text(icedRecipe.reasoning)}
                {icedRecipe.sourceLineage?.adaptation && (
                  <div style={{ ...type.caption, color: C.textLight, marginTop: 5 }}>{text(icedRecipe.sourceLineage.adaptation)}</div>
                )}
              </div>
            )}
            {askAboutRecipe('iced', icedRecipe, handBrewRevisionReady(bean, slotForRecipe({ device, mode: 'iced' }), icedRecipe, attemptId))}
          </div>

          {icedRecipe.device === 'kalita' && (
            <KalitaIcedChillingSwitch
              value={icedRecipe.chillingMethod}
              recommended={icedRecipe.recommendedChillingMethod}
              overrideApplied={icedRecipe.chillingMethodOverrideApplied}
              fallback={icedRecipe.fallback}
              onChange={onKalitaIcedChillingMethodChange}
              disabled={icedLoading || doseUpdating}
            />
          )}
          {icedError && (
            <div ref={icedErrorRef} role="alert" style={{ ...type.caption, color: C.red, lineHeight: 1.45, margin: '-5px 4px 14px' }}>
              {icedError}
            </div>
          )}

          {/* Iced param tiles */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
            <DoseStepperCard
              dose={icedRecipe.coffeeGrams}
              onChange={waveShop ? onSourceCoffeeGramsChange : onCoffeeGramsChange}
              min={icedRecipe.device === 'kalita' ? kalitaDoseBounds(icedRecipe.kalitaSize).minDose : V60_DOSE_BOUNDS.minDose}
              max={icedRecipe.device === 'kalita' ? kalitaDoseBounds(icedRecipe.kalitaSize).maxDose : V60_DOSE_BOUNDS.maxDose}
            />
            <div style={{
              background: ICE_TILE_BG,
              borderRadius: radius.md,
              padding: '10px 12px',
              textAlign: 'center',
              border: `1px solid ${ICE_RULE}`,
            }}>
              <Droplets size={14} color={C.frost} style={{ marginBottom: 4 }} />
              <SectionLabel style={{ marginBottom: 3 }}>Water</SectionLabel>
              <div style={{ fontFamily: fonts.heading, fontSize: 18, fontWeight: 600, color: C.text }}>{icedRecipe.waterGrams}g</div>
              <div style={{ ...type.caption, color: C.textLight }}>hot</div>
            </div>
            <div style={{
              background: ICE_TILE_BG,
              borderRadius: radius.md,
              padding: '10px 12px',
              textAlign: 'center',
              border: `1px solid ${ICE_RULE}`,
            }}>
              <Snowflake size={14} color={C.frost} style={{ marginBottom: 4 }} />
              <SectionLabel style={{ marginBottom: 3 }}>Ice</SectionLabel>
              <div style={{ fontFamily: fonts.heading, fontSize: 18, fontWeight: 600, color: C.text }}>{icedRecipe.iceGrams}g</div>
              <div style={{ ...type.caption, color: C.textLight }}>{icedRecipe.icePlacement}</div>
            </div>
          </div>
          {(icedRecipe.recipeIceGrams || icedRecipe.initialBrewIceGrams) && (
            <div role="note" style={{ ...type.caption, color: C.textMuted, lineHeight: 1.5, margin: '-4px 4px 14px' }}>
              Hot extraction: {icedRecipe.hotWaterGrams}g · Recipe ice: {icedRecipe.recipeIceGrams || icedRecipe.initialBrewIceGrams}g.
              {icedRecipe.finalBeverageWaterTargetGrams
                ? ` Final beverage-water target: ${icedRecipe.finalBeverageWaterTargetGrams}g.`
                : ' Final beverage water depends on how much chill ice melts.'} Serving ice is excluded.
            </div>
          )}

          {/* Iced grind card */}
          {icedRecipe.grindSize && (
            <div style={{
              background: ICE_PAPER_GRAD,
              borderRadius: radius.lg,
              padding: '14px 18px',
              marginBottom: 14,
              border: `1px solid ${ICE_RULE}`,
              boxShadow: shadows.e1,
            }}>
              <SectionLabel style={{ marginBottom: 8 }}>{icedRecipe.grindSize.grinderSpecific === false ? 'Grind' : `${grinderName} Grind`}</SectionLabel>
              <GrindDisplay onEdit={editGrind} grindSize={shownGrind || icedRecipe.grindSize} grinderName={grinderName} preferences={preferences} accentColor={C.frost} />
              <SmallDoseTip recipe={icedRecipe} />
            </div>
          )}

          {/* Iced temp */}
          {icedRecipe.waterTemp && (
            <div style={{
              background: ICE_TILE_BG,
              borderRadius: radius.lg,
              padding: '12px 14px',
              marginBottom: 14,
              border: `1px solid ${ICE_RULE}`,
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}>
              <Thermometer size={18} color={C.frost} />
              <div>
                <SectionLabel>Water Temperature</SectionLabel>
                <div style={{ fontFamily: fonts.heading, fontSize: 16, fontWeight: 600, color: C.text, marginTop: 2 }}>
                  {renderTemp(icedRecipe.waterTemp)}
                </div>
              </div>
            </div>
          )}

          {/* Iced steps */}
          {icedRecipe.prepSteps?.length > 0 && (
            <div role="note" style={{ background: ICE_TILE_BG, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${ICE_RULE}` }}>
              <SectionLabel style={{ color: C.frost, marginBottom: 6 }}>Prepare before the clock</SectionLabel>
              <ol style={{ margin: 0, paddingLeft: 20, color: C.text, lineHeight: 1.5 }}>
                {icedRecipe.prepSteps.map((step, index) => <li key={index}>{text(step.action)}</li>)}
              </ol>
            </div>
          )}
          <StepTimeline
            text={text}
            steps={icedRecipe.steps}
            timelineColor={ICE_RULE}
            accentColor={C.accent}
            iceAccent={C.frost}
          />

          {icedRecipe.postBrewSteps?.length > 0 && (
            <div role="note" style={{ background: ICE_TILE_BG, borderRadius: radius.lg, padding: '12px 16px', marginBottom: 14, border: `1px solid ${ICE_RULE}` }}>
              <SectionLabel style={{ color: C.frost, marginBottom: 6 }}>After Finish Brew</SectionLabel>
              <div style={{ ...type.body, color: C.text, lineHeight: 1.5 }}>{text(icedRecipe.postBrewSteps[0].action)}</div>
            </div>
          )}

          <TimingMemoryHint memory={icedTimingMemory} tastings={tastings} />

          {/* Start Iced Brew button — gated on timer data like the hot flow,
              so a non-timer-ready recipe never opens the missing-data screen */}
          {!icedRecipe.timerReady && (
            <div style={{ fontSize: 12, color: C.textMuted, textAlign: 'center', marginBottom: 10, fontFamily: fonts.body }}>
              This recipe is missing timer data — regenerate the hot recipe to enable the iced timer.
            </div>
          )}
          {icedTimerReady && (
          <m.button
            onClick={handleStartIcedBrew}
            aria-label="Start iced brew timer"
            whileTap={{ scale: 0.97 }}
            transition={spring.snappy}
            style={{
              width: '100%',
              padding: '16px 20px',
              borderRadius: radius.md,
              background: `linear-gradient(180deg, ${C.frost} 0%, #4E6878 100%)`,
              color: C.cream,
              border: 'none',
              fontSize: 16,
              fontWeight: 700,
              fontFamily: fonts.body,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 10,
              minHeight: 52,
              boxShadow: '0 1px 2px rgba(91,155,213,0.2), 0 4px 14px rgba(91,155,213,0.24)',
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <Snowflake size={16} /> Start Iced Brew
          </m.button>
          )}

          {onRegenerate && !waveShop && (
            <Btn variant="ghost" onClick={() => handleRegenerate()} style={{ width: '100%', justifyContent: 'center' }} aria-label="Regenerate recipe (returns to hot)">
              <RefreshCw size={14} /> Regenerate Recipe
            </Btn>
          )}

          {extraFooter}
        </m.div>
      )}
      {recipe && icedMode && !icedRecipe && (
        <m.div ref={modalContentRef} {...fadeUp} style={{ textAlign: 'center', padding: '36px 8px' }}>
          <Snowflake size={30} color={C.frost} style={{ marginBottom: 14 }} />
          <div style={{ fontFamily: fonts.heading, fontSize: 18, fontWeight: 600, color: C.text, marginBottom: 8 }}>
            {icedLoading ? 'Preparing iced recipe…' : onOpenSavedIced ? 'Saved iced recipe' : 'Iced recipe unavailable'}
          </div>
          <div style={{ ...type.body, color: C.textMuted, lineHeight: 1.5, marginBottom: 16 }}>
            {icedLoading ? 'The hot recipe remains available while the independent iced profile loads.' : (icedError || 'Regenerate the independent iced profile to try again.')}
          </div>
          {!icedLoading && onOpenSavedIced && (
            <Btn onClick={() => { handleBackToHot(); onOpenSavedIced(); }} style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }}>
              Open saved iced recipe
            </Btn>
          )}
          {!icedLoading && onRetryIced && (
            <Btn variant="ghost" onClick={onRetryIced} style={{ width: '100%', justifyContent: 'center' }}>
              <RefreshCw size={14} /> {onOpenSavedIced ? 'Replace with app iced recipe' : 'Retry iced recipe'}
            </Btn>
          )}
          <Btn variant="ghost" onClick={handleBackToHot} style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} aria-label="Back to hot recipe">
            <ArrowLeft size={14} /> Back to hot recipe
          </Btn>
        </m.div>
      )}
    </Modal>
    {open && editingGrind && grindBase && <GrindEditor
      grinder={grinderKey} initial={oneCup ?? grindBase.grindSize?.setting}
      allowRecipe={!!onSaveGrind && !attemptId && !previewMode}
      onClose={() => setEditingGrind(false)}
      onSave={async (setting, save) => {
        if (save) await onSaveGrind(setting, icedMode);
        setTrialGrind(save ? null : { recipe: grindBase, setting });
      }}
    />}
    <BrewTimer
      tastings={tastings}
      priorBrew={icedMode ? undefined : timingMemory?.event ?? null}
      reportedGrind={oneCup}
      key={attemptId || (sourceProjection ? `${sourceProjection.sourceId}:${sourceProjection.sourceRevision}` : 'standard-brew')}
      open={timerOpen}
      recipe={timerRecipe}
      sourceTimerState={sourceTimerState}
      onSourceTimerStateChange={onSourceTimerStateChange}
      sourceTimerBinding={sourceTimerBinding}
      bean={bean}
      attemptId={attemptId}
      revisionId={revisionId}
      onSaveTimingEvent={onSaveTimingEvent}
      onClose={handleTimerClose}
      onOpenRuphus={onOpenRuphus ? context => {
        handleTimerClose();
        handleClose();
        onOpenRuphus(context);
      } : undefined}
      onStartTasting={(beanId, context) => {
        setTimerOpen(false);
        setTimerRecipeOverride(null);
        handleClose();
        onStartTasting?.(beanId, attemptId, context);
      }}
    />
    </>
  );
};
