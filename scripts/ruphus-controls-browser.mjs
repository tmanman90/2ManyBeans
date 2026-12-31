import assert from 'node:assert/strict';
import { appControlLabel } from '../src/lib/ruphus/appActions.js';

export async function verifyAppControls({ id, page, send, screenshot, button, waveBrew, yesterday, today, read, base, history, tastings, requests }) {
  const card = async (message, kind, beanId) => {
    const result = await send(message);
    assert.equal(result.appAction?.kind, kind);
    if (beanId) assert.equal(result.appAction.beanId, beanId);
    const label = appControlLabel(result.appAction);
    const control = page.getByRole('button', { name: new RegExp('^' + label) }).last();
    await control.waitFor();
    await screenshot(kind);
    await control.click();
    return result;
  };
  const dialog = page.getByRole('dialog');
  const openChat = async () => {
    await button('Chat').click();
    await page.getByPlaceholder('Ask Professor Ruphus...').waitFor();
  };
  if (id === 'uicontrolmachine') {
    await openChat();
    const before = await read('jar2');
    assert.ok(!before.aidenLink);
    await card('Open the saved Aiden profile for jar 2 so I can look at it. No changes.', 'open_recipe', 'jar2');
    await dialog.getByText('Pearl on Aiden').first().waitFor();
    await screenshot('aiden');
    assert.deepEqual(await read('jar2'), before);
    assert.ok(requests.every(([path]) => path === '/api/ruphus-agent'));
    return { cached: true, noPush: true };
  }
  if (id === 'uicontrolbean') {
    await openChat();
    const first = await read('jar1');
    await card('Open the coffee editor for jar 2 so I can fix its name', 'edit_bean', 'jar2');
    const name = dialog.getByLabel('Coffee name', { exact: true });
    assert.equal(await name.inputValue(), '774 Ethiopia Sky Project Pearl');
    await name.fill('774 Sky Project');
    await screenshot('edit');
    await button('Save Changes').click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await read('jar2')).name, '774 Sky Project');
    assert.deepEqual(await read('jar1'), first);
    return { correctBean: true };
  }
  if (id === 'uicontrolquick') {
    await openChat();
    await card('Take me to Quick Recipe so I can brew a coffee without adding it to my inventory.', 'quick_recipe');
    await dialog.waitFor();
    await screenshot('quick');
    assert.match(await dialog.innerText(), /quick recipe|coffee bag|scan/i);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { quick: true };
  }
  if (id === 'uicontroljar') {
    await openChat();
    const first = await read('jar1');
    await card('Return jar 2 to inventory', 'return_bag', 'jar2');
    await dialog.getByRole('button', { name: 'Return to inventory' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await read('jar2')).status, 'SEALED');
    await openChat();
    await page.getByText(/774 Ethiopia Sky Project Pearl · Now in inventory/).waitFor();
    assert.equal(await page.getByRole('button', { name: /^Return to inventory/ }).count(), 0);
    await card('Please move 774 Ethiopia Sky Project Pearl from inventory back into an empty jar.', 'choose_jar', 'jar2');
    assert.equal(await dialog.getByRole('button', { name: 'Jar 1', exact: true }).count(), 0);
    await dialog.getByRole('button', { name: 'Jar 2', exact: true }).click();
    await screenshot('choose');
    await dialog.getByRole('button', { name: 'Open in Jar 2' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await read('jar2')).jarSlot, 2);
    assert.equal((await read('jar2')).status, 'ACTIVE');
    assert.deepEqual(await read('jar1'), first);
    return { occupiedProtected: true, opened: true };
  }
  if (id === 'uicontrolbag') {
    await openChat();
    await card('Let’s freeze the beans in jar 2', 'freeze_bag', 'jar2');
    await dialog.getByText('774 Ethiopia Sky Project Pearl').waitFor();
    await screenshot('confirm');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(!(await read('jar2')).frozenAt);
    await page.getByRole('button', { name: /^Freeze coffee/ }).click();
    await dialog.getByRole('button', { name: 'Freeze coffee' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok((await read('jar2')).frozenAt);
    assert.ok(!(await read('jar1')).frozenAt);
    await openChat();
    await card('Thaw the coffee in jar 2 now please', 'thaw_bag', 'jar2');
    await dialog.getByRole('button', { name: 'Thaw coffee' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(!(await read('jar2')).frozenAt);
    await openChat();
    await card('Put the bag in jar 2 back in my inventory please', 'return_bag', 'jar2');
    await dialog.getByRole('button', { name: 'Return to inventory' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await read('jar2')).status, 'SEALED');
    await openChat();
    await card('I finished the bag in jar 1. Mark it finished for me', 'finish_bag', 'jar1');
    await dialog.getByRole('button', { name: 'Finish bag' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await read('jar1')).status, 'FINISHED');
    assert.equal((await read('jar2')).status, 'SEALED');
    await openChat();
    await card('Restore Alo Zero Wash from the archive to inventory please.', 'restore_bag', 'jar1');
    assert.equal((await read('jar1')).status, 'FINISHED');
    await dialog.getByRole('button', { name: 'Restore from archive' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const restored = await read('jar1');
    assert.equal(restored.status, 'SEALED');
    assert.equal(restored.finishDate, null);
    assert.equal(restored.jarSlot, null);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { cancel: true, frozen: true, thawed: true, returned: true, finished: true };
  }
  if (id === 'uicontrolgear') {
    await openChat();
    await card('Where can I switch which coffee grinder I own? Take me there', 'equipment');
    const gear = page.getByRole('heading', { name: 'Equipment' });
    await gear.waitFor();
    await screenshot('gear');
    const rect = await gear.boundingBox();
    assert.ok(rect.y > 0 && rect.y < 400);
    await button('Done').click();
    await card('Take me to the manual tasting form for jar 2', 'manual_tasting', 'jar2');
    const notes = page.getByLabel('Notes', { exact: true });
    await notes.fill('Sweet cherry finish');
    await screenshot('manual');
    await button('Save Tasting').click();
    await button('Save Tasting').waitFor({ state: 'hidden' });
    const reviews = await tastings.get();
    assert.equal(reviews.size, 1);
    assert.equal(reviews.docs[0].data().beanId, 'jar2');
    assert.equal(reviews.docs[0].data().notes, 'Sweet cherry finish');
    assert.ok(!reviews.docs[0].data().brewSessionId);
    return { gear: true, manual: true };
  }
  if (id === 'uicontroltimer') {
    await openChat();
    await card('Can you bring up the timer for my saved hot Kalita recipe in jar 2?', 'open_timer', 'jar2');
    await button('Finish brew').waitFor();
    await screenshot('timer');
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { timer: true };
  }
  await button('Tasting').click();
  await waveBrew('2:10').click();
  await button('Chat with Ruphus').click();
  await button('Quick review').waitFor();
  if (id === 'uicontrolundo') {
    const older = history.doc(yesterday.event.sessionId);
    const before = (await older.get()).data();
    const result = await send('I ended up brewwing that one with a 7.2 grind size can u update in the log');
    assert.equal(result.journalUndo.kind, 'grind');
    await button('Undo grind change').waitFor();
    await screenshot('receipt');
    assert.deepEqual((await older.get()).data(), { ...before, actualGrind: '7.2' });
    await button('Undo grind change').click();
    await page.getByText(/Removed the grind correction/).last().waitFor();
    assert.deepEqual((await older.get()).data(), before);
    assert.equal(await button('Undo grind change').count(), 0);
    const save = await send('Log this cup. Sweet cocoa, 4/5.');
    assert.ok(save.tastingId);
    assert.equal(await button('Undo review change').count(), 0);
    await send('Update my review to 4.5 stars');
    await button('Undo review change').waitFor();
    await screenshot('rating');
    assert.equal((await tastings.doc(save.tastingId).get()).data().rating, 4.5);
    await button('Undo review change').click();
    await page.getByText(/Restored your previous review/).last().waitFor();
    assert.equal((await tastings.doc(save.tastingId).get()).data().rating, 4);
    assert.equal((await tastings.get()).size, 1);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { undoGrind: true, undoReview: true };
  }
  if (id === 'uicontrolguided' || id === 'uicontrolmanualcup') {
    const guided = id === 'uicontrolguided';
    const opened = await card(guided ? 'Open the guided tasting for this exact cup please' : 'Take me to the manual tasting form for this cup',
      guided ? 'guided_tasting' : 'manual_tasting', 'jar2');
    assert.equal(opened.appAction.sessionId, yesterday.event.sessionId);
    assert.equal((await tastings.get()).size, 0);
    if (guided) {
      await page.getByText('Hot Kalita', { exact: true }).last().waitFor();
      await screenshot('guided');
      await button('or log a tasting manually').click();
    }
    assert.equal(await page.locator('select:visible').count(), 0);
    await page.getByLabel('Notes', { exact: true }).fill('Clean peach finish');
    await screenshot('manual');
    await button('Save Tasting').click();
    await button('Save Tasting').waitFor({ state: 'hidden' });
    const reviews = await tastings.get();
    assert.equal(reviews.size, 1);
    const note = reviews.docs[0].data();
    assert.equal(note.notes, 'Clean peach finish');
    assert.equal(note.brewSessionId, yesterday.event.sessionId);
    assert.equal(note.cupContext.method, 'kalita_hot');
    assert.equal(note.beanId, 'jar2');
    return { guided, manual: true, exact: true };
  }
  if (id === 'uicontrolboth' || id === 'uicontrolstale') {
    const older = history.doc(yesterday.event.sessionId);
    await send('Log my grind as 7.6');
    const before = (await older.get()).data();
    assert.equal(before.actualGrind, '7.6');
    const result = await send('I used 7.2 on my Ode. Can u change it in both my log and the saved recipe?');
    assert.equal(result.appAction?.sessionId, yesterday.event.sessionId);
    assert.ok(result.appAction.alsoRecipe);
    assert.deepEqual((await older.get()).data(), before);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    if (id === 'uicontrolstale') await older.update({ actualGrind: '7' });
    await page.getByRole('button', { name: /^Review grind 7\.2/ }).click();
    if (id === 'uicontrolstale') {
      await button('View current brew').waitFor();
      assert.equal(await page.getByLabel('Grind setting').count(), 0);
      await button('View current brew').click();
      await page.getByText(/Used 7\b/).waitFor();
      assert.deepEqual((await older.get()).data(), { ...before, actualGrind: '7' });
      return { staleBlocked: true };
    }
    assert.equal(await page.getByLabel('Grind setting').inputValue(), '7.2');
    await screenshot('paired');
    await button('Update brew and saved recipe').click();
    await page.getByText(/Used 7.2/).waitFor();
    await button('Chat with Ruphus').waitFor();
    assert.deepEqual((await older.get()).data(), { ...before, actualGrind: '7.2' });
    assert.ok(!(await history.doc(today.event.sessionId).get()).data().actualGrind);
    const recipe = (await read('jar2')).handBrewRecipes.kalita;
    assert.equal(String(recipe.grindSize.setting), '7.2');
    assert.equal(recipe.waterGrams, base.waterGrams);
    assert.equal(recipe.coffeeGrams, base.coffeeGrams);
    assert.equal((await tastings.get()).size, 0);
    return { confirmed: true, both: true };
  }
  if (id === 'uicontrolgrind') {
    await card('Can you take me straight to the screen where I can fix the grinder setting I actually used for this cup?', 'record_grind', 'jar2');
    const grind = page.getByLabel('Grind setting');
    assert.equal(await grind.inputValue(), '8');
    const editor = page.getByRole('dialog', { name: 'Grind used' });
    await editor.getByText('774 Ethiopia Sky Project Pearl').waitFor();
    await editor.getByText(/Planned 8/).waitFor();
    await grind.fill('7.2');
    await screenshot('editor');
    await button('Update this brew').click();
    await page.getByText(/Used 7.2/).waitFor();
    assert.equal((await history.doc(yesterday.event.sessionId).get()).data().actualGrind, '7.2');
    assert.ok(!(await history.doc(today.event.sessionId).get()).data().actualGrind);
    await button('Chat with Ruphus').click();
    await button('Quick review').waitFor();
    await card('Get this exact cup ready so I can brew it again, using this log.', 'repeat_brew', 'jar2');
    await button('Finish brew').click();
    await button('Done').click();
    const repeated = (await history.get()).docs.find(doc => ![yesterday.event.sessionId, today.event.sessionId].includes(doc.id))?.data();
    assert.equal(repeated?.plan.grind, '7.2');
    assert.equal(repeated?.actualGrind, undefined);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return { corrected: true, repeated: true };
  }
  if (id === 'uicontrolreview') {
    const saved = await send('Log this cup. Sweet cocoa, 4/5.');
    await send('Change my rating to 4.5/5');
    const result = await card('Pull up that tasting for editing please', 'edit_review', 'jar2');
    assert.equal(saved.tastingId, result.appAction.tastingId);
    const editor = page.getByRole('dialog', { name: 'Edit review' });
    await editor.getByText('774 Ethiopia Sky Project Pearl').waitFor();
    assert.equal(await editor.locator('select').count(), 0);
    const notes = editor.getByLabel('Notes');
    await notes.fill('Cocoa and pear.');
    await screenshot('edit');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await notes.waitFor({ state: 'hidden' });
    assert.equal((await tastings.get()).size, 1);
    const entry = (await tastings.doc(saved.tastingId).get()).data();
    assert.equal(entry.rating, 4.5);
    assert.equal(entry.notes, 'Cocoa and pear.');
    assert.equal(entry.brewSessionId, yesterday.event.sessionId);
    return { amended: true, linked: true };
  }
  if (id === 'uicontrolrecipe') {
    await send('I used 7.2 on the Ode. Update the log.');
    await send('Can you also make that grind my saved recipe for this Kalita? Keep the rest the same.');
    await button('View recipe').waitFor();
    await screenshot('preview');
    await button('View recipe').click();
    await button('Save recipe').click();
    await button('Undo').waitFor();
    const recipe = (await read('jar2')).handBrewRecipes.kalita;
    assert.equal(String(recipe.grindSize.setting), '7.2');
    assert.equal(recipe.waterGrams, base.waterGrams);
    assert.equal(recipe.coffeeGrams, base.coffeeGrams);
    await button('Undo').click();
    await page.waitForFunction(() => /undone|restored|undid/i.test(document.body.innerText));
    assert.equal(String((await read('jar2')).handBrewRecipes.kalita.grindSize.setting), '8');
    assert.equal((await history.doc(yesterday.event.sessionId).get()).data().actualGrind, '7.2');
    return { saved: true, undone: true, separate: true };
  }
  throw new Error('Unknown control scenario');
}
