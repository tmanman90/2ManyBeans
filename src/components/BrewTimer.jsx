// BrewTimer — full-screen portal overlay for pour-over brew guidance.
//
// Renders via createPortal(document.body), not nested inside HandBrewModal's
// <Modal>, because Modal's backdrop onClick would destroy a mid-brew timer.
// Handles its own safe areas, close confirmation, and ring animation.
//
// State comes from useBrewTimer (phase/stepIndex/elapsed). Ring progression
// is computed every frame via requestAnimationFrame and written directly to
// the SVG circle's stroke-dashoffset via ref — this skips React reconciliation
// for 60fps updates. The numeric MM:SS readout uses React state and updates at
// ~10Hz via the hook's setInterval.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assetUrl } from "../lib/assetUrl";
import { createPortal } from 'react-dom';
import { X, Pause, Play, SkipForward, SkipBack, Check, Thermometer, History } from 'lucide-react';
import { BrewActions } from './BrewActions';
import { formatCompletedTime } from '../lib/brewTimingMemory';
import { confirmedLift } from '../lib/scale/pourReview';
import { useReducedMotion } from 'framer-motion';
import { brewerName, brewGrind, brewLaunch, journalSlot, liftReference, recipePlan, timerHistoryContext } from '../lib/brewJournal';
import { useBrewMemory } from '../hooks/useBrewMemory';
import { C, fonts, shadows, radius, glass, type as typeScale } from '../styles/theme';
import { m, spring } from '../lib/motion';
import { haptic } from './../lib/haptics';
import { useBrewTimerAlerts } from '../hooks/useBrewTimerAlerts';
import { useBrewLiveActivity } from '../hooks/useBrewLiveActivity';
import { useBrewTimer, formatMMSS } from '../hooks/useBrewTimer';
import { useAuthContext } from '../contexts/AuthContext';
import { clearBrewTimerSession, writeBrewTimerSession } from '../lib/brewTimerSession';
import {
  initialManualBrewState,
  manualBrewView,
  useManualSourceBrewTimer,
} from '../hooks/useManualSourceBrewTimer';
import { acquireWakeLock, releaseWakeLock } from '../lib/wakeLock';
import { glitchLiftWindow } from '../lib/manualSourceProjection';
import { kalitaDrainedBy } from '../lib/kalitaAdapter';
import { useScaleBrew } from '../hooks/useScaleBrew';
import { useTemperature } from '../hooks/useTemperature.js';
import { holdForPour, lastScaleCurve, liftStepEndMs, nextPourStartedAt, pourProgress, stepAfterLastPour, targetState } from '../lib/scale/scaleSession';
import { ScalePairSheet } from './scale/ScalePairSheet';
import { ScalePrebrew } from './scale/ScalePrebrew';
import { ScaleSummary } from './scale/ScaleSummary';
import { BigGrams, FlowCard, PourChips, RingLabel, RingSub, ScaleRing, ScaleStatusPill } from './scale/ScaleParts';
import {
  activePourCue,
  drainsUntilDone,
  liftCue,
  liftGapSeconds,
  liftsOnBed,
  shiftClockTimes,
  resolveGuideState,
  resolveStepTiming,
  restorableSourceTimerState,
  resumeSourceTimerState,
  saveBrewTimingEvent,
  sourceTimerDisplayStages,
  sourceTimerMode,
  sourceTimerTotalSeconds,
  recipeEndsWithPull,
  pullTarget,
} from '../lib/brewTimerSteps';

const RING_SIZE = 280;
const RING_STROKE = 10;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function Countdown({ onDone }) {
  const [value, setValue] = useState(3);
  useEffect(() => {
    haptic.light().catch(() => {});
  }, []);
  useEffect(() => {
    if (value <= 0) {
      haptic.heavy().catch(() => {});
      onDone();
      return;
    }
    const id = setTimeout(() => {
      haptic.light().catch(() => {});
      setValue((v) => v - 1);
    }, 900);
    return () => clearTimeout(id);
  }, [value, onDone]);

  if (value <= 0) return null;
  return (
    <div style={{
      position: 'absolute',
      inset: 0,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: C.bg,
      zIndex: 2,
    }}>
      <div
        key={value}
        style={{
          fontFamily: fonts.heading,
          fontSize: 160,
          fontWeight: 600,
          color: C.accentText,
          lineHeight: 1,
          letterSpacing: '-0.04em',
          animation: 'brewCountdownPulse 0.9s cubic-bezier(0.22,1,0.36,1)',
        }}
      >
        {value}
      </div>
    </div>
  );
}

function CompletionScreen({ recipe, reportedGrind, totalElapsedMs, lifted, onStartTasting, onChat, onDone, saveState, onRetrySave }) {
  const reduceMotion = useReducedMotion();
  const plan = recipePlan(recipe);
  useEffect(() => {
    haptic.success().catch(() => {});
  }, []);
  return (
    <div style={{
      position: 'absolute',
      inset: 0,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'safe center', overflowY: 'auto',
      padding: '0 24px',
      background: C.bg,
      zIndex: 2,
      paddingTop: 'env(safe-area-inset-top, 0px)',
      paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    }}>
      {reduceMotion ? <img src={assetUrl('/images/ruphus-avatar.png')} alt="" style={{
        width: 'min(16dvh, 112px)', height: 'min(16dvh, 112px)', objectFit: 'contain', borderRadius: '50%', marginBottom: 12, flexShrink: 0,
      }} /> : <video
        src={assetUrl("/images/ruphus-animations/ruphus-brew-complete.mp4")}
        poster={assetUrl("/images/ruphus-animations/ruphus-brew-complete-poster.jpg")}
        autoPlay={!reduceMotion} muted playsInline
        style={{
          width: 'min(20dvh, 150px)', height: 'min(20dvh, 150px)', flexShrink: 0, objectFit: 'contain',
          marginBottom: 8,
          WebkitMaskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
          maskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
        }}
      />}
      {/* Eyebrow label */}
      <div style={{
        ...typeScale.label,
        color: C.accentText,
        marginBottom: 8,
        letterSpacing: '0.12em',
      }}>
        {lifted ? (recipe?.device === 'sd1' ? 'Filter lifted' : 'Dripper lifted') : 'Brew Complete'}
      </div>
      <div style={{
        fontFamily: fonts.heading,
        fontSize: 40,
        fontWeight: 600,
        color: C.text,
        lineHeight: 1.05,
        letterSpacing: '-0.02em',
        marginBottom: 6,
        textAlign: 'center',
      }}>
        {formatCompletedTime(totalElapsedMs)}
      </div>
      <div style={{ ...typeScale.body, color: C.textMuted, margin: '4px 0 40px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
        {[recipe?.coffeeGrams && recipe.coffeeGrams + ' g coffee', plan?.waterG && plan.waterG + ' g target'].filter(Boolean).join(' · ')}
        {(reportedGrind || plan?.grind) && <div>{reportedGrind ? 'Grind used ' + reportedGrind : 'Recipe grind ' + plan.grind}</div>}
      </div>
      {saveState === 'saving' && <div style={{ ...typeScale.caption, color: C.textMuted, marginTop: -26, marginBottom: 20 }}>Saving brew…</div>}
      {saveState === 'saved' && <div style={{ ...typeScale.caption, color: C.greenText, marginTop: -26, marginBottom: 20 }}>Saved to Tasting · Brews</div>}
      {saveState === 'ephemeral' && <div style={{ ...typeScale.caption, color: C.textMuted, marginTop: -26, marginBottom: 20 }}>Timing is not saved for this quick recipe</div>}
      {saveState === 'unlearned' && <div style={{ ...typeScale.caption, color: C.textMuted, marginTop: -26, marginBottom: 20 }}>Brew recorded. Timing is not learned for this brewer yet</div>}
      {saveState === 'failed' && (
        <div style={{ width: '100%', maxWidth: 320, marginTop: -26, marginBottom: 20, textAlign: 'center' }}>
          <div style={{ ...typeScale.caption, color: C.redText, marginBottom: 8 }}>Couldn’t confirm the save. Retry before leaving.</div>
          <button onClick={onRetrySave} style={{ minHeight: 44, padding: '9px 14px', borderRadius: radius.pill, border: `1px solid ${C.red}55`, background: C.redBg, color: C.redText, fontWeight: 700, cursor: 'pointer' }}>Try Again</button>
        </div>
      )}
      <BrewActions saving={saveState === 'saving' || !saveState} onChat={onChat} onStartTasting={onStartTasting} onDone={onDone} />
    </div>
  );
}

function ChillServeScreen({ onCoffeeChilled, onDismiss, saveState, onRetrySave, postBrewInstruction }) {
  const dialogRef = useRef(null);
  useEffect(() => { dialogRef.current?.focus(); }, []);
  return (
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="chill-serve-heading" style={{
      position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', padding: '0 max(28px, env(safe-area-inset-left, 0px)) 0 max(28px, env(safe-area-inset-right, 0px))',
      background: C.bg, zIndex: 2, paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    }}>
      <SnowflakeIcon />
      <div style={{ ...typeScale.label, color: C.frost, letterSpacing: '0.12em', marginBottom: 8 }}>CHILL &amp; SERVE</div>
      <h2 id="chill-serve-heading" style={{ fontFamily: fonts.heading, fontSize: 30, fontWeight: 600, color: C.text, textAlign: 'center', margin: '0 0 10px' }}>{saveState === 'saved' ? 'Your drawdown is saved' : 'Finish and serve'}</h2>
      <div style={{ ...typeScale.body, color: C.textMuted, lineHeight: 1.55, textAlign: 'center', maxWidth: 320, marginBottom: 18 }}>
        {postBrewInstruction || 'Swirl or stir until the brew ice melts as directed, then serve over fresh ice.'} Chilling is untimed and does not change drawdown memory.
      </div>
      <div role="status" aria-live="polite" style={{ ...typeScale.caption, color: saveState === 'saved' ? C.greenText : saveState === 'failed' ? C.redText : C.textMuted, marginBottom: 16 }}>
        {saveState === 'saved' ? 'Drawdown saved' : saveState === 'failed' ? 'Timing not saved' : saveState === 'ephemeral' ? 'Timing not saved · Quick Recipe' : saveState === 'unlearned' ? 'Brew recorded' : 'Saving drawdown…'}
      </div>
      {saveState === 'failed' && <button onClick={onRetrySave} style={{ minHeight: 44, marginBottom: 10, padding: '9px 14px', borderRadius: radius.pill, border: `1px solid ${C.red}55`, background: C.redBg, color: C.redText, fontWeight: 700, cursor: 'pointer' }}>Try Again</button>}
      <button onClick={onCoffeeChilled} style={{ width: '100%', maxWidth: 320, minHeight: 52, border: 'none', borderRadius: radius.md, background: `linear-gradient(180deg, ${C.frost} 0%, #4E6878 100%)`, color: C.cream, fontFamily: fonts.body, fontSize: 16, fontWeight: 700, cursor: 'pointer' }}>Coffee chilled</button>
      <button onClick={onDismiss} style={{ width: '100%', maxWidth: 320, minHeight: 48, marginTop: 10, border: `1px solid ${C.border}`, borderRadius: radius.md, background: C.card, color: C.textMuted, fontFamily: fonts.body, fontSize: 15, fontWeight: 600, cursor: 'pointer' }}>Done</button>
    </div>
  );
}

function SnowflakeIcon() {
  return <div aria-hidden="true" style={{ fontSize: 34, color: C.frost, marginBottom: 10 }}>❄</div>;
}

function StepPill({ label, status, timeLabel }) {
  const bg =
    status === 'current' ? C.accent :
    status === 'done' ? C.greenBg :
    C.cardMuted;
  const fg =
    status === 'current' ? '#fff' :
    status === 'done' ? C.greenText :
    C.textMuted;
  const borderColor =
    status === 'current' ? 'transparent' :
    status === 'done' ? C.green + '44' :
    C.hairline;

  return (
    <div style={{
      flex: '0 0 auto',
      padding: '9px 14px',
      borderRadius: radius.pill,
      background: bg,
      color: fg,
      fontSize: 12,
      fontWeight: 700,
      fontFamily: fonts.body,
      display: 'flex',
      alignItems: 'center',
      gap: 5,
      whiteSpace: 'nowrap',
      border: `1px solid ${borderColor}`,
      boxShadow: status === 'current' ? shadows.navActive : 'none',
      letterSpacing: '0.01em',
    }}>
      {status === 'done' && <Check size={11} strokeWidth={3} />}
      <span>{label}</span>
      {timeLabel && <span style={{ opacity: 0.75, fontWeight: 500, fontSize: 11 }}>{timeLabel}</span>}
    </div>
  );
}

function ControlButton({ onClick, children, ariaLabel, primary, disabled }) {
  const size = primary ? 72 : 56;
  return (
    <m.button
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      whileTap={disabled ? {} : { scale: primary ? 0.93 : 0.92 }}
      transition={spring.bouncy}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: primary
          ? `linear-gradient(145deg, ${C.accent} 0%, ${C.accentDark} 100%)`
          : glass.sheet,
        color: primary ? '#fff' : C.text,
        border: primary ? 'none' : `1px solid ${C.border}`,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.35 : 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: primary ? shadows.navActive : shadows.e1,
        padding: 0,
        backdropFilter: primary ? 'none' : glass.blur,
        WebkitBackdropFilter: primary ? 'none' : glass.blur,
        flexShrink: 0,
        // GPU hint
        willChange: 'transform',
      }}
    >
      {children}
    </m.button>
  );
}

