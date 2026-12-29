// TastingWizard — the intelligent, reactive guided-tasting experience. Replaces the linear chat
// takeover. Professor Ruphus PREDICTS what this specific bean should taste like (predict() over
// origin×process×roast×altitude), walks the full Hoffmann arc one beat per card (custom sliders +
// gated flavor wheel + free text), reacts per step, builds a REAL live radar (signature sweep),
// and ends with a found-vs-expected reveal + a palate-progress surface. Deterministic core works
// with zero AI; an additive Ruphus reaction (claude.js) enhances but never gates. Saves a tasting
// in the EXISTING record shape via the existing addTasting. transform/opacity motion, reduced-
// motion gated, iOS safe-area + keyboard aware.
import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, MessageCircle } from 'lucide-react';
import { m } from 'framer-motion';
import { C, fonts, type, radius, shadows, glass, brewSize, motion as M } from '../../styles/theme';
import { haptic } from '../../lib/haptics';
import { predict, applyPalateTiebreak } from '../../lib/tastingExpectations';
import { palateLevel } from '../../lib/palate';
import { AXES as SLIDER_AXES } from '../../lib/flavorWheel';
import { TASTING_WIZARD_STEPS, initialAnswers, stepComplete, capturedScores, buildTastingFromAnswers } from '../../lib/tastingWizardSteps';
import { reactToTastingStep } from '../../lib/claude';
import { describeCupContext, formatBrewContext, isEspressoContext, isMilkDrink, resolveBrewContext, snapshotBrewContext, tastingSnapshotFromContext, tastingStepCopy } from '../../lib/brewContext';
import { espressoSetupKey } from '../../lib/espressoRecipes';
import { useNativeKeyboard } from '../../hooks/useNativeKeyboard';
import { AxisSlider } from './AxisSlider';
import { SlideSelect } from './SlideSelect';
import { FlavorWheelPicker } from './FlavorWheelPicker';
import { RuphusReaction } from './RuphusReaction';
import { RadarLightSweep } from './RadarLightSweep';
import { RatingPicker, StarRating } from '../StarRating';

const AXIS_BY_KEY = Object.fromEntries(SLIDER_AXES.map(a => [a.key, a]));
const INTENSITY_AXIS = { label: 'Intensity', notches: ['silent', 'faint', 'clear', 'strong', 'intense'] };
const BALANCE_AXIS = { label: 'Balance', notches: ['clashing', 'uneven', 'settling', 'harmonious', 'seamless'] };

const POSE_FOR = {
  intro: 'presenting', smell: 'magnifying', firstsip: 'cupping', acidity: 'magnifying',
  sweetness: 'reading', body: 'magnifying', flavor: 'cupping', finish: 'notes', balance: 'presenting', reveal: 'presenting',
};
// Per-step "lens" caption — distinguishes the beats that share the flavor wheel (smell vs flavor)
// so they don't read as the same screen twice. Plain-language, not jargon.
const STEP_LENS = {
  smell: 'before you sip', firstsip: 'first taste', acidity: 'the liveliness', sweetness: 'as it cools',
  body: 'the weight', flavor: 'while you taste', finish: 'after you swallow', balance: 'the whole picture',
};
// Scaffolded quick-picks for the first-sip beat (so non-typers always have a path).
const SIP_PICKS = ['Bright & light', 'Round & smooth', 'Bold & intense', 'Delicate & clean', 'Rich & syrupy'];
const BONE_REVEAL_ADVANCE_MS = 1100;

const todayISO = () => new Date().toISOString().slice(0, 10);

