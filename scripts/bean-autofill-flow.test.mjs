import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { chromium, webkit } from 'playwright';
import sharp from 'sharp';
import { createProductShot } from '../api/_lib/productShot.js';
import { label, providerResponse } from './bean-autofill-fixture.mjs';

// Exercise the actual picker, compression, scan and grounding helpers, editor,
// and card. Only network, identity and unrelated services are replaced.
const stubs = {
  '/src/firebase.js': 'export const db = {};',
  '/contexts/SubscriptionContext.jsx': 'export const useSubscription = () => ({planKnown:true,hasPro:!window.limit && !window.free,freeUsage:{aiScans:window.limit?999:0}});',
  '/hooks/usePaywall.jsx': 'export const usePaywall = () => ({requirePlan:async () => {window.blocks++;return window.gate ? new Promise(r=>window.unlock=r):false;}});',
  '/hooks/useUserProfile.jsx': 'export const usePreferences = () => ({preferences:{}});',
  '/components/RecipeProvenanceStrip.jsx': 'export const RecipeProvenanceStrip = () => null;',
  '/lib/professorRuphus.js': `
    export const generateRuphusStory = async bean => {
      if (bean.name === window.slowStory) await new Promise(resolve=>window.finishStory=resolve);
      return {intro:bean.name};
    };`,
  '/lib/storage.js': `
    export const deleteBeanPhoto = async () => {};
    export const uploadOriginalPhoto = async (id,photo,opts) => {
      const index = window.views.indexOf('data:image/jpeg;base64,'+photo.base64);
      window.uploads.push({id,index,mediaType:photo.mediaType,...opts});
      if (opts?.approvedShot && window.holdUpload) await new Promise(resolve=>window.finishUpload=resolve);
      if (opts?.approvedShot && window.failUpload) throw new Error('Upload failed');
      const photoUrl='data:'+photo.mediaType+';base64,'+photo.base64;
      if (!opts?.skipFirestoreWrite && !(opts?.writeMode==='if-empty' && window.saved.photoUrl)) window.saved.photoUrl=photoUrl;
      return {photoUrl};
    };`,
  '/lib/fetchWithRetry.js': `
    export async function fetchWithRetry({body,signal}) {
      if (body.feature === 'beanScan') {
        window.scanned.push({bytes: new TextEncoder().encode(JSON.stringify(body)).length, metered:body.metered});
        window.views = body.messages[0].content.filter(x=>x.image_url).map(x=>x.image_url.url);
        return {text:JSON.stringify(window.label)};
      }
      if (body.feature === 'webResearch') {
        window.searches.push({text:body.contents[0].parts[0].text,metered:!!body.metered});
        if (window.pause) await new Promise(resolve => window.resume = resolve);
        if (window.offline) throw new Error('offline');
        return window.provider;
      }
      if (body.action === 'preview') {
        window.previews++;
        if (window.holdPreview) await new Promise((resolve,reject)=>{
          signal.addEventListener('abort',()=>{window.aborted=true; reject(new Error('Cancelled'));},{once:true});
        });
        if (window.badMask) throw new Error('photo_not_isolated');
        if (window.oldServer) return {preview:{base64:body.photo.base64,mediaType:'image/jpeg'}};
        if (body.previewFormat !== 'webp') throw new Error('Missing transparent preview request');
        if (body.previewStyle !== 'studio') throw new Error('Missing studio preview request');
        if (!window.fullPhoto && window.views.length && body.photo.base64 !== window.views[window.label.frontPhotoIndex].split(',')[1]) {
          throw new Error('Wrong photo sent to Product Shot');
        }
        const preview=await window.cutout(body.photo.base64);
        return {preview:{...preview,mediaType:'image/webp',treatment:window.treatment || preview.treatment}};
      }
      return {text:'{}'};
    }`,
};
const entry = `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { ScanSheet } from './src/components/ScanSheet';
  import { EditBeanModal } from './src/components/EditBeanModal';
  import { BeanDetailCard } from './src/components/BeanDetailCard';
  import { buildNewBeanData } from './src/lib/beanBuilder';
  import { useProfessorRuphus } from './src/hooks/useProfessorRuphus';
  window.blocks=0; window.library={}; window.views=[];
  window.uploads=[]; window.scanned=[]; window.searches=[]; window.updates=[]; window.previews=0;
  const update=async (id, data) => {
    window.updates.push({id,keys:Object.keys(data)});
    Object.assign(window.saved,data);
  };
  function App() {
    const [step, show]=useState('scan');
    const [bean, setBean]=useState(null);
    window.learn = useProfessorRuphus(async (id, patch, opts) => {
      window.updates.push({id,guard:opts?.ifUnchanged?.id === id});
      Object.assign(window.library[id],patch);
    }, [], async id=>window.library[id]);
    window.sync = patch => {
      Object.assign(window.saved,patch);
      setBean(prev=>({...prev,...patch}));
    };
    window.edit = obj => {
      window.saved = {id:'edit', ...buildNewBeanData(obj)};
      setBean({...window.saved});
      show('edit');
    };
    return <>
      {step==='scan' && <ScanSheet open uid="test" onClose={()=>show('closed')}
        addBean={async data=>{window.saved={...data}; return 'new';}} updateBean={update}
        onBeanCreated={(id,obj)=>{setBean(obj); show('new');}} />}
      <EditBeanModal bean={bean} open={step==='new'||step==='edit'} uid="test" isNewBean={step==='new'}
        updateBean={update} onClose={()=>show('card')} />
      {step==='card' && <BeanDetailCard bean={window.saved} onClose={()=>show('closed')} onOpen={()=>{}} onOpenBrews={()=>{}} />}
    </>;
  }
  createRoot(document.getElementById('root')).render(<App/>);`;