const sourceStageActionLabel = (stage, active) => {
  if (!stage) return 'Finish Brew';
  if (!active) {
    if (stage.kind === 'valve') return `Begin ${stage.valve === 'open' ? 'opening' : 'closing'} valve`;
    if (stage.kind === 'finish') return 'Begin drawdown check';
    if (stage.kind === 'pour') return 'Begin pour';
    return 'Begin action';
  }
  if (stage.kind === 'valve') return `Confirm valve ${stage.valve || 'position'}`;
  if (stage.kind === 'finish') return 'Drawdown complete';
  if (stage.kind === 'pour') return 'Pour finished';
  return 'Action finished';
};

const sourceStepName = (stage) => ({
  pour: 'Pour', valve: 'Valve', agitate: 'Action', press: 'Press', dilute: 'Dilute', finish: 'Finish',
}[stage?.kind] || 'Action');

const sourceTriggerLabel = (stage) => {
  const trigger = stage?.trigger;
  if (trigger?.type === 'elapsed') return `@${formatMMSS(trigger.seconds * 1000)}`;
  if (trigger?.type === 'after') return trigger.seconds > 0
    ? `${formatMMSS(trigger.seconds * 1000)} after confirmation`
    : 'after confirmation';
  if (trigger?.type === 'condition') return 'confirm condition';
  return 'when ready';
};

function useConfirmedSourceTimer(recipe, {
  sourceTimerState = null,
  onSourceTimerStateChange,
  sourceTimerBinding = null,
  onReplaceSourceTimerState,
} = {}) {
  const projection = recipe.sourceProjection;
  const record = projection.sourceExecution;
  const binding = useMemo(() => ({
    sourceId: projection.sourceId,
    sourceRevision: projection.sourceRevision,
    sourceConfiguration: projection.sourceConfiguration,
    configurationKey: projection.configurationKey,
    fingerprint: projection.sourceFingerprint || null,
    dose: projection.coffeeGrams,
    ...(sourceTimerBinding || {}),
  }), [projection, sourceTimerBinding]);
  const source = useManualSourceBrewTimer(record, {
    initialState: sourceTimerState,
    onStateChange: onSourceTimerStateChange,
    sourceIdentity: binding,
  });
  const restoredPauseStartedAtMs = Number.isFinite(sourceTimerState?.sharedTimerPauseStartedAtMs)
    ? sourceTimerState.sharedTimerPauseStartedAtMs : null;
  const [phase, setPhase] = useState(() => source.done
    ? 'done'
    : restoredPauseStartedAtMs != null && source.running
      ? 'paused'
      : source.running ? 'running' : 'idle');
  const [pauseStartedAtMs, setPauseStartedAtMs] = useState(restoredPauseStartedAtMs);

  useEffect(() => {
    if (source.done) setPhase('done');
    else if (source.running && phase === 'idle') setPhase('running');
  }, [source.done, source.running, phase]);

  const pausedView = phase === 'paused' && Number.isFinite(pauseStartedAtMs)
    ? manualBrewView(record, source.state, pauseStartedAtMs, binding)
    : null;
  const timerView = pausedView || source;
  const timerStage = timerView.stage;
  const stageIndex = timerStage ? record.stages.indexOf(timerStage) : Math.max(0, record.stages.length - 1);
  const timerSteps = useMemo(() => {
    const displayById = new Map(sourceTimerDisplayStages(recipe).map((stage) => [stage.id, stage]));
    return record.stages.map((stage, index) => {
      const displayStage = displayById.get(stage.id) || stage;
      const water = displayStage.water && Number.isFinite(displayStage.water.value)
        ? displayStage.water
        : Number.isFinite(displayStage.waterToGrams)
          ? { value: displayStage.waterToGrams, unit: 'g' }
          : Number.isFinite(displayStage.waterToMilliliters)
            ? { value: displayStage.waterToMilliliters, unit: 'mL' }
            : null;
      return {
        index,
        startSeconds: stage.trigger?.type === 'elapsed' && Number.isFinite(stage.trigger.seconds)
          ? stage.trigger.seconds : 0,
        durationSeconds: Number.isFinite(stage.durationSeconds) ? stage.durationSeconds : null,
        openEnded: !Number.isFinite(stage.durationSeconds),
        step: {
          ...stage,
          ...displayStage,
          name: sourceStepName(stage),
          action: displayStage.label,
          ...(water ? { water, waterTotal: water.value, waterUnit: water.unit } : {}),
        },
      };
    });
  }, [recipe, record]);
  const currentStep = timerStage ? (timerSteps[stageIndex] || null) : null;
  const activeStartedAt = timerStage ? source.events[`${timerStage.id}:start`] : null;
  const firstWaterAt = source.events['first-water'];
  const countdownDurationMs = timerStage?.trigger?.type === 'elapsed'
    ? timerStage.trigger.seconds * 1000 : 0;
  const stepElapsedMs = timerView.active && Number.isFinite(activeStartedAt) && Number.isFinite(firstWaterAt)
    ? Math.max(0, timerView.elapsedMs - (activeStartedAt - firstWaterAt))
    : timerView.readiness?.status === 'countdown' && Number.isFinite(timerView.readiness.remainingMs)
      ? Math.max(0, countdownDurationMs - timerView.readiness.remainingMs)
      : 0;
  const currentStepDurationMs = Number.isFinite(timerStage?.durationSeconds)
    ? timerStage.durationSeconds * 1000
    : timerView.readiness?.status === 'countdown' && countdownDurationMs > 0
      ? countdownDurationMs
      : 0;
  const globalElapsedMs = phase === 'paused' ? timerView.elapsedMs : source.elapsedMs;
  const totalSeconds = sourceTimerTotalSeconds(recipe);
  const totalMs = totalSeconds == null ? 0 : totalSeconds * 1000;
  const canAct = timerView.active || ['ready', 'checkpoint-passed', 'awaiting-observation'].includes(timerView.readiness?.status);

  const start = useCallback(() => {
    if (source.running) setPhase('running');
    else setPhase('countdown');
  }, [source.running]);
  const beginRunning = useCallback((atMs) => {
    source.act('start', atMs);
    setPhase('running');
  }, [source]);
  const pause = useCallback(() => {
    if (phase !== 'running') return;
    const pausedAtMs = Date.now();
    setPauseStartedAtMs(pausedAtMs);
    onSourceTimerStateChange?.({ ...source.state, sharedTimerPauseStartedAtMs: pausedAtMs });
    setPhase('paused');
  }, [onSourceTimerStateChange, phase, source.state]);
  const resume = useCallback(() => {
    if (phase !== 'paused' || !Number.isFinite(pauseStartedAtMs)) return;
    const shifted = resumeSourceTimerState({ ...source.state, sharedTimerPauseStartedAtMs: pauseStartedAtMs }, Date.now());
    if (shifted) onReplaceSourceTimerState?.(shifted);
  }, [onReplaceSourceTimerState, pauseStartedAtMs, phase, source.state]);
  const advance = useCallback(() => {
    if (!canAct) return;
    source.act(timerView.active ? 'complete' : 'start');
  }, [canAct, source, timerView.active]);
  const finish = useCallback(() => {
    if (source.stage) return null;
    const next = source.act('finish');
    return next?.events?.['extraction:complete'] == null ? null : source.elapsedMs;
  }, [source]);
  const rewind = useCallback(() => source.act('undo'), [source]);
  const cancelCountdown = useCallback(() => setPhase((current) => (current === 'countdown' ? 'idle' : current)), []);
  const reset = useCallback(() => {
    onReplaceSourceTimerState?.(initialManualBrewState(record, binding));
  }, [binding, onReplaceSourceTimerState, record]);
  const readGlobalMs = useCallback(() => globalElapsedMs, [globalElapsedMs]);
  const readStepMs = useCallback(() => stepElapsedMs, [stepElapsedMs]);
  const completionAtMs = source.events['extraction:complete'] ?? null;

  return {
    phase,
    stepIndex: stageIndex,
    timerSteps,
    currentStep,
    currentStepDurationMs,
    globalElapsedMs,
    stepElapsedMs,
    totalMs,
    readGlobalMs,
    readStepMs,
    start,
    beginRunning,
    pause,
    resume,
    finish,
    skipForward: advance,
    rewind,
    reset,
    cancelCountdown,
    completionKind: source.done ? 'userFinished' : null,
    completionElapsedMs: source.done ? source.elapsedMs : null,
    completionAtMs,
    isReady: source.restoration.accepted,
    sourceMode: 'confirmed',
    sourceReadiness: timerView.readiness,
    sourceActive: timerView.active,
    sourceCanUndo: source.canUndo,
    sourceActionLabel: sourceStageActionLabel(timerStage, timerView.active),
    sourceActionDisabled: !canAct,
    sourceEvents: source.events,
    sourceCorrections: source.corrections,
  };
}