export function TastingWizard({ bean, beans, tastings = [], onSave, onClose, onSwitchToManual, onDraftChange, draft, brewContext = null, preferences = null, reduce = false, isPro = true, onCharge, onboardingPalate = null, onOpenRuphus, attemptId = null }) {
  const [initialState] = useState(() => normalizeDraft(draft, bean?.id, brewContext, preferences, bean));

  const [phase, setPhase] = useState(initialState.phase); // intro | steps | rating | reveal
  const [idx, setIdx] = useState(initialState.idx);
  const [answers, setAnswers] = useState(initialState.answers);
  // Context is captured once when a tasting starts. It intentionally does not
  // follow mutable preferences or a later recipe edit.
  const [cupContext, setCupContext] = useState(initialState.brewContext);
  const [revealedSteps, setRevealedSteps] = useState(initialState.revealedSteps);
  const [aiLine, setAiLine] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [revealAdvanceKey, setRevealAdvanceKey] = useState(null);
  const aiSeq = useRef(0);
  const reactedIdx = useRef(-1);
  const revealAdvancePending = useRef(false);
  const savePending = useRef(false);
  const [saveInFlight, setSaveInFlight] = useState(false);
  // Keyboard height so the content area can pad out and the focused field scrolls clear of the keyboard.
  const keyboardHeight = useNativeKeyboard({ hideTabBar: false });

  const espresso = isEspressoContext(cupContext);
  const milk = isMilkDrink(cupContext);
  const expected = useMemo(() => applyPalateTiebreak(predict(bean), onboardingPalate), [bean, onboardingPalate]);
  const palate = useMemo(() => palateLevel(tastings), [tastings]);
  const step = TASTING_WIZARD_STEPS[idx];
  const scores = answers.scores;
  const captured = capturedScores(answers);
  const allCaptured = ['fragranceAroma', 'acidity', 'sweetness', 'body', 'flavor', 'balance'].every(k => captured[k] > 0);
  const hasProgress = hasWizardProgress(phase, idx, answers, cupContext);
  const comparisonRevealed = phase === 'steps' && !espresso && !!revealedSteps[step.key];
  const needsComparisonReveal = phase === 'steps' && !espresso && stepHasAxisAnswer(step, answers) && !comparisonRevealed;

  useEffect(() => {
    if (savePending.current || !onDraftChange || !bean?.id || !hasProgress) return;
    onDraftChange({ beanId: bean.id, phase, idx, answers: cloneAnswers(answers), revealedSteps: { ...revealedSteps }, brewContext: tastingSnapshotFromContext(cupContext) });
  }, [onDraftChange, bean?.id, phase, idx, answers, revealedSteps, cupContext, hasProgress]);

  // --- answer mutators ---
  const resetStepReveal = useCallback((stepKey) => {
    revealAdvancePending.current = false;
    setRevealAdvanceKey(null);
    setRevealedSteps(s => {
      if (!s[stepKey]) return s;
      const next = { ...s };
      delete next[stepKey];
      return next;
    });
    setAiLine(null);
    setAiLoading(false);
    aiSeq.current += 1;
    reactedIdx.current = -1;
  }, []);
  const setScore = useCallback((key, v) => {
    resetStepReveal(step.key);
    setAnswers(a => ({ ...a, scores: { ...a.scores, [key]: v } }));
  }, [resetStepReveal, step.key]);
  const setFinish = useCallback((v) => {
    resetStepReveal(step.key);
    setAnswers(a => ({ ...a, finishLevel: v }));
  }, [resetStepReveal, step.key]);
  const setText = useCallback((k, v) => setAnswers(a => ({ ...a, text: { ...a.text, [k]: v } })), []);
  const toggleChip = useCallback((field, label) => setAnswers(a => {
    const cur = a[field]; const next = cur.includes(label) ? cur.filter(x => x !== label) : [...cur, label];
    return { ...a, [field]: next };
  }), []);

  // --- Professor Ruphus's reaction to the CURRENT step. Additive — the deterministic cue shows
  // regardless. Fires once the user has answered THIS step (debounced); a thinking loader shows
  // while it's in flight (~15s), then the reaction cross-fades in. Reacting to the step you're on
  // (not the one you just left) keeps it coherent. Pro-gated; non-gating on failure. ---
  // Trigger off the NAMED input (what Ruphus reacts to), not mere step-completion — so naming a
  // flavor AFTER setting intensity still fires, and the debounce coalesces rapid edits.
  const reactionInput = phase === 'steps' && !needsComparisonReveal ? summarizeStepAnswer(step, answers) : '';
  useEffect(() => { setAiLine(null); setAiLoading(false); aiSeq.current += 1; }, [idx, phase]); // fresh per step
  useEffect(() => {
    if (!reactionInput || !isPro || phase !== 'steps' || reactedIdx.current === idx || typeof reactToTastingStep !== 'function') {
      if (!reactionInput || !isPro || phase !== 'steps') setAiLoading(false);
      return undefined;
    }
    const seq = ++aiSeq.current;
    setAiLine(null);
    setAiLoading(true);
    const t = setTimeout(async () => {
      reactedIdx.current = idx;
      try {
        const line = await reactToTastingStep({ bean, step, userText: reactionInput, expected: espresso ? null : expected, brewContext: cupContext });
        if (seq === aiSeq.current && line) setAiLine(line);
      } catch { /* non-gating */ }
      if (seq === aiSeq.current) setAiLoading(false);
    }, 700);
    return () => clearTimeout(t);
  }, [reactionInput, idx, phase, isPro, bean, expected]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== 'steps' || !revealAdvanceKey || revealAdvanceKey !== step.key) return undefined;
    const t = setTimeout(() => {
      revealAdvancePending.current = false;
      setRevealAdvanceKey(null);
      setAiLine(null); setAiLoading(false); aiSeq.current += 1;
      if (idx < TASTING_WIZARD_STEPS.length - 1) setIdx(i => (i === idx ? i + 1 : i));
      else setPhase('rating');
    }, BONE_REVEAL_ADVANCE_MS);
    return () => clearTimeout(t);
  }, [phase, idx, revealAdvanceKey, step.key]);

  const goNext = useCallback(() => {
    if (revealAdvancePending.current) return;
    haptic.light();
    if (phase === 'intro') { setPhase('steps'); return; }
    if (phase === 'rating') {
      if (answers.rating) { setPhase('reveal'); haptic.success(); }
      return;
    }
    if (needsComparisonReveal) {
      setAiLine(null); setAiLoading(false); aiSeq.current++; // the reveal is the answer commit
      setRevealedSteps(s => ({ ...s, [step.key]: true }));
      revealAdvancePending.current = true;
      setRevealAdvanceKey(step.key);
      return;
    }
    revealAdvancePending.current = false;
    setRevealAdvanceKey(null);
    setAiLine(null); setAiLoading(false); aiSeq.current++; // cancel any in-flight reaction
    if (idx < TASTING_WIZARD_STEPS.length - 1) setIdx(i => i + 1);
    else setPhase('rating');
  }, [phase, idx, needsComparisonReveal, step.key, answers.rating]);

  const goBack = useCallback(() => {
    revealAdvancePending.current = false;
    setRevealAdvanceKey(null);
    haptic.light(); setAiLine(null);
    if (phase === 'steps' && idx === 0) setPhase('intro');
    else if (phase === 'reveal') setPhase('rating');
    else if (phase === 'rating') setPhase('steps');
    else setIdx(i => Math.max(0, i - 1));
  }, [phase, idx]);

  const canAdvance = phase === 'rating' ? !!answers.rating : phase !== 'steps' || stepComplete(step, answers);

  const handleSave = useCallback(() => {
    if (savePending.current) return;
    savePending.current = true;
    setSaveInFlight(true);
    const record = { ...buildTastingFromAnswers(answers, bean?.id, todayISO()), cupContext: tastingSnapshotFromContext(cupContext), ...(attemptId ? { attemptId } : {}) };
    haptic.success();
    Promise.resolve(onSave?.(record)).then((saved) => {
      if (saved !== true) {
        savePending.current = false;
        setSaveInFlight(false);
      }
    }).catch(() => {
      savePending.current = false;
      setSaveInFlight(false);
    });
  }, [answers, bean, cupContext, onSave, attemptId]);

  const requestClose = useCallback(() => {
    if (savePending.current || saveInFlight) return;
    revealAdvancePending.current = false;
    setRevealAdvanceKey(null);
    if (hasProgress) {
      haptic.light();
      setExitConfirmOpen(true);
      return;
    }
    onClose?.({ clearDraft: true });
  }, [hasProgress, onClose, saveInFlight]);

  const leaveWithDraft = useCallback(() => {
    if (savePending.current || saveInFlight) return;
    revealAdvancePending.current = false;
    setRevealAdvanceKey(null);
    haptic.light();
    setExitConfirmOpen(false);
    onClose?.({ keepDraft: true });
  }, [onClose, saveInFlight]);

  // The overlay is a PLAIN div (opaque, opacity defaults to 1) so it is ALWAYS visible the instant
  // it mounts — never dependent on a JS/framer animation that could fail to fire on WKWebView and
  // leave it stuck invisible. A CSS keyframe (.wiz-overlay-in, in global.css) adds a safe fade that
  // degrades to "instantly visible" if it doesn't run. Inner content still animates via framer.
  return createPortal(
    <div
      className={reduce ? undefined : 'wiz-overlay-in'}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000, background: C.bg,
        display: 'flex', flexDirection: 'column',
        paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <WizardHeader bean={bean} phase={phase} idx={idx} total={TASTING_WIZARD_STEPS.length} onClose={requestClose} saving={saveInFlight} reduce={reduce} />

      {/* Content is plain-DOM + CSS-fade (keyed per phase/step so the fade re-runs). Visibility is
          NEVER gated on framer's animate — which does not reliably run inside the WKWebView portal,
          leaving opacity:0 content stuck invisible. No AnimatePresence mode="wait" either: it gates
          the next page on an exit animation that may never complete. */}
      <div key={phase} inert={saveInFlight ? true : undefined} style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: '8px 20px 20px', paddingBottom: 20 + keyboardHeight, pointerEvents: saveInFlight ? 'none' : undefined }}>
        {phase === 'intro' && (
          <Stage key="intro" reduce={reduce}>
            <IntroCard bean={bean} expected={expected} palate={palate} brewContext={cupContext} onMethod={(method) => setCupContext(c => method === 'espresso' ? snapshotBrewContext({ method, drinkType: c.drinkType || 'straight' }) : snapshotBrewContext({ method }))} onDrinkType={(drinkType) => setCupContext(c => snapshotBrewContext({ ...c, drinkType }))} reduce={reduce} />
          </Stage>
        )}
        {phase === 'steps' && (
          <Stage key={`step-${idx}`} reduce={reduce}>
            <StepCard
              step={step} bean={bean} expected={expected} answers={answers} captured={captured} brewContext={cupContext}
              allCaptured={allCaptured} palate={palate} aiLine={aiLine} aiLoading={aiLoading} reduce={reduce}
              expectedRevealed={comparisonRevealed}
              setScore={setScore} setFinish={setFinish} setText={setText} toggleChip={toggleChip}
            />
          </Stage>
        )}
        {phase === 'rating' && (
          <Stage key="rating" reduce={reduce}>
            <div style={{ ...cardStyle, textAlign: 'center', marginTop: 16 }}>
              <div style={{ ...type.eyebrow, color: C.accentText }}>One last question</div>
              <h2 style={{ fontFamily: fonts.heading, color: C.text, fontSize: brewSize(27), margin: '12px 0', textWrap: 'balance' }}>How many beans out of five?</h2>
              <p style={{ ...type.body, color: C.textMuted, fontSize: brewSize(16), margin: '0 0 18px', textWrap: 'balance' }}>Go by how much you enjoyed this cup. You can give half a bean, too.</p>
              <RatingPicker value={answers.rating} onChange={rating => setAnswers(a => ({ ...a, rating, skippedRating: false }))} />
              <button type="button" style={{ minHeight: 46, padding: '0 20px', marginTop: 16, color: C.accentText, background: 'transparent',
                border: 0, fontFamily: fonts.body, fontSize: 16, fontWeight: 700, cursor: 'pointer' }}
                onClick={() => {
                  setAnswers(a => ({ ...a, rating: 0, skippedRating: true }));
                  setPhase('reveal');
                }}>Skip rating</button>
            </div>
          </Stage>
        )}
        {phase === 'reveal' && (
          <Stage key="reveal" reduce={reduce}>
            <RevealCard
              bean={bean} expected={expected} answers={answers} scores={scores} palate={palate} brewContext={cupContext}
              reduce={reduce} setAnswers={setAnswers} onOpenRuphus={onOpenRuphus} onRate={goBack}
            />
          </Stage>
        )}
      </div>

      <WizardFooter
        phase={phase} idx={idx} total={TASTING_WIZARD_STEPS.length} canAdvance={canAdvance}
        onBack={goBack} onNext={goNext} onSave={handleSave} onSwitchToManual={onSwitchToManual} disabled={saveInFlight} reduce={reduce}
      />

      {exitConfirmOpen && (
        <ExitConfirm
          reduce={reduce}
          onKeep={() => setExitConfirmOpen(false)}
          onLeave={leaveWithDraft}
        />
      )}
    </div>,
    document.body
  );
}

