import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as shots from '../api/_lib/productShot.js';
import { createHash, randomUUID } from 'node:crypto';
import { packageOutline } from '../api/_lib/packageMask.js';
import { studioPhotograph } from '../api/_lib/studio/photograph.js';
import { studioPouch } from '../api/_lib/studio/pouch.js';
import { cleanShotJpeg, rememberShotSource, productShotSource } from '../src/lib/productShotSource.js';
import { build } from 'esbuild';
import sharp from 'sharp';

// Run the actual route, including validation, quota reservations, normalization
// and upload path choice. Use the real local model, mock identity and storage.
const providers = {
  'cors-auth': `
    export const withCorsAuth = handler=>handler;
    export const enforceUserRateLimit = async (id,rule)=>{state.rates.push(rule.key);};
    export const getDb = ()=>state.db;
    export const getStorageBucket = ()=>state.bucket || ({file:path=>({path,
      save:async (buffer,options)=>state.uploads.push([path,buffer,options.metadata,options.preconditionOpts]),
      getMetadata:async ()=>[{generation:'12',metadata:{firebaseStorageDownloadTokens:'same'}}],
      download:async ()=>[state.uploads.find(item=>item[0]===path)[1]],
      delete:async ()=>state.deletes.push(path),
    })});
    export const adminGetDownloadURL = async file=>state.downloadUrl ? state.downloadUrl(file) : 'https://example.org/'+file.path;`,
  'checkEntitlement': 'export const checkEntitlement = async ()=>state.entitlement;',
};
const {outputFiles} = await build({
  entryPoints:['api/product-shot.js'],bundle:true,platform:'node',format:'cjs',write:false,
  external:['sharp','onnxruntime-web'],
  plugins:[{name:'local-fixtures',setup(b){
    b.onResolve({filter:/^.*\/(?:cors-auth|checkEntitlement)\.js$/},({path})=>({
      path:path.split('/').pop().replace('.js',''),namespace:'stub',
    }));
    b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:providers[path]}));
    b.onLoad({filter:/_lib\/productShot\.js$/},()=>({
      contents:`
        export const {MAX_SHOT_BYTES, MAX_SHOT_SIDE} = state.shots;
        export const createProductShot = (...args) => { state.generations++; return state.shots.createProductShot(...args); };
      `,
    }));
  }}],
});
// Leave space around the package. The original demo asset touches the edges.
const source = await sharp('public/images/demo/bags/cafen-bag-t.webp')
  .extend({top:110,left:110,right:110,bottom:110,background:'#efece8'})
  .flatten({background:'#efece8'}).webp().toBuffer();

function harness() {
  const documents = {};
  const ref = (path='')=>({
    collection:key=>({doc:id=>ref(path+'/'+key+'/'+id)}), path,
    get:async ()=>({exists:!!documents[path],data:()=>documents[path]}),
    update:async patch=>{documents[path]={...documents[path],...patch};},
  });
  const state = {
    rates:[],uploads:[],deletes:[],generations:0,entitlement:{pro:false},shots,
    db:{...ref(),runTransaction:fn=>fn({
      get:r=>r.get(),
      update:(r,patch)=>r.update(patch),
      set:(r,patch,opts)=>{
        if (patch.reservations) assert.deepEqual(opts.mergeFields,['reservations','updatedAt']);
        documents[r.path]={...documents[r.path],...patch};
      },
    })},
  };
  const module = {exports:{}};
  new Function('module','require','state',outputFiles[0].text)(module,createRequire(import.meta.url),state);
  const call = async (action,changes={}) => {
    const response = {headers:{},status(code){this.code=code;return this;},setHeader(k,v){this.headers[k]=v;},json(data){this.data=data;}};
    const body = {action,beanId:'coffee',photo:{base64:source.toString('base64'),mimeType:'image/webp'},...changes};
    await module.exports.default({body,aborted:state.aborted},response,{uid:state.uid || 'customer'});
    return response;
  };
  return {state,documents,call};
}