const scaleBannerStyle = { width: '100%', boxSizing: 'border-box', borderRadius: 16, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'center', fontWeight: 800, fontSize: 16, color: '#fff' };
const brewActionStyle = { minHeight: 44, padding: '10px 18px', borderRadius: radius.pill, fontFamily: fonts.body, fontSize: 14, fontWeight: 700, cursor: 'pointer' };
const primaryBrewAction = { ...brewActionStyle, border: `1px solid ${C.accent}`, background: C.accent, color: '#fff' };
const secondaryBrewAction = { ...brewActionStyle, border: `1px solid ${C.accentLight}`, background: C.amberBg, color: C.accentText };

function LiftBanner({ cue, previous }) {
  return (
    <div data-lift-banner style={{ width: '100%', fontVariantNumeric: 'tabular-nums' }}>
      <div style={{ ...scaleBannerStyle, background: cue.ready ? C.accentText : C.greenText, justifyContent: 'space-between' }}>
        <span role={cue.ready ? 'status' : 'timer'}>{cue.title}</span>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{cue.detail}</span>
      </div>
      {previous && (
        <div data-prior-lift style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 9, color: C.textMuted, fontSize: 14, fontWeight: 600 }}>
          <History size={16} aria-hidden="true" />
          <span>Last {previous.dose} g brew · {previous.confirmed ? 'lifted' : 'finished'} at {formatCompletedTime(previous.elapsedMs)}
            {previous.rating != null && <strong style={{ color: C.text }}> · {previous.rating}/5</strong>}
          </span>
        </div>
      )}
    </div>
  );
}

