import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import { C, cardBase, fonts, radius, type, brewSize } from '../styles/theme';
import { formatCompletedTime } from '../lib/brewTimingMemory';
import { reviewScale } from '../lib/scale/pourReview';
import { brewKey, brewerName, journalEntries, localBrewDate, reviewForBrew } from '../lib/brewJournal';
import { journalRequest } from '../lib/brewJournalClient';
import { haptic } from '../lib/haptics';
import { BrewDetail } from './BrewDetail';

const muted = { ...type.caption, fontSize: brewSize(13), lineHeight: 1.4, color: C.textMuted, fontVariantNumeric: 'tabular-nums' };
const field = { minHeight: 46, padding: '0 12px', borderRadius: radius.md, fontSize: brewSize(16), fontFamily: fonts.body,
  color: C.text, background: C.card, border: '1px solid ' + C.border, minWidth: 0, width: '100%', boxSizing: 'border-box' };
const control = { ...field, width: 'auto', fontWeight: 600, fontSize: brewSize(14), cursor: 'pointer' };
const bare = { ...control, border: 0, background: 'transparent', color: C.accentDark };
const ellipsis = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

function labelForDay(date) {
  const day = new Date(date + 'T12:00:00');
  const now = new Date();
  if (day.toDateString() === now.toDateString()) return 'Today';
  now.setDate(now.getDate() - 1);
  if (day.toDateString() === now.toDateString()) return 'Yesterday';
  return day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function BrewRow({ brew, bean, review, onSelect }) {
  const poured = brew.scaleSummary ? reviewScale(brew.scaleSummary, brew.doseGrams).finalWaterG : brew.pouredGrams;
  const grind = brew.actualGrind ?? brew.plan?.grind;
  const time = new Date(brew.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return <button type="button" onClick={onSelect} style={{ ...bare, display: 'flex', width: '100%', textAlign: 'left',
    padding: '14px 12px 14px 16px', borderRadius: 0, alignItems: 'center', gap: 8 }}>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div style={{ ...muted, display: 'flex', justifyContent: 'space-between', gap: 4, flexWrap: 'wrap', marginBottom: 3 }}>
        <span style={{ fontWeight: 700, color: C.accentDark }}>{brewerName(brew)}</span>
        <span>{time}</span>
      </div>
      <div style={{ overflowWrap: 'anywhere', font: '600 ' + brewSize(18) + '/1.28 ' + fonts.heading, color: C.text }}>{bean.name}</div>
      {bean.roaster && <div style={{ ...muted, overflowWrap: 'anywhere', marginTop: 1 }}>{bean.roaster}</div>}
      <div style={{ ...muted, display: 'flex', gap: '3px 10px', flexWrap: 'wrap', marginTop: 5, alignItems: 'center' }}>
        <span>{brew.doseGrams} g{Number.isFinite(poured) ? ' / ' + Math.round(poured) + ' g' : ''}</span>
        {Number.isFinite(brew.actualElapsedMs) && <span>{formatCompletedTime(brew.actualElapsedMs)}</span>}
        {grind && <span>Grind {grind}{!brew.actualGrind && ' planned'}</span>}
        {review && <span style={{ color: C.greenText, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <Check size={14} aria-hidden />{review.rating > 0 ? review.rating + '/5' : 'Reviewed'}
        </span>}
      </div>
    </div>
    <ChevronRight size={16} color={C.textMuted} aria-hidden />
  </button>;
}

export function BrewHistory({ beans, uid, tastings, isDemo, filterBeanId, onFilterBean, linkedBrew, onLinkConsumed, ...actions }) {
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [brewer, setBrewer] = useState('');
  const [day, setDay] = useState('');
  const [history, setHistory] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [request, setRequest] = useState({ cursor: null });
  const [status, setStatus] = useState('loading');
  const [selection, setSelection] = useState(null);
  const byBean = useMemo(() => new Map(beans.map(bean => [bean.id, bean])), [beans]);
  const entries = useMemo(() => journalEntries(beans, history), [beans, history]);
  const brewers = useMemo(() => [...new Set(entries.map(brewerName))].sort(), [entries]);
  const text = query.trim().toLowerCase();
  const filtered = Boolean(text || brewer || day || filterBeanId);
  useEffect(() => {
    if (isDemo || !uid) { setStatus('ready'); return; }
    let stale = false;
    setStatus('loading');
    journalRequest('list', { cursor: request.cursor }, uid).then(page => {
      if (stale) return;
      setHistory(rows => [...(request.cursor ? rows : []), ...page.entries]);
      setCursor(page.cursor);
      setStatus('ready');
    }).catch(() => { if (!stale) setStatus('error'); });
    return () => { stale = true; };
  }, [request, uid, isDemo]);
  // Search the whole history, including pages outside the coaching window.
  useEffect(() => {
    if (filtered && cursor && status === 'ready') setRequest({ cursor });
  }, [filtered, cursor, status]);
  const sections = useMemo(() => {
    const groups = new Map();
    for (const event of entries) {
      const bean = byBean.get(event.beanId);
      const date = localBrewDate(event);
      if (!bean || (filterBeanId && event.beanId !== filterBeanId) || (day && day !== date)
        || (brewer && brewer !== brewerName(event))) continue;
      if (text) {
        const review = reviewForBrew(event, tastings);
        const terms = [bean.name, bean.roaster, bean.origin, brewerName(event), event.plan?.name, date,
          event.actualGrind || event.plan?.grind, review?.oneWord, review?.notes, review?.aroma, review?.firstSip,
          review?.sweetness, review?.acidity, review?.body, review?.finish, review?.changeTomorrow];
        if (!terms.join(' ').toLowerCase().includes(text)) continue;
      }
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(event);
    }
    return [...groups.entries()];
  }, [entries, text, day, brewer, filterBeanId, byBean, tastings]);
  function reset() {
    setQuery(''); setBrewer(''); setDay(''); onFilterBean(null); setShowFilters(false);
  }
  useEffect(() => {
    if (!linkedBrew || !byBean.has(linkedBrew.beanId)) return;
    const found = entries.find(item => brewKey(item) === brewKey(linkedBrew));
    setSelection({ ...(found || linkedBrew), initialAction: linkedBrew.initialAction });
    onLinkConsumed();
  }, [linkedBrew, entries, byBean, onLinkConsumed]);
  const selectedBean = byBean.get(selection?.beanId);
  return (
    <section aria-label="Brew history">
      {(entries.length > 0 || filtered) && <>
        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{ ...field, display: 'flex', alignItems: 'center', gap: 8, color: C.textMuted }}>
            <Search size={18} aria-hidden style={{ flexShrink: 0 }} />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)}
              aria-label="Search brews" placeholder="Search brews"
              style={{ ...field, background: 'transparent', padding: 0, border: 0 }} />
          </label>
          <button type="button" aria-label="Filter brews" aria-expanded={showFilters}
            onClick={() => setShowFilters(!showFilters)} style={{ ...control, minWidth: 48, display: 'grid', placeItems: 'center',
              background: showFilters || day || brewer ? C.bgDeep : C.card }}><SlidersHorizontal size={20} /></button>
        </div>
        {showFilters && <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${brewSize(130)}), 1fr))`, gap: 8, marginTop: 8 }}>
          <label style={muted}>Brewer<select aria-label="Brewer" style={field} value={brewer} onChange={e => setBrewer(e.target.value)}>
            <option value="">All brewers</option>{brewers.map(name => <option key={name}>{name}</option>)}
          </select></label>
          <label style={muted}>Date<input aria-label="Brew date" type="date" style={field} value={day} onChange={e => setDay(e.target.value)} /></label>
        </div>}
        {(filterBeanId || day || brewer) && <button type="button" onClick={reset} aria-label="Clear brew filters"
          style={{ ...bare, maxWidth: '100%', padding: '0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <X size={16} style={{ flexShrink: 0 }} /><span style={ellipsis}>
            {[byBean.get(filterBeanId)?.name, brewer, day && labelForDay(day)].filter(Boolean).join(' · ')}
          </span>
        </button>}
      </>}
      {sections.map(([date, events]) => <div key={date}>
        <h3 style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, margin: 'var(--journal-day-space, 20px) 2px 8px' }}>{labelForDay(date)}</h3>
        <div style={{ ...cardBase, overflow: 'hidden' }}>
          {events.map((brew, index) => <div key={brewKey(brew)} style={{ borderTop: index ? '1px solid ' + C.hairline : 'none' }}>
            <BrewRow brew={brew} bean={byBean.get(brew.beanId)} review={reviewForBrew(brew, tastings)}
              onSelect={() => { haptic.light(); setSelection(brew); }} />
          </div>)}
        </div>
      </div>)}
      <div style={{ ...muted, textAlign: 'center', padding: '20px 0' }} role="status">
        {status === 'loading' && 'Loading brew history…'}
        {status === 'error' && <>Couldn’t load the full history. <button type="button" style={bare} onClick={() => setRequest({ ...request })}>Retry</button></>}
        {status === 'ready' && cursor && !filtered && <button type="button" style={control} onClick={() => setRequest({ cursor })}>Show older brews</button>}
        {status === 'ready' && !cursor && !sections.length && (filtered
          ? <>No matching brews. <button type="button" onClick={reset} style={bare}>Clear filters</button></>
          : <>Finish a brew with the timer to see it here. A review is optional.</>)}
      </div>
      {selectedBean && <BrewDetail key={brewKey(selection)} entry={selection} bean={selectedBean} uid={uid} isDemo={isDemo}
        tastings={tastings} review={reviewForBrew(selection, tastings)} onClose={() => setSelection(null)}
        onChange={record => setHistory(rows => [...rows.filter(item => brewKey(item) !== brewKey(record)), record])}
        onNewBrew={() => { setRequest({ cursor: null }); }} {...actions} />}
    </section>
  );
}
