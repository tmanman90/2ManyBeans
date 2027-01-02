import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import sharp from 'sharp';

// Run the actual route, including validation, quota reservations, normalization
// and upload path choice. Only provider, database and storage calls are fakes.
const providers = {
  'openai': `
    export const toFile = async image=>image;
    export default class OpenAI {
      images = {edit:async () => {state.generations++;return {data:[{b64_json:state.output}]};}};
    }`,
  'cors-auth': `
    export const withCorsAuth = handler=>handler;
    export const enforceUserRateLimit = async (id,rule)=>{state.rates.push(rule.key);};
    export const getDb = ()=>state.db;
    export const getStorageBucket = ()=>({file:path=>({path,save:async buffer=>state.uploads.push([path,buffer.length])})});
    export const adminGetDownloadURL = async file=>'https://example.org/'+file.path;`,
  'costLogger': 'export function logApiUsage(){}',
  'checkEntitlement': 'export const checkEntitlement = async ()=>({pro:false});',
};
const {outputFiles} = await build({
  entryPoints:['api/product-shot.js'],bundle:true,platform:'node',format:'cjs',write:false,
  external:['sharp'], define:{'process.env.OPENAI_API_KEY':'undefined'},
  plugins:[{name:'local-fixtures',setup(b){
    b.onResolve({filter:/^(?:openai|.*\/(?:cors-auth|costLogger|checkEntitlement)\.js)$/},({path})=>({
      path:path.split('/').pop().replace('.js',''),namespace:'stub',
    }));
    b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:providers[path]}));
  }}],
});
const source = await readFile('public/images/demo/bags/cafen-bag-t.webp');
const output = (await sharp(source).resize(200,200).png().toBuffer()).toString('base64');

function harness() {
  const documents = {};
  const ref = (path='')=>({
    collection:key=>({doc:id=>ref(path+'/'+key+'/'+id)}), path,
    update:async patch=>{documents[path]={...documents[path],...patch};},
  });
  const state = {
    rates:[],uploads:[],generations:0,output,
    db:{...ref(),runTransaction:fn=>fn({
      get:async r=>({data:()=>documents[r.path]}),
      set:(r,patch)=>{documents[r.path]={...documents[r.path],...patch};},
    })},
  };
  const module = {exports:{}};
  new Function('module','require','state',outputFiles[0].text)(module,createRequire(import.meta.url),state);
  const call = async (action,changes={}) => {
    const response = {headers:{},status(code){this.code=code;return this;},setHeader(k,v){this.headers[k]=v;},json(data){this.data=data;}};
    const body = {action,beanId:'coffee',photo:{base64:source.toString('base64'),mimeType:'image/webp'},...changes};
    await module.exports.default({body},response,{uid:'customer'});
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