const compiled = await build({
  stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.js':'jsx' },
  define: { 'process.env.NODE_ENV':'"production"', 'import.meta.env':'{}' },
  plugins: [{ name: 'offline', setup(builder) {
    builder.onResolve({ filter: /^firebase\/firestore$/ }, () => ({ path:'db', namespace:'test' }));
    builder.onLoad({ filter: /.*/, namespace:'test' }, () => ({ contents:"export const doc=()=>({id:'new'}),collection=()=>({});" }));
    builder.onLoad({ filter:/\/src\/.*\.jsx?$/ }, ({path}) => {
      const key = Object.keys(stubs).find(suffix=>path.endsWith(suffix));
      if (key) return { contents:stubs[key], loader:'jsx' };
    });
  }}],
});
const css = await readFile('src/styles/global.css','utf8');
const captures = process.env.BEAN_QA_OUTPUT;
const photoFolder = process.env.BEAN_QA_PHOTOS;
const files = photoFolder ? ['2-Photo-2.jpg','3-Photo-3.jpg'].map(name => join(photoFolder,name))
  : ['cafen-bag-t.webp','el-triangulo-bag-t.webp'].map(name=>join('public/images/demo/bags',name));
const capture = async (page, name) => {
  if (!captures) return;
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>{}))); });
  await page.screenshot({path:join(captures,name+'.png'),animations:'disabled'});
};

async function openApp(t, engine = chromium, width = 390, options = {}) {
  const browser = await engine.launch(engine === webkit ? { executablePath: process.env.BEAN_QA_WEBKIT } : {});
  t.after(()=>browser.close());
  const page = await browser.newPage({ viewport: {width,height:844}, reducedMotion:'reduce', timezoneId:'America/Los_Angeles' });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', err=>errors.push(err.message));
  page.on('console', msg=>{ if (msg.type()==='error') errors.push(msg.text().slice(0,160)); });
  t.after(()=>assert.deepEqual(errors,[]));
  await page.clock.setFixedTime(new Date('2027-01-01T21:48:00Z'));
  const url = 'http://localhost:31451/';
  await page.route('**/*', async route => {
    const target = route.request().url();
    if (target.startsWith('blob:') || target.startsWith('data:')) return route.continue();
    if (!target.startsWith(url)) return route.abort();
    const path = target.slice(url.length);
    if (path === '') return route.fulfill({ contentType:'text/html',body:'<title>Bean scan</title><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles/global.css"><div id="root"></div>' });
    if (path === 'styles/global.css') return route.fulfill({contentType:'text/css',body:css});
    if (path === 'styles/fonts.css') return route.fulfill({path:'src/styles/fonts.css'});
    if (/^(fonts|images)\/[\w/-]+\.(woff2|png|webp)$/.test(path)) return route.fulfill({path:'public/'+path});
    return route.fulfill({status:204});
  });
  await page.goto(url);
  // The optional two-photo run compares the actual browser upload against
  // every decoded pixel of the original front. Demo assets are transparent.
  await page.exposeFunction('cutout', async base64 => {
    const input=Buffer.from(base64,'base64');
    if (photoFolder) {
      const meta=await sharp(input).metadata();
      assert.ok(!meta.exif && !meta.iptc && !meta.xmp);
      const pixels=await sharp(input).rotate().raw().toBuffer();
      const original=await sharp(files[1]).rotate().raw().toBuffer();
      assert.ok(pixels.equals(original),'the picker sent a different image or a recompressed copy');
    }
    const result = photoFolder ? await createProductShot(input, { studio: true })
      : { bytes: await readFile('public/images/demo/bags/cafen-bag-t.webp'), treatment: 'cutout' };
    return {base64:result.bytes.toString('base64'),treatment:result.treatment};
  });
  assert.equal(page.url(),url);
  assert.equal(await page.title(),'Bean scan');
  await page.evaluate(obj=>Object.assign(window,obj), {label,provider:providerResponse(),fullPhoto:!!photoFolder,...options});
  await page.addScriptTag({content:compiled.outputFiles[0].text});
  await page.getByRole('dialog').waitFor();
  return page;
}

