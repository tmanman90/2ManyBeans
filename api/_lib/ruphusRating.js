// Only a rating prompt accepts a bare number. Keep doses, grind settings,
// ratios, dates and out-of-range scores out of the user's tasting record.
const words = ['one', 'two', 'three', 'four', 'five'];
const score = '(?:[1-5]|' + words.join('|') + ')(?:[.,]5|[.,]0|\\s*½|\\s+and a half)?';
const units = '(?:\\/\\s*5|out of (?:5|five)|stars?|beans?)';
const boundary = '(?<![\\w.,:/+-])';
const tail = '(?![\\w/:½]|[.,]\\d)';
const explicit = new RegExp(boundary + '(' + score + ')\\s*' + units + tail, 'i');
const named = new RegExp('\\b(?:rating|rate (?:this|it)|give (?:this|it) (?:a )?)\\s*[:=]?\\s*(' + score + ')' + tail + '(?!\\s*(?:/|out of|g\\b|grams?\\b|seconds?\\b|minutes?\\b))', 'i');
const bare = new RegExp('^(' + score + ')\\s*[.!]?$', 'i');

export function ratingIn(text, asking = false) {
  const match = text.match(explicit) || text.match(named) || (asking && text.match(bare));
  if (!match) return null;
  const raw = match[1].toLowerCase().replace(/\s*(?:½|and a half)/, '.5').replace(',', '.')
    .replace(/^[a-z]+/, word => String(words.indexOf(word) + 1));
  const value = Number(raw);
  if (!(value >= 1 && value <= 5)) return null;
  return { value, token: match[0], index: match.index };
}

// A complete score following a cup letter or brewer can be dictated as
// "gets a four and a half". Never interpret part of a sentence as a bare score.
export function spokenScore(text) {
  const raw = text.replace(/^(?:(?:i['’]d |i would |i )?(?:give|rate) (?:it|this(?: one)?) |(?:is|was|gets|got|deserves) )?(?:a )?/i, '')
    .replace(/[!.]$/, '').trim();
  const rating = ratingIn(raw, true);
  return rating && rating.token === raw ? { value: rating.value, token: text, index: 0 } : null;
}

// After the receipt, require a direct correction. A bare score is only
// meaningful while the tasting itself is asking for a score.
export function cupRating(text, correcting = false) {
  const line = text.trim().replace(/^(?:(?:can|could|would) (?:u|you) |please |actually[, ]+)+/i, '')
    .replace(/(?: (?:please|instead))?[!.]?$/i, '');
  const match = line.match(/^(?:(rate|give|set|make|change|score|update|correct) )?(?:the )?(?:rating for )?(?:cup )?([A-F])(?:['’]s)?(?: (?:rating|score))?(?: to| is| gets)?[ :]+(?:a )?(.+)$/i);
  if (!match || (correcting && !match[1])) return null;
  const score = ratingIn(match[3], true);
  return score?.token === match[3] ? { label: match[2].toUpperCase(), value: score.value } : null;
}
