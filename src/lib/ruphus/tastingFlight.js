export const FLIGHT_CAPABILITY = 'tasting_flight_v1';
export const MAX_CUPS = 6;
export const cupLabels = 'ABCDEF';
const short = (text, limit) => typeof text === 'string' ? text.trim().slice(0, limit) : '';
const list = (items, limit) => Array.isArray(items) ? items.slice(0, limit) : [];

// A display snapshot only. Commands always refer to the owner's server-side
// draft by the preceding turn, never by a document path in the chat.
export function flightCard(value) {
  if (!['where', 'count', 'choose', 'taste', 'rate', 'reveal', 'review', 'saved'].includes(value?.phase)) return null;
  const { phase } = value;
  const showNotes = phase === 'saved' && value.showNotes === true;
  const blind = value.blind === true && !['review', 'saved', 'choose'].includes(phase);
  const cups = list(value.cups, MAX_CUPS).map((cup, i) => ({
    label: cupLabels[i], name: blind ? '' : short(cup?.name, 140), brewer: blind ? '' : short(cup?.brewer, 90),
    at: !blind && Number.isFinite(cup?.at) ? cup.at : null, linked: !blind && cup?.linked === true,
    rating: Number.isFinite(cup?.rating) && cup.rating >= 1 && cup.rating <= 5 ? cup.rating : null,
    skipped: cup?.skipped === true,
    ...(phase === 'review' || showNotes ? { notes: short(cup?.notes, 2400) } : {}),
    ...(phase === 'saved' && /^review_[a-f0-9]{16}$/.test(cup?.id) ? { id: cup.id } : {}),
  }));
  if (['taste', 'rate', 'review', 'saved'].includes(phase) && !cups.length) return null;
  return {
    phase, kind: ['home', 'cafe'].includes(value.kind) ? value.kind : null, blind,
    venue: blind ? '' : short(value.venue, 80), cups, ...(showNotes ? { showNotes } : {}),
    ...(phase === 'rate' ? { pending: cups.find(c => c.label === value.pending)?.label || cups[0].label } : {}),
    ...(phase === 'choose' ? {
      choices: list(value.choices, 12).map(item => ({
        name: short(item?.name, 140), brewer: short(item?.brewer, 90), reviewed: item?.reviewed === true,
        dose: Number.isFinite(item?.dose) ? item.dose : null, at: Number.isFinite(item?.at) ? item.at : null,
      })),
      proposed: list(value.proposed, MAX_CUPS).filter(n => Number.isInteger(n) && n > 0 && n <= 12),
    } : {}),
  };
}

export function reviewCoffee(tasting, beans) {
  const bean = beans.find(b => b.id === tasting?.beanId);
  const flight = tasting?.flight;
  if (!flight || bean) return bean;
  return { name: short(flight.name, 140) || 'Cup ' + short(flight.label, 1),
    roaster: short(flight.venue, 80) || (flight.kind === 'cafe' ? 'Café tasting' : 'Home tasting') };
}

export function flightDetail(tasting) {
  const flight = tasting?.flight;
  if (!flight) return '';
  return [flight.count > 1 && (flight.name || tasting.beanId) && 'Cup ' + short(flight.label, 1), short(flight.brewer, 90),
    flight.blind && 'Blind tasting'].filter(Boolean).join(' · ');
}
