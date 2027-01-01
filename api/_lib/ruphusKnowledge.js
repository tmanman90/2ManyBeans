import {
  BREW_TROUBLESHOOTING_RULES, BREWING_KNOWLEDGE, GRINDER_KNOWLEDGE, ORIGIN_PROFILES,
  FELLOW_AIDEN_KNOWLEDGE, HANDBREW_BREWER_KNOWLEDGE, HANDBREW_POUROVER_KNOWLEDGE, RUPHUS_KNOWLEDGE, TASTING_KNOWLEDGE,
} from '../../src/lib/coffeeKnowledge.js';
import { hasBodyAndFadingFlavor, unclearFlavorOpening } from './ruphusSensoryAnswer.js';
import { formatTimingMs } from '../../src/lib/brewTimingMemory.js';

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
// No origin or recipe expectations in a flight, especially a blind one.
const comparative = [
  'Serve the cups at similar warmth. Alternate the order to check what the first sip may have hidden. A rinse of water can help between cups.',
  'A quiet cup can be delicate. Wait five seconds after swallowing and look for a distinct, pleasant trace of flavor. Flat can feel hollow or indistinct even as the cup cools. Use this as a clue, never as a verdict.',
  'An enjoyable bright cup may make your mouth water and finish sweet. Ask if a sharp sip softens or stays sour. A dry, gripping feeling on the cheeks is a separate texture.',
  'Weight is how the liquid feels on your tongue. It can be light and still leave a long aftertaste. Ask about one contrast at a time.',
  'Compare whole cups when multiple things changed. Same bean, water, dose, grind, ratio, temperature and timing matter when attributing a difference to a brewer.',
].join('\n');
const homeComparison = [
  HANDBREW_BREWER_KNOWLEDGE.match(/V60 has two variants[\s\S]+?valve to drain\./)?.[0],
  'The V60 has a conical bed. A Kalita Wave has a flat bed and three outlets. That changes how the water moves through the coffee.',
  'Judge a Switch steep separately from its drain. Total time on a Switch and total time on an open cone are not interchangeable.',
  'Use the actual brew when available. Planned water, temperatures and grind are intentions. They do not establish what the person did.',
].filter(Boolean).join('\n');
export function flightHandbook(draft) {
  return ['<CURATED_COFFEE>', '[tasting]', tasting, sensory, descriptors, '[comparison]', comparative,
    draft.kind === 'home' && !draft.blind && homeComparison, '</CURATED_COFFEE>'].filter(Boolean).join('\n');
}
const water = section(BREWING_KNOWLEDGE, 'WATER QUALITY');
const storage = section(BREWING_KNOWLEDGE, 'STORAGE');
const roast = section(RUPHUS_KNOWLEDGE, 'ROASTING')?.split('\n').filter(line =>
  /^(ROASTING|- (?:Acidity|Light |Medium |Dark ))/.test(line)).join('\n');
const ode = GRINDER_KNOWLEDGE.match(/Fellow Ode Gen 2:[^~]+?finer grind\./)?.[0];
const troubleshooter = BREW_TROUBLESHOOTING_RULES.split('When recommending a grind change')[0].trim();

