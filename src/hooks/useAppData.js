import { useState, useEffect, useCallback, useRef } from 'react';
import {
  collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch,
  serverTimestamp, query, where, getDoc, getDocFromServer, runTransaction, getDocs, getDocsFromServer, deleteField
} from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { db } from '../firebase';
import { today } from '../lib/peakStatus';
import { canApplyBackgroundUpdate } from '../lib/sourceInsights';
import { deleteBeanPhoto } from '../lib/storage';
import { cacheRead, cacheWrite } from '../lib/offlineCache';
import { confirmWrite } from '../lib/confirmWrite';
import { attemptCompletionCommand, buildTimingEvent, timingMemoryLearns } from '../lib/brewTimingMemory';
import { commandForBeanUpdate, createSaveIds, executeRecipeCommand, isProtectedRecipeUpdate, protectedRecipeUpdates, recipelessGrindUpdate, slotlessRecipeUpdate, splitProtectedRecipeUpdates } from '../lib/recipeCommands';
import { journalRequest } from '../lib/brewJournalClient';
import { ruphusClientVersion } from '../lib/ruphus/census';

// Normalize legacy atmosSlot field to jarSlot on read (migration shim, added 2026-04-05)
const normalizeBean = (d) => {
  const { atmosSlot, ...rest } = d.data();
  return {
    ...rest,
    id: d.id,
    jarSlot: rest.jarSlot ?? atmosSlot ?? null,
  };
};

const saveIds = createSaveIds();

