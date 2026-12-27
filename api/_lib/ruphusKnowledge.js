import {
  BREW_TROUBLESHOOTING_RULES, BREWING_KNOWLEDGE, GRINDER_KNOWLEDGE, ORIGIN_PROFILES,
  FELLOW_AIDEN_KNOWLEDGE, HANDBREW_BREWER_KNOWLEDGE, HANDBREW_POUROVER_KNOWLEDGE, RUPHUS_KNOWLEDGE, TASTING_KNOWLEDGE,
} from '../../src/lib/coffeeKnowledge.js';

// Select editorial sections, never conversation text, user-entered bean fields
// or web content. Keep generic equipment starting numbers out of recipe turns.
function section(book, heading) {
  return book.split('\n\n').find(block => block.trimStart().startsWith(heading + ':'))?.trim();
}
const processing = section(RUPHUS_KNOWLEDGE, 'PROCESSING METHODS');
const varieties = section(RUPHUS_KNOWLEDGE, 'COFFEE VARIETIES');
const tasting = section(TASTING_KNOWLEDGE, 'HOW TASTING WORKS');
const sensory = section(TASTING_KNOWLEDGE, 'TASTING ATTRIBUTES');
const filterTechnique = HANDBREW_POUROVER_KNOWLEDGE.split('\n').filter(line =>
  /^- (?:Rinse paper|A crater|Treat the recipe|On Kalita)/.test(line)).join('\n');
const aidenControls = FELLOW_AIDEN_KNOWLEDGE.split('Adjustable parameters: ')[1]?.split(' Do not ask')[0];
const sd1 = HANDBREW_BREWER_KNOWLEDGE.match(/The Suprima SD1[\s\S]+?Hot only\./)?.[0];
const descriptors = section(TASTING_KNOWLEDGE, 'FLAVOR DESCRIPTOR CATEGORIES');
const water = section(BREWING_KNOWLEDGE, 'WATER QUALITY');
const storage = section(BREWING_KNOWLEDGE, 'STORAGE');
const roast = section(RUPHUS_KNOWLEDGE, 'ROASTING')?.split('\n').filter(line =>
  /^(ROASTING|- (?:Acidity|Light |Medium |Dark ))/.test(line)).join('\n');
const ode = GRINDER_KNOWLEDGE.match(/Fellow Ode Gen 2:[^~]+?finer grind\./)?.[0];
const troubleshooter = BREW_TROUBLESHOOTING_RULES.split('When recommending a grind change')[0].trim();

