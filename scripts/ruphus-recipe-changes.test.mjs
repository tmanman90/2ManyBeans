import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { recipeChanges } from '../src/lib/ruphus/recipeChanges.js';

test('recipe history distinguishes a new save, changes in pours, and a grind adjustment', () => {
  assert.match(recipeChanges(null, {})[0], /first recipe/);
  const recipe = (start, lift) => ({
    steps: [{ name: 'Third pour', timeSeconds: start }, { name: 'Lift the dripper', timeSeconds: lift }],
    guideTargetSeconds: lift,
  });
  assert.deepEqual(recipeChanges(recipe(90, 165), recipe(75, 110)), ['Third pour · 1:30 → 1:15', 'Lift · 2:45 → 1:50']);
  assert.deepEqual(recipeChanges({ grindSize: { setting: '7' } }, { grindSize: { setting: '6.6' } }), ['Grind · 7 → 6.6']);
});

test('the phone banner only reads matching revisions on demand and keeps Undo', async t => {
  const bundle = await build({
    stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { RecipeProvenanceStrip } from './src/components/RecipeProvenanceStrip.jsx';
      const root = createRoot(document.querySelector('main'));
      window.reads = [];
      window.show = (revisionId, source = 'apply') => root.render(<RecipeProvenanceStrip
        coffeeId="my-coffee" provenance={{ revisionId, source, slotKey: 'v60_hot' }}
        onUndo={() => window.show(null, 'undo')} />);
      window.show('revision_123');
    ` },
    jsx: 'automatic', bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'local-revisions', setup(builder) {
      builder.onResolve({ filter: /^(firebase\/firestore|\.\.\/\.\.\/firebase\.js)$/ }, args => ({ path: args.path, namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `
        export const auth = {currentUser:{uid:'me'}}, db = {};
        export function doc(db, ...parts) { window.reads.push(parts.join('/')); return parts.at(-1); }
        export async function getDoc(id) {
          return {data: () => ({ownerId:'me', coffeeId:id === 'wrong' ? 'another' : 'my-coffee',
            slotKey:'v60_hot', parentId:'previous', snapshot:{steps:[{name:'Lift the dripper'}], guideTargetSeconds:id === 'previous' ? 165 : 110}})};
        }` }));
    } }],
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  page.setDefaultTimeout(4000);
  await page.setContent('<main></main>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const banner = page.locator('[data-recipe-provenance]');
  assert.match(await banner.innerText(), /Personalized by Ruphus/);
  assert.doesNotMatch(await banner.innerText(), /revision_|v60_hot/);
  assert.deepEqual(await page.evaluate(() => window.reads), []);
  await page.getByText('View changes').click();
  await page.getByText('Lift · 2:45 → 1:50').waitFor();
  assert.deepEqual(await page.evaluate(() => window.reads), ['users/me/recipeRevisions/revision_123', 'users/me/recipeRevisions/previous']);
  assert.ok(await banner.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.getByText('Hide changes').click();
  await page.evaluate(() => window.show('wrong', 'promote'));
  await page.getByText('View changes').click();
  await page.getByRole('alert').waitFor();
  assert.doesNotMatch(await banner.innerText(), /2:45/);
  await page.getByText('Undo', { exact: true }).click();
  await banner.waitFor({ state: 'detached' });
});