// ---------------------------------------------------------------- header
function WizardHeader({ bean, phase, idx, total, onClose, saving = false, reduce }) {
  const pct = phase === 'intro' ? 0 : phase === 'steps' ? (idx + 1) / (total + 1) : 1;
  return (
    <div style={{ padding: '6px 16px 10px', background: glass.chrome, backdropFilter: glass.blur, WebkitBackdropFilter: glass.blur, borderBottom: `1px solid ${glass.chromeBorder}` }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ ...type.eyebrow, color: C.accentText }}>Guided tasting</div>
          <div style={{ fontFamily: fonts.heading, fontSize: 17, fontWeight: 600, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{bean?.name || bean?.roaster || 'Your coffee'}</div>
        </div>
        <button onClick={onClose} disabled={saving} aria-label="Close" style={{ width: 44, height: 44, border: 'none', background: 'transparent', color: C.textMuted, cursor: saving ? 'default' : 'pointer', opacity: saving ? 0.55 : 1, WebkitTapHighlightColor: 'transparent', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <X size={22} strokeWidth={2.1} />
        </button>
      </div>
      {/* progress rail — scaleX set DIRECTLY via style (not framer animate, which doesn't run in
          the WKWebView portal); a CSS transition animates it smoothly when it does work. */}
      <div style={{ position: 'relative', height: 4, borderRadius: 2, background: C.bgDeep, overflow: 'hidden', marginTop: 2 }}>
        <div
          style={{
            position: 'absolute', left: 0, top: 0, bottom: 0, width: '100%', borderRadius: 2,
            transformOrigin: 'left center', transform: `scaleX(${pct})`,
            transition: reduce ? 'none' : 'transform 360ms cubic-bezier(0.22,1,0.36,1)',
            background: `linear-gradient(90deg, ${C.accentLight}, ${C.accent})`,
          }}
        />
      </div>
    </div>
  );
}

// Stage wrapper — a PLAIN div, visible by default (opacity 1). A CSS keyframe (.wiz-stage-in,
// global.css) provides a safe fade/rise that degrades to instantly-visible if it does not run.
// Re-keyed per phase/step so the CSS animation re-triggers on each page. No framer here: framer's
// animate does not reliably run inside the WKWebView portal, which would strand opacity:0 content.
function Stage({ children, reduce }) {
  return (
    <div className={reduce ? undefined : 'wiz-stage-in'} style={{ maxWidth: 460, margin: '0 auto' }}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- intro
function IntroCard({ bean, expected, palate, brewContext, onMethod, onDrinkType, reduce }) {
  const espresso = isEspressoContext(brewContext);
  const milk = isMilkDrink(brewContext);
  return (
    <div>
      <RuphusReaction pose="presenting" reduce={reduce}
        line={espresso ? `I've studied this one. Set your own read first — your sensory notes lead this cup.` : `I've studied this one. Set yours first, then I'll show where I'd land with the bone marker — no anchoring before your palate speaks.`} />
      {espresso && (
        <div style={{ ...cardStyle, marginTop: 18 }}>
          <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 8 }}>What are you tasting?</div>
          <div style={{ display: 'flex', gap: 8 }} role="group" aria-label="Espresso drink type">
            {[['straight', 'Straight espresso'], ['with_milk', 'With milk']].map(([value, label]) => (
              <button key={value} type="button" aria-pressed={brewContext.drinkType === value} onClick={() => onDrinkType?.(value)} style={{ flex: 1, minHeight: 48, borderRadius: radius.md, border: `1px solid ${brewContext.drinkType === value ? C.accent : C.border}`, background: brewContext.drinkType === value ? C.accentSoft : C.cream, color: brewContext.drinkType === value ? C.accentDark : C.text, fontFamily: fonts.body, fontWeight: 800, cursor: 'pointer' }}>{label}</button>
            ))}
          </div>
          <div style={{ ...type.caption, color: C.textMuted, marginTop: 9 }}>{milk ? 'Describe the finished drink; milk sweetness and body stay with this cup.' : 'Taste the shot as it is. Your own sensory read leads; numeric expectations stay out of the tasting.'}</div>
        </div>
      )}
      {!espresso && <div style={{ ...cardStyle, marginTop: 18 }}>
        <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 8 }}>What to expect</div>
        <p style={{ margin: 0, fontFamily: fonts.heading, fontSize: 20, fontWeight: 600, lineHeight: 1.3, color: C.text, letterSpacing: '-0.01em' }}>{expected.summary}</p>
        {expected.heroDescriptors.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 14 }}>
            {expected.heroDescriptors.map(h => (
              <span key={h} style={{ background: C.accentSoft, color: C.accentDark, borderRadius: radius.pill, padding: '6px 12px', fontFamily: fonts.body, fontWeight: 700, fontSize: 12.5, textTransform: 'capitalize' }}>{h}</span>
            ))}
          </div>
        )}
      </div>}
      <div style={{ ...cardStyle, marginTop: 12 }}><div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 5 }}>Cup context</div>{describeCupContext(brewContext).map(line => <div key={line} style={{ ...type.body, color: C.textMuted }}>{line}</div>)}</div>
      {!brewContext.brewSessionId && <div style={{ ...cardStyle, marginTop: 12 }}>
        <label style={{ ...type.eyebrow, color: C.textMuted, display: 'block', marginBottom: 7 }} htmlFor="tasting-method">Tasting method</label>
        <select id="tasting-method" aria-label="Tasting method" value={brewContext.method === 'unknown' ? '' : brewContext.method} onChange={(event) => onMethod?.(event.target.value)} style={{ width: '100%', minHeight: 44, borderRadius: radius.md, border: `1px solid ${C.border}`, background: C.cream, color: C.text, padding: '0 10px', fontFamily: fonts.body, fontSize: 16, fontWeight: 700 }}>
          <option value="" disabled>Choose a method</option><option value="espresso">Espresso</option><option value="v60_hot">Hot V60</option><option value="v60_iced">Iced V60</option><option value="kalita_hot">Hot Kalita</option><option value="kalita_iced">Iced Kalita</option><option value="sd1_hot">Suprima SD1</option><option value="aiden">Aiden</option>
        </select>
        <div style={{ ...type.caption, color: C.textMuted, marginTop: 7 }}>This changes the method for this tasting only.</div>
      </div> }
      <div style={{ ...cardStyle, marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ ...type.eyebrow, color: C.textMuted }}>Your palate</div>
          <div style={{ fontFamily: fonts.heading, fontSize: 17, fontWeight: 600, color: C.text }}>{palate.title}</div>
        </div>
        <PalateRing palate={palate} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- step