const BrewTimerShell = ({
  open, recipe, bean, tastings, priorBrew, reportedGrind = null, attemptId = null, revisionId = null, onClose, onStartTasting, onOpenRuphus, onSaveTimingEvent,
  sourceTimerState = null, sourceTimerBinding = null, timerOverride = null, restoredSession = null,
}) => {
  const { user } = useAuthContext();
  const timerOwner = user?.uid || 'demo';
  // Filled below once the scale exists; the timer asks it before each step ends.
  const holdStepRef = useRef(null);
  const pourReachedRef = useRef(null);
  const stepEndMsRef = useRef(null);
  const standardTimer = useBrewTimer(recipe, attemptId, { sourceTimerState, sourceTimerBinding, restoredSession, holdStepRef, pourReachedRef, stepEndMsRef });
  const timer = timerOverride || standardTimer;
  const {
    phase, stepIndex, timerSteps, currentStep, currentStepDurationMs,
    globalElapsedMs, stepElapsedMs, totalMs,
    readGlobalMs, readStepMs, getClockSnapshot,
    start, beginRunning, pause, resume, finish, skipForward, rewind, reopenPreviousStep, reset, completionKind, completionElapsedMs, completionAtMs,
    isReady,
  } = timer;
  const temperature = useTemperature();
  const sourceProjection = recipe?.sourceProjection || null;
  const isConfirmedSource = timer.sourceMode === 'confirmed';
  const suppressStepAlert = useBrewTimerAlerts(open, phase, stepIndex, timer.sourceReadiness?.status);
  const doseGrams = Number(recipe?.coffeeGrams ?? sourceProjection?.coffeeGrams);
  // A recovered or already-started brew never waits for the scale.
  const canHoldForScale = !restoredSession && !Number.isFinite(sourceTimerState?.events?.['first-water']);
  const scaleBrew = useScaleBrew({
    open, phase, stepIndex, timerSteps, beginRunning, readGlobalMs, canHold: canHoldForScale, doseGrams,
  });
  const scale = scaleBrew.scale;
  const scaleLive = scaleBrew.stage === 'live' && (phase === 'running' || phase === 'paused');
  // Without a scale, "Pour done" says when the last pour ended, in ms into its
  // step. The lift then keeps the recipe's own wait after that.
  const [pourDoneMs, setPourDoneMs] = useState(() =>
    Number.isFinite(restoredSession?.pourDoneMs) ? restoredSession.pourDoneMs : null);
  const liftGap = isConfirmedSource ? null : liftGapSeconds(recipe, timerSteps);
  const drainCue = timerSteps?.at(-1)?.step?.drawdownCue;
  const lastPourIndex = liftGap ? timerSteps.length - 2 : drainCue ? timerSteps.length - 1 : null;
  const brewing = phase === 'running' || phase === 'paused';
  if (pourDoneMs != null && (!brewing || stepIndex < lastPourIndex)) setPourDoneMs(null);
  const canMarkPourDone = brewing && !scaleLive && lastPourIndex != null && stepIndex >= lastPourIndex && pourDoneMs == null;
  const liftEndMs = !scaleLive ? liftGap != null && pourDoneMs != null && stepIndex === lastPourIndex ? pourDoneMs + liftGap * 1000 : null : liftStepEndMs({
    step: currentStep?.step, stepStartMs: globalElapsedMs - stepElapsedMs, nowMs: globalElapsedMs,
    target: scaleBrew.target, targetAtMs: scaleBrew.lastTargetMs, lastFlowMs: scaleBrew.lastFlowMs,
    grams: scale.grams, connected: scale.status === 'connected',
  });
  useLayoutEffect(() => {
    stepEndMsRef.current = liftEndMs;
    pourReachedRef.current = !scaleLive || scale.status !== 'connected' ? null
      : timerSteps?.[stepIndex + 1]?.step?.startOnTarget ? scaleBrew.reached[stepIndex]
        // Pouring before the kettle countdown ends starts that pour's step.
        : currentStep?.step?.coolingTarget ? nextPourStartedAt(scale.samplesRef.current, Date.now() - readStepMs())
          : null;
    holdStepRef.current = scaleLive
      ? (index) => holdForPour({
        timerSteps, stepIndex: index, target: scaleBrew.target, reachedAtMs: scaleBrew.reached,
        grams: scale.grams, idleMs: scaleBrew.pourIdleMs(), connected: scale.status === 'connected',
      })
      : null;
  });

  const ringRef = useRef(null);
  const pillsScrollRef = useRef(null);
  // null, 'close' (stop the brew), or 'scale' (restart the brew with a scale).
  const [confirmClose, setConfirmClose] = useState(null);
  const [saveState, setSaveState] = useState(() => restoredSession?.phase === 'done'
    ? ['saved', 'ephemeral', 'unlearned'].includes(restoredSession.saveState) ? restoredSession.saveState : 'failed'
    : null);
  const [chilled, setChilled] = useState(false);
  const sessionRef = useRef(restoredSession?.timingContext || null);
  const [finishedCup, setFinishedCup] = useState(restoredSession?.phase === 'done' ? restoredSession.timingContext : null);
  const reportedRef = useRef(restoredSession?.phase === 'done');
  const isFinalStep = !!timerSteps && stepIndex + 1 >= timerSteps.length;
  const guideState = resolveGuideState(globalElapsedMs, totalMs);
  const earlyLift = glitchLiftWindow(sourceProjection);
  const leaves = recipe?.technique === 'leaves-v60-card' || sourceProjection?.sourceId?.startsWith('leaves-pinn-wave-');
  const guideRangeSeconds = earlyLift ? [earlyLift.minSeconds, earlyLift.maxSeconds] : Array.isArray(recipe?.guideRangeSeconds)
    && recipe.guideRangeSeconds.length === 2
    && recipe.guideRangeSeconds.every(Number.isFinite)
    ? recipe.guideRangeSeconds
    : null;
  const hasGuideWindow = Boolean(guideRangeSeconds || totalMs > 0);
  const guideWindowMs = guideRangeSeconds?.map((seconds) => seconds * 1000) || (totalMs > 0 ? [totalMs, totalMs] : [0, 0]);
  const guideWindowStarted = hasGuideWindow && globalElapsedMs >= guideWindowMs[0];
  const guideWindowPassed = hasGuideWindow && globalElapsedMs > guideWindowMs[1];
  const guideWindowText = guideRangeSeconds
    ? `${formatMMSS(guideWindowMs[0])}–${formatMMSS(guideWindowMs[1])}`
    : totalMs > 0 ? formatMMSS(totalMs) : null;
  const finishIsPull = recipeEndsWithPull(recipe);
  const pullNoun = pullTarget(recipe);
  // A timed lift starts at the last step. A scale hold shifts both ends
  // of the window equally, and a single lift cue has no window duration.
  const timedLift = finishIsPull && !isConfirmedSource && totalMs > 0 && timerSteps?.length > 0;
  // Once the last pour's end is known, the lift moves with it.
  const liftShiftMs = Number.isFinite(liftEndMs) ? liftEndMs - currentStepDurationMs : 0;
  const liftTextShiftMs = timedLift ? (timer.heldMs || 0) + liftShiftMs : 0;
  const stepLengthMs = pourDoneMs != null && liftEndMs != null ? liftEndMs : currentStepDurationMs;
  const liftDeadlineMs = Math.round((totalMs + liftShiftMs) / 1000) * 1000;
  // The bed decides this lift, so times read as a guide and never as "now".
  const bedLift = timedLift && liftsOnBed(timerSteps);
  const instantLift = timedLift && timerSteps.at(-1).openEnded;
  const liftAtText = instantLift ? formatMMSS(liftDeadlineMs) : timedLift
    ? `${formatMMSS(liftDeadlineMs - timerSteps.at(-1).durationSeconds * 1000)}–${formatMMSS(liftDeadlineMs)}` : guideWindowText;
  const liftHint = bedLift ? `Lift at a thin layer of water · ~${liftAtText}` : timedLift ? `Lift at ${liftAtText}` : null;
  // Wave recipes without a clock cut finish when the bed drains. Keep
  // the projected time visible without calling for an early lift. Under 12g
  // that time is a limit.
  const waveDrainHint = drainCue?.hint || (recipe?.device === 'kalita' && !recipe.isIced && !finishIsPull && !isConfirmedSource && guideWindowText
    ? `Lift when the flow slows to drips · ${kalitaDrainedBy(recipe) ? 'by ' : '~'}${guideWindowText}` : null);
  // A drain with no published length: the brewer says when it is done.
  const untilDrained = drainsUntilDone(timerSteps?.at(-1)?.step)
    || (isConfirmedSource && recipe.sourceProjection?.sourceSnapshot?.timedAtSourceDoseOnly === true);
  const scaleFinishHint = timer.holding && timerSteps?.[stepIndex + 1]?.step?.startOnTarget
    ? `Finish pouring to start ${timerSteps[stepIndex + 1].step.coolingTarget ? 'cooling' : 'the steep'}`
    : bedLift && liftEndMs === Infinity && timer.holding ? 'Finish this pour. The lift counts from its end.'
    : timedLift && timer.holding && !bedLift ? 'Finish this pour before the center pour'
    : liftHint || waveDrainHint || (guideWindowText && !isConfirmedSource ? `Expected drawdown ${guideWindowText}` : null)
    || (untilDrained ? 'Finish when it has drained' : null);

  const beanId = bean?.id;
  const existingSession = restoredSession?.timingContext?.sessionId || attemptId;
  const timingContext = useMemo(() => {
    if (!open || !recipe || !beanId) return null;
    return timerHistoryContext(beanId, recipe, existingSession);
  }, [open, recipe, beanId, existingSession]);
  const memory = useBrewMemory(bean?.handBrewTimingMemory,
    priorBrew === undefined && timingContext?.liftSchedule ? timingContext : null);
  const previous = useMemo(() => liftReference(priorBrew ?? memory?.event, tastings),
    [priorBrew, memory?.event, tastings]);

  // Freeze the effective render-time recipe as the session opens. This is
  // after HandBrewModal's dose scaling/iced transform and cannot be polluted
  // by later regeneration or a changed dose control.
  useEffect(() => {
    if (!open) {
      sessionRef.current = null;
      reportedRef.current = false;
      setFinishedCup(null);
      setSaveState(null);
      setChilled(false);
      return;
    }
    if (!sessionRef.current && timingContext) {
      sessionRef.current = {
        ...timingContext,
        sessionId: attemptId || globalThis.crypto?.randomUUID?.() || `brew-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        attemptId,
        revisionId,
        ...(reportedGrind ? { actualGrind: reportedGrind } : {}),
        createdAt: Date.now(),
      };
    }
  }, [open, timingContext, reportedGrind, attemptId, revisionId]);

  const savedCup = ['saved', 'unlearned'].includes(saveState) && completionKind !== 'skipped'
    ? finishedCup : null;
  const chatAboutBrew = savedCup && onOpenRuphus ? () => {
    clearBrewTimerSession(timerOwner);
    onOpenRuphus(brewLaunch(savedCup));
  } : null;
  const startTastingFromTimer = onStartTasting && saveState !== 'failed' && saveState !== 'saving'
    ? () => {
      clearBrewTimerSession(timerOwner);
      onStartTasting(bean?.id, savedCup ? { method: journalSlot(savedCup), brewSessionId: savedCup.sessionId } : null);
    }
    : null;
  useBrewLiveActivity({
    open, timer, recipe, bean, sessionRef, attemptId, chilled,
    // "Rate this cup" only appears once the iced chill is confirmed.
    onRateCup: recipe?.isIced && !chilled ? null : startTastingFromTimer,
    stepEndMs: liftEndMs,
    liftTextShiftMs,
    pourEndKey: pourDoneMs ?? (Number.isFinite(liftEndMs) ? scaleBrew.lastTargetMs ?? scaleBrew.lastFlowMs : null),
  });

  // Store structural clock changes so a reclaimed WebView can reopen the
  // same bean brew. Confirmed source timers use their own attempt state.
  // Recovery runs without the scale. Treat its last pour end like a manual tap.
  const savedPourDoneMs = scaleLive && liftGap && Number.isFinite(liftEndMs)
    ? liftEndMs - liftGap * 1000 : pourDoneMs;
  useEffect(() => {
    if (!open || timerOverride || !['running', 'paused', 'done'].includes(phase)) return;
    const save = () => writeBrewTimerSession(timerOwner, {
      ...getClockSnapshot(),
      pourDoneMs: savedPourDoneMs,
      recipe,
      bean: bean ? {
        id: bean.id,
        name: bean.name,
        roasterName: bean.roasterName,
        productPhotoUrl: bean.productPhotoUrl,
        photoUrl: bean.photoUrl,
      } : null,
      timingContext: sessionRef.current,
      saveState,
    });
    save();
    document.addEventListener('visibilitychange', save);
    return () => document.removeEventListener('visibilitychange', save);
  }, [open, timerOverride, phase, stepIndex, recipe, bean, saveState, getClockSnapshot, savedPourDoneMs, timerOwner]);

  const persistCompletion = useCallback(async () => {
    const scaleSummary = scaleBrew.finishSummary(Math.round(completionAtMs ?? Date.now()));
    const session = sessionRef.current;
    if (!session || !completionKind) {
      setSaveState('ephemeral');
      return;
    }
    setSaveState('saving');
    const measuredElapsedMs = completionElapsedMs ?? readGlobalMs();
    const sourceFinishAtMs = sourceProjection ? Math.round(completionAtMs ?? Date.now()) : completionAtMs;
    const sourceActualElapsedMs = sourceProjection ? Math.max(0, Math.round(measuredElapsedMs)) : measuredElapsedMs;
    const sourceEvents = isConfirmedSource
      ? timer.sourceEvents
      : sourceProjection
        ? {
            'first-water': Math.max(0, sourceFinishAtMs - sourceActualElapsedMs),
            'extraction:complete': Math.max(0, sourceFinishAtMs),
          }
        : null;
    const status = await saveBrewTimingEvent(onSaveTimingEvent, {
      ...session, recipe,
      actualElapsedMs: sourceActualElapsedMs,
      completionKind,
      ...(sourceProjection ? {
        timingRecordVersion: 2,
        sourceId: sourceProjection.sourceId,
        sourceRevision: sourceProjection.sourceRevision,
        sourceConfiguration: sourceProjection.sourceConfiguration,
        clockOrigin: sourceProjection.clock?.origin || null,
        sourceEvents,
        sourceCorrections: isConfirmedSource ? timer.sourceCorrections : [],
      } : {}),
      ...(scaleSummary ? { scaleSummary } : {}),
    });
    if (sessionRef.current === session) {
      setFinishedCup(session);
      setSaveState(status);
    }
  }, [completionAtMs, completionElapsedMs, completionKind, isConfirmedSource, onSaveTimingEvent, readGlobalMs, recipe, scaleBrew, sourceProjection, timer.sourceCorrections, timer.sourceEvents]);

  useEffect(() => {
    if (phase !== 'done' || reportedRef.current) return;
    reportedRef.current = true;
    persistCompletion();
  }, [phase, persistCompletion]);

  // Auto-start countdown when the timer opens with a valid recipe.
  useEffect(() => {
    if (!open) {
      if (phase !== 'idle') reset();
      return;
    }
    if (!isReady) return;
    if (phase === 'idle' && !scaleBrew.holdStart) start();
  }, [open, isReady, phase, start, reset, scaleBrew.holdStart]);

  // Screen wake lock — acquire during running, release on pause/done/unmount.
  // Re-acquire on foreground (visibilitychange) because iOS auto-releases the
  // sentinel when the page is hidden.
  const keepAwake = phase === 'running' || (open && scaleBrew.holdStart);
  useEffect(() => {
    if (!keepAwake) {
      releaseWakeLock();
      return;
    }
    acquireWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      releaseWakeLock();
    };
  }, [keepAwake]);

  // Ring animation loop — reads Date.now-derived elapsed directly from the
  // hook's refs every frame, NOT from React state. This is the only way to
  // get a true 60fps ring without the effect being torn down every tick.
  // Intentionally does NOT depend on `stepElapsedMs` — deps are only the
  // structural values that truly require a restart.
  useEffect(() => {
    if (phase !== 'running' && phase !== 'paused') return;
    if (!ringRef.current) return;
    let raf = 0;
    const paint = () => {
      const stepMs = readStepMs();
      const timing = resolveStepTiming({
        isFinalStep,
        nominalDurationMs: stepLengthMs,
        totalMs,
        globalElapsedMs: readGlobalMs(),
        stepElapsedMs: stepMs,
      });
      const p = Math.min(1, Math.max(0, stepMs / timing.durationMs));
      if (ringRef.current) {
        ringRef.current.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - p));
      }
      // Keep painting while running; on pause the paused value is frozen
      // by readStepMs() anyway, but we can stop scheduling to save cycles.
      if (phase === 'running') {
        raf = requestAnimationFrame(paint);
      }
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [phase, stepLengthMs, totalMs, stepIndex, isFinalStep, readGlobalMs, readStepMs]);

  // Flicker-free ring reset on step boundary. Must run synchronously before
  // the next paint. We compute the new step's correct starting offset from
  // live refs rather than snapping blindly to full — this eliminates a
  // one-frame visual flash where the rAF closure from the previous effect
  // instance might paint an incorrect (old duration / new startedAt)
  // combination between the reducer commit and the new rAF effect mounting.
  useLayoutEffect(() => {
    if (!ringRef.current) return;
    ringRef.current.style.transition = 'none';
    const stepMs = readStepMs();
    const timing = resolveStepTiming({
      isFinalStep,
      nominalDurationMs: stepLengthMs,
      totalMs,
      globalElapsedMs: readGlobalMs(),
      stepElapsedMs: stepMs,
    });
    const p = Math.min(1, Math.max(0, stepMs / timing.durationMs));
    ringRef.current.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - p));
    // force reflow
    void ringRef.current.getBoundingClientRect();
    ringRef.current.style.transition = '';
  }, [stepIndex, stepLengthMs, totalMs, isFinalStep, readGlobalMs, readStepMs]);

  // Auto-scroll the step pills row to keep the current step visible.
  useEffect(() => {
    if (!pillsScrollRef.current) return;
    const pillNode = pillsScrollRef.current.querySelector(`[data-step-index="${stepIndex}"]`);
    if (pillNode && typeof pillNode.scrollIntoView === 'function') {
      pillNode.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [stepIndex]);

  const scaleSummary = scaleBrew.summary;
  const lastCurve = useMemo(() => {
    if (!scaleSummary || !timingContext) return null;
    return lastScaleCurve(bean.handBrewTimingMemory, { device: timingContext.device, mode: timingContext.mode, beforeMs: scaleSummary.firstWaterAtMs });
  }, [scaleSummary, timingContext, bean]);

  const overlayRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      if (trigger?.isConnected) trigger.focus?.({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;

  // Recipe is missing required timer data — refuse to render the timer.
  if (!isReady) {
    return createPortal(
      <div ref={overlayRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Timer unavailable" style={{
        position: 'fixed',
        inset: 0,
        background: C.bg,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
        zIndex: 1001,
      }}>
        <div style={{ fontSize: 16, color: C.text, textAlign: 'center', marginBottom: 16, fontFamily: fonts.body }}>
          This recipe is missing timer data.
        </div>
        <div style={{ fontSize: 13, color: C.textMuted, textAlign: 'center', marginBottom: 24, fontFamily: fonts.body }}>
          Try regenerating it to get a timer-ready version.
        </div>
        <button
          onClick={onClose}
          style={{
            padding: '12px 24px', borderRadius: radius.md,
            background: C.accent, color: '#fff', border: 'none',
            fontSize: 15, fontWeight: 600, fontFamily: fonts.body, cursor: 'pointer',
          }}
        >
          Close
        </button>
      </div>,
      document.body
    );
  }

  const handleCloseRequest = () => {
    if (phase === 'done' && (saveState === 'failed' || saveState === 'saving')) {
      setConfirmClose('unsaved');
      return;
    }
    if (phase === 'countdown' || phase === 'running' || phase === 'paused') {
      setConfirmClose('close');
      return;
    }
    clearBrewTimerSession(timerOwner);
    onClose?.();
  };

  const handleConfirmClose = () => {
    reset();
    setConfirmClose(null);
    clearBrewTimerSession(timerOwner);
    if (confirmClose === 'scale') {
      scaleBrew.openPair();
      return;
    }
    onClose?.();
  };

  const handleSkipForward = () => {
    suppressStepAlert();
    haptic.heavy().catch(() => {});
    skipForward();
  };

  const handleFinishBrew = () => {
    haptic.success().catch(() => {});
    if (showLift) {
      const lifted = { ...sessionRef.current, liftConfirmed: true };
      if (sessionRef.current) sessionRef.current = lifted;
      setFinishedCup(lifted);
    }
    finish('userFinished');
  };

  const handleSourceAction = () => {
    suppressStepAlert();
    haptic.medium().catch(() => {});
    skipForward();
  };

  const handleRewind = () => {
    suppressStepAlert();
    haptic.medium().catch(() => {});
    setPourDoneMs(null);
    rewind();
  };

  // The pour can outlast the planned lift. Then the lift cue came too early, so
  // go back to the pour and count from now.
  const handlePourDone = () => {
    haptic.medium().catch(() => {});
    if (isFinalStep && liftGap != null) {
      suppressStepAlert();
      reopenPreviousStep();
    }
    setPourDoneMs(readStepMs());
  };

  const handlePauseToggle = () => {
    if (phase === 'running') {
      haptic.light().catch(() => {});
      pause();
    } else if (phase === 'paused') {
      haptic.light().catch(() => {});
      resume();
    }
  };

  const prebrew = phase === 'idle' || phase === 'countdown';
  // The 3-2-1 countdown is short, so most taps on the pill land after the clock
  // started. A brew the scale can still own restarts (after a confirm) and pairs.
  const canPairNow = prebrew && canHoldForScale;
  const canRestartForScale = canHoldForScale && !isConfirmedSource && !scaleLive
    && (phase === 'running' || phase === 'paused');
  const scalePillActive = canPairNow || canRestartForScale || (scaleLive && ['lost', 'silent'].includes(scale.status));
  const showScalePill = scale.available && (canPairNow || canRestartForScale || scaleLive);
  const handleScalePill = () => {
    if (scaleLive && ['lost', 'silent'].includes(scale.status)) {
      scale.reconnect();
      return;
    }
    if (canRestartForScale) {
      setConfirmClose('scale');
      return;
    }
    if (!canPairNow || ['connected', 'connecting'].includes(scale.status)) return;
    if (phase === 'countdown') (timer.cancelCountdown || reset)();
    scaleBrew.openPair();
  };
  const scaleTarget = scaleBrew.target;
  const scaleGrams = scale.grams ?? 0;
  const scaleState = scaleLive ? targetState(scaleGrams, scaleTarget?.targetG) : null;
  const isLastPour = scaleTarget && scaleTarget === scaleBrew.targets[scaleBrew.targets.length - 1];
  const nextPour = scaleTarget ? scaleBrew.targets[scaleBrew.targets.indexOf(scaleTarget) + 1] : null;
  const stepAfterPours = scaleLive ? stepAfterLastPour(timerSteps, scaleBrew.targets, stepIndex) : null;
  const scalePourDone = scaleState === 'reached' || scaleState === 'over' || (isLastPour && scaleBrew.lastTargetMs != null);
  const timedCue = !isConfirmedSource
    ? activePourCue(recipe, currentStep, stepElapsedMs, scaleLive ? scalePourDone : pourDoneMs != null ? true : null)
    : null;
  // The scale already shows the cumulative goal. A nominal addition (e.g.
  // another 80g after an overshoot) would send the brewer past that goal.
  const pourStep = currentStep?.step;
  const scalePourAction = scaleLive && pourStep?.pourPath && !timedCue?.name
    ? `${formatMMSS(currentStep.startSeconds * 1000)}–${formatMMSS((currentStep.startSeconds + pourStep.durationSeconds) * 1000)} · ${pourStep.pourPath}`
    : null;
  // The Switch must open before its lift countdown. The SD1 has no
  // published pour duration, so there is no automatic Drawdown step.
  const beforeLift = stepIndex === timerSteps?.length - 2;
  const showLift = timedLift && brewing && (isFinalStep || (beforeLift && (
    timedCue?.name === 'Drawdown' || (isLastPour && scaleLive && scalePourDone)
    || (pourStep?.kind === 'valve' && pourStep.valve === 'open')
    || (!scaleLive && pourStep?.kind === 'pour' && !pourStep.durationSeconds)
  )));
  const cue = showLift ? liftCue({
    elapsedMs: globalElapsedMs, deadlineMs: liftDeadlineMs,
    windowSeconds: timerSteps.at(-1).durationSeconds || 0, bedLift, filter: pullNoun === 'paper filter',
  }) : null;
  const liftNow = isFinalStep && cue?.ready;
  const leavesAction = leaves && liftNow ? 'Lift the dripper now, even if water remains.'
    : leaves && scaleLive && scaleTarget && !scalePourDone && timedCue?.remainingMs <= 0
      ? `Continue ${isLastPour ? 'in the center' : stepIndex === 1 && sourceProjection ? 'in small circles' : 'the spiral'} to ${scaleTarget.targetG} g.`
      : null;
  // Once the banner owns the clock, keep the guidance about the bed.
  const liftAction = !showLift ? null
    : !isFinalStep ? (recipe.device === 'sd1' && scaleLive ? 'Let the coffee drain through the filter.' : null)
    : !liftNow ? 'Let the coffee drain until the lift cue.'
    : recipe.technique === 'mameya-three-pour' ? 'Lift the dripper even if water remains above the grounds.'
    : recipe.technique === 'glitch-v60-guide' && !bedLift ? timerSteps.at(-2)?.step?.drawdownAction
    : recipe.device === 'sd1' ? 'Lift the paper filter out of the SD1.'
    : shiftClockTimes(pourStep?.action, liftTextShiftMs);
  const sourceActionDisabled = isConfirmedSource && currentStep && (timer.sourceActionDisabled || phase === 'paused');
  const currentStepRemainingMs = resolveStepTiming({
    isFinalStep,
    nominalDurationMs: stepLengthMs,
    totalMs,
    globalElapsedMs,
    stepElapsedMs,
  }).remainingMs;
  const coolingTarget = pourStep?.coolingTarget ?? timedCue?.coolingTarget;
  const cooling = coolingTarget != null;
  const scaleRingColor = phase === 'paused' ? C.accentLight : scaleState === 'reached' ? C.green : scaleState === 'over' ? C.amber : C.accent;

  const beanName = bean?.name || bean?.roasterName || '';
  const beanPhoto = bean?.productPhotoUrl || bean?.photoUrl || null;

  // Accent color for paused state
  const ringStrokeColor = phase === 'paused' ? C.accentLight : C.accent;
  const completionOverlayVisible = phase === 'done';

  return createPortal(
    <div
      data-brew-timer-overlay
      ref={overlayRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Brew timer"
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (confirmClose) setConfirmClose(null);
        else handleCloseRequest();
      }}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        background: C.bg,
        display: 'flex',
        flexDirection: 'column',
        zIndex: 1001,
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        fontFamily: fonts.body,
      }}
    >
      <style>{`
        @keyframes brewCountdownPulse {
          0%   { transform: scale(0.3) rotate(-8deg); opacity: 0; }
          40%  { transform: scale(1.12) rotate(2deg); opacity: 1; }
          70%  { transform: scale(0.97) rotate(-1deg); }
          100% { transform: scale(1) rotate(0deg); opacity: 1; }
        }
        @keyframes brewRingGlow {
          0%, 100% { filter: drop-shadow(0 0 6px rgba(168,106,56,0.25)); }
          50% { filter: drop-shadow(0 0 14px rgba(168,106,56,0.45)); }
        }
        .brew-pills::-webkit-scrollbar { display: none; }
        @keyframes scaleSpin { to { transform: rotate(360deg); } }
        .scale-spinner { animation: scaleSpin 0.9s linear infinite; }
        .brew-ring-active {
          animation: brewRingGlow 2.4s ease-in-out infinite;
        }
        .brew-header { padding: 12px 16px; }
        .brew-stage { padding: clamp(8px, 100vh - 690px, 28px) 20px 16px; }
        .brew-cue { max-width: 300px; line-height: 1.5; }
        .brew-controls { padding: 12px 0 8px; }
        /* iPhone SE: the words and the controls stay whole, the ring gives way. */
        @media (max-height: 700px) {
          .brew-header { padding: 5px 16px; }
          .brew-stage { padding-bottom: 8px; }
          .brew-cue { max-width: none; line-height: 1.35; }
          .brew-controls { padding: 4px 0; }
          [data-flow-card] { padding: 5px 14px !important; }
          [data-pour-chips] > * { padding: 4px 0 !important; }
        }
      `}</style>

      {/* Header — glass chrome */}
      <div className="brew-header" inert={completionOverlayVisible ? true : undefined} aria-hidden={completionOverlayVisible ? true : undefined} style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderBottom: `1px solid ${C.hairline}`,
        background: glass.chrome,
        backdropFilter: glass.blur,
        WebkitBackdropFilter: glass.blur,
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          {beanPhoto && (
            <img
              src={beanPhoto}
              alt=""
              style={{
                width: 34, height: 34, borderRadius: radius.xs,
                objectFit: 'cover', flexShrink: 0,
                border: `1px solid ${C.hairline}`,
                boxShadow: shadows.e1,
              }}
            />
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{
              fontFamily: fonts.heading,
              fontSize: 15,
              fontWeight: 600,
              color: C.text,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              letterSpacing: '-0.01em',
            }}>
              {beanName || 'Brew Timer'}
            </div>
            {recipe?.title && (
              <div style={{
                fontSize: 11,
                color: C.textMuted,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontWeight: 500,
                marginTop: 1,
              }}>
                {recipe.title}
              </div>
            )}
          </div>
        </div>
        {showScalePill && (
          <div style={{ flexShrink: 0, marginLeft: 8 }}>
            <ScaleStatusPill scale={scale} onPress={handleScalePill} disabled={!scalePillActive} />
          </div>
        )}
        <m.button
          onClick={handleCloseRequest}
          aria-label="Close brew timer"
          whileTap={{ scale: 0.9 }}
          transition={spring.snappy}
          style={{
            width: 44, height: 44, borderRadius: '50%',
            background: 'transparent', border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: C.textMuted, flexShrink: 0,
            willChange: 'transform',
          }}
        >
          <X size={20} strokeWidth={2} />
        </m.button>
      </div>

      {/* Main stage */}
      <div className="brew-stage" data-brew-stage style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        position: 'relative',
        overflow: 'hidden',
      }}>
        <div inert={completionOverlayVisible ? true : undefined} aria-hidden={completionOverlayVisible ? true : undefined} style={{ display: 'contents' }}>
        {/* Countdown overlay (covers the rest while active) */}
        {phase === 'countdown' && !scaleBrew.holdStart && <Countdown onDone={beginRunning} />}
        {['connecting', 'lost', 'tare', 'listening'].includes(scaleBrew.stage) && (
          <ScalePrebrew
            stage={scaleBrew.stage}
            scale={scale}
            doseGrams={doseGrams}
            iced={Boolean(recipe?.isIced)}
            timerSteps={timerSteps}
            targets={scaleBrew.targets}
            onTare={scaleBrew.tare}
            onStartNow={scaleBrew.startNow}
            onStartWithout={scaleBrew.startWithoutScale}
            onRetry={scale.reconnect}
          />
        )}

        {scaleLive ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minHeight: 0 }}>
            {scaleBrew.startedToast ? (
              <div role="status" style={{ minHeight: 36, background: C.accentDark, color: '#fff', fontSize: 13, fontWeight: 700, padding: '0 14px', borderRadius: radius.pill, display: 'flex', gap: 8, alignItems: 'center', whiteSpace: 'nowrap', boxShadow: shadows.e2 }}>
                <Check size={14} strokeWidth={3} /> Timer started on your first pour
              </div>
            ) : (
              <div style={{ minHeight: 36, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                <span style={{ ...typeScale.label, color: C.textMuted, letterSpacing: '0.08em' }}>{phase === 'paused' ? 'Paused' : 'Brewing'}</span>
                <span data-brew-elapsed style={{ fontFamily: fonts.heading, fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em', color: C.text, fontVariantNumeric: 'tabular-nums' }}>{formatMMSS(globalElapsedMs)}</span>
              </div>
            )}
            <ScaleRing progress={pourProgress(scaleGrams, scaleBrew.targets, scaleTarget)} color={scaleRingColor}>
              <RingLabel color={scaleState === 'reached' ? C.greenText : C.accentText}>{showLift ? (liftNow ? 'Finish' : 'Drawdown') : timedCue?.name || (cooling && pourStep.name) || stepAfterPours || (!scaleTarget ? 'Water' : scaleTarget.label === 'Bloom' ? 'Bloom pour' : scaleTarget.label)}</RingLabel>
              <BigGrams grams={scale.grams} />
              <RingSub>
                {scale.status === 'connecting' ? 'Scale reconnecting'
                  : ['silent', 'lost'].includes(scale.status) ? 'Scale not connected · tap it above'
                  : !scaleTarget ? ''
                  : scaleState === 'over' ? `of ${scaleTarget.targetG} g · ${Math.round(scaleGrams - scaleTarget.targetG)} g over`
                    : scaleState === 'reached' ? `of ${scaleTarget.targetG} g`
                      : `of ${scaleTarget.targetG} g · ${(scaleTarget.targetG - scaleGrams).toFixed(1)} g to go`}
              </RingSub>
            </ScaleRing>
            {!showLift && scaleFinishHint && <div style={{ fontSize: 14, fontWeight: 700, color: C.textMuted, fontVariantNumeric: 'tabular-nums' }}>{scaleFinishHint}</div>}
          </div>
        ) : (
        <div data-brew-ring style={{
          position: 'relative',
          height: 'min(280px, calc(100vw - 40px), 34vh)',
          minHeight: 150,
          aspectRatio: '1 / 1',
        }}>
          <svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            className={phase === 'running' ? 'brew-ring-active' : ''}
            style={{ willChange: 'filter' }}
          >
            {/* Hairline track */}
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke={C.hairline}
              strokeWidth={2}
            />
            {/* Accent progress arc */}
            <circle
              ref={ringRef}
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke={ringStrokeColor}
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE}
              transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
              style={{ transition: 'stroke 0.3s ease' }}
            />
            {/* Soft warm bloom layer — static full ring behind the accent arc */}
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke={C.accentSoft}
              strokeWidth={RING_STROKE + 6}
              opacity={0.45}
              style={{ pointerEvents: 'none' }}
            />
          </svg>
          {/* Centered readout */}
          <div data-brew-ring-text style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            gap: 2,
          }}>
            {/* Phase pill */}
            <div style={{
              ...typeScale.label,
              color: phase === 'paused' ? C.textMuted : C.accentText,
              letterSpacing: '0.10em',
              marginBottom: 4,
              transition: 'color 0.3s ease',
            }}>
              {phase === 'paused' ? 'PAUSED' : phase === 'running' ? 'BREWING' : phase === 'idle' ? 'READY' : ''}
            </div>
            {/* Main countdown number */}
            <div data-brew-elapsed style={{
              fontFamily: fonts.heading,
              fontSize: 64,
              fontWeight: 600,
              color: C.text,
              lineHeight: 1,
              letterSpacing: '-0.03em',
            }}>
              {formatMMSS(globalElapsedMs)}
            </div>
            <div style={{
              fontSize: 12,
              color: C.textMuted,
              fontWeight: 500,
              marginTop: 4,
              letterSpacing: '0.01em',
              // A long hint wraps, so it stays inside the round line.
              maxWidth: '70%',
              textAlign: 'center',
              textWrap: 'balance',
            }}>
              {showLift ? (isFinalStep && cue.ready ? 'Finish' : 'Drawdown') : (timedLift ? (bedLift ? `Lift ~${liftAtText}` : liftHint) : waveDrainHint) || (!hasGuideWindow
                ? isConfirmedSource && timer.sourceReadiness?.status === 'awaiting-observation'
                  ? 'waiting for your confirmation'
                  : untilDrained ? 'finish when it has drained' : 'finish on the source condition'
                : guideWindowPassed
                ? `past expected window · +${formatMMSS(globalElapsedMs - guideWindowMs[1])}`
                : guideWindowStarted
                  ? finishIsPull ? (liftNow ? `lift the ${pullNoun} now` : `lift the ${pullNoun} at ${liftAtText}`) : 'in expected window · finish on drawdown'
                  : finishIsPull ? `lift the ${pullNoun} at ${liftAtText}` : `expected drawdown ${guideWindowText}`)}
            </div>
          </div>
        </div>
        )}

        {showLift && <LiftBanner cue={cue} previous={previous} />}

        {brewing && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
          {canMarkPourDone && (
            <button
              onClick={handlePourDone}
              style={cue?.ready ? secondaryBrewAction : primaryBrewAction}
            >
              Pour done
            </button>
          )}
          <button
            onClick={isConfirmedSource && currentStep ? handleSourceAction : handleFinishBrew}
            disabled={sourceActionDisabled}
            aria-label={isConfirmedSource && currentStep ? timer.sourceActionLabel : showLift ? undefined : 'Finish brew'}
            style={sourceActionDisabled ? { ...secondaryBrewAction, opacity: 0.5, cursor: 'default' }
              : cue?.ready ? primaryBrewAction : secondaryBrewAction}
          >
            {isConfirmedSource && currentStep
              ? timer.sourceActionLabel
              : showLift ? (pullNoun === 'dripper' ? 'Dripper Lifted' : 'Filter Lifted')
              : !finishIsPull && (guideWindowStarted || (untilDrained && isFinalStep)) ? 'Finish When Drawdown Ends' : 'Finish Brew'}
          </button>
          </div>
        )}

        {/* Current step name + instruction */}
        <div style={{ textAlign: 'center', padding: scaleLive ? '4px 4px 0' : '12px 8px 6px', width: '100%' }}>
          {!scaleLive && !showLift && <div style={{
            fontFamily: fonts.heading,
            fontSize: 26,
            fontWeight: 600,
            color: C.text,
            marginBottom: 8,
            lineHeight: 1.1,
            letterSpacing: '-0.01em',
          }}>
            {timedCue?.name || currentStep?.step?.name || currentStep?.step?.label || `Step ${stepIndex + 1}`}
            {timedCue?.name === 'Drawdown' && ` · ${formatMMSS(stepElapsedMs - (pourDoneMs ?? (pourStep.pourSeconds ?? pourStep.durationSeconds) * 1000))}`}
          </div>}
          <div className="brew-cue" role="status" aria-live="polite" aria-atomic="true" style={{
            fontSize: 14,
            color: C.textMuted,
            margin: '0 auto',
            fontWeight: 500,
          }}>
            {temperature.text(leavesAction || liftAction || timedCue?.action || scalePourAction || pourStep?.action || '')}
          </div>
          {cooling && (
            <div style={{ ...scaleBannerStyle, background: C.frostSoft, color: '#25546B', marginTop: 8, gap: 6 }}>
              <Thermometer size={20} aria-hidden="true" />
              <span role="status">Cool kettle to {temperature.format(coolingTarget)}</span>
              <span style={{ marginLeft: 'auto', fontSize: 14, fontVariantNumeric: 'tabular-nums' }}>
                {Math.ceil(currentStepRemainingMs / 1000)}s left
              </span>
            </div>
          )}
          {!scaleLive && !showLift && !cooling && currentStep?.step?.waterTotal != null && (
            <div style={{
              marginTop: 12,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 14px',
              borderRadius: radius.pill,
              background: C.accentSoft,
              border: `1px solid ${C.accentLight}`,
              fontSize: 13,
              fontWeight: 700,
              color: C.accentText,
              letterSpacing: '0.01em',
            }}>
              {currentStep.step.waterTotal}{currentStep.step.waterUnit || 'g'} total{pourStep.gramsPerSecond > 0 && !timedCue?.name && ` · pour at ${pourStep.gramsPerSecond} g/s`}
            </div>
          )}
          {isConfirmedSource && timer.sourceReadiness?.status === 'countdown' && (
            <div style={{ ...typeScale.caption, color: C.accentText, marginTop: 8 }}>
              {formatMMSS(timer.sourceReadiness.remainingMs)} until the source checkpoint
            </div>
          )}
          {isConfirmedSource && timer.sourceReadiness?.status === 'awaiting-observation' && (
            <div style={{ ...typeScale.caption, color: C.accentText, marginTop: 8 }}>
              Confirm only when you observe: {temperature.text(timer.sourceReadiness.condition)}
            </div>
          )}
        </div>

        {scaleLive && (
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {cooling || showLift ? null : stepAfterPours ? (
              <div style={{ ...scaleBannerStyle, background: C.accent }}>
                <span role="status">{stepAfterPours}</span>
                {currentStepRemainingMs > 0 && <span style={{ marginLeft: 'auto', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                  {formatMMSS(Math.ceil(currentStepRemainingMs / 1000) * 1000)} {stepAfterPours === 'Steep' ? 'until open' : 'left'}
                </span>}
              </div>
            ) : scalePourDone ? (
              <div role="status" style={{ ...scaleBannerStyle, background: scaleState === 'over' ? C.accentText : C.greenText }}>
                <span>{scaleState === 'over' ? `Over by ${Math.round(scaleGrams - scaleTarget.targetG)} g` : isLastPour ? timedCue?.name === 'Steep' ? 'Steep' : 'Last pour done' : 'Stop pouring'}</span>
                {isLastPour && timedCue?.name === 'Steep' && <span style={{ marginLeft: 'auto', fontSize: 14 }}>{formatMMSS(currentStepRemainingMs)} until open</span>}
                {nextPour && <span style={{ marginLeft: 'auto', fontWeight: 600, fontSize: 13, opacity: 0.9 }}>Next pour at {formatMMSS(nextPour.startSeconds * 1000)}</span>}
              </div>
            ) : (
              <FlowCard gps={scaleBrew.flow} target={pourStep?.gramsPerSecond} />
            )}
            <PourChips targets={scaleBrew.targets} current={stepAfterPours && scalePourDone ? null : scaleTarget} reached={scaleBrew.reached} />
          </div>
        )}

        {/* Step pills */}
        {!scaleLive && <div
          ref={pillsScrollRef}
          className="brew-pills"
          style={{
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            width: '100%',
            padding: '10px 16px',
            scrollbarWidth: 'none',
          }}
        >
          {(timerSteps || []).map((ts, i) => {
            const status = i < stepIndex ? 'done' : i === stepIndex ? 'current' : 'upcoming';
            const timeLabel = isConfirmedSource && status !== 'current'
              ? status === 'done' ? 'confirmed' : sourceTriggerLabel(ts.step)
              : isConfirmedSource && status === 'current'
                ? timer.sourceActive
                  ? 'confirm when finished'
                  : timer.sourceReadiness?.status === 'countdown'
                    ? `${formatMMSS(timer.sourceReadiness.remainingMs)} left`
                    : sourceTriggerLabel(ts.step)
                : timedLift && i === timerSteps.length - 1
                  ? `${bedLift ? '~' : '@'}${liftAtText}`
                : status === 'current'
              ? (showLift ? null
                  : drainCue && timedCue?.name === 'Drawdown' ? 'watch the flow'
                  : untilDrained && isFinalStep ? 'until it drains'
                  : isFinalStep && guideRangeSeconds
                  ? guideWindowPassed
                    ? `+${formatMMSS(globalElapsedMs - guideWindowMs[1])} past window`
                    : guideWindowStarted
                      ? finishIsPull ? `lift the ${pullNoun} now` : 'finish on drawdown'
                      : `${formatMMSS(guideWindowMs[0] - globalElapsedMs)} to window`
                  : isFinalStep && guideState.reached
                    ? `+${formatMMSS(guideState.overtimeMs)} over`
                    : `${formatMMSS(timedCue?.remainingMs ?? currentStepRemainingMs)} left`)
              : `@${formatMMSS(ts.startSeconds * 1000)}`;
            return (
              <div key={i} data-step-index={i}>
                <StepPill
                  label={(status === 'current' && timedCue?.name) || ts.step?.name || ts.step?.label || `Step ${i + 1}`}
                  status={status}
                  timeLabel={timeLabel}
                />
              </div>
            );
          })}
        </div>}

        {/* Controls */}
        <div className="brew-controls" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 20,
          width: '100%',
        }}>
          <ControlButton
            onClick={handleRewind}
            ariaLabel="Previous step"
            disabled={isConfirmedSource ? !timer.sourceCanUndo || phase === 'countdown' : stepIndex === 0 || phase === 'countdown'}
          >
            <SkipBack size={20} strokeWidth={2.5} />
          </ControlButton>
          <ControlButton
            onClick={handlePauseToggle}
            ariaLabel={phase === 'running' ? 'Pause' : 'Resume'}
            primary
            disabled={phase !== 'running' && phase !== 'paused'}
          >
            {phase === 'running'
              ? <Pause size={26} strokeWidth={2.5} />
              : <Play size={26} strokeWidth={2.5} />}
          </ControlButton>
          <ControlButton
            onClick={handleSkipForward}
            ariaLabel="Next step"
            disabled={isConfirmedSource || phase === 'countdown' || isFinalStep}
          >
            <SkipForward size={20} strokeWidth={2.5} />
          </ControlButton>
        </div>
        </div>

        {/* Completion screen overlay */}
        {phase === 'done' && recipe?.isIced && !chilled && (
          <ChillServeScreen postBrewInstruction={temperature.text(recipe?.postBrewSteps?.[0]?.action)} onCoffeeChilled={() => setChilled(true)} onDismiss={() => { clearBrewTimerSession(timerOwner); onClose?.(); }} saveState={saveState} onRetrySave={persistCompletion} />
        )}
        {phase === 'done' && (!recipe?.isIced || chilled) && scaleSummary && (
          <ScaleSummary
            summary={scaleSummary}
            lift={confirmedLift({ actualElapsedMs: globalElapsedMs, completionKind, liftConfirmed: finishedCup?.liftConfirmed, scaleSummary })}
            grind={brewGrind({ actualGrind: finishedCup?.actualGrind || reportedGrind, plan: recipePlan(recipe) })}
            lastCurve={lastCurve}
            totalElapsedMs={globalElapsedMs}
            brewer={brewerName(finishedCup || timingContext || recipe)}
            doseGrams={doseGrams}
            saveState={saveState}
            onRetrySave={persistCompletion}
            onChat={chatAboutBrew}
            onStartTasting={startTastingFromTimer}
            onDone={handleCloseRequest}
          />
        )}
        {phase === 'done' && (!recipe?.isIced || chilled) && !scaleSummary && (
          <CompletionScreen
            recipe={recipe}
            lifted={finishedCup?.liftConfirmed === true && completionKind === 'userFinished'}
            reportedGrind={finishedCup?.actualGrind || reportedGrind}
            totalElapsedMs={globalElapsedMs}
            saveState={saveState}
            onRetrySave={persistCompletion}
            onChat={chatAboutBrew}
            onStartTasting={startTastingFromTimer}
            onDone={handleCloseRequest}
          />
        )}
      </div>

      {scaleBrew.stage === 'pair' && (
        <ScalePairSheet found={scale.found} scanError={scale.scanError} onChoose={scaleBrew.chooseScale} onClose={scaleBrew.closePair} />
      )}

      {/* Close confirmation */}
      {confirmClose && (
        <div style={{
          position: 'absolute',
          inset: 0,
          background: glass.scrim,
          backdropFilter: glass.blurStrong,
          WebkitBackdropFilter: glass.blurStrong,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          zIndex: 3,
        }}>
          {/* Plain DOM + CSS keyframes: framer's animate can stay at opacity 0
              inside a portal in WKWebView (lessons.md), hiding the buttons. */}
          <div
            className="wiz-pop"
            role="alertdialog"
            aria-label={confirmClose === 'unsaved' ? 'Leave before saving?' : confirmClose === 'scale' ? 'Brew with your scale?' : 'Stop the brew?'}
            style={{
              background: glass.sheet,
              borderRadius: radius.xl,
              padding: 28,
              maxWidth: 320,
              width: '100%',
              textAlign: 'center',
              boxShadow: shadows.modal,
              border: `1px solid ${C.hairline}`,
              backdropFilter: glass.blur,
              WebkitBackdropFilter: glass.blur,
            }}
          >
            <div style={{
              fontFamily: fonts.heading,
              fontSize: 24,
              fontWeight: 600,
              color: C.text,
              marginBottom: 8,
              letterSpacing: '-0.01em',
            }}>
              {confirmClose === 'unsaved' ? 'Leave before saving?' : confirmClose === 'scale' ? 'Brew with your scale?' : 'Stop the brew?'}
            </div>
            <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 24, lineHeight: 1.5, fontFamily: fonts.body }}>
              {confirmClose === 'unsaved' ? 'This cup might be missing from your brew history. Stay to check or retry.'
                : confirmClose === 'scale'
                ? 'The timer restarts, then starts on your first pour.'
                : "You'll lose the current timer progress."}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <m.button
                onClick={() => setConfirmClose(null)}
                whileTap={{ scale: 0.97 }}
                transition={spring.snappy}
                style={{
                  flex: 1,
                  padding: '13px',
                  borderRadius: radius.md,
                  background: 'transparent',
                  color: C.text,
                  border: `1px solid ${C.border}`,
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontFamily: fonts.body,
                  willChange: 'transform',
                }}
              >
                {confirmClose === 'unsaved' ? 'Stay' : 'Keep brewing'}
              </m.button>
              <m.button
                onClick={handleConfirmClose}
                whileTap={{ scale: 0.97 }}
                transition={spring.snappy}
                style={{
                  flex: 1,
                  padding: '13px',
                  borderRadius: radius.md,
                  background: confirmClose === 'scale' ? C.accent : C.red,
                  color: '#fff',
                  border: 'none',
                  fontSize: 14,
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontFamily: fonts.body,
                  willChange: 'transform',
                }}
              >
                {confirmClose === 'unsaved' ? 'Leave' : confirmClose === 'scale' ? 'Restart' : 'Stop'}
              </m.button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};

function ConfirmedSourceBrewTimerSession({ onReplaceSourceTimerState, ...props }) {
  const timer = useConfirmedSourceTimer(props.recipe, {
    sourceTimerState: props.sourceTimerState,
    onSourceTimerStateChange: props.onSourceTimerStateChange,
    sourceTimerBinding: props.sourceTimerBinding,
    onReplaceSourceTimerState,
  });
  return <BrewTimerShell {...props} timerOverride={timer} />;
}

function ConfirmedSourceBrewTimer({ onSourceTimerStateChange, ...props }) {
  const [sessionState, setSessionState] = useState(() => restorableSourceTimerState(props.sourceTimerState));
  const [generation, setGeneration] = useState(0);
  const publishState = useCallback((next) => {
    setSessionState(next);
    onSourceTimerStateChange?.(next);
  }, [onSourceTimerStateChange]);
  const replaceState = useCallback((next) => {
    publishState(next);
    setGeneration((value) => value + 1);
  }, [publishState]);
  return (
    <ConfirmedSourceBrewTimerSession
      key={generation}
      {...props}
      sourceTimerState={sessionState}
      onSourceTimerStateChange={publishState}
      onReplaceSourceTimerState={replaceState}
    />
  );
}

export function BrewTimer(props) {
  if (sourceTimerMode(props.recipe) === 'confirmed') return <ConfirmedSourceBrewTimer {...props} />;
  return <BrewTimerShell {...props} />;
}