test('a preview consumes a generation but cannot replace the original until selected',async()=>{
  const {state,documents,call} = harness();
  assert.equal((await call('upload-original')).code,200);
  const old = documents['/users/customer/beans/coffee'].photoUrl;
  const result = await call('preview');
  assert.equal(result.code,200);
  assert.equal(result.headers['Cache-Control'],'private, no-store');
  assert.equal(result.data.preview.mediaType,'image/jpeg');
  assert.equal(documents['/users/customer'].subscription.freeUsage.productShots,1);
  assert.equal(documents['/users/customer/beans/coffee'].photoUrl,old);
  assert.equal(state.uploads.length,1);
  const approval = await call('upload-original',{approvedShot:true,photo:{base64:result.data.preview.base64,mimeType:'image/jpeg'}});
  assert.equal(approval.code,200);
  assert.equal(state.generations,1);
  assert.equal(state.uploads.length,2);
  assert.deepEqual(state.uploads.map(([path])=>path),['users/customer/bean-photos/coffee-original.jpg','users/customer/bean-photos/coffee.jpg']);
  assert.deepEqual(state.rates,['photoUpload','productShot','photoUpload']);
});

test('a full quota or invalid payload prevents preview generation',async()=>{
  const {state,call,documents} = harness();
  assert.equal((await call('preview',{photo:null})).code,400);
  documents['/users/customer']={subscription:{freeUsage:{productShots:3}}};
  assert.equal((await call('preview')).code,403);
  assert.equal(state.generations,0);
  assert.equal(state.uploads.length,0);
});

test('the pinned server model is present and has the expected bytes', async()=>{
  const model=await readFile('api/_lib/models/u2netp.onnx');
  assert.equal(createHash('sha256').update(model).digest('hex'),'309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8');
});

test('source optimization strips metadata and keeps pixel data or uses the safe scan',async()=>{
  const input=sharp(source).flatten();
  const jpeg=await input.clone().withMetadata({orientation:1}).jpeg().toBuffer();
  const clean=Buffer.from(await cleanShotJpeg(jpeg).arrayBuffer());
  const meta=await sharp(clean).metadata();
  assert.ok(!meta.exif && !meta.iptc && !meta.xmp);
  assert.ok((await sharp(jpeg).raw().toBuffer()).equals(await sharp(clean).raw().toBuffer()));
  const sideways=await input.clone().withMetadata({orientation:6}).jpeg().toBuffer();
  const progressive=await input.clone().jpeg({progressive:true}).toBuffer();
  for(const bytes of [sideways,progressive,jpeg.subarray(0,40),Buffer.concat([jpeg,Buffer.from('trailing data')]),source]){
    assert.equal(cleanShotJpeg(bytes),null);
    const scan=rememberShotSource({base64:'sanitized'},new Blob([bytes],{type:'image/jpeg'}));
    assert.equal(await productShotSource(scan),scan);
    assert.deepEqual(Object.keys(scan),['base64']);
  }
});

test('ignore label-shaped holes, reject two packages, clipped edges and a missing subject',()=>{
  const scores = new Float32Array(320*320);
  const paint = (left,top,w,h,value) => {
    for(let y=top;y<top+h;y++) scores.fill(value,y*320+left,y*320+left+w);
  };
  const rejects = () => assert.throws(()=>packageOutline(scores),{statusCode:422});
  rejects();
  paint(36,58,104,196,1);
  paint(46,126,84,42,0);
  assert.equal(packageOutline(scores)[145*320+50],255);
  paint(180,58,104,196,1);
  rejects();
  scores.fill(0);
  paint(0,35,162,220,1);
  rejects();
});

