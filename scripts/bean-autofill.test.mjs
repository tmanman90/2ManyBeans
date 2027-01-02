import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { bagGrams, enrichmentPatch, normalizeScan } from '../src/lib/beanAutofill.js';
import { drinkingWindow, readRoastDate } from '../src/lib/beanDates.js';
import { groundedBeanResearch } from '../src/lib/beanGrounding.js';
import { classifyFamilyFallback } from '../src/lib/beanFields.js';
import { canApplyBackgroundUpdate } from '../src/lib/sourceInsights.js';
import { scanImageParts } from '../src/lib/scanImages.js';
import { label, listing, providerResponse } from './bean-autofill-fixture.mjs';

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/lib/beanBuilder.js';
    export * from './src/lib/recommendations.js';
    export * from './src/lib/peakStatus.js';
  `, resolveDir: process.cwd() },
  format: 'esm', bundle: true, write: false, loader: { '.js': 'jsx' },
});
const { buildNewBeanData, getRecommendations, getPeakStatus, effectivePeakEnd } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const today = '2027-01-01';
const scan = normalizeScan(label, today, 2);
const research = (result = listing, metadata = providerResponse(result).groundingMetadata, bean = scan) =>
  groundedBeanResearch(bean, result, metadata);

test('date review uses local rollover, both orders and confidence', () => {
  const read = (raw, confidence = 'high', label = 'R/D:') => readRoastDate({ raw, label, confidence, photoIndex: 0 }, today, 2);
  assert.equal(scan.roastDate, '');
  assert.deepEqual(scan.scanEvidence.date.choices, ['2026-12-16']);
  assert.equal(scan.scanEvidence.frontPhotoIndex, 1);
  assert.equal(read('JUN 05 2026', 'high', 'Roast Date').roastDate, '2026-06-05');
  assert.equal(read('17 Feb 2026', 'high', 'R.D.').roastDate, '2026-02-17');
  assert.equal(read('2026-12-16').roastDate, '2026-12-16');
  assert.equal(read('2026-12-16', 'low').roastDate, '');
  assert.deepEqual(read('Feb 17').dateEvidence.choices, ['2026-02-17']);
  assert.deepEqual(read('02/03/2026').dateEvidence.choices, ['2026-02-03', '2026-03-02']);
  assert.deepEqual(read('16.12', 'high', 'RD').dateEvidence.choices, ['2026-12-16']);
  assert.equal(read('12/16/26').roastDate, '2026-12-16');
  assert.equal(read('2024-02-29').roastDate, '2024-02-29');
});

test('negative evidence cannot date a bag or select a derived view', () => {
  for (const label of ['Best by', 'Harvest', 'Lot', 'BB', 'Roasted by', 'Expiry', 'R/D Best Before', 'Holiday Edition', '']) {
    assert.equal(readRoastDate({ label, raw: '12.16', photoIndex: 0 }, today, 1).dateEvidence, null);
  }
  for (const raw of ['2026-02-29', '2027-01-02', '31/04/2026', '2026', '00.00', '12.?6', 'Jan 78', '']) {
    const result = readRoastDate({ label: 'RD', raw, photoIndex: 0, confidence: 'high' }, today, 1);
    assert.equal(result.roastDate, '');
    assert.equal(result.dateEvidence?.choices?.length || 0, 0);
  }
  const bad = normalizeScan({ roastDate: '2026-12-16', frontPhotoIndex: 3, roastDateEvidence: { ...label.roastDateEvidence, photoIndex: 3 } }, today, 2);
  assert.equal(bad.roastDate, '');
  assert.deepEqual(bad.scanEvidence, { frontPhotoIndex: 0 });
});

test('unknowns stay empty on save and carry no invented bonus, legacy values survive', () => {
  const unknown = buildNewBeanData(scan);
  assert.equal(unknown.process, '');
  assert.equal(unknown.bagSize, null);
  assert.equal(unknown.roastLevel, undefined);
  for (const value of [0, -10, '100g', [], Infinity, '12 bags', true, '1e3', null]) assert.equal(bagGrams(value), null);
  const legacy = buildNewBeanData({ ...scan, process: 'Washed', bagSize: '100' });
  const patch = enrichmentPatch(legacy, research());
  assert.equal(patch.process, undefined);
  assert.equal(patch.bagSize, undefined);
  const score = bean => getRecommendations([bean])[0].score;
  assert.equal(score(legacy) - score({ ...legacy, bagSize: null }), 15);
  assert.equal(score(unknown), score({ ...unknown, bagSize: 250 }));
});

test('grounded blend keeps both lots paired, separates brand, routes grind and timing', () => {
  const fact = research();
  assert.ok(fact);
  const bean = buildNewBeanData({ ...scan, ...enrichmentPatch(scan, fact) });
  assert.equal(bean.roaster, 'Dayglow');
  assert.equal(bean.brand, 'AMO');
  assert.equal(bean.bagSize, 250);
  assert.equal(bean.components[0].variety, 'Castillo');
  assert.equal(bean.components[1].process, 'Honey');
  assert.equal(bean.components[1].variety, 'Red Bourbon');
  assert.ok(!('share' in bean.components[1]));
  assert.equal(bean.variety, 'Castillo + Red Bourbon');
  assert.equal(classifyFamilyFallback(bean), 'processed-clarity');
  assert.equal(bean.peakStart, 21);
  assert.equal(bean.peakEnd, 42);
  assert.equal(bean.webEvidence.guidanceUrl, listing.guidanceUrl);
  assert.equal(getPeakStatus({ ...bean, roastDate: '2026-12-16', frozenAt: null, frozenDays: 0 }).phase !== 'unknown', true);
  assert.equal(effectivePeakEnd({ ...bean, shelfLifeOverride: 55 }), 55);
  assert.equal(buildNewBeanData({ ...scan, ...enrichmentPatch(scan, fact), drinkingWindow: '4-8 weeks' }).peakStart, 28);
  for (const value of ['best by 3-6 weeks', '3 months', '7-7 days', '60-10 days', '3 to 5', '10-600 weeks']) assert.equal(drinkingWindow(value), null);
  assert.deepEqual(drinkingWindow('3–6 weeks'), { start: 21, end: 42 });
});

test('reject wrong product, other edition, ungrounded URLs, incompatible notes and community claims', () => {
  assert.equal(research(listing, {}), null);
  assert.equal(research(listing, { groundingChunks: [{ web: { uri: listing.productUrl } }] }), null);
  for (const change of [{ name: 'Fillmore' }, { origin: 'Brazil' }, { roaster: 'Unrelated' }, { bagNotes: 'Stone fruit and lilac' },
    { productUrl: 'https://reddit.com/r/coffee' }, { productUrl: 'javascript:alert(1)' }, { productUrl: 'https://enjoyamo.com.evil.org/shop/fruit-cake' }]) {
    assert.equal(research({ ...listing, ...change }), null, JSON.stringify(change));
  }
  assert.equal(research(listing, undefined, { ...scan, edition: 'Holiday 2025' }), null);
  const extra = research({ ...listing, roastDate: '2026-09-01', redditNotes: 'Guava', packSizesGrams: [100, 250] });
  assert.equal(extra.bagSize, undefined);
  assert.equal(extra.roastDate, undefined);
  assert.equal(extra.redditNotes, undefined);
  assert.equal(research({ ...listing, region: 'Bogotá' }, providerResponse().groundingMetadata).region, undefined);
  assert.equal(research({ ...listing, guidanceUrl: 'https://othersite.com/faq' }).drinkingWindow, undefined);
});

test('provider redirects require matching host, origin can corroborate with no notes', () => {
  const { groundingMetadata } = providerResponse();
  const redirect = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/fixture';
  groundingMetadata.groundingChunks[0].web = { uri: redirect, title: 'enjoyamo.com' };
  assert.equal(research(listing, groundingMetadata, { ...scan, bagNotes: '' }).webEvidence.sourceUrl, redirect);
  groundingMetadata.groundingChunks[0].web.title = 'reddit.com';
  assert.equal(research(listing, groundingMetadata), null);
});

test('bag, manual edits, clears and switched coffee win over web research', () => {
  const current = { ...scan, origin: 'Manually edited', roastDate: '2026-12-15', bagSize: 300, clearedFields: ['process', 'region'] };
  const updates = enrichmentPatch(current, { ...research(), roastDate: '2025-01-01' }, { requested: scan });
  assert.equal(updates.origin, undefined);
  assert.equal(updates.process, undefined);
  assert.equal(updates.region, undefined);
  assert.equal(updates.roastDate, undefined);
  assert.equal(updates.bagSize, undefined);
  assert.equal(updates.variety, 'Castillo + Red Bourbon');
  assert.deepEqual(enrichmentPatch({ ...current, name: 'Other' }, research(), { requested: scan }), {});
  assert.deepEqual(enrichmentPatch(current, { process: 'Natural' }), {});
});

test('original photo order is stable and oversized payloads fail before charging', async () => {
  const parts = await scanImageParts([{ base64: 'back' }, { base64: 'front' }]);
  assert.equal(parts[1].image_url.detail, 'high');
  assert.ok(parts[3].image_url.url.endsWith('front'));
  await assert.rejects(scanImageParts([{ base64: 'A'.repeat(4200000) }]), /too large/);
});

test('two Google redirects on the same site stay tied to different facts in either order', () => {
  const base = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/';
  for (const first of [0, 1]) {
    const metadata = { groundingChunks: [], groundingSupports: [] };
    metadata.groundingChunks[first] = {web:{uri:base+'coffee',title:'Fruit Cake | AMO'}};
    metadata.groundingChunks[1-first] = {web:{uri:base+'help',title:'enjoyamo.com'}};
    for (const text of ['AMO Fruit Cake, Colombia roasted by Dayglow', listing.bagNotes,
      '"packSizesGrams": [250','Finca La Sirena','Castillo','Fermentation with osmotic dehydration',
      'Red Bourbon','Las Margaritas','Honey']) {
      metadata.groundingSupports.push({segment:{text},groundingChunkIndices:[first]});
    }
    metadata.groundingSupports.push({segment:'weeks 3-6',groundingChunckIndices:[1-first]});
    const result = research(listing,metadata);
    assert.equal(result.bagSize,250);
    assert.equal(result.webEvidence.sourceUrl,base+'coffee');
    assert.equal(result.webEvidence.guidanceUrl,base+'help');
    assert.equal(result.components[1].process,'Honey');
    assert.deepEqual(result.drinkingWindow,{start:21,end:42});
  }
});

test('merge by unique variety across reversed partial panels, never by position', () => {
  const partial = normalizeScan({...label, components:[{variety:'Red Bourbon'}, {farm:'La Sirena',variety:'Castillo'}]},today,2);
  const product = {...listing,variety:'Castillo + Red Bourbon'};
  const updates = enrichmentPatch(partial,research(product,undefined,partial));
  assert.equal(updates.components[0].farm,'Las Margaritas');
  assert.equal(updates.components[1].farm,'La Sirena');
  assert.equal(updates.components[0].process,'Honey');
  assert.equal(updates.components[1].producer,'Juan Puerta');
  assert.equal(updates.variety,undefined);
  const ambiguous = normalizeScan({...label, components:[{variety:'Castillo'},{variety:'Castillo'}]},today,2);
  assert.equal(enrichmentPatch(ambiguous, research()).components,undefined);
});

test('a short leading year is ambiguous, full dates support year-first month words and Japanese labels', () => {
  const parse = raw => readRoastDate({label:'焙煎日',raw,confidence:'high',photoIndex:0},today,1);
  assert.equal(parse('26-12-16').roastDate,'');
  assert.deepEqual(parse('26-12-16').dateEvidence.choices,['2016-12-26','2026-12-16']);
  assert.equal(parse('2026 JUN 05').roastDate,'2026-06-05');
});

test('manual or brand-only identity can add the supported roaster', () => {
  const bean = {name:label.name,brand:'AMO'};
  const facts = research(listing,undefined,bean);
  assert.equal(enrichmentPatch(bean,facts).roaster,'Dayglow');
});

test('pending work respects a changed identity, manual data, explicit clears, concurrent results and deletion', () => {
  const original = { ...scan, storyStatus:'pending' };
  const patch = { storyStatus:'ready', story:{ intro:'Fruit Cake' } };
  for (const current of [null, { ...original, name:'Another bean' }, { ...original, variety:'Bourbon' },
    { ...original, clearedFields:['bagSize'] }, { ...original, story:{intro:'Already generated'} }]) {
    assert.equal(canApplyBackgroundUpdate(original,current,patch),false);
  }
  assert.equal(canApplyBackgroundUpdate(original,{...original,bagSize:300},{bagSize:250}),false);
  assert.equal(canApplyBackgroundUpdate(original,{...original,photoUrl:'bag.jpg'},patch),true);
});

test('partial blend facts stay on their own panel and do not override a package summary', () => {
  const partial = normalizeScan({...label, variety:'Castillo and Bourbon',
    components:[{variety:'Castillo', process:'Honey'},{variety:'Bourbon'}]},today,2);
  assert.equal(partial.process,'');
  assert.equal(partial.variety,'Castillo and Bourbon');
  assert.equal(partial.components[0].process,'Honey');
  const missingCountry = normalizeScan({...label, origin:''},today,2);
  assert.equal(enrichmentPatch(missingCountry,research()).origin,'Colombia');
});

test('conflicting sizes in support block an otherwise grounded weight', () => {
  const page = providerResponse({...listing,packSizesGrams:[250,1000]}).groundingMetadata;
  assert.equal(research(listing,page).bagSize,undefined);
  const metadata = providerResponse().groundingMetadata;
  metadata.groundingSupports[0].segment.text += ' 100g or 250g';
  assert.equal(research(listing,metadata).bagSize,undefined);
});

test('a small retail bag can coexist with dose and water weights on the listing', () => {
  for (const grams of [40,250]) {
    const facts = research({...listing,packSizesGrams:[grams],brewingRec:'Use 15g, pour 225g water.'});
    assert.equal(facts.bagSize,grams);
  }
  assert.equal(research({...listing,packSizesGrams:[40,250],brewingRec:'15g'}).bagSize,undefined);
});

test('either owner can host a listing, but source titles cannot disguise a different host', () => {
  const redirect = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/bean';
  for (const [host,title] of [['enjoyamo.com','Fruit Cake - enjoyamo.com'], ['dayglow.coffee','Fruit Cake | Dayglow']]) {
    const product = {...listing, productUrl:'https://'+host+'/shop/fruit-cake'};
    const meta=providerResponse(product).groundingMetadata;
    meta.groundingChunks[0].web={uri:redirect,title};
    assert.equal(research(product,meta).bagSize,250);
    meta.groundingChunks[0].web.title=title+' otherstore.com';
    assert.equal(research(product,meta),null);
  }
});

test('legacy single-owner fields can identify the listing without rewriting or duplicating the owner', () => {
  for (const [role,value] of [['roaster','AMO'],['brand','Dayglow']]) {
    const bean = {name:label.name,[role]:value};
    const update=enrichmentPatch(bean,research(listing,undefined,bean));
    assert.equal(update.bagSize,250);
    assert.equal(update.roaster,undefined);
    assert.equal(update.brand,undefined);
  }
  assert.equal(research(listing,undefined,{...scan,brand:'Dayglow'}),null);
});

test('common blend delimiters do not change the set of lots', () => {
  const product={...listing,variety:'Castillo + Red Bourbon'};
  for (const sep of [' / ', ' and ', ', ', ' & ', ' + ']) {
    assert.equal(research(product,undefined,{...scan,variety:'Red Bourbon'+sep+'Castillo'}).bagSize,250);
    assert.equal(research(product,undefined,{...scan,variety:'Castillo'+sep+'Geisha'}),null);
  }
});

test('flat and paired facts must agree even when the other side has no summary', () => {
  const flat = {...scan,variety:'Red Bourbon / Castillo'};
  assert.equal(research(listing,undefined,flat).bagSize,250);
  assert.equal(research(listing,undefined,{...scan,variety:'Castillo / Geisha'}),null);
  assert.equal(research(listing,undefined,{...scan,farm:'La Sirena + Unrelated'}),null);
  const panels = {...scan,components:[{variety:'Castillo'},{variety:'Red Bourbon'}]};
  assert.equal(research({...listing,components:[],variety:'Castillo, Geisha'},undefined,panels),null);
  assert.equal(research({...listing,components:[],variety:'Red Bourbon, Castillo'},undefined,panels).bagSize,250);
  assert.equal(research(listing,undefined,{...scan,variety:'Castillo'}),null);
  assert.equal(research(listing,undefined,{...scan,process:'Honey'}).bagSize,250);
  assert.equal(research(listing,undefined,{...scan,process:'Washed'}),null);
  assert.equal(research({...listing,components:[],variety:'Castillo'},undefined,panels),null);
});

test('official host spellings preserve ampersands and words inside a brand', () => {
  for (const [roaster,host] of [['Cat & Cloud','catandcloud.com'],['Onyx Coffee Lab','onyxcoffeelab.com'],
    ["Apollon's Gold",'shop.apollons-gold.com'],['Ditta Artigianale','dittaartigianale.com'],['ARCHERS','archerscoffee.com']]) {
    const bean = {roaster, name:'Example', origin:'Colombia'};
    const product = {...bean, productUrl:'https://'+host+'/products/example', packSizesGrams:[250]};
    assert.equal(research(product,undefined,bean)?.bagSize,250,roaster);
    assert.equal(research({...product,productUrl:'https://'+host+'.elsewhere.com/products/example'},undefined,bean),null);
  }
});

test('the existing five reference packages retain their real weight, process and variety',async () => {
  const bagData = JSON.parse(await readFile(new URL('./bean-scan-ground-truth.json',import.meta.url),'utf8'));
  assert.ok(Object.keys(bagData).length>=5);
  for(const bag of Object.values(bagData)) {
    const normalized=normalizeScan({...bag,roastDateEvidence:bag.roastDate
      ? {label:'Roast Date',raw:bag.roastDate,photoIndex:0,confidence:'high'} : null},today,1);
    const saved=buildNewBeanData(normalized);
    for (const key of ['name','roaster','origin','variety','process','bagSize','roastDate']) {
      assert.equal(saved[key],bag[key],bag.name+' '+key);
    }
  }
});
