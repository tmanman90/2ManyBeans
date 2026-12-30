import { useEffect, useMemo, useState } from 'react';
import { useAuthContext } from '../contexts/AuthContext';
import { matchingLiftEvent } from '../lib/brewJournal';
import { journalRequest } from '../lib/brewJournalClient';
import { selectTimingMemory, TIMING_MEMORY_LIMIT, timingMemoryLearns } from '../lib/brewTimingMemory';

// The sheet owns this lookup through the end of a brew. Repeats and
// recovered sessions can also open a timer directly, without a sheet.
export function useBrewMemory(history, context) {
  const uid = useAuthContext().user?.uid;
  const local = useMemo(() => {
    if (!context?.beanId) return null;
    if (timingMemoryLearns(context.device)) return selectTimingMemory(history, context);
    // The SD1 can show a prior cup without teaching the timer a range.
    const event = matchingLiftEvent(history, context);
    return event ? { event } : null;
  }, [history, context]);
  const [older, setOlder] = useState(null);
  const lookup = uid && !local && context?.liftSchedule && history?.length >= TIMING_MEMORY_LIMIT ? context : null;
  useEffect(() => {
    if (!lookup) return;
    let stale = false;
    journalRequest('prior-lift', { context: lookup }, uid).then(({ brew }) => {
      if (!stale) setOlder({ uid, lookup, memory: brew ? { event: brew } : null });
    }).catch(() => { /* An offline brew still runs on the recipe clock. */ });
    return () => { stale = true; };
  }, [uid, lookup]);
  return local || (lookup && older?.uid === uid && older.lookup === lookup ? older.memory : null);
}
