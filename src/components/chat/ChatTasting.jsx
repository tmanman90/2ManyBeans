import { useState } from 'react';
import { ChevronRight, Pencil } from 'lucide-react';
import { C, fonts, radius, brewSize, type } from '../../styles/theme';
import { cupLabels } from '../../lib/ruphus/tastingFlight';
import { Btn } from '../Btn';
import { Modal } from '../Modal';
import { RatingPicker } from '../StarRating';

const stack = { display: 'grid', gap: 9, minWidth: 0 };
const panel = { ...stack, background: C.card, borderRadius: radius.lg, padding: 13, whiteSpace: 'normal' };
const action = { justifyContent: 'center', minHeight: 46, fontSize: brewSize(15), padding: '10px 12px' };
const subtle = { ...action, color: C.accentText, background: 'transparent', border: 0, fontFamily: fonts.body, fontWeight: 700, cursor: 'pointer' };
const row = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 54, padding: '10px 11px', textAlign: 'left',
  color: C.text, background: C.cream, border: 0, borderRadius: radius.md, fontFamily: fonts.body, fontSize: brewSize(15), lineHeight: 1.4, cursor: 'pointer' };
const caption = { display: 'block', color: C.textMuted, fontSize: brewSize(13), lineHeight: 1.45, overflowWrap: 'anywhere' };
const heading = { ...type.eyebrow, color: C.accentText, fontSize: brewSize(12), lineHeight: 1.4 };
const field = { width: '100%', border: 0, boxSizing: 'border-box', background: C.bgDeep, color: C.text, borderRadius: radius.md,
  font: 'inherit', fontSize: brewSize(16), lineHeight: 1.45, padding: '12px', marginTop: 5 };
const when = at => at ? new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const cupName = c => c.brewer || c.name || 'Cup ' + c.label;
const ratingText = cup => cup.rating ? cup.rating + '/5' : 'Unrated';

function Letter({ value }) {
  return <span style={{ flex: '0 0 29px', height: 29, display: 'grid', placeItems: 'center', borderRadius: '50%',
    background: value ? C.accentDark : C.bgDeep, color: value ? C.cream : C.text, fontFamily: fonts.heading, fontWeight: 700 }}>{value}</span>;
}

export function ChatRating({ onSend, cup }) {
  const [score, setScore] = useState(cup?.rating || 0);
  return <div style={{ ...(cup ? stack : panel), justifyItems: 'stretch' }}>
    <RatingPicker value={score} onChange={setScore} />
    <Btn style={action} disabled={!score} onClick={() => onSend((cup ? cup.label + ' ' : '') + score + ' beans')}>
      {cup ? 'Rate cup ' + cup.label : 'Save review'}
    </Btn>
    <button type="button" style={subtle} onClick={() => onSend(cup ? 'Skip rating for ' + cup.label : 'skip')}>Skip rating</button>
  </div>;
}

function BrewChoices({ flight, onSend }) {
  const [order, setOrder] = useState(flight.proposed);
  const [all, setAll] = useState(!order.length);
  const max = flight.cups.length || cupLabels.length;
  const pick = n => setOrder(selected => selected.includes(n) ? selected.filter(i => i !== n) : [...selected, n]);
  return <>
    {flight.choices.slice(0, all ? undefined : flight.proposed.length).map((brew, index) => {
      const number = index + 1;
      const letter = cupLabels[order.indexOf(number)];
      const disabled = brew.reviewed || (!letter && order.length >= max);
      return <button type="button" key={number} disabled={disabled} aria-pressed={!!letter}
        onClick={() => { setAll(true); pick(number); }}
        style={{ ...row, background: letter ? C.accentSoft : C.cream, opacity: disabled ? 0.64 : 1 }}>
        <Letter value={letter} />
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <strong>{brew.brewer}</strong>
          <span style={caption}>{brew.name}</span>
          <span style={caption}>{[brew.dose && brew.dose + ' g', when(brew.at), brew.reviewed && 'Reviewed'].filter(Boolean).join(' · ')}</span>
        </span>
      </button>;
    })}
    {flight.choices.length > 0 && <Btn style={action} disabled={!order.length || (flight.cups.length > 0 && order.length !== max)}
      onClick={() => onSend('Use brews ' + order.join(', '))}>{order.length === 1 ? 'Use this brew' : 'Use these brews'}</Btn>}
    {!all && <button type="button" style={subtle} onClick={() => { setAll(true); setOrder([]); }}>Choose other brews</button>}
    {all && <button type="button" style={subtle} onClick={() => onSend('Refresh brews')}>Refresh brews</button>}
    <Btn variant="secondary" style={action} onClick={() => onSend('Taste without a timer')}>Taste without a timer</Btn>
    <button type="button" style={subtle} onClick={() => onSend('Taste blind')}>Taste blind</button>
  </>;
}

function EditCup({ cup, flight, onSend, onClose }) {
  const [name, setName] = useState(cup.name);
  const [venue, setVenue] = useState(flight.venue);
  const [notes, setNotes] = useState(cup.notes);
  const [score, setScore] = useState(cup.rating || 0);
  const submit = () => {
    onSend('Update cup ' + cup.label + '\nName: ' + (cup.linked ? '' : name.trim()) +
      (flight.kind === 'cafe' ? '\nCafé: ' + venue.trim() : '') +
      '\nRating: ' + (score || 'skip') + '\nNotes: ' + notes.trim());
    onClose();
  };
  return <Modal open solid manageFocus title={'Cup ' + cup.label} onClose={onClose}
    footer={<Btn style={{ ...action, width: '100%' }} disabled={!score && !notes.trim()} onClick={submit}>Update cup</Btn>}>
    <div style={{ ...stack, gap: 15, fontFamily: fonts.body, color: C.text }}>
      {cup.linked ? <strong>{[cup.name, cup.brewer].filter(Boolean).join(' · ')}</strong> :
        <label>Coffee name (optional)<input style={field} maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>}
      {flight.kind === 'cafe' && <label>{flight.cups.length > 1 ? 'Café for all cups (optional)' : 'Café (optional)'}
        <input style={field} maxLength={80} value={venue} onChange={e => setVenue(e.target.value)} /></label>}
      <label>Your notes<textarea rows={3} style={field} maxLength={2400} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      <RatingPicker value={score} onChange={setScore} />
    </div>
  </Modal>;
}

