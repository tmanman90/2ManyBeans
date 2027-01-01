import { buildTimingEvent } from '../../src/lib/brewTimingMemory.js';
import { timerHistoryContext } from '../../src/lib/brewJournal.js';
import { generateV60RecipeForTechnique } from '../../src/lib/v60Adapter.js';

// Synthetic scale trace. The second pour takes longer than the last,
// and a late bump returns to the same weight. No private brew data.
export function coachingCup({ beanId = 'jar2', sessionId = 'coached-cup', createdAt = Date.now(),
  confirmed = true, interrupted = false } = {}) {
  const recipe = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: 15 });
  const curve = Array.from({ length: 103 }, (_, second) => {
    const rise = (start, duration, grams) => Math.min(grams, Math.max(0, second - start) * grams / duration);
    const water = rise(2, 10, 75) + rise(36, 12, 77) + rise(71, 8, 74);
    if (interrupted && second >= 73 && second <= 76) return 161;
    return second === 98 ? 232 : Math.round(water * 10) / 10;
  });
  const event = buildTimingEvent({
    ...timerHistoryContext(beanId, recipe), createdAt, sessionId, actualElapsedMs: 102650,
    liftConfirmed: confirmed, completionKind: 'userFinished',
    scaleSummary: {
      protocol: 'fake', model: 'Test scale', firstWaterAtMs: createdAt, curve,
      perStep: [
        { targetG: 75, actualG: 75, dueSec: 0, reachedAtSec: 12 },
        { targetG: 150, actualG: 152, dueSec: 35, reachedAtSec: 48 },
        { targetG: 225, actualG: 232, dueSec: 70, reachedAtSec: 79 },
      ],
      finalWaterG: 232, ratio: 15.5, bloomSec: 36, peakFlowGps: 9.4, avgFlowGps: 7.5,
    },
  });
  return { recipe, event };
}