test('bad masks and unreadable bytes release reservations without touching the saved photo',async()=>{
  const {call,documents,state} = harness();
  documents['/users/customer/beans/coffee']={photoUrl:'original'};
  const blank = await sharp({create:{width:700,height:800,channels:3,background:'#aaaaaa'}}).png().toBuffer();
  for(const [bytes,code] of [[Buffer.from('no image'),400],[blank,422]]) {
    const result = await call('preview',{previewFormat:'webp',photo:{base64:bytes.toString('base64'),mimeType:'image/png'}});
    assert.equal(result.code,code);
    assert.deepEqual(documents['/users/customer/usage/productShots'].reservations,{});
    assert.equal(documents['/users/customer']?.subscription?.freeUsage?.productShots,undefined);
    assert.equal(documents['/users/customer/beans/coffee'].photoUrl,'original');
    assert.equal(state.uploads.length,0);
  }
});

test('unavailable entitlement fails closed and legacy direct publish and deletion still work',async()=>{
  const {call,state,documents}=harness();
  state.entitlement={unavailable:true};
  assert.equal((await call('preview')).code,503);
  assert.equal(state.generations,0);
  state.entitlement={pro:true};
  const result=await call('generate');
  assert.equal(result.code,200);
  assert.equal((await sharp(state.uploads[0][1]).metadata()).format,'jpeg');
  assert.equal(documents['/users/customer/beans/coffee'].photoUrl,result.data.photoUrl);
  assert.equal(documents['/users/customer'],undefined);
  state.entitlement={unavailable:true};
  assert.equal((await call('delete')).code,200);
  assert.deepEqual(state.deletes.sort(),['coffee-original.alt.jpg','coffee-original.jpg','coffee.alt.jpg',
    'coffee.alt.webp','coffee.jpg','coffee.png','coffee.webp'].map(n=>'users/customer/bean-photos/'+n));
});

test('completed, aborted and rejected photos leave only the other active reservation',async()=>{
  const {call,state,documents}=harness();
  const key='/users/customer/usage/productShots';
  const other={createdAt:new Date().toISOString()};
  documents[key]={reservations:{other,expired:{createdAt:'2000-01-01T00:00:00Z'}}};
  state.aborted=true;
  assert.equal((await call('preview')).data,undefined);
  assert.deepEqual(documents[key].reservations,{other});
  assert.equal(documents['/users/customer'],undefined);
  state.aborted=false;
  assert.equal((await call('preview')).code,200);
  assert.deepEqual(documents[key].reservations,{other});
  assert.equal((await call('preview',{photo:{base64:'bad',mimeType:'image/jpeg'}})).code,400);
  assert.deepEqual(documents[key].reservations,{other});
  assert.equal(documents['/users/customer'].subscription.freeUsage.productShots,1);
});

test('the worker serializes overlapping photos and recovers from a bad image',async()=>{
  const results=await Promise.allSettled([source,Buffer.from('invalid'),source,source].map(bytes=>shots.createProductShot(bytes)));
  assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected','fulfilled','rejected']);
  assert.equal(results[0].value.treatment, 'cutout');
  assert.ok(results[0].value.bytes.equals(results[2].value.bytes));
  assert.equal(results[3].reason.statusCode,503);
});

test('a noisy package still fits both encoded HTTP bodies after resizing',async()=>{
  // The 1600px square produces a lossless cutout above the response budget.
  let seed=736;
  const side=2048;
  const pixels=Buffer.alloc(side*side*3,35);
  for(let y=224;y<1824;y++) for(let x=224*3;x<1824*3;x++){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    pixels[y*side*3+x]=128+(seed>>>25);
  }
  const input=await sharp(pixels,{raw:{width:side,height:side,channels:3}}).jpeg({quality:86}).toBuffer();
  const {call}=harness();
  const res=await call('preview',{previewFormat:'webp',photo:{base64:input.toString('base64'),mimeType:'image/jpeg'}});
  assert.equal(res.code,200);
  assert.ok(JSON.stringify(res.data).length<4_200_000);
  const bytes=Buffer.from(res.data.preview.base64,'base64');
  const meta=await sharp(bytes).metadata();
  assert.equal(meta.width,1200);
  assert.ok(meta.hasAlpha);
  const approve={approvedShot:true,photo:{base64:res.data.preview.base64,mimeType:'image/webp'}};
  assert.ok(JSON.stringify(approve).length<4_200_000);
  assert.equal((await call('upload-original',approve)).code,200);
});