function StepCard({ step, bean, expected, answers, captured, allCaptured, palate, aiLine, aiLoading, expectedRevealed, brewContext, reduce, setScore, setFinish, setText, toggleChip }) {
  const copy = tastingStepCopy(step, brewContext);
  const cue = isEspressoContext(brewContext) ? copy.prompt : (expected.cues[step.key] || step.prompt);
  return (
    <div data-wizard-step={step.key}>
      {/* live radar building */}
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
        <RadarLightSweep scores={captured} size={184} complete={allCaptured} reduce={reduce} />
      </div>

      <RuphusReaction pose={POSE_FOR[step.key] || 'magnifying'} reduce={reduce} line={cue} reactionLine={aiLine} loading={aiLoading} size={84} />

      <div style={{ ...cardStyle, marginTop: 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
          <div style={{ ...type.eyebrow, color: C.accent }}>{step.title}</div>
          {STEP_LENS[step.key] && (
            <span style={{ fontFamily: fonts.body, fontSize: 10.5, fontWeight: 700, letterSpacing: '0.02em', color: C.textMuted, textTransform: 'none' }}>· {STEP_LENS[step.key]}</span>
          )}
        </div>
        <p style={{ margin: '0 0 14px', fontFamily: fonts.body, fontSize: 13.5, fontWeight: 600, lineHeight: 1.5, color: C.textMuted }}>{copy.technique}</p>

        <StepInput step={step} bean={bean} expected={expected} answers={answers} palate={palate} brewContext={brewContext} expectedRevealed={expectedRevealed} reduce={reduce}
          setScore={setScore} setFinish={setFinish} setText={setText} toggleChip={toggleChip} />

        {/* free-text — ALWAYS available */}
        <FreeText step={step} value={answers.text[step.key]} onChange={(v) => setText(step.key, v)} />
      </div>
    </div>
  );
}

function StepInput({ step, expected, answers, palate, expectedRevealed, brewContext, reduce, setScore, setFinish, setText, toggleChip }) {
  const espresso = isEspressoContext(brewContext);
  if (step.kind === 'slider') {
    const axis = AXIS_BY_KEY[step.axisKey];
    const isFinish = step.key === 'finish';
    const value = isFinish ? answers.finishLevel : answers.scores[step.scoreKey];
    const exp = espresso ? null : expected.axes[step.axisKey]?.level ?? null;
    return <AxisSlider axis={axis} value={value} expected={exp} expectedRevealed={expectedRevealed} reduce={reduce}
      onChange={(v) => (isFinish ? setFinish(v) : setScore(step.scoreKey, v))} />;
  }
  if (step.kind === 'balance') {
    return <AxisSlider axis={BALANCE_AXIS} value={answers.scores.balance} expected={espresso ? null : expected.axes.balance?.level ?? null} expectedRevealed={expectedRevealed} reduce={reduce} onChange={(v) => setScore('balance', v)} />;
  }
  if (step.kind === 'aroma') {
    return (
      <div>
        <FlavorWheelPicker selected={answers.aromaChips} onToggle={(l) => toggleChip('aromaChips', l)} level={palate.level} reduce={reduce} />
        <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.hairline}` }}>
          <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 12 }}>{step.intensityLabel}</div>
          <AxisSlider axis={INTENSITY_AXIS} value={answers.scores.fragranceAroma} expected={espresso ? null : expected.axes.fragranceAroma?.level ?? null} expectedRevealed={expectedRevealed} reduce={reduce} onChange={(v) => setScore('fragranceAroma', v)} />
        </div>
      </div>
    );
  }
  if (step.kind === 'flavor') {
    const smelled = answers.aromaChips;
    return (
      <div>
        {/* reference the smell so this beat is predict-then-confirm, not a repeat of the same wheel */}
        <div style={{ background: C.accentSoft, borderRadius: radius.md, padding: '11px 13px', marginBottom: 14 }}>
          <p style={{ margin: 0, fontFamily: fonts.body, fontSize: 13, fontWeight: 600, lineHeight: 1.45, color: C.accentDark }}>
            {smelled.length > 0
              ? <>You smelled <strong style={{ fontWeight: 800 }}>{smelled.join(', ')}</strong>. Which actually come through now you're tasting — and what's <em>new</em>?</>
              : <>Now that it's on your tongue, which flavors come through? Tap what you taste — add anything new.</>}
          </p>
        </div>
        <FlavorWheelPicker selected={answers.flavorChips} onToggle={(l) => toggleChip('flavorChips', l)} level={palate.level} reduce={reduce} />
        <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${C.hairline}` }}>
          <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 12 }}>{step.intensityLabel}</div>
          <AxisSlider axis={INTENSITY_AXIS} value={answers.scores.flavor} expected={espresso ? null : expected.axes.flavor?.level ?? null} expectedRevealed={expectedRevealed} reduce={reduce} onChange={(v) => setScore('flavor', v)} />
        </div>
      </div>
    );
  }
  if (step.kind === 'sip') {
    // Single-select → the highlight SLIDES between picks (shared layoutId).
    return <SlideSelect options={SIP_PICKS} value={answers.text.firstsip} onChange={(v) => setText('firstsip', v)} reduce={reduce} groupId="sip" />;
  }
  return null;
}

