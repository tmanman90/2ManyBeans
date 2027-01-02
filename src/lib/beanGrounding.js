import { bagGrams, cleanText, factKey, FILL_FIELDS, normalizeComponents } from './beanAutofill.js';
import { drinkingWindow } from './beanDates.js';

const words = value => cleanText(value, 16000).toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text, value) => Boolean(words(value)) && (' ' + words(text) + ' ').includes(' ' + words(value) + ' ');
const domain = hostname => hostname.toLowerCase().replace(/^www\./, '');
const splitNotes = value => cleanText(value, 500).split(/[,/|;]+/).map(words).filter(Boolean);

function safeUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) return null;
    return url;
  } catch {
    return null;
  }
}

function ownerMatches(host, owner) {
  const name = words(owner);
  const key = name.replace(/\b(?:coffee|co|roasters?|roasting|company)\b/g, '').replaceAll(' ', '');
  const site = /^(?:(?:store|shop)\.)?([a-z0-9-]+)\.(?:(?:co|com|org|net)\.[a-z]{2}|[a-z]{2,24})$/.exec(host);
  if (!site) return false;
  const label = site[1].replaceAll('-', '');
  if (key.length < 2) return false;
  // Keep "Coffee" when it is part of the name. Some brands spell out
  // the ampersand on their site. Never match just a host substring.
  const names = new Set([key, name.replaceAll(' ', ''), words(cleanText(owner).replaceAll('&', ' and ')).replaceAll(' ', '')]);
  return [...names].some(value => ['enjoy', 'drink', 'shop', 'the', ''].some(prefix =>
    ['', 'coffee', 'coffeeroasters', 'roasters', 'coffeeco', 'roasting'].some(suffix => label === prefix + value + suffix)));
}

// Gemini can cite an opaque Google redirect. Use the provider's host metadata
// and linked support spans. Never request or expose a URL supplied only by the model.
function supportedPages(candidate, metadata, owners) {
  const url = safeUrl(candidate);
  if (!url || url.pathname === '/') return [];
  const host = domain(url.hostname);
  if (/\b(?:reddit|facebook|instagram|tiktok|youtube|pinterest|amazon|google|medium|x|twitter)\./i.test(host)) return [];
  const chunks = metadata?.groundingChunks;
  const supports = metadata?.groundingSupports;
  if (!Array.isArray(chunks) || !Array.isArray(supports)) return [];
  const path = url.pathname.replace(/\/$/, '');
  const pages = [];
  for (const [index, chunk] of chunks.entries()) {
    const web = chunk?.web;
    const link = safeUrl(web?.uri);
    if (!link) continue;
    const redirected = link.hostname === 'vertexaisearch.cloud.google.com' && link.pathname.startsWith('/grounding-api-redirect/');
    if (redirected) {
      if (web.domain) {
        if (domain(cleanText(web.domain)) !== host) continue;
      } else {
        // Some titles contain the hostname. Otherwise require the owner
        // whose name matches the host. A different domain always wins.
        const domains = cleanText(web.title).match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi) || [];
        if (domains.length ? domains.some(token => domain(token) !== host)
          : !owners.some(owner => ownerMatches(host, owner) && contains(web.title, owner))) continue;
      }
    } else if (domain(link.hostname) !== host || link.pathname.replace(/\/$/, '') !== path) continue;
    // The installed legacy SDK also declares a string segment and
    // groundingChunckIndices. Handle those and current wire metadata.
    const spans = supports.filter(s => {
      const ids = s?.groundingChunkIndices ?? s?.groundingChunckIndices;
      return Array.isArray(ids) && ids.includes(index);
    }).map(s => cleanText(s.segment?.text ?? s.segment, 12000)).filter(Boolean);
    if (spans.length) pages.push({ host, path, link: link.href, text: spans.join(' '), redirected });
  }
  return pages;
}

function fieldParts(text) {
  return cleanText(text, 500).split(/\s*(?:[+,/&]|\band\b)\s*/i).filter(Boolean);
}

function compatible(field, a, b, allowPartial) {
  const split = text => [...new Set(fieldParts(text).map(v => factKey(field, v)).filter(Boolean))];
  const left = split(a), right = split(b);
  if (!left.length || !right.length) return false;
  // A common variety alone cannot prove that a single coffee is a blend.
  if (left.length !== right.length && !allowPartial) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  const unmatched = new Set(longer);
  for (const part of shorter) {
    const matches = unmatched.has(part) ? [part] : [...unmatched].filter(v => contains(v, part) || contains(part, v));
    if (matches.length !== 1) return false;
    unmatched.delete(matches[0]);
  }
  return true;
}