test('a replacement stays off the live path until saved and reprocessing never revives old shots',async()=>{
  const {call,state,documents}=harness();
  const key='/users/customer/beans/coffee';
  state.entitlement={pro:true};
  const legacy=(await call('generate')).data.photoUrl;
  assert.equal((await call('reprocess')).code,200);
  assert.equal(state.uploads.at(-1)[2].metadata.firebaseStorageDownloadTokens,'same');
  assert.deepEqual(state.uploads.at(-1)[3],{ifGenerationMatch:'12'});
  assert.equal(documents[key].photoUrl,legacy);
  const original=(await call('upload-original')).data.photoUrl;
  assert.equal((await call('upload-original',{skipFirestoreWrite:true})).code,200);
  assert.match(state.uploads.at(-1)[0],/coffee-original\.alt\.jpg$/);
  assert.equal(documents[key].photoUrl,original);
  assert.equal((await call('reprocess')).code,409);
  const cutout='https://example.org/o/users%2Fcustomer%2Fbean-photos%2Fcoffee.webp?alt=media';
  documents[key].photoUrl=cutout;
  const preview=(await call('preview',{previewFormat:'webp'})).data.preview;
  const upload={photo:{base64:preview.base64,mimeType:'image/webp'},approvedShot:true,skipFirestoreWrite:true};
  assert.equal((await call('upload-original',upload)).code,200);
  assert.equal(state.uploads.at(-1)[0],'users/customer/bean-photos/coffee.alt.webp');
  assert.equal((await call('reprocess')).code,409);
  assert.equal(documents[key].photoUrl,cutout);
  assert.ok(state.uploads.every(([, ,meta])=>meta.metadata.firebaseStorageDownloadTokens));
});