export function curatedCoffeeContext(evidence) {
  const text = String(evidence.userText || '');
  const slot = evidence.methodBinding?.slot;
  const snapshot = evidence.rotationSnapshot || evidence.snapshot;
  const coffee = evidence.turnBinding?.status === 'locked'
    ? snapshot?.coffees?.find(row => row.refKey === evidence.turnBinding.coffeeRef) : null;
  const sections = [];
  const add = (name, body) => {
    if (body) sections.push('[' + name + ']\n' + body);
  };
  const pourOver = /^(?:kalita|v60|sd1)_hot$/.test(slot);
  const taste = /\b(?:acid\w*|aroma\w*|sweet\w*|thin|body|light|flat|flavou?r\w*|sharp|sour\w*|dry\w*|bitter\w*|weak|hollow|muted|bright\w*|taste\w*|tasting|mouthfeel|expressive|aftertaste)\b/i.test(text);
  const onSwitch = /switch/i.test([evidence.methodBinding?.displayName, evidence.methodBinding?.variant, text].join(' '));
  if (pourOver && !onSwitch && slot !== 'sd1_hot') {
    const priorUser = evidence.conversation?.findLast?.(turn => turn?.role === 'user')?.content;
    // Select a cue only. Never interpolate conversation text into instructions.
    if (taste && [priorUser, text].some(turn => /\b(?:waited|lifted|pulled|took (?:it|the dripper) off|removed)\b[^\n.!?]{0,55}\b(?:\d+:\d{2}|\d+\s*min)/i.test(turn || ''))) {
      add('actual-lift', 'Check the user’s timing report for this same cup, including the preceding user message. A time when they noticed high water can differ from when they finally removed the dripper. If they liked the cup, lead with repeating their actual removal time and explicitly name it. Preserve “almost” or “around”. Omit the guide time unless asked to compare. Never send them back to the scheduled time just because it appears on a saved recipe.');
    }
    if (taste || /\b(?:grind|coarser|finer|drawdown|drain\w*|lift|stall\w*|water level)\b/i.test(text)) add('dial-in', troubleshooter);
    if (/\b(?:paper|filters?|preheat|rins\w*|crater|swirl\w*|agitat\w*)\b/i.test(text)) add('filter', filterTechnique);
  }
  if (slot === 'aiden' && aidenControls) add('aiden', 'Aiden profile parameters include ' + aidenControls);
  if (slot === 'sd1_hot' || /\b(?:suprima|sd[- ]?1)\b/i.test(text)) add('sd1', sd1);
  if (/\b(?:bright\w*|acidity|aftertaste|mouthfeel|juicy|sour\w*|taste|tasting|body)\b/i.test(text)) add('sensory', sensory);
  if (slot !== 'espresso' && /\b(?:ode|clicks?|grind\w*|finer|coarser)\b/i.test(text)
    && (snapshot?.setup?.grinder === 'fellow-ode-gen2' || /\bode\b/i.test(text))) {
    add('ode', ode);
  }
  if (/\b(?:washed|wash|natural|honey|ferment\w*|process\w*|anaerobic|pulped|dry process)\b/i.test(text)) add('process', processing);
  if (/\b(?:variet\w*|cultivar\w*|geisha|gesha|typica|caturra|bourbon|sl[- ]?(?:28|34)|pacamara)\b/i.test(text)) add('variety', varieties);
  if (/\b(?:roast\w*|first crack|second crack)\b/i.test(text)) add('roast', roast);
  if (/\b(?:tasting|as (?:it|the cup) cools|compare|detect|palate|notice|discern|what.*taste like)\b/i.test(text)) add('tasting', tasting);
  if (/\b(?:describ\w*|descriptors?|flavou?r wheel|tasting notes)\b/i.test(text)) add('descriptors', descriptors);
  if (/\b(?:chlorine|chlorinated|hardness|minerals?|water quality|(?:hard|soft|tap|filtered|distilled) water)\b/i.test(text)) add('water', water);
  if (/\b(?:freez\w*|storage|store (?:my |the )?(?:beans|coffee)|stale|airtight|freshness)\b/i.test(text)) add('storage', storage);
  // Always include a country the user names. Add a locked bean's region
  // only to origin or tasting questions, never on a similarly named jar.
  const wantsOrigin = /\b(?:origin|terroir|region\w*|country|grown|where .*from|typical\w*|expect\w*|tasting notes|taste like)\b/i.test(text);
  if (wantsOrigin || text) {
    const origin = String(coffee?.origin || '').trim().toLowerCase();
    let selected = 0;
    for (const [country, profile] of Object.entries(ORIGIN_PROFILES)) {
      const matches = new RegExp('\\b' + country + '\\b', 'i');
      if ((wantsOrigin && matches.test(origin)) || matches.test(text)) {
        add('origin', country + '. ' + profile);
        if (++selected === 2) break;
      }
    }
  }
  return [
    '<CURATED_COFFEE>',
    'Use the app’s verified coffee, saved card, actual completed brew, and the user’s latest tasting report for this cup. Check the exact recipe before quoting its numbers. A card describes a plan. Only the brewer or a measurement can say what happened.',
    'Use supplied handbook notes first. If you add general background, call it general advice and never attribute it to a shop or the user. For shop claims use only the supplied shop evidence or a sourced recipe. Distinguish confirmations, demonstrations and app adaptations. Say when a detail is unknown. Never imply that you searched the internet. These handbook notes are general tendencies. They cannot override brewer-specific instructions or identify what a coffee actually tasted like.',
    'When the app returns recentBrews, feedback inside a completed record belongs to that exact brew. A matching note in the general summary can be the same tasting. Never assign a separate, unlinked note to a brew.',
    'For coffee education, use a relevant detail such as the origin or process of a coffee in rotation. Leave out unrelated recipe numbers. Do not assume that a recipe on file was brewed.',
    'Answer questions about what a shop confirmed from the supplied brewer notes. A person can ask about their dripper without identifying a coffee. Do not ask which jar for a source, method or history question. If a detail is missing, say so. A café using Origami with Wave paper does not confirm the same settings on Kalita.',
    'For scaling a serving, use servingDoseGrams and preserve the ratio. For a hot V60 or Kalita strength test, prefer keeping the dose and adjusting only water. State the new pair as “try X g coffee with Y g water”. On acceptance keep BOTH weights exactly. An equivalent ratio at a different dose is a different brew. Use change.control water with the offered grams and servingDoseGrams for an explicitly different dose.',
    'When comparing saved methods, name each brewer and its verified shop or technique. Label adaptations. Give the single kettleSetting or temperatureGuidance.setting when discussing temperatures. Include publishedRange only if asked about the printed card or range. Distinguish a recommendation from a saved setting. Keep both temperatures for a two-stage Switch.',
    ...sections,
    ...(taste && pourOver ? [
      'Answer the brewer’s question first. A reported finish time is an observation. Preserve the card’s physical finish cue when changing strength. If they liked the balance, repeat their actual brew including their lift time, even if it differed from the guide.',
      'Dry grounds or a bed that drained early are flow observations, not a drying taste. If "dry at the end" is ambiguous, clarify whether it was the bed or a drying mouthfeel before recommending a grind change.',
      'For slight acidity or sharpness on the first sip, hold off on any diagnosis or adjustment. Ask whether it becomes sweet and juicy or stays unpleasantly sour as it cools. Respect the answer.',
      'If the user already clarified flat as weak flavor without sourness or dryness, that is enough for a small strength test. Do not ask about sweetness again or assume it. Name one change, what to keep and what to taste for.',
    ] : []),
    '</CURATED_COFFEE>',
  ].join('\n');
}