function FreeText({ step, value, onChange }) {
  const ref = useRef(null);
  // sip uses the text field as its primary input (quick-picks fill it) — skip the duplicate box there
  if (step.kind === 'sip') return null;
  return (
    <div style={{ marginTop: 16 }}>
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => { const t = e.target; setTimeout(() => t.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350); }}
        placeholder="In your own words… (optional — Professor Ruphus reads this)"
        rows={2}
        style={{
          width: '100%', boxSizing: 'border-box', resize: 'none',
          fontFamily: fonts.body, fontSize: 16, fontWeight: 500, lineHeight: 1.45, color: C.text,
          background: C.bgDeep, border: `1px solid ${C.hairline}`, borderRadius: radius.md, padding: '11px 13px',
          WebkitAppearance: 'none', outline: 'none',
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- reveal
function RevealCard({ bean, expected, answers, scores, palate, brewContext, reduce, setAnswers, onOpenRuphus, onRate }) {
  const espresso = isEspressoContext(brewContext);
  const milk = isMilkDrink(brewContext);
  const rows = [
    ['acidity', 'Acidity'], ['sweetness', 'Sweetness'], ['body', 'Body'],
  ];
  return (
    <div>
      <button type="button" onClick={onRate} style={{ display: 'flex', gap: 12, margin: '0 auto', alignItems: 'center',
        minHeight: 46, background: 'transparent', border: 0, color: C.accentText, fontFamily: fonts.body, fontWeight: 700, fontSize: 16, cursor: 'pointer' }}>
        <StarRating value={answers.rating} size={20} />
        {answers.rating ? answers.rating + ' / 5 · Edit' : 'Add a rating'}
      </button>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 4 }}>
        <RadarLightSweep scores={scores} size={236} complete reduce={reduce} />
      </div>
      <RuphusReaction pose="presenting" reduce={reduce} line={espresso ? 'Beautiful work finishing the whole cup. Your own notes and sensory scores are the record for this drink.' : revealLine(scores, expected)} />

      <div style={{ ...cardStyle, marginTop: 16 }}>
        <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 12 }}>{espresso ? (milk ? 'Your read of this drink' : 'Your read of this espresso') : 'You found vs. what I expected'}</div>
        {!espresso && rows.map(([key, label]) => (
          <CompareRow key={key} label={label} found={scores[key]} expected={expected.axes[key]?.level} />
        ))}
        {espresso && <div style={{ ...type.body, color: C.textMuted, lineHeight: 1.5 }}>Your sensory scores and notes describe this cup. Espresso expectations stay qualitative until you have your own measured experience.</div>}
        {answers.flavorChips.length > 0 && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${C.hairline}` }}>
            <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 8 }}>Flavors you named</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {answers.flavorChips.map(f => <span key={f} style={{ background: C.accentSoft, color: C.accentDark, borderRadius: radius.pill, padding: '5px 11px', fontFamily: fonts.body, fontWeight: 700, fontSize: 12, textTransform: 'capitalize' }}>{f}</span>)}
            </div>
          </div>
        )}
      </div>

      {/* one-word headline + your-own-words reflection */}
      <div style={{ ...cardStyle, marginTop: 12 }}>
        <div style={{ ...type.eyebrow, color: C.textMuted, marginBottom: 10 }}>Sum it up</div>
        <input
          value={answers.oneWord}
          onChange={(e) => setAnswers(a => ({ ...a, oneWord: e.target.value }))}
          onFocus={(e) => { const t = e.target; setTimeout(() => t.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350); }}
          placeholder="One word for this cup…"
          style={{ width: '100%', boxSizing: 'border-box', fontFamily: fonts.heading, fontSize: 18, fontWeight: 600, color: C.text, background: C.bgDeep, border: `1px solid ${C.hairline}`, borderRadius: radius.md, padding: '11px 13px', WebkitAppearance: 'none', outline: 'none', marginBottom: 12 }}
        />
        {/* your own words — this becomes "Your notes" on the saved cup (not the auto Flavors line) */}
        <textarea
          value={answers.notes}
          onChange={(e) => setAnswers(a => ({ ...a, notes: e.target.value }))}
          onFocus={(e) => { const t = e.target; setTimeout(() => t.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350); }}
          placeholder="In your own words — what did you think of this cup? (optional)"
          rows={3}
          style={{ width: '100%', boxSizing: 'border-box', resize: 'none', fontFamily: fonts.body, fontSize: 16, fontWeight: 500, lineHeight: 1.45, color: C.text, background: C.bgDeep, border: `1px solid ${C.hairline}`, borderRadius: radius.md, padding: '11px 13px', WebkitAppearance: 'none', outline: 'none', marginBottom: 14 }}
        />
      </div>

      <div style={{ ...cardStyle, marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
        <PalateRing palate={palate} />
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: fonts.heading, fontSize: 16, fontWeight: 600, color: C.text }}>{palate.title}</div>
          <div style={{ fontFamily: fonts.body, fontSize: 12.5, fontWeight: 600, color: C.textMuted }}>
            {palate.nextAt ? `${palate.toNext} more ${palate.toNext === 1 ? 'cup' : 'cups'} to level up` : 'Top palate level reached'}
          </div>
        </div>
      </div>
      {onOpenRuphus && <button
        type="button"
        data-ruphus-entry="tasting-wizard-reveal"
        onClick={() => {
          const scoreLabels = [['fragranceAroma', 'aroma'], ['acidity', 'acidity'], ['sweetness', 'sweetness'], ['body', 'body'], ['flavor', 'flavor'], ['balance', 'balance']];
          const scoreEvidence = scoreLabels.map(([key, label]) => Number.isFinite(Number(scores[key])) ? `${label} ${scores[key]}/10` : null).filter(Boolean).join(', ');
          const finishEvidence = Number.isFinite(Number(answers.finishLevel)) ? `finish ${answers.finishLevel}/10` : '';
          const starter = [formatBrewContext(brewContext), scoreEvidence || finishEvidence ? `Scores: ${[scoreEvidence, finishEvidence].filter(Boolean).join(', ')}` : '', answers.oneWord, answers.notes, answers.flavorChips?.join(', ')].filter(Boolean).join('. ');
          onOpenRuphus(Object.freeze({ coffeeRef: bean.id, surface: 'tasting_wizard' }), `Help me understand this cup${starter ? `: ${starter}` : ''}.`);
        }}
        style={{ width: '100%', minHeight: 48, marginTop: 12, border: `1px solid ${C.border}`, borderRadius: radius.lg, background: C.cream, color: C.accent, fontFamily: fonts.body, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
      ><MessageCircle size={17} aria-hidden="true" /> Ask Professor Ruphus about this cup</button>}
    </div>
  );
}

function CompareRow({ label, found, expected }) {
  const f = found || 0, e = expected || 0;
  const close = Math.abs(f - e) <= 1;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0' }}>
      <span style={{ width: 78, fontFamily: fonts.body, fontSize: 13, fontWeight: 700, color: C.text }}>{label}</span>
      <div style={{ flex: 1, position: 'relative', height: 8, borderRadius: 4, background: C.bgDeep, overflow: 'hidden' }}>
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${f * 10}%`, borderRadius: 4, background: `linear-gradient(90deg, ${C.accentLight}, ${C.accent})` }} />
        <div aria-hidden style={{ position: 'absolute', left: `calc(${e * 10}% - 1px)`, top: -2, bottom: -2, width: 2, background: C.accentDark, opacity: 0.6 }} />
      </div>
      <span style={{ width: 64, textAlign: 'right', fontFamily: fonts.body, fontSize: 11.5, fontWeight: 700, color: close ? C.greenText : C.textMuted, fontVariantNumeric: 'tabular-nums' }}>
        {close ? 'spot on' : f > e ? 'more' : 'less'}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- palate ring