// Locate one strip of type and compare the entire rectangle. Do not assume
// where the model puts the package on the canvas.
async function verifyPrint(input,bytes,rect,anchor) {
  const original = await sharp(input).rotate().extract(rect).removeAlpha().raw().toBuffer();
  const {data,info} = await sharp(bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const start = 3*(anchor.y*rect.width+anchor.x);
  const at = data.indexOf(original.subarray(start,start+180));
  assert.ok(at>=0,'original type missing from shot');
  const placed = { ...rect, left:(at/3)%info.width-anchor.x, top:Math.floor(at/(3*info.width))-anchor.y };
  const actual = await sharp(bytes).extract(placed).removeAlpha().raw().toBuffer();
  const alpha = await sharp(bytes).extract(placed).extractChannel('alpha').raw().toBuffer();
  assert.ok(alpha.every(v=>v===255),'contact shadow or mask crossed the label');
  assert.ok(original.equals(actual),'label pixels changed');
}

async function verifyApproval(input,rect,anchor) {
  const {state,documents,call}=harness();
  const photo={base64:input.toString('base64'),mimeType:'image/jpeg'};
  const old = (await call('upload-original',{photo})).data.photoUrl;
  const res=await call('preview',{previewFormat:'webp',photo});
  assert.equal(res.code,200);
  const {preview}=res.data;
  assert.equal(preview.mediaType,'image/webp');
  assert.equal(Object.hasOwn(preview,'treatment'),false,'older WebP clients keep their response shape');
  assert.ok(JSON.stringify(res.data).length < 4_200_000);
  assert.equal(state.uploads.length,1);
  assert.equal(documents['/users/customer/beans/coffee'].photoUrl,old);
  const bytes=Buffer.from(preview.base64,'base64');
  const meta=await sharp(bytes).metadata();
  assert.equal(meta.format,'webp');
  assert.equal(meta.width,meta.height);
  assert.ok(meta.hasAlpha);
  assert.equal((await sharp(bytes).extract({left:0,top:0,width:1,height:1}).raw().toBuffer())[3],0);
  await verifyPrint(input,bytes,rect,anchor);
  const approval=await call('upload-original',{approvedShot:true,photo:{mimeType:preview.mediaType,base64:preview.base64}});
  assert.equal(approval.code,200);
  assert.equal(state.uploads.length,2);
  const [path,saved,metadata]=state.uploads[1];
  assert.equal(path,'users/customer/bean-photos/coffee.webp');
  assert.equal(metadata.contentType,'image/webp');
  assert.equal(documents['/users/customer/beans/coffee'].photoUrl,approval.data.photoUrl);
  assert.ok(approval.data.photoUrl.endsWith('/coffee.webp'));
  assert.equal(documents['/users/customer'].subscription.freeUsage.productShots,1);
  assert.equal(state.generations,1);
  assert.deepEqual(documents['/users/customer/usage/productShots'].reservations,{});
  await verifyPrint(input,saved,rect,anchor);
}

// The sticker and its three irregular marks belong to this test. None of
// the print comes from a template, an OCR string or the user's photos.
async function pouchPhoto({ extra = '', paper = '#f4efe6', seal = true, shift = 0 } = {}) {
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1000">
    <rect width="720" height="1000" fill="#dbcead"/>
    <path d="M160 108 Q159 100 170 100 L550 100 Q559 100 560 109 L535 880 Q360 910 185 880 Z" fill="#1e1f22"/>
    ${seal?'<path stroke="#575658" fill="none" stroke-width="4" d="M165 156H555M165 185H555M165 196H555"/>':''}
    <g transform="translate(${shift} 0)">
    <path d="M250 346 L470 342 L457 751 Q360 765 263 755 Z" fill="${paper}"/>
    <path d="M289 400 H431 M290 413 H376 M322 454 H406 M296 598 H384 M286 679 H364 M404 706 H430" stroke="#302f32" stroke-width="6"/>
    <path fill="#953331" d="M280 481H300V509H280Z"/>
    <path fill="#285290" d="M414 523H439V551H414Z"/>
    <path fill="#2d783f" d="M316 630H336V650H316Z"/>
    </g>${extra}
  </svg>`);
  return sharp(svg).jpeg({quality:96,chromaSubsampling:'4:4:4'}).toBuffer();
}

test('studio preview uses the photographed marks on a blank pouch and preserves the approved pixels',async()=>{
  const {state,documents,call}=harness();
  const original=await pouchPhoto();
  const photo={mimeType:'image/jpeg',base64:original.toString('base64')};
  const old=(await call('upload-original',{photo})).data.photoUrl;
  const res=await call('preview',{previewFormat:'webp',previewStyle:'studio',photo});
  assert.equal(res.code,200);
  assert.equal(documents['/users/customer/beans/coffee'].photoUrl,old);
  assert.equal(state.uploads.length,1);
  const {preview}=res.data;
  assert.equal(preview.treatment,'pouch');
  assert.equal(preview.mediaType,'image/webp');
  const bytes=Buffer.from(preview.base64,'base64');
  const {data,info}=await sharp(bytes).raw().toBuffer({resolveWithObject:true});
  assert.equal(info.channels,4);
  assert.equal(info.width,info.height);
  assert.ok(JSON.stringify(res.data).length<4_200_000);
  const points=[[.424,.463],[.573,.507],[.46,.607]];
  const count=[0,0,0];
  for(let y=0,i=0;y<info.height;y++){
    for(let x=0;x<info.width;x++,i+=4) {
      const [r,g,b]=[data[i],data[i+1],data[i+2]];
      const mark=r>Math.max(g,b)+23?0:b>Math.max(r,g)+23?1:g>Math.max(b,r)+23?2:-1;
      if(mark<0 || data[i+3]<250) continue;
      const [u,v]=points[mark];
      assert.ok(Math.abs(x/info.width-u)<.032 && Math.abs(y/info.height-v)<.032,'stray coloured print');
      count[mark]++;
    }
  }
  assert.ok(count.every(n=>n>900),'lost a printed colour or clipped the sticker');
  assert.ok(data[4*(Math.round(info.height*.36)*info.width+Math.floor(info.width/2))]>230,'paper received the black fabric treatment');
  const approval=await call('upload-original',{photo:{base64:preview.base64,mimeType:preview.mediaType},approvedShot:true});
  assert.equal(approval.code,200);
  const saved=state.uploads[1][1];
  assert.ok(data.equals(await sharp(saved).raw().toBuffer()));
  assert.equal(state.generations,1);
  assert.equal(documents['/users/customer'].subscription.freeUsage.productShots,1);
});

test('unmatched styles and marks outside the sticker keep their own package',async()=>{
  const body={left:161,top:100,width:398,height:792};
  const check=async (cfg,clip=false)=>{
    const {data,info}=await sharp(await pouchPhoto(cfg)).raw().toBuffer({resolveWithObject:true});
    const alpha=Buffer.alloc(info.width*info.height,255);
    if(clip) for(let y=438;y<470;y++) alpha.fill(0,y*info.width,y*info.width+274);
    return Boolean(await studioPouch(data,info,body,alpha));
  };
  assert.equal(await check({}),true);
  assert.equal(await check({},true),false,'the edge of the foreground crosses the sticker');
  for(const cfg of [
    {seal:false}, {shift:68}, {paper:'#c93408'},
    {extra:'<rect x="271" y="793" width="176" height="41" fill="white"/>'},
    {extra:'<rect x="320" y="255" width="68" height="34" fill="#ff2333"/>'},
    {extra:'<circle cx="300" cy="257" r="10" fill="#692533"/>'},
    {extra:'<path d="M229 458 H287 V518 H229 Z" fill="#1e1f22"/>'},
  ]) assert.equal(await check(cfg),false,JSON.stringify(cfg));
  for (const [x,y] of [[300,285],[228,280],[356,236],[228,788],[300,805],[300,833],[300,860],
    [188,738],[190,354],[490,350],[213,317],[298,313],[280,770]]) {
    for (const size of [12,16,20]) {
      const extra=`<text x="${x}" y="${y}" font-size="${size}" fill="white">12/16</text>`;
      assert.equal(await check({extra}),false,extra);
    }
  }
});

test('straightening either direction of perspective keeps the top and bottom in frame',async()=>{
  const width=360,height=520;
  const data=Buffer.alloc(width*height*3,180);
  for(const [top,bottom] of [[0,40],[24,0]]) {
    const alpha=Buffer.alloc(width*height);
    for(let y=0;y<height;y++){
      const margin=Math.round(top+(bottom-top)*y/(height-1));
      alpha.fill(255,y*width+margin,(y+1)*width-margin);
    }
    const frame=await studioPhotograph(data,{width,height,channels:3},{left:0,top:0,width,height},alpha);
    assert.ok(frame,'straight package was rejected');
    assert.ok(Math.abs(frame.info.height-height)<=2,'projected depth moved one end of the label');
    assert.ok(Math.abs(frame.info.width-(width-top-bottom))<=3,'tapered edges stayed slanted');
  }
});

test('a multi-label studio photo retains both outside badges and the marks on its sticker',async()=>{
  const {state,call}=harness();
  const original=await pouchPhoto({extra:`
    <rect x="327" y="211" width="68" height="64" fill="#ff2333"/>
    <rect x="327" y="791" width="68" height="64" fill="#aaaaee"/>`});
  const photo={mimeType:'image/jpeg',base64:original.toString('base64')};
  const res=await call('preview',{previewFormat:'webp',previewStyle:'studio',photo});
  assert.equal(res.code,200);
  const preview=res.data.preview;
  assert.equal(preview.treatment,'studio');
  const {data,info}=await sharp(Buffer.from(preview.base64,'base64')).raw().toBuffer({resolveWithObject:true});
  assert.equal(info.channels,4);
  const counts={top:0,red:0,green:0,blue:0,bottom:0};
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]!==255) continue;
    const r=data[i],g=data[i+1],b=data[i+2],row=i/data.length;
    if(r>Math.max(g,b)+55) counts[row<.35?'top':'red']++;
    if(g>Math.max(r,b)+30) counts.green++;
    if(b>Math.max(r,g)+25) counts[row>.75?'bottom':'blue']++;
  }
  assert.ok(counts.top>3000 && counts.bottom>3000,'cropped an outside badge');
  assert.ok(counts.red>280 && counts.blue>280 && counts.green>280,'lost a sticker mark');
  assert.equal(state.uploads.length,0);
});

test('lossless approval keeps a dark box and all the print including a pale panel',async()=>{
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="820" height="780">
    <rect width="820" height="780" fill="#504639"/>
    <rect x="90" y="160" width="640" height="460" rx="22" fill="#191716"/>
    <rect x="90" y="261" width="640" height="11" fill="#fadd02"/>
    <rect x="140" y="325" width="540" height="205" fill="#e21b24"/>
    <rect x="163" y="378" width="180" height="110" fill="white"/>
    <text x="186" y="422" fill="#333" font-size="19">250g   12.16</text>
    <text x="357" y="438" fill="#ddad50" font-size="28">Fruit Cake</text>
    <text x="367" y="473" fill="#ddad50" font-size="10">Castillo / Red Bourbon</text>
  </svg>`);
  const input=await sharp(svg).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer();
  await verifyApproval(input,{left:130,top:318,width:560,height:222},{x:53,y:98});
});