for (const [engine, width, front] of [[chromium,390,1],[process.env.BEAN_QA_WEBKIT ? webkit : chromium,320,0]]) {
  test('scan, check and save when the front is photo '+(front+1), async t=>{
    const page = await openApp(t, engine, width);
    await page.evaluate(i=>{
      window.label.frontPhotoIndex=i;
      window.label.roastDateEvidence.photoIndex=1-i;
      if (!i) {
        // Harder second case: the front and stamp give us paired lots
        // and notes, but neither the brand nor the roaster.
        window.label.roaster='';
        window.label.edition='Holiday Edition';
        window.label.roastDateEvidence.confidence='low';
        window.label.components=[
          {farm:'Finca La Sirena',variety:'Castillo',process:'Fermentation'},
          {farm:'Las Margaritas',variety:'Red Bourbon',process:'Honey'},
        ];
      }
    },front);
    await page.locator('input[type=file]').setInputFiles(front ? files : [...files].reverse());
    await page.getByRole('button',{name:/scan 2 photos/i}).click().catch(async err => {
      t.diagnostic((await page.locator('body').innerText()).slice(0,280));
      throw err;
    });
    await page.getByText('Check the roast date').waitFor();
    const state = await page.evaluate(()=>({
      bytes:window.scanned[0].bytes, scans:window.scanned, searches:window.searches, count:window.views.length,
      front:window.uploads[0].index, weight:window.saved.bagSize,date:window.saved.roastDate,
      previewMatches:document.querySelector('img[alt="New photo"]').src===window.views[window.label.frontPhotoIndex],
      overflow:document.body.scrollWidth-innerWidth,
    }));
    assert.equal(state.scans.length,1);
    assert.equal(state.scans[0].metered,true);
    assert.ok(state.bytes<4500000);
    assert.equal(state.searches.length,1);
    assert.match(state.searches[0].text,/Candied Orange/);
    assert.equal(state.searches[0].metered,false);
    assert.equal(state.front,front);
    assert.ok(state.previewMatches);
    assert.equal(state.weight,250);
    assert.deepEqual(await page.evaluate(()=>[window.saved.brand,window.saved.roaster,window.saved.components.map(c=>c.variety)]),
      ['AMO','Dayglow',['Castillo','Red Bourbon']]);
    assert.equal(state.date,'');
    assert.equal(state.overflow,0);
    t.diagnostic('Encoded request '+state.bytes+' bytes, '+state.count+' image views');
    if (photoFolder) assert.equal(state.count,4);
    if (front && process.env.BEAN_QA_VIEWS) {
      for (const [i,view] of (await page.evaluate(()=>window.views)).entries()) {
        await writeFile(join(process.env.BEAN_QA_VIEWS,'view'+i+'.jpg'),Buffer.from(view.split(',')[1],'base64'));
      }
    }
    await capture(page,'review-'+width);
    await page.getByRole('button',{name:'Dec 16, 2026'}).click();
    await page.getByText('Roast date selected').waitFor();
    await page.getByRole('button',{name:'Product Shot',exact:true}).click();
    await page.getByAltText('Product shot preview').waitFor();
    const preview = page.getByAltText('Product shot preview');
    assert.ok(await preview.evaluate(async img => {
      await img.decode();
      return img.naturalWidth > 0 && img.src.startsWith('data:image/webp;base64,');
    }));
    await capture(page,'cutout-'+width);
    for (const name of ['Use Product Shot','Keep Original']) {
      assert.ok(await page.getByRole('button',{name}).evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.height>=44 && el.contains(document.elementFromPoint(r.left + r.width/2, r.bottom-3));
      }),name+' is fully visible above the footer');
    }
    assert.deepEqual(await page.evaluate(()=>[window.previews,window.uploads.length]),[1,1]);
    assert.ok(await page.getByRole('button',{name:'Add Bean'}).isDisabled());
    if (front) {
      await page.getByRole('button',{name:'Keep Original'}).click();
      await page.getByAltText('Product shot preview').waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.uploads.at(-1).index),1);
    } else {
      await page.getByRole('button',{name:'Use Product Shot'}).click();
      await page.getByAltText('Product shot preview').waitFor({state:'detached'});
      assert.equal(await page.evaluate(()=>window.uploads.at(-1).approvedShot),true);
    }
    await page.getByRole('button',{name:'Add Bean'}).click();
    await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
    assert.deepEqual(await page.evaluate(()=>[window.saved.roastDate,window.saved.peakStart,window.saved.peakEnd]),['2026-12-16',21,42]);
    assert.deepEqual(await page.evaluate(()=>window.saved.scanEvidence.date.choices),[]);
    assert.match(await page.locator('body').innerText(),/resting/i);
    if (!front) await capture(page,'studio-card-'+width);
    if (front) {
      await capture(page,'card-'+width);
      await page.getByRole('button',{name:/stat sheet/i}).first().click();
      await page.getByText('Lot 2',{exact:true}).waitFor();
      await capture(page,'lots-'+width);
    }
  });
}

