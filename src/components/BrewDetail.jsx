import { useEffect, useState } from 'react';
import { ChevronRight, MessageCircle, Pencil, RotateCcw } from 'lucide-react';
import { C, cardBase, fonts, radius, type, brewSize } from '../styles/theme';
import { formatMMSS } from '../hooks/useBrewTimer';
import { formatCompletedTime } from '../lib/brewTimingMemory';
import { confirmedLift, reviewScale } from '../lib/scale/pourReview';
import { useTemperature } from '../hooks/useTemperature';
import { GRINDER_LABELS } from '../lib/brewMethods';
import { brewLaunch, brewerName, grindUpdate, journalSlot, matchingRecipe, recipeWithGrind } from '../lib/brewJournal';
import { journalRequest } from '../lib/brewJournalClient';
import { grindControlVersion } from '../lib/ruphus/appActions';
import { PourBreakdown } from './scale/ScaleSummary';
import { Modal } from './Modal';
import { GrindEditor } from './GrindEditor';
import { buildTimerSteps } from '../lib/brewTimerSteps';
import { BrewTimer } from './BrewTimer';

// Keep the record readable even if an older timer format is retired.
function repeatable(recipe) {
  try { return recipe && buildTimerSteps(recipe)?.length ? recipe : null; }
  catch { return null; }
}

const label = { ...type.caption, fontSize: brewSize(13), lineHeight: 1.4, color: C.textMuted };
const action = { display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
  gap: 8, border: '1px solid ' + C.border, borderRadius: radius.md, background: C.card,
  color: C.text, padding: '11px 10px', minHeight: 48, font: '600 ' + brewSize(16) + '/1.3 ' + fonts.body };
const row = { ...action, width: '100%', textAlign: 'left', justifyContent: 'space-between', padding: '14px 12px' };

function Metric({ value, title }) {
  return <div style={{ minWidth: 0, flex: `1 1 ${brewSize(85)}` }}>
    <div style={{ font: '600 ' + brewSize(20) + '/1.3 ' + fonts.heading, color: C.text }}>{value}</div>
    <div style={{ ...label, marginTop: 2 }}>{title}</div>
  </div>;
}