if (process.env.BEAN_QA_PHOTOS) {
  test('the close-up roast stamp is not a usable front',async()=>{
    const image=await readFile(join(process.env.BEAN_QA_PHOTOS,'2-Photo-2.jpg'));
    await assert.rejects(shots.createProductShot(image),{statusCode:422});
    await assert.rejects(shots.createProductShot(image,{studio:true}),{statusCode:422});
  });
  test('Fruit Cake original preserves all 775,000 pixels around the foil label through approval',async()=>{
    const image=await readFile(join(process.env.BEAN_QA_PHOTOS,'3-Photo-3.jpg'));
    await verifyApproval(image,{left:535,top:2340,width:1550,height:500},{x:545,y:40});
  });
}

test('a flat image cannot masquerade as an approved transparent WebP',async()=>{
  const {call,state}=harness();
  const flat=await sharp(source).flatten().webp().toBuffer();
  const result=await call('upload-original',{approvedShot:true,photo:{base64:flat.toString('base64'),mimeType:'image/webp'}});
  assert.equal(result.code,400);
  assert.equal(state.uploads.length,0);
});

// Optional integration test. Never initialize the Admin SDK against a real
// project. Identity, plan and rate limiting are local fixtures.
if (process.env.BEAN_QA_EMULATOR === '1') {
  test('Firebase emulators preserve an approved image, its original and independent reservations',async t=>{
    const {FIRESTORE_EMULATOR_HOST:firestore,FIREBASE_STORAGE_EMULATOR_HOST:storage}=process.env;
    for(const host of [firestore,storage]){
      assert.match(host || '',/^127\.0\.0\.1:\d+$/);
      const port=Number(host.split(':')[1]);
      assert.ok(port>0 && port<65536);
    }
    process.env.STORAGE_EMULATOR_HOST='http://'+storage;
    const {initializeApp,deleteApp}=await import('firebase-admin/app');
    const {getStorage}=await import('firebase-admin/storage');
    const client=await import('firebase/app');
    const files=await import('firebase/storage');
    const {getFirestore}=await import('firebase-admin/firestore');
    const projectId='demo-autofill-qa';
    const config={projectId,storageBucket:projectId+'.appspot.com'};
    const app=initializeApp(config,'product-shot-test');
    const viewer=client.initializeApp(config,'product-shot-viewer');
    t.after(()=>deleteApp(app));
    t.after(()=>client.deleteApp(viewer));
    const {state,call}=harness();
    state.uid='photo-test-'+randomUUID();
    state.db=getFirestore(app);
    state.bucket=getStorage(app).bucket();
    // The Admin SDK sends anonymous v0 metadata reads to the emulator.
    // Read the URL as the owner under the real client Storage rules.
    const clientStorage=files.getStorage(viewer);
    files.connectStorageEmulator(clientStorage,'127.0.0.1',Number(storage.split(':')[1]),{mockUserToken:{sub:state.uid}});
    state.downloadUrl=file=>files.getDownloadURL(files.ref(clientStorage,file.name));
    const user=state.db.doc('users/'+state.uid);
    const bean=user.collection('beans').doc('coffee');
    const usage=user.collection('usage').doc('productShots');
    const other={createdAt:new Date().toISOString()};
    await user.set({subscription:{freeUsage:{aiScans:2}}});
    await bean.set({name:'Fruit Cake',roastDate:'2026-12-16'});
    await usage.set({reservations:{other},keep:true});
    const front=process.env.BEAN_QA_PHOTOS && await readFile(join(process.env.BEAN_QA_PHOTOS,'3-Photo-3.jpg'));
    const input=front ? {photo:{base64:Buffer.from(await cleanShotJpeg(front).arrayBuffer()).toString('base64'),
      mimeType:'image/jpeg'}} : {};
    const original=await call('upload-original',{writeMode:'if-empty',...input});
    assert.equal(original.code,200);
    const preview=await call('preview',{previewFormat:'webp',...input});
    assert.equal(preview.code,200);
    assert.deepEqual((await usage.get()).data().reservations,{other});
    assert.equal((await usage.get()).data().keep,true);
    assert.deepEqual((await user.get()).data().subscription.freeUsage,{aiScans:2,productShots:1});
    const payload={approvedShot:true,skipFirestoreWrite:true,
      photo:{mimeType:'image/webp',base64:preview.data.preview.base64}};
    const first=await call('upload-original',payload);
    assert.equal(first.code,200);
    assert.equal((await bean.get()).data().photoUrl,original.data.photoUrl);
    await bean.update({photoUrl:first.data.photoUrl});
    const second=await call('upload-original',payload);
    assert.equal(second.code,200);
    assert.notEqual(first.data.photoUrl,second.data.photoUrl);
    const saved=(await bean.get()).data();
    assert.equal(saved.photoUrl,first.data.photoUrl);
    assert.equal(saved.roastDate,'2026-12-16');
    assert.equal((await call('reprocess')).code,409);
    const download=async url=>{
      assert.equal(new URL(url).origin,'http://'+storage);
      const response=await fetch(url,{redirect:'error'});
      assert.equal(response.status,200);
      return Buffer.from(await response.arrayBuffer());
    };
    assert.equal((await sharp(await download(original.data.photoUrl)).metadata()).format,'jpeg');
    const file=await download(saved.photoUrl);
    if(front) await verifyPrint(front,file,{left:535,top:2340,width:1550,height:500},{x:545,y:40});
    const raw=bytes=>sharp(bytes).ensureAlpha().raw().toBuffer();
    assert.ok((await raw(file)).equals(await raw(Buffer.from(payload.photo.base64,'base64'))));
    const studio=await call('preview',{previewFormat:'webp',previewStyle:'studio',...input});
    assert.equal(studio.code,200);
    if(front)assert.equal(studio.data.preview.treatment,'studio');
    const visible=studio.data.preview.base64;
    const updated=await call('upload-original',{approvedShot:true,skipFirestoreWrite:true,
      photo:{mimeType:'image/webp',base64:visible}});
    assert.equal(updated.code,200);
    assert.equal((await bean.get()).data().photoUrl,saved.photoUrl);
    assert.ok(file.equals(await download(saved.photoUrl)));
    await bean.update({photoUrl:updated.data.photoUrl});
    const card=(await bean.get()).data();
    assert.equal(card.roastDate,'2026-12-16');
    assert.ok((await raw(await download(card.photoUrl))).equals(await raw(Buffer.from(visible,'base64'))));
    assert.deepEqual((await usage.get()).data().reservations,{other});
    assert.deepEqual((await user.get()).data().subscription.freeUsage,{aiScans:2,productShots:2});
    assert.equal((await call('delete')).code,200);
    const [remaining]=await state.bucket.getFiles({prefix:'users/'+state.uid+'/bean-photos/'});
    assert.equal(remaining.length,0);
  });
}
