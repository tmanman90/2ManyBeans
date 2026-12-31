// Explicit corrections and unambiguous first-hand reports have different
// scopes. In particular a question about tomorrow must never edit history.
const notAnEdit = /\b(?:don't|dont|do not|didn't|did not|wasn't|was not|isn't|is not|wasnt|haven'?t|have not|hasn'?t|has not|not yet|not sure|unsure|never|without|before you|if|whether|should|might|maybe|suppose|example|hypothetical|tomorrow|next (?:time|cup|brew)|plan to|going to|try|would i|could i|(?:how|what|why|where|when|which|did|do|has|have|will) (?:do |can |would |could |did )?(?:i|we|you|u|it|that|this)|can (?:i|we)|instead of (?:saving|logging))\b/i;
const measurement = /^\s*(?:g(?:rams?)?\b|(?:a\.?m|p\.?m|hours?|clicks?|c|f|degrees?)\b|°|seconds?\b|s\b|\/\s*\d|out of|stars?\b|beans?\b|ml\b|pours?\b|minutes?\b|%|[.:]\d)/i;
const control = /\b(?:grind(?:er)?(?: (?:size|setting|used))?|ground(?: it)?|ode(?: gen ?2)?(?: (?:on )?setting)?)(?: (?:was|at|of|is|to|on|as|should be|from \d+(?:\.\d+)? to))?\s*[:=]?\s*$/i;
const after = /^\s+(?:(?:(?:was|is) (?:the |my )?)?(?:grind|grinder)(?: size| setting)?\b|(?:on|for) (?:the |my )?(?:fellow )?(?:ode|grinder|grind)\b)/i;
const reported = /\b(?:used|went with|dialed in|brew+ed (?:it )?(?:at|on)|ended up (?:using|at|on))(?: an?)?\s*$/i;
const planned = /\b(?:should|might|maybe|would|could|try|tomorrow|next time|will|plan|want|didn['’]?t|did not|wasn['’]?t|isn['’]?t|not|never|instead of)\b/i;

export function reportedGrind(raw, correcting = false) {
  const text = raw.replace(/’/g, "'").replace(/(\d),(?=\d)/g, '$1.').replace(/\s+/g, ' ');
  if (/\b(?:not sure|unsure|possibly|either|maybe|or|hypothetical|if|wasn'?t|isn'?t|didn'?t|did not|haven'?t|have not|not yet)\b/i.test(text)
    || /[.!?]\s*(?:no|wait|correction|actually)[, ]/i.test(text) && /\d.*\d/.test(text)) return null;
  const labels = new Set();
  for (const hit of text.matchAll(/(?<![+\d.:/-])\b\d+(?:\.\d+){0,2}\b/g)) {
    const value = hit[0];
    const left = text.slice(0, hit.index);
    const right = text.slice(hit.index + value.length);
    if (measurement.test(right) || /\b(?:gen|jar|ode gen|from|rating|at a ratio of)\s*#?$/i.test(left)) continue;
    if (/\bfrom \d+(?:\.\d+)? to\s*$/i.test(left) && !/\bgrind/i.test(left)) continue;
    const directed = correcting && /\b(?:grind(?:er)?|ode)\b[^.!?]*\b(?:to|as|was|is)\s*$/i.test(left)
      && !/\b(?:water|dose|rating|temp|poured|time|lift|jar|ratio|note|score|weight|finish)\s+(?:to|as|is|was)\s*$/i.test(left);
    if (!directed && !control.test(left) && !after.test(right)
      && !(reported.test(left) && (value.includes('.') || /^\s+instead of\b/i.test(right)))) continue;
    const clause = left.replace(/\b(?:(?:could|would|will) (?:you|u)|i want (?:you )?to)\b/gi, '').split(/[.!?\n](?!\d)/).at(-1);
    if (planned.test(clause)) continue;
    labels.add(value);
  }
  return labels.size === 1 ? [...labels][0] : null;
}

const instruction = /(?:^|[.!?,]\s*|\b\d+(?:\.\d+)? (?=log (?:that|it)\b)|\b(?:can|could|would|will) (?:you|u) |(?:^|\s)(?:please|pls|plz|and|so) |^i(?:'d like| want) (?:you )?to )(?:please |just )*(log|record|save|update|change|correct|edit|fix|set|add|put|note|mark|write down)\b/i;
const logTarget = /\b(?:(?:brew|coffee|cup|grind) )?(?:log|journal|history|record|entry)\b/i;
const review = /\b(?:review|tasting|rating|rate|stars?|out of (?:5|five)|flavou?r|sweet(?:ness)?|sour|bitter|flat|acidity|aroma|finish|chocolate|aftertaste|tasted?|notes)\b|\/\s*5\b/i;
const past = /\b(?:used|grind was|ground|bre[w]+(?:ed|ing)|went with|actual(?:ly)?|ended up)\b/i;

// Only an affirmative, first-hand report in a single cup conversation may
// supplement a log without an explicit edit. No model text is parsed here.
const uncertainReport = /\b(?:no need|skip|ignore|forget|stop|instead of|wrong|mistake|kidding|thought|think|guess|believe|probably|about|around|possibly|roughly|seems|apparently|perhaps|supposed|remember|reckon|quote|said|pretend|imagine|should|could|would|will|can|or|wait)\b/;
const otherContext = /\b(?:he|she|they|his|her|their|we|friend|barista|another|other|yesterday|earlier|last|before|previous|prior|first|second|third|jar|ago|next|switching|usually|normally)\b/;
const otherAction = /\b(?:review|rating|beans?|tasting|log|save|record|change|update|edit|cancel|undo|delete|plan|default|called for)\b/;
const dialNames = [
  [/\bode\b/, 'fellow-ode-gen2'], [/\bcomandante\b/, 'comandante-c40'],
  [/\bjx[- ]?pro\b/, '1zpresso-jx-pro'], [/\bencore\b/, 'baratza-encore-esp'],
  [/\bvirtuoso\b/, 'baratza-virtuoso-plus'],
];

function parseDialClause(clause) {
  const text = clause.replace(/^(?:(?:yeah|ya|yes|actually|also|fyi|btw|this time|for this (?:one|brew|cup)) )+/, '')
    .replace(/ (?:for (?:this|that) (?:brew|cup|one)|per (?:the |your )?(?:recipe(?: rec)?|rec)|as (?:suggested|recommended))$/, '');
  const pastAction = text.match(/^(?:(?:my |the )?grind(?: size| setting)? (?:was|used was)|(?:i )?(?:actually |really )?(?:used|ground(?: it)? (?:on|at))|i (?:went with|ended up (?:using|at|on)|(?:set|had) (?:my |the )?(?:grinder|ode|grind) (?:at|on|to))) /);
  if (!pastAction) return null;
  const value = text.slice(pastAction[0].length).match(/^(?:an? )?(?:(?:grind(?: of)?|setting|ode) )?(\d{1,3}(?:\.\d+){0,2})(?: (clicks?))?(?: on (?:my |the )?(?:fellow )?(?:ode(?: gen ?2)?|grinder|comandante(?: c40)?|jx[- ]?pro|encore(?: esp)?|virtuoso\+?))?$/);
  if (!value) return null;
  const [, grind, clicks] = value;
  const grinder = dialNames.find(([pattern]) => pattern.test(text))?.[1] || null;
  if (!grinder && !clicks && !/\b(?:grind|ground|grinder|setting)\b/.test(text) && !grind.includes('.')) return null;
  return { grind, grinder, clicks: Boolean(clicks) };
}

export function cupGrindReport(raw, cup = null) {
  const text = String(raw || '').trim().toLowerCase().replace(/’/g, "'")
    .replace(/(\d),(?=\d)/g, '$1.').replace(/\s+/g, ' ');
  if (!text || /[?"“”\x60]/.test(text) || [notAnEdit, instruction, uncertainReport, otherContext, otherAction].some(rule => rule.test(text))) return null;
  // Count only possible dial readings. A matching brewer, dose or reported
  // time is common in tasting feedback. Keep any second dial ambiguous.
  let readings = text.replace(/\b(?:gen ?2|c40)\b/g, '');
  if (cup?.brewer) {
    const brewer = cup.brewer.toLowerCase();
    readings = readings.replace(/\b(?:v60|sd-?1|155|185)\b/g, name => brewer.includes(name.replace('-', '')) ? '' : name)
      .replace(/\b(?:at|in|by|after|took) \d{1,2}:[0-5]\d\b/g, '')
      .replace(/\b(\d+(?:\.\d+)?)\s*g(?:rams?)?\b/g, (label, grams) => Number(grams) === cup.doseGrams ? '' : label);
  }
  if (readings.match(/\d+(?:\.\d+)*/g)?.length !== 1) return null;
  const clauses = text.split(/[.!;,](?!\d)|\s+(?:and|but|so)\s+/).map(s => s.trim()).filter(Boolean);
  const report = clauses.map(parseDialClause).find(Boolean);
  if (!report) return null;
  if (clauses.some(clause => /\b(?:recipe|suggested|recommended)\b/.test(clause) && !parseDialClause(clause))) return null;
  return { ...report, standalone: clauses.length === 1 };
}

// Only the grind from one specific cup transfers. Leave comparisons,
// explicit values and multi-parameter changes to the recipe conversation.
export function requestsLoggedGrind(raw, correctedGrind = false) {
  const text = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^(?:(?:can|could|would|will) (?:you|u) )?(?:(?:yes|yeah|ya|ok|okay|please|also)[, ]+)*/, '')
    .replace(/[?.!, ]*(?:keep|leave) (?:the rest|everything else) (?:unchanged|the same|as is)[.! ]*$/, '')
    .replace(/(?: for (?:this |the |my )?(?:kalita|wave|v60|switch|sd1|chemex|aeropress|french press)(?: (?:155|185))?)?(?: too| as well| please)?[.!? ]*$/, '');
  const request = text.replace(/\b(?:that|this|the same|the logged|the recorded|the actual) (?:grind(?: size| setting)?|setting)\b/, 'that grind')
    .replace(/\b(?:my |the |this )?(?:saved )?(?:(?:kalita|wave|v60|switch|sd1|chemex|aeropress|french press) )?recipe\b/, 'recipe');
  // "The recipe too" is unambiguous only immediately after the server
  // confirmed a grind write. A history lookup alone cannot imply this.
  if (correctedGrind && /^(?:and )?(?:(?:update|change|edit) recipe|(?:save|apply|add|copy) (?:it|that|this) (?:to|in|into) recipe|(?:make|set) (?:this|that|it) (?:as )?recipe|recipe)$/.test(request)) return true;
  return /^(?:(?:make|use|set|save|apply|put|add|copy) that grind (?:as |to |on |for |in |into )?recipe|(?:update|change|set) recipe (?:to use|with|to) that grind)$/.test(request);
}

export function grindRequest(raw, previous = '') {
  const text = String(raw || '').trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ')
    .replace(/\b(?:(?:don'?t|do not) (?:touch|update|change|edit)|without (?:changing|updating|editing)|not) (?:my |the )?(?:saved )?recipe\b/g, '')
    .replace(/\b(?:keep|leave) (?:my |the )?(?:saved )?recipe (?:alone|unchanged|as (?:it )?is|the same)\b/g, '');
  if (!text || notAnEdit.test(text) || /["“”\x60]|\b(?:or|default|profile|next|suggest|recommend|compare|undo|hypothetically|pretend|quote|cancel|ignore|would be|might be|decide|deciding|thinking|considering)\b/i.test(text)) return null;
  const command = text.match(instruction);
  if (!command) return null;
  // Two destinations always require an explicit choice in the editor.
  // A mention of a recipe alone is not a request to change a past brew.
  if (/\brecipe\b/.test(text)) {
    if (!logTarget.test(text) || !/\b(?:and|also|both|too)\b|&/.test(text) || /\b(?:only|not|except|unchanged|same|instead)\b/.test(text)
      || !/\b(?:grind|grinder|ground|ode)\b/.test(text) && !past.test(text)) return null;
    const grind = reportedGrind(text, true);
    return grind ? { grind, alsoRecipe: true } : null;
  }
  if (/\b(?:water|dose|temperature|timer|duration|time|lift|lifted|pour|bean|rating)\b/i.test(text.slice(command.index))
    && !/\b(?:grind|grinder|ode|ground)\b/i.test(text.slice(command.index))) return null;
  const hasLog = logTarget.test(text) || /^(?:log|record|write down)$/.test(command[1]);
  if (review.test(text) && !/\b(?:correct|edit|change|update|fix) (?:it |that |this )?(?:in )?(?:my |the |this )?(?:brew log|log|grind)\b/i.test(text)) return null;
  if (previous && /^(?:(?:can|could|would|will) (?:you|u) )?(?:please )?(?:log|record|save|update|add|put) (?:that|it|this|the grind)(?: (?:in|on|to) (?:the |my )?(?:brew )?(?:log|journal))?(?: please)?[.?! ]*$/.test(text)
    && !/[?]|\b(?:plan|recipe|default|suggest|think|maybe|or|probably|jar|rating)\b/i.test(previous)
    && !notAnEdit.test(previous) && !review.test(previous) && past.test(previous) && reportedGrind(previous)) {
    return { grind: reportedGrind(previous) };
  }
  const pastBrew = /\b(?:this|that|last|latest|previous|today's|yesterday's) (?:brew|cup|one)\b/.test(text);
  if (!hasLog && !pastBrew && !past.test(text) && !/\b(?:last|latest|today|yesterday)\b.*\b(?:cup|brew)\b/.test(text)) return null;
  const grind = reportedGrind(text, true)
    || text.match(/^(?:(?:can|could|would) (?:you|u) )?(?:log|record) (\d+\.\d+)(?: (?:for|on) (?:that|this) (?:brew|cup))?[.?! ]*$/)?.[1];
  if (!grind && !/\b(?:grind|grinder|ode|ground)\b/.test(text)) return null;
  if (/\b(?:change|update|edit|save|add|put|set|correct|fix|mark|note)\b/.test(command[1])
    && !/\b(?:log|journal|record|entry|grind|brew|cup|history|it|that|this)\b/.test(text.slice(command.index))) return null;
  return { grind: grind || null };
}

// Failing to identify a setting is never permission to save the same text
// as a tasting. Mixed messages still support a review and a grind together.
export function isGrindOnly(raw) {
  const text = String(raw || '').trim();
  if (/\b(?:grind|grinder|ode|ground|clicks?|finer|coarser)\b/i.test(text) || reportedGrind(text)) {
    if (/\b(?:or|if|unsure|wasn['’]?t|maybe|hypothetical|not sure|don['’]?t|didn['’]?t|should|recommend|recipe)\b/i.test(text)
      && !/\b(?:review|tasting|rating)\b/i.test(text)) return true;
    return !review.test(text) && !/\b(?:clean|juicy|bright|thin|round|delicate|dry|floral|cocoa|smooth|nice|delicious|fruity|sharp|rich|muted|balanced|good|bad|great|light|full)\b/i.test(text);
  }
  return false;
}

// Updates are field-specific. A general comment about flavor is never a
// command to overwrite a review. Keep the user's original words and case.
export function reviewCorrection(raw) {
  const text = raw.trim().replace(/^(?:(?:can|could|would|will) (?:u|you) |please |pls |actually[, ]+)+/i, '');
  if (!text || text.length > 2400 || notAnEdit.test(text) || /\b(?:recipe|grind|undo|cancel)\b/i.test(text)) return null;
  const target = '(?:(?:my|the|this|that|its|last|latest|brew|cup|review|tasting|today[’\\x27]s|yesterday[’\\x27]s) +)*';
  const forCup = '(?: for ' + target + '(?:one|cup|brew|review))?';
  const rate = text.match(new RegExp('^(?:update|correct|change|edit|make|fix|set|adjust|bump) +' + target +
    '(?:rating|score|stars?|review)' + forCup + ' (?:to |as |to a )?([1-5](?:\\.5)?)(?:\\s*(?:\\/\\s*5|out of (?:five|5)|stars?|beans?))?'
    + forCup + '(?: please)?[.?! ]*$', 'i'));
  if (rate && Number(rate[1]) <= 5) return { field: 'rating', value: Number(rate[1]) };
  const replace = text.match(new RegExp('^(?:update|correct|change|edit|replace|set) +' + target +
    '(notes?|aroma|first sip|acidity|sweetness|body|aftertaste|finish)\\s*(?:to |with |: *)(.+)$', 'i'));
  const add = text.match(new RegExp('^(?:add|append) (.+?) to ' + target + '(?:review|tasting|notes?)\\s*(?:please)?[.?! ]*$', 'i'))
    || text.match(new RegExp('^(?:add|append) to ' + target + '(?:review|tasting|notes?)\\s*[:,-]\\s*(.+)$', 'i'));
  if (!replace && !add) return null;
  const field = add ? 'notes' : replace[1].toLowerCase().replace(/^note$/, 'notes').replace('first sip', 'firstSip').replace('aftertaste', 'finish');
  const value = (add ? add[1] : replace[2]).trim().replace(/^["“](.+)["”]$/, '$1');
  return value && !/\b(?:and (?:set|update|add|change|also)|rating|recipe)\b/i.test(value)
    ? { field, value, append: Boolean(add) } : null;
}
