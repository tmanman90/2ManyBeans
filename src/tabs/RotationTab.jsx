// Rotation tab — ported from prototype lines 279-434
import { useCallback, useEffect, useRef, useState } from 'react';
import { assetUrl } from "../lib/assetUrl";
import { Check, Plus, Star, X, Coffee, Undo2, Camera, Bean, Archive, MessageCircle } from 'lucide-react';
import { BrewButton } from '../components/BrewButton';
import { GlassButton } from '../components/GlassButton';
import { C, fonts, type, shadows, radius, glass, journalCard, cardBase } from '../styles/theme';
import { getPeakStatus, daysOpen, today, daysBetween } from '../lib/peakStatus';
import { getRecommendations } from '../lib/recommendations';
import { getRecBlurb } from '../lib/claude';
import { BeanCard } from '../components/BeanCard';
import { ShelfCard } from '../components/ShelfCard';
import { BeanDetailCard } from '../components/BeanDetailCard';
import { TastingDetailCard } from '../components/TastingDetailCard';
import { AidenModal } from '../components/AidenModal';
import { HandBrewModal } from '../components/HandBrewModal';
import { EspressoModal } from '../components/EspressoModal';
import { ProfessorRuphusSlideUp } from '../components/ProfessorRuphusSlideUp';
import { Badge } from '../components/Badge';
import { Btn } from '../components/Btn';
import { Modal } from '../components/Modal';
import { CelebrationSheet } from '../components/CelebrationSheet';
import { FinishBagPrompt } from '../components/FinishBagPrompt';
import { saveErrorMessage } from '../lib/confirmWrite';
import { Toast } from '../components/Toast';
import { useToast } from '../hooks/useToast';
import { uploadOriginalPhoto } from '../lib/storage';
import { QuickRecipeFlow } from '../components/QuickRecipeFlow';
import { QuickRecipeActionMenu } from '../components/QuickRecipeActionMenu';
import { EditBeanModal } from '../components/EditBeanModal';
import { buildNewBeanData } from '../lib/beanBuilder';
import { useAidenBrew } from '../hooks/useAidenBrew';
import { useHandBrew } from '../hooks/useHandBrew';
import { useEspressoBrew } from '../hooks/useEspressoBrew';
import { useProfessorRuphus } from '../hooks/useProfessorRuphus';
import { useLongPress } from '../hooks/useLongPress';
import { haptic } from '../lib/haptics';
import { getBrewMethod, isEspressoBrewMethod, isManualBrewMethod } from '../lib/brewMethods';
import { usePreferences } from '../hooks/useUserProfile';
import { m, listContainer, listItem, fadeUp, cardPress } from '../lib/motion';
import { useBeanDetail, useBeanLaunch } from '../hooks/useBeanDetail';
import { isRuphusAgentV3Enabled } from '../lib/ruphus/featureFlags';
import { espressoHasUnsavedEdits } from '../lib/espressoUi';
import { espressoRecipeFingerprint } from '../lib/espressoRecipes';
import { executeRecipeCommand } from '../lib/recipeCommands';
import { espressoTastingContext } from '../lib/brewContext';
import { slotForRecipe } from '../lib/brewSlots';

// Secondary Liquid-Glass pill (iOS 26 material): bright rim + specular top sheen +
// a floating drop shadow that lifts it off the card, with a faint semantic tint.
// No backdrop-filter — these sit on a white card inside a scrolling carousel, where
// blur has nothing to refract and would only cost frames (per liquid-glass spec §4).
const PillButton = ({ color, bg, icon, label, onClick }) => (
  <m.button
    onClick={onClick}
    className="glass-pill"
    whileTap={{ scale: 0.95 }}
    transition={{ type: 'spring', stiffness: 700, damping: 30, mass: 0.6 }}
    style={{
      position: 'relative', overflow: 'hidden', isolation: 'isolate',
      background: `linear-gradient(180deg, rgba(255,255,255,0.55) 0%, ${bg} 100%)`,
      border: '1px solid rgba(255,255,255,0.65)',
      borderRadius: radius.md,
      padding: '10px 6px',
      fontFamily: fonts.body, fontWeight: 700, fontSize: 11, letterSpacing: '0.04em',
      color,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
      cursor: 'pointer',
      WebkitTapHighlightColor: 'transparent',
      minWidth: 0,
      minHeight: 48,
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.75), inset 0 -2px 5px rgba(70,41,26,0.10), 0 1px 2px rgba(60,38,22,0.10), 0 6px 16px rgba(60,38,22,0.15)',
    }}
  >
    {/* specular top sheen */}
    <span aria-hidden style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '50%', background: 'linear-gradient(180deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.02) 100%)', borderTopLeftRadius: 'inherit', borderTopRightRadius: 'inherit', pointerEvents: 'none' }} />
    <span style={{ position: 'relative', zIndex: 1, color, display: 'inline-flex' }}>{icon}</span>
    <span style={{ position: 'relative', zIndex: 1 }}>{label}</span>
  </m.button>
);

