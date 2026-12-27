// Tasting tab — ported from prototype lines 500-789
// 2 modes: list, form. Guided tasting lives in TastingWizard (full-screen overlay);
// the old chat-takeover coach was removed once the wizard replaced its entry points.
import { useState, useEffect, useRef, useMemo } from 'react';
import { assetUrl } from "../lib/assetUrl";
import { MessageCircle, Plus, Check, Pencil, Trash2, Share2, ChevronRight } from 'lucide-react';
import { C, fonts, type, shadows, radius, glass, cardBase, brewSize } from '../styles/theme';
import { m, listContainer, listItem, fadeUp } from '../lib/motion';
import { AnimatePresence, useReducedMotion } from 'framer-motion';
import { TasteFingerprint } from '../components/TasteFingerprint';
import { TastingDetailCard } from '../components/TastingDetailCard';
import { BrewHistory } from '../components/BrewHistory';
import { SegmentedControl } from '../components/SegmentedControl';
import { haptic } from '../lib/haptics';
import { today } from '../lib/peakStatus';
import { convertTastingScores } from '../lib/professorRuphus';
import { StarRating } from '../components/StarRating';
import { Btn } from '../components/Btn';
import { GlassButton } from '../components/GlassButton';
import { Toast } from '../components/Toast';
import { useErrorToast } from '../hooks/useErrorToast';
import { saveErrorMessage } from '../lib/confirmWrite';
import { TastingForm } from '../components/TastingForm';
import { TastingWizard } from '../components/tasting/TastingWizard';
import { TastingShareCard, captureShareCard, offScreenStyle } from '../components/ShareCard';
import { shareImage } from '../lib/share';
import { useSubscription } from '../contexts/SubscriptionContext';
import { usePaywall } from '../hooks/usePaywall.jsx';
import { FREE_LIMITS } from '../lib/subscriptionConfig';
import { isRuphusAgentV3Enabled } from '../lib/ruphus/featureFlags';
import { saveRuphusTasting } from '../lib/ruphusTasting';
import { resolveBrewContext, tastingSnapshotFromContext } from '../lib/brewContext';
import { espressoSetupKey } from '../lib/espressoRecipes';
import { isEspressoBrewMethod } from '../lib/brewMethods';

// ─────────────────────────────────────────────────────────────
// List-mode helpers (added for redesign)
// ─────────────────────────────────────────────────────────────

// "Today" / "Yesterday" / "3 days ago" / "Apr 12" — gentler than raw ISO
// in the tasting journal card header.
const formatDateRelative = (iso) => {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  if (isNaN(d)) return iso;
  const now = new Date();
  const days = Math.round((now - d) / (1000 * 60 * 60 * 24));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};


