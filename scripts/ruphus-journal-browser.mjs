import assert from 'node:assert/strict';
import { join } from 'node:path';
import { cupFixture } from './ruphus-journal-live.mjs';
import { coachingCup } from './fixtures/pour-coaching.mjs';
import { recordBrew } from '../api/_lib/brewJournal.js';
import { getFirestore } from 'firebase-admin/firestore';

export async function journalBrowser({ test, page, button, input, account, read, output, requests, agentBodies, relaunch }) {
  const { id } = test;
  // A time of day such as 12:10 PM can also contain the duration "2:10".
  const waveBrew = time => page.getByRole('button', { name: /Kalita Wave 155/ })
    .filter({ has: page.getByText(time, { exact: true }) });
  const history = account.collection('brewHistory');
  const tastings = account.collection('tastings');
  const screenshot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(process.env.RUPHUS_AXE_PATH ? 900 : 380);
    if (process.env.RUPHUS_AXE_PATH && !test.webkit) {
      if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ path: process.env.RUPHUS_AXE_PATH });
      const violations = await page.evaluate(async () => {
        const result = await window.axe.run(document.querySelector('[role="dialog"]') || document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        });
        return result.violations.map(item => [item.id, item.nodes.slice(0, 8).map(n => [n.target.join(' '), n.failureSummary.slice(0, 160)])]);
      });
      const smallTargets = await page.evaluate(() => {
        const scope = document.querySelector('[role="dialog"]') || document;
        return [...scope.querySelectorAll('a[href],button,input,textarea,select,[role="button"]')].flatMap(element => {
          const box = (element.closest('label') ?? element).getBoundingClientRect();
          if (!box.width || !box.height || Math.min(box.width, box.height) >= 43.99) return [];
          return [[(element.getAttribute('aria-label') || element.textContent || element.tagName).slice(0, 30),
            Math.round(box.width), Math.round(box.height)]];
        }).slice(0, 10);
      });
      output({ test: id, screen: name, violations, smallTargets });
      assert.deepEqual(violations, [], id + ' accessibility check on ' + name);
      assert.deepEqual(smallTargets, [], id + ' touch targets on ' + name);
    }
    if (process.env.PROOF) await page.screenshot({ path: join(process.env.PROOF, id + '-' + name + '.png'), animations: 'disabled', scale: 'css' });
    const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(width <= 1, 'Page overflows by ' + width);
  };
  const send = async text => {
    await input.fill(text);
    const finished = page.waitForResponse(res => res.url().endsWith('/api/ruphus-agent'), { timeout: 80000 });
    await input.press('Enter');
    const res = await finished;
    assert.equal(res.status(), 200);
    await page.waitForFunction(() => !document.querySelector('textarea:disabled'));
    const frames = agentBodies.get(res.request()).split('\n').filter(Boolean).map(line => JSON.parse(line));
    const terminal = frames.find(frame => frame.type === 'turn_completed');
    output({ test: id, question: text, response: terminal?.text });
    assert.ok(terminal);
    return terminal;
  };
  if (test.uiFlight) {
    const { flightBrowser } = await import('./ruphus-flight-browser.mjs');
    try { return await flightBrowser({ test, page, button, send, screenshot, tastings, relaunch }); }
    catch (error) {
      await screenshot('failed').catch(() => {});
      throw error;
    }
  }
  const base = (await read('jar2')).handBrewRecipes.kalita;
  const recordCount = async () => (await history.get()).size;
  const openGrind = async () => {
    await page.getByRole('button', { name: 'Kalita Wave Recipe', exact: true }).nth(1).click();
    const edit = page.getByRole('button', { name: /^Edit grind/ });
    await edit.waitFor();
    await edit.scrollIntoViewIfNeeded();
    await screenshot('recipe');
    await edit.click();
    return page.getByLabel('Grind setting');
  };
  if (id === 'uimanual' || id === 'uiguided') {
    const guided = id === 'uiguided';
    let cup;
    if (guided) {
      await openGrind();
      await page.getByLabel('Grind setting').fill('7.6');
      await button('Use for this brew').click();
      await button('Start brew timer').click();
      await button('Finish brew').click();
      await button('Guided tasting').click();
      cup = (await history.get()).docs[0].data();
      await page.getByText('Hot Kalita', { exact: true }).last().waitFor();
      assert.equal(await page.getByLabel('Tasting method').count(), 0, 'Never detach a timed cup by changing its brewer');
      await page.locator('img[alt="Professor Ruphus"]:visible').last().evaluate(image => image.decode());
      await screenshot('guide');
      await button('or log a tasting manually').click();
      assert.equal(await page.locator('select:visible').count(), 0);
    } else {
      await button('Tasting').click();
      await button('Log manually').click();
      await page.locator('select:visible').first().selectOption('jar2');
    }
    await page.locator('textarea:visible').last().fill('Soft pear and cocoa');
    await screenshot('manual');
    await button('Save Tasting').click();
    await button('Save Tasting').waitFor({ state: 'hidden' });
    const saved = await tastings.get();
    assert.equal(saved.size, 1);
    const note = saved.docs[0].data();
    assert.equal(note.beanId, 'jar2');
    assert.equal(note.notes, 'Soft pear and cocoa');
    assert.equal(note.brewSessionId, cup?.sessionId);
    if (guided) assert.equal(note.cupContext.method, 'kalita_hot');
    await screenshot('review');
    return { guided, manual: true, exact: true };
  }
  if (id === 'uiscale' || id === 'uifailbrew') {
    const scale = id === 'uiscale';
    if (scale) await page.clock.install();
    await page.getByRole('button', { name: 'Kalita Wave Recipe', exact: true }).nth(1).click();
    await button('Start brew timer').click();
    if (scale) {
      await button('Connect a scale').click();
      await page.getByText('Acaia Lunar').waitFor();
      await page.getByRole('button', { name: 'Connect', exact: true }).first().click();
      await button('Tare').click();
      for (let i = 0; i < 120; i++) {
        await page.clock.fastForward(850);
        await page.clock.runFor(150);
      }
      await screenshot('pour');
    }
    await button(scale ? 'Dripper Lifted' : 'Finish brew').click();
    if (!scale) {
      await button('Try Again').waitFor();
      assert.equal(await recordCount(), 1);
      assert.equal(await button('Chat with Ruphus').count(), 0);
      await button('Done').click();
      await button('Stay').click();
      await screenshot('interrupted');
      await button('Try Again').click();
    }
    await button('Chat with Ruphus').waitFor();
    await screenshot('saved');
    assert.equal(await recordCount(), 1);
    const cup = (await history.get()).docs[0].data();
    if (scale) {
      await page.getByText('Recipe grind ' + cup.plan.grind, { exact: false }).waitFor();
      assert.equal(cup.scaleSummary.protocol, 'fake');
      assert.equal(cup.scaleSummary.perStep.length, 3);
      assert.ok(cup.scaleSummary.finalWaterG >= 235);
      await button('Chat with Ruphus').click();
      await button('Quick review').waitFor();
      await screenshot('chat');
      const answer = await send('What was my actual final weight and dose?');
      assert.match(answer.text, /240/);
    }
    return { scale, retry: !scale, saved: true };
  }
  if (id === 'uigrind' || id === 'uitimerreview') {
    const trial = id === 'uitimerreview';
    const field = await openGrind();
    await field.fill('7.6');
    await screenshot('editor');
    await button(trial ? 'Use for this brew' : 'Save to this bean’s recipe').click();
    await field.waitFor({ state: 'hidden', timeout: 6000 });
    await page.getByRole('button', { name: /^Edit grind, 7\.6/ }).waitFor();
    if (!trial) {
      const changed = (await read('jar2')).handBrewRecipes.kalita;
      assert.equal(String(changed.grindSize.setting), '7.6');
      assert.equal(changed.coffeeGrams, base.coffeeGrams);
      assert.equal(changed.waterGrams, base.waterGrams);
      await page.reload();
      const reopened = await openGrind();
      assert.equal(await reopened.inputValue(), '7.6');
      return { reopened: true };
    }
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    await button('Start brew timer').click();
    await button('Finish brew').click();
    await button('Chat with Ruphus').waitFor();
    await screenshot('timer');
    assert.equal(await recordCount(), 1);
    const cup = (await history.get()).docs[0].data();
    assert.equal(cup.actualGrind, '7.6');
    assert.equal(cup.plan.grind, String(base.grindSize.setting));
    await button('Chat with Ruphus').click();
    await button('Quick review').waitFor();
    await screenshot('intro');
    await button('Quick review').click();
    await page.getByText(/What should I log/).last().waitFor();
    const result = await send('Sweet cocoa but still slightly muted. 4/5.');
    assert.ok(result.tastingId);
    const review = (await tastings.doc(result.tastingId).get()).data();
    assert.equal(review.brewSessionId, cup.sessionId);
    assert.equal(review.beanId, 'jar2');
    assert.equal(review.rating, 4);
    await button('View review').click();
    await page.getByText(/Sweet cocoa/).last().waitFor();
    await screenshot('review');
    await button('View brew').click();
    await page.getByText(/Used 7.6/).waitFor();
    assert.ok(await page.getByRole('button', { name: /View review/ }).count());
    return { summary: true, chat: true, short: true, backlink: true };
  }
  if (id === 'uipourday') {
    const noon = new Date();
    noon.setDate(noon.getDate() - 1);
    noon.setHours(12, 0, 0, 0);
    const first = coachingCup({ createdAt: +noon });
    const later = coachingCup({ sessionId: 'later', createdAt: +noon + 3600000, confirmed: false });
    for (const cup of [first, later]) await recordBrew(getFirestore(), account, cup);
    await button('Chat').click();
    const choice = await send('When did I lift on the 15g V60 for jar 2 yesterday?');
    assert.deepEqual(choice.brewMatches?.map(m => m.sessionId), [later.event.sessionId, first.event.sessionId]);
    const options = page.getByRole('button', { name: /View brew/ });
    await options.last().waitFor();
    assert.equal(await options.count(), 2);
    await screenshot('choices');
    await options.last().click();
    await page.getByRole('row', { name: /Lifted.*24s after 225 g alert.*1:43/ }).waitFor();
    await page.getByText('Scale', { exact: true }).waitFor();
    await screenshot('chosen');
    assert.equal(await recordCount(), 2);
    return { matchedDay: true };
  }
  if (id === 'uipourcoach' || id === 'uipourcompact') {
    const compact = id === 'uipourcompact';
    if (compact) await page.setViewportSize({ width: 320, height: 568 });
    const cup = coachingCup();
    await recordBrew(getFirestore(), account, cup);
    const before = (await history.doc(cup.event.sessionId).get()).data();
    await button('Tasting').click();
    const item = page.getByRole('button', { name: /V60/ }).filter({ hasText: '1:43' });
    await item.click();
    const row = page.getByRole('row', { name: /Lifted/ });
    await row.waitFor();
    assert.deepEqual(await row.locator('th, td').allTextContents(), ['Lifted', '24s after 225 g alert', '1:43']);
    await page.getByText(/briefly read 232 g/).scrollIntoViewIfNeeded();
    await screenshot('lift');
    const enlarged = await page.addStyleTag({ content: ':root { font-size: 34px !important; }' });
    // Let WebKit reflow the modal and restore its scroll anchor at 200%.
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.brew-lift')).fontSize) >= 26);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await page.waitForFunction(() => {
      const row = document.querySelector('.brew-lift');
      row.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = row.getBoundingClientRect();
      return row.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    });
    await screenshot('large');
    assert.ok(await row.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    }), 'Lift row must remain visible at enlarged text');
    assert.ok(await row.evaluate(el => el.closest('table').scrollWidth <= el.closest('table').parentElement.clientWidth + 1));
    await enlarged.evaluate(node => node.remove());
    await button('Chat with Ruphus').click();
    await button('Coach my pours').waitFor();
    await button('Quick review').waitFor();
    await screenshot('opening');
    if (!compact) {
      const reply = page.waitForResponse(res => res.url().endsWith('/api/ruphus-agent'), { timeout: 80000 });
      await button('Coach my pours').click();
      const response = await reply;
      assert.equal(response.status(), 200);
      const frames = agentBodies.get(response.request()).trim().split('\n').map(line => JSON.parse(line));
      const answer = frames.find(f => f.type === 'turn_completed')?.text;
      output({ test: id, answer });
      assert.match(answer, /(?:third|last|final|pour 3)/i);
      assert.ok(!frames.some(f => f.type === 'artifact_ready'));
      await page.waitForFunction(() => !document.querySelector('textarea:disabled'));
      await screenshot('answer');
    }
    assert.deepEqual((await history.doc(cup.event.sessionId).get()).data(), before);
    return { coaching: true };
  }
  const yesterday = cupFixture(base, { createdAt: Date.now() - 86400000 });
  const today = cupFixture(base, { measured: false, duration: 121000, grind: '7.6' });
  for (const cup of [yesterday, today]) await recordBrew(getFirestore(), account, cup);
  if (id.startsWith('uicontrol')) {
    const { verifyAppControls } = await import('./ruphus-controls-browser.mjs');
    return verifyAppControls({ id, page, send, screenshot, button, waveBrew, yesterday, today, read, base, history, tastings, requests });
  }
  if (id === 'uirevisit') {
    await account.collection('tastings').doc('yesterday').set({
      beanId: 'jar2', notes: 'Sweet cocoa but slightly flat', rating: 4,
      date: new Date(yesterday.event.createdAt).toISOString().slice(0,10), brewSessionId: yesterday.event.sessionId,
    });
    await history.doc(yesterday.event.sessionId).update({ actualGrind: '7.6' });
    await button('Tasting').click();
    await waveBrew('2:01').click();
    await button('Chat with Ruphus').click();
    await button('Quick review').waitFor();
    const feedback = await send('Better today but still a little flat. What changed since yesterday?');
    assert.match(feedback.text, /2:10|130[ -]sec|9[ -]sec|nine sec|7\.6/);
    await send('More sweet than sour. A little watery. Keep the 15 g dose and try 225 g. Show me that card.');
    await button('View recipe').waitFor();
    await screenshot('advice');
    await button('View recipe').click();
    await page.getByText('225g', { exact: true }).first().waitFor();
    await screenshot('proposal');
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    await button('Save recipe').click();
    await button('Undo').waitFor();
    const saved = (await read('jar2')).handBrewRecipes.kalita;
    assert.equal(saved.waterGrams, 225);
    assert.equal(saved.coffeeGrams, 15);
    assert.equal((await history.doc(today.event.sessionId).get()).data().plan.waterG, 240);
    assert.equal((await history.get()).size, 2);
    assert.equal((await tastings.get()).size, 1);
    await screenshot('saved');
    return { proposed: true, persisted: true, waterG: saved.waterGrams };
  }
  if (id === 'uibean') { // Per-bean shortcut exercises the same brew details.
    await page.getByText('774 Ethiopia Sky Project Pearl', { exact: true }).first().click();
    await button('View brew history').waitFor();
    await screenshot('bean');
    await button('View brew history').click();
    await button('Clear brew filters').waitFor();
    await screenshot('filtered');
  } else await button('Tasting').click();
  const row = waveBrew('2:10');
  await row.waitFor();
  await screenshot('tasting');
  await page.getByLabel('Search brews').fill('missing');
  await button('Clear filters').click();
  await button('Filter brews').click();
  await page.getByRole('combobox', { name: 'Brewer' }).selectOption('Kalita Wave 155');
  await page.getByLabel('Brew date').fill('2001-01-01');
  await page.getByText(/No matching brews/).waitFor();
  await button('Clear brew filters').click();
  await row.scrollIntoViewIfNeeded();
  await screenshot('history');
  await row.click();
  await button('Brew again').waitFor();
  await screenshot('details');
  await page.getByRole('img', { name: 'Pour curve' }).scrollIntoViewIfNeeded();
  await screenshot('curve');
  if (id === 'uihistory' || id === 'uihistorysmall') {
    // The browser replay mirrors the 2x journal type checked on the iOS simulator.
    const enlarged = await page.addStyleTag({ content: ':root { font-size: 34px !important; }' });
    try {
      const table = page.getByRole('table', { name: 'Pour targets and measurements' });
      await table.getByText('1:37').scrollIntoViewIfNeeded();
      await screenshot('large-text');
      assert.ok(await table.evaluate(node => node.scrollWidth <= node.parentElement.clientWidth + 1
        && parseFloat(getComputedStyle(node).fontSize) >= 25));
      for (const title of ['Chat with Ruphus', 'Brew again']) {
        assert.ok(await button(title).evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      }
    } finally {
      await enlarged.evaluate(node => node.remove());
    }
  }
  const details = await page.locator('body').innerText();
  for (const part of ['241 g', '240 g', '2:10', '1:37', '5.3', '9.6']) assert.ok(details.includes(part), part);
  if (id === 'uiattached') {
    await button('Chat with Ruphus').click();
    await button('Quick review').waitFor();
    const saved = await send('Log a short review. Sweet and bright, 4/5.');
    assert.ok(saved.tastingId);
    await button('View review').click();
    await button('View brew').click();
    await page.getByText(/View review · 4/).waitFor();
    await button('Chat with Ruphus').click();
    await page.getByRole('region', { name: 'Selected brew' }).getByText(/Sweet and bright/).waitFor();
    assert.equal(await button('Quick review').count(), 0);
    await screenshot('linked');
    await input.fill('Rate this cup');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('dialog').getByText(/Sweet and bright/).waitFor();
    const records = await tastings.get();
    assert.equal(records.size, 1);
    assert.equal(records.docs[0].data().brewSessionId, yesterday.event.sessionId);
    return { saved: true, reopened: true };
  }
  if (id === 'uifullreview') {
    await button('Chat with Ruphus').click();
    await button('Full review').click();
    await page.getByText(/What did you smell/).last().waitFor();
    for (const text of ['Orange blossom', 'Juicy and round', 'Lemon', 'Sugar cane', 'Silky', 'Sweet tea', 'Keep the grind']) {
      await send(text);
    }
    await button('3 out of 5').click();
    await button('Add half a bean').click();
    await screenshot('rating');
    await button('Save review').click();
    await button('View review').click();
    const saved = await tastings.get();
    assert.equal(saved.size, 1);
    assert.equal(saved.docs[0].data().rating, 3.5);
    await page.getByRole('dialog').getByText('Orange blossom').waitFor();
    await screenshot('full');
    await page.getByRole('dialog').getByText('Keep the grind').scrollIntoViewIfNeeded();
    await screenshot('finish');
    await button('Edit').click();
    const input = page.locator('textarea:visible').last();
    await input.fill('Beautiful as it cooled');
    await button('Save').click();
    await input.waitFor({ state: 'hidden' });
    await page.getByText(/Beautiful as it cooled/).first().waitFor();
    assert.equal((await saved.docs[0].ref.get()).data().notes, 'Beautiful as it cooled');
    assert.equal((await tastings.get()).size, 1);
    return { full: true, edited: true };
  }
  if (id === 'uicupreport') {
    await button('Chat with Ruphus').click();
    await button('Full review').waitFor();
    const opening = page.getByRole('region', { name: 'Selected brew' });
    await opening.getByText('Recipe grind').waitFor();
    await opening.getByText('8', { exact: true }).waitFor();
    await screenshot('intro');
    const result = await send('The cup is sweet and balanced with a long finish. I actually used 7.2 on my Ode.');
    assert.equal(result.brewMatches?.[0]?.sessionId, yesterday.event.sessionId);
    assert.equal(result.journalUndo?.kind, 'grind');
    const link = page.getByRole('button', { name: /Grind used 7\.2.*View brew/ });
    await link.waitFor();
    await link.getByText('Saved to brew log').waitFor();
    await screenshot('logged');
    await page.getByRole('button', { name: /Undo.*grind/i }).click();
    await page.getByText(/Removed the grind correction/).waitFor();
    assert.ok(!(await history.doc(yesterday.event.sessionId).get()).data().actualGrind);
    assert.ok(!(await history.doc(today.event.sessionId).get()).data().actualGrind);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    await screenshot('undo');
    return { mixedFeedback: true, plan: true, undo: true };
  }
  if (id === 'uicorrectgrind') {
    await button('Chat with Ruphus').click();
    await button('Full review').waitFor();
    const result = await send('I ended up brewwing that one with a 7.2 grind size can u update in the log');
    assert.equal(result.brewMatches[0].sessionId, yesterday.event.sessionId);
    assert.equal(result.brewMatches[0].grind, '7.2');
    assert.equal((await tastings.get()).size, 0);
    const receipt = () => page.getByRole('button', { name: /Grind used 7\.2.*View brew/ });
    await receipt().waitFor();
    await screenshot('receipt');
    page = await relaunch();
    await page.getByRole('button', { name: 'Chat', exact: true }).last().click();
    await receipt().click();
    await page.getByText(/Used 7\.2/).waitFor();
    await screenshot('detail');
    assert.equal((await history.doc(yesterday.event.sessionId).get()).data().actualGrind, '7.2');
    assert.equal((await history.doc(today.event.sessionId).get()).data().actualGrind, undefined);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { edited: true, reloaded: true };
  }
  if (id === 'uijournalchat') {
    await button('Chat with Ruphus').click();
    await button('Full review').waitFor();
    await screenshot('intro');
    const result = await send('How much did I actually pour and when did I reach my final target?');
    assert.match(result.text, /241/);
    assert.match(result.text, /1:37|97 sec/);
    assert.equal((await tastings.get()).size, 0);
    const saved = await send('Log this one. Chocolate and a long finish. 4/5. I used 7.6 instead of 8.');
    assert.ok(saved.tastingId);
    assert.equal((await tastings.doc(saved.tastingId).get()).data().brewSessionId, yesterday.event.sessionId);
    await button('View review').waitFor();
    await screenshot('chat');
    await send('Recreate my best brew for this bean.');
    const hit = page.getByRole('button', { name: /View brew$/ }).last();
    await hit.waitFor();
    await screenshot('lookup');
    await hit.click();
    await page.getByText(/Used 7.6/).waitFor();
    await button('Brew again').click();
    await button('Finish brew').click();
    await button('Done').click();
    const repeated = (await history.get()).docs.find(doc => ![yesterday.event.sessionId, today.event.sessionId].includes(doc.id))?.data();
    assert.equal(repeated?.plan.grind, '7.6');
    assert.equal(repeated?.actualGrind, undefined);
    return { actuals: true, chat: true, attached: true, best: true };
  }
  await page.getByRole('button', { name: /Record grind/ }).click();
  await button('Finer').click();
  assert.equal(await page.getByLabel('Grind setting').inputValue(), '7.6');
  await screenshot('adjust');
  if (id === 'uisaveboth') {
    await button('Update brew and saved recipe').click();
    await page.getByText(/Used 7.6/).waitFor();
    await page.getByLabel('Grind setting').waitFor({ state: 'hidden' });
    const changed = await read('jar2');
    assert.equal(String(changed.handBrewRecipes.kalita.grindSize.setting), '7.6');
    assert.equal((await history.doc(yesterday.event.sessionId).get()).data().actualGrind, '7.6');
    assert.equal((await history.doc(today.event.sessionId).get()).data().actualGrind, undefined);
    const currentV60 = changed.handBrewRecipes.v60;
    assert.notEqual(currentV60?.device, 'kalita');
    return { corrected: true, saved: true };
  }
  await button('Update this brew').click();
  await page.getByText(/Used 7.6/).waitFor();
  await screenshot('corrected');
  assert.equal((await history.doc(yesterday.event.sessionId).get()).data().actualGrind, '7.6');
  assert.equal((await history.doc(today.event.sessionId).get()).data().actualGrind, undefined);
  assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
  await button('Brew again').click();
  await button('Finish brew').click();
  await button('Chat with Ruphus').waitFor();
  await button('Done').click();
  assert.equal(await recordCount(), 3);
  await button('Reviews').click();
  await screenshot('reviews');
  assert.equal((await tastings.get()).size, 0);
  assert.ok(!requests.some(([, , code]) => code >= 400));
  return { filters: true, actuals: true, corrected: true, repeat: true };
}
