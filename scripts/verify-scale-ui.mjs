// The scale brew flow end to end in a browser, against the fake scale:
// pair, tare, auto-start on the bloom pour, live target with "Stop pouring",
// finish, saved summary; then a reopen auto-connects the remembered scale.
// Set SCALE_SHOTS=<dir> to also save a screenshot of each screen.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { generateKasuyaSwitch } from '../src/lib/v60SwitchAdapter.js';

const port = 4177;
const shots = process.env.SCALE_SHOTS || null;
const server = spawn(process.execPath, ['./node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: new URL('..', import.meta.url),
  stdio: 'ignore',
  // Placeholders: src/firebase.js initializes at import and a fresh clone has
  // no env file. The harness never talks to Firebase.
  env: {
    ...process.env,
    VITE_FAKE_SCALE: '1',
    VITE_FIREBASE_API_KEY: 'test-only-not-a-key',
    VITE_FIREBASE_AUTH_DOMAIN: 'test.invalid',
    VITE_FIREBASE_PROJECT_ID: 'test-only',
    VITE_FIREBASE_APP_ID: 'test-only',
  },
});
const url = `http://127.0.0.1:${port}/scripts/fixtures/scale-harness.html`;

async function waitForServer() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Scale UI harness did not start');
}

// The smallest iPhone the app supports (SE): 375x667 with a 20pt status bar.
// A browser has no status bar, so without the inset a cut-off button passes.
async function newSmallPhone() {
  const phone = await browser.newPage({ viewport: { width: 375, height: 667 } });
  await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 20 } });
  phone.setDefaultTimeout(20000);
  await phone.clock.install();
  return phone;
}