test('standalone AI Fill preserves edits and explicit clears before and after save', async t => {
  const page = await openApp(t, chromium, 1280);
  await page.evaluate(() => {
    window.pause = true;
    window.edit({ name:'Fruit Cake', roaster:'Dayglow', process:'Honey', bagSize:100,
      origin:'Colombia', roastDate:'2026-12-15', bagNotes:window.label.bagNotes });
  });
  const button = page.getByRole('button',{name:'AI Fill'});
  await button.click();
  await page.waitForFunction(()=>!!window.resume);
  await page.getByLabel('Origin',{exact:true}).fill('Manual origin');
  await page.locator('select[id$="-process"]').selectOption('');
  await page.locator('input[id$="-bag-size-g"]').fill('');
  await page.getByLabel('Roast Date',{exact:true}).fill('2026-12-14');
  await page.evaluate(()=>window.resume());
  await page.getByText('Filled from the product listing.').waitFor();
  assert.equal(await page.getByLabel('Origin',{exact:true}).inputValue(),'Manual origin');
  assert.equal(await page.locator('select[id$="-process"]').inputValue(),'');
  assert.equal(await page.locator('input[id$="-bag-size-g"]').inputValue(),'');
  assert.equal(await page.getByLabel('Variety',{exact:true}).inputValue(),'Castillo + Red Bourbon');
  assert.deepEqual(await page.evaluate(()=>[window.updates.length,window.searches[0].metered]),[0,true]);
  await page.getByLabel('Variety',{exact:true}).scrollIntoViewIfNeeded();
  await capture(page,'edit-1280');
  await page.getByRole('button',{name:'Save Changes'}).click();
  await page.waitForFunction(()=>window.updates.length>0);
  const bean = await page.evaluate(()=>window.saved);
  assert.equal(bean.origin,'Manual origin');
  assert.equal(bean.roastDate,'2026-12-14');
  assert.equal(bean.bagSize,null);
  assert.equal(bean.process,'');
  assert.deepEqual(bean.clearedFields.sort(),['bagSize','process']);
  assert.equal(bean.peakStart,21);
  assert.equal(bean.peakEnd,42);
});

