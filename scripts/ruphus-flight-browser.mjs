import assert from 'node:assert/strict';

async function guided({ test, page, button, screenshot, tastings }) {
  await button('Tasting').click();
  await page.getByLabel('Pick bean to taste').selectOption('jar2');
  await button('Start guided tasting').click();
  await button("Let's taste it").click();
  for (const key of ['smell', 'firstsip', 'acidity', 'sweetness', 'body', 'flavor', 'finish', 'balance']) {
    const step = page.locator('[data-wizard-step="' + key + '"]');
    await step.waitFor();
    if (key === 'smell') assert.doesNotMatch(await step.innerText(), /break the (?:floating )?crust|wait four minutes/i);
    if (key === 'smell' || key === 'flavor') {
      await button('Fruity').click();
      await button('Berry').click();
    }
    if (key === 'firstsip') await button('Round & smooth').click();
    else await step.getByRole('slider').last().click();
    await button(key === 'balance' ? 'Rate your cup' : 'Next').click();
  }
  const skip = test.id === 'uiwizardskip';
  await button('Skip rating').waitFor();
  await screenshot('asked');
  assert.equal(await button('Save tasting').count(), 0);
  assert.equal((await tastings.get()).size, 0);
  assert.ok(await button('See your cup').isDisabled());
  if (skip) {
    await button('Skip rating').click();
    await page.getByRole('button', { name: /Add a rating/ }).waitFor();
  } else {
    await button('5 out of 5').click();
    await button('Subtract half a bean').click();
    await screenshot('selected');
    await button('See your cup').click();
  }
  await button('Save tasting').waitFor();
  await screenshot('preview');
  await button('Save tasting').click();
  // During the write "Save tasting" changes to "Saving…". Wait for
  // the confirmed journal entry, not just the disappearance of the CTA.
  await page.getByText('1 review', { exact: true }).waitFor();
  const saved = await tastings.get();
  assert.equal(saved.size, 1);
  assert.equal(saved.docs[0].data().beanId, 'jar2');
  assert.equal(saved.docs[0].data().rating || 0, skip ? 0 : 4.5);
  return { guided: true, skip };
}

export async function flightBrowser({ test, page, button, send, screenshot, tastings, relaunch }) {
  if (test.id.startsWith('uiwizard')) return guided({ test, page, button, screenshot, tastings });
  const phase = name => page.locator('[data-tasting-phase="' + name + '"]').last().waitFor({ timeout: 35000 });
  await button('Chat').click();
  await page.locator('[data-ruphus-agent-enabled="true"]').waitFor();
  if (test.home) {
    await send('Let’s taste three brews of jar 2 together, V60, Switch and Kalita.');
    await phase('choose');
    await screenshot('match');
    const first = page.locator('[data-tasting-phase="choose"] button').first();
    await first.waitFor();
    const bounds = await first.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height < page.viewportSize().height);
    await button('Use these brews').click();
  } else {
    await button('Coach my tasting').click();
    await phase('where');
    await screenshot('start');
    await button('Café or cupping').click();
    await phase('count');
    await button('3').click();
  }
  await phase('taste');
  await screenshot('first');
  const coach = await send((test.home ? '' : 'I’m at Glitch. ') + 'A smells floral, B tastes of peach and C has cocoa. What should I try next?');
  assert.equal(coach.flight.phase, 'taste');
  await screenshot('coach');
  await button('Rate cups').click();
  for (const [label, score] of [['A', 4], ['B', 3], ['C', 5]]) {
    await button('Rate cup ' + label).waitFor();
    await button(score + ' out of 5').click();
    if (label === 'B') {
      if (test.id === 'uiflightcafe') {
        const resumed = await relaunch();
        await resumed.getByRole('button', { name: 'Chat', exact: true }).click();
        await resumed.getByRole('button', { name: 'Rate cup B', exact: true }).waitFor();
        assert.equal((await tastings.get()).size, 0);
      }
      await button('Add half a bean').click();
      await screenshot('rate');
    }
    await button('Rate cup ' + label).click();
  }
  await phase('review');
  assert.equal((await tastings.get()).size, 0);
  await page.getByRole('button', { name: /^Edit cup B,/ }).click();
  const sheet = page.getByRole('dialog');
  if (!test.home) await sheet.getByLabel('Coffee name').fill('La Loma');
  const notes = 'Peach and jasmine\nSweeter as it cooled';
  await sheet.getByLabel('Your notes').fill(notes);
  await sheet.getByLabel('Your notes').blur();
  await screenshot('edit');
  await button('Update cup').click();
  await page.locator('[data-tasting-phase="review"]').getByText(/Peach and jasmine/).waitFor();
  await screenshot('review');
  await button('Save 3 reviews').click();
  await phase('saved');
  await screenshot('saved');
  const rows = (await tastings.get()).docs.map(d => d.data()).sort((a, b) => a.flight.label.localeCompare(b.flight.label));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(t => t.rating), [4, 3.5, 5]);
  assert.equal(rows[1].notes, notes);
  if (test.home) {
    assert.equal(new Set(rows.map(r => r.brewSessionId)).size, 3);
    assert.deepEqual(rows.map(r => r.flight.brewer), ['V60', 'V60 Switch', 'Kalita Wave 155']);
  } else {
    assert.equal(rows[1].flight.name, 'La Loma');
    assert.ok(rows.every(t => t.flight.venue === 'Glitch' && !t.beanId && !t.brewSessionId));
  }
  const fresh = await relaunch();
  await fresh.getByRole('button', { name: 'Chat', exact: true }).click();
  await fresh.getByRole('button', { name: /^View review for cup B,/ }).last().click();
  await fresh.getByRole('dialog').getByText(/Peach and jasmine/).waitFor();
  await page.getByRole('button', { name: /^View review for cup B,/ }).last().click();
  const reflection = sheet.getByText(/Peach and jasmine/);
  await reflection.waitFor();
  assert.ok((await reflection.textContent()).includes(notes));
  assert.equal(await reflection.evaluate(el => getComputedStyle(el).whiteSpace), 'pre-line');
  await screenshot('detail');
  if (test.id === 'uiflightcafe') {
    await sheet.getByRole('button', { name: 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Edit review' });
    await edit.getByLabel('Coffee name').fill('Huila La Loma');
    await edit.getByRole('button', { name: '4 out of 5', exact: true }).click();
    await screenshot('correction');
    await edit.getByRole('button', { name: 'Save', exact: true }).click();
    await edit.waitFor({ state: 'hidden' });
    const updated = (await tastings.get()).docs.map(d => d.data()).sort((a, b) => a.flight.label.localeCompare(b.flight.label));
    assert.equal(updated.length, 3);
    assert.deepEqual(updated[0], rows[0]);
    assert.deepEqual(updated[2], rows[2]);
    assert.equal(updated[1].rating, 4);
    assert.equal(updated[1].notes, rows[1].notes);
    assert.deepEqual(updated[1].flight, { ...rows[1].flight, name: 'Huila La Loma' });
    await button('Chat').click();
    await page.getByRole('button', { name: /^View review for cup B, Huila La Loma, 4\/5/ }).last().waitFor();
    await screenshot('corrected');
  }
  return { saved: rows.length, reopened: true };
}
