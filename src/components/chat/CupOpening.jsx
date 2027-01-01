import { useEffect, useState } from 'react';
import { C, fonts, type, radius, cardBase, brewSize } from '../../styles/theme';
import { journalRequest } from '../../lib/brewJournalClient';
import { brewerName, brewGrind, reviewForBrew } from '../../lib/brewJournal';
import { formatCompletedTime } from '../../lib/brewTimingMemory';
import { confirmedLift, reviewScale } from '../../lib/scale/pourReview';

export function CupOpening({ uid, context, onSend, canLog, tastings = [], onReview }) {
  const [brew, setBrew] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    journalRequest('get', { beanId: context.coffeeRef, sessionId: context.launchItem.ref }, uid)
      .then(data => { if (current) setBrew(data.brew); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [context, uid, attempt]);
  const button = { borderRadius: radius.md, font: '600 ' + brewSize(15) + ' ' + fonts.body, cursor: 'pointer', padding: '10px 12px',
    minHeight: 48, background: C.card, color: C.accentDark, border: '1px solid ' + C.border };
  if (failed) return <button type="button" style={button} onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>
    Couldn’t load this cup. Retry</button>;
  if (!brew) return <div role="status" style={{ ...type.body, fontSize: brewSize(14), color: C.textMuted }}>Loading this brew…</div>;
  const scale = reviewScale(brew.scaleSummary, brew.doseGrams);
  const grind = brewGrind(brew);
  const review = reviewForBrew(brew, tastings);
  return <section aria-label="Selected brew" style={{ ...cardBase, padding: 18, marginTop: 6 }}>
    <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted }}>
      {brewerName(brew)} · {new Date(brew.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
    </div>
    <div style={{ display: 'flex', gap: '10px 12px', justifyContent: 'space-between', flexWrap: 'wrap', margin: '12px 0 14px', fontVariantNumeric: 'tabular-nums' }}>
      {[
        ['Coffee', brew.doseGrams + ' g'],
        [scale?.peakWaterG ? 'Settled' : 'Poured', Number.isFinite(scale?.finalWaterG) && (scale.peakWaterG ? scale.finalWaterG : Math.round(scale.finalWaterG)) + ' g'],
        [confirmedLift(brew) ? 'Lifted' : 'Time', Number.isFinite(brew.actualElapsedMs) && formatCompletedTime(brew.actualElapsedMs)],
        [grind?.basis === 'reported' ? 'Grind used' : 'Recipe grind', grind?.setting],
      ].map(([title, value]) => value ? <div key={title}>
        <div style={{ font: '600 ' + brewSize(21) + '/1.2 ' + fonts.heading }}>{value}</div>
        <div style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted }}>{title}</div>
      </div> : null)}
    </div>
    {review ? <button type="button" style={{ ...button, width: '100%', textAlign: 'left', overflowWrap: 'anywhere' }}
      onClick={() => onReview(review.id)}>
      View review{review.rating > 0 && ' · ' + review.rating + '/5'}
      <span style={{ display: 'block', marginTop: 4, ...type.body, fontSize: brewSize(14), color: C.text }}>
        {review.notes || review.firstSip || review.aroma || review.oneWord}
      </span>
    </button> : <div style={{ ...type.body, fontSize: brewSize(14), color: C.textMuted }}>
      What stood out in this cup? We can talk through the taste{scale ? ' and your pours' : ''} or plan the next brew.
    </div>}
    {scale?.perStep?.length > 0 && onSend && <button type="button" style={{ ...button, width: '100%', marginTop: 12 }}
      onClick={() => onSend('Coach my pours on this brew. What went well and what should I practice next time?')}>Coach my pours</button>}
    {canLog && !review && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
      <button type="button" onClick={() => onSend('Log a quick review for this cup.')} style={{ ...button, flex: `1 1 ${brewSize(120)}` }}>Quick review</button>
      <button type="button" onClick={() => onSend('Let’s do a full review for this cup.')} style={{ ...button, flex: `1 1 ${brewSize(120)}` }}>Full review</button>
    </div>}
  </section>;
}