function PalateRing({ palate }) {
  const size = 46, r = 19, c = 2 * Math.PI * r;
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.bgDeep} strokeWidth={3.5} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.accent} strokeWidth={3.5} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - palate.progress)} />
      </svg>
      <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: fonts.heading, fontSize: 15, fontWeight: 700, color: C.accent, fontVariantNumeric: 'tabular-nums' }}>{palate.level}</span>
    </div>
  );
}

// ---------------------------------------------------------------- footer
function WizardFooter({ phase, idx, total, canAdvance, onBack, onNext, onSave, onSwitchToManual, disabled = false, reduce }) {
  const showBack = !(phase === 'intro');
  return (
    <div style={{ padding: '12px 20px calc(12px + env(safe-area-inset-bottom))', background: glass.chrome, backdropFilter: glass.blur, WebkitBackdropFilter: glass.blur, borderTop: `1px solid ${glass.chromeBorder}` }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', maxWidth: 460, margin: '0 auto' }}>
        {showBack && (
          <m.button type="button" onClick={onBack} disabled={disabled} whileTap={reduce ? {} : { scale: 0.96 }} transition={M.spring.snappy}
            style={{ minHeight: 52, padding: '0 18px', borderRadius: radius.md, border: `1px solid ${C.border}`, background: C.cream, color: C.text, fontFamily: fonts.body, fontWeight: 700, fontSize: 15, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1, WebkitTapHighlightColor: 'transparent' }}>
            Back
          </m.button>
        )}
        {phase === 'reveal' ? (
          <GlassCTA label={disabled ? 'Saving…' : 'Save tasting'} onClick={onSave} enabled={!disabled} reduce={reduce} />
        ) : (
          <GlassCTA label={phase === 'intro' ? "Let's taste it" : phase === 'rating' ? 'See your cup' : idx === total - 1 ? 'Rate your cup' : 'Next'} onClick={onNext} enabled={canAdvance && !disabled} reduce={reduce} />
        )}
      </div>
      {phase === 'intro' && onSwitchToManual && (
        <div style={{ textAlign: 'center', marginTop: 2 }}>
          <button onClick={onSwitchToManual} disabled={disabled} style={{ minHeight: 44, border: 'none', background: 'transparent', color: C.textMuted, fontFamily: fonts.body, fontWeight: 600, fontSize: 13, textDecoration: 'underline', textUnderlineOffset: 3, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 }}>
            or log a tasting manually
          </button>
        </div>
      )}
    </div>
  );
}

// Liquid Glass primary CTA (matches the app's glass button material).
function GlassCTA({ label, onClick, enabled, reduce }) {
  return (
    <m.button
      type="button"
      disabled={!enabled}
      onClick={enabled ? onClick : undefined}
      whileTap={enabled && !reduce ? { scale: 0.975, filter: 'brightness(1.07)' } : {}}
      transition={M.spring.snappy}
      style={{
        flex: 1, position: 'relative', minHeight: 52, borderRadius: radius.md, border: 'none', overflow: 'hidden',
        cursor: enabled ? 'pointer' : 'default', opacity: enabled ? 1 : 0.5,
        background: `linear-gradient(180deg, ${C.accentLight} -10%, ${C.accent} 55%, ${C.accentDark} 130%)`,
        backdropFilter: 'blur(14px) saturate(170%)', WebkitBackdropFilter: 'blur(14px) saturate(170%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.52), inset 0 -2px 7px rgba(40,20,8,0.30), 0 1px 2px rgba(70,41,26,0.2), 0 12px 30px rgba(120,70,34,0.36)',
        color: C.cream, fontFamily: fonts.body, fontWeight: 800, fontSize: 16, letterSpacing: '0.01em',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      <span aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '48%', background: 'linear-gradient(180deg, rgba(255,255,255,0.28), rgba(255,255,255,0))', pointerEvents: 'none' }} />
      <span style={{ position: 'relative', textShadow: '0 1px 2px rgba(40,20,8,0.3)' }}>{label}</span>
    </m.button>
  );
}

function ExitConfirm({ onKeep, onLeave, reduce }) {
  return (
    <div
      data-wizard-exit-confirm="true"
      className={reduce ? undefined : 'wiz-overlay-in'}
      style={{
        position: 'fixed', inset: 0, zIndex: 1002,
        background: 'rgba(44,24,16,0.34)',
        backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 22,
      }}
      onClick={onKeep}
    >
      <div
        className={reduce ? undefined : 'wiz-pop'}
        style={{
          width: '100%', maxWidth: 360, background: C.card,
          border: `1px solid ${C.borderLight}`, borderRadius: radius.xl,
          boxShadow: shadows.modal, padding: 20,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontFamily: fonts.heading, fontSize: 22, fontWeight: 650, color: C.text, letterSpacing: '-0.01em', lineHeight: 1.15 }}>
          Leave this tasting?
        </div>
        <p style={{ margin: '9px 0 18px', fontFamily: fonts.body, fontSize: 14.5, fontWeight: 600, lineHeight: 1.45, color: C.textMuted }}>
          Your progress is saved. Pick it back up when you're ready.
        </p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            onClick={onKeep}
            style={{ flex: 1, minHeight: 48, borderRadius: radius.md, border: `1px solid ${C.border}`, background: C.cream, color: C.text, fontFamily: fonts.body, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}
          >
            Keep tasting
          </button>
          <button
            type="button"
            onClick={onLeave}
            style={{ flex: 1, minHeight: 48, borderRadius: radius.md, border: 'none', background: C.accent, color: C.cream, fontFamily: fonts.body, fontWeight: 800, fontSize: 14, cursor: 'pointer', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.34), 0 6px 18px rgba(120,70,34,0.24)' }}
          >
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- helpers
const cardStyle = { background: C.card, borderRadius: radius.lg, border: `1px solid ${C.borderLight}`, boxShadow: shadows.card, padding: 18 };

function normalizeDraft(draft, beanId, launchContext = null, preferences = null, bean = null) {
  const fallback = launchContext && typeof launchContext === 'object'
    ? snapshotBrewContext(launchContext)
    : (() => {
      const espressoActive = preferences?.brewMethod === 'espresso';
      const setupMatches = espressoActive
        && bean?.espressoRecipe?.setupKey === espressoSetupKey(preferences);
      return resolveBrewContext({
        method: preferences?.brewMethod,
        preferences: espressoActive ? preferences : null,
        recipe: setupMatches ? bean.espressoRecipe : null,
      });
    })();
  if (!draft || draft.beanId !== beanId) return { phase: 'intro', idx: 0, answers: initialAnswers(), revealedSteps: {}, brewContext: tastingSnapshotFromContext(fallback) };
  const phase = draft.phase === 'reveal' && !draft.answers?.rating && !draft.answers?.skippedRating
    ? 'rating' : ['intro', 'steps', 'rating', 'reveal'].includes(draft.phase) ? draft.phase : 'intro';
  const maxIdx = TASTING_WIZARD_STEPS.length - 1;
  const idx = Math.max(0, Math.min(maxIdx, Number.isFinite(draft.idx) ? draft.idx : 0));
  // An older in-session draft without a cup context cannot be safely rebound to
  // today's preferences. Keep it unknown until the user corrects the method.
  const preserved = (draft.brewContext || draft.cupContext) && typeof (draft.brewContext || draft.cupContext) === 'object'
    ? (draft.brewContext || draft.cupContext)
    : { method: 'unknown' };
  return { phase, idx, answers: cloneAnswers(draft.answers), revealedSteps: { ...(draft.revealedSteps || {}) }, brewContext: tastingSnapshotFromContext(preserved) };
}

function cloneAnswers(source) {
  const fresh = initialAnswers();
  if (!source) return fresh;
  return {
    ...fresh,
    ...source,
    scores: { ...fresh.scores, ...(source.scores || {}) },
    text: { ...fresh.text, ...(source.text || {}) },
    aromaChips: [...(source.aromaChips || [])],
    flavorChips: [...(source.flavorChips || [])],
  };
}

function hasWizardProgress(phase, idx, answers, brewContext = null) {
  if (phase !== 'intro' || idx > 0) return true;
  if (!answers) return false;
  return (isEspressoContext(brewContext) && brewContext?.drinkType === 'with_milk')
    || Object.values(answers.scores || {}).some(v => v != null)
    || answers.finishLevel != null
    || Object.values(answers.text || {}).some(v => String(v || '').trim())
    || (answers.aromaChips || []).length > 0
    || (answers.flavorChips || []).length > 0
    || !!String(answers.oneWord || '').trim()
    || !!String(answers.notes || '').trim()
    || !!String(answers.changeTomorrow || '').trim()
    || Number(answers.rating || 0) > 0;
}

function stepHasAxisAnswer(step, answers) {
  if (!step || !answers) return false;
  if (step.key === 'finish') return answers.finishLevel != null;
  if (step.kind === 'slider' || step.kind === 'balance') return answers.scores?.[step.scoreKey] != null;
  if (step.kind === 'aroma') return answers.scores?.fragranceAroma != null;
  if (step.kind === 'flavor') return answers.scores?.flavor != null;
  return false;
}

function summarizeStepAnswer(step, ans) {
  if (step.kind === 'slider') {
    const v = step.key === 'finish' ? ans.finishLevel : ans.scores[step.scoreKey];
    return v != null ? `${step.title}: ${v}/10. ${ans.text[step.key] || ''}`.trim() : '';
  }
  if (step.kind === 'balance') return ans.scores.balance != null ? `Balance: ${ans.scores.balance}/10. ${ans.text.balance || ''}`.trim() : '';
  if (step.kind === 'aroma') return [ans.aromaChips.join(', '), ans.text.smell].filter(Boolean).join('. ');
  if (step.kind === 'flavor') return [ans.flavorChips.join(', '), ans.text.flavor].filter(Boolean).join('. ');
  if (step.kind === 'sip') return ans.text.firstsip || '';
  return '';
}

function revealLine(scores, expected) {
  const pairs = [['acidity', 'acidity'], ['sweetness', 'sweetness'], ['body', 'body']];
  const hits = pairs.filter(([k]) => Math.abs((scores[k] || 0) - (expected.axes[k]?.level || 0)) <= 1).length;
  if (hits >= 3) return `Remarkable — your palate matched what I expected almost exactly. You're getting sharp.`;
  if (hits >= 1) return `Nicely done. You nailed some of it, and where you differ is exactly how palates grow.`;
  return `Beautiful work finishing the whole cup. Tasting is a muscle — every cup makes the next one clearer.`;
}