test('a closed or renamed bean cannot receive a late response', async t => {
  const page = await openApp(t);
  await page.evaluate(()=>{
    window.pause=true;
    window.edit(window.label);
  });
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.waitForFunction(()=>!!window.resume);
  await page.getByLabel('Coffee name').fill('Other coffee');
  await page.evaluate(()=>window.resume());
  await page.getByText(/Coffee changed/).waitFor();
  assert.equal(await page.getByLabel('Brand',{exact:true}).inputValue(),'');
  await page.getByLabel('Coffee name').fill('Fruit Cake');
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.waitForFunction(()=>window.searches.length===2);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByLabel('Coffee name').waitFor({state:'detached'});
  await page.evaluate(()=>{window.edit(window.label);});
  await page.getByRole('button',{name:'AI Fill'}).waitFor();
  await page.evaluate(async ()=>{window.resume(); await new Promise(requestAnimationFrame);});
  assert.deepEqual(await page.evaluate(()=>window.updates),[]);
  assert.equal(await page.getByLabel('Variety',{exact:true}).inputValue(),'');
  assert.equal(await page.getByLabel('Brand',{exact:true}).inputValue(),'');
});

test('offline enrichment leaves missing values blank through review, save and the card', async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>{
    window.offline=true;
    window.label={name:'Winter',roaster:'Roaster',frontPhotoIndex:0,roastDateEvidence:{label:'Best before',raw:'2027-04-01',photoIndex:0}};
  });
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:/scan photo/i}).click();
  await page.getByText('New Bean',{exact:true}).waitFor();
  assert.equal(await page.locator('select[id$="-process"]').inputValue(),'');
  assert.equal(await page.locator('input[id$="-bag-size-g"]').inputValue(),'');
  const date = page.getByLabel('Roast Date',{exact:true});
  assert.equal(await date.inputValue(),'');
  await page.getByRole('button',{name:'Add date',exact:true}).click();
  assert.ok(await date.evaluate(element=>element===document.activeElement));
  await page.getByRole('button',{name:'Add Bean'}).click();
  await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
  const text = await page.locator('body').innerText();
  assert.doesNotMatch(text,/\b(?:washed|light|100g|nullg|undefinedg)\b/i);
  assert.deepEqual(await page.evaluate(()=>[window.saved.bagSize,window.saved.process,window.saved.roastDate]),[null,'','']);
});

test('a brand alone permits saving offline and can identify the actual roaster with AI Fill', async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>{
    window.offline=true;
    window.label={...window.label,brand:'AMO',roaster:'',frontPhotoIndex:0};
  });
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:/scan photo/i}).click();
  await page.getByText('New Bean',{exact:true}).waitFor();
  assert.ok(await page.getByRole('button',{name:'Add Bean'}).isEnabled());
  assert.equal(await page.getByLabel('Roaster',{exact:true}).inputValue(),'');
  await page.evaluate(()=>{window.offline=false;});
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.getByText('Filled from the product listing.').waitFor();
  await page.getByRole('button',{name:'Add Bean'}).click();
  await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.saved.brand,window.saved.roaster,window.saved.bagSize]),['AMO','Dayglow',250]);
});

test('an existing bean keeps its original until a new preview is explicitly approved', async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>window.edit(window.label));
  await page.getByRole('button',{name:'Save Changes'}).waitFor();
  await page.evaluate(()=>window.sync({photoUrl:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E'}));
  await page.getByAltText('Fruit Cake bag').waitFor();
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByAltText('New photo').waitFor();
  const save=page.getByRole('button',{name:'Save Changes'});
  assert.ok(await save.isDisabled());
  await page.getByRole('button',{name:'Product Shot',exact:true}).click();
  await page.getByAltText('Product shot preview').waitFor();
  assert.ok(await save.isDisabled());
  assert.deepEqual(await page.evaluate(()=>[window.previews,window.uploads.length,window.updates.length]),[1,0,0]);
  await page.getByRole('button',{name:'Use Product Shot'}).click();
  await page.getByAltText('Product shot preview').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.uploads.map(p=>[!!p.approvedShot,!!p.skipFirestoreWrite])),[[false,true],[true,true]]);
  assert.deepEqual(await page.evaluate(()=>window.updates.map(p=>p.keys)),[['photoUrl']]);
  assert.ok(await page.getByAltText('Fruit Cake bag').evaluate(async img=>{
    await img.decode();
    return img.src===window.saved.photoUrl && img.src.startsWith('data:image/webp;');
  }));
  assert.equal(await page.evaluate(()=>window.uploads[1].mediaType),'image/webp');
  assert.ok(await save.isEnabled());
  await save.click();
  await page.getByAltText('Fruit Cake',{exact:true}).waitFor();
  assert.ok(await page.getByAltText('Fruit Cake',{exact:true}).evaluate(img=>img.src===window.saved.photoUrl));
});

