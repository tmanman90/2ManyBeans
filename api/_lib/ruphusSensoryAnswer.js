// A first report of a dull cup is not enough to pick a grind direction.
// Leave questions, edit requests, prior answers and specific symptoms alone.
export function unclearFlavorOpening({ selectedBrew, userText = '', conversation = [], currentCupReport } = {}) {
  return Boolean(selectedBrew && !currentCupReport && !conversation?.some(turn => turn.role === 'user')
    && /\b(?:flat(?![- ]bottom)|muted|dull|(?:missing|lost|less|lack\w*)\b.*\b(?:bright\w*|acid\w*|flavou?r|clarity|aroma|top notes?))\b/i.test(userText)
    && !/\?|\b(?:not|never|isn['’]t|wasn['’]t|why|how|what|should|want|change|adjust|save|log|try|make|show|recommend|update|grind|clicks?|sweet|sour|bitter|harsh|dry\w*|astringent|sharp|slow|fast|thin|body|full|weak|watery|finish|after ?taste|compare|yesterday|earlier|better|worse)\b/i.test(userText));
}

// A question can span two different records, even several turns into chat.
// Only check a saved setting read alongside the exact, selected cup.
function savedDialCorrection(context, reply, reads) {
  const text = context.userText || '';
  if (!/\b(?:grind|grinder|dial|setting)\b/i.test(text)
    || !/\b(?:(?:saved|current) (?:\w+ ){0,3}recipe|on (?:my|the) recipe|(?:saved|on file) for next time)\b/i.test(text)
    || !/\b(?:what|which|check|confirm|verify)\b/i.test(text)
    || /\b(?:should|suggest|try|change|apply|instead|finer|coarser)\b/i.test(text)) return '';
  const settings = new Set();
  for (const { name, result } of reads) {
    if (!result?.coffeeRef || result.coffeeRef !== context.selectedBrew.coffeeRef || result.ok === false
      || result.preparingNewConfiguration || result.setupMismatch || !result.recentBrews?.some(row => row.selected)) continue;
    const recipe = name === 'read_coffee_evidence' ? result.selectedRecipe : name === 'read_recipe' ? result.recipe : null;
    const value = String(recipe?.grindSize?.setting ?? '').replace(/ clicks?$/i, '');
    if (/^\d+(?:\.\d+)*$/.test(value)) settings.add(value);
  }
  if (settings.size !== 1) return '';
  const [setting] = settings;
  if ((reply.match(/\d+(?:\.\d+)*/g) || []).includes(setting)) return '';
  return ' The current saved recipe shows grind ' + setting + '. Use that setting for the saved card. For the completed cup, only reportedGrind or their report confirms what they used. Label that cup’s plan separately if relevant. Do not repeat previous advice.';
}

// Reuse the existing single response check. Give the model a chance to
// apply the data it read. Never splice a taste or a number into its reply.
export function cupFeedbackCorrection(context, reply, reads) {
  const cup = context?.pourForDay?.cup || context?.selectedBrew;
  const requestedDay = context?.pourForDay?.relativeDay;
  if (['today', 'yesterday'].includes(requestedDay) && /\b(today|yesterday)\b/i.test(context.userText) &&
      (!reply.toLowerCase().includes(requestedDay) || /\b(?:correction|wrong|mistake|incorrect|sorry)\b/i.test(reply))) {
    return ' Answer for ' + requestedDay + ' only. Name that day. This is a separate cup. Skip judgments about any earlier answer.';
  }
  const gap = cup?.liftTap?.afterSettledSec;
  if (Number.isInteger(gap) && /\b(?:lift(?:ed|ing)?|wait(?:ed|ing)?|gap|pull(?:ed)?)\b/i.test(context.userText) &&
      /\b(?:settl\w*|levell?(?:ed|ing) off|stabiliz\w*|flatten\w*|plateau\w*)\b/i.test(reply) &&
      !/\b(?:estimat\w*|about|around|roughly|approx\w*|nearly|close to)\b|[~≈]/i.test(reply)) {
    return ' The saved trace has one reading per second. Say “about ' + gap + ' seconds” from the weight leveling off to the lift tap. Keep the weight alert separate.';
  }
  if (cup?.pours?.length && /\b(?:lift|lifted|pour|pours|poured)\b/i.test(context.userText) &&
      cup.pours.at(-1)?.settledAtSec == null && /\b(?:settled|levell?ed off|stabilized|stopped pouring)\b.{0,24}\b\d+:\d{2}\b/i.test(reply)) {
    return ' The only final pour time available is the scale alert. Never give a time for settling or stopping the kettle. Only report a lift if there is a liftTap.';
  }
  if (cup?.pours?.length && /\b(?:coach (?:my|these|the) pours?|what should I practi[cs]e)\b/i.test(context.userText)) {
    if (!cup.pours.some(p => p.middleFlowGps != null) &&
        (!/\b(?:pace|speed|flow|fast|slow|timing)\b/i.test(reply) ||
         !/\b(?:unknown|unreliable|unclear|missing|uncertain|no|not|cannot|can.t|isn.t|don.t|couldn.t|doesn.t|didn.t)\b/i.test(reply))) {
      return ' Explicitly say the scale readings cannot establish pour speed. Use only pour weights for the feedback. Do not infer how someone poured from a weight alert.';
    }
    const cue = cup.pourPractice;
    if (cue && Number.isInteger(cue.halfwaySec) && Number.isInteger(cue.halfwayG)) {
      const at = Math.floor(cue.halfwaySec / 60) + ':' + String(cue.halfwaySec % 60).padStart(2, '0');
      const direction = cue.pace === 'faster' ? /\b(?:fast\w*|quick\w*|rush\w*)\b/i : /\b(?:slow\w*|gentler|under pace)\b/i;
      if (!direction.test(reply) || !reply.includes(at) || !new RegExp('\\b' + cue.halfwayG + '\\s*(?:g\\b|grams?)', 'i').test(reply)) {
        return ' Explicitly say pour ' + cue.pour + ' ran ' + cue.pace + ' than planned through the middle. Aim for ' + cue.halfwayG + ' g total at ' + at + ' on the brew clock when following the schedule.';
      }
    }
  }
  if (!context?.selectedBrew) return '';
  const correction = savedDialCorrection(context, reply, reads);
  if (correction || context.conversation?.some(turn => turn.role === 'user')) return correction;
  const comparison = reads.flatMap(read => read.result?.recentBrews || []).find(cup => cup?.selected)?.comparison;
  if (unclearFlavorOpening(context)) {
    const { current, earlier } = comparison || {};
    const settings = [current?.dial?.setting, earlier?.dial?.setting];
    const numbers = reply.match(/\d+(?:\.\d+)*/g) || [];
    const missingDials = current?.grinder && current.grinder === earlier?.grinder
      && settings.every(Boolean) && settings[0] !== settings[1] && !settings.every(dial => numbers.includes(dial.split(' ')[0]));
    if (!reply.includes('?') || missingDials || /\b(?:try|go|move|grind|click|step) (?:one (?:click|step) |a little )?(?:finer|coarser)\b/i.test(reply)) {
      return ' The flavor report alone cannot establish grind direction. Give both dial settings from the selected brew comparison if known and compatible, labeling any recipe targets. Ask one short taste question and wait. No recommendation yet.';
    }
  }
  if (comparison?.earlierTasting && /\b(?:better|worse|still)\b/i.test(context.userText)
    && /\b(?:flat|muted|weak|watery|thin|sour|bitter|drying|sweet)\b/i.test(context.userText)
    && !/\b(?:previous|prior|earlier|yesterday|last (?:cup|brew|time)|before)\b|\d\/5/i.test(reply)) {
    return ' Anchor the comparison in one detail from the earlier linked review, preferably a flavor or the rating. Clearly identify it as the previous cup. Keep the follow-up specific to today.';
  }
  return '';
}