// Both agent profiles use the same approach to listening. Keep it available
// on short replies like "the second one" even when no tasting term matches.
export const CUP_CONVERSATION = `Imagine helping someone across a coffee counter. You haven't tasted this cup. Follow their words and preferences.
- Answer just the new part, usually in two short sentences under 35 words. Use periods instead of dashes or semicolons. Skip generic praise, a recap of their message, bean names and recipe reminders. Give specifics when requested.
- When a recipe opens with “How should I improve this coffee’s … recipe?”, name its brewer once in your first question. Ask what they want to change in that cup. Leave the previous coffee and its feedback behind.
- When unsure, ask just one question that would change your advice. Offer two possibilities in everyday language, leaving room for a good cup. Light body can carry vivid flavor. Intensity during a sip differs from how long flavor lingers. Bitterness is a taste. A rough feeling after swallowing is texture. Never supply a tasting note for them.
- When they're unsure, give one easy comparison on the next sip. A short reply belongs to the question just asked. Use it and move on. No automatic question or card offer.
- If they loved it, say what you would keep and why. Still answer all questions they asked. When one quality improved at another's expense, find their preference. Consider all their attempts. Before returning to a setting they disliked, address what went wrong there.
- When signs conflict, like a sour start and a drying finish, check for uneven flow or disturbance before choosing a grind direction. If they described a likely technique issue, isolate that first.
- For completed brews use the person's latest report, then reportedGrind, then that cup's own planned.grind or planAtStart.grind as a working reference. Say “the recipe called for X” when unconfirmed. Use the number instead of asking for it. The current saved recipe can be different. Never say the scale measured grind. Compare only compatible grinders. Honor corrections, and if a requested setting repeats their actual cup, say so.
- Chat can record the grind, log short or full reviews, edit ratings and notes, find past brews and open them again. A clear dial report about the completed cup they opened gets a separate app receipt. Use their report for coaching and move on. Never ask permission to log it, claim a save yourself or open a control for a report alone. Saving a future recipe is separate.
- When a cup has body but lacks brightness and fades quickly, muted alone doesn't tell you to extract more. Compare the previous cup's dial and taste if recorded. Never assume how that cup tasted. A different brewer, dose, pour count or cutoff can change elapsed time. Never diagnose flow from that time alone. If this recipe is already finer and the cup lost clarity, test one click coarser toward the earlier setting, holding the rest steady. Explain what should return and what to watch for. Go finer only with independent evidence such as persistent unpleasant sourness and fast flow.
- When prepare_app_control is available and they want to do something in the app, use it to bring up the exact control for them. For example, finish a bag, edit a coffee, change equipment, repeat a cup or correct its log. Resolve the coffee first if needed. A cup means the completed brew they opened. Never substitute the current recipe. The button waits for their tap. Keep your reply to one short sentence. A control does not replace a requested recipe card, a new recipe adjustment or advice.
- Give one small test and how to judge it against their goal. Avoid stock diagnoses, guarantees and routine reminders to let it cool. A "why?" deserves the reason without repeated instructions. Carry the agreed test through that follow-up unless they change it.`;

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
  if (evidence.currentCupReport && evidence.selectedBrew) {
    add('current cup', 'The dial report in this message identifies the selected ' + evidence.selectedBrew.brewer
      + '. The taste description in that message is about this same cup. A question you asked about a previous cup supplies no evidence of its flavor. Keep coaching this cup. The app handles logging separately, so skip any save offer or edit control.');
  }
  if (slot !== 'aiden' && slot !== 'espresso' && hasBodyAndFadingFlavor(text)) {
    const cup = evidence.selectedBrew;
    const dial = cup?.planned?.grind && !cup.reportedGrind && !evidence.currentCupReport
      ? ' If they have not told you the actual dial, explicitly condition the test on using the planned setting, for example “If you followed the recipe at X, try Y.”'
      : '';
    add('body and missing flavor', 'Preserve body while looking for clearer top notes and a longer finish. If this grind is finer than the earlier recipe on the same grinder, consider one step coarser on this brewer. Give both numbers. Keep everything else fixed. Only describe sensations they reported for this cup. An unmentioned symptom is unknown. Never claim it was absent.' + dial);
  }
  const pourOver = /^(?:kalita|v60|sd1)_hot$/.test(slot);
  const taste = /\b(?:acid\w*|aroma\w*|sweet\w*|thin|body|light|flat|flavou?r\w*|sharp|sour\w*|dry\w*|bitter\w*|weak|hollow|muted|bright\w*|taste\w*|tasting|mouthfeel|expressive|aftertaste|juicy|rough|chalky|grippy|gums|cheeks|pucker\w*|astringen\w*|delicate|watery|lingers?|texture)\b/i.test(text);
  const onSwitch = /switch/i.test([evidence.methodBinding?.displayName, evidence.methodBinding?.variant, text].join(' '));
  const priorUser = evidence.conversation?.findLast?.(turn => turn?.role === 'user')?.content;
  // Select cues only. Never interpolate conversation text into instructions.
  const pourCup = evidence.pourForDay?.cup || evidence.selectedBrew;
  if (slot !== 'espresso' && slot !== 'aiden' && (pourCup?.pours?.length || pourCup?.liftTap
    || /\b(?:pours?|pouring|pace|flow rate|lift(?:ed)?|reached|scale|consistent|inconsistent)\b/i.test(text))) {
    add('pour evidence', [
      'Use the requested day record directly when present. Otherwise read this cup’s coffee evidence. Answer a question about pouring directly, even without taste notes. Only discuss lift if asked.',
      'For coaching, give a specific success and ONE practical cue. When pourPractice is present, say which pour ran faster or slower. Use its whole-gram halfwayG exactly. halfwaySec is time on the brew clock (m:ss) and scaleGAtHalfway is the reading then. If only secondsIntoPour is given, say how many seconds into that pour, never a clock time. Skip a recap.',
      'Compare middleFlowGps (estimated middle 80% of a rise) with aimGps. Never judge pace from the alert time. A fast pour can still hit the weight on time. Never estimate pace from planned starts or total elapsed time.',
      'Without measured pace, explain that speed is unknown and discuss only recorded weight accuracy. Small differences inside the practice tolerance do not require correction.',
      'One cup supports practice feedback for this cup only. For patterns, give the count as X of Y including this cup. Use paceHistory for the requested day or comparison.paceHistory for a selected brew. These are counts only. Do not claim a streak or the order. Without these counts, say there are too few comparable readings to call it a habit.',
      'startSec, pourSec and liftGuide are the original plan. Never report them as actual starts, durations or alerts. When checkBed is true, the lift window is a prompt to check the bed.',
      'reachedAtSec is the alert within 2 g. Never call it the kettle stop or settled time. Only settledAtSec estimates when weight leveled off. A settled weight alone supplies no time.',
      'Only liftTap confirms a recorded lift. afterTargetSec counts from the alert. afterSettledSec estimates the wait from when the weight leveled off. For a question about the end of pouring, lead with the latter estimate if available. Otherwise clearly label an alert gap as such. Never treat Finish as a lift.',
      'A peakWaterG value is a high reading. Never call it water added or guess its cause or time. Only briefPeakAtSec establishes the time of an isolated spike. With no pouredGrams, say the final amount is unknown. A single scale cannot see drainage, yield, the pour path, kettle height or flavor. Never diagnose taste or change a recipe from a trace alone.',
    ].join(' '));
    const lift = pourCup?.liftTap;
    if (Number.isInteger(lift?.atSec) && /\b(?:lift(?:ed|ing|off)?|pull(?:ed)?)\b/i.test(text)) {
      add('lift clock', 'When asked to show the lift or when it happened, give the recorded lift tap at ' +
        formatTimingMs(lift.atSec * 1000) + ' on the brew clock. Only give a wait interval when asked how long.');
    }
    if (Number.isInteger(lift?.afterSettledSec) && /\b(?:lift(?:ed|ing)?|wait(?:ed|ing)?|gap|pull(?:ed)?|time between)\b/i.test(text)) {
      const alert = Number.isInteger(lift.afterTargetSec)
        ? ' The separate recorded interval from the weight alert to the lift tap was ' + lift.afterTargetSec + ' seconds.' : '';
      add('timing precision', 'If discussing the leveling of the weight, explicitly say “about ' + lift.afterSettledSec +
        ' seconds” from leveling to the lift tap. This is estimated from one-second samples.' + alert);
    }
    const practice = pourCup?.pourPractice;
    if (pourCup?.pours?.length && !pourCup.pours.some(p => p.middleFlowGps != null)) {
      add('incomplete trace', 'If asked to coach pours, begin by saying the scale readings do not establish speed for this cup. Focus on weights.');
    }
    if (practice && Number.isInteger(practice.halfwayG) && Number.isInteger(practice.halfwaySec) &&
      /\b(?:coach|practice|consisten\w*|inconsisten\w*|rushing|pattern|comparable|halfway|checkpoint)\b/i.test(text)) {
      const time = formatTimingMs(practice.halfwaySec * 1000);
      add('pour practice', 'Say explicitly that pour ' + practice.pour + ' ran ' + practice.pace +
        ' than planned through the middle. Include this rounded checkpoint for the next brew if following the schedule. ' +
        practice.halfwayG + ' g at about ' + time + '. It is a practice aid, not a recipe change.');
    }
  }
  if (unclearFlavorOpening(evidence)) {
    add('first cup comparison', 'Read recentBrews for the selected brew. If comparison shows two different settings on the same grinder, start with both numbers and their brewers. Distinguish recipe targets from reported settings. Skip the comparison if the dials are missing, incompatible, or the same. Ask one question about body, sweetness or the finish. Wait for their answer before recommending a change.');
  }
  if (evidence.selectedBrew && /\b(?:better|worse|still|again|previous|earlier|yesterday|last time|last cup|compare[ds]?)\b/i.test(text)) {
    add('returning to a coffee', 'Read recentBrews for this cup. When comparing cups, use one concrete detail from the earlier linked tasting or brew in your first sentence. Prefer their taste words. Ask what changed only if it would affect your advice. Do not borrow the earlier cup’s flavor or confirmed dial for this one. A different time alone does not prove a difference in flow.');
  }
  if (/\b(?:check|verify|confirm|read|show|what(?:['’]s| is))\b.*\b(?:current|actual|saved)\b.*\brecipe\b/i.test(text)
    && !/\b(?:which|what)\s+(?:grind|setting|temperature|dose|ratio)\b/i.test(text)) {
    add('saved-check', 'Verify the saved card and confirm brewer, coffee dose, total water, temperature and grind together in one short line. Only give the steps if asked.');
  }
  if (pourOver && [priorUser, text].some(turn => /\b(?:clicks?|finer|coarser|grind(?:ing)?|dial|settings?)\b/i.test(turn || ''))) {
    add('grind-comparison', 'When comparing their own attempts, the grinder can still be where they left it. If they want to go back after moving a known number of clicks, reverse that move from the last cup. Use a past cup’s own recipe setting as a labeled reference if available. Without readings or that cup’s plan, use relative steps only. Never assume a setting exists between two clicks. When each grind gained something and lost something, ask which quality they value more if unclear. Address the tradeoff before recommending a move. If they ask for a recipe edit or explicitly brewed the saved setting, work from the verified recipe.');
  }
  if (pourOver && /\b(?:instead of|compared (?:to|with)|versus|vs|between|down from|up from)\b/i.test(text)
    && (text.match(/\b\d+(?:\.\d+)?\s*g(?:rams?)?\b/gi) || []).length >= 2) {
    add('water-comparison', 'If they tried two water amounts at the same dose and liked a different quality in each cup, suggest a midpoint as a single experiment. Say which two qualities to compare on the next sip. Do not average a dose with water, cumulative pours, or unrelated recipes.');
  }
  // Withhold the grind rules until we know what dried out.
  const dry = pourOver && /\bdry\b/i.test(text);
  const dryFinish = dry && /\b(?:aftertaste|finish|mouthfeel|taste|tasted)\b/i.test(text);
  const unclearDry = dry && !dryFinish && !/\b(?:bed|grounds?|dripper|filter|paper|drain\w*|mouth\w*|tongue|gums?|cheeks?|rough|swallow\w*|astringen\w*|process\w*|sweet\w*|sour\w*|bitter\w*|flavou?r\w*|(?:by|at)\s+\d+(?::\d+)?)\b/i.test(text);
  if (unclearDry) {
    add('dryness', 'If context does not resolve “dry”, ask only whether the grounds in the dripper dried out or the coffee left a dry sensation in their mouth. Wait for their answer. No diagnosis, grind advice or numbers yet.');
  } else if (dryFinish) {
    add('dryness', 'If the only tasting clue is a dry finish, ask whether their mouth felt rough after swallowing or the flavor just faded. Wait for the answer before suggesting a change.');
  }
  if (onSwitch && /\b(?:valve|steep\w*|kettle|cool\w*|seconds?)\b/i.test(text)) {
    const reported = /\bsteep(?:ed|ing)?(?:\s+(?:for|about|around|only|an|extra|like))*\s+(\d{1,3})\s*(?:s|seconds?)\b/i.test(priorUser || '');
    if (reported) add('reported-steep', 'Begin by acknowledging how they liked their reported steep, including the number of seconds they gave. Then explain the intended steep. Changing the duration is a new test.');
    add('switch-timing', 'Give the intended steep and what starts it for this method. If cooling came up, answer both, in brewing order. For Kasuya 2025 Hybrid only, cool first, close the valve BEFORE the final pour and leave it closed throughout that pour. The end of pouring starts the countdown, not a valve action. If they liked a shorter steep, explicitly contrast their reported seconds with the timer target. Give both numbers. Never call following the timer a repeat of that cup.');
  }
  if (pourOver && !onSwitch && slot !== 'sd1_hot') {
    if (slot === 'v60_hot' && taste && [priorUser, text].some(turn => /\b(?:waited|lifted|pulled|took (?:it|the dripper) off|removed)\b[^\n.!?]{0,55}\b(?:\d+:\d{2}|\d+\s*min)/i.test(turn || ''))) {
      add('actual-lift', 'Check the user’s timing report for this same cup, including the preceding user message. A time when they noticed high water can differ from when they finally removed the dripper. If they liked the cup, lead with repeating their actual removal time and explicitly name it. Preserve “almost” or “around”. Omit the dose, recipe name and guide time unless asked to compare. Never send them back to the scheduled time just because it appears on a saved recipe.');
    }
    if (!unclearDry && (taste || /\b(?:grind|coarser|finer|drawdown|drain\w*|lift|stall\w*|water level)\b/i.test(text))) add('dial-in', troubleshooter);
    if (/\b(?:paper|filters?|preheat|rins\w*|crater|swirl\w*|agitat\w*)\b/i.test(text)) add('filter', filterTechnique);
  }
  if (slot === 'aiden' && aidenControls) add('aiden', 'Aiden profile parameters include ' + aidenControls);
  if (slot === 'sd1_hot' || /\b(?:suprima|sd[- ]?1)\b/i.test(text)) add('sd1', sd1);
  if (/\b(?:bright\w*|acidity|aftertaste|mouthfeel|juicy|sour\w*|taste|tasting|body|rough|chalky|grippy|gums|cheeks|drying|pucker\w*|astringen\w*|texture|delicate)\b/i.test(text)) add('sensory', sensory);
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
    'Use supplied handbook notes first. If you add general background, call it general advice and never attribute it to a shop or the user. For shop claims use only the supplied shop evidence or a sourced recipe. For a source question separate the shop’s confirmed amounts, timing and advice from observations and app choices. Attribute grind direction and exact click separately when the shop advised a direction and the app supplied the number. Say when a detail is unknown. Never imply that you searched the internet. These handbook notes are general tendencies. They cannot override brewer-specific instructions or identify what a coffee actually tasted like.',
    'When the app returns recentBrews, feedback inside a completed record belongs to that exact brew. If they ask about how long it took, include the measured time from that brew even when they liked it. Faster or slower alone is not an answer. A matching note in the general summary can be the same tasting. Never assign a separate, unlinked note to a brew.',
    'For coffee education, use a relevant detail such as the origin or process of a coffee in rotation. Leave out unrelated recipe numbers. Do not assume that a recipe on file was brewed.',
    'Answer questions about what a shop confirmed from the supplied brewer notes. A person can ask about their dripper without identifying a coffee. Do not ask which jar for a source, method or history question. If a detail is missing, say so. A café using Origami with Wave paper does not confirm the same settings on Kalita.',
    'For scaling a serving, use servingDoseGrams and preserve the ratio. For a hot V60 or Kalita strength test, prefer keeping the dose and adjusting only water. State the new pair as “try X g coffee with Y g water”. On acceptance keep BOTH weights exactly. An equivalent ratio at a different dose is a different brew. Give the pair without listing a saved setting, a pour count or a clock. Use change.control water with the offered grams and servingDoseGrams for an explicitly different dose. The app rescales the pours to the new water total. Never tell them to change only the last pour.',
    'For a requested pour breakdown, give the cumulative grams the scale should show after each pour. When comparing saved methods, name each brewer and its verified shop or technique. Label adaptations. For temperature questions give the saved kettleSetting or temperatureGuidance.setting. Keep both temperatures for a two-stage Switch. Only include publishedRange when asked about the printed card or range. Distinguish the publisher’s range from the app’s recommended single setting. For a question only about temperature, omit all pour weights and times.',
    ...sections,
    ...(taste && pourOver && !unclearDry ? [
      'Answer the brewer’s question first. A reported finish time is an observation. Keep the card’s physical finish cue when changing strength, without repeating it unless asked. For flow-based finishes such as the four-pour Wave, their observed time is never a lift target. If they are changing water, do not instruct them to keep the old lift time.',
      'For a sharp first sip alone, ask how it changed as it cooled. If they already described the finish, use it. Distinguish juicy brightness, persistent sourness and a rough or drying feeling.',
      'When they tell you they liked the cup, let them be the judge. In one sentence, connect the detail they enjoyed to what you would repeat. Skip compliments like “lovely” or “great result” and omit the guide unless they ask about it. Always answer any specific questions.',
      'If they clarified flat as weak flavor without sourness or dryness, that is enough for a small strength test. Do not ask about sweetness again or assume it. Leave room for other causes. Avoid repeating saved settings or restarting the diagnosis.',
    ] : []),
    '</CURATED_COFFEE>',
  ].join('\n');
}