test('a coffee name matching demo artwork still displays the actual uploaded file',async t=>{
  const page=await openApp(t);
  const data=(await readFile('public/images/demo/bags/cafen-bag-t.webp')).toString('base64');
  await page.evaluate(()=>window.edit({roaster:'Stereoscope',name:'El Diviso'}));
  await page.getByRole('button',{name:'Save Changes'}).waitFor();
  await page.evaluate(bytes=>window.sync({photoUrl:'data:image/webp;base64,'+bytes}),data);
  await page.getByRole('button',{name:'Save Changes'}).click();
  const image=page.getByAltText('El Diviso',{exact:true});
  await image.waitFor();
  assert.ok(await image.evaluate(img=>img.src===window.saved.photoUrl));
});

test('abandoning a preview or a staged upload never writes a photo URL',async t=>{
  const page=await openApp(t);
  for (const preview of [true,false]) {
    await page.evaluate(hold=>{
      window.edit(window.label);
      window.holdPreview=hold;
      window.holdUpload=!hold;
    },preview);
    await page.getByRole('button',{name:'Save Changes'}).waitFor();
    await page.locator('input[type=file]').setInputFiles(files[1]);
    await page.getByRole('button',{name:'Product Shot',exact:true}).click();
    if(preview) await page.waitForFunction(()=>window.previews===1);
    else {
      await page.getByRole('button',{name:'Use Product Shot'}).click();
      await page.waitForFunction(()=>!!window.finishUpload);
    }
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
    if(preview) assert.ok(await page.evaluate(()=>window.aborted));
    else await page.evaluate(async()=>{window.finishUpload();await new Promise(requestAnimationFrame);});
    assert.deepEqual(await page.evaluate(()=>[!!window.saved.photoUrl,window.updates.length]),[false,0]);
  }
});

test('a studio pouch identifies its source and leaves the original available',async t=>{
  const page=await openApp(t,chromium,320,{treatment:'pouch'});
  await page.evaluate(()=>window.edit(window.label));
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:'Product Shot',exact:true}).click();
  await page.getByText(/Your label on a studio pouch/).waitFor();
  const original=page.getByRole('button',{name:'Keep Original'});
  await original.click();
  assert.equal(await page.evaluate(()=>window.uploads.at(-1).approvedShot),false);
  assert.equal(await page.getByAltText('Product shot preview').count(),0);
});

test('a failed approval leaves both choices and retries without another preview',async t=>{
  const page=await openApp(t);
  await page.evaluate(()=>{window.edit(window.label); window.failUpload=true;});
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:'Product Shot',exact:true}).click();
  const approve=page.getByRole('button',{name:'Use Product Shot'});
  await approve.click();
  await page.getByText('Photo upload failed',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Keep Original'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>[!!window.saved.photoUrl,window.updates.length]),[false,0]);
  await page.evaluate(()=>window.failUpload=false);
  await approve.click();
  await page.getByAltText('Fruit Cake bag').waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.previews,window.updates.length]),[1,1]);
});

test('a failed cutout and an old server JPEG never replace the original',async t=>{
  const page=await openApp(t,chromium,1280);
  await page.evaluate(()=>{window.edit(window.label);window.badMask=true;});
  await page.locator('input[type=file]').setInputFiles(files[1]);
  const make=page.getByRole('button',{name:'Product Shot',exact:true});
  await make.click();
  await page.waitForFunction(()=>window.previews===1);
  await page.evaluate(()=>{window.badMask=false;window.oldServer=true;});
  await make.click();
  await page.waitForFunction(()=>window.previews===2);
  assert.equal(await page.getByAltText('Product shot preview').count(),0);
  assert.deepEqual(await page.evaluate(()=>[window.uploads.length,window.updates.length]),[0,0]);
  await page.getByRole('button',{name:'Use This Photo'}).click();
  await page.getByAltText('New photo').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.uploads.map(p=>!!p.approvedShot)),[false]);
});

