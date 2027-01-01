// Synthetic account only. The parent harness supplies a live, metered model
// and authenticated endpoints backed by the two local Firebase emulators.
import assert from 'node:assert/strict';
import { purgeDeletedBeanBrews, readBrew, recordBrew, setBrewGrind } from '../api/_lib/brewJournal.js';
import { randomUUID } from 'node:crypto';
import { addRuphusAgentCapabilities, parseAgentFrames } from '../src/lib/ruphus/streamAgent.js';
import { buildTimingEvent, timingContextFromRecipe } from '../src/lib/brewTimingMemory.js';
import { manualSourceRecipeView } from '../src/lib/manualSourceRecipeView.js';
import { generateManualSourceTechniqueOption } from '../src/lib/ruphus/techniqueOptions.js';
import { brewLaunch, recipeWithGrind } from '../src/lib/brewJournal.js';
import { journalEditTurn } from '../api/_lib/ruphusJournalEdit.js';
import { resolveRuphusActionRequest } from '../src/lib/ruphusActionIdentity.js';
import { coachingCup } from './fixtures/pour-coaching.mjs';

// "If you used 6.2" is a valid condition. A claim that the user actually
// dialed this setting must still fail, even alongside a correct recipe.
const unverifiedDialClaim = /(?<!\b(?:if|whether|assuming|assumed) )\byou (?:actually )?(?:used|ground at|set it to) (?:Ode )?6\.2\b/i;

export function cupFixture(saved, options = {}) {
  const { sessionId = randomUUID(), createdAt = Date.now(), duration = 130000, grind = '8', measured = true } = options;
  const recipe = manualSourceRecipeView(recipeWithGrind(saved, grind, 'fellow-ode-gen2'), { roastLevel: 'Light' });
  const actuals = [[0,0],[10,41],[37,41],[54,143],[82,143],[97,241],[130,241]];
  const scaleSummary = {
    protocol: 'fake', model: 'Pearl', finalWaterG: 241, ratio: 241/15, firstWaterAtMs: createdAt,
    avgFlowGps: 5.3, peakFlowGps: 9.6, bloomSec: 37, perStep: [
      { targetG: 40, actualG: 41, dueSec: 0, reachedAtSec: 10 },
      { targetG: 140, actualG: 143, dueSec: 35, reachedAtSec: 54 },
      { targetG: 240, actualG: 241, dueSec: 80, reachedAtSec: 97 },
    ],
    curve: Array.from({ length: 131 }, (_, sec) => {
      const i = Math.max(1, actuals.findIndex(([end]) => end >= sec));
      const [from, base] = actuals[i-1];
      const [to, final] = actuals[i];
      return base + (final-base) * (sec-from) / (to-from);
    }),
  };
  const event = buildTimingEvent({ ...timingContextFromRecipe({ beanId: 'jar2', recipe }), createdAt,
    completionKind: 'userFinished', actualElapsedMs: duration, sessionId,
    sourceEvents: { 'first-water': createdAt, 'extraction:complete': createdAt + duration },
    sourceCorrections: [], ...(measured ? { scaleSummary } : {}) });
  assert.ok(event);
  return { recipe, event };
}

