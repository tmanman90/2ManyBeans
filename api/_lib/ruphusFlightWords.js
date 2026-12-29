import { ratingIn, spokenScore } from './ruphusRating.js';
import { cupLabels, MAX_CUPS } from '../../src/lib/ruphus/tastingFlight.js';

const counts = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];
const brewer = /\b(?:v60\s+switch|switch(?: 0[23])?|v60(?: classic| 0[12])?|kalita(?: wave)?(?: 1[58]5)?|wave(?: 1[58]5)?|chemex|aeropress|french press|sd1)\b/gi;
const method = raw => /switch/i.test(raw) ? 'switch' : /kalita|wave/i.test(raw) ? 'kalita'
  : /v60/i.test(raw) ? 'v60' : raw.toLowerCase().replace(' ', '-');
const cafe = /\b(?:at (?:the |a )?(?:cafe|coffee shop|glitch|(?:koffee )?mameya|leaves|philocoffea)|cupping|coffee shop)\b|caf[eé](?:\s|$|[,.!])/i;
const venueName = /\b(?:at|from|visiting)\s+((?:glitch|(?:koffee )?mameya|leaves|philocoffea)\b)/i;

// An invitation to taste, not a question about equipment or an instruction
// to open the existing guided tasting screen.
export function startsFlight(text) {
  if (/\b(?:don['’]?t(?! have\b)|never|no need|instead of|hypothetical|example|what is|what['’]s|how does|how do i|could i|can i|should i|open|show me|take me to|guided tasting|history)\b/i.test(text)) return false;
  if (/\b(?:flight (?:to|from|number|time|home|tomorrow)|catch (?:a|my) flight|cupping (?:score|spoon|bowl|form|protocol)|(?:last|previous|saved|latest|earlier) (?:coffee |comparative )?(?:flight|cupping|tasting|comparison)|(?:what|how|which|when|where) (?:\w+ )?did (?:i|we))\b/i.test(text)) return false;
  const goal = /\b(?:flight|cupping|comparative tasting|tasting comparison|blind tasting|side.by.side tasting|taste (?:with me|together|these)|coach my tasting)\b/i.test(text);
  const tasting = /\b(?:tast(?:e|ing)|compar(?:e|ing)|reviews?)\b/i.test(text);
  const several = /\b(?:two|three|four|five|six|\d+|multiple|several|different|these|side.by.side)\s+(?:(?:my|last|pour.over|separate|different|blind|home) )*(?:coffees|cups|brews|beans|techniques|methods|reviews|tastings|samples|roasts)\b/i.test(text);
  const invite = /\b(?:let['’]?s|start|begin|doing|having|trying|hosting|brought|drinking|brewed|walk me through|help me|guide me|coach me|i (?:want|would like)|i['’]d like|i(?:['’]m| am) tasting|can (?:you|we|u)|save|record|log)\b/i.test(text);
  if (/^do (?:a )?(?:comparative |blind |coffee )?(?:tasting|cupping|flight)\b/i.test(text)) return true;
  if (goal) return invite || (cafe.test(text) && /\b(?:at|here|now)\b/i.test(text))
    || (/\bi (?:have|got)\b|\bi['’]ve got\b/i.test(text) && (several || /\b(?:coffee flight|cupping)\b/i.test(text)))
    || /^(?:a |coffee |blind |comparative |start a )?(?:tasting )?(?:flight|cupping|tasting|taste with me|coach my tasting)[.! ]*$/i.test(text);
  if (!tasting) return false;
  if (/^(?:let['’]?s (?:do a )?|start (?:a )?|begin (?:a )?)?(?:taste|tasting)(?: in chat)?[.! ]*$/i.test(text)) return true;
  if (!several && !cafe.test(text) && /\b(?:log|save|record|review|quick|full)\b/i.test(text)) return false;
  return (invite && (several || cafe.test(text) || /\b(?:a tasting|in chat|taste my|taste this|taste a|taste one)\b/i.test(text)
    || (text.match(brewer) || []).length >= 2 && /tast|review/i.test(text)))
    || (several && /^compare\b/i.test(text) && !/recipes?|recommend|should/i.test(text))
    || (cafe.test(text) && /\b(?:tasting|taste this|taste these)\b/i.test(text) && !/\?/.test(text));
}

export function setupWords(text) {
  const many = text.match(/(?<![\d.,/])\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)[ -](?:(?:separate|other|different|blind|small|home|pour.over) +)*(?:coffees?|cups?|brews?|techniques?|methods?|reviews?|samples?|roasts?|ways?|pour.overs?)\b/i)
    || text.match(/(?:^(?:just )?|(?:flight|tasting|cupping) of )(one|two|three|four|five|six|\d+)(?=\s|$|[,.!])/i);
  const methods = [...new Set((text.match(brewer) || []).map(method))];
  const number = many && (Number(many[1]) || counts.indexOf(many[1].toLowerCase()) || -1);
  const labels = [...new Set(cupSections(text, []).map(s => s.label).filter(Boolean))].sort().join('');
  const labelled = labels.length > 1 && cupLabels.startsWith(labels);
  const count = methods.length > 1 && (!many || number === 1) ? methods.length : many ? number : labelled ? labels.length
    : /\b(?:one|single|this|a) (?:coffee|cup|brew|sample)\b(?! (?:flight|shop|tasting|comparison|cupping))/i.test(text) ? 1 : 0;
  const shop = text.match(venueName) || text.match(/\b(?:at|visiting)\s+([A-Z][\w’'-]*(?: [A-Z][\w’'-]*){0,4})\b/);
  const venue = shop && !/^(?:home|a|the|my|cafe|this|work|jar|v60|kalita|switch)$/i.test(shop[1]) ? shop[1] : '';
  const kind = /\b(?:at home|home brew|jar|my brews)\b/i.test(text) ? 'home' : cafe.test(text) || venue ? 'cafe'
    : methods.length || /\b(?:home|timed|brews?|brewed|logged)\b/i.test(text) ? 'home' : null;
  return { count, methods, venue, kind, labelled, blind: /\bblind\b/i.test(text) && !/\bnot blind\b/i.test(text),
    planned: /\b(?:going to|gonna|will|about to|planning to|i['’]ll) (?:do |make )?(?:a )?(?:brew|try|make|do|v60|switch|kalita|pour.over)\b/i.test(text),
    recent: /\b(?:those|these|last|recent|just (?:made|brewed)|latest)\b/i.test(text) };
}

export function blankCups(count, methods = []) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CUPS) return [];
  return [...cupLabels.slice(0, count)].map((label, i) => ({ label, name: '', brewer: ({
    v60: 'V60', switch: 'V60 Switch', kalita: 'Kalita', chemex: 'Chemex', aeropress: 'AeroPress',
    'french-press': 'French press', sd1: 'SD1',
  })[methods[i]] || '' }));
}

// Split explicit labels first, even if the model is unavailable. Names like
// V60 and Switch are distinct. Two equally named brews require letters.
export function cupSections(text, cups) {
  const hits = [...text.matchAll(/\b[Cc]up +([A-Fa-f])\b|\b([A-F])\b|\b([a-f])(?=[:=]|\s+(?:[1-5]|is|tastes|smells|has|feels|was|gets)\b)/g)];
  let markers = hits.filter(m => {
    // The article in "B is a 4" or "the Switch a 4" is not a switch to cup A.
    if (m[3] === 'a' && /^a\s+[1-5]/.test(text.slice(m.index))) {
      return /(?:^|[,;.!]|\band)\s*$/i.test(text.slice(0, m.index));
    }
    return !(m[2] === 'A' && /^A (?:bit|little|lot|touch|hint|couple|few|sip|cup|coffee|really|pretty|very)\b/i.test(text.slice(m.index)));
  })
    .map(m => ({ index: m.index, size: m[0].length, label: (m[1] || m[2] || m[3]).toUpperCase() }));
  if (!markers.length) {
    markers = [...text.matchAll(brewer)].map(m => {
      const matches = cups.filter(cup => method(cup.link?.facts.brewer || cup.brewer || '') === method(m[0]));
      return { index: m.index, size: m[0].length, label: matches.length === 1 ? matches[0].label : null };
    });
  }
  return markers.map(({ index, size, label }, i) => ({
    label, start: index, end: markers[i + 1]?.index ?? text.length,
    text: text.slice(index + size, markers[i + 1]?.index).replace(/(?:\s+(?:and|the))+\s*$/i, '')
      .replace(/^[\s:=,.]+|[;,\s]+$/g, '').trim(),
  }));
}

// In “B is bright but I can't tell if it's sour”, only “bright” is an
// observation. Use the same boundary when validating quotes and recovering
// an explicit label that the coach missed.
function statedTaste(text) {
  return text.split(/(?:,\s*|\s+)(?:(?:but|and)\s+)?(?:i (?:can['’]?t tell|don['’]?t know|wonder)|(?:i['’]?m |i am )?(?:not sure|unsure)) (?:if|whether)\b/i, 1)[0];
}

export function addNote(cup, note) {
  const entry = note.replace(/^(?:is|was|tastes? like|smells? like|has|had)\s+(?=\S)/i, '')
    .replace(/([.!])\s+(?:is|are|how|does|do|would|can|could|what|which|should|why|but|and)$/i, '$1').trim();
  if (entry && !cup.notes?.split('\n').includes(entry)) cup.notes = [cup.notes, entry].filter(Boolean).join('\n');
}

// Exact user quotes only. A score is parsed locally, never inferred from a
// preference or accepted as a number from the model.
export function collectObservations(draft, text, result) {
  const sections = cupSections(text, draft.cups);
  const single = draft.cups.length === 1;
  const lastLabels = single ? new Set(['A']) : new Set(cupSections(draft.lastQuestion || '', draft.cups).map(s => s.label));
  const reply = text.slice(0, sections[0]?.start ?? text.length).trim();
  const referring = /^(?:it|that (?:one|cup)|this (?:one|cup))\s+(?:is|tastes?|smells?|feels?|was|has)\b/i.test(reply);
  const quote = (part, source = text) => typeof part === 'string' && part.trim() && source.includes(part.trim());
  const venue = text.match(venueName)?.[1] || result?.venue;
  if (draft.kind === 'cafe' && quote(venue) && venue.length <= 80) draft.venue = venue.trim();
  const added = new Set();
  const statements = text.split(/(?<=[.!?])\s+/).map(statedTaste);
  for (const row of result?.observations || []) {
    const cup = draft.cups.find(c => c.label === row.label);
    if (!cup) continue;
    // A label can also occur *inside* the observation ("I can still taste
    // A much longer"). Never attach an explicit quote for B to cup A.
    const valid = part => {
      if (!quote(part) || part.includes('?')) return false;
      const inside = cupSections(part, draft.cups);
      if (inside.length) return inside.every(s => s.label === row.label);
      if (referring && quote(part, reply)) return lastLabels.size === 1 && lastLabels.has(cup.label);
      return !sections.length || sections.some(s => s.label === row.label && quote(part, text.slice(s.start, s.end)));
    };
    if (valid(row.coffee) && !cup.beanId && row.coffee.length <= 120) {
      cup.name = row.coffee.trim();
      added.add(row.label);
    }
    if (valid(row.note) && statements.some(part => quote(row.note, part))) {
      addNote(cup, row.note.trim().replace(new RegExp('^(?:Cup )?' + cup.label + '[: ]+'), ''));
      added.add(row.label);
    }
  }
  if (referring && !single && lastLabels.size === 1 && !reply.includes('?')) {
    const cup = draft.cups.find(c => lastLabels.has(c.label));
    if (cup && !added.has(cup.label) && !ratingIn(reply)) addNote(cup, reply);
  }
  for (const section of sections.length ? sections : single ? [{ label: 'A', text }] : []) {
    const cup = draft.cups.find(c => c.label === section.label);
    if (!cup) continue;
    const score = (sections.length || draft.phase === 'rate' ? spokenScore(section.text) : null) || ratingIn(section.text);
    if (score && !/\?|\b(?:maybe|not|instead of|would it|if|example|don['’]?t|might|between|either|grind(?:er)?|ode|setting|dose)\b/i.test(text)) {
      cup.rating = score.value;
      cup.skipped = false;
    }
    if (added.has(cup.label)) continue;
    // If the model missed a literal labeled observation, retain the
    // statement up to (but never including) the next question.
    let note = statedTaste(section.text).replace(score?.token || '\0', '').replace(/^[\s,:.-]+|[\s,]+$/g, '');
    if (note.includes('?')) note = note.slice(0, Math.max(0, note.slice(0, note.indexOf('?')).search(/[.!]\s+/)));
    if (!note || /\b(?:should|would|could|rate|save|record|instead of|maybe give|example|if|brew time)\b/i.test(note)) continue;
    if (result && !/^(?:(?:it|this cup|that one) )?(?:tastes?|smells?|has|had|feels?|was|is|seems?|got|gets?)\s/i.test(note)) continue;
    addNote(cup, note);
  }
}