// Body with a quiet top or a fading finish is a more specific observation
// than "muted". It supports coaching, not a conclusion about extraction.
export function hasBodyAndFadingFlavor(text = '') {
  if (/\?|\b(?:if|maybe|might|unsure|not sure|no body|little body|lacks? body|without body|no weight)\b/i.test(text)) return false;
  return /\b(?:body|mouthfeel|weight|full[- ]bodied|round|syrupy)\b/i.test(text)
    && /\b(?:(?:no|not much|missing|lost|little|lacks?|short|muted|faint|less|barely any)\s+(?:the |any )?(?:after ?taste|finish|top notes?|brightness|acidity|clarity|aroma)|(?:after ?taste|finish|flavou?r|brightness|acidity|top notes?) (?:was |is |felt )?(?:gone|short|flat|muted|missing|fad(?:es?|ed)|disappears?|drops? off))\b/i.test(text);
}

// This permits a review, never a saved-recipe mutation. Both readiness paths
// must recognize the same answers to the assistant's sensory clarification.
export function answeredSensoryClarifier(userText = '', conversation = []) {
  const previous = [...conversation].reverse().find(message => message?.role === 'assistant'
    && !/^Couldn't reach the AI\. Try again in a sec\.$/.test(message.content || ''))?.content || '';
  if (!/\?/.test(previous) || !/\b(?:thin|sweet|clean|sour|sharp|muted|bitter|harsh|dry|astringent|flat|watery|weak|hollow)\b/i.test(previous)) return false;
  const text = String(userText);
  if (/\?|\b(?:maybe|perhaps|unsure|not sure|can't tell|cannot tell|what if|explain|why|wait|not yet|do not|don't|don’t)\b/i.test(text)) return false;
  // A negated symptom alone is not a diagnosis; a contrasting positive
  // symptom ("not sour, just bitter") still answers the question.
  const positive = text.replace(/\b(?:not|never|wasn['’]t|isn['’]t|didn['’]t taste)\s+(?:(?:really|very|at all|particularly)\s+)*(?:sweet|clean|sour|sharp|muted|bitter|harsh|dry|astringent)\b/gi, '');
  if (/\b(?:sweet|clean|sour|sharp|bitter|harsh|dry|astringent)\b/i.test(positive)) return true;
  // "Muted" can clarify an earlier complaint about dilution. Repeating
  // "muted" alone gives no direction for a change in extraction.
  const complaint = conversation.findLast(message => message?.role === 'user')?.content || '';
  return /\bmuted\b/i.test(positive) && /\b(?:watered down|watery|thin|weak|diluted)\b/i.test(complaint)
    && !/\b(?:not|wasn['’]?t|never) (?:really |too )?(?:watered down|watery|thin|weak|diluted)\b/i.test(complaint);
}