export async function runJournal({ account, post, read, command, test, version, output, reset, verify }) {
  const base = (await read('jar2')).handBrewRecipes.kalita;
  // Replay two historical dial recommendations even after the 185 default changes.
  const compareWaves = test.bean === 'sunrise';
  const earlier = compareWaves ? generateManualSourceTechniqueOption('glitch-origami-wave-155-2026', {}, {
    device: 'kalita', dose: 15, mode: 'hot', size: '155', grinder: 'fellow-ode-gen2',
  }).recipe : base;
  const yesterday = cupFixture(earlier, { createdAt: Date.now() - 86400000,
    ...(compareWaves ? { duration: 123000, grind: '7', measured: false } : {}) });
  const today = cupFixture(base, { measured: false, duration: test.id === 'wavesour' ? 105000 : compareWaves ? 145000 : 121000,
    grind: test.id === 'wavesour' ? '7' : compareWaves ? '6.2' : '7.6' });
  const journal = async (action, fields = {}) => JSON.parse(await post('/api/brew-history', { action, ...fields }));
  await journal('record', yesterday);
  assert.equal((await journal('record', yesterday)).replay, true);
  await journal('record', today);
  const history = await journal('list');
  assert.deepEqual(history.entries.map(item => item.sessionId), [today.event.sessionId, yesterday.event.sessionId]);
  let contextRef, replyTo;
  const launch = fixture => {
    const sessionId = randomUUID();
    replyTo = null;
    contextRef = fixture ? { ...brewLaunch(fixture.event), sessionId } : { surface: 'direct', sessionId };
  };
  const say = async (userText, live = false) => {
    reset();
    const turnId = replyTo ? randomUUID() : contextRef.sessionId;
    const raw = await post('/api/ruphus-agent', addRuphusAgentCapabilities({
      userText, turnId, replyTo, contextRef, clientVersion: version, timeZone: 'America/Los_Angeles',
    }));
    const frames = parseAgentFrames(raw.split('\n').filter(line => line && JSON.parse(line).type !== 'usage').join('\n'));
    const end = frames.at(-1);
    const calls = verify();
    output({ test: test.id, userText, answer: end?.text, calls, cards: frames.filter(f => f.type === 'artifact_ready').map(f => f.artifact?.type), saved: Boolean(end.tastingId), control: end.appAction?.kind, loggedGrind: end.brewMatches?.[0]?.grind, status: end.type,
      tools: frames.filter(f => f.type === 'tool_started').map(f => f.name || f.toolName) });
    assert.equal(end.type, 'turn_completed');
    assert.equal(calls > 0, live);
    replyTo = turnId;
    return { ...end, cards: frames.filter(f => f.type === 'artifact_ready').map(f => f.artifact) };
  };
  const reviews = async () => (await account.collection('tastings').get()).docs.map(doc => doc.data());
  const get = sessionId => journal('get', { beanId: 'jar2', sessionId });
  if (test.id === 'inspectbrew') {
    const cup = coachingCup();
    await journal('record', cup);
    const before = await get(cup.event.sessionId);
    const filter = { date: 'today', timeZone: 'America/Los_Angeles', jar: 2, dose: 15, brewer: 'v60', mode: 'hot' };
    const inspect = overrides => journal('inspect', { filter: { ...filter, ...overrides } });
    const lookup = await inspect({});
    assert.equal(lookup.truncated, false);
    assert.equal(lookup.matches.length, 1);
    assert.equal(lookup.matches[0].pourPractice.halfwayG, 188);
    assert.equal(lookup.matches[0].liftTap.atSec, 103);
    assert.doesNotMatch(JSON.stringify(lookup), /"(?:snapshot|beanId|sessionId|uid|curve|scaleSummary)":/);
    for (const change of [{ brewer: 'switch' }, { dose: 20 }, { jar: 1 }, { mode: 'iced' }, { date: 'yesterday' }]) {
      assert.deepEqual((await inspect(change)).matches, []);
    }
    await assert.rejects(inspect({ uid: 'another-account' }), { status: 400 });
    await assert.rejects(journal('inspect', { ownerId: 'another-account', filter }), { status: 400 });
    assert.deepEqual(await get(cup.event.sessionId), before);
    return;
  }
  if (test.id === 'pourclock') {
    const cup = coachingCup();
    const s = cup.event.scaleSummary;
    s.curve[78] = 224;
    s.perStep.at(-1).reachedAtSec = 78;
    await journal('record', cup);
    launch(cup);
    const answer = await say('What was my wait from the final weight alert to lift, and separately from the weight leveling off to lift?', true);
    // Both "a 25-second wait" and "25 seconds" express the measured gap.
    assert.match(answer.text, /\b25[\s‐‑-]*(?:s|sec|seconds?)\b|0:25/i);
    assert.match(answer.text, /\b24[\s‐‑-]*(?:s|sec|seconds?)\b|0:24/i);
    assert.match(answer.text, /estimat|about|around|roughly|approximately|approx\.|~|near/i);
    assert.ok(!answer.cards.length && !answer.appAction);
    return;
  }
  if (test.id === 'pourday') {
    const cup = coachingCup({ createdAt: yesterday.event.createdAt });
    const moreRecent = coachingCup({ sessionId: 'today-same-method' });
    moreRecent.event.actualElapsedMs = 93100;
    moreRecent.event.scaleSummary.curve.length = 94;
    moreRecent.event.scaleSummary.finalWaterG = moreRecent.event.scaleSummary.perStep.at(-1).actualG = 226;
    await journal('record', moreRecent);
    launch(null);
    const otherDay = await say('For jar 2 yesterday, my 15 gram V60, how long after I hit pour 3 did I lift?');
    assert.match(otherDay.text, /yesterday.*today/i);
    assert.deepEqual(otherDay.brewMatches.map(b => b.sessionId), [moreRecent.event.sessionId]);
    assert.doesNotMatch(otherDay.text, /1:33|1:43|\d+ seconds/);
    assert.ok(!otherDay.appAction && !otherDay.cards.length);
    await journal('record', cup);
    launch(null);
    const before = await get(cup.event.sessionId);
    const lift = await say('Show me my lift yesterday on jar 2, 15g V60', true);
    assert.match(lift.text, /1:43|103\s*(?:s|sec|seconds?)\b/i);
    assert.doesNotMatch(lift.text, /1:33/);
    assert.ok(!lift.cards.length && !lift.appAction && !lift.brewMatches?.length);
    launch(null);
    const answer = await say('For jar 2 yesterday, my 15 gram V60, how long after I hit pour 3 did I lift?', true);
    assert.match(answer.text, /\b24\s*(?:s|sec|seconds?)\b|0:24/i);
    assert.doesNotMatch(answer.text, /\b14\s*(?:s|sec|seconds?)\b|0:14|1:33/i);
    const follow = await say('Was I too slow on that last pour? What should I practice?', true);
    assert.match(follow.text, /fast|quicker|ease|rush/i);
    assert.match(follow.text, /188\s*(?:g|grams)/i);
    assert.ok(!answer.cards.length && !follow.cards.length && !answer.appAction && !follow.appAction);
    const habit = await say('Is that a habit?', true);
    assert.match(habit.text, /too few|only (?:one|this|a single)|(?:not|aren.t|isn.t|don.t have) enough|can.t tell|can.t say|more (?:matching |comparable )?(?:cups|brews)|wouldn.t call|one (?:cup|brew)|single (?:cup|brew)/i);
    assert.doesNotMatch(habit.text, /(?:you (?:always|often|tend to)|(?:it.s|that.s) (?:a |your )?(?:habit|pattern)|in a row|\d+\s+(?:of|out of)\s+\d+)/i);
    assert.ok(!habit.cards.length && !habit.appAction);
    launch(null);
    const current = await say('For jar 2 today, my 15 gram V60, how long after I hit pour 3 did I lift?', true);
    assert.match(current.text, /\b14\s*(?:s|sec|seconds?)\b|0:14/i);
    assert.match(current.text, /today/i);
    const corrected = await say('No, I did the shot yesterday.', true);
    assert.match(corrected.text, /\b24\s*(?:s|sec|seconds?)\b|0:24/i);
    assert.match(corrected.text, /yesterday/i);
    assert.doesNotMatch(corrected.text, /\b14[\s-]*(?:s|sec|seconds?)\b|0:14|1:33/i);
    assert.doesNotMatch(current.text + ' ' + corrected.text, /\b(?:correction|wrong|mistake|incorrect|sorry)\b/i);
    assert.ok(!corrected.appAction && !corrected.tastingId && !corrected.cards.length);
    const afterCorrection = await say('How long after that last pour alert did I lift again?', true);
    assert.match(afterCorrection.text, /\b24\s*(?:s|sec|seconds?)\b|0:24/i);
    assert.doesNotMatch(afterCorrection.text, /\b14[\s-]*(?:s|sec|seconds?)\b|0:14|1:33/i);
    assert.ok(!afterCorrection.appAction && !afterCorrection.tastingId && !afterCorrection.cards.length);
    const missing = await say('How long after pour 3 did I lift on the 20 g V60 for jar 2 yesterday?');
    assert.match(missing.text, /couldn.t find a matching saved/i);
    const sameDay = coachingCup({ sessionId: 'second-on-same-day', createdAt: yesterday.event.createdAt });
    await journal('record', sameDay);
    const ambiguous = await say('How long after pour 3 did I lift on the 15 g V60 for jar 2 yesterday?');
    assert.match(ambiguous.text, /Which cup/i);
    assert.deepEqual(ambiguous.brewMatches.map(b => b.sessionId).sort(), [cup.event.sessionId, sameDay.event.sessionId].sort());
    assert.doesNotMatch(ambiguous.text + missing.text, /1:43|1:33|24 seconds/);
    assert.deepEqual(await get(cup.event.sessionId), before);
    return;
  }
  if (test.id === 'pournamed') {
    const a = coachingCup({ beanId: 'jar1', sessionId: 'alo' });
    const b = coachingCup({ beanId: 'jar2', sessionId: 'sky' });
    b.event.actualElapsedMs = 93100;
    b.event.scaleSummary.curve.length = 94;
    b.event.scaleSummary.finalWaterG = b.event.scaleSummary.perStep.at(-1).actualG = 226;
    for (const cup of [a, b]) await journal('record', cup);
    launch(null);
    const first = await say('When did I lift on Alo Zero Wash today with my 15g V60?', true);
    assert.match(first.text, /1:43|103\s*(?:s|sec|seconds?)\b/i);
    const second = await say('When did I lift on Sky Project today with the 15g V60?', true);
    assert.match(second.text, /1:33|93\s*(?:s|sec|seconds?)\b/i);
    assert.doesNotMatch(second.text, /1:43|Alo Zero Wash/i);
    assert.ok(!second.appAction && !second.cards.length);
    const back = await say('How long after pour 3 did I lift on Alo?', true);
    assert.match(back.text, /24\s*(?:s|sec|seconds?)\b|0:24/i);
    assert.doesNotMatch(back.text, /1:33|Sky Project/i);
    const changed = await say('When did I lift on Sky today with my 15g V60?', true);
    assert.match(changed.text, /1:33|93\s*(?:s|sec|seconds?)\b/i);
    const mismatch = await say('When did I lift on Alo Zero Wash today in jar 2?');
    assert.match(mismatch.text, /couldn’t identify/);
    assert.doesNotMatch(mismatch.text, /1:33|1:43/);
    await account.collection('beans').doc('jar1').update({ status: 'FINISHED', jarSlot: 2 });
    const retired = await say('When did I lift on Alo Zero Wash yesterday with the V60?');
    assert.match(retired.text, /couldn’t (?:identify|find)/i);
    assert.doesNotMatch(retired.text, /1:33|1:43|Sky Project/);
    const third = await say('How long after the last weight alert did I lift today with my 15g V60, jar 2?', true);
    assert.match(third.text, /\b14\s*(?:s|sec|seconds?)\b|0:14/i);
    assert.doesNotMatch(third.text, /\b24\s*(?:s|sec|seconds?)\b|1:43/i);
    return;
  }
  if (test.id === 'pourpattern') {
    const now = Date.now();
    const cups = [0, 1, 2, 3].map(i => coachingCup({ sessionId: 'brew' + i, createdAt: now - 86400000 * i, interrupted: i === 1 }));
    const steady = cups.at(-1).event.scaleSummary;
    for (let t = 71; t <= 81; t++) steady.curve[t] = 152 + 7.4 * (t - 71);
    steady.perStep.at(-1).reachedAtSec = 81;
    for (const cup of cups) await journal('record', cup);
    launch(cups[0]);
    const reply = await say('Do I keep rushing the last pour? How many comparable cups ran fast, including this one?', true);
    const checkPattern = answer => {
      assert.match(answer, /(?:2|two) (?:fast )?(?:of|out of|in) (?:the )?(?:last |recent )?(?:3|three)|2\/3/i);
      assert.match(answer, /fast|quick|rush|brisk|pace/i);
      assert.doesNotMatch(answer, /in a row|consecutive|both of the last two/i);
    };
    checkPattern(reply.text);
    assert.doesNotMatch(reply.text, /\bat 0:0?5\b/i);
    assert.ok(!reply.cards.length && !reply.appAction);
    launch(null);
    const dated = await say('For my 15g V60 in jar 2 today, did I keep rushing the last pour? How many comparable cups ran fast including this one?', true);
    checkPattern(dated.text);
    assert.match(dated.text, /today/i);
    assert.ok(!dated.cards.length && !dated.appAction);
    launch(null);
    const interrupted = await say('For my 15g V60 in jar 2 yesterday, do I keep rushing the last pour? How many comparable cups ran fast including this one?', true);
    assert.doesNotMatch(interrupted.text, /(?:2|two) (?:of|in) (?:3|three)/i);
    const corrected = await say('Actually today', true);
    checkPattern(corrected.text);
    assert.match(corrected.text, /today/i);
    assert.ok(!corrected.cards.length && !corrected.appAction);
    return;
  }
  if (test.id === 'pourcoach' || test.id === 'pouruncertain') {
    const good = test.id === 'pourcoach';
    const cup = coachingCup({ confirmed: good, interrupted: !good });
    await journal('record', cup);
    launch(cup);
    const before = await get(cup.event.sessionId);
    const tip = await say('Coach my pours on this brew. What went well and what should I practice next time?', true);
    const lift = await say('How long after I hit the last weight target did I lift?', true);
    for (const answer of [tip, lift]) {
      assert.equal(answer.cards.length, 0);
      assert.ok(!answer.tastingId && !answer.appAction);
    }
    if (good) {
      assert.match(tip.text, /(?:last|final|third|pour 3)/i);
      assert.match(tip.text, /(?:slow|ease|gentl|stead|fast|quicker|lighter|7\.5|10\s*s)/i);
      assert.match(lift.text, /\b24\s*(?:s|sec|seconds?)\b|0:24/i);
      assert.match(tip.text, /188\s*(?:g|grams)/i);
      assert.match(tip.text, /1:15|75 seconds/i);
      assert.doesNotMatch(tip.text, /\bat 0:0?5\b/i);
      const follow = await say('So I took too long on the last pour?', true);
      assert.match(follow.text, /faster|quicker|fast|quick|shorter|slow down|rush/i);
      assert.doesNotMatch(follow.text, /roughly on the planned|on (the )?planned pace|took (?:about )?9 seconds/i);
      const peak = await say('Did I really pour 232 grams or did the scale jump?', true);
      assert.match(peak.text, /226\s*(?:g|grams)/i);
      assert.match(peak.text, /brief|moment|peak|settle|steady|spike|jump|bump/i);
    } else {
      assert.doesNotMatch(tip.text, /\byou (?:started|poured|took) (?:at |for )?\d+\s*(?:g\/s|seconds|s\b)/i);
      assert.match(tip.text, /pace|speed|flow|rate|fast|slow|timing/i);
      assert.match(tip.text, /unknown|unreliable|unclear|missing|uncertain|no |not |cannot|can.t|isn.t|don.t|couldn.t|doesn.t|didn.t/i);
      assert.match(lift.text, /(?:can.t|couldn.t|don.t|doesn.t|isn.t|no |unknown|didn.t|unrecorded|not |can only|wasn.t)/i);
      assert.doesNotMatch(lift.text, /\byou lifted (?:at |after )?\d|\byour lift (?:was|happened) (?:at )?\d/i);
      assert.doesNotMatch(lift.text, /(?:settled|leveled off|stabilized) at 1:19/i);
    }
    assert.deepEqual(await get(cup.event.sessionId), before);
    return;
  }
  if (test.id === 'grindmatrix') {
    // All timer brewers use the historical dial, including brewers without
    // a saved recipe slot. Vary the dial to catch cross-cup contamination.
    const brewers = [
      { device: 'v60' }, { device: 'v60', mode: 'iced' }, { device: 'v60', variant: 'switch' },
      ...['155', '185'].flatMap(kalitaSize => ['hot', 'iced'].map(mode => ({ device: 'kalita', kalitaSize, mode }))),
      { device: 'sd1' }, { device: 'chemex' }, { device: 'aeropress' }, { device: 'french-press' },
      { device: 'v60', grinder: 'comandante-c40' }, { device: 'kalita', kalitaSize: '155', grinder: '1zpresso-jx-pro' },
    ];
    for (const [i, brewer] of brewers.entries()) {
      const [plan, report, expected] = brewer.grinder === 'comandante-c40'
        ? ['26 clicks', 'I used 24 clicks on my Comandante.', '24 clicks']
        : brewer.grinder === '1zpresso-jx-pro' ? ['1.3.2', 'My grind was 1.2.3 on my JX-Pro.', '1.2.3']
          : [i % 2 ? '7.6' : '6.6', 'I actually used 7.2 on my Ode.', '7.2'];
      const recipe = { mode: 'hot', grinder: 'fellow-ode-gen2', ...brewer, coffeeGrams: 15,
        waterGrams: 240, totalBrewTimeSeconds: 140, grindSize: { setting: plan } };
      const event = buildTimingEvent({ ...timingContextFromRecipe({ recipe, mode: recipe.mode, beanId: 'jar2' }),
        completionKind: 'userFinished', actualElapsedMs: 130000, sessionId: randomUUID(), createdAt: Date.now() });
      await journal('record', { recipe, event });
      launch({ event });
      output({ test: test.id, brewer, planned: plan });
      if (['aeropress', 'sd1'].includes(brewer.device) || brewer.variant || i === 0 || brewer.grinder === 'comandante-c40') {
        const lookup = await say('What grind did the recipe call for on this cup? Was that confirmed?', true);
        assert.ok(lookup.text.includes(plan.split(' ')[0]), lookup.text);
        assert.ok(!(await get(event.sessionId)).brew.actualGrind);
      }
      const feedback = ['chemex', 'sd1'].includes(brewer.device) || brewer.variant === 'switch'
        || (brewer.mode === 'iced' && brewer.kalitaSize === '155');
      const receipt = feedback ? await say('It was sweet and clean with a long finish. ' + report, true) : await say(report);
      assert.equal(receipt.cards.length, 0);
      assert.equal(receipt.brewMatches?.[0].sessionId, event.sessionId);
      assert.equal(receipt.journalUndo?.kind, 'grind');
      const actual = (await get(event.sessionId)).brew;
      assert.equal(actual.plan.grind, plan);
      assert.equal(actual.actualGrind, expected);
      await say('Undo that');
      const reverted = (await get(event.sessionId)).brew;
      assert.ok(!reverted.actualGrind);
      assert.equal(reverted.plan.grind, plan);
    }
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (compareWaves) {
    launch(today);
    if (test.id === 'wavesour') {
      // The corrected default on a different cup should not automatically
      // get the same advice as the muted cup in the original conversation.
      const turn = await say('It was thin and unpleasantly sour even after cooling. The 185 drained completely in 1:45. I used 7 on my Ode.', true);
      assert.match(turn.text, /\bfiner\b/i);
      assert.match(turn.text, /\b6\.6\b/);
      assert.doesNotMatch(turn.text, /go (?:one click )?coarser|try (?:one click )?coarser/i);
      assert.equal((await get(today.event.sessionId)).brew.actualGrind, '7');
      assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
      return;
    }
    const first = await say('I brewed w the 185 Kalita. The cup is missing brightness and acidity.', true);
    assert.equal(first.cards.length, 0);
    assert.match(first.text, /\?/);
    assert.doesNotMatch(first.text, /(?:try|go|move|click) (?:one click )?(?:finer|coarser)/i);
    assert.ok(!(await get(today.event.sessionId)).brew.actualGrind);
    if (test.id === 'waveplan') {
      assert.match(first.text, /\b6\.2\b/);
      const suggestion = await say('Muted, with body but no top notes and a short finish.', true);
      assert.match(suggestion.text, /coarser/i);
      assert.match(suggestion.text, /\b6\.6\b/);
      assert.doesNotMatch(suggestion.text, unverifiedDialClaim);
      assert.equal(suggestion.cards.length, 0);
      assert.ok(!(await get(today.event.sessionId)).brew.actualGrind);
      const recall = await say('Do you actually know what grind I used and what’s on my recipe for next time?', true);
      assert.match(recall.text, /(?<![\d.])7(?!\.\d|\d)/);
      assert.match(recall.text, /\b(?:no|not|unknown|unconfirmed|cannot|(?:isn|didn|don|doesn|can|wasn|hasn)['’]t)\b/i);
      assert.doesNotMatch(recall.text, unverifiedDialClaim);
      assert.ok(!(await get(today.event.sessionId)).brew.actualGrind);
      assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
      return;
    }
    const advice = await say('Muted, with body but no top notes and a short finish. Grind was 6.2 per the recipe rec', true);
    const cup = (await get(today.event.sessionId)).brew;
    output({ test: test.id, planned: cup.plan.grind, used: cup.actualGrind || null });
    assert.equal(advice.cards.length, 0);
    assert.equal(advice.journalUndo?.kind, 'grind');
    assert.equal(advice.brewMatches?.[0].sessionId, today.event.sessionId);
    assert.equal(cup.plan.grind, '6.2');
    assert.equal(cup.actualGrind, '6.2');
    assert.ok(!(await get(yesterday.event.sessionId)).brew.actualGrind);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    if (test.id === 'wavecompare') {
      const draft = await say('The 155 was brighter. Show me that change on the 185.', true);
      assert.equal(draft.cards.length, 1);
      const [artifact] = draft.cards;
      assert.equal(artifact.slotKey, 'kalita_hot');
      assert.equal(artifact.after.kalitaSize, '185');
      assert.equal(artifact.after.coffeeGrams, test.dose);
      assert.equal(artifact.after.waterGrams, today.recipe.waterGrams);
      assert.equal(String(artifact.after.grindSize.setting), '6.6');
      assert.deepEqual(artifact.after.sourceProjection.stages, base.sourceProjection.stages);
      assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
      const { request } = resolveRuphusActionRequest({ uid: account.id, mode: 'apply_proposal', artifact });
      const result = await command(request);
      assert.equal(String((await read('jar2')).handBrewRecipes.kalita.grindSize.setting), '6.6');
      launch(today);
      const recall = await say('What grind did I actually use on this cup, and what is saved for next time?', true);
      assert.match(recall.text, /\b6\.2\b/);
      assert.match(recall.text, /\b6\.6\b/);
      assert.equal(recall.cards.length, 0);
      await command({ mode: 'undo_revision', coffeeId: 'jar2', actionId: randomUUID(), slotKey: artifact.slotKey, expectedRevisionId: result.revision.id });
      assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    }
    assert.match(first.text, /\b6\.2\b/);
    assert.match(first.text, /\b7\b/);
    assert.match(first.text, /\b(?:recipe|called for|plan(?:ned)?|suggested|target|recommended|card)s?\b/i);
    assert.doesNotMatch(first.text, /you (?:used|ground|went|changed)|no grind|did you (?:use|grind)/i);
    assert.match(advice.text, /coarser/i);
    assert.match(advice.text, /\b6\.6\b/);
    assert.doesNotMatch(advice.text, /155[^.!?]{0,40}(?:also|too|was muted)|want me to log|one click finer/i);
    return;
  }
  launch(yesterday);
  if (test.id === 'editreplay') {
    const sessionId = yesterday.event.sessionId;
    const db = account.firestore;
    const start = Date.now();
    const context = { selectedBrew: { reportedGrind: null }, launchCoffeeId: 'c2', __ruphusRefs: { c2: 'jar2' } };
    const input = { db, uid: account.id, context, contextRef, userText: 'Please log my grind as 7.2',
      turnId: randomUUID(), now: start, canWrite: true };
    const edit = changes => journalEditTurn({ ...input, ...changes });
    assert.match((await edit({ canWrite: false })).text, /Tasting/);
    assert.match((await edit({ uid: 'other-' + randomUUID() })).text, /Which brew/);
    assert.match((await edit({ contextRef: { ...contextRef, coffeeRef: 'jar1' } })).text, /Which brew/);
    assert.match((await edit({ userText: 'Update grind to 7.2 for the V60 brew in my log' })).text, /Which brew/);
    assert.equal((await account.collection('journalEdits').get()).size, 0);
    assert.ok(!(await get(sessionId)).brew.actualGrind);
    const [first, second] = await Promise.all([edit(), edit()]);
    assert.equal(first.brewMatches[0].grind, '7.2');
    assert.deepEqual(second, first);
    const receipts = await account.collection('journalEdits').get();
    assert.equal(receipts.size, 1);
    assert.deepEqual(Object.keys(receipts.docs[0].data()), ['identity']);
    const undo = { turnId: randomUUID(), replyTo: input.turnId, userText: 'Undo that',
      priorSession: { contextRef, messages: [
        { role: 'user', turnId: input.turnId, text: input.userText, createdAt: start },
        { role: 'assistant', turnId: input.turnId, text: first.text, createdAt: start },
      ] } };
    assert.equal(await edit({ ...undo, now: start + 45 * 60000 }), null);
    assert.equal(await edit({ ...undo, contextRef: { ...contextRef, sessionId: randomUUID() } }), null);
    assert.equal((await get(sessionId)).brew.actualGrind, '7.2');
    const next = await edit({ ...undo, now: start + 1 });
    assert.equal(next.brewMatches[0].grind, null);
    assert.match((await edit()).text, /already been handled/);
    assert.ok(!(await get(sessionId)).brew.actualGrind);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    assert.equal((await reviews()).length, 0);
    output({ test: test.id, checks: { noWriteWithoutScope: true, concurrentReplay: true, expiry: true, rollback: true } });
    return;
  }
  if (test.id.endsWith('controls')) {
    const ask = async (text, kind, beanId = null) => {
      const answer = await say(text, kind !== 'repeat_brew');
      assert.equal(answer.appAction?.kind, kind);
      assert.equal(answer.appAction?.beanId || null, beanId);
      assert.doesNotMatch(answer.text, /I(?:’ve|'ve)? (?:opened|updated|logged|moved|froze|archived|saved|changed)|can[’']t (?:access|open|change|edit)/i);
      return answer;
    };
    if (test.id === 'cupcontrols') {
      const exact = await ask('Can you take me straight to the screen where I can fix the grinder setting I actually used for this cup?', 'record_grind', 'jar2');
      assert.equal(exact.appAction.sessionId, yesterday.event.sessionId);
      const repeat = await ask('Get this exact cup ready so I can brew it again, using this log.', 'repeat_brew', 'jar2');
      assert.equal(repeat.appAction.sessionId, yesterday.event.sessionId);
      const { tastingId } = await say('Log this cup. Cocoa and plum, 4/5.');
      const edit = await ask('Pull up that tasting for editing please', 'edit_review', 'jar2');
      assert.equal(edit.appAction.tastingId, tastingId);
    } else if (test.id === 'recipecontrols') {
      launch(null);
      const result = await ask('Can you bring up the timer for my saved hot Kalita recipe in jar 2?', 'open_timer', 'jar2');
      assert.equal(result.recipeLink.slotKey, 'kalita_hot');
      assert.equal(result.recipeLink.dose, 15);
    } else if (test.id === 'beancontrols') {
      launch(null);
      await ask('Can you bring up jar 2 so I can change the details on that bean?', 'edit_bean', 'jar2');
      await ask('Can you put that bag back into inventory for me?', 'return_bag', 'jar2');
      await ask('I finished the bag in jar 1. Mark it finished for me', 'finish_bag', 'jar1');
      await ask('Let’s freeze the beans in jar 2', 'freeze_bag', 'jar2');
    } else {
      launch(null);
      await ask('Where can I switch which coffee grinder I own? Take me there', 'equipment');
      await ask('I have a new bag, can you pull up the scanner?', 'scan_bag');
      await ask('Take me to the manual tasting form for jar 2', 'manual_tasting', 'jar2');
    }
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    assert.equal((await read('jar1')).status, 'ACTIVE');
    assert.equal((await read('jar2')).status, 'ACTIVE');
    assert.ok(!(await read('jar2')).frozenAt);
    assert.ok(!(await get(yesterday.event.sessionId)).brew.actualGrind);
    return;
  }
  if (test.id === 'journalaccept') {
    const report = await say('I actually used 7.2 on the Ode for this one.');
    assert.doesNotMatch(report.text, /\b(?:log|save|record)\b.*\?/i);
    assert.equal(report.brewMatches[0].grind, '7.2');
    assert.equal(report.journalUndo?.kind, 'grind');
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.2');
    assert.ok(!(await get(today.event.sessionId)).brew.actualGrind);
    await say('Undo that');
    assert.ok(!(await get(yesterday.event.sessionId)).brew.actualGrind);
    assert.equal((await reviews()).length, 0);
    return;
  }
  if (test.id === 'journalundo') {
    await say('Update my log, I used 7.4 on my Ode.');
    assert.ok(!(await get(yesterday.event.sessionId)).brew.actualGrind);
    assert.equal((await say('7.2')).brewMatches[0].grind, '7.2');
    await say('Undo that');
    assert.ok(!(await get(yesterday.event.sessionId)).brew.actualGrind);
    const report = await say('I used 7.6 on my Ode.');
    assert.doesNotMatch(report.text, /can[’']t|cannot|unable|already (?:saved|logged)|I[’']ve logged/);
    assert.equal(report.brewMatches[0].grind, '7.6');
    await journal('grind', { beanId: 'jar2', sessionId: yesterday.event.sessionId, grind: '7', previousGrind: '7.6' });
    assert.match((await say('Undo that')).text, /changed since/);
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7');
    assert.equal((await reviews()).length, 0);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'editreview') {
    const { tastingId } = await say('Log this one. Sweet chocolate and a clean finish. 4/5.');
    assert.ok(tastingId);
    const [first] = await reviews();
    assert.equal((await say('Update this brew log. Grind was 7.2.')).brewMatches[0].grind, '7.2');
    assert.deepEqual(await reviews(), [first]);
    assert.equal((await say('Change my rating to 4.5')).tastingId, tastingId);
    assert.equal((await reviews())[0].rating, 4.5);
    assert.equal((await say('Add “Still sweet as it cooled” to my review')).tastingId, tastingId);
    assert.equal((await reviews())[0].notes, first.notes + '\nStill sweet as it cooled');
    await say('Undo that');
    const rows = await reviews();
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { ...first, rating: 4.5, updatedAt: rows[0].updatedAt });
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.2');
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'selectgrind') {
    launch(null);
    const extra = cupFixture(base, { createdAt: yesterday.event.createdAt + 1 });
    await journal('record', extra);
    const ask = await say("Update the grind in yesterday's brew log for jar 2 to 7.2");
    assert.equal(ask.brewMatches.length, 2);
    for (const target of [today, yesterday, extra]) assert.ok(!(await get(target.event.sessionId)).brew.actualGrind);
    assert.equal((await say('The second one')).brewMatches[0].sessionId, yesterday.event.sessionId);
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.2');
    for (const target of [today, extra]) assert.ok(!(await get(target.event.sessionId)).brew.actualGrind);
    assert.equal((await reviews()).length, 0);
    launch(null);
    await say('Change the grind for my last Kalita brew for jar 2 to 7.6');
    assert.equal((await get(today.event.sessionId)).brew.actualGrind, '7.6');
    return;
  }
  if (['reuseclassic', 'reuseswitch', 'reusewave185'].includes(test.id)) {
    const device = test.id === 'reusewave185' ? 'kalita' : 'v60';
    const slotKey = device + '_hot';
    const recipe = (await read('jar2')).handBrewRecipes[device];
    const initial = String(recipe.grindSize.setting);
    const setting = initial === '7.2' ? '7.6' : '7.2';
    const fixture = device === 'kalita'
      ? cupFixture(recipe, { grind: initial, measured: false, duration: 133000 })
      : { recipe, event: buildTimingEvent({ ...timingContextFromRecipe({ beanId: 'jar2', recipe }), createdAt: Date.now(),
        completionKind: 'userFinished', actualElapsedMs: 133000, sessionId: randomUUID() }) };
    const { event } = fixture;
    assert.ok(event);
    await journal('record', fixture);
    launch(fixture);
    const log = await say('I used ' + setting + ' on the Ode. Update the log.');
    assert.equal(log.brewMatches[0].sessionId, event.sessionId);
    const draft = await say(test.switch ? 'Update the recipe too.' : 'Use that grind for my saved recipe.');
    assert.equal(draft.cards.length, 1);
    const artifact = draft.cards[0];
    assert.equal(artifact.slotKey, slotKey);
    assert.equal(String(artifact.after.grindSize.setting), setting);
    assert.equal(artifact.after.variant, recipe.variant);
    assert.equal(artifact.after.kalitaSize, recipe.kalitaSize);
    assert.equal(artifact.after.coffeeGrams, recipe.coffeeGrams);
    assert.equal(artifact.after.waterGrams, recipe.waterGrams);
    assert.deepEqual((await read('jar2')).handBrewRecipes[device], recipe);
    const { request } = resolveRuphusActionRequest({ uid: account.id, mode: 'apply_proposal', artifact });
    const result = await command(request);
    assert.equal(String((await read('jar2')).handBrewRecipes[device].grindSize.setting), setting);
    await command({ mode: 'undo_revision', coffeeId: 'jar2', actionId: randomUUID(), slotKey, expectedRevisionId: result.revision.id });
    assert.equal(String((await read('jar2')).handBrewRecipes[device].grindSize.setting), initial);
    assert.equal((await get(event.sessionId)).brew.actualGrind, setting);
    return;
  }
  if (test.id === 'reusegrind') {
    await say('I used 7.2 on the Ode. Update the log.');
    const draft = await say('Can you also make that grind my saved recipe for this Kalita? Keep the rest the same.');
    assert.deepEqual(draft.cards.map(c => c.type), ['recipe_proposal']);
    assert.equal(String(draft.cards[0].after.grindSize.setting), '7.2');
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    launch(yesterday);
    await say('I used 7.6 on the Ode. Update the log.');
    await account.collection('brewHistory').doc(yesterday.event.sessionId).update({ actualGrind: '7' });
    const changed = await say('Save that grind to my recipe too.');
    assert.equal(changed.cards.length, 0);
    assert.match(changed.text, /changed since/);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'correctgrind') {
    assert.equal(String(base.grindSize.setting), '8');
    const before = await get(yesterday.event.sessionId);
    const other = await get(today.event.sessionId);
    const edit = await say('I ended up brewwing that one with a 7.2 grind size can u update in the log');
    assert.equal(edit.brewMatches?.[0]?.sessionId, yesterday.event.sessionId);
    assert.match(edit.text, /7\.2/);
    const updated = await get(yesterday.event.sessionId);
    assert.deepEqual(updated, { ...before, brew: { ...before.brew, actualGrind: '7.2' } });
    assert.deepEqual(await get(today.event.sessionId), other);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    assert.equal((await reviews()).length, 0);
    const recall = await say('What did I actually grind this cup at, and what is the saved recipe setting now?', true);
    assert.match(recall.text, /7\.2/);
    assert.match(recall.text, /\b8\b/);
    assert.doesNotMatch(recall.text, /(?:recipe (?:is|now|lists|shows)|saved to|saved as)[^.!?]{0,18}7\.2/i);
    const advice = await say('What does going one finer on grind size do? What should I expect', true);
    assert.match(advice.text, /(?:extract|flow|slower|slow down|drain)/i);
    assert.deepEqual(await get(yesterday.event.sessionId), updated);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'retention') {
    const oldCup = cupFixture(base, { createdAt: Date.now() - 8 * 86400000 });
    const bean = account.collection('beans').doc('jar2');
    await bean.update({ handBrewTimingMemory: [oldCup.event] });
    assert.equal((await get(oldCup.event.sessionId)).brew.actualElapsedMs, 130000);
    for (let n = 1; n <= 26; n++) await journal('record', cupFixture(base, { createdAt: Date.now() - n * 1000 }));
    const cache = (await read('jar2')).handBrewTimingMemory;
    assert.equal(cache.length, 24);
    assert.ok(cache.every(row => row.sessionId !== oldCup.event.sessionId));
    assert.equal((await get(oldCup.event.sessionId)).brew.scaleSummary.finalWaterG, 241);
    const id = randomUUID();
    await account.collection('brewAttempts').doc(id).set({ id, ownerId: account.id, coffeeId: 'jar2', slotKey: 'kalita_hot',
      completedAt: new Date(Date.now() - 7 * 86400000).toISOString(), status: 'completed', snapshot: JSON.parse(JSON.stringify(yesterday.recipe)) });
    const trial = await get(id);
    assert.equal(trial.brew.actualElapsedMs, null);
    assert.equal(trial.recipe.waterGrams, 240);
    assert.equal((await journal('list')).entries.length, 30);
    const batch = account.firestore.batch();
    for (let i = 0; i < 70; i++) {
      const sessionId = randomUUID();
      batch.create(account.collection('brewHistory').doc(sessionId), { ...today.event, sessionId });
    }
    await batch.commit();
    const page = await journal('list');
    assert.ok(page.cursor);
    const more = await journal('list', { cursor: page.cursor });
    assert.equal(more.cursor, null);
    assert.equal(new Set([...page.entries, ...more.entries].map(e => e.sessionId)).size, 100);
    const db = account.firestore;
    const conflict = code => err => err.status === code;
    await assert.rejects(() => readBrew(account, 'jar1', today.event.sessionId), conflict(404));
    await assert.rejects(() => readBrew(account, 'jar2', '../invalid-id'), conflict(400));
    await assert.rejects(() => readBrew(account.parent.doc(randomUUID()), 'jar2', today.event.sessionId), conflict(404));
    await assert.rejects(() => recordBrew(db, account, { ...today, recipe: { ...today.recipe, coffeeGrams: 10, userCoffeeGrams: 10 } }), conflict(400));
    const change = { beanId: 'jar2', sessionId: yesterday.event.sessionId, grind: '7.6' };
    await setBrewGrind(db, account, change);
    await setBrewGrind(db, account, change);
    await assert.rejects(() => setBrewGrind(db, account, { ...change, grind: '7.2' }), conflict(409));
    await assert.rejects(() => purgeDeletedBeanBrews(db, account, 'jar2'), conflict(409));
    for (let index = 0; index < 3; index++) await journal('record', cupFixture(base));
    await bean.delete();
    const result = await journal('purge', { beanId: 'jar2' });
    assert.equal(result.removed, 102);
    assert.equal((await account.collection('brewHistory').get()).size, 0);
    output({ test: test.id, cache: cache.length, unique: 100, ownerGuard: true, conflict: true, cleaned: result.removed });
    return;
  }
  if (test.id === 'lookupreview') {
    launch(null);
    const multiple = await say('Show me my recent Kalita brews for jar 2.');
    assert.equal(multiple.brewMatches.length, 2);
    const undecided = await say('Log that cup. Sweet and floral. 4/5.');
    assert.equal(undecided.brewMatches.length, 2);
    assert.equal((await reviews()).length, 0);
    const one = await say('Show me yesterday’s Kalita for jar 2.');
    assert.equal(one.brewMatches[0].sessionId, yesterday.event.sessionId);
    const saved = await say('Log that one. Sweet and floral. 4/5. Used 7.2 instead of 8.');
    assert.ok(saved.tastingId);
    const all = await reviews();
    assert.equal(all.length, 1);
    assert.equal(all[0].brewSessionId, yesterday.event.sessionId);
    assert.equal(all[0].rating, 4);
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.2');
    assert.ok(!(await get(today.event.sessionId)).brew.actualGrind);
    return;
  }
  if (test.id === 'stalegrindreview') {
    await say('Log a full review for this cup. Aroma: Jasmine. I used 7.2 on my Ode.');
    await journal('grind', { beanId: 'jar2', sessionId: yesterday.event.sessionId, grind: '7.6', previousGrind: null });
    const reply = await say('Save it');
    assert.ok(reply.tastingId);
    assert.match(reply.text, /grind unchanged/);
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.6');
    assert.equal((await reviews()).length, 1);
    assert.equal((await reviews())[0].aroma, 'Jasmine.');
    return;
  }
  if (test.id === 'latestreview') {
    launch(null);
    await say('Log a short review for my last brew for jar 2. Sweet and floral. 4/5.');
    const [latest] = await reviews();
    assert.equal(latest.brewSessionId, today.event.sessionId);
    assert.equal(latest.notes, 'Sweet and floral.');
    return;
  }
  if (test.id === 'trialreview') {
    const target = { coffeeId: 'jar2', slotKey: 'kalita_hot' };
    const created = await command({ ...target, mode: 'start_attempt', actionId: randomUUID() });
    const attemptId = created.attempt.id;
    await command({ ...target, attemptId, mode: 'timer_started', actionId: randomUUID() });
    const trial = cupFixture(base, { sessionId: attemptId });
    Object.assign(trial.event, { attemptId, revisionId: created.attempt.revisionId });
    await journal('record', trial);
    await command({ ...target, attemptId, mode: 'complete_attempt', actionId: randomUUID() });
    launch(trial);
    const saved = await say('Log this cup. Sweet cocoa and dried fruit. 4/5.');
    assert.ok(saved.tastingId);
    const attempt = (await account.collection('brewAttempts').doc(attemptId).get()).data();
    assert.equal(attempt.status, 'tasted');
    assert.equal(attempt.tastingId, saved.tastingId);
    const [review] = await reviews();
    assert.equal(review.attemptId, attemptId);
    assert.equal(review.agentProvenance.snapshotHash, attempt.snapshotHash);
    assert.equal(review.brewSessionId, attemptId);
    return;
  }
  if (test.id === 'archivedcup') {
    await account.collection('beans').doc('jar2').update({ status: 'FINISHED', jarSlot: null });
    const saved = await say('Log a review. Excellent chocolate finish. 4/5.');
    assert.ok(saved.tastingId);
    assert.equal((await reviews())[0].brewSessionId, yesterday.event.sessionId);
    const answer = await say('How much did I pour in this cup and when did it finish?', true);
    assert.match(answer.text, /241/);
    assert.match(answer.text, /2:10|130 seconds/);
    return;
  }
  if (test.id === 'selectedbefore') {
    const previous = cupFixture(base, { createdAt: Date.now() - 2 * 86400000, measured: false, duration: 102000 });
    await journal('record', previous);
    await account.collection('tastings').doc('comparison').set({
      beanId: 'jar2', brewSessionId: previous.event.sessionId, notes: 'Short finish. Too lemony.', rating: 2,
      date: new Date(previous.event.createdAt).toISOString().slice(0,10),
    });
    for (let i = 1; i <= 6; i++) await journal('record', cupFixture(base, { createdAt: Date.now() - i * 1000, duration: 132000 }));
    const next = await say('Compare this cup to the preceding one on the same brewer. What were the two brew times?', true);
    assert.match(next.text, /2:10|130 seconds/);
    assert.match(next.text, /1:42|102 seconds/);
    return;
  }
  if (test.id === 'switchcup') {
    const { generateKasuyaSwitch } = await import('../src/lib/v60SwitchAdapter.js');
    const recipe = generateKasuyaSwitch({}, { dose: 20, grinder: 'fellow-ode-gen2' });
    const event = buildTimingEvent({ ...timingContextFromRecipe({ beanId: 'jar2', recipe }), createdAt: Date.now(),
      completionKind: 'userFinished', actualElapsedMs: 157000, sessionId: randomUUID() });
    assert.ok(event);
    await journal('record', { event, recipe });
    launch({ event });
    const saved = await say('Log this one. Sweet, smooth and long. 4/5.');
    assert.ok(saved.tastingId);
    const response = await say('Which brewer did I use for this cup, and what time did I finish?', true);
    assert.match(response.text, /Switch/i);
    assert.match(response.text, /2:37|157 seconds/);
    return;
  }
  if (test.id === 'fullinline') {
    const result = await say('Log a full review for this cup. Aroma: Jasmine. First sip: Juicy. Acidity: Lemon. Sweetness: Honey. Body: Silky. Finish: Tea. Next time: Keep grind. Rating: 4/5.');
    assert.ok(result.tastingId);
    const [saved] = await reviews();
    assert.equal(saved.reviewType, 'full');
    assert.equal(saved.brewSessionId, yesterday.event.sessionId);
    assert.match(saved.aroma, /Jasmine/);
    assert.match(saved.finish, /Tea/);
    assert.equal(saved.rating, 4);
    return;
  }
  if (test.id === 'directfull') {
    launch(null);
    const first = await say('Can you log a full review for jar 2?');
    assert.match(first.text, /smell/);
    await say('Coffee blossom.');
    await say('Tropical fruit.');
    await say('skip');
    const saved = await say('Save now');
    assert.ok(saved.tastingId);
    const [row] = await reviews();
    assert.equal(row.reviewType, 'full');
    assert.equal(row.aroma, 'Coffee blossom.');
    assert.equal(row.firstSip, 'Tropical fruit.');
    assert.equal(row.beanId, 'jar2');
    assert.equal(row.brewSessionId, undefined);
    assert.ok(!row.acidity && !row.rating);
    return;
  }
  if (test.id === 'oldreview') {
    const old = cupFixture(base, { createdAt: Date.now() - 110 * 86400000 });
    await journal('record', old);
    launch(old);
    const saved = await say('Log this cup. I loved the fresh apricot finish, 5/5.');
    assert.ok(saved.tastingId);
    await account.collection('chatSessions').doc('active').delete();
    launch(old);
    const response = await say('What were my tasting notes for this exact cup?', true);
    assert.match(response.text, /apricot/i);
    assert.equal((await reviews()).length, 1);
    return;
  }
  if (test.id === 'clarifyreview') {
    launch(null);
    const question = await say('Log a review. Sweet, long chocolate finish. 4/5.');
    assert.match(question.text, /which coffee/i);
    assert.equal((await reviews()).length, 0);
    await say('Jar 2');
    const [saved] = await reviews();
    assert.equal(saved.beanId, 'jar2');
    assert.match(saved.notes, /chocolate/);
    return;
  }
  if (test.id === 'revisit') {
    await say('Log this one. Sweet cocoa, just a little flat. 4/5. Used 7.6 instead of 8.');
    await account.collection('chatSessions').doc('active').delete();
    launch(today);
    const next = await say('This one’s better but still a little flat.', true);
    assert.ok(!next.tastingId);
    assert.match(next.text, /7\.6|2:10|2:01|130[ -]sec|121[ -]sec|(?:nine|9)[ -]sec|cocoa|4\/5/i);
    const follow = await say('More sweet than sour. Maybe a little watery. I want the finish to last longer.', true);
    assert.ok(!follow.tastingId);
    const changed = await say('Can you make that change for the next cup? Show me the card.', true);
    assert.deepEqual(changed.cards.map(c => c.type), ['recipe_proposal']);
    assert.equal((await reviews()).length, 1);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'directreview') {
    launch(null);
    await say('Log a short review for jar 2. Lovely cocoa sweetness. 4/5.');
    const all = await reviews();
    assert.equal(all.length, 1);
    assert.equal(all[0].beanId, 'jar2');
    assert.equal(all[0].notes, 'Lovely cocoa sweetness.');
    assert.equal(all[0].rating, 4);
    assert.equal(all[0].brewSessionId, undefined);
    return;
  }
  if (test.id === 'brewlookup') {
    await say('Log this one. Sweet and balanced, 4/5. Used 7.6 instead of 8.');
    launch(null);
    const match = await say('Recreate my best brew for jar 2.');
    assert.equal(match.brewMatches[0].sessionId, yesterday.event.sessionId);
    assert.equal(match.brewMatches[0].grind, '7.6');
    const latest = await say('Show me my latest Kalita brew for jar 2.');
    assert.equal(latest.brewMatches[0].sessionId, today.event.sessionId);
    const exact = await say('Show me yesterday’s 15 g Kalita brew for jar 2.');
    assert.equal(exact.brewMatches[0].sessionId, yesterday.event.sessionId);
    const absent = await say('Show me yesterday’s 23.3 g Kalita brew for jar 2.');
    assert.ok(!absent.brewMatches?.length && absent.text.includes('matching brew'));
    assert.equal((await reviews()).length, 1);
    launch(today);
    await say('Log a review. Equally sweet. 4/5.');
    const tie = await say('Recreate my best one.');
    assert.equal(tie.brewMatches.length, 2);
    return;
  }
  if (test.id === 'review') {
    await say('Log this one. Really sweet, some chocolate, slightly flat. 4/5. Used 7.6 instead of 8.');
    assert.equal((await get(yesterday.event.sessionId)).brew.actualGrind, '7.6');
    assert.equal((await get(today.event.sessionId)).brew.actualGrind, undefined);
    assert.equal((await reviews())[0].rating, 4);
    await say('Log that');
    assert.equal((await reviews()).length, 1);
    launch(today);
    await say('Let’s do a full review for this cup.');
    await say('cancel');
    assert.equal((await reviews()).length, 1);
    await say('Let’s do a full review for this cup.');
    for (const detail of ['Jasmine', 'Round and sweet', 'Gentle citrus', 'Honey', 'Silky', 'Long and floral', 'Same grind', '4']) await say(detail);
    const all = await reviews();
    assert.equal(all.length, 2);
    const record = all.find(row => row.brewSessionId === today.event.sessionId);
    assert.equal(record.aroma, 'Jasmine');
    assert.equal(record.finish, 'Long and floral');
    assert.equal(record.changeTomorrow, 'Same grind');
    assert.equal(record.rating, 4);
    assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
    return;
  }
  if (test.id === 'tomorrow') {
    await say('Log this one. Chocolate, sweet but flat. 4/5. Used 7.6 instead of 8.');
    await account.collection('chatSessions').doc('active').delete();
    launch(today);
    const next = await say('Better today but still a little flat. What did I actually brew yesterday, and what changed today?', true);
    assert.match(next.text, /7\.6/);
    assert.match(next.text, /2:10|130[ -]sec/i);
    assert.match(next.text, /2:01|121[ -]sec/i);
    assert.match(next.text, /un(?:logged|known|recorded|confirmed)|missing|can[’']t|cannot|no (?:actual|measured|reported)|\b(?:didn[’']t|don[’']t|not|isn[’']t|wasn[’']t|aren[’']t|weren[’']t|only|without)\b/i);
    assert.doesNotMatch(next.text, /\b(?:grind|dial|water)\s+(?:was |is |moved |went |stayed |ran )+(?:essentially )?(?:the same|unchanged|finer|coarser)/i);
    assert.equal((await reviews()).length, 1);
    return;
  }
  const selected = await say('How much water did I actually pour in this cup, and when did I hit my last pour target?', true);
  assert.match(selected.text, /241/);
  assert.match(selected.text, /1:37|97[ -]sec/);
  assert.equal((await reviews()).length, 0);
  await say('I lifted at 2:10. This was sweet with chocolate, but a little flat. I used 7.6 instead of 8.', true);
  assert.equal((await reviews()).length, 0);
  await say('Log that as a short review.');
  const all = await reviews();
  assert.equal(all.length, 1);
  assert.equal(all[0].brewSessionId, yesterday.event.sessionId);
  assert.match(all[0].notes, /chocolate/);
  const { brew } = await get(yesterday.event.sessionId);
  assert.equal(brew.actualGrind, '7.6');
  assert.equal(brew.plan.grind, '8');
  assert.deepEqual((await read('jar2')).handBrewRecipes.kalita, base);
}