test('Learn avoids recharging scanned beans, gates refresh and ignores a late story from another bean', async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>{
    window.slowStory='First';
    for(const name of ['First','Second']) window.library[name]={id:name,name,roaster:'Coffee',scanEvidence:{frontPhotoIndex:0}};
    window.learn.handleLearn(window.library.First);
  });
  await page.waitForFunction(()=>!!window.finishStory);
  await page.evaluate(()=>window.learn.handleLearn(window.library.Second));
  await page.waitForFunction(()=>window.learn.ruphusProps.story?.intro==='Second');
  await page.evaluate(async ()=>{
    window.finishStory();
    window.limit=true;
    window.learn.closeRuphus();
    await new Promise(requestAnimationFrame);
  });
  await page.waitForFunction(()=>!window.learn.ruphusProps.open);
  await page.evaluate(()=>window.learn.ruphusProps.onRefresh());
  await page.waitForFunction(()=>window.blocks===1);
  assert.deepEqual(await page.evaluate(()=>[window.searches.length,window.updates]),[0,[{id:'Second',guard:true}]]);
});

test('free scans stop at the package and charge only for an explicit AI Fill',async t=>{
  const page = await openApp(t,chromium,390,{free:true});
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:/scan photo/i}).click();
  await page.getByText('New Bean',{exact:true}).waitFor();
  await page.getByText(/AI Fill uses one free scan/).waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.scanned.length,window.searches.length,window.saved.bagSize,window.saved.storyStatus??null]),[1,0,null,null]);
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.getByText('Filled from the product listing.').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.searches.map(s=>s.metered)),[true]);
});

test('a free lesson request cannot spend a scan credit',async t=>{
  const page = await openApp(t,chromium,390,{free:true});
  await page.evaluate(()=>window.learn.handleLearn({id:'unseen',name:'Fruit Cake',roaster:'Dayglow'}));
  await page.waitForFunction(()=>window.blocks===1);
  assert.equal(await page.evaluate(()=>window.searches.length),0);
});

test('product name and corroborating notes can recover a missing brand',async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>window.edit({name:'Fruit Cake',bagNotes:window.label.bagNotes}));
  const save=page.getByRole('button',{name:'Save Changes'});
  await save.waitFor();
  assert.ok(await save.isDisabled());
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.getByText('Filled from the product listing.').waitFor();
  assert.ok(await save.isEnabled());
  assert.equal(await page.getByLabel('Brand',{exact:true}).inputValue(),'AMO');
});

test('closing the scanner while plan access is pending cannot start a metered scan', async t=>{
  const page = await openApp(t,chromium,390,{limit:true,gate:true});
  await page.locator('input[type=file]').setInputFiles(files[1]);
  await page.getByRole('button',{name:/scan photo/i}).click();
  await page.waitForFunction(()=>!!window.unlock);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'detached'});
  await page.evaluate(async ()=>{
    window.unlock(true);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  assert.deepEqual(await page.evaluate(()=>[window.blocks,window.scanned.length,window.uploads.length]),[1,0,0]);
});

test('an unrelated edit preserves a roast date and weight synced while the editor was open',async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>window.edit(window.label));
  await page.getByLabel('Origin',{exact:true}).fill('Quindío, Colombia');
  await page.evaluate(async ()=>{
    window.sync({roastDate:'2026-12-15',bagSize:100});
    await new Promise(requestAnimationFrame);
  });
  await page.getByRole('button',{name:'Save Changes'}).click();
  await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.saved.origin,window.saved.roastDate,window.saved.bagSize]),['Quindío, Colombia','2026-12-15',100]);
  assert.ok(!await page.evaluate(()=>window.updates.some(u=>u.keys.includes('roastDate')||u.keys.includes('bagSize'))));
});

test('a synced package weight beats a still-running AI Fill',async t=>{
  const page = await openApp(t);
  await page.evaluate(()=>{window.pause=true;window.edit(window.label);});
  await page.getByRole('button',{name:'AI Fill'}).click();
  await page.waitForFunction(()=>!!window.resume);
  await page.evaluate(async ()=>{
    window.sync({bagSize:100});
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    window.resume();
  });
  await page.getByText('Filled from the product listing.').waitFor();
  assert.equal(await page.locator('input[id$="-bag-size-g"]').inputValue(),'100');
  await page.getByRole('button',{name:'Save Changes'}).click();
  await page.getByRole('button',{name:/stat sheet/i}).first().waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.saved.bagSize,window.saved.webEvidence.appliedFields.includes('bagSize')]),[100,false]);
});