export const RotationTab = ({ beanLaunch, onOpenBrews, uid, beans, tastings, onFinishBean, onReturnBean, onOpenBean, updateBean, saveHandBrewTiming, deleteBean, addBean, addTasting, updateTasting, getBeanById, onStartTastingSession, onAddBeanQuickAction, onboardingPalate = null, isDemo, onDemoAction, onOpenRuphus, ruphusAttempt = null, onDismissRuphusAttempt = null, onUpdateRuphusAttempt = null, ruphusAttemptAutoStartId = null, onRuphusAttemptAutoStartConsumed = null }) => {
  const { preferences } = usePreferences();
  const brewMethod = getBrewMethod(preferences.brewMethod);
  const isHandBrew = isManualBrewMethod(preferences.brewMethod);
  const isEspresso = isEspressoBrewMethod(preferences.brewMethod);
  const agentV3Enabled = isRuphusAgentV3Enabled({ uid, isDemo });
  const { handleLearn, ruphusProps } = useProfessorRuphus(updateBean, tastings, getBeanById);
  const aiden = useAidenBrew(updateBean);
  const handBrew = useHandBrew(updateBean, saveHandBrewTiming);
  // Generation can replace the active revision while the sheet stays open.
  // The bean captured when opening can still point to the other V60 variant.
  const currentBrewBean = beans.find(item => item.id === handBrew.handBrewBean?.id) || handBrew.handBrewBean;
  const espresso = useEspressoBrew();
  const { handleBrewEspresso } = espresso;
  const openEspressoChat = useCallback(() => {
    const bean = espresso.espressoBean;
    if (!bean?.id || !onOpenRuphus) return;
    const revisionId = bean.activeRevisionIds?.espresso;
    const hasUnsavedTarget = espressoHasUnsavedEdits(espresso.espressoRecipe, bean.espressoRecipe);
    if (hasUnsavedTarget || espresso.espressoSetupMismatch) return;
    onOpenRuphus({
      coffeeRef: bean.id,
      surface: 'recipe_espresso',
      launchMethod: 'espresso',
      ...(revisionId && bean.espressoRecipe?.setupKey === espresso.espressoRecipe?.setupKey ? { launchItem: { kind: 'recipe', ref: revisionId, method: 'espresso' } } : {}),
    });
  }, [espresso.espressoBean, espresso.espressoRecipe, espresso.espressoSetupMismatch, onOpenRuphus]);
  const { openAttempt: openAidenAttempt } = aiden;
  const { openAttempt: openHandAttempt } = handBrew;
  const { toastProps, setToast, showError } = useToast();
  const activeRuphusAttemptId = ruphusAttempt?.id || null;
  const persistSourceTimerState = useCallback((state) => {
    if (!activeRuphusAttemptId || !state || !onUpdateRuphusAttempt) return;
    onUpdateRuphusAttempt({ sourceTimerState: state }, activeRuphusAttemptId);
  }, [activeRuphusAttemptId, onUpdateRuphusAttempt]);
  const consumedAttemptRef = useRef(null);
  useEffect(() => {
    if (!ruphusAttempt) return;
    if (consumedAttemptRef.current === ruphusAttempt.id) return;
    const bean = beans.find((item) => item.id === ruphusAttempt.coffeeId);
    if (!bean) return;
    consumedAttemptRef.current = ruphusAttempt.id;
    if (ruphusAttempt.slotKey === 'aiden') openAidenAttempt?.(bean, ruphusAttempt);
    else if (ruphusAttempt.slotKey === 'espresso') handleBrewEspresso(bean);
    else {
      const startImmediately = ruphusAttemptAutoStartId === ruphusAttempt.id;
      openHandAttempt(bean, startImmediately ? { ...ruphusAttempt, startImmediately: true } : ruphusAttempt);
      if (startImmediately) onRuphusAttemptAutoStartConsumed?.();
    }
  }, [ruphusAttempt, beans, openAidenAttempt, openHandAttempt, handleBrewEspresso, ruphusAttemptAutoStartId, onRuphusAttemptAutoStartConsumed]);
  const [finishPrompt, setFinishPrompt] = useState(null);
  const [returnConfirm, setReturnConfirm] = useState(null);
  const [detailTasting, setDetailTasting] = useState(null); // tasting opened from the bean card
  const openEspresso = useCallback((bean) => handleBrewEspresso(bean), [handleBrewEspresso]);
  const [showRec, setShowRec] = useState(false);
  const [recBlurb, setRecBlurb] = useState('');
  const [recLoading, setRecLoading] = useState(false);
  const [slotPicker, setSlotPicker] = useState(null);
  const [brewMenuBean, setBrewMenuBean] = useState(null);
  const [quickRecipeOpen, setQuickRecipeOpen] = useState(false);
  const [quickRecipeMenuOpen, setQuickRecipeMenuOpen] = useState(false);
  const [newBeanEntry, setNewBeanEntry] = useState(null);
  const [activeJar, setActiveJar] = useState(0);
  const { detailBean, morphRect, openDetail, closeDetail } = useBeanDetail();
  const undoRuphusRecipe = useCallback(async (provenance) => {
    if (!detailBean?.id || !provenance?.revisionId || !provenance?.slotKey) return;
    await executeRecipeCommand({ actionId: `undo_${provenance.revisionId}`, mode: 'undo_revision', coffeeId: detailBean.id, slotKey: provenance.slotKey, expectedRevisionId: provenance.revisionId });
    closeDetail();
  }, [detailBean, closeDetail]);
  const [editBean, setEditBean] = useState(null);
  const shelfRef = useRef(null);
  const cardRefs = useRef([]);

  // Continuous depth-of-field: each card's scale/opacity/lift tracks its distance
  // from the carousel center, live during the drag (not a discrete snap). Driven
  // by direct DOM mutation — no React re-render in the scroll path. transform/opacity only.
  const applyShelfDepth = useCallback((el) => {
    if (!el) return;
    const mid = el.scrollLeft + el.clientWidth / 2;
    const cw = el.clientWidth * 0.86 + 16;
    cardRefs.current.forEach((card) => {
      if (!card) return;
      const cc = card.parentElement.offsetLeft + card.parentElement.offsetWidth / 2;
      const t = Math.min(1, Math.abs(cc - mid) / cw);
      const scale = 1 - 0.07 * t;
      card.style.transform = `scale(${scale}) translateY(${5 * t}px)`;
      card.style.opacity = String(1 - 0.4 * t);
    });
  }, []);

  useEffect(() => {
    // Initial paint + recompute when the bean set changes (RAF lets layout settle).
    const id = requestAnimationFrame(() => applyShelfDepth(shelfRef.current));
    return () => cancelAnimationFrame(id);
  });

  const handleFreeze = async (bean) => {
    if (isDemo) { onDemoAction?.(); return; }
    try {
      if (bean.frozenAt) {
        const d = daysBetween(bean.frozenAt, today());
        await updateBean(bean.id, { frozenAt: null, frozenDays: (bean.frozenDays || 0) + (d || 0) });
      } else {
        await updateBean(bean.id, { frozenAt: today() });
      }
    } catch (err) {
      console.error('Freeze failed:', err);
      showError(saveErrorMessage(err));
    }
  };
  const liveNewBean = newBeanEntry ? beans.find(b => b.id === newBeanEntry.id) : null;
  const newBeanForModal = newBeanEntry
    ? { ...newBeanEntry, ...(liveNewBean || {}), _scanPhotos: newBeanEntry._scanPhotos }
    : null;

  // Quick Recipe has already kept this bean in the Archive (recordedBeanId).
  // Saving writes the full inventory bean over that same record, so the
  // Archive entry and any rating on it become this one inventory bean.
  const handleSaveToInventory = async (data) => {
    const { recordedBeanId, aidenRecipe, aidenLink, aidenGrind, handBrewRecipe, handBrewRecipes, handBrewIcedRecipes, espressoRecipe, photo, scanPhotos, ...fields } = data;
    const aidenData = aidenRecipe ? { aidenRecipe, aidenLink, aidenGrind } : undefined;
    const beanData = buildNewBeanData(fields, { aidenData });
    if (handBrewRecipe) beanData.handBrewRecipe = handBrewRecipe;
    if (handBrewRecipes) beanData.handBrewRecipes = handBrewRecipes;
    if (handBrewIcedRecipes) beanData.handBrewIcedRecipes = handBrewIcedRecipes;
    try {
      // A scan has no canonical bean id yet. Never persist its espresso
      // snapshot with coffeeId:null; create the inventory record first, then
      // attach the exact edited snapshot through the authenticated command.
      const beanId = await addBean(beanData, recordedBeanId);
      let savedBean = { id: beanId, ...beanData };
      if (espressoRecipe) {
        const reboundBase = { ...espressoRecipe, coffeeId: beanId };
        const rebound = { ...reboundBase, fingerprint: espressoRecipeFingerprint(reboundBase) };
        try {
          const result = await executeRecipeCommand({
            actionId: crypto.randomUUID(),
            mode: 'replace_active_recipe',
            coffeeId: beanId,
            slotKey: 'espresso',
            recipe: rebound,
            patch: { espressoRecipe: rebound },
          });
          savedBean = { ...savedBean, ...(result.bean || {}), espressoRecipe: result.bean?.espressoRecipe || rebound };
        } catch (recipeError) {
          console.error('Scanned espresso recipe attach failed:', recipeError);
          showError('Bean saved, but its espresso recipe could not be attached. Open the bean and save again.');
        }
      }
      if (photo && uid && !isDemo) {
        savedBean._scanPhotos = scanPhotos || [photo];
        savedBean._scanUpload = uploadOriginalPhoto(beanId, photo, { writeMode: 'if-empty' }).catch(() => null);
      }
      setNewBeanEntry(savedBean);
    } catch (err) {
      console.error('Failed to save bean:', err);
      showError(saveErrorMessage(err, 'Failed to save bean'));
    }
  };

  const [celebratingBean, setCelebratingBean] = useState(null);

  const handleFinishBag = async (bean) => {
    const hasTasting = tastings.some(t => t.beanId === bean.id);
    if (hasTasting) {
      try {
        await onFinishBean(bean.id);
        setCelebratingBean(bean);
      } catch (err) {
        console.error('Finish failed:', err);
        showError(saveErrorMessage(err));
      }
    } else {
      setFinishPrompt(bean);
    }
  };

  const handleReturnConfirm = async () => {
    if (!returnConfirm) return;
    try {
      await onReturnBean(returnConfirm.id);
      setToast(`${returnConfirm.name} returned to inventory`);
    } catch (err) {
      console.error('Return failed:', err);
      showError(saveErrorMessage(err));
    }
    setReturnConfirm(null);
  };

  const canisterCount = preferences.canisterCount || 3;
  const slotNumbers = Array.from({ length: canisterCount }, (_, i) => i + 1);
  const slots = slotNumbers.map(n => beans.find(b => b.status === 'ACTIVE' && b.jarSlot === n) || null);
  const jarOrder = slots.filter(Boolean); // swipe-nav siblings — jar order, empty slots dropped
  const recs = getRecommendations(beans, 3, onboardingPalate);
  const emptySlots = slotNumbers.filter(n => !beans.find(b => b.status === 'ACTIVE' && b.jarSlot === n));

  const openQuickRecipe = useCallback(() => {
    if (isDemo) {
      onDemoAction?.();
      return;
    }
    setQuickRecipeMenuOpen(false);
    setQuickRecipeOpen(true);
  }, [isDemo, onDemoAction]);

  useBeanLaunch(beanLaunch, beans, { openDetail, setEditBean, aiden, openEspresso, openQuickRecipe, preferences });

  const tapQuickRecipe = useCallback((event) => {
    haptic.light();
    openQuickRecipe(event);
  }, [openQuickRecipe]);

  const openAddBean = useCallback(() => {
    if (isDemo) {
      onDemoAction?.();
      return;
    }
    setQuickRecipeMenuOpen(false);
    onAddBeanQuickAction?.();
  }, [isDemo, onAddBeanQuickAction, onDemoAction]);

  const quickRecipeLongPressHandlers = useLongPress({
    onTap: tapQuickRecipe,
    onLongPress: () => setQuickRecipeMenuOpen(true),
  });

  const handleOpenRec = (beanId) => {
    if (emptySlots.length === 0) return;
    if (emptySlots.length === 1) {
      onOpenBean(beanId, emptySlots[0]);
      return;
    }
    setSlotPicker({ beanId });
  };

  const fetchRecBlurb = async () => {
    if (recs.length === 0) return;
    setRecLoading(true);
    setRecBlurb('');
    try {
      const activeDesc = slots.filter(Boolean).map(b => {
        const ps = getPeakStatus(b);
        return `Jar #${b.jarSlot}: ${b.roaster || b.brand || ''} ${b.name} (${b.origin}, ${b.variety} ${b.process}) | ${ps.days == null ? 'roast date unknown' : ps.days+'d post-roast'}, ${ps.label}`;
      }).join('\n');

      const recDesc = recs.map((r, i) =>
        `${i + 1}. ${r.bean.roaster || r.bean.brand || ''} ${r.bean.name} (${r.bean.origin}, ${r.bean.variety} ${r.bean.process}) | ${r.peakStatus.days == null ? 'roast date unknown' : r.peakStatus.days+'d post-roast'}, ${r.peakStatus.label}, ${r.bean.bagSize ? r.bean.bagSize+'g' : 'weight unknown'}. Notes: ${r.bean.bagNotes || 'none'}`
      ).join('\n');

      const blurb = await getRecBlurb(activeDesc, recDesc);
      setRecBlurb(blurb);
    } catch {
      setRecBlurb("Couldn't load analysis — but the picks below are sorted by urgency and variety.");
    }
    setRecLoading(false);
  };

  const toggleRec = () => {
    const next = !showRec;
    setShowRec(next);
    if (next && !recBlurb && !recLoading) {
      if (isDemo) {
        setRecBlurb("Sign in to unlock AI-powered rotation analysis.");
      } else {
        fetchRecBlurb();
      }
    }
  };

  return (
    <div style={{
      display: 'flex', flexDirection: 'column',
      position: 'absolute', inset: 0,
    }}>
      {/* Editorial page header */}
      <div style={{
        flexShrink: 0,
        background: C.bg,
        padding: '12px 20px 8px',
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
          <div>
            {/* Eyebrow label */}
            <div style={{
              ...type.label,
              color: C.textLight,
              marginBottom: 4,
            }}>
              Your {canisterCount} jar{canisterCount !== 1 ? 's' : ''}
            </div>
            {/* Display title — Fraunces, editorial */}
            <div style={{
              ...type.h2,
              fontFamily: fonts.heading,
              color: C.text,
            }}>
              Active Rotation
            </div>
          </div>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <GlassButton
              compact
              style={{ padding: '10px 16px', minHeight: 44 }}
              aria-label="Quick Recipe"
              {...quickRecipeLongPressHandlers}
            >
              <Camera size={14} /> Quick Recipe
            </GlassButton>
            <QuickRecipeActionMenu
              open={quickRecipeMenuOpen}
              onClose={() => setQuickRecipeMenuOpen(false)}
              onQuickRecipe={openQuickRecipe}
              onAddBean={openAddBean}
            />
          </div>
        </div>
      </div>

      <div style={{
        flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch',
        padding: `16px 20px calc(100px + env(safe-area-inset-bottom, 0px))`,
        background: C.bg,
      }}>
      {beans.length === 0 && (
        <m.div
          {...fadeUp}
          style={{
            ...cardBase,
            textAlign: 'center',
            padding: 40,
          }}
        >
          <video
            src={assetUrl("/images/ruphus-animations/ruphus-empty-cup.mp4")}
            poster={assetUrl("/images/ruphus-animations/ruphus-empty-cup-poster.jpg")}
            autoPlay muted loop playsInline
            style={{
              width: 200, height: 200, objectFit: 'contain', marginBottom: 8,
              WebkitMaskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
              maskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
            }}
          />
          <div style={{ fontFamily: fonts.heading, fontSize: 18, color: C.text, marginBottom: 6 }}>Your rotation is empty</div>
          <div style={{ fontSize: 13, color: C.textMuted, marginBottom: 16 }}>Add your first coffee bag to get started</div>
          <GlassButton onClick={() => { haptic.light(); onOpenBean(null, 1); }}><Plus size={16} /> Add Bean</GlassButton>
        </m.div>
      )}

      {/* Horizontal shelf — paged bean carousel */}
      <div
        ref={shelfRef}
        className="bean-shelf hide-scrollbar"
        onScroll={(e) => {
          const el = e.currentTarget;
          applyShelfDepth(el);
          const mid = el.scrollLeft + el.clientWidth / 2;
          let best = 0, bestD = Infinity;
          Array.from(el.children).forEach((c, idx) => {
            const cc = c.offsetLeft + c.offsetWidth / 2;
            const d = Math.abs(cc - mid);
            if (d < bestD) { bestD = d; best = idx; }
          });
          if (best !== activeJar) setActiveJar(best);
        }}
        style={{
          display: 'flex',
          gap: 16,
          overflowX: 'auto',
          scrollSnapType: 'x mandatory',
          WebkitOverflowScrolling: 'touch',
          padding: '2px 20px 6px',
          margin: '0 -20px',
          scrollPaddingLeft: 20,
        }}
      >
        {slots.map((bean, i) => (
          <div
            key={i}
            style={{ scrollSnapAlign: 'center', flex: '0 0 86%', maxWidth: 430 }}
            {...(i === 0 ? { 'data-tour': 'jar-slots' } : {})}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, padding: '0 2px' }}>
              <span style={{ ...type.label, color: bean ? C.accent : C.textLight, fontSize: 11 }}>Jar {i + 1}</span>
              <div style={{ flex: 1, height: 1, background: C.hairline }} />
            </div>
            <div
              ref={(el) => { cardRefs.current[i] = el; }}
              style={{ transformOrigin: 'center top', willChange: 'transform, opacity' }}
            >
            {bean ? (
              <ShelfCard
                bean={bean}
                onOpenDetail={openDetail}
                actions={
                  <div style={{ padding: '12px 18px 14px', display: 'flex', flexDirection: 'column', gap: 9 }}>
                    <div style={{ borderTop: `1px solid ${C.hairline}`, marginBottom: 1 }} />
                    <div {...(i === 0 ? { 'data-tour': 'brew-button' } : {})}>
                      <BrewButton
                        bean={bean}
                        label={brewMethod.label}
                        isHandBrew={isHandBrew}
                        isEspresso={isEspresso}
                        brewMenuBean={brewMenuBean}
                        setBrewMenuBean={setBrewMenuBean}
                        onAiden={isDemo ? onDemoAction : aiden.handleBrewWithAiden}
                        onHandBrew={isDemo ? onDemoAction : handBrew.handleBrewHandBrew}
                        onEspresso={isDemo ? onDemoAction : openEspresso}
                        compact={false}
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${agentV3Enabled ? 4 : 3}, 1fr)`, gap: 8 }}>
                      <PillButton color={C.green} bg={C.greenBg} icon={<Bean size={18} />} label="Taste" onClick={() => onStartTastingSession?.(bean.id)} />
                      <PillButton color={C.accent} bg={C.accentSoft} icon={<img src="/images/ruphus-avatar.png" alt="" style={{ width: 22, height: 22, borderRadius: '50%', objectFit: 'cover', display: 'block' }} />} label="Learn" onClick={() => (isDemo ? onDemoAction : handleLearn)?.(bean)} />
                      {agentV3Enabled && <PillButton color={C.accent} bg={C.accentSoft} icon={<MessageCircle size={18} />} label="Ask Ruphus" onClick={() => onOpenRuphus?.({ coffeeRef: bean.id, surface: 'bean_card' })} />}
                      <PillButton color={C.red} bg={C.redBg} icon={<Archive size={18} />} label="Finish" onClick={() => handleFinishBag(bean)} />
                    </div>
                  </div>
                }
              />
            ) : (
              <m.div
                whileTap={{ scale: 0.985 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                onClick={() => onOpenBean(null, i + 1)}
                style={{
                  ...cardBase, borderRadius: 28,
                  background: C.accentSoft, border: `1.5px dashed ${C.accentLight}`,
                  height: 448, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', textAlign: 'center',
                  cursor: 'pointer', padding: '28px 24px', WebkitTapHighlightColor: 'transparent',
                }}
              >
                <div style={{ width: 56, height: 56, borderRadius: radius.pill, background: 'rgba(162,99,47,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
                  <Plus size={26} color={C.accent} />
                </div>
                <div style={{ ...type.h2, color: C.text, marginBottom: 6 }}>Open a bean</div>
                <div style={{ ...type.body, color: C.textLight, maxWidth: 200 }}>Tap to fill this jar from your inventory</div>
              </m.div>
            )}
            </div>
          </div>
        ))}
      </div>

      {/* Page indicator — tracks the focused jar */}
      {slots.length > 1 && (
        <div style={{ display: 'flex', justifyContent: 'center', gap: 6, marginTop: 16 }}>
          {slots.map((_, i) => (
            <m.div
              key={i}
              animate={{ width: i === activeJar ? 18 : 6, opacity: i === activeJar ? 1 : 0.4 }}
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              style={{ height: 6, borderRadius: 3, background: i === activeJar ? C.accent : C.accentLight }}
            />
          ))}
        </div>
      )}

      {/* Recommendations */}
      {recs.length > 0 && (
        <div style={{ marginTop: 24 }}>
          {/* Eyebrow row + toggle */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div style={{ flex: 1, height: 1, background: C.hairline }} />
            <Btn variant="ghost" onClick={toggleRec} style={{ fontSize: 12, gap: 5, padding: '6px 12px' }}>
              <Star size={12} /> {showRec ? 'Hide' : 'Show'} Recommendations
            </Btn>
            <div style={{ flex: 1, height: 1, background: C.hairline }} />
          </div>

          {showRec && (
            <m.div
              variants={listContainer}
              initial="initial"
              animate="animate"
              style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              {/* AI Blurb */}
              <m.div
                variants={listItem}
                style={{
                  background: C.amberBg,
                  borderRadius: radius.lg,
                  padding: '16px 18px',
                  border: `1px solid ${C.border}`,
                }}
              >
                <div style={{ ...type.label, color: C.amber, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Star size={11} />What to Open Next
                </div>
                {recLoading ? (
                  <div style={{ ...type.body, color: C.textMuted, fontStyle: 'italic' }}>Analyzing your rotation...</div>
                ) : recBlurb ? (
                  <div style={{ ...type.body, color: C.text, lineHeight: 1.6 }}>{recBlurb}</div>
                ) : null}
              </m.div>

              {/* Recommendation Cards */}
              {recs.map((r, idx) => (
                <m.div key={r.bean.id} variants={listItem} style={{ ...cardBase, padding: '16px 18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{
                          ...type.caption,
                          color: C.amber, background: C.amberBg,
                          padding: '2px 8px', borderRadius: radius.pill,
                          border: `1px solid ${C.border}`,
                        }}>
                          #{idx + 1}
                        </span>
                        <div style={{ fontFamily: fonts.heading, fontSize: 17, fontWeight: 600, color: C.text }}>{r.bean.name}</div>
                      </div>
                      <div style={{ ...type.body, color: C.textMuted }}>
                        {r.bean.roaster} · {r.bean.origin} · {r.bean.variety} {r.bean.process}
                      </div>
                      <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                        <Badge color={r.peakStatus.color} bg={r.peakStatus.bg}>{r.peakStatus.label}</Badge>
                        {r.bean.bagSize ? <Badge color={C.textMuted} bg={C.bgDeep}>{r.bean.bagSize}g</Badge> : null}
                        {r.peakStatus.days != null && <Badge color={C.textMuted} bg={C.bgDeep}>{r.peakStatus.days}d post-roast</Badge>}
                      </div>
                      {r.bean.bagNotes && r.bean.bagNotes !== '(not logged)' && (
                        <div style={{ ...type.caption, color: C.textLight, fontStyle: 'italic', marginTop: 8 }}>
                          ☕ {r.bean.bagNotes}
                        </div>
                      )}
                    </div>
                  </div>

                  {emptySlots.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      {slotPicker?.beanId === r.bean.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ ...type.body, color: C.textMuted }}>Which jar?</span>
                          {emptySlots.map(s => (
                            <Btn key={s} variant="primary" onClick={() => { onOpenBean(r.bean.id, s); setSlotPicker(null); }} style={{ fontSize: 12, padding: '5px 12px' }}>
                              Jar #{s}
                            </Btn>
                          ))}
                          <Btn variant="ghost" onClick={() => setSlotPicker(null)} style={{ fontSize: 12, padding: '5px 8px' }}>
                            <X size={12} />
                          </Btn>
                        </div>
                      ) : (
                        <Btn variant="small" onClick={() => handleOpenRec(r.bean.id)}>
                          <Plus size={12} /> Open This Bean
                        </Btn>
                      )}
                    </div>
                  )}
                </m.div>
              ))}
            </m.div>
          )}
        </div>
      )}
      </div>
      <AidenModal
        open={aiden.aidenModal}
        onClose={aiden.closeAidenModal}
        bean={aiden.aidenBean}
        recipe={aiden.aidenRecipe}
        result={aiden.aidenResult}
        loading={aiden.aidenLoading}
        error={aiden.aidenError}
        phase={aiden.aidenPhase}
        onRetry={aiden.onRetry}
        onRetryPush={aiden.onRetryPush}
        onRegenerate={aiden.onRegenerate}
        onPushCached={aiden.onPushCached}
        icedResult={aiden.icedResult}
        icedLoading={aiden.icedLoading}
        icedError={aiden.icedError}
        onPushIced={aiden.onPushIced}
        onRetryIcedPush={aiden.onRetryIcedPush}
        attemptId={aiden.attemptContext?.id || null}
        revisionId={aiden.attemptContext?.revisionId || null}
        provenanceSource={aiden.attemptContext?.source || null}
        recipeProvenance={aiden.aidenBean?.recipeProvenance?.aiden || null}
        onOpenRuphus={agentV3Enabled ? onOpenRuphus : undefined}
        onRetryAttempt={aiden.retryAttempt}
        onSendAsNewProfile={aiden.sendAsNewProfile}
        onCompleteAttempt={aiden.completeAttempt}
        onStartTasting={onStartTastingSession}
      />
      <HandBrewModal
        onDismissAttempt={onDismissRuphusAttempt}
        open={handBrew.handBrewModal}
        onClose={handBrew.closeHandBrewModal}
        recipe={handBrew.handBrewRecipe}
        icedRecipe={handBrew.handBrewIcedRecipe}
        icedLoading={handBrew.handBrewIcedLoading}
        icedError={handBrew.handBrewIcedError}
        icedUnsupported={handBrew.handBrewIcedUnsupported}
        onRetryIced={handBrew.onRetryIced}
        onOpenSavedIced={handBrew.onOpenSavedIced}
        loading={handBrew.handBrewLoading}
        error={handBrew.handBrewError}
        errorCount={handBrew.handBrewErrorCount}
        phase={handBrew.handBrewPhase}
        onRetry={handBrew.onRetry}
        onRetrySave={handBrew.onRetrySave}
        onRegenerate={handBrew.onRegenerate}
        onKalitaSizeChange={handBrew.handleKalitaSizeChange}
        onV60VariantChange={handBrew.handleV60VariantChange}
        onKalitaIcedChillingMethodChange={handBrew.handleKalitaIcedChillingMethodChange}
        bean={currentBrewBean}
        tastings={tastings}
        attemptId={handBrew.attemptContext?.id || null}
        revisionId={handBrew.attemptContext?.revisionId || null}
        provenanceSource={handBrew.attemptContext?.source || null}
        autoStartAttempt={handBrew.autoStartAttempt}
        recipeProvenance={currentBrewBean?.recipeProvenance?.[slotForRecipe(handBrew.handBrewRecipe)] || null}
        onOpenRuphus={agentV3Enabled ? onOpenRuphus : undefined}
        onStartTasting={onStartTastingSession}
        userCoffeeGrams={handBrew.userCoffeeGrams}
        onCoffeeGramsChange={handBrew.handleCoffeeGramsChange}
        onSourceCoffeeGramsChange={handBrew.handleSourceCoffeeGramsChange}
        onPersistDose={handBrew.persistDose}
        onSaveGrind={handBrew.saveGrind}
        onSaveTimingEvent={handBrew.saveTimingEvent}
        onTimerStart={handBrew.startAttemptTimer}
        sourceTimerState={ruphusAttempt?.sourceTimerState || null}
        sourceTimerBinding={ruphusAttempt?.sourceTimerBinding || ruphusAttempt?.sourceTimerIdentity || null}
        onSourceTimerStateChange={persistSourceTimerState}
      />
      <EspressoModal
        open={espresso.espressoModal}
        onClose={espresso.closeEspressoModal}
        bean={espresso.espressoBean}
        recipe={espresso.espressoRecipe}
        loading={espresso.espressoLoading}
        error={espresso.espressoError}
        phase={espresso.espressoPhase}
        notice={espresso.espressoNotice}
        setupMismatch={espresso.espressoSetupMismatch}
        onStartCurrentSetup={espresso.startEspressoForCurrentSetup}
        onRetry={espresso.onRetry}
        onRegenerate={espresso.onRegenerate}
        onSave={espresso.saveEspressoRecipe}
        onUndo={espresso.undoEspressoRecipe}
        onDoseChange={espresso.editEspressoDose}
        onYieldChange={espresso.editEspressoYield}
        onOpenChat={agentV3Enabled ? openEspressoChat : undefined}
        onStartTasting={() => onStartTastingSession?.(espresso.espressoBean?.id, null, espresso.espressoRecipe ? espressoTastingContext({ recipe: espresso.espressoRecipe, savedRecipe: espresso.espressoBean?.espressoRecipe, setup: espresso.espressoRecipe.setup, revisionId: espresso.espressoBean?.activeRevisionIds?.espresso }) : null)}
      />
      <Modal open={!!returnConfirm} onClose={() => setReturnConfirm(null)} title="Return to Inventory?" centered>
        {returnConfirm && (
          <div>
            <div style={{ fontSize: 14, color: C.text, marginBottom: 16, lineHeight: 1.5 }}>
              Return <strong>{returnConfirm.name}</strong> to sealed inventory? Jar #{returnConfirm.jarSlot} will be freed.
            </div>
            <Btn variant="primary" onClick={handleReturnConfirm} style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}>
              Yes, Return It
            </Btn>
            <Btn variant="ghost" onClick={() => setReturnConfirm(null)} style={{ width: '100%', justifyContent: 'center' }}>
              Cancel
            </Btn>
          </div>
        )}
      </Modal>
      <ProfessorRuphusSlideUp {...ruphusProps} />
      <FinishBagPrompt
        open={!!finishPrompt}
        onClose={(msg) => { setFinishPrompt(null); if (msg) setToast(msg); }}
        bean={finishPrompt}
        onFinish={onFinishBean}
        onAddTasting={addTasting}
        onUpdateTasting={updateTasting}
        beans={beans}
      />
      <CelebrationSheet
        open={!!celebratingBean}
        clip="ruphus-fist-pump"
        title="Bag finished!"
        subtitle="On to the next one, brewer."
        afterPlayMs={2200}
        onDone={() => { setCelebratingBean(null); setToast('Bag finished!'); }}
        onClose={() => setCelebratingBean(null)}
      />
      <Toast {...toastProps} />
      <QuickRecipeFlow
        open={quickRecipeOpen}
        onClose={() => setQuickRecipeOpen(false)}
        onSaveToInventory={handleSaveToInventory}
        addBean={addBean}
        addTasting={addTasting}
        onStartTastingSession={onStartTastingSession}
      />
      {newBeanEntry && (
        <EditBeanModal
          open={!!newBeanEntry}
          onClose={() => setNewBeanEntry(null)}
          bean={newBeanForModal}
          updateBean={updateBean}
          deleteBean={deleteBean}
          // Not isNewBean: Cancel must not delete the bean, which is also its
          // Archive record from Quick Recipe.
          uid={uid}
        />
      )}
      {detailBean && (
        <BeanDetailCard
          bean={detailBean}
          tastings={tastings}
          originRect={morphRect}
          siblings={jarOrder}
          onNavigate={(b) => openDetail(b, null)}
          onClose={closeDetail}
          onLearn={(b) => { closeDetail(); (isDemo ? onDemoAction : handleLearn)?.(b); }}
          onAskRuphus={agentV3Enabled ? ((b) => { closeDetail(); onOpenRuphus?.({ coffeeRef: b.id, surface: 'bean_card' }); }) : undefined}
          onReturn={(b) => { closeDetail(); isDemo ? onDemoAction?.() : setReturnConfirm(b); }}
          onFreeze={handleFreeze}
          onEdit={(b) => { closeDetail(); isDemo ? onDemoAction?.() : setEditBean(b); }}
          onOpenBrews={onOpenBrews ? id => { closeDetail(); onOpenBrews(id); } : undefined}
          onOpenTasting={(t) => setDetailTasting(t)}
          onUndoRecipe={undoRuphusRecipe}
        />
      )}
      {detailTasting && (
        <TastingDetailCard tasting={detailTasting} bean={detailBean} z={5000} onClose={() => setDetailTasting(null)} onOpenRuphus={agentV3Enabled ? onOpenRuphus : undefined} />
      )}
      {editBean && (
        <EditBeanModal
          open={!!editBean}
          onClose={() => setEditBean(null)}
          bean={editBean}
          updateBean={updateBean}
          deleteBean={deleteBean}
          uid={uid}
        />
      )}
    </div>
  );
};