function ReviewCups({ flight, onSend, onReview, tastings }) {
  const [edit, setEdit] = useState(null);
  const saved = flight.phase === 'saved';
  const n = flight.cups.length;
  const cups = saved ? flight.cups.map(cup => {
    const review = tastings?.find(item => item.id === cup.id && item.flight?.label === cup.label);
    return review ? { ...cup, name: review.flight.name, rating: review.rating,
      notes: flight.showNotes ? review.notes : undefined } : cup;
  }) : flight.cups;
  return <>
    {cups.map(cup => <button type="button" key={cup.label}
      aria-label={(saved ? 'View review for cup ' : 'Edit cup ') + cup.label + ', ' + cupName(cup) + ', ' + ratingText(cup)}
      onClick={() => saved ? onReview(cup.id) : setEdit(cup)} style={row}>
      <Letter value={cup.label} />
      <span style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
        <strong>{cupName(cup)}</strong>
        {cup.brewer && <span style={caption}>{cup.name}</span>}
        {cup.at && <span style={caption}>{when(cup.at)}</span>}
        {cup.notes && <span style={{ ...caption, whiteSpace: 'pre-line', color: C.text, marginTop: 4 }}>{cup.notes}</span>}
      </span>
      <span style={{ color: C.accentDark, fontWeight: 700, fontSize: brewSize(14) }}>{ratingText(cup)}</span>
      {saved ? <ChevronRight aria-hidden size={16} /> : <Pencil aria-hidden size={15} />}
    </button>)}
    {!saved && <Btn style={action} onClick={() => onSend('Save ' + n + (n === 1 ? ' review' : ' reviews'))}>
      {n === 1 ? 'Save review' : 'Save ' + n + ' reviews'}
    </Btn>}
    {edit && <EditCup cup={edit} flight={flight} onClose={() => setEdit(null)} onSend={onSend} />}
  </>;
}

export function ChatTasting({ flight, onSend, onReview, tastings }) {
  const { phase, kind, cups, venue, blind } = flight;
  const [hidden, setHidden] = useState(blind);
  const pending = cups.find(c => c.label === flight.pending);
  const count = cups.length;
  const summary = phase === 'review' || phase === 'saved';
  const origin = kind === 'home' ? 'Home' : kind === 'cafe' ? venue || 'Café' : '';
  return <section aria-label="Tasting in chat" style={panel} data-tasting-phase={phase}>
    <div style={heading}>{[origin, blind && 'Blind', count ? count + (count === 1 ? ' cup' : ' cups') : 'Taste together'].filter(Boolean).join(' · ')}</div>
    {phase === 'where' && <>
      <Btn style={action} onClick={() => onSend('At home')}>Home brews</Btn>
      <Btn style={action} variant="secondary" onClick={() => onSend('At a café')}>Café or cupping</Btn>
      <button type="button" style={subtle} onClick={() => onSend('At home, no timer')}>At home without a timer</button>
    </>}
    {phase === 'count' && <>
      <div style={{ ...stack, gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {[...cupLabels].map((_, i) => <Btn key={i} style={action} variant="secondary"
          onClick={() => onSend((i + 1) + (i ? ' cups' : ' cup') + (hidden ? ' blind' : ''))}>{i + 1}</Btn>)}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', minHeight: 46, gap: 10, color: C.text }}>
        <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} style={{ width: 20, height: 20, accentColor: C.accentDark }} />
        Taste blind
      </label>
    </>}
    {phase === 'choose' && <BrewChoices flight={flight} onSend={onSend} />}
    {phase === 'taste' && <>
      {cups.some(c => c.name || c.brewer) && cups.map(c => <div key={c.label} style={{ display: 'flex', alignItems: 'center', gap: 10, overflowWrap: 'anywhere' }}>
        <Letter value={c.label} /><span style={{ fontSize: brewSize(15) }}>{cupName(c)}{c.brewer && <span style={caption}>{c.name}</span>}</span>
      </div>)}
      <span style={caption}>{count === 1 ? 'Tell me what you notice.' : 'Use the cup letters in your reply. You can describe several at once.'}</span>
      <Btn variant="secondary" style={action} onClick={() => onSend('Rate cups')}>{count === 1 ? 'Rate this cup' : 'Rate cups'}</Btn>
    </>}
    {phase === 'rate' && pending && <ChatRating cup={pending} onSend={onSend} />}
    {phase === 'reveal' && <Btn style={action} onClick={() => onSend('Reveal')}>Reveal cups</Btn>}
    {summary && <ReviewCups flight={flight} onSend={onSend} onReview={onReview} tastings={tastings} />}
    {['taste', 'review', 'reveal'].includes(phase) && kind === 'home' && (!blind || phase === 'reveal') &&
      <button type="button" style={subtle} onClick={() => onSend('Match brews')}>{cups.some(c => c.at) ? 'Change brew matches' : 'Match brews'}</button>}
    {phase !== 'saved' && <button type="button" style={{ ...subtle, fontSize: brewSize(14), color: C.textMuted }}
      onClick={() => onSend('Cancel tasting')}>Cancel tasting</button>}
  </section>;
}