export const useAppData = (uid) => {
  const [beans, setBeans] = useState([]);
  const [tastings, setTastings] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const pollRef = useRef(null);
  // Monotonic fetch ID. Every fetchAndCache call claims the next ID; when it
  // resolves, if its ID is no longer the highest-seen, its result is discarded.
  // This prevents an older poll from stomping a newer mutation's refetch
  // (or vice versa) when they overlap on slow networks.
  const fetchIdRef = useRef(0);
  const latestAppliedFetchIdRef = useRef(0);
  // Single-flight coalescing: at most one fetch runs at a time, and loads and
  // polls that arrive meanwhile share it instead of starting parallel getDocs.
  const inflightFetchRef = useRef(null);
  // The newest known beans, readable from stable callbacks. Written together
  // with the state, not on render: a queued recipe save can start before React
  // renders the previous one. Named distinctly from the local `beansColl`
  // Firestore collection reference to avoid shadowing bugs.
  const beansStateRef = useRef(beans);
  const applyBeans = useCallback((next) => {
    beansStateRef.current = next;
    setBeans(next);
  }, []);
  // Serializes openBean calls so rapid taps can't overlap two slot moves.
  const openBeanInflightRef = useRef(false);

  // Shared fetch+cache helper for native (used by initial load, poll, and refetch).
  // Applies a monotonic fetch ID so late-arriving results never overwrite fresher ones.
  // Only a server answer counts: offline, plain getDocs answers with an empty
  // list, which would wipe the beans on screen and the saved copy.
  const fetchAndCache = useCallback(async (bColl, tColl, bKey, tKey) => {
    const myId = ++fetchIdRef.current;
    const [beansSnap, tastingsSnap] = await Promise.all([getDocsFromServer(bColl), getDocsFromServer(tColl)]);
    // If a newer fetch has already applied its results, drop ours.
    if (myId < latestAppliedFetchIdRef.current) return;
    latestAppliedFetchIdRef.current = myId;
    const freshBeans = beansSnap.docs.map(normalizeBean);
    const freshTastings = tastingsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    applyBeans(freshBeans);
    setTastings(freshTastings);
    cacheWrite(bKey, freshBeans);
    cacheWrite(tKey, freshTastings);
  }, [applyBeans]);

  // Load beans and tastings on native, joining a fetch already under way.
  const fetchShared = useCallback(async () => {
    if (!uid || !Capacitor.isNativePlatform()) return;
    if (inflightFetchRef.current) return inflightFetchRef.current;
    const p = (async () => {
      try {
        await fetchAndCache(
          collection(db, 'users', uid, 'beans'),
          collection(db, 'users', uid, 'tastings'),
          `beans_${uid}`, `tastings_${uid}`,
        );
      } catch { /* polling will catch up */ }
      finally { inflightFetchRef.current = null; }
    })();
    inflightFetchRef.current = p;
    return p;
  }, [uid, fetchAndCache]);

  // Refetch on native after a mutation (replaces real-time listener updates).
  // A fetch already under way may have read the data before the mutation, so
  // let it finish and use one that started afterwards.
  const refetch = useCallback(async () => {
    await inflightFetchRef.current;
    return fetchShared();
  }, [fetchShared]);

  // Fetch data from Firestore
  useEffect(() => {
    if (!uid) return;

    // Clear previous user's data immediately
    applyBeans([]);
    setTastings([]);
    setLoaded(false);

    const beansColl = collection(db, 'users', uid, 'beans');
    const tastingsColl = collection(db, 'users', uid, 'tastings');

    if (Capacitor.isNativePlatform()) {
      // Native: load from IDB cache first for instant render, then fetch
      // from Firestore in background to get fresh data. Cache reads are now
      // async (IDB) but this is fine -- the fetchTimeout safety-net at line
      // 120 covers the case where the cache read is slow.
      const beansCacheKey = `beans_${uid}`;
      const tastingsCacheKey = `tastings_${uid}`;
      let hydrateCancelled = false;
      (async () => {
        const [cachedBeans, cachedTastings] = await Promise.all([
          cacheRead(beansCacheKey),
          cacheRead(tastingsCacheKey),
        ]);
        if (hydrateCancelled) return;
        if (cachedBeans || cachedTastings) {
          applyBeans(cachedBeans || []);
          setTastings(cachedTastings || []);
          setLoaded(true);
        }
      })();

      // Network fetch (updates cache on success)
      const fetchData = async () => {
        try {
          await fetchShared();
        } catch (err) {
          console.error('Firestore fetch error:', err);
        }
        setLoaded(true);
      };
      // Safety timeout: if fetch hangs, show app anyway after 5s
      // (harmless if cache already set loaded=true above)
      const fetchTimeout = setTimeout(() => setLoaded(true), 5000);
      fetchData().finally(() => clearTimeout(fetchTimeout));

      // Poll every 60s to keep data fresh (replaces real-time listeners).
      // Initial load, polls and mutations all use the same single-flight.
      // Merely checking the ref here without claiming it allowed suspended
      // native requests to pile up and refresh expired credentials on wake.
      const startPoll = () => {
        pollRef.current = setInterval(() => {
          if (!document.hidden) void fetchShared();
        }, 60000);
      };
      if (!document.hidden) startPoll();

      // Pause polling when app is backgrounded (battery optimization)
      const handleVisibility = () => {
        if (document.hidden) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
        } else {
          if (!pollRef.current) startPoll();
        }
      };
      document.addEventListener('visibilitychange', handleVisibility);

      return () => {
        hydrateCancelled = true;
        if (pollRef.current) clearInterval(pollRef.current);
        clearTimeout(fetchTimeout);
        document.removeEventListener('visibilitychange', handleVisibility);
      };
    }

    // Web: use real-time listeners (WebSockets work fine in browser).
    // activeUid pins the uid this effect instance belongs to. If a snapshot
    // callback fires after the effect has been torn down for a new uid
    // (account switch, logout), the bail check prevents us from setting the
    // previous user's beans into the new user's state -- which otherwise
    // causes a ~200ms flash of the wrong user's data.
    const activeUid = uid;
    let cancelled = false;
    let beansLoaded = false;
    let tastingsLoaded = false;
    const checkLoaded = () => {
      if (beansLoaded && tastingsLoaded) setLoaded(true);
    };

    const unsubBeans = onSnapshot(beansColl, (snapshot) => {
      if (cancelled || activeUid !== uid) return;
      const data = snapshot.docs.map(normalizeBean);
      applyBeans(data);
      beansLoaded = true;
      checkLoaded();
    });

    const unsubTastings = onSnapshot(tastingsColl, (snapshot) => {
      if (cancelled || activeUid !== uid) return;
      const data = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setTastings(data);
      tastingsLoaded = true;
      checkLoaded();
    });

    return () => {
      cancelled = true;
      unsubBeans();
      unsubTastings();
    };
  }, [applyBeans, fetchShared, uid]);

  const addBean = useCallback(async (beanData, existingId = null) => {
    if (!uid) return;
    // existingId: pre-allocated by the product shot, or a bean already kept in the Archive.
    const beansColl = collection(db, 'users', uid, 'beans');
    const beanRef = existingId ? doc(beansColl, existingId) : doc(beansColl);
    await confirmWrite(() => setDoc(beanRef, { ...beanData, clientVersion: ruphusClientVersion(), clientVersionUpdatedAt: serverTimestamp(), createdAt: serverTimestamp(), updatedAt: serverTimestamp() }), { repeatable: false });
    await refetch();
    return beanRef.id;
  }, [uid, refetch]);

  const updateBean = useCallback(async (beanId, updates, { ifUnchanged } = {}) => {
    if (!uid) return;
    const bean = beansStateRef.current.find((item) => item.id === beanId);
    const directUpdate = slotlessRecipeUpdate(bean, updates) || recipelessGrindUpdate(bean, updates);
    const beanRef = doc(db, 'users', uid, 'beans', beanId);
    const writeFields = (fields) => confirmWrite(() => updateDoc(beanRef, {
      ...fields,
      clientVersion: ruphusClientVersion(),
      clientVersionUpdatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    if (!directUpdate && isProtectedRecipeUpdate(updates)) {
      if (!bean) throw new Error('This bean is no longer available.');
      const protectedUpdates = protectedRecipeUpdates(updates);
      try {
        for (const updateGroup of splitProtectedRecipeUpdates(protectedUpdates)) {
          // The base revisions are part of the content: trying again on top of a
          // newer revision is a new action, not a replay of this one.
          const command = commandForBeanUpdate(bean, updateGroup);
          const target = `${beanId}:${command.slotKey}`;
          command.actionId = saveIds.idFor(target, { updateGroup, base: bean.activeRevisionIds || null });
          if (!command.recipe && command.mode === 'replace_active_recipe') throw new Error('A complete recipe is required for this change.');
          const { receipt } = await executeRecipeCommand({ ...command, patch: (command.mode === 'replace_active_recipe' || command.mode === 'set_aiden_link' || command.mode === 'set_aiden_grind') ? updateGroup : undefined });
          saveIds.answered(target, command.actionId);
          // The next save has to name the revision this one just made, and it
          // can start before the saved bean is read back.
          beansStateRef.current = beansStateRef.current.map((item) => (item.id === beanId
            ? { ...item, activeRevisionIds: { ...item.activeRevisionIds, [command.slotKey]: receipt.revisionId } }
            : item));
        }
      } catch (error) {
        // Often the saved recipe is newer than ours. Read it, so trying again can work.
        void refetch();
        throw error;
      }
      const ordinaryUpdates = Object.fromEntries(Object.entries(updates).filter(([key]) => !Object.hasOwn(protectedUpdates, key)));
      if (Object.keys(ordinaryUpdates).length) {
        await writeFields(ordinaryUpdates);
      }
      await refetch();
      return;
    }
    if (ifUnchanged && !directUpdate) {
      const wrote = await confirmWrite(() => runTransaction(db, async transaction => {
        const latest = await transaction.get(beanRef);
        if (!latest.exists() || !canApplyBackgroundUpdate(ifUnchanged, latest.data(), updates)) return false;
        transaction.update(beanRef, {
          ...updates, clientVersion: ruphusClientVersion(),
          clientVersionUpdatedAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        return true;
      }));
      if (!wrote) return false;
    } else {
      await writeFields(directUpdate || updates);
    }
    await refetch();
  }, [uid, refetch]);

  // Timing memory is deliberately an online-only, transaction-backed additive
  // bean field. No optimistic local mutation: a rejected write must remain
  // visibly retryable in the timer rather than looking saved.
  const saveHandBrewTiming = useCallback(async (beanId, snapshot) => {
    const event = buildTimingEvent(snapshot);
    if (!uid || !beanId || !event || event.beanId !== beanId) {
      return { status: 'failed', error: 'This brew timing record is incomplete.' };
    }
    try {
      await journalRequest('record', { event, recipe: snapshot.recipe, actualGrind: snapshot.actualGrind }, uid);
      const completion = attemptCompletionCommand(beanId, event);
      if (completion) await executeRecipeCommand(completion);
      await refetch();
      // Recorded either way; an SD1 brew is not learned from yet.
      return { status: timingMemoryLearns(event.device) ? 'saved' : 'unlearned' };
    } catch (error) {
      console.warn('[timingMemory] save failed:', error?.message || error);
      return { status: 'failed', error: 'Could not save brew timing. Try again.' };
    }
  }, [uid, refetch]);

  const deleteBean = useCallback(async (beanId) => {
    if (!uid) return;
    await confirmWrite(async () => {
      // Clean up Storage photo (non-blocking)
      deleteBeanPhoto(uid, beanId).catch(() => { /* silent */ });
      // Cascade-delete all tastings for this bean. Narrow the query to just this
      // bean's tastings instead of scanning the entire collection.
      const tastingsColl = collection(db, 'users', uid, 'tastings');
      const beanTastingsSnap = await getDocs(query(tastingsColl, where('beanId', '==', beanId)));
      const batch = writeBatch(db);
      beanTastingsSnap.docs.forEach(d => batch.delete(d.ref));
      batch.delete(doc(db, 'users', uid, 'beans', beanId));
      await batch.commit();
    });
    await journalRequest('purge', { beanId }, uid).catch(() => {
      console.warn('[brewHistory] Could not clear deleted coffee history.');
    });
    await refetch();
  }, [uid, refetch]);

  const addTasting = useCallback(async (tastingData) => {
    if (!uid) return;
    const tastingRef = doc(collection(db, 'users', uid, 'tastings'));
    await confirmWrite(() => setDoc(tastingRef, {
      ...tastingData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }), { repeatable: false });
    await refetch();
    return tastingRef.id;
  }, [uid, refetch]);

  const updateTasting = useCallback(async (tastingId, updates) => {
    if (!uid) return;
    const tastingRef = doc(db, 'users', uid, 'tastings', tastingId);
    await confirmWrite(() => updateDoc(tastingRef, {
      ...updates,
      updatedAt: serverTimestamp(),
    }));
    await refetch();
  }, [uid, refetch]);

  const deleteTasting = useCallback(async (tastingId) => {
    if (!uid) return;
    const tastingRef = doc(db, 'users', uid, 'tastings', tastingId);
    await confirmWrite(() => deleteDoc(tastingRef));
    await refetch();
  }, [uid, refetch]);

  // Convenience: open a bean into a slot.
  // Atomic: eviction (if any) and new assignment go in a single writeBatch so
  // a network failure between them can't leave slot 2 empty with the new bean
  // orphaned. openBeanInflightRef serializes rapid taps so two parallel calls
  // can't both evict + assign against the same slot.
  const openBean = useCallback(async (beanId, slot, maxSlot, { requireEmpty = false } = {}) => {
    const unavailable = () => Object.assign(new Error('That jar is unavailable.'), { code: 'jar_unavailable' });
    if (requireEmpty && (openBeanInflightRef.current || !Number.isInteger(slot) || slot < 1 || slot > maxSlot)) throw unavailable();
    if (maxSlot && slot > maxSlot) {
      console.warn(`[openBean] Slot ${slot} exceeds max ${maxSlot}, rejecting`);
      return;
    }
    if (openBeanInflightRef.current) {
      console.warn('[openBean] Already moving a bean, ignoring concurrent call');
      return;
    }
    openBeanInflightRef.current = true;
    try {
      const existing = beansStateRef.current.find(
        b => b.status === 'ACTIVE' && b.jarSlot === slot && b.id !== beanId
      );
      if (requireEmpty) {
        if (existing) throw unavailable();
        const active = await getDocsFromServer(query(collection(db, 'users', uid, 'beans'), where('status', '==', 'ACTIVE')));
        if (active.docs.some(item => normalizeBean(item).jarSlot === slot)) throw unavailable();
      }
      const batch = writeBatch(db);
      if (existing) {
        batch.update(doc(db, 'users', uid, 'beans', existing.id), {
          jarSlot: null,
          atmosSlot: deleteField(),
          status: 'SEALED',
          openDate: null,
          clientVersion: ruphusClientVersion(),
          clientVersionUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'users', uid, 'beans', beanId), {
        status: 'ACTIVE',
        jarSlot: slot,
        atmosSlot: deleteField(),
        openDate: today(),
        clientVersion: ruphusClientVersion(),
        clientVersionUpdatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await confirmWrite(() => batch.commit());
      await refetch();
    } finally {
      openBeanInflightRef.current = false;
    }
  }, [uid, refetch]);

  // Convenience: finish a bean
  const finishBean = useCallback(async (beanId) => {
    await updateBean(beanId, {
      status: 'FINISHED',
      jarSlot: null,
      atmosSlot: deleteField(),
      finishDate: today(),
    });
  }, [updateBean]);

  // Convenience: return an active bean to sealed inventory
  const returnBean = useCallback(async (beanId) => {
    await updateBean(beanId, {
      status: 'SEALED',
      jarSlot: null,
      atmosSlot: deleteField(),
      openDate: null,
    });
  }, [updateBean]);

  // Async fresh-fetch getter used by silent background enrichment in
  // useProfessorRuphus. Does a one-shot getDoc against Firestore rather
  // than reading the beansStateRef mirror, because on native (polling
  // refetch, 5-10s window) the local state can be seconds behind the
  // server. The enrichment merge needs truly-latest state so a
  // concurrent user edit is never clobbered.
  const getBeanById = useCallback(async (beanId, { fresh = false } = {}) => {
    if (!uid || !beanId) return null;
    try {
      const beanRef = doc(db, 'users', uid, 'beans', beanId);
      const snap = await (fresh ? getDocFromServer(beanRef) : getDoc(beanRef));
      if (!snap.exists()) return null;
      return normalizeBean(snap);
    } catch {
      return null;
    }
  }, [uid]);

  return {
    beans,
    tastings,
    addBean,
    updateBean,
    saveHandBrewTiming,
    deleteBean,
    addTasting,
    updateTasting,
    deleteTasting,
    openBean,
    finishBean,
    returnBean,
    getBeanById,
    loaded,
    refetch,
  };
};