export function BrewDetail({ entry, bean, uid, isDemo, tastings, review, onClose, onChange, onReview, onOpenRuphus,
  onStartTasting, saveHandBrewTiming, onNewBrew, updateBean, preferences }) {
  const [brew, setBrew] = useState(entry);
  const [recipe, setRecipe] = useState(null);
  const [repeat, setRepeat] = useState(null);
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState(isDemo ? 'ready' : 'loading');
  const temperature = useTemperature();
  const { beanId, sessionId, plan, actualGrind } = brew;
  const scale = reviewScale(brew.scaleSummary, brew.doseGrams);
  const lift = confirmedLift(brew);
  useEffect(() => {
    if (state !== 'loading') return;
    let stale = false;
    journalRequest('get', { beanId, sessionId }, uid).then(data => {
      if (stale) return;
      setBrew(data.brew);
      const ready = repeatable(data.recipe);
      setRecipe(ready);
      if (entry.initialAction?.kind === 'record_grind') setEditing(entry.initialAction);
      if (entry.initialAction?.kind === 'repeat_brew' && ready) {
        const dial = data.brew.plan?.grinder || ready.grinder;
        setRepeat(data.brew.actualGrind ? recipeWithGrind(ready, data.brew.actualGrind, dial, { forSave: false }) : ready);
      }
      setState('ready');
    }).catch(() => { if (!stale) setState('error'); });
    return () => { stale = true; };
  }, [uid, beanId, sessionId, state, entry.initialAction]);

  const saved = matchingRecipe(bean, brew);
  const changedSinceChat = Boolean(editing?.grindVersion
    && editing.grindVersion !== grindControlVersion(brew, editing.alsoRecipe ? saved : null));
  const grinder = plan?.grinder || saved?.grinder || preferences?.grinder;
  const water = scale ? scale.finalWaterG : brew.pouredGrams;
  const target = plan?.waterG ?? scale?.perStep.at(-1)?.targetG;
  const canAct = state === 'ready' && !isDemo;
  const canReview = !review && canAct && onStartTasting && ['ACTIVE', 'SEALED'].includes(bean.status);
  const openChat = canAct && onOpenRuphus ? () => {
    onClose();
    onOpenRuphus(brewLaunch(brew));
  } : null;
  async function saveGrind(grind, alsoRecipe) {
    // Bind the second change to the matching recipe visible at confirmation.
    const patch = alsoRecipe && grindUpdate(recipeWithGrind(saved, grind, grinder), brew.mode === 'iced');
    const result = await journalRequest('grind', { beanId, sessionId, grind, previousGrind: actualGrind || null }, uid);
    setEditing(true);
    const changed = { ...brew, actualGrind: result.actualGrind };
    setBrew(changed);
    onChange(changed);
    if (alsoRecipe) {
      try {
        await updateBean(beanId, patch);
      } catch {
        throw new Error('The brew was updated. The recipe couldn’t be saved. Try again.');
      }
    }
  }

  // A repeat is a fresh timer. Reusing an attempt ID would overwrite this cup.
  if (repeat) return <BrewTimer open bean={bean} tastings={tastings} recipe={repeat}
    onSaveTimingEvent={item => saveHandBrewTiming(beanId, item)}
    onClose={() => { setRepeat(null); onNewBrew(); onClose(); }}
    onOpenRuphus={onOpenRuphus ? context => { onClose(); onOpenRuphus(context); } : undefined}
    onStartTasting={(id, context) => { onClose(); onStartTasting(id, null, context); }} />;

  if (!brew.device) return <Modal manageFocus title="Brew details" open onClose={onClose}>
    {state === 'error' ? <button type="button" style={action} onClick={() => setState('loading')}>Couldn’t load this brew. Retry</button>
      : <div role="status" style={label}>Loading brew…</div>}
  </Modal>;
  const footer = (openChat || (recipe && canAct)) && <div className="brew-detail-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
    {openChat && <button type="button" onClick={openChat} style={{ ...action, flex: `1.4 1 ${brewSize(150)}`, minWidth: 0, color: C.cream, background: C.accentDark }}>
      <MessageCircle aria-hidden size={18} /> Chat with Ruphus
    </button>}
    {recipe && canAct && <button type="button" style={{ ...action, flex: `1 1 ${brewSize(105)}`, minWidth: 0 }} onClick={() => setRepeat(
      actualGrind ? recipeWithGrind(recipe, actualGrind, grinder, { forSave: false }) : recipe
    )}><RotateCcw aria-hidden size={17} /> Brew again</button>}
  </div>;

  return <>
    <Modal solid manageFocus title="Brew details" open={!editing} onClose={onClose} footer={footer}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
        <div>
          <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted }}>{brewerName(brew)} · {new Date(brew.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
          <h2 style={{ font: '600 ' + brewSize(25) + '/1.2 ' + fonts.heading, color: C.text, margin: '7px 0 4px' }}>{bean.name}</h2>
          <div style={label}>{[bean.roaster, plan?.name].filter(Boolean).join(' · ')}</div>
        </div>
        <div style={{ ...cardBase, textAlign: 'center', padding: '14px 6px', display: 'flex', flexWrap: 'wrap', rowGap: 10 }}>
          <Metric value={brew.doseGrams + ' g'} title="Coffee" />
          <Metric value={water != null ? (scale?.peakWaterG ? water : Math.round(water)) + ' g' : target ? target + ' g' : 'N/A'}
            title={scale?.peakWaterG && water != null ? 'Settled' : water != null ? 'Poured' : target ? 'Planned' : 'Water'} />
          <Metric value={Number.isFinite(brew.actualElapsedMs) ? formatCompletedTime(brew.actualElapsedMs) : "N/A"} title={lift && !scale ? 'Lifted' : 'Brew time'} />
        </div>
        {((water != null && target) || plan?.temperatureC) && <div style={label}>
          Recipe target · {[water != null && target && target + ' g water', plan?.temperatureC && [temperature.format(plan.temperatureC), plan.finalTemperatureC && temperature.format(plan.finalTemperatureC)].filter(Boolean).join(' then ')].filter(Boolean).join(' · ')}
        </div>}
        {canAct && <button type="button" onClick={() => setEditing(true)} style={row}>
          <div>
            <div style={label}>{GRINDER_LABELS[plan?.grinder] || 'Grind setting'}</div>
            {actualGrind ? 'Used ' + actualGrind : 'Record grind'}
            {plan?.grind && <span style={{ ...label, whiteSpace: 'nowrap' }}> · Planned {plan.grind}</span>}
          </div>
          <Pencil size={16} aria-hidden />
        </button>}
        {state === 'loading' && <div role="status" style={label}>Loading brew…</div>}
        {state === 'error' && <button type="button" style={action} onClick={() => setState('loading')}>Couldn’t load details. Retry</button>}
        {review && <button type="button" style={row} onClick={() => { onClose(); onReview(review); }}>
          <div>
            <div style={label}>View review{review.rating > 0 && ' · ' + review.rating + '/5'}</div>
            {review.notes || review.oneWord || review.firstSip || review.aroma}
          </div>
          <ChevronRight size={18} aria-hidden style={{ flexShrink: 0 }} />
        </button>}
        {scale && <div>
          <div style={label}>{[Number.isFinite(scale.bloomSec) && 'Bloom ' + formatMMSS(scale.bloomSec * 1000),
            Number.isFinite(scale.avgFlowGps) && 'Avg ' + scale.avgFlowGps.toFixed(1) + ' g/s',
            Number.isFinite(scale.peakFlowGps) && 'Peak ' + scale.peakFlowGps.toFixed(1) + ' g/s'].filter(Boolean).join(' · ')}</div>
          <PourBreakdown summary={scale} lift={lift} />
        </div>}
        {canReview && <button type="button" style={action} onClick={() => {
          onClose();
          onStartTasting(beanId, brew.attemptId || null, { method: journalSlot(brew), brewSessionId: sessionId });
        }}>Start guided tasting</button>}
        {state === 'ready' && !recipe && <div style={label}>This earlier brew has no compatible timer to repeat.</div>}
      </div>
    </Modal>
    {editing && !changedSinceChat && <GrindEditor history initial={editing.grind ?? actualGrind ?? plan?.grind} grinder={grinder}
      cup={{ name: bean.name, brewer: brewerName(brew), createdAt: brew.createdAt, planned: plan?.grind, logged: actualGrind }}
      savedGrind={saved?.grindSize?.setting} paired={editing.alsoRecipe}
      allowRecipe={Boolean(saved && updateBean)} onClose={() => setEditing(false)} onSave={saveGrind} />}
    {changedSinceChat && <Modal solid manageFocus open title="Grind changed" onClose={() => setEditing(false)}>
      <p style={type.body}>This brew or its saved recipe changed. Check the current settings before editing.</p>
      <button type="button" style={row} onClick={() => setEditing(false)}>View current brew</button>
    </Modal>}
  </>;
}