function matchesBag(bean, result, page) {
  const { text } = page;
  if (!words(bean.name) || words(bean.name) !== words(result.name) || !contains(text, result.name)) return false;
  const owners = [result.brand, result.roaster].filter(v => v && ownerMatches(page.host, v));
  if (!owners.length) return false;
  const knownOwner = [bean.brand, bean.roaster].filter(Boolean);
  if (knownOwner.length && !knownOwner.some(owner =>
    [result.brand, result.roaster].some(v => words(v) === words(owner))
      && (ownerMatches(page.host, owner) || contains(text, owner)))) return false;
  for (const key of ['brand', 'roaster', 'edition']) {
    if (!bean[key] || !result[key] || words(bean[key]) === words(result[key])) continue;
    // Older cards only had a roaster field. An exact match to the
    // opposite role is acceptable when that is the sole known identity.
    const other = key === 'roaster' ? 'brand' : 'roaster';
    if (key === 'edition' || bean[other] || words(bean[key]) !== words(result[other])) return false;
  }

  const notes = bean.bagNotes === '(not logged)' ? [] : splitNotes(bean.bagNotes);
  const listingNotes = splitNotes(result.bagNotes);
  const common = notes.filter(note => listingNotes.includes(note) && contains(text, note));
  if (notes.length && listingNotes.length && !common.length) return false;
  let corroborated = common.length > 0;
  const labels = normalizeComponents(bean.components);
  const listed = normalizeComponents(result.components);
  const variants = ['origin', 'variety', 'farm', 'process'];
  const sameBlend = labels.length > 1 && labels.length === listed.length && common.length >= 2;
  // A bag can have one flat string while the listing supplies only lot
  // records, or vice versa. Compare both representations where available.
  const parts = (record, lots, key) => {
    const flat = cleanText(record[key], 500);
    const panel = lots.map(lot => lot[key]).filter(Boolean).join(' + ');
    return [...new Set([flat, panel].filter(Boolean))];
  };
  for (const key of variants) {
    // An older card can hold only one process. Accept a matching one
    // from a blend with two matching notes, never an unrelated method.
    const allowPartial = sameBlend || (key === 'process' && listed.length > 1 && common.length >= 2);
    const expected = parts(bean, labels, key);
    const offered = parts(result, listed, key);
    for (const a of expected) {
      for (const b of offered) {
        if (!compatible(key, a, b, allowPartial)) return false;
        if (fieldParts(b).every(part => contains(text, part))) corroborated = true;
      }
    }
  }
  // An unsigned edition must also match the tasting fingerprint and lots.
  if (bean.edition && !contains(text, bean.edition) && !(common.length >= 2 && labels.length > 1 &&
      labels.every(lot => (lot.farm && contains(text, lot.farm)) || (lot.variety && contains(text, lot.variety))))) return false;
  if (!knownOwner.length) return common.length >= 2;
  if (corroborated) return true;
  // A manual name/roaster entry has no bag evidence to corroborate.
  return !notes.length && !variants.some(k => bean[k]) && !labels.length && !page.redirected && contains(page.path, bean.name);
}

export function groundedBeanResearch(bean, result, metadata) {
  const owners = [result?.brand, result?.roaster].filter(Boolean);
  const page = supportedPages(result?.productUrl, metadata, owners).find(p => matchesBag(bean, result, p));
  if (!page) return null;
  const supported = value => contains(page.text, value);
  const facts = { webEvidence: { sourceUrl: page.link, host: page.host } };
  for (const key of FILL_FIELDS) {
    if (['components', 'drinkingWindow', 'bagSize', 'redditNotes'].includes(key)) continue;
    const value = cleanText(result[key], 500);
    if (value && supported(value)) facts[key] = value;
  }
  const sizes = Array.isArray(result.packSizesGrams) ? result.packSizesGrams : [];
  const grams = sizes.length === 1 ? bagGrams(sizes[0]) : null;
  if (grams) {
    // A recipe can cite doses and water weights on the very same page.
    // Keep all package sizes, including small sample packs.
    const packageText = page.text.replace(/"brewingRec"\s*:\s*"(?:[^"\\]|\\.)*"/gi, ' ')
      .replace(/\b(?:dose(?: of)?|brew with|use|pour)\s*:?\s*\d+(?:\.\d+)?\s*(?:g|grams?)\b/gi, ' ');
    const weights = [...packageText.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:g|grams?)\b/gi)];
    const pack = /packSizesGrams["\s:]*\[\s*(\d+(?:\.\d+)?)(?![.0-9])(\s*,\s*\d)?/i.exec(packageText);
    if (!pack?.[2] && weights.every(match => Number(match[1]) === grams)
      && (Number(pack?.[1]) === grams || weights.length)) facts.bagSize = grams;
  }
  const components = normalizeComponents(result.components).map(lot =>
    Object.fromEntries(Object.entries(lot).filter(([, value]) => supported(value))))
    .filter(lot => lot.farm || lot.variety || lot.producer);
  if (components.length > 1) facts.components = components;

  const window = drinkingWindow(result.drinkingWindow);
  const guidance = result.guidanceUrl ? supportedPages(result.guidanceUrl, metadata, owners)
    .find(p => p.host === page.host && contains(p.text, result.drinkingWindow)) : page;
  if (window && guidance && contains(guidance.text, result.drinkingWindow)) {
    facts.drinkingWindow = window;
    if (guidance.link !== page.link) facts.webEvidence.guidanceUrl = guidance.link;
  }
  return Object.keys(facts).length > 1 ? facts : null;
}