export const TastingTab = ({ uid, beans, tastings, updateBean, saveHandBrewTiming, onStartTasting, journalLaunch, onJournalConsumed, preferences = null, pendingTastingContext = null, onAddTasting, onUpdateTasting, onDeleteTasting, wizardDraft = null, onWizardDraftChange = () => {}, pendingTastingBeanId, pendingTastingAttemptId = null, onPendingTastingConsumed, onRuphusAttemptCompleted, onboardingPalate = null, isDemo, onDemoAction, onOpenRuphus }) => {
  const active = useMemo(() => beans.filter(b => b.status === 'ACTIVE'), [beans]);
  const sealed = useMemo(() => beans.filter(b => b.status === 'SEALED'), [beans]);
  // Tasting picker shows all non-finished beans. Active (in-jar) beans get
  // priority — they're listed first AND the dropdown defaults to one of them
  // — but a user with no jars filled can still pick a sealed bean to taste.
  const tastable = useMemo(() => [...active, ...sealed], [active, sealed]);
  const [sel, setSel] = useState(active[0]?.id || sealed[0]?.id || '');
  const { hasPro, freeUsage } = useSubscription();
  const { requirePlan } = usePaywall();
  const agentV3Enabled = isRuphusAgentV3Enabled({ uid, isDemo });
  const { errorMsg, showError, hideError } = useErrorToast();
  // Background tasting score conversion for spider chart overlay
  const convertScoresInBackground = (tastingId, tastingData) => {
    const bean = beans.find(b => b.id === tastingData.beanId);
    if (!bean) return;
    // Only convert if there's meaningful text to convert
    const hasText = tastingData.aroma || tastingData.acidity || tastingData.sweetness ||
      tastingData.body || tastingData.firstSip || tastingData.finish;
    if (!hasText) return;
    convertTastingScores(tastingData, bean)
      .then(scores => onUpdateTasting(tastingId, { tastingScores: scores }))
      .catch(err => console.log('Score conversion skipped:', err.message));
  };
  const reduceMotion = useReducedMotion();
  const [detailTasting, setDetailTasting] = useState(null);
  const [mode, setMode] = useState('list');
  const [sortBy, setSortBy] = useState('date');
  const [journal, setJournal] = useState(journalLaunch?.section || 'brews');
  const [filterBean, setFilterBean] = useState(journalLaunch?.beanId || null);
  const topRef = useRef(null);
  const [manualCup, setManualCup] = useState(null);
  const [linkedBrew, setLinkedBrew] = useState(null);
  const [linkedReview, setLinkedReview] = useState(null);
  useEffect(() => {
    if (!linkedReview) return;
    const item = tastings.find(t => t.id === linkedReview);
    if (item) { setDetailTasting(item); setLinkedReview(null); }
  }, [linkedReview, tastings]);
  const showReviews = mode === 'list' && journal === 'reviews';
  useEffect(() => {
    if (!journalLaunch) return;
    setFilterBean(journalLaunch.beanId || null);
    setLinkedReview(journalLaunch.tastingId || null);
    setLinkedBrew(journalLaunch.brew || null);
    setJournal(journalLaunch.section);
    setMode('list');
    onJournalConsumed?.();
    if (journalLaunch.beanId && tastable.some(b => b.id === journalLaunch.beanId)) setSel(journalLaunch.beanId);
    topRef.current?.scrollIntoView?.({ block: 'start' });
  }, [journalLaunch, onJournalConsumed, tastable]);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(null);
  // Intelligent tasting wizard — the guided-tasting experience (replaces the chat takeover).
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardAttemptId, setWizardAttemptId] = useState(null);
  const [wizardLaunchContext, setWizardLaunchContext] = useState(null);
  const setWizardDraft = onWizardDraftChange;

  const tastingFields = {
    aroma: 'Aroma', firstSip: 'First sip', acidity: 'Acidity', sweetness: 'Sweetness',
    body: 'Body', finish: 'Finish', oneWord: 'One-word score', notes: 'Notes', changeTomorrow: 'Change tomorrow?',
  };
  const inputStyle = {
    width: '100%', padding: '8px 10px', minHeight: 44, borderRadius: 8,
    border: `1px solid ${C.border}`, fontFamily: fonts.body,
    fontSize: 16, background: C.bg, color: C.text, boxSizing: 'border-box',
  };

  const getBeanName = (id) => {
    const b = beans.find(x => x.id === id);
    return b ? `${b.name} (${b.roaster})` : 'Unknown';
  };

  const handleFormSubmit = async (formData) => {
    if (manualCup) {
      const saved = await saveWizardTasting({ ...formData, ...manualCup, date: today() });
      if (saved) setManualCup(null);
      return;
    }
    const tastingData = { date: today(), ...formData };
    try {
      const tastingId = await onAddTasting(tastingData);
      haptic.success();
      if (tastingId) convertScoresInBackground(tastingId, tastingData);
      setJournal('reviews');
      setMode('list');
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't save tasting. Check your connection and try again."));
    }
  };

  const sorted = [...tastings].sort((a, b) => {
    if (sortBy === 'rating') return (b.rating || 0) - (a.rating || 0);
    const timestamp = t => t.createdAt?.toMillis?.() ?? (Date.parse(t.createdAt) || 0);
    return String(b.date ?? '').localeCompare(String(a.date ?? '')) || timestamp(b) - timestamp(a);
  });

  const updateRating = async (id, rating) => {
    try { await onUpdateTasting(id, { rating }); }
    catch (err) { showError(saveErrorMessage(err, "Couldn't update rating. Check your connection.")); }
  };

  const editRef = useRef(null);
  useEffect(() => {
    if (editingId) editRef.current?.scrollIntoView({ block: 'start' });
  }, [editingId]);
  const startEdit = (t) => { setDetailTasting(null); setJournal('reviews'); setEditingId(t.id); setEditForm({ ...t }); };
  const saveEdit = async () => {
    if (!editForm) return;
    const { id, createdAt, updatedAt, ...fields } = editForm;
    try {
      await onUpdateTasting(editingId, fields);
      setEditingId(null);
      setEditForm(null);
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't save changes. Check your connection and try again."));
    }
  };
  const cancelEdit = () => { setEditingId(null); setEditForm(null); };

  // Open the intelligent tasting wizard (same demo + free-tier gate as the old chat entry).
  const startWizard = async () => {
    if (isDemo) { onDemoAction?.(); return; }
    if (!hasPro && (freeUsage?.tasteTests ?? 0) >= FREE_LIMITS.tasteTests
      && !(await requirePlan({ feature: 'taste_cap', promote: 'pro' }))) return;
    haptic.medium();
    setWizardLaunchContext(null);
    if (wizardDraft?.beanId) setSel(wizardDraft.beanId);
    setWizardOpen(true);
  };

  const closeWizard = (opts = {}) => {
    if (opts.clearDraft) setWizardDraft(null);
    setWizardLaunchContext(null);
    setWizardOpen(false);
  };

  // Wizard saved a tasting — it already wrote tastingScores directly (real fingerprint), so we
  // persist as-is without the background LLM score conversion that the manual/chat paths use.
  const saveWizardTasting = async (record) => {
    try {
      // Agent-started attempts use the server seam so recipe provenance and
      // the attempt's immutable snapshot cannot be supplied by the client.
      if (record?.attemptId) {
        const { attemptId, ...sensory } = record;
        await saveRuphusTasting({ attemptId, coffeeId: record.beanId, sensory });
        onRuphusAttemptCompleted?.();
      } else {
        await onAddTasting(record.cupContext?.brewSessionId ? { ...record, brewSessionId: record.cupContext.brewSessionId } : record);
      }
      setWizardDraft(null);
      setWizardAttemptId(null);
      setWizardLaunchContext(null);
      setWizardOpen(false);
      setJournal('reviews');
      setMode('list');
      return true;
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't save tasting. Check your connection and try again."));
      return false;
    }
  };

  // Cross-tab bridge: BrewTimer completion sets pendingTastingBeanId in App.
  // Here we consume it — pre-select the bean, open the guided tasting WIZARD, and clear the
  // flag. The effect re-runs whenever beans updates, so if the pending bean isn't in the list
  // yet (e.g. a Firestore round-trip is pending), we keep the flag set and retry on the next
  // beans update. A refused plan check still clears the flag since that's a terminal outcome.
  useEffect(() => {
    if (!pendingTastingBeanId) return;
    const bean = beans.find(b => b.id === pendingTastingBeanId);
    if (!bean) {
      // Don't clear — wait for beans to include this id on a future render.
      return;
    }
    if (!hasPro && (freeUsage?.tasteTests ?? 0) >= FREE_LIMITS.tasteTests) {
      // A confirmed plan re-runs this effect through hasPro and opens the wizard.
      let current = true;
      requirePlan({ feature: 'taste_cap', promote: 'pro' }).then((allowed) => {
        if (current && !allowed) onPendingTastingConsumed?.();
      });
      return () => { current = false; };
    }
    if (wizardDraft?.beanId && wizardDraft.beanId !== pendingTastingBeanId) setWizardDraft(null);
    setWizardAttemptId(pendingTastingAttemptId || null);
    // Capture before consuming the app bridge. App clears its pending prop in
    // the same effect batch, so the wizard must retain the exact handoff locally.
    setWizardLaunchContext(pendingTastingContext || null);
    setSel(pendingTastingBeanId);
    setWizardOpen(true);
    onPendingTastingConsumed?.();
  }, [pendingTastingBeanId, beans, hasPro, freeUsage, wizardDraft, setWizardDraft]); // eslint-disable-line react-hooks/exhaustive-deps

  // Share tasting state
  const [sharingId, setSharingId] = useState(null);
  const shareCardRef = useRef(null);
  const shareDataRef = useRef(null);

  const handleShareTasting = async (tasting) => {
    if (sharingId) return;
    const bean = beans.find(b => b.id === tasting.beanId);
    shareDataRef.current = { tasting, bean };
    setSharingId(tasting.id);
    // Wait for React to commit the off-screen card AND for the browser to
    // paint it. Double rAF is the minimum correct wait on iOS WKWebView:
    // first frame = commit, second frame = guaranteed-painted. The old 50ms
    // setTimeout sometimes fired before commit on slow devices, producing
    // blank share cards.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    try {
      const dataUrl = await captureShareCard(shareCardRef);
      if (!dataUrl) return;
      const beanName = bean ? `${bean.name} by ${bean.roaster}` : 'my coffee';
      await shareImage(dataUrl, `My tasting of ${beanName} on 2manybeans`);
    } catch (e) {
      if (e.name !== 'AbortError') console.error('Share failed:', e);
    } finally {
      setSharingId(null);
      shareDataRef.current = null;
    }
  };

  const selectedBean = beans.find(b => b.id === sel);
  const draftBean = wizardDraft?.beanId ? beans.find(b => b.id === wizardDraft.beanId) : null;

  const wizardBean = (wizardOpen && draftBean) || beans.find(b => b.id === sel) || active[0] || sealed[0] || null;
  const espressoMethodActive = isEspressoBrewMethod(preferences?.brewMethod);
  const currentEspressoSetupKey = espressoMethodActive ? espressoSetupKey(preferences) : null;
  const directEspressoRecipe = espressoMethodActive && wizardBean?.espressoRecipe?.setupKey && currentEspressoSetupKey
    && wizardBean.espressoRecipe.setupKey === currentEspressoSetupKey
    ? wizardBean.espressoRecipe
    : null;
  const directBrewContext = wizardBean ? tastingSnapshotFromContext(resolveBrewContext({
    method: preferences?.brewMethod,
    preferences: espressoMethodActive ? preferences : null,
    recipe: directEspressoRecipe,
  })) : null;

  return (
    <div ref={topRef} style={{ scrollMarginTop: 12 }}>
      {/* Intelligent tasting wizard — full-screen overlay (portals to body) */}
      {wizardOpen && wizardBean && (
        <TastingWizard
          bean={wizardBean}
          beans={beans}
          tastings={tastings}
          onboardingPalate={onboardingPalate}
          isPro={hasPro}
          reduce={reduceMotion}
          draft={wizardDraft}
          brewContext={wizardDraft?.brewContext || wizardLaunchContext || pendingTastingContext || directBrewContext}
          preferences={preferences}
          onDraftChange={setWizardDraft}
          attemptId={wizardAttemptId}
          onSave={saveWizardTasting}
          onClose={closeWizard}
          onOpenRuphus={agentV3Enabled ? ((contextRef, starterIntent) => onOpenRuphus?.(contextRef, starterIntent)) : undefined}
          onSwitchToManual={() => {
            const cupContext = wizardDraft?.brewContext || wizardLaunchContext;
            setManualCup(cupContext?.brewSessionId || wizardAttemptId ? {
              beanId: wizardBean.id, ...(cupContext ? { cupContext } : {}),
              ...(wizardAttemptId ? { attemptId: wizardAttemptId } : {}),
            } : null);
            setWizardDraft(null); setWizardOpen(false); setMode('form');
          }}
        />
      )}

      <>
          <div data-masthead style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 'var(--tasting-space, 12px)' }}>
            <div style={{ ...type.display, fontSize: brewSize(34), color: C.text }}>Tasting</div>
            {mode === 'list' && <button type="button" onClick={() => { setManualCup(null); setMode('form'); }}
              style={{ background: 'none', border: 0, minHeight: 44, padding: '0 3px', font: '600 ' + brewSize(15) + ' ' + fonts.body,
                color: C.accentDark, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Plus size={17} aria-hidden /> Log manually
            </button>}
          </div>

          {/* Non-list modes (form) still need a Cancel affordance — surface
              it as a quiet link here since we no longer have header buttons. */}
          {mode === 'form' && (
            <div style={{ marginBottom: 10 }}>
              <Btn variant="ghost" style={{ color: C.accentDark, minHeight: 44 }} onClick={() => { setManualCup(null); setMode('list'); }}>Cancel</Btn>
            </div>
          )}

          {/* REDESIGN: guided-tasting invitation card (list mode only) */}
          {mode === 'list' && !(filterBean && journal === 'brews') && (() => {
            const hasDraft = !!draftBean;
            const onDeck = draftBean || beans.find(b => b.id === sel) || active[0] || sealed[0] || null;
            const hasBeans = !!onDeck;
            const ctaLabel = hasDraft ? `Resume your ${draftBean.name} tasting` : (hasBeans ? 'Start guided tasting' : 'Add a bean to start');
            return (
                <div data-tour="new-tasting" className={hasBeans ? 'tasting-launch' : undefined} style={{ marginBottom: 'var(--tasting-space, 20px)' }}>
                  {/* On-deck bean chip — tappable to switch. Hidden <select>
                      overlays the whole chip for a native picker on mobile. */}
                  {hasBeans && (
                    <div style={{
                      background: C.card,
                      border: `1px solid ${C.borderLight}`,
                      borderRadius: radius.md, padding: 'var(--tasting-chip-pad, 11px 13px)',
                      display: 'flex', alignItems: 'center', gap: 10,
                      marginBottom: 'var(--tasting-chip-gap, 9px)', position: 'relative',
                      boxShadow: shadows.e1,
                    }}>
                      {onDeck.photoUrl ? (
                        <img
                          className="tasting-jar"
                          src={onDeck.photoUrl}
                          alt={onDeck.name}
                          style={{
                            width: 36, height: 36, borderRadius: 10,
                            objectFit: 'cover',
                            boxShadow: '0 1px 3px rgba(92,61,46,0.18)',
                            flexShrink: 0,
                          }}
                        />
                      ) : (
                        <div className="tasting-jar" style={{
                          width: 36, height: 36, borderRadius: 10,
                          background: C.accent, color: C.cream,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontFamily: fonts.heading, fontSize: 15, fontWeight: 600,
                          boxShadow: '0 1px 3px rgba(92,61,46,0.18)',
                          flexShrink: 0,
                        }}>
                          {onDeck.jarSlot ? `#${onDeck.jarSlot}` : '•'}
                        </div>
                      )}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: brewSize(10), fontWeight: 800, letterSpacing: 1.2, color: C.textMuted, textTransform: 'uppercase' }}>
                          {hasDraft ? 'Resume draft' : (onDeck.jarSlot ? `On deck · Jar ${onDeck.jarSlot}` : 'On deck · Sealed')}
                        </div>
                        <div style={{
                          fontFamily: fonts.heading, fontSize: brewSize(15), color: C.text, fontWeight: 500, lineHeight: 1.15,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1,
                        }}>{onDeck.name}</div>
                        <div style={{
                          fontSize: brewSize(11), color: C.textMuted,
                          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        }}>
                          {onDeck.roaster}{onDeck.origin ? ` · ${onDeck.origin}` : ''}
                        </div>
                      </div>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.textLight} strokeWidth="2" strokeLinecap="round">
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                      <select
                        value={onDeck.id}
                        onChange={e => {
                          const nextBeanId = e.target.value;
                          if (wizardDraft?.beanId && nextBeanId !== wizardDraft.beanId) setWizardDraft(null);
                          setSel(nextBeanId);
                        }}
                        aria-label="Pick bean to taste"
                        style={{
                          position: 'absolute', inset: 0, width: '100%', height: '100%',
                          opacity: 0, appearance: 'none', WebkitAppearance: 'none',
                          background: 'transparent', border: 'none', fontSize: 16,
                          color: 'transparent',
                        }}
                      >
                        {active.length > 0 && (
                          <optgroup label="In Jars">
                            {active.map(b => <option key={b.id} value={b.id}>{b.name} (#{b.jarSlot})</option>)}
                          </optgroup>
                        )}
                        {sealed.length > 0 && (
                          <optgroup label="Sealed">
                            {sealed.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </optgroup>
                        )}
                      </select>
                    </div>
                  )}

                  {/* Big primary CTA — Liquid Glass (iOS 26): tinted-glass body + specular rim
                      sheen + inner glow + floating shadow; press scales + brightens + springs. */}
                  <GlassButton
                    fullWidth
                    onClick={hasBeans ? startWizard : undefined}
                    disabled={!hasBeans}
                    whileTap={reduceMotion || !hasBeans ? undefined : { scale: 0.975, filter: 'brightness(1.08)' }}
                    aria-label={ctaLabel}
                    style={{
                      padding: 'var(--tasting-button-pad, 10px 16px)', borderRadius: radius.lg,
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <span className="tasting-icon" style={{ width: 30, height: 30, borderRadius: '50%', background: hasBeans ? 'rgba(255,255,255,0.20)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <MessageCircle size={16} />
                      </span>
                      <span style={{ minWidth: 0, fontSize: brewSize(16), lineHeight: 1.25, whiteSpace: 'normal' }}>{hasDraft ? 'Resume tasting' : ctaLabel}</span>
                    </span>
                  </GlassButton>

                </div>
            );
          })()}
      </>

      {/* Form Mode */}
      {mode === 'form' && (
        <TastingForm beans={tastable} initialBeanId={sel} beanId={manualCup?.beanId} beanLabel={manualCup && getBeanName(manualCup.beanId)} onSubmit={handleFormSubmit} submitLabel="Save Tasting" />
      )}

      {mode === 'list' && <div>
        <div className="journal-heading">
          <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted }}>Journal</div>
          <div style={{ flex: 1, height: 1, background: C.hairline }} />
        </div>
        <div style={{ marginBottom: 'var(--tasting-space, 12px)' }}>
          <SegmentedControl options={[[ 'brews', 'Brews' ], [ 'reviews', 'Reviews' ]]} fullWidth
            value={journal} onChange={k => { haptic.selection(); setJournal(k); }} reduce={reduceMotion} groupId="journal" />
        </div>
        {journal === 'brews' && <BrewHistory key={uid} uid={uid} beans={beans} tastings={tastings} isDemo={isDemo}
          preferences={preferences} filterBeanId={filterBean} onFilterBean={setFilterBean}
          linkedBrew={linkedBrew} onLinkConsumed={() => setLinkedBrew(null)}
          onReview={setDetailTasting} onOpenRuphus={agentV3Enabled ? onOpenRuphus : undefined}
          updateBean={updateBean} saveHandBrewTiming={saveHandBrewTiming} onStartTasting={onStartTasting} />}
        {showReviews && tastings.length > 0 && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 8 }}>
          <span style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted }}>{tastings.length} {tastings.length === 1 ? 'review' : 'reviews'}</span>
          <select aria-label="Review order" value={sortBy} onChange={e => setSortBy(e.target.value)}
            style={{ border: 0, minHeight: 44, font: '600 ' + brewSize(16) + ' ' + fonts.body, color: C.accentDark, background: 'transparent' }}>
            <option value="date">Recent</option><option value="rating">Top rated</option>
          </select>
        </div>}
      </div>}

      {/* Tasting Cards */}
      {showReviews && (
      <div>
      {sorted.map((t, idx) => {
        const isEditing = editingId === t.id;

        if (isEditing && editForm) return (
          <div ref={editRef} key={t.id} style={{ ...cardBase, scrollMarginTop: 12, border: `1px solid ${C.accent}`, padding: 16, marginBottom: 12 }}>
            <div style={{ display: 'grid', gap: 8, marginBottom: 10 }}>
              <div style={{ minWidth: 0 }}>
                <label style={{ fontSize: 11, fontWeight: 600, color: C.textMuted, display: 'block', marginBottom: 3 }}>Bean</label>
                <select aria-label="Bean" disabled={Boolean(editForm.attemptId || editForm.brewSessionId || editForm.cupContext?.brewSessionId)} value={editForm.beanId} onChange={e => setEditForm(p => ({ ...p, beanId: e.target.value }))} style={inputStyle}>
                  {beans.map(b => <option key={b.id} value={b.id}>{b.name} ({b.roaster})</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 6, justifyContent: 'end', gridRow: 1 }}>
                <Btn variant="primary" onClick={saveEdit} style={{ fontSize: 14, minHeight: 44, padding: '4px 10px' }}><Check size={12} /> Save</Btn>
                <Btn variant="ghost" onClick={cancelEdit} style={{ fontSize: 14, minHeight: 44, padding: '4px 10px' }}>Cancel</Btn>
              </div>
            </div>
            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 11, fontWeight: 600, color: C.textMuted, display: 'block', marginBottom: 4 }}>Rating</label>
              <StarRating value={editForm.rating || 0} onChange={r => setEditForm(p => ({ ...p, rating: r }))} size={26} />
            </div>
            {Object.entries(tastingFields).map(([key, label]) => (
              <div key={key} style={{ marginBottom: 8 }}>
                <label style={{ fontSize: 11, fontWeight: 600, color: C.textMuted, display: 'block', marginBottom: 3 }}>{label}</label>
                {key === 'notes' ? (
                  <textarea aria-label={label} value={editForm[key] || ''} onChange={e => setEditForm(p => ({ ...p, [key]: e.target.value }))} rows={2} style={{ ...inputStyle, resize: 'vertical' }} />
                ) : (
                  <input aria-label={label} value={editForm[key] || ''} onChange={e => setEditForm(p => ({ ...p, [key]: e.target.value }))} style={inputStyle} />
                )}
              </div>
            ))}
          </div>
        );

        const b = beans.find(x => x.id === t.beanId);
        const notePreview = (t.notes || t.aroma || '').trim();
        // Compact, tappable summary — the full organized review opens in the detail card.
        return (
          <m.div
            key={t.id}
            role="button"
            tabIndex={0}
            onClick={() => { haptic.light(); setDetailTasting(t); }}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailTasting(t); } }}
            {...(reduceMotion ? {} : {
              initial: { opacity: 0, y: 16 },
              whileInView: { opacity: 1, y: 0 },
              viewport: { once: true, margin: '-8% 0px' },
              transition: { duration: 0.34, ease: [0.16, 1, 0.3, 1], delay: Math.min(idx, 6) * 0.05 },
            })}
            whileTap={reduceMotion ? undefined : { scale: 0.985 }}
            style={{
              background: C.card, border: `1px solid ${C.borderLight}`, borderRadius: radius.lg,
              padding: '14px 16px', marginBottom: 12, boxShadow: shadows.e2,
              cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
            }}
          >
            {/* rating + one-word lead; date right */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                {t.rating ? <StarRating value={t.rating} size={17} /> : <span style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted }}>Unrated</span>}
                {t.oneWord && <span style={{ fontFamily: fonts.heading, fontStyle: 'italic', fontSize: 16, color: C.accentDark, lineHeight: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>“{t.oneWord}”</span>}
              </div>
              <div style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>{formatDateRelative(t.date)}</div>
            </div>

            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b?.roaster || 'Unknown roaster'}</div>
                <div style={{ fontFamily: fonts.heading, fontSize: brewSize(17.5), color: C.text, fontWeight: 600, lineHeight: 1.18, letterSpacing: '-0.01em', overflowWrap: 'anywhere', marginBottom: notePreview ? 3 : 0 }}>{b?.name || 'Unknown bean'}</div>
                {notePreview && <div style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.4 }}>{notePreview}</div>}
              </div>
              {/* the cup's flavor fingerprint — the visual signature */}
              <TasteFingerprint tasting={t} size={58} />
              <ChevronRight size={18} color={C.textLight} style={{ flexShrink: 0 }} />
            </div>
          </m.div>
        );
      })}
      </div>
      )}

      {showReviews && tastings.length === 0 && (
        <div style={{ textAlign: 'center', padding: '24px 20px' }}>
          <video
            src={assetUrl("/images/ruphus-animations/ruphus-empty-cup.mp4")}
            poster={assetUrl("/images/ruphus-animations/ruphus-empty-cup-poster.jpg")}
            autoPlay={!reduceMotion} muted loop playsInline
            style={{
              width: 116, height: 116, objectFit: 'contain', margin: '0 auto 8px',
              display: 'block',
              WebkitMaskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
              maskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
            }}
          />
          <div style={{ ...type.h2, color: C.text, marginBottom: 6 }}>No reviews yet</div>
          <div style={{ ...type.body, color: C.textMuted }}>Log your thoughts here or ask Ruphus to save a review.</div>
        </div>
      )}

      {/* Tap-through tasting review — animated radar + organized detail */}
      <TastingDetailCard
        tasting={detailTasting}
        bean={detailTasting ? beans.find(x => x.id === detailTasting.beanId) : null}
        onClose={() => setDetailTasting(null)}
        onOpenRuphus={agentV3Enabled ? onOpenRuphus : undefined}
        onOpenBrew={(beanId, sessionId) => {
          setDetailTasting(null);
          setJournal('brews');
          setFilterBean(null);
          setLinkedBrew({ beanId, sessionId });
        }}
        onShare={(t) => handleShareTasting(t)}
        onEdit={(t) => startEdit(t)}
        onDelete={async (t) => {
          if (!confirm('Delete this tasting?')) return;
          try { await onDeleteTasting(t.id); setDetailTasting(null); }
          catch (err) { showError(saveErrorMessage(err, "Couldn't delete. Check your connection.")); }
        }}
      />

      {/* Off-screen share card for capture */}
      {sharingId && shareDataRef.current && (
        <div style={offScreenStyle}>
          <TastingShareCard
            ref={shareCardRef}
            bean={shareDataRef.current.bean}
            tasting={shareDataRef.current.tasting}
          />
        </div>
      )}

      <Toast message={errorMsg} open={!!errorMsg} onClose={hideError} variant="error" />
    </div>
  );
};
