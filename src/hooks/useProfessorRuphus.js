// Shared hook for Professor Ruphus Learn flow — used across Rotation, Inventory, Archive tabs
import { useState, useCallback, useEffect, useRef } from 'react';
import { useSubscription } from '../contexts/SubscriptionContext';
import { usePaywall } from './usePaywall';
import { handlePaywallError } from '../lib/paywallHelpers';
import { generateRuphusStory } from '../lib/professorRuphus';
import { researchBeanOnline } from '../lib/gemini';
import { enrichmentPatch, sameCoffee } from '../lib/beanAutofill';
import { buildSourceContextHash, hasSourceInsights } from '../lib/sourceInsights';

// Module-level set of bean IDs currently being enriched. Prevents a
// double-tap on the Ruphus button from firing two concurrent Gemini calls
// before the enrichedAt cache lands in Firestore.
const inflightEnrichmentIds = new Set();

const ENRICHMENT_TIMEOUT = 15000;
const ROASTER_CONTEXT_FIELDS = ['roasterLocation', 'roasterDescription', 'roasterFounded', 'redditNotes'];

function hasStoredRoasterContext(bean) {
  return bean.enrichedAt && (bean.webEvidence || ROASTER_CONTEXT_FIELDS.some(f => bean[f]));
}

function getStoredRoasterContext(bean) {
  if (!hasStoredRoasterContext(bean)) return null;
  return {
    roasterLocation: bean.roasterLocation,
    roasterDescription: bean.roasterDescription,
    roasterFounded: bean.roasterFounded,
    redditNotes: bean.redditNotes,
  };
}

function storyIsFresh(bean) {
  if (!bean.story?.intro) return false;
  if (bean.storyStatus === 'stale') return false;
  const currentHash = buildSourceContextHash(bean);
  if (!hasSourceInsights(bean) && !bean.storyContextHash) return true;
  return Boolean(currentHash && bean.storyContextHash === currentHash);
}

async function runEnrichment(bean, getBeanById, updateBean) {
  if (inflightEnrichmentIds.has(bean.id)) return null;
  inflightEnrichmentIds.add(bean.id);
  const task = (async () => {
    const research = await researchBeanOnline(bean);
    if (!research) return null;
    const current = await getBeanById(bean.id, { fresh: true });
    if (!current) return null;
    const updates = enrichmentPatch(current, research, { requested: bean });
    if (!updates.enrichedAt) return null;
    const written = await updateBean(bean.id, updates, { ifUnchanged: current });
    return written === false ? null : updates;
  })().finally(() => inflightEnrichmentIds.delete(bean.id));
  let timer;
  try {
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), ENRICHMENT_TIMEOUT); });
    return await Promise.race([task, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export const useProfessorRuphus = (updateBean, tastings = [], getBeanById = null) => {
  const { hasPro } = useSubscription();
  const { openPaywall, requirePlan } = usePaywall();
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const [ruphusOpen, setRuphusOpen] = useState(false);
  const [ruphusBean, setRuphusBean] = useState(null);
  const [ruphusStory, setRuphusStory] = useState(null);
  const [ruphusLoading, setRuphusLoading] = useState(false);
  const [ruphusResearching, setRuphusResearching] = useState(false);
  const [ruphusError, setRuphusError] = useState(null);

  const enrichAndGenerate = useCallback(async (bean, { forceResearch = false } = {}) => {
    const id = ++request.current;
    const current = () => id === request.current;
    setRuphusLoading(true);
    setRuphusError(null);
    // A scan already attempted its included lookup. Lesson generation
    // requires Pro. Neither generation nor refresh spends a free scan.
    const willResearch = Boolean(bean.id && getBeanById && updateBean &&
      (forceResearch || (!bean.scanEvidence && !bean.enrichedAt)));
    setRuphusResearching(willResearch);
    try {
      if (!hasPro && !(await requirePlan({ feature: 'generic', promote: 'pro' }))) {
        if (current()) setRuphusOpen(false);
        return;
      }
      if (!current()) return;
      let enrichment = getStoredRoasterContext(bean);
      if (willResearch) {
        try {
          enrichment = await runEnrichment(bean, getBeanById, updateBean) || enrichment;
        } catch (err) {
          if (current() && handlePaywallError(err, openPaywall, 'generic')) {
            setRuphusOpen(false);
            return;
          }
          // The lesson can still use the package when research is offline.
        }
        if (!current()) return;
      }
      let enrichedBean = bean;
      if (getBeanById && bean.id) {
        const latest = await getBeanById(bean.id);
        if (!current()) return;
        if (!latest || !(sameCoffee(latest, bean) || sameCoffee(latest, { ...bean, ...enrichment }))) {
          setRuphusError('This coffee changed. Reopen it to get the latest details.');
          return;
        }
        enrichedBean = latest;
      }
      setRuphusBean(enrichedBean);
      setRuphusResearching(false);
      const story = await generateRuphusStory(enrichedBean, { useWebSearch: true, enrichment });
      if (!current()) return;
      const storyContextHash = buildSourceContextHash(enrichedBean);
      setRuphusStory(story);
      if (updateBean && bean.id) {
        await updateBean(bean.id, {
          story, storyStatus: 'ready',
          storyGeneratedAt: story.generatedAt || new Date().toISOString(),
          storyContextHash, sourceContextHash: storyContextHash, storyError: null,
        }, { ifUnchanged: enrichedBean });
      }
    } catch (err) {
      if (current()) {
        if (handlePaywallError(err, openPaywall, 'generic')) setRuphusOpen(false);
        else setRuphusError(err.message || "Couldn't generate the lesson");
      }
    } finally {
      if (current()) {
        setRuphusResearching(false);
        setRuphusLoading(false);
      }
    }
  }, [updateBean, getBeanById, hasPro, requirePlan, openPaywall]);

  const handleLearn = useCallback((bean) => {
    request.current++;
    setRuphusResearching(false);
    setRuphusBean(bean);
    setRuphusOpen(true);
    setRuphusError(null);

    if (storyIsFresh(bean)) {
      setRuphusStory(bean.story);
      setRuphusLoading(false);
    } else {
      setRuphusStory(null);
      enrichAndGenerate(bean);
    }
  }, [enrichAndGenerate]);

  const handleRefresh = useCallback(() => {
    if (!ruphusBean) return;
    setRuphusStory(null);
    enrichAndGenerate(ruphusBean, { forceResearch: true });
  }, [ruphusBean, enrichAndGenerate]);

  const closeRuphus = useCallback(() => {
    request.current++;
    setRuphusOpen(false);
  }, []);

  // Find tasting scores for the current bean (best rated tasting with scores)
  const tastingScores = ruphusBean
    ? (() => {
        const beanTastings = tastings
          .filter(t => t.beanId === ruphusBean.id && t.tastingScores && t?.cupContext?.drinkType !== 'with_milk')
          .sort((a, b) => (b.rating || 0) - (a.rating || 0));
        return beanTastings[0]?.tastingScores || null;
      })()
    : null;

  return {
    handleLearn,
    closeRuphus,
    ruphusProps: {
      open: ruphusOpen,
      onClose: closeRuphus,
      bean: ruphusBean,
      story: ruphusStory,
      loading: ruphusLoading,
      researching: ruphusResearching,
      error: ruphusError,
      onRetry: () => ruphusBean && enrichAndGenerate(ruphusBean),
      onRefresh: handleRefresh,
      tastingScores,
    },
  };
};
