import { historyTurn, journalTarget, localDate } from './ruphusHistory.js';
import { validKey } from './brewJournal.js';
import { flightCard } from '../../src/lib/ruphus/tastingFlight.js';

export const chooseBrew = 'Which brew did you mean? Open it in Tasting under Brews and tap Chat with Ruphus.';

// Only reuse a user report or a selection from the very last completed
// exchange. Never treat model prose or the client's conversation as an ID.
export function priorJournalTurn({ priorSession, contextRef, replyTo, turnId, now = Date.now() }) {
  if (!validKey(replyTo) || !priorSession || priorSession.contextRef?.sessionId !== contextRef.sessionId
    || priorSession.contextRef?.coffeeRef !== contextRef.coffeeRef
    || priorSession.contextRef?.launchItem?.ref !== contextRef.launchItem?.ref) return null;
  const messages = priorSession.messages.slice(priorSession.boundaryIndex || 0);
  if (messages.at(-1)?.role === 'user' && messages.at(-1).turnId === turnId) messages.pop();
  const answer = messages.at(-1);
  const question = messages.at(-2);
  if (answer?.role !== 'assistant' || answer.errored || answer.turnId !== replyTo || question?.role !== 'user'
    || question.turnId !== replyTo || !Number.isFinite(answer.createdAt) || answer.createdAt > now
    || now - answer.createdAt >= 45 * 60000) return null;
  return { previous: question.text, answer: answer.text, matches: answer.brewMatches, tastingId: answer.tastingId,
    ...(answer.flight?.phase === 'saved' ? { flight: flightCard(answer.flight) } : {}),
    correctedGrind: answer.journalUndo?.kind === 'grind' && answer.journalUndo.until > now };
}

export function sameBrewRequest(text, brew) {
  const size = text.match(/\b(155|185)\b/)?.[1];
  const other = text.replace(/\borigami\s*[x×]\s*(?=kalita\b)/i, '').match(/\b(?:espresso|aiden|moka|pinn|origami)\b/i);
  const dose = text.match(/\b(\d+(?:[.,]\d+)?)\s*g(?:rams?)?(?:\s+(?:of\s+)?(?:coffee|dose|beans|grounds|cup|brew|kalita|wave|v60|switch)|(?=\s*(?:[.,!?]|$)))/i);
  if (dose && Number(dose[1].replace(',', '.')) !== brew.doseGrams) return false;
  return (!/\b(?:kalita|wave)\b/i.test(text) || brew.device === 'kalita')
    && (!size || size === String(brew.kalitaSize))
    && (!/\bv60\b/i.test(text) || brew.device === 'v60')
    && (!/\b(?:sd[- ]?1|suprima)\b/i.test(text) || brew.device === 'sd1')
    && (!/\bchemex\b/i.test(text) || brew.device === 'chemex')
    && (!/\baero[- ]?press\b/i.test(text) || brew.device === 'aeropress')
    && (!/\bfrench[- ]press\b/i.test(text) || brew.device === 'french-press')
    && (!other || brew.device === other[0].toLowerCase())
    && (!/\bswitch\b/i.test(text) || brew.v60Variant === 'switch')
    && (!/\bclassic\b/i.test(text) || brew.v60Variant === 'classic')
    && (!/\biced\b/i.test(text) || brew.mode === 'iced')
    && (!/\bhot\b/i.test(text) || brew.mode === 'hot');
}

const unbound = { result: { text: chooseBrew } };
const targetOf = hit => ({ beanId: hit.beanId, sessionId: hit.sessionId, previousGrind: hit.grind ?? null });
const choices = hits => ({
  result: { text: 'Which brew? You can say “the first one” or open a cup below.', brewMatches: hits },
});

// Prefer the cup the user actually opened, even when a newer one exists.
// Outside a cup, require an explicit recency, calendar, or result reference.
export async function targetForEdit(input, prior, correction) {
  const { context, contextRef, userText, timeZone, now = Date.now() } = input;
  const { beanId } = journalTarget(context);
  const item = contextRef.launchItem;
  const day = userText.match(/\b(today|yesterday)\b/i)?.[1]?.toLowerCase();
  const latest = /\b(?:latest|last|most recent)\s+(?:(?:hot|iced|kalita|wave|v60|switch|sd1|chemex|aeropress|french press|155|185)\s+)*(?:cup|brew|one)\b/i.test(userText);
  if (context.turnBinding?.status === 'ambiguous' || /\b(?:previous|earlier|older|first (?:one|cup|brew)|second (?:one|cup|brew)|other (?:one|cup|brew)|last (?:week|month|night)|ago)\b/i.test(userText)) return unbound;
  if (contextRef.surface === 'brew_summary') {
    const cup = context.selectedBrew;
    if (!cup || item?.kind !== 'brew' || !beanId || beanId !== contextRef.coffeeRef) return unbound;
    if (day) {
      const today = localDate(now, timeZone);
      const asked = day === 'today' ? today : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
      if (!cup.brewedAt || localDate(Date.parse(cup.brewedAt), timeZone) !== asked) return unbound;
    }
    if (!latest) return { beanId, sessionId: item.ref, previousGrind: cup.reportedGrind || null };
  }
  if (!latest && !day) {
    if (correction && contextRef.surface === 'tasting_card' && item?.kind === 'tasting' && beanId && beanId === contextRef.coffeeRef) {
      return { beanId, tastingId: item.ref };
    }
    if (correction && validKey(prior?.tastingId)) return { beanId, tastingId: prior.tastingId };
    if (prior?.matches?.length === 1 && (!beanId || prior.matches[0].beanId === beanId)) return targetOf(prior.matches[0]);
    if (prior?.matches?.length > 1 && !beanId) return choices(prior.matches);
    if (!beanId) return unbound;
  }
  const filters = userText.match(/\b(hot|iced|kalita|wave|155|185|v60|classic|switch|sd1|aeropress|chemex|french press|jar\s*#?\s*\d+)\b/gi) || [];
  const lookup = ['Show me my', day || (latest ? 'latest' : 'recent'), ...filters, latest ? 'brew' : 'brews'].join(' ');
  const candidates = (await historyTurn({ ...input, userText: lookup }))?.brewMatches;
  if (!candidates?.length || contextRef.surface === 'brew_summary' && candidates[0].sessionId !== item.ref) return unbound;
  const global = /\b(?:my|the) (?:last|latest|most recent) (?:cup|brew)\b/i.test(userText);
  if (candidates.length !== 1 || (!latest && !day) || (!beanId && !global)) return choices(candidates);
  return targetOf(candidates[0]);
}