// Walk a whole brew and return the most cramped moment: the space left under the
// pause button, the ring's size, whether the ring's text stays inside it and
// (without a scale) clear of the round line, and whether one block's text runs
// into the block below.
async function walkBrew(query, withScale) {
  const phone = await newSmallPhone();
  await phone.goto(url + '?' + query);
  await phone.evaluate(() => document.fonts.ready);
  if (withScale) {
    await phone.getByRole('button', { name: 'Connect a scale' }).click();
    await phone.getByText('Acaia Lunar').waitFor();
    await phone.getByRole('button', { name: 'Connect', exact: true }).first().click();
    await phone.getByText('Tare to start').waitFor();
    await phone.getByRole('button', { name: 'Tare', exact: true }).click();
    await phone.clock.runFor(3500);
  }
  await phone.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  const worst = { spare: Infinity, ringSpare: Infinity, lineSpare: Infinity, ringSize: Infinity, gap: Infinity };
  for (let second = 0; second < (query === 'sd1' ? 260 : 200); second += 3) {
    const now = await phone.evaluate(() => {
      const pause = document.querySelector('[aria-label="Pause"]')?.getBoundingClientRect();
      if (!pause) return null;
      const ring = document.querySelector('[data-brew-ring]');
      const box = ring?.getBoundingClientRect();
      const text = ring && [...ring.querySelectorAll('[data-brew-ring-text] *')].map((item) => item.getBoundingClientRect());
      const width = document.documentElement.clientWidth;
      // Each written line's corners, against the inside edge of the round line.
      const lines = [];
      if (ring) {
        const walker = document.createTreeWalker(ring.querySelector('[data-brew-ring-text]'), NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          for (const line of range.getClientRects()) lines.push({ line, copy: walker.currentNode.data });
        }
      }
      const radius = box && Math.min(...[...ring.querySelectorAll('circle')].map((circle) => circle.r.baseVal.value - parseFloat(getComputedStyle(circle).strokeWidth) / 2)) * (box.height / ring.querySelector('svg').viewBox.baseVal.height);
      const tightest = lines.map(({ line, copy }) => ({ copy, spare: radius - Math.max(...[line.left, line.right].flatMap((x) => [line.top, line.bottom].map((y) => Math.hypot(x - box.left - box.width / 2, y - box.top - box.height / 2)))) }))
        .sort((left, right) => left.spare - right.spare)[0];
      const blocks = [...document.querySelector('[data-brew-stage]').firstElementChild.children].map((block) => {
        const parts = [block, ...block.querySelectorAll('div, span, button')].map((item) => item.getBoundingClientRect()).filter((item) => item.height > 0);
        return { top: Math.min(...parts.map((item) => item.top)), bottom: Math.max(...parts.map((item) => item.bottom)) };
      }).filter((block) => Number.isFinite(block.top));
      return {
        spare: innerHeight - pause.bottom,
        ringSpare: ring ? Math.min(...text.flatMap((item) => [item.top - box.top, box.bottom - item.bottom, item.left, width - item.right])) : Infinity,
        ringSize: box?.height,
        lineSpare: tightest?.spare ?? Infinity,
        lineCopy: tightest?.copy,
        gap: Math.min(...blocks.slice(1).map((block, index) => block.top - blocks[index].bottom)),
        copy: document.querySelector('[data-brew-timer-overlay]').innerText.replace(/\s+/g, ' ').slice(0, 260),
      };
    });
    if (!now) break;
    if (now.spare < worst.spare || (now.spare === worst.spare && now.ringSize < worst.ringSize)) {
      Object.assign(worst, { spare: now.spare, ringSize: now.ringSize, second, copy: now.copy });
      if (shots) await phone.screenshot({ path: `${shots}/se-${withScale ? 'scale' : 'plain'}-${query || 'kalita'}.png`, animations: 'disabled' });
    }
    worst.ringSpare = Math.min(worst.ringSpare, now.ringSpare);
    if (now.lineSpare < worst.lineSpare) Object.assign(worst, { lineSpare: now.lineSpare, lineCopy: now.lineCopy });
    worst.gap = Math.min(worst.gap, now.gap);
    await phone.clock.fastForward(2800);
    await phone.clock.runFor(200);
  }
  await phone.context().close();
  return worst;
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1 });
  const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
  await page.goto(url);

  // No remembered scale: today's countdown starts, and the pill opens pairing.
  await page.getByRole('button', { name: 'Connect a scale' }).click();
  await page.getByRole('dialog', { name: 'Connect your scale' }).waitFor();
  await page.getByText('Acaia Lunar').waitFor();
  await shot('01-pair');
  await page.getByRole('button', { name: 'Connect', exact: true }).first().click();

  await page.getByText('Tare to start').waitFor();
  await page.getByText('412.', { exact: false }).waitFor();
  await shot('02-tare');
  await page.getByRole('button', { name: 'Tare', exact: true }).click();

  await page.getByText('Timer starts when you pour').waitFor();
  await shot('03-listening');

  // The fake pours 2.5 s after tare; the clock starts by itself.
  await page.getByText('Timer started on your first pour').waitFor({ timeout: 8000 });
  await page.getByText('Bloom pour').waitFor();
  await page.getByText('Live flow', { exact: true }).waitFor();
  await page.getByText(/Lift when the flow slows to drips/).waitFor();
  await page.waitForTimeout(3000);
  await shot('04-pouring');
  await page.getByText('Stop pouring').waitFor({ timeout: 15000 });
  await page.getByText(/Next pour at 0:40/).waitFor();
  await shot('05-target');

  await page.getByRole('button', { name: 'Finish brew' }).click();
  await page.getByText('Brew saved').waitFor();
  assert.equal(await page.getByRole('rowheader', { name: 'Lifted' }).count(), 0, 'ordinary Finish is not a lift');
  await shot('06-summary');
  const saved = await page.evaluate(() => window.__saved);
  assert.equal(saved.length, 1);
  const summary = saved[0].scaleSummary;
  assert.equal(summary.protocol, 'fake');
  assert.equal(summary.model, 'Pearl S');
  assert.equal(summary.perStep.length, 3);
  assert.ok(Math.abs(summary.perStep[0].actualG - 60) <= 2, `bloom poured ${summary.perStep[0].actualG}`);
  assert.ok(Number.isFinite(summary.perStep[0].reachedAtSec));
  assert.ok(summary.curve.length >= 10 && summary.curve.every(Number.isFinite));
  assert.ok(await page.getByText('vs last brew').isVisible(), 'dotted reference to the earlier brew');

  // Reopen: the remembered scale connects without a countdown.
  await page.getByRole('button', { name: 'Done' }).click();
  await page.locator('#reopen').click();
  await page.getByText('Tare to start').waitFor({ timeout: 5000 });
  assert.equal(await page.getByText('BREWING').count(), 0);
  // Opting out falls back to the ordinary timer.
  await page.getByRole('button', { name: 'Start without the scale' }).click();
  await page.getByText('Brewing', { exact: false }).first().waitFor({ timeout: 6000 });

  // A fresh install that missed the 3-2-1: the pill still works mid-brew. It
  // asks before restarting the clock, then opens pairing with no countdown.
  const late = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await late.goto(url);
  await late.waitForTimeout(3500);
  await late.getByRole('button', { name: 'Connect a scale' }).click({ timeout: 2000 });
  await late.getByText('Brew with your scale?').waitFor();
  await late.getByRole('button', { name: 'Restart', exact: true }).click();
  await late.getByRole('dialog', { name: 'Connect your scale' }).waitFor();
  await late.getByText('Acaia Lunar').waitFor();
  async function startScaleRecipe(query) {
    const brew = await browser.newPage({ viewport: { width: 390, height: 844 } });
    brew.setDefaultTimeout(6000);
    await brew.clock.install();
    await brew.goto(url + '?' + query);
    await brew.getByRole('button', { name: 'Connect a scale' }).click();
    await brew.getByText('Acaia Lunar').waitFor();
    await brew.getByRole('button', { name: 'Connect', exact: true }).first().click();
    await brew.getByText('Tare to start').waitFor();
    await brew.getByRole('button', { name: 'Tare', exact: true }).click();
    if (query === 'glitch20' || query === 'waveLesson') {
      const four = query === 'glitch20';
      await brew.getByRole('button', { name: four ? /Preview Pour 4/ : /Preview Pour 6/ }).click();
      await brew.getByText(four ? 'Preview 4 of 4 · 1:30' : 'Preview 6 of 6 · 2:30').waitFor();
      await brew.getByText(four ? /gaps between them/ : /last pour drain fully/).waitFor();
      if (shots) await brew.screenshot({ path: shots + '/' + query + '-preview.png', animations: 'disabled' });
    }
    if (query === 'kasuya') {
      await brew.getByRole('button', { name: /Preview Pour 3/ }).click();
      await brew.getByRole('button', { name: 'Next stage' }).click();
      await brew.getByText('Preview 4 of 7 · 1:38').waitFor();
      await brew.getByText(/room-temperature water/).waitFor();
      if (shots) await brew.screenshot({ path: shots + '/kasuya-preview.png', animations: 'disabled' });
      await brew.getByRole('button', { name: /Preview Pour 4/ }).click();
      await brew.getByRole('button', { name: 'Next stage' }).click();
      await brew.getByText(/24s after pouring/).waitFor();
      await brew.getByRole('button', { name: 'Next stage' }).click();
      await brew.getByText('Preview 7 of 7 · 2:48').waitFor();
      await brew.getByRole('button', { name: 'Previous stage' }).click();
      await brew.getByText('Timer starts when you pour').waitFor();
    }
    if (query.includes('manualStart')) {
      await brew.getByRole('button', { name: /Preview Pour 4/ }).click();
      await brew.getByRole('button', { name: 'Start timer now' }).click();
      await brew.getByText(/Wet the whole bed to 40g/).waitFor();
      return brew;
    }
    await brew.getByText('Timer started on your first pour').waitFor();
    if (query === 'kasuya') await brew.getByText(/Wet the whole bed to 40g/).waitFor();
    return brew;
  }
  // A US phone reads in Fahrenheit until Settings says otherwise.
  for (const query of ['kasuya', 'kasuya&finalRate=3.6', 'kasuya&finalRate=20&manualStart&unit=C']) {
    const cool = query.includes('unit=C') ? '80°C' : '176°F';
    const slow = query.includes('3.6');
    const early = query.includes('manualStart');
    const kasuya = await startScaleRecipe(query);
    const advanceKasuya = async seconds => {
      await kasuya.clock.fastForward(seconds * 1000 - 300);
      await kasuya.clock.runFor(300);
    };
    await advanceKasuya(41);
    await advanceKasuya(50);
    await kasuya.getByText(/Leave the valve open. Pour to 200g/).waitFor();
    await kasuya.clock.runFor(early ? 11500 : 8500);
    await kasuya.getByText(`Cool kettle to ${cool}`).waitFor();
    assert.equal(await kasuya.getByText('Stop pouring').count(), 0);
    if (shots) await kasuya.screenshot({ path: shots + '/kasuya-cool.png', animations: 'disabled' });
    await advanceKasuya(37);
    await kasuya.getByText(`Close the valve. Pour to 300g at ${cool}`, { exact: false }).waitFor();
    assert.equal(await kasuya.getByText(cool.endsWith('C') ? '°F' : '°C', { exact: false }).count(), 0);
    if (slow) {
      await advanceKasuya(21);
      await kasuya.getByText('Finish pouring to start the steep').waitFor();
    }
    await kasuya.clock.runFor(early ? 6000 : 8500);
    await kasuya.getByText(/until open/).waitFor();
    // The last pour is behind you: its chip is done, like the ones before it.
    assert.equal(await kasuya.getByText('Pour 4', { exact: true }).locator('svg').count(), 1);
    if (shots && slow) await kasuya.screenshot({ path: shots + '/kasuya-steep.png', animations: 'disabled' });
    await advanceKasuya(18);
    await kasuya.getByText(/until open/).waitFor();
    await advanceKasuya(6);
    await kasuya.getByText(/Open the valve and let the coffee drain for about 45s/).waitFor();
    await kasuya.close();
  }

  // Pouring before the kettle countdown ends moves the timer to that pour, so
  // its flow and speed show, and the steep still counts from the target.
  const ahead = await startScaleRecipe('kasuya&thirdRate=4');
  await ahead.clock.fastForward(108000);
  await ahead.clock.runFor(4000);
  await ahead.getByText('Cool kettle to 176°F').waitFor();
  await ahead.clock.fastForward(20000);
  await ahead.clock.runFor(5000);
  await ahead.getByText(/Aim 11 g\/s/).waitFor();
  assert.equal(await ahead.getByText('Cool kettle to 176°F').count(), 0);
  if (shots) await ahead.screenshot({ path: shots + '/kasuya-ahead.png', animations: 'disabled' });
  await ahead.clock.runFor(7000);
  await ahead.getByText(/0:(19|2\d) until open/).waitFor();
  await ahead.close();

  const mameya = await startScaleRecipe('mameyaV60');
  await mameya.getByText('Lift at 1:40', { exact: true }).waitFor();
  for (const seconds of [0, 33, 33]) {
    if (seconds) await mameya.clock.fastForward(seconds * 1000);
    await mameya.clock.runFor(2000);
    await mameya.getByText('Steady · Aim 10 g/s').waitFor();
  }
  await mameya.clock.fastForward(12000);
  await mameya.clock.runFor(300);
  await mameya.getByText(/water still covers/).waitFor();
  await mameya.clock.fastForward(17000);
  await mameya.clock.runFor(300);
  await mameya.getByRole('button', { name: 'Dripper Lifted' }).waitFor();
  await mameya.close();

  // The scale reaches 225 g before the lift. Anchor the banner to the
  // visible clock, never the instant the final weight was reached.
  const pearl = await startScaleRecipe('mameyaV60=15&prior=rated');
  await pearl.clock.pauseAt(new Date(await pearl.evaluate(() => Date.now() + 1000)));
  const toSecond = async second => {
    const currentMs = await pearl.evaluate(() => Date.now() - JSON.parse(localStorage.getItem('active-brew-timer-v1:demo')).startedAt);
    await pearl.clock.fastForward(second * 1000 - currentMs);
    await pearl.clock.runFor(300);
  };
  for (const second of [12, 36, 48, 71, 82]) await toSecond(second);
  const banner = pearl.locator('[data-lift-banner]');
  for (const [second, title, detail] of [[87, 'Lift in 7s', 'At 1:34'], [94, 'Lift now', 'At 1:34'], [98, 'Lift now', '4s past 1:34']]) {
    await toSecond(second);
    assert.equal(await pearl.locator('[data-brew-elapsed]').innerText(), '1:' + (second - 60));
    await banner.getByText(title, { exact: true }).waitFor();
    await banner.getByText(detail, { exact: true }).waitFor();
    assert.equal((await banner.locator('[data-prior-lift]').innerText()).trim(), 'Last 15 g brew · lifted at 1:50 · 4.5/5');
    assert.equal(await pearl.getByText(/since target/).count(), 0);
    if (shots) await pearl.screenshot({ path: shots + '/pearl-' + second + '.png', animations: 'disabled' });
  }
  await pearl.getByRole('button', { name: 'Dripper Lifted' }).click();
  await pearl.getByText('Brew saved').waitFor();
  const [cup] = await pearl.evaluate(() => window.__saved);
  assert.equal(cup.liftConfirmed, true);
  assert.equal(Math.floor(cup.actualElapsedMs / 1000), 98);
  assert.equal(cup.targetMs, 94000);
  const row = pearl.getByRole('row', { name: /Lifted/ });
  const reached = cup.scaleSummary.perStep.at(-1).reachedAtSec;
  assert.ok(Number.isFinite(reached));
  assert.deepEqual(await row.locator('th, td').allTextContents(), ['Lifted', (98 - reached) + 's after 225 g alert', '1:38']);
  await row.scrollIntoViewIfNeeded();
  if (shots) await pearl.screenshot({ path: shots + '/pearl-summary.png', animations: 'disabled' });
  await pearl.setViewportSize({ width: 375, height: 667 });
  await row.scrollIntoViewIfNeeded();
  assert.ok(await row.evaluate(node => node.getBoundingClientRect().right <= innerWidth));
  if (shots) await pearl.screenshot({ path: shots + '/pearl-summary-small.png', animations: 'disabled' });
  await pearl.close();

  const preview = await browser.newPage({ viewport: { width: 393, height: 852 } });
  preview.setDefaultTimeout(8000);
  await preview.clock.install();
  for (const [query, historyLine] of [
    ['mameyaV60=15&prior=rated', 'Lifted at 1:50 · 4.5/5'],
    ['glitch15&prior=unrated', 'Lifted at 2:25'],
    ['sd1&prior=rated', 'Lifted at 4:10 · 4.5/5'],
    ['openBloom=15&prior=rated', 'Lifted at 2:25 · 4.5/5'],
    ['leaves20&prior=legacy', 'Finished at 1:50'],
    ['mameyaV60=15', null],
  ]) {
    await preview.goto(url + '?preview&' + query);
    await preview.getByText('Hand Brew Recipe', { exact: true }).waitFor();
    const prior = preview.getByRole('note', { name: 'Prior brew' });
    if (historyLine) {
      await prior.scrollIntoViewIfNeeded();
      assert.equal((await prior.innerText()).trim().split('\n').at(-1), historyLine);
    } else assert.equal(await prior.count(), 0);
    if (query.startsWith('sd1')) await preview.getByText(/Lift the paper filter out at 4:05–4:15/).waitFor();
    if (shots && historyLine) await preview.screenshot({ path: shots + '/preview-' + query.split('&')[0] + '.png', animations: 'disabled' });
    if (query === 'mameyaV60=15&prior=rated') {
      await preview.getByRole('button', { name: 'Start brew timer' }).click();
      await preview.getByText('BREWING', { exact: true }).waitFor();
      for (const seconds of [36, 35, 13]) {
        await preview.clock.fastForward(seconds * 1000);
        await preview.clock.runFor(200);
      }
      assert.equal((await preview.locator('[data-prior-lift]').innerText()).trim(), 'Last 15 g brew · lifted at 1:50 · 4.5/5');
    }
  }
  await preview.close();

  const leaves = await startScaleRecipe('leaves20');
  const jump = async (seconds) => {
    await leaves.clock.fastForward(seconds * 1000 - 200);
    await leaves.clock.runFor(200);
  };
  await leaves.getByText('Lift at 2:05', { exact: true }).waitFor();
  await leaves.clock.runFor(1700);
  await leaves.getByText('Steady · Aim 5.1 g/s').waitFor();
  if (shots) await leaves.screenshot({ path: shots + '/leaves-bloom.png', animations: 'disabled' });
  await jump(10);
  await jump(20);
  await leaves.clock.runFor(1700);
  await leaves.getByText('Steady · Aim 9 g/s').waitFor();
  if (shots) await leaves.screenshot({ path: shots + '/leaves-spiral.png', animations: 'disabled' });
  await jump(16);
  await leaves.getByText('Next pour at 1:00').waitFor();
  await jump(6);
  await leaves.getByText('Next pour at 1:00').waitFor();
  await jump(5);
  await leaves.clock.runFor(1700);
  await leaves.getByText('Steady · Aim 8 g/s').waitFor();
  await jump(12);
  await leaves.getByText('Drawdown', { exact: true }).waitFor();
  await jump(40);
  await leaves.getByText(/shallow pool/).waitFor();
  assert.equal(await leaves.getByText('At 2:05', { exact: true }).count(), 1);
  assert.equal(await leaves.getByText(/Pour to 308g/).count(), 0);
  if (shots) await leaves.screenshot({ path: shots + '/leaves-drawdown.png', animations: 'disabled' });
  await jump(7);
  await leaves.getByText('Drawdown', { exact: true }).waitFor();
  assert.equal(await leaves.getByText('Lift now', { exact: true }).count(), 0);
  await jump(5);
  await leaves.getByText('Lift now', { exact: true }).waitFor();
  if (shots) await leaves.screenshot({ path: shots + '/leaves-lift.png', animations: 'disabled' });
  await leaves.close();

  const wave = await startScaleRecipe('leavesWave');
  await wave.getByText('Lift at 1:45', { exact: true }).waitFor();
  for (const [seconds, rate] of [[0, 5.1], [29, 10.3], [18, 7.2]]) {
    if (seconds) await wave.clock.fastForward(seconds * 1000);
    await wave.clock.runFor(2000);
    await wave.getByText(`Steady · Aim ${rate} g/s`).waitFor();
    if (shots) await wave.screenshot({ path: shots + '/wave-' + rate + '.png', animations: 'disabled' });
  }
  await wave.clock.fastForward(14000);
  await wave.clock.runFor(300);
  await wave.getByText('Drawdown', { exact: true }).waitFor();
  await wave.getByText('At 1:45', { exact: true }).waitFor();
  assert.equal(await wave.getByText(/since target/).count(), 0);
  if (shots) await wave.screenshot({ path: shots + '/wave-drawdown.png', animations: 'disabled' });
  await wave.clock.fastForward(38000);
  await wave.clock.runFor(300);
  await wave.getByText('Lift now', { exact: true }).waitFor();
  if (shots) await wave.screenshot({ path: shots + '/wave-lift.png', animations: 'disabled' });
  await wave.close();

  for (const [query, pours, cue] of [
    ['glitch20', 4, /gaps between them/],
    ['waveLesson', 6, /last pour drain fully/],
  ]) {
    const brew = await startScaleRecipe(query);
    await brew.getByText(/Wet the whole bed/).waitFor();
    const run = async seconds => {
      await brew.clock.fastForward(seconds * 1000 - 500);
      await brew.clock.runFor(500);
    };
    for (let i = 0; i < pours; i++) {
      if (i) await run(12);
      await brew.clock.runFor(2000);
      if (i < pours - 1) await brew.getByText(query === 'glitch20'
        ? i === 0 ? /Steady · Aim 3.8 g\/s/ : /Steady · Aim 6 g\/s/
        : /Steady · Aim 3 g\/s/).waitFor();
      await run(16);
      if (i < pours - 1) await brew.getByText(/Next pour at/).waitFor();
    }
    await brew.getByText('Drawdown', { exact: true }).waitFor();
    await brew.getByText(cue).waitFor();
    if (shots) await brew.screenshot({ path: shots + '/' + query + '-finish.png', animations: 'disabled' });
    await run(90);
    await brew.getByText(cue).waitFor();
    assert.doesNotMatch(await brew.locator('body').innerText(), /lift at \d|past window|source condition|NaN/i);
    await brew.close();
  }

  const glitch = await startScaleRecipe('glitch12');
  await glitch.getByText(/Wet the whole bed in low, small circles/).waitFor();
  await glitch.getByText('Lift at a thin layer of water · ~1:50–1:55').waitFor();
  const advance = async (seconds) => {
    await glitch.clock.fastForward(seconds * 1000 - 200);
    await glitch.clock.runFor(200);
  };
  await advance(12);
  await advance(25);
  await glitch.getByText(/Pour in steady circles/).waitFor();
  await advance(31);
  await glitch.getByText('Next pour at 1:20').waitFor();
  await glitch.getByText(/Next, start in small circles/).waitFor();
  if (shots) await glitch.screenshot({ path: shots + '/glitch-wait.png', animations: 'disabled' });
  await advance(14);
  await glitch.getByText(/straight down the center/).waitFor();
  if (shots) await glitch.screenshot({ path: shots + '/glitch-pour.png', animations: 'disabled' });
  await advance(15);
  await glitch.getByText('Drawdown', { exact: true }).waitFor();
  // Counted from the weighed end of the pour, so a second or two off the plan.
  await glitch.getByText(/^Check in \d+s$/).waitFor();
  await glitch.getByText(/^~1:(49|5\d)–1:5\d$/).waitFor();
  await glitch.getByText(/just before the grounds show\. Usually 15 to 20 seconds after you stop pouring/).waitFor();
  for (const grams of [32, 112, 192]) await glitch.getByText(grams + ' g', { exact: true }).waitFor();
  if (shots) await glitch.screenshot({ path: shots + '/glitch-drawdown.png', animations: 'disabled' });
  await glitch.getByRole('button', { name: 'Dripper Lifted' }).waitFor();
  await advance(9);
  assert.equal(await glitch.getByRole('status').filter({ hasText: 'Lift at a thin layer' }).count(), 0, 'not 9 s after the pour');
  await advance(6);
  await glitch.getByRole('status').filter({ hasText: 'Lift at a thin layer' }).waitFor();
  assert.equal(await glitch.getByText(/since target/).count(), 0);
  assert.equal(await glitch.getByText(/Lift (?:the dripper )?now/).count(), 0, 'the bed decides, not the clock');
  if (shots) await glitch.screenshot({ path: shots + '/glitch-lift.png', animations: 'disabled' });
  await glitch.setViewportSize({ width: 375, height: 667 });
  if (shots) await glitch.screenshot({ path: shots + '/glitch-compact.png', animations: 'disabled' });
  const pause = glitch.getByRole('button', { name: 'Pause', exact: true });
  const pauseBounds = await pause.boundingBox();
  assert.ok(pauseBounds.y + pauseBounds.height <= 667, 'pause stays on screen at compact height');
  await advance(5);
  await glitch.getByRole('status').filter({ hasText: 'Lift at a thin layer' }).waitFor();
  // A 12g V60 poured slowly: the last 72g take about 18 s instead of 8, so
  // the pour is held past 1:27 and the look at the bed moves with it.
  const slow = await startScaleRecipe('glitchV60=12&lastRate=4');
  const slowBy = async (seconds) => {
    await slow.clock.fastForward(seconds * 1000 - 200);
    await slow.clock.runFor(400);
  };
  for (const seconds of [35, 36]) await slowBy(seconds);
  await slow.getByText('Lift at a thin layer of water · ~1:27–1:57').waitFor();
  for (let second = 0; second < 15; second += 1) await slowBy(1);
  await slow.getByText('Drawdown', { exact: true }).waitFor();
  const moved = await slow.locator('[data-lift-banner]').innerText();
  const [, minute, second] = moved.match(/~(\d):(\d\d)/);
  const liftFrom = Number(minute) * 60 + Number(second);
  assert.ok(liftFrom >= 95 && liftFrom <= 101, `lift moved to ${moved}`);
  assert.equal(await slow.getByRole('button', { name: 'Pour done' }).count(), 0, 'the scale already knows');
  if (shots) await slow.screenshot({ path: shots + '/glitch-v60-slow.png', animations: 'disabled' });
  for (let second = 0; second < 8; second += 1) await slowBy(1);
  await slow.getByRole('status').filter({ hasText: 'Lift at a thin layer' }).waitFor();
  if (shots) await slow.screenshot({ path: shots + '/glitch-v60-slow-lift.png', animations: 'disabled' });
  await slow.setViewportSize({ width: 375, height: 667 });
  if (shots) await slow.screenshot({ path: shots + '/glitch-v60-compact.png', animations: 'disabled' });
  const slowPause = await slow.getByRole('button', { name: 'Pause', exact: true }).boundingBox();
  assert.ok(slowPause.y + slowPause.height <= 667, 'pause stays on screen for the V60 cue too');
  await slow.close();
  const plain = await browser.newPage({ viewport: { width: 375, height: 667 } });
  plain.setDefaultTimeout(6000);
  await plain.clock.install();
  await plain.goto(url + '?glitch12');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  await plain.getByText('Lift ~1:50–1:55', { exact: true }).waitFor();
  for (const seconds of [36, 45, 16]) {
    await plain.clock.fastForward(seconds * 1000 - 200);
    await plain.clock.runFor(200);
  }
  await plain.getByText(/^Check in 1\ds$/).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/glitch-plain-drawdown.png', animations: 'disabled' });
  await plain.clock.fastForward(15000);
  await plain.clock.runFor(200);
  await plain.getByText('Lift at a thin layer', { exact: true }).first().waitFor();
  await plain.getByText(/Usually 15 to 20 seconds after you stop pouring/).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/glitch-plain.png', animations: 'disabled' });
  // "Pour done" without a scale: the lift counts from the tap.
  const pourDone = plain.getByRole('button', { name: 'Pour done' });
  const run = async (seconds) => {
    await plain.clock.fastForward(seconds * 1000 - 200);
    await plain.clock.runFor(200);
  };
  const open = async (query, timing) => {
    await plain.goto(url + '?' + query);
    await plain.getByText('BREWING', { exact: true }).waitFor();
    for (const seconds of timing) {
      assert.equal(await pourDone.count(), 0, `${query}: only on the last pour`);
      await run(seconds);
    }
  };
  // Glitch's card at 12g on a V60. The pour ends about 6 s late (planned 1:35),
  // so the look at the bed moves by the same 6 s.
  await open('glitchCard=12', [36, 45]);
  await plain.getByText('Lift ~1:45–2:15', { exact: true }).waitFor();
  await pourDone.waitFor();
  if (shots) await plain.screenshot({ path: shots + '/card-pouring.png', animations: 'disabled' });
  await run(20);
  await pourDone.click();
  await plain.locator('[data-lift-banner]').getByText(/^~1:5[0-3]–2:2[0-3]$/).waitFor();
  await plain.getByText(/^Check in (9|10|11)s$/).waitFor();
  assert.equal(await pourDone.count(), 0, 'one tap is enough');
  if (shots) await plain.screenshot({ path: shots + '/card-pour-done.png', animations: 'disabled' });
  await run(8);
  assert.equal(await plain.getByText('Lift at a thin layer', { exact: true }).count(), 0);
  await run(3);
  await plain.getByText('Lift at a thin layer', { exact: true }).first().waitFor();
  assert.equal(await pourDone.count(), 0);
  if (shots) await plain.screenshot({ path: shots + '/card-lift.png', animations: 'disabled' });
  // Going back to the pour asks again, drops the tapped time, and runs the pour
  // in full, so the time shown is when the lift cue really comes back.
  const clockOf = (copy) => {
    const [, minutes, seconds] = copy.match(/(\d+):(\d\d)/);
    return Number(minutes) * 60 + Number(seconds);
  };
  await plain.getByRole('button', { name: 'Previous step' }).click();
  await pourDone.waitFor();
  const wentBackAt = clockOf(await plain.locator('[data-brew-ring-text]').innerText());
  const liftAgain = clockOf(await plain.getByText(/^Lift ~\d:\d\d–\d:\d\d$/).innerText());
  assert.ok(Math.abs(liftAgain - (wentBackAt + 25)) <= 1, `back at ${wentBackAt}s, lift again at ${liftAgain}s`);
  await run(23);
  assert.equal(await plain.getByText('Lift at a thin layer', { exact: true }).count(), 0);
  await run(3);
  await plain.getByText('Lift at a thin layer', { exact: true }).first().waitFor();
  // The pour outlasts the planned lift: the tap takes the lift cue back. Mameya
  // leaves 20 s after a 20g pour that should end at 1:20.
  await open('mameyaV60', [36, 35]);
  await run(32);
  await plain.getByText('Lift now', { exact: true }).first().waitFor();
  if (shots) await plain.screenshot({ path: shots + '/mameya-overrun.png', animations: 'disabled' });
  await pourDone.click();
  const tappedLift = clockOf(await plain.getByText(/^At 2:0[1-5]$/).innerText());
  assert.equal(await plain.getByText('Lift now', { exact: true }).count(), 0);
  if (shots) await plain.screenshot({ path: shots + '/mameya-pour-done.png', animations: 'disabled' });
  await run(18);
  assert.equal(await plain.getByText('Lift now', { exact: true }).count(), 0);
  await run(3);
  await plain.getByText('Lift now', { exact: true }).first().waitFor();
  // The adjusted lift appears once in the banner. The instructions describe the bed.
  assert.equal(clockOf(await plain.locator('[data-lift-banner]').innerText()), tappedLift);
  await plain.getByText('Lift the dripper even if water remains above the grounds.', { exact: true }).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/mameya-lift-after-tap.png', animations: 'disabled' });
  // An early tap, and a pause between the tap and the lift.
  await open('leavesWave', [31, 20]);
  await run(6);
  await pourDone.click();
  await plain.getByText(/^At 1:3\d$/).waitFor();
  await plain.getByRole('button', { name: 'Pause', exact: true }).click();
  const pausedBanner = await plain.locator('[data-lift-banner]').innerText();
  await run(60);
  await plain.goto(url + '?leavesWave&restore');
  assert.equal(await plain.locator('[data-lift-banner]').innerText(), pausedBanner);
  await plain.getByRole('button', { name: 'Resume' }).click();
  await run(30);
  assert.equal(await plain.getByText('Lift now', { exact: true }).count(), 0, 'a pause does not count');
  await run(10);
  await plain.getByText('Lift now', { exact: true }).first().waitFor();
  // No timed final pour, no "Pour done". Drain-only recipes never call for a lift.
  for (const [query, timing] of [['kasuya', [2, 41, 50, 45, 30]], ['', [41, 50, 60]]]) {
    await open(query, timing);
    assert.equal(await pourDone.count(), 0, `${query || 'kalita'} has no Pour done`);
    assert.equal(await plain.locator('[data-lift-banner]').count(), 0);
  }
  await open('sd1&prior=rated', [56, 36, 46, 60]);
  assert.equal(await pourDone.count(), 0);
  await plain.getByText(/^Lift filter in \d+s$/).waitFor();
  await plain.getByText('4:05–4:15', { exact: true }).waitFor();
  assert.equal((await plain.locator('[data-prior-lift]').innerText()).trim(), 'Last 10 g brew · lifted at 4:10 · 4.5/5');
  await run(50);
  await plain.getByText('Lift filter now', { exact: true }).waitFor();
  await plain.getByRole('button', { name: 'Filter Lifted' }).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/sd1-lift.png', animations: 'disabled' });
  await run(9);
  await plain.getByText(/^\d+s past 4:15$/).waitFor();
  await open('glitch15&prior=unrated', [36, 45]);
  await run(17);
  assert.equal((await plain.locator('[data-prior-lift]').innerText()).trim(), 'Last 15 g brew · lifted at 2:25');
  await run(44);
  await plain.getByText('Lift now', { exact: true }).waitFor();
  await plain.getByText('2:20–2:30', { exact: true }).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/glitch-window.png', animations: 'disabled' });
  await run(10);
  await plain.getByText(/^\d+s past 2:30$/).waitFor();
  await open('mameyaV60=15&prior=legacy', [36, 35]);
  await run(13);
  assert.equal((await plain.locator('[data-prior-lift]').innerText()).trim(), 'Last 15 g brew · finished at 1:50');
  await plain.getByRole('button', { name: 'Dripper Lifted' }).click();
  await plain.getByText('Saved to Tasting · Brews').waitFor();
  const [early] = await plain.evaluate(() => window.__saved);
  assert.equal(early.liftConfirmed, true);
  await plain.getByText('Dripper lifted', { exact: true }).waitFor();
  assert.ok(early.actualElapsedMs < early.targetMs);
  // Without a scale, every timed pour names its speed, the last one included.
  for (const [query, pours] of [
    ['kasuya', [[2, '40g total · pour at 5 g/s'], [41, '120g total · pour at 9 g/s'], [50, '200g total · pour at 10 g/s'], [45, '300g total · pour at 11 g/s']]],
  ]) {
    await plain.goto(url + '?' + query);
    await plain.getByText('BREWING', { exact: true }).waitFor();
    for (const [seconds, copy] of pours) {
      await plain.clock.fastForward(seconds * 1000 - 200);
      await plain.clock.runFor(200);
      await plain.getByText(copy, { exact: true }).waitFor();
      if (shots) await plain.screenshot({ path: `${shots}/${query}-plain-${seconds}.png`, animations: 'disabled' });
    }
  }
  // Kasuya publishes a drain time at 15g. At 12g there is none, so the timer
  // names no finish time and never counts past one.
  for (const [dose, durations, finish] of [[15, [40, 46, 6, 37, 7, 24], 'expected drawdown 3:10'], [12, [40, 44, 5, 37, 5, 24], null]]) {
    const { steps } = generateKasuyaSwitch({}, { dose });
    assert.deepEqual(steps.slice(1).map((step, i) => step.timeSeconds - steps[i].timeSeconds), durations);
    await plain.goto(url + '?kasuya=' + dose);
    await plain.getByText('BREWING', { exact: true }).waitFor();
    await plain.getByText(finish || 'finish when it has drained', { exact: true }).waitFor();
    for (const seconds of durations) {
      await plain.clock.fastForward(seconds * 1000);
      await plain.clock.runFor(200);
    }
    await plain.getByText(finish ? 'Open the valve and let the coffee drain for about 30s, then finish.' : 'Open the valve and let the coffee drain fully.').waitFor();
    await plain.clock.fastForward(40000);
    await plain.clock.runFor(200);
    await plain.getByRole('button', { name: 'Finish brew' }).waitFor();
    if (shots) await plain.screenshot({ path: `${shots}/kasuya-drain-${dose}.png`, animations: 'disabled' });
    if (finish) await plain.getByText(/past expected window/).waitFor();
    else {
      await plain.getByText('until it drains', { exact: true }).waitFor();
      await plain.getByText('Finish When Drawdown Ends', { exact: true }).waitFor();
      assert.equal(await plain.getByText(/past expected|over$|drawdown \d/).count(), 0);
    }
  }
  // Skipping ahead and then going back: the steps left run in full from now, so
  // the brew ends sooner than planned and the finish time says when.
  await plain.goto(url + '?kasuya=15');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  await run(5);
  await plain.getByRole('button', { name: 'Next step' }).click();
  await plain.getByRole('button', { name: 'Next step' }).click();
  await plain.getByRole('button', { name: 'Previous step' }).click();
  // Back on the second step at 0:05, planned for 0:40.
  await plain.getByText('expected drawdown 2:35', { exact: true }).waitFor();
  for (const seconds of [46, 6, 37, 7, 24]) await run(seconds);
  await plain.getByText('Open the valve and let the coffee drain for about 30s, then finish.').waitFor();
  assert.equal(clockOf(await plain.locator('[data-brew-ring-text]').innerText()), 125);
  assert.equal(await plain.getByText(/past expected window/).count(), 0);
  await run(32);
  await plain.getByText(/past expected window/).waitFor();
  // Kasuya's open bloom: his clock at 15g, confirmed steps at any other dose.
  await plain.goto(url + '?openBloom=15&prior=rated');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  await plain.getByText('Lift at 2:30', { exact: true }).waitFor();
  await plain.getByText('40g total · pour at 5.7 g/s', { exact: true }).waitFor();
  for (const [seconds, copy] of [[41, /Keep the valve open. Pour in circles to 120g/], [39, /Close the valve, then pour in circles to 220g/], [40, /Open the valve and let the coffee drain/], [30, /Stop the brew and take the dripper off/]]) {
    await plain.clock.fastForward(seconds * 1000);
    await plain.clock.runFor(200);
    await plain.getByText(copy).waitFor();
    if (seconds === 39) assert.equal(await plain.locator('[data-lift-banner]').count(), 0, 'the Switch is closed');
    if (seconds === 40) {
      assert.equal(await pourDone.count(), 0);
      await plain.getByText('At 2:30', { exact: true }).waitFor();
      assert.equal((await plain.locator('[data-prior-lift]').innerText()).trim(), 'Last 15 g brew · lifted at 2:25 · 4.5/5');
    }
    if (seconds === 30) await plain.getByText('Lift now', { exact: true }).waitFor();
  }
  if (shots) await plain.screenshot({ path: shots + '/open-bloom-15.png', animations: 'disabled' });
  await plain.goto(url + '?openBloom=20');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  await plain.getByText('finish when it has drained', { exact: true }).waitFor();
  assert.equal(await plain.locator('[data-lift-banner]').count(), 0);
  assert.equal(await plain.getByText(/@[1-9]:|@0:[1-9]|Lift at|expected/).count(), 0, 'no clock time at 20g');
  await plain.goto(url + '?leaves20');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  await plain.getByText(/Pour 46g over about 9 seconds/).waitFor();
  for (const seconds of [31, 30, 14, 48]) {
    await plain.clock.fastForward(seconds * 1000 - 200);
    await plain.clock.runFor(200);
  }
  await plain.getByText(/^Lift in [1-3]s$/).waitFor();
  await plain.getByText('At 2:05', { exact: true }).waitFor();
  await plain.clock.fastForward(2000);
  await plain.clock.runFor(200);
  await plain.getByRole('button', { name: 'Dripper Lifted' }).waitFor();
  assert.equal(await plain.getByText(/past (expected )?window/).count(), 0);
  if (shots) await plain.screenshot({ path: shots + '/leaves-manual.png', animations: 'disabled' });
  for (const [query, timing, lift, cue] of [
    ['glitchV60', [36, 40, 15, 17], '1:50', /shallow pool/],
    ['mameyaV60', [36, 35, 10, 17], '1:40', /water still covers/],
  ]) {
    await plain.goto(url + '?' + query);
    await plain.getByText('BREWING', { exact: true }).waitFor();
    for (const seconds of timing) {
      await plain.clock.fastForward(seconds * 1000 - 200);
      await plain.clock.runFor(200);
    }
    await plain.getByText(cue).first().waitFor();
    await plain.getByText('At ' + lift, { exact: true }).waitFor();
    await plain.clock.fastForward(2100);
    await plain.clock.runFor(200);
    await plain.getByRole('button', { name: 'Dripper Lifted' }).waitFor();
  }
  await plain.goto(url + '?leavesWave');
  await plain.getByText('BREWING', { exact: true }).waitFor();
  for (const seconds of [31, 20, 16, 36]) {
    await plain.clock.fastForward(seconds * 1000 - 200);
    await plain.clock.runFor(200);
    await plain.getByText(/^(Lift at|At) 1:45$/).waitFor();
  }
  await plain.getByText(/^Lift in [1-3]s$/).waitFor();
  if (shots) await plain.screenshot({ path: shots + '/wave-manual.png', animations: 'disabled' });
  await plain.clock.fastForward(2000);
  await plain.clock.runFor(200);
  await plain.getByText('Lift now', { exact: true }).first().waitFor();
  await plain.goto(url);
  await plain.getByText(/Lift when the flow slows to drips/).waitFor();
  // Pause stays whole on an iPhone SE for every step of every kind of recipe.
  const cramped = [];
  const recipes = ['', 'dose=10', 'mameyaV60=15&prior=rated', 'glitch15&prior=rated', 'glitch12', 'glitchV60=12', 'glitchV60=20', 'mameyaV60', 'leaves20', 'leavesWave', 'kasuya', 'openBloom=15', 'openBloom=20', 'glitchCard=12', 'sd1'];
  for (const withScale of [true, false]) {
    const walks = await Promise.all(recipes.map((query) => walkBrew(query, withScale)));
    for (const [index, worst] of walks.entries()) {
      const query = recipes[index];
      if (process.env.SCALE_SHOTS) console.log(withScale ? 'scale' : 'plain', query || 'kalita', JSON.stringify(worst));
      if (worst.spare < 0 || worst.ringSpare < 0 || (!withScale && worst.lineSpare < 0) || worst.gap < -1) cramped.push([withScale ? 'scale' : 'plain', query, worst]);
    }
  }
  assert.deepEqual(cramped, [], 'every control and line must stay whole on an iPhone SE');
  console.log('Scale UI flow passed');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
  process.exit(process.exitCode || 0);
}
