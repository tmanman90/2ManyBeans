// Hand brew hook — mirrors useAidenBrew request-token pattern.
//
// Each handleBrewHandBrew call generates a fresh requestId. If a later call
// starts (different bean, regenerate, modal reopen) while an earlier one is
// still awaiting research or recipe generation, the stale chain's `setX`
// updates are ignored so recipe/error state from an abandoned brew can't land
// on the bean currently displayed.
import { useState, useRef, useEffect, useCallback } from 'react';
import { researchBean } from '../lib/beanResearch';
import { generateHandBrewRecipe, repairHandBrewRecipe } from '../lib/handbrew';
import { buildSourceContextHash } from '../lib/sourceInsights';
import { normalizeRecipeEvidence } from '../lib/recipeEvidence';
import { buildExtractionIntent } from '../lib/extractionIntent';
import { generateKalitaHotForBean, shouldRefreshKalitaDefault } from '../lib/kalitaGeneration.js';
import { createRecipePreview } from '../lib/ruphus/recipePreview.js';
import { shopForWaveSource } from '../data/waveSchedules.js';
import { kalitaDoseBounds } from '../data/kalitaConfiguration.js';
import { KALITA_ENGINE_VERSION, KALITA_RULES_VERSION, KALITA_PHASE_CONTRACT_VERSION, validateKalitaCandidate, withKalitaDoseFinish } from '../lib/kalitaAdapter';
import { KALITA_ICED_ENGINE_VERSION, KALITA_ICED_RULES_VERSION, KALITA_ICED_PHASE_CONTRACT_VERSION, kalitaIcedConfigurationKey, validateKalitaIcedCandidate } from '../lib/kalitaIcedAdapter';
import { KALITA_ICED_SOURCE_REGISTRY_VERSION } from '../data/kalitaIcedSourceRegistry';
import { generateKalitaIcedWithFallback } from '../lib/kalitaIcedGeneration';
import { V60_ENGINE_VERSION, V60_RULES_VERSION, V60_CONFIGURATION_KEY, V60_PHASE_CONTRACT_VERSION, validateV60Candidate, v60RecipeCarriesOver, generateV60RecipeForTechnique, isPickedV60Recipe, resizeShopV60, usesShopDoseSchedule } from '../lib/v60Adapter';
import { V60_ICED_ENGINE_VERSION, V60_ICED_RULES_VERSION, V60_ICED_CONFIGURATION_KEY, V60_ICED_PHASE_CONTRACT_VERSION, validateV60IcedCandidate } from '../lib/v60IcedAdapter';
import { parseRatioDivisor, scaleRecipeForDose } from '../lib/recipeScaling.js';
import { resizePickedCard } from '../lib/pickedCard.js';
import { KASUYA_HYBRID, KASUYA_OPEN_BLOOM, resizeSwitchHybrid, V60_SWITCH_ENGINE_VERSION, V60_SWITCH_RULES_VERSION, V60_SWITCH_PHASE_CONTRACT_VERSION, validateV60SwitchCandidate } from '../lib/v60SwitchAdapter';
import { V60_SWITCH_CONFIGURATION_KEY } from '../data/v60SwitchConfiguration';
import { V60_SOURCE_REGISTRY_VERSION } from '../data/v60SourceRegistry';
import { V60_ICED_SOURCE_REGISTRY_VERSION } from '../data/v60IcedSourceRegistry';
import { V60_SWITCH_SOURCE_REGISTRY_VERSION } from '../data/v60SwitchSourceRegistry';
import { grindUpdate, recipeWithGrind } from '../lib/brewJournal';
import { executeRecipeCommand } from '../lib/recipeCommands';
import { generateV60HotWithFallback, generateV60IcedWithFallback, v60DoseForRequest, v60SwitchDoseForRequest } from '../lib/v60Generation';
import { usePreferences } from './useUserProfile';
import { usePaywall } from './usePaywall.jsx';
import { createKeyedLatestWriteQueue } from '../lib/latestWriteQueue';
import { activeHandBrewChoice, v60VariantForOpen, handBrewDose, canUseCachedHotRecipe, kalitaDefaultDose, sd1DoseForRequest, v60SwitchDefaultDose, resolveIcedRetryConfiguration } from '../lib/handBrewCachePolicy';
import { generateSd1Recipe } from '../lib/sd1Generation';
import { generateManualSourceTechniqueOption } from '../lib/ruphus/techniqueOptions';
import { hydrateSavedSourceDose, previewSavedSourceDose, savedSourceDosePersistence } from '../lib/savedSourceDose';
import { isManualBrewMethod } from '../lib/brewMethods';
import { SLOTLESS_DEVICES } from '../lib/brewSlots.js';
import { saveErrorMessage } from '../lib/confirmWrite';

export function useHandBrew(updateBean, saveHandBrewTiming) {
  const mountedRef = useRef(true);
  const activeRequestRef = useRef(null);
  const timingSaveInFlightRef = useRef(null);
  const doseDebounceRef = useRef(null);
  const requestedFingerprintRef = useRef(null);
  const recipeWriteQueueRef = useRef(null);
  if (!recipeWriteQueueRef.current) recipeWriteQueueRef.current = createKeyedLatestWriteQueue();
  useEffect(() => {
    // React Strict Mode intentionally mounts, cleans up, and mounts effects
    // again in development. Restore the live flag during setup so the second
    // mount can finish a recipe request instead of leaving an empty modal.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (doseDebounceRef.current) clearTimeout(doseDebounceRef.current);
    };
  }, []);

  const { preferences, updatePreferences } = usePreferences();
  const { requirePlan, hasPro } = usePaywall();
  const [handBrewModal, setHandBrewModal] = useState(false);
  const [handBrewRecipe, setHandBrewRecipe] = useState(null);
  const [handBrewIcedRecipe, setHandBrewIcedRecipe] = useState(null);
  const [handBrewIcedLoading, setHandBrewIcedLoading] = useState(false);
  const [handBrewIcedError, setHandBrewIcedError] = useState(null);
  // Iced Switch is out of scope for this slice (plan Scope Boundaries). This
  // flag is distinct from handBrewIcedError: it means "iced is not offered
  // for the current hot variant," not "iced generation failed." Never set
  // together with a populated handBrewIcedRecipe/handBrewIcedError.
  const [handBrewIcedUnsupported, setHandBrewIcedUnsupported] = useState(false);
  const [handBrewLoading, setHandBrewLoading] = useState(false);
  const [handBrewError, setHandBrewError] = useState(null);
  // Counts failures, so a second one with the same words is shown again.
  const [handBrewErrorCount, setHandBrewErrorCount] = useState(0);
  const reportError = useCallback((message) => {
    setHandBrewError(message);
    setHandBrewErrorCount((count) => count + 1);
  }, []);
  // The recipe write that failed for the sheet on screen, kept for a retry.
  const [failedSave, setFailedSave] = useState(null);
  const [handBrewBean, setHandBrewBean] = useState(null);
  const [handBrewResearch, setHandBrewResearch] = useState(null);
  const [attemptContext, setAttemptContext] = useState(null);
  const [handBrewPhase, setHandBrewPhase] = useState(null);
  const [userCoffeeGrams, setUserCoffeeGrams] = useState(undefined);
  useEffect(() => {
    if (handBrewRecipe == null) return;
    // A source preview retains its prior userCoffeeGrams as the explicit-save
    // marker while coffeeGrams is the currently reviewed projection.
    setUserCoffeeGrams(handBrewRecipe.sourceProjection
      ? handBrewRecipe.coffeeGrams
      : handBrewRecipe.userCoffeeGrams ?? handBrewRecipe.coffeeGrams);
  }, [handBrewRecipe]);

  const isActive = (rid) => mountedRef.current && activeRequestRef.current === rid;

  const openAttempt = useCallback((bean, attempt) => {
    if (!bean?.id || !attempt?.snapshot) return;
    const attemptDose = Number(attempt.snapshot.coffeeGrams ?? attempt.snapshot.dose ?? attempt.snapshot.userCoffeeGrams);
    const snapshot = Number.isFinite(attemptDose) && attemptDose > 0
      ? { ...attempt.snapshot, userCoffeeGrams: attemptDose }
      : attempt.snapshot;
    setHandBrewBean(bean);
    setHandBrewRecipe(snapshot);
    setUserCoffeeGrams(Number.isFinite(attemptDose) && attemptDose > 0 ? attemptDose : undefined);
    setAttemptContext({ id: attempt.id, revisionId: attempt.revisionId || null, source: attempt.revisionSource || null, slotKey: attempt.slotKey || 'v60_hot', autoStart: attempt.startImmediately === true });
    setHandBrewIcedRecipe(null);
    setHandBrewError(null);
    setHandBrewPhase('recipe');
    setHandBrewModal(true);
  }, []);

  // Opening or returning to an attempt is read-only. The command is sent only
  // after the user presses Start brew in HandBrewModal.
  const startAttemptTimer = useCallback(async () => {
    if (!attemptContext?.id || !handBrewBean?.id) return true;
    try {
      await executeRecipeCommand({ actionId: `timer_started_${attemptContext.id}`, mode: 'timer_started', coffeeId: handBrewBean.id, slotKey: attemptContext.slotKey, attemptId: attemptContext.id, expectedRevisionId: attemptContext.revisionId || undefined });
      return true;
    } catch (error) {
      if (mountedRef.current) reportError(`Could not start this brew timer: ${error.message || 'try again.'}`);
      return false;
    }
  }, [attemptContext, handBrewBean?.id, reportError]);

  const queueLatestRecipeWrite = useCallback((beanId, payload) => {
    return recipeWriteQueueRef.current.enqueue(beanId, {
      write: () => updateBean(beanId, payload),
    });
  }, [updateBean]);

  // Save the recipe on screen. A failure stays on the sheet with a retry, but
  // not once a newer request (whose own save follows) has replaced this one.
  const saveShownRecipe = async (rid, beanId, payload) => {
    try {
      await queueLatestRecipeWrite(beanId, payload);
      if (isActive(rid)) setFailedSave(null);
      return true;
    } catch (writeError) {
      console.warn('[handBrew] recipe save failed:', writeError?.message || writeError);
      if (isActive(rid)) {
        setFailedSave({ beanId, payload });
        reportError('This recipe is not saved yet. You can still brew it.');
      }
      return false;
    }
  };

  const retrySave = () => {
    const rid = Symbol('handbrew-save');
    activeRequestRef.current = rid;
    setHandBrewError(null);
    return saveShownRecipe(rid, failedSave.beanId, failedSave.payload);
  };

  const recipeMatchesSource = (bean, recipe) => {
    if (!recipe) return false;
    const hash = buildSourceContextHash(bean);
    if (!hash) return !recipe.sourceContextHash;
    return recipe.sourceContextHash === hash;
  };

  const candidateMatchesConfiguration = (recipe, device, dose, activePreferences = preferences, bean = null) => {
    if (!recipe?.candidate) return false;
    if (recipe.device !== device || recipe.coffeeGrams !== dose) return false;
    if (device === 'kalita') {
      return recipe.engineVersion === KALITA_ENGINE_VERSION
        && recipe.rulesVersion === KALITA_RULES_VERSION
        && recipe.mode === 'hot'
        && recipe.kalitaSize === (activePreferences?.kalitaSize || '185')
        && recipe.configurationKey === `kalita:${recipe.kalitaSize}:wave-paper:hot`
        && recipe.phaseContractVersion === KALITA_PHASE_CONTRACT_VERSION
        && validateKalitaCandidate(recipe).valid;
    }
    if (device === 'v60') {
      // Legacy compatibility (R8/R9): a cached recipe without variant
      // metadata (recipe.variant undefined) is classic. The configurationKey
      // comparison is what actually enforces "never cross-serve" — the
      // Switch key (v60:03:...:switch:hot) and classic key (v60:02:...)
      // never match each other, so a variant flip always misses cache.
      const requestedVariant = activePreferences?.v60Variant === 'switch' ? 'switch' : 'classic';
      if (requestedVariant === 'switch') {
        return recipe.mode === 'hot'
          && (recipe.variant || 'classic') === 'switch'
          && recipe.engineVersion === V60_SWITCH_ENGINE_VERSION
          && recipe.rulesVersion === V60_SWITCH_RULES_VERSION
          && recipe.configurationKey === V60_SWITCH_CONFIGURATION_KEY
          && recipe.sourceRegistryVersion === V60_SWITCH_SOURCE_REGISTRY_VERSION
          && recipe.phaseContractVersion === V60_SWITCH_PHASE_CONTRACT_VERSION
          && validateV60SwitchCandidate(recipe).valid;
      }
      // A saved recipe from a method this release did not change is kept
      // (with any tuned grind or applied change) instead of being rebuilt.
      const currentVersions = recipe.engineVersion === V60_ENGINE_VERSION
        && recipe.rulesVersion === V60_RULES_VERSION
        && recipe.sourceRegistryVersion === V60_SOURCE_REGISTRY_VERSION;
      return recipe.mode === 'hot'
        && (recipe.variant || 'classic') === 'classic'
        && (currentVersions || v60RecipeCarriesOver(recipe, bean ? normalizeRecipeEvidence(bean, null) : null, bean))
        && recipe.configurationKey === V60_CONFIGURATION_KEY
        && recipe.phaseContractVersion === V60_PHASE_CONTRACT_VERSION
        && validateV60Candidate(recipe).valid;
    }
    return false;
  };

  const icedCandidateMatchesConfiguration = (recipe, device, dose, bean, research, activePreferences = preferences) => {
    if (!recipe?.candidate || recipe.device !== device || recipe.mode !== 'iced' || recipe.coffeeGrams !== dose) return false;
    const grinderKey = activePreferences?.grinder || 'fellow-ode-gen2';
    if (recipe.grinder !== grinderKey) return false;
    if (device === 'kalita') {
      const size = activePreferences?.kalitaSize || '185';
      if (recipe.kalitaSize !== size || recipe.configurationKey !== kalitaIcedConfigurationKey(size)) return false;
      if (recipe.engineVersion !== KALITA_ICED_ENGINE_VERSION || recipe.rulesVersion !== KALITA_ICED_RULES_VERSION) return false;
      if (recipe.sourceRegistryVersion !== KALITA_ICED_SOURCE_REGISTRY_VERSION || recipe.phaseContractVersion !== KALITA_ICED_PHASE_CONTRACT_VERSION) return false;
      if (!validateKalitaIcedCandidate(recipe).valid) return false;
    } else if (device === 'v60') {
      if (recipe.engineVersion !== V60_ICED_ENGINE_VERSION || recipe.rulesVersion !== V60_ICED_RULES_VERSION) return false;
      if (recipe.configurationKey !== V60_ICED_CONFIGURATION_KEY) return false;
      if (recipe.sourceRegistryVersion !== V60_ICED_SOURCE_REGISTRY_VERSION || recipe.phaseContractVersion !== V60_ICED_PHASE_CONTRACT_VERSION) return false;
      if (!validateV60IcedCandidate(recipe).valid) return false;
    } else return false;
    return recipe.sourceContextHash === buildSourceContextHash({ ...bean, beanResearch: research });
  };

  // Open a saved source-backed recipe as it was saved, at its saved dose.
  const showSavedSourceRecipe = (bean, recipe, { icedRecipe = null, icedUnsupported = false } = {}) => {
    const rid = Symbol('handbrew-source');
    activeRequestRef.current = rid;
    setHandBrewBean(bean);
    setHandBrewModal(true);
    setHandBrewLoading(false);
    setHandBrewPhase(null);
    setHandBrewIcedUnsupported(icedUnsupported);
    try {
      setHandBrewRecipe(hydrateSavedSourceDose(recipe));
      setHandBrewError(null);
    } catch (sourceError) {
      setHandBrewRecipe(null);
      reportError(`Could not open this source recipe: ${sourceError.message || sourceError}`);
    }
    if (icedRecipe?.sourceProjection) {
      try {
        setHandBrewIcedRecipe(hydrateSavedSourceDose(icedRecipe));
        setHandBrewIcedError(null);
      } catch (sourceIcedError) {
        setHandBrewIcedRecipe(null);
        setHandBrewIcedError(`Could not open this iced source recipe: ${sourceIcedError.message || sourceIcedError}`);
      }
    } else {
      setHandBrewIcedRecipe(icedRecipe);
      setHandBrewIcedError(null);
    }
    setHandBrewIcedLoading(false);
  };

  // An iced shop card someone saved stays saved. The app's own iced recipe
  // replaces it only when they explicitly choose the replacement.
  const keepSavedIcedCard = (card) => {
    setHandBrewIcedRecipe(null);
    setHandBrewIcedLoading(false);
    setHandBrewIcedError(`Your saved iced card, ${card.techniqueLabel || card.title}, uses ${card.userCoffeeGrams ?? card.coffeeGrams}g. It has its own dose and pours.`);
  };

  // Making a new recipe is Pro. Also false when the user opened another
  // recipe while the plan was still being checked.
  const canMakeRecipe = async () => {
    activeRequestRef.current = null;
    const allowed = await requirePlan({ feature: 'recipe', promote: 'pro' });
    if (activeRequestRef.current) return false;
    if (!allowed) {
      setHandBrewLoading(false);
      setHandBrewPhase(null);
    }
    return allowed;
  };

  // The SD1 runs only from its source records: never the V60 engine, the
  // legacy model path or the flat handBrewRecipe field. Hot only.
  const openSd1Recipe = async (bean, { forceRegenerate, grinderKey, requestedDose }) => {
    const saved = bean.handBrewRecipes?.sd1;
    if (!forceRegenerate && saved?.sourceProjection) {
      showSavedSourceRecipe(bean, saved, { icedUnsupported: true });
      return;
    }
    if (!(await canMakeRecipe())) return;
    let recipe;
    try {
      const dose = sd1DoseForRequest(requestedDose);
      // Regenerate keeps the saved shop recipe (Mameya or THE COFFEESHOP).
      const sourceId = saved?.sourceProjection?.sourceId;
      recipe = { ...generateSd1Recipe({ dose, grinder: grinderKey, ...(sourceId ? { sourceId } : {}) }), userCoffeeGrams: dose, generatedAt: new Date().toISOString(), grinder: grinderKey };
    } catch (error) {
      activeRequestRef.current = null;
      setHandBrewBean(bean);
      setHandBrewModal(true);
      setHandBrewRecipe(null);
      reportError(`Could not prepare the SD1 recipe: ${error.message || error}`);
      return;
    }
    showSavedSourceRecipe(bean, recipe, { icedUnsupported: true });
    if (bean.id) void saveShownRecipe(activeRequestRef.current, bean.id, { [`handBrewRecipes.${recipe.device}`]: recipe });
  };

  // Resolve the brew device from preferences (default to v60 for non-aiden methods)
  const getBrewDevice = () => {
    const m = preferences?.brewMethod;
    if (!m || m === 'aiden') return 'v60';
    if (m === 'handbrew') return 'v60';
    return m;
  };

  const handleBrewHandBrew = async (
    bean,
    cachedResearch = null,
    forceRegenerate = false,
    deviceOverride = null,
    generationOverrides = {},
  ) => {
    if (doseDebounceRef.current) {
      clearTimeout(doseDebounceRef.current);
      doseDebounceRef.current = null;
    }
    requestedFingerprintRef.current = null;
    const device = deviceOverride || getBrewDevice();
    // Espresso has its own recipe contract. Never let an explicit espresso
    // selection enter the hand-brew legacy fallback (which would otherwise
    // produce a V60-shaped request or recipe).
    if (!isManualBrewMethod(device)) return;
    const requestResearch = cachedResearch || bean.beanResearch || null;
    // Replace, rather than retain, per-bean research before any cache path can
    // return. A later dose change must never regenerate Bean B with Bean A's
    // research left in hook state.
    setHandBrewResearch(requestResearch);
    const activePreferences = {
      ...preferences,
      ...(device === 'kalita' ? { kalitaSize: generationOverrides.kalitaSize || preferences?.kalitaSize || '185' } : {}),
      ...(device === 'v60' ? { v60Variant: v60VariantForOpen(bean, preferences?.v60Variant, generationOverrides.v60Variant) } : {}),
    };
    const grinderKey = activePreferences?.grinder || 'fellow-ode-gen2';
    if (device === 'sd1') {
      await openSd1Recipe(bean, {
        forceRegenerate,
        grinderKey,
        // Never another brewer's dose: the saved SD1 dose, else the SD1 default.
        requestedDose: generationOverrides.doseOverride ?? bean.handBrewRecipes?.sd1?.userCoffeeGrams,
      });
      return;
    }
    const v60Variant = activePreferences?.v60Variant === 'switch' ? 'switch' : 'classic';
    const isV60Switch = device === 'v60' && v60Variant === 'switch';
    // Kalita is now automatically bean-specific. The legacy GPT path remains
    // an invisible fallback if evidence normalization or candidate generation
    // fails; users do not need to choose between engines.
    const candidateMode = device === 'kalita' || device === 'v60' ? 'candidate' : 'legacy';
    const requestedDose = handBrewDose(bean, device, v60Variant, generationOverrides.doseOverride);
    const defaultDose = device === 'kalita'
      ? kalitaDefaultDose(activePreferences?.kalitaSize || '185')
      : isV60Switch ? v60SwitchDefaultDose() : 15;
    const candidateDose = device === 'v60'
      ? (isV60Switch ? v60SwitchDoseForRequest(requestedDose, defaultDose) : v60DoseForRequest(requestedDose, defaultDose))
      : (Number.isFinite(requestedDose) && requestedDose > 0 ? requestedDose : defaultDose);

    // Check keyed cache first, fall back to legacy single-recipe field
    const keyedRecipe = bean.handBrewRecipes?.[device];
    const legacyRecipe = bean.handBrewRecipe;
    const cachedCandidate = withKalitaDoseFinish(keyedRecipe ||
      (legacyRecipe && (legacyRecipe.device || 'v60') === device ? legacyRecipe : null));
    const kalitaCacheEligible = device !== 'kalita' || cachedCandidate?.candidate === true;
    let cached = kalitaCacheEligible
      && (recipeMatchesSource(bean, cachedCandidate)
        || (keyedRecipe && !keyedRecipe.sourceContextHash && activeHandBrewChoice(bean, device)))
      && candidateMatchesConfiguration(cachedCandidate, device, candidateDose, activePreferences, bean)
      ? cachedCandidate : null;
    // Never gate opening a usable card on an automatic recipe upgrade.
    // Source cards have their own version contract. They do not pass the
    // engine cache check above. Only check a matching, app-generated card.
    const refreshable = cached || (cachedCandidate?.sourceProjection && recipeMatchesSource(bean, cachedCandidate)
      && cachedCandidate.kalitaSize === (activePreferences?.kalitaSize || '185') && cachedCandidate.grinder === grinderKey
      && cachedCandidate.coffeeGrams === candidateDose ? cachedCandidate : null);
    let refreshDefault = false;
    if (hasPro && refreshable && device === 'kalita' && !forceRegenerate) {
      const evidence = normalizeRecipeEvidence(bean, requestResearch);
      refreshDefault = shouldRefreshKalitaDefault(bean, refreshable, buildExtractionIntent(evidence), evidence);
      if (refreshDefault) cached = null;
    }

    const candidateIced = bean.handBrewIcedRecipes?.[device];
    // Iced Switch is out of scope (plan Scope Boundaries): a Switch hot
    // request never treats a cached iced entry as valid, regardless of its
    // own shape, so it can never be silently served next to a Switch hot
    // recipe.
    const candidateIcedValid = !isV60Switch
      && icedCandidateMatchesConfiguration(candidateIced, device, candidateDose, bean, requestResearch, activePreferences);
    const preservedChillingMethod = ['brew-over-ice', 'chill-after'].includes(generationOverrides.chillingMethod)
      ? generationOverrides.chillingMethod
      : ['brew-over-ice', 'chill-after'].includes(candidateIced?.chillingMethod)
        ? candidateIced.chillingMethod
        : undefined;
    if (!forceRegenerate && !refreshDefault && cachedCandidate?.sourceProjection) {
      const sourceIsSwitch = cachedCandidate.device === 'v60' && cachedCandidate.variant === 'switch';
      const separateWaveCard = shopForWaveSource(cachedCandidate.sourceId) && candidateIced?.sourceProjection;
      showSavedSourceRecipe(bean, cachedCandidate, {
        icedUnsupported: sourceIsSwitch,
        icedRecipe: !sourceIsSwitch && !separateWaveCard && (candidateIced?.sourceProjection || candidateIcedValid) ? candidateIced : null,
      });
      if (separateWaveCard) keepSavedIcedCard(candidateIced);
      return;
    }
    if (canUseCachedHotRecipe({
      forceRegenerate,
      cachedRecipe: cached,
      cachedGrinder: cached?.grinder || 'fellow-ode-gen2',
      activeGrinder: grinderKey,
    })) {
      const cachedGrinder = cached.grinder || 'fellow-ode-gen2';
      if (cachedGrinder === grinderKey) {
        const rid = Symbol('handbrew');
        activeRequestRef.current = rid;
        setHandBrewBean(bean);
        setHandBrewError(null);
        setHandBrewModal(true);
        let hydrated = cached;
        if (cached.timerReady == null) {
          hydrated = JSON.parse(JSON.stringify(cached));
          const family = hydrated.family || bean.beanResearch?.cupStructureFamily || 'medium-washed';
          const roastLevel = hydrated.roastLevel || bean.beanResearch?.roastLevel || '';
          repairHandBrewRecipe(hydrated, grinderKey, family, roastLevel, device);
        }
        setHandBrewRecipe(hydrated);
        setHandBrewIcedUnsupported(isV60Switch);
        if (candidateIcedValid) {
          setHandBrewIcedRecipe(candidateIced);
          setHandBrewIcedError(null);
          setHandBrewIcedLoading(false);
        } else if (isV60Switch) {
          // Iced Switch is out of scope: never fall through to the classic
          // V60 iced engine for a Switch hot request (would silently serve a
          // classic-derived iced recipe next to a Switch hot recipe).
          setHandBrewIcedRecipe(null);
          setHandBrewIcedError(null);
          setHandBrewIcedLoading(false);
        } else if (candidateIced?.sourceProjection) {
          keepSavedIcedCard(candidateIced);
        } else if (device === 'kalita' || device === 'v60') {
          // Hot and iced caches are independent. Keep the valid hot recipe on
          // screen while deterministically repairing a missing/stale iced slot.
          setHandBrewIcedLoading(true);
          const evidence = normalizeRecipeEvidence(bean, requestResearch);
          const intent = buildExtractionIntent(evidence);
          const icedResult = device === 'kalita'
            ? generateKalitaIcedWithFallback({ intent, configuration: {
              size: activePreferences?.kalitaSize,
              dose: candidateDose,
              grinder: grinderKey,
              chillingMethod: preservedChillingMethod,
            } })
            : generateV60IcedWithFallback({ intent, configuration: { dose: candidateDose, grinder: grinderKey } });
          if (icedResult.recipe) {
            const generatedAt = new Date().toISOString();
            const sourceContextHash = buildSourceContextHash({ ...bean, beanResearch: requestResearch });
            const repairedIced = { ...icedResult.recipe, generatedAt, sourceContextHash, grinder: grinderKey };
            setHandBrewIcedRecipe(repairedIced);
            setHandBrewIcedError(null);
            if (bean.id) void saveShownRecipe(rid, bean.id, { [`handBrewIcedRecipes.${device}`]: repairedIced });
          } else {
            setHandBrewIcedRecipe(null);
            setHandBrewIcedError(`Iced ${device === 'kalita' ? 'Kalita' : 'V60'} regeneration unavailable: ${icedResult.error?.message || icedResult.error}`);
          }
          setHandBrewIcedLoading(false);
        }
        setHandBrewLoading(false);
        setHandBrewPhase(null);
        return;
      }
    }

    // Legacy records remain readable compatibility data. They are never a
    // deterministic cache hit and are not rewritten until the user explicitly
    // regenerates or edits the dose.
    // A slotless recipe is written for one grinder, so another grinder needs a new one.
    const slotless = SLOTLESS_DEVICES.includes(device);
    const writtenForGrinder = !slotless || (cachedCandidate?.grinder || 'fellow-ode-gen2') === grinderKey;
    if (!forceRegenerate && writtenForGrinder && cachedCandidate && cachedCandidate.candidate !== true && (recipeMatchesSource(bean, cachedCandidate) || !cachedCandidate.sourceContextHash)) {
      const rid = Symbol('handbrew-legacy');
      activeRequestRef.current = rid;
      setHandBrewBean(bean);
      setHandBrewRecipe(cachedCandidate);
      setHandBrewIcedRecipe(bean.handBrewIcedRecipes?.[device] || null);
      setHandBrewIcedError(null);
      setHandBrewIcedLoading(false);
      setHandBrewIcedUnsupported(false);
      setHandBrewError(null);
      setHandBrewModal(true);
      setHandBrewLoading(false);
      setHandBrewPhase(null);
      return;
    }

    if (!(await canMakeRecipe())) return;

    const rid = Symbol('handbrew');
    activeRequestRef.current = rid;

    setHandBrewBean(bean);
    setHandBrewError(null);
    setHandBrewModal(true);

    if (!isActive(rid)) return;
    setFailedSave(null);
    setHandBrewRecipe(null);
    setHandBrewIcedRecipe(null);
    setHandBrewIcedError(null);
    setHandBrewIcedUnsupported(false);
    setHandBrewIcedLoading(device === 'v60' || device === 'kalita');
    setHandBrewLoading(true);

    // Kalita's deterministic engine can build a timer-ready recipe from the
    // bean's stored facts. Do that before the optional network research so an
    // uncached chat-to-brew action does not wait for an AI round trip.
    let research = requestResearch;
    let generatedAt;
    let immediateKalita = null;
    const makeKalita = (intent, evidence) => {
      const configuration = { size: activePreferences?.kalitaSize, dose: candidateDose, grinder: grinderKey };
      const prior = generationOverrides.doseRecipe;
      if (generationOverrides.keepCard && prior?.candidate && !prior.sourceProjection) {
        return createRecipePreview({ recipe: prior, dose: candidateDose, configuration });
      }
      return generateKalitaHotForBean({ intent, evidence, selectedSourceId: generationOverrides.technique, configuration });
    };
    if (device === 'kalita' && !research) {
      try {
        const evidence = normalizeRecipeEvidence(bean, null);
        const intent = buildExtractionIntent(evidence);
        const recipe = makeKalita(intent, evidence);
        if (!recipe) throw new Error('No timer-ready candidate');
        immediateKalita = {
          intent,
          recipe,
        };
      } catch (err) {
        console.warn('[handBrew] Immediate Kalita candidate unavailable:', err?.message || err);
      }
    }

    // Research still enriches the bean for later brews. It never replaces an
    // already displayed recipe while a timer may be using it.
    if (immediateKalita) {
      researchBean(bean).then(async (result) => {
        if (!isActive(rid)) return;
        setHandBrewResearch(result);
        if (bean.id) await updateBean(bean.id, { beanResearch: result });
      }).catch((err) => console.warn('[handBrew] Background bean research failed:', err?.message || err));
    }

    // Step 1: Research (skip if cached or the immediate candidate succeeded)
    if (!research && !immediateKalita) {
      setHandBrewPhase('research');
      try {
        research = await researchBean(bean);
        if (!isActive(rid)) return;
        setHandBrewResearch(research);
        if (bean.id) {
          await updateBean(bean.id, { beanResearch: research });
        }
      } catch (err) {
        console.warn('Bean research failed, continuing without enrichment:', err.message);
        research = null;
      }
    }
    if (!isActive(rid)) return;

    // Step 2: Generate recipe with device context
    setHandBrewPhase('recipe');
    try {
      let recipe;
      let shadowCandidate = null;
      let sharedIntent = null;
      let evidence = null;
      if (device === 'kalita' || device === 'v60') {
        evidence = normalizeRecipeEvidence(bean, research);
        sharedIntent = immediateKalita?.intent || buildExtractionIntent(evidence);
      }
      if (device === 'kalita' && (candidateMode === 'candidate' || candidateMode === 'shadow')) {
        try {
          shadowCandidate = immediateKalita?.recipe || makeKalita(sharedIntent, evidence);
          recipe = candidateMode === 'candidate' ? shadowCandidate : null;
        } catch (candidateError) {
          if (generationOverrides.keepCard || shopForWaveSource(generationOverrides.technique)) throw candidateError;
          console.warn('[handBrew] Kalita candidate failed; falling back to GPT:', candidateError?.message || candidateError);
        }
      }
      let icedRecipe = null;
      let icedGenerationError = null;
      const preserveIced = !forceRegenerate || generationOverrides.keepCard || shopForWaveSource(recipe?.sourceId);
      const savedIcedCard = !isV60Switch && preserveIced && candidateIced?.sourceProjection ? candidateIced : null;
      // A new hot default must not replace a compatible saved iced recipe.
      const keepIced = !forceRegenerate && candidateIcedValid;
      if (device === 'kalita' && candidateMode === 'candidate' && !savedIcedCard && !keepIced) {
        const icedResult = generateKalitaIcedWithFallback({
          intent: sharedIntent,
          configuration: {
            size: activePreferences?.kalitaSize,
            dose: candidateDose,
            grinder: grinderKey,
            chillingMethod: preservedChillingMethod,
          },
        });
        icedRecipe = icedResult.recipe;
        icedGenerationError = icedResult.recipe ? null : icedResult.error;
      }
      // Iced Switch is out of scope (plan Scope Boundaries): a Switch hot
      // request skips iced generation entirely rather than falling through
      // to the classic V60 02 iced engine, which would silently pair a
      // classic-derived iced recipe with a Switch hot recipe.
      if (keepIced) {
        setHandBrewIcedRecipe(candidateIced);
      } else if (device === 'v60' && candidateMode === 'candidate' && !isV60Switch && !savedIcedCard) {
        const icedResult = generateV60IcedWithFallback({ intent: sharedIntent, configuration: { dose: candidateDose, grinder: grinderKey } });
        icedRecipe = icedResult.recipe;
        icedGenerationError = icedResult.recipe ? null : icedResult.error;
      }
      if (device === 'v60' && !isV60Switch && generationOverrides.technique === 'mameya-three-pour') {
        recipe = generateV60RecipeForTechnique('mameya-three-pour', {}, { dose: candidateDose, grinder: grinderKey });
      } else if (device === 'v60' && !isV60Switch && usesShopDoseSchedule(generationOverrides.doseRecipe)) {
        recipe = resizeShopV60(generationOverrides.doseRecipe, candidateDose, { grinder: grinderKey });
      } else if (generationOverrides.keepCard && !isV60Switch && isPickedV60Recipe(generationOverrides.doseRecipe)) {
        // A new dose never swaps a card someone picked. If they changed its
        // pours, only the amounts follow the dose.
        recipe = resizePickedCard(generationOverrides.doseRecipe, candidateDose, { grinder: grinderKey })
          || scaleRecipeForDose(generationOverrides.doseRecipe, candidateDose);
      }
      // A saved Kasuya recipe from older rules takes the new timing and keeps
      // its tuned grind, ratio and temperature.
      const doseRecipe = generationOverrides.doseRecipe
        || (!forceRegenerate && recipeMatchesSource(bean, cachedCandidate) ? cachedCandidate : null);
      if (isV60Switch && generationOverrides.technique === KASUYA_OPEN_BLOOM) {
        recipe = generateManualSourceTechniqueOption(KASUYA_OPEN_BLOOM, sharedIntent, {
          device: 'v60', variant: 'switch', dose: candidateDose, grinder: grinderKey,
        }).recipe;
      } else if (isV60Switch && doseRecipe?.technique === KASUYA_HYBRID && doseRecipe.grinder === grinderKey) {
        recipe = resizeSwitchHybrid(doseRecipe, candidateDose, parseRatioDivisor(doseRecipe.ratio));
      }
      if (device === 'v60' && !recipe) {
        const hotResult = generateV60HotWithFallback({
          intent: sharedIntent,
          configuration: { dose: candidateDose, grinder: grinderKey, variant: v60Variant },
          evidence,
          variant: v60Variant,
        });
        recipe = hotResult.recipe;
        if (!recipe) throw new Error(`V60 regeneration unavailable: ${hotResult.error?.message || 'deterministic candidate and fallback failed'}`);
      }
      if (!recipe) {
        recipe = await generateHandBrewRecipe(bean, research, activePreferences, device);
        if (device === 'kalita' && candidateMode === 'candidate') {
          recipe = { ...recipe, generationStatus: 'fallback', fallbackReason: 'kalita-candidate-unavailable' };
        }
      }
      if (!isActive(rid)) return;
      const recipeData = {
        ...recipe,
        ...(recipe.candidate ? { userCoffeeGrams: candidateDose }
          : slotless && requestedDose > 0 ? { userCoffeeGrams: requestedDose } : {}),
        generatedAt: new Date().toISOString(),
        grinder: grinderKey,
        device,
        sourceContextHash: buildSourceContextHash({ ...bean, beanResearch: research }),
        // Source recipes carry their own revision instead of engine versions.
        ...(recipe.candidate && !recipe.sourceProjection ? {
          engineVersion: recipe.engineVersion,
          rulesVersion: recipe.rulesVersion,
          evidenceHash: recipe.evidenceHash,
        } : {}),
        ...(candidateMode === 'shadow' && shadowCandidate ? { shadowCandidate } : {}),
      };
      generatedAt = recipeData.generatedAt;
      setHandBrewRecipe(recipeData);
      if (device === 'v60' || device === 'kalita') {
        setHandBrewIcedLoading(false);
        setHandBrewIcedError(icedGenerationError ? `Iced ${device === 'kalita' ? 'Kalita' : 'V60'} regeneration unavailable: ${icedGenerationError.message || icedGenerationError}` : null);
        setHandBrewIcedUnsupported(isV60Switch);
        if (savedIcedCard) keepSavedIcedCard(savedIcedCard);
      }
      if (icedRecipe) setHandBrewIcedRecipe({ ...icedRecipe, generatedAt: recipeData.generatedAt, sourceContextHash: recipeData.sourceContextHash, grinder: grinderKey });
      setHandBrewError(null);
      if (bean.id) {
        // Shadow candidates remain in memory only. The saved recipe stays on
        // the legacy path until the separately gated cutover is enabled.
        const persistedRecipe = { ...recipeData };
        delete persistedRecipe.shadowCandidate;
        const saved = await saveShownRecipe(rid, bean.id, {
          handBrewRecipe: persistedRecipe,
          [`handBrewRecipes.${device}`]: persistedRecipe,
          ...(icedRecipe ? { [`handBrewIcedRecipes.${device}`]: { ...icedRecipe, generatedAt: recipeData.generatedAt, sourceContextHash: recipeData.sourceContextHash, grinder: grinderKey } } : {}),
        });
        if (!saved) generatedAt = null;
      }
    } catch (err) {
      if (!isActive(rid)) return;
      setHandBrewIcedLoading(false);
      generatedAt = null;
      reportError(err.message || "Couldn't generate a recipe");
    }
    if (isActive(rid)) {
      setHandBrewLoading(false);
      setHandBrewPhase(null);
      return generatedAt;
    }
  };

  const regenerateIced = async () => {
    if (!handBrewBean) return;
    const retryConfig = resolveIcedRetryConfiguration({ recipe: handBrewRecipe, bean: handBrewBean, preferences });
    const { device, size, dose: candidateDose, grinder: grinderKey } = retryConfig;
    if (!['v60', 'kalita'].includes(device)) return;
    // Iced Switch is out of scope (plan Scope Boundaries): a retry against a
    // Switch hot recipe must never fall through to the classic V60 iced
    // engine. `retryConfig.variant` is the informational field U3 threaded
    // in for exactly this check.
    if (device === 'v60' && retryConfig.variant === 'switch') {
      setHandBrewIcedRecipe(null);
      setHandBrewIcedError(null);
      setHandBrewIcedUnsupported(true);
      return;
    }
    const rid = Symbol('handbrew-iced');
    activeRequestRef.current = rid;
    setHandBrewIcedLoading(true);
    setHandBrewIcedError(null);
    try {
      const research = handBrewResearch || handBrewBean.beanResearch || null;
      const evidence = normalizeRecipeEvidence(handBrewBean, research);
      const intent = buildExtractionIntent(evidence);
      const result = device === 'kalita'
        ? generateKalitaIcedWithFallback({ intent, configuration: {
          size,
          dose: candidateDose,
          grinder: grinderKey,
          chillingMethod: handBrewIcedRecipe?.chillingMethod,
        } })
        : generateV60IcedWithFallback({ intent, configuration: { dose: candidateDose, grinder: grinderKey } });
      if (!result.recipe) throw new Error(result.error?.message || 'deterministic candidate and fallback failed');
      if (!isActive(rid)) return;
      const hydrated = { ...result.recipe, generatedAt: new Date().toISOString(), sourceContextHash: buildSourceContextHash({ ...handBrewBean, beanResearch: research }), grinder: grinderKey };
      setHandBrewIcedRecipe(hydrated);
      setHandBrewIcedError(null);
      // The next dose change must see that this replaced any saved iced card.
      setHandBrewBean((current) => current && { ...current, handBrewIcedRecipes: { ...current.handBrewIcedRecipes, [device]: hydrated } });
      if (handBrewBean.id) void saveShownRecipe(rid, handBrewBean.id, { [`handBrewIcedRecipes.${device}`]: hydrated });
    } catch (err) {
      if (isActive(rid)) setHandBrewIcedError(`Iced ${device === 'kalita' ? 'Kalita' : 'V60'} regeneration unavailable: ${err.message || err}`);
    } finally {
      if (isActive(rid)) setHandBrewIcedLoading(false);
    }
  };

  const handleKalitaIcedChillingMethodChange = async (chillingMethod) => {
    if (!['brew-over-ice', 'chill-after'].includes(chillingMethod)
      || handBrewRecipe?.device !== 'kalita'
      || !handBrewBean
      || handBrewIcedRecipe?.chillingMethod === chillingMethod) return;

    const size = handBrewIcedRecipe?.kalitaSize || preferences?.kalitaSize || '185';
    const candidateDose = handBrewIcedRecipe?.coffeeGrams
      || handBrewRecipe?.userCoffeeGrams
      || handBrewRecipe?.coffeeGrams
      || kalitaDefaultDose(size);
    const grinderKey = preferences?.grinder || 'fellow-ode-gen2';
    const rid = Symbol('handbrew-iced-chilling-method');
    activeRequestRef.current = rid;
    setHandBrewIcedLoading(true);
    setHandBrewIcedError(null);
    try {
      const research = handBrewResearch || handBrewBean.beanResearch || null;
      const evidence = normalizeRecipeEvidence(handBrewBean, research);
      const intent = buildExtractionIntent(evidence);
      const result = generateKalitaIcedWithFallback({
        intent,
        configuration: { size, dose: candidateDose, grinder: grinderKey, chillingMethod },
      });
      if (!result.recipe) throw new Error(result.error?.message || 'deterministic candidate and fallback failed');
      if (!isActive(rid)) return;
      const hydrated = {
        ...result.recipe,
        generatedAt: new Date().toISOString(),
        sourceContextHash: buildSourceContextHash({ ...handBrewBean, beanResearch: research }),
        grinder: grinderKey,
      };
      setHandBrewIcedRecipe(hydrated);
      if (handBrewBean.id) {
        try {
          await queueLatestRecipeWrite(handBrewBean.id, { 'handBrewIcedRecipes.kalita': hydrated });
        } catch (writeError) {
          if (isActive(rid)) {
            setHandBrewIcedRecipe(handBrewIcedRecipe);
            setHandBrewIcedError('Could not save the chilling method. Your previous recipe is still selected.');
          }
          console.warn('[handBrew] iced chilling method persistence failed:', writeError?.message || writeError);
        }
      }
    } catch (err) {
      if (isActive(rid)) setHandBrewIcedError(`Could not change the chilling method: ${err.message || err}`);
    } finally {
      if (isActive(rid)) setHandBrewIcedLoading(false);
    }
  };

  const handleKalitaSizeChange = async (size) => {
    const nextSize = String(size);
    if (!['155', '185'].includes(nextSize) || handBrewRecipe?.device !== 'kalita' || !handBrewBean) return;

    try {
      await updatePreferences({ kalitaSize: nextSize });
    } catch (err) {
      console.warn('[handBrew] Kalita size preference failed:', err?.message || err);
      reportError(saveErrorMessage(err, 'Could not save the Wave size. Try again.'));
      return;
    }

    const technique = handBrewRecipe.sourceProjection?.sourceId;
    // Comparing Wave sizes should keep the same shop recipe and dose when
    // that dose fits. Only the 155 can have a lower maximum.
    const doseOverride = shopForWaveSource(technique)
      ? Math.min(handBrewRecipe.coffeeGrams, kalitaDoseBounds(nextSize).maxDose)
      : kalitaDefaultDose(nextSize);
    setUserCoffeeGrams(undefined);
    await handleBrewHandBrew(handBrewBean, handBrewResearch, true, 'kalita', { kalitaSize: nextSize, doseOverride, technique });
  };

  const handleV60VariantChange = async (variant) => {
    const nextVariant = ['classic', 'switch'].includes(variant) ? variant : 'classic';
    if (handBrewRecipe?.device !== 'v60' || !handBrewBean) return;

    try {
      await updatePreferences({ v60Variant: nextVariant });
    } catch (err) {
      console.warn('[handBrew] V60 variant preference failed:', err?.message || err);
      reportError(saveErrorMessage(err, 'Could not save the V60 variant. Try again.'));
      return;
    }

    const switchDose = handBrewRecipe.variant === 'switch' ? handBrewRecipe.coffeeGrams : v60SwitchDefaultDose();
    setUserCoffeeGrams(undefined);
    await handleBrewHandBrew(
      handBrewBean,
      handBrewResearch,
      true,
      'v60',
      { v60Variant: nextVariant, doseOverride: nextVariant === 'switch' ? switchDose : 15 },
    );
  };

  const closeHandBrewModal = () => {
    if (doseDebounceRef.current) {
      clearTimeout(doseDebounceRef.current);
      doseDebounceRef.current = null;
    }
    requestedFingerprintRef.current = null;
    // The abandoned request bails out before its own setHandBrewLoading(false),
    // so the close clears it; otherwise "Brew" buttons stay greyed out.
    activeRequestRef.current = null;
    setHandBrewModal(false);
    setAttemptContext(null);
    setFailedSave(null);
    setHandBrewLoading(false);
    setHandBrewPhase(null);
    setHandBrewIcedLoading(false);
  };

  const attachHandBrewBeanId = useCallback((beanId) => {
    if (!beanId) return;
    setHandBrewBean((current) => current ? { ...current, id: beanId } : current);
  }, []);

  const persistDose = async (newDose, recipe = handBrewRecipe) => {
    if (typeof newDose !== 'number' || newDose <= 0) return;
    let sourcePersistence = null;
    if (recipe?.sourceProjection) {
      try {
        sourcePersistence = savedSourceDosePersistence(recipe, newDose);
      } catch (err) {
        console.warn('[handBrew] source persistDose rejected:', err?.message || err);
        return;
      }
    }
    setHandBrewRecipe((prev) => sourcePersistence?.persistedRecipe
      || (prev ? { ...prev, userCoffeeGrams: newDose } : prev));
    if (!handBrewBean?.id) return;
    // Join a request already under way. Replacing it would drop its result.
    activeRequestRef.current ||= Symbol('handbrew-dose');
    const dev = recipe?.device || 'v60';
    // No server fills in the rest of a slotless recipe, so save all of it.
    const slotlessRecipe = SLOTLESS_DEVICES.includes(dev) && { ...recipe, userCoffeeGrams: newDose };
    await saveShownRecipe(activeRequestRef.current, handBrewBean.id, sourcePersistence?.update || (slotlessRecipe ? {
      handBrewRecipe: slotlessRecipe,
      [`handBrewRecipes.${dev}`]: slotlessRecipe,
    } : {
      'handBrewRecipe.userCoffeeGrams': newDose,
      [`handBrewRecipes.${dev}.userCoffeeGrams`]: newDose,
    }));
  };

  // Save a new dose while the sheet is still open, so a failure can be shown.
  // A recipe that is regenerated for the dose is saved by that request instead.
  const saveDoseSoon = (newDose, recipe) => {
    if (!handBrewBean?.id) return;
    if (doseDebounceRef.current) clearTimeout(doseDebounceRef.current);
    doseDebounceRef.current = setTimeout(() => {
      doseDebounceRef.current = null;
      if (mountedRef.current) void persistDose(newDose, recipe);
    }, 350);
  };

  const handleSourceCoffeeGramsChange = (newDose) => {
    if (typeof newDose !== 'number' || newDose <= 0
      || !handBrewRecipe?.sourceProjection || attemptContext?.id) return;
    if (doseDebounceRef.current) {
      clearTimeout(doseDebounceRef.current);
      doseDebounceRef.current = null;
    }
    activeRequestRef.current = null;
    requestedFingerprintRef.current = null;
    try {
      const preview = previewSavedSourceDose(handBrewRecipe, newDose);
      setUserCoffeeGrams(preview.coffeeGrams);
      setHandBrewRecipe(preview);
      const savedIced = handBrewBean?.handBrewIcedRecipes?.kalita;
      if (shopForWaveSource(preview.sourceId) && savedIced?.sourceProjection) {
        keepSavedIcedCard(savedIced);
      } else {
        setHandBrewIcedRecipe(null);
        setHandBrewIcedError(null);
        setHandBrewIcedLoading(false);
      }
      setHandBrewError(null);
      saveDoseSoon(preview.coffeeGrams, preview);
    } catch (err) {
      reportError(err?.message || 'Could not resize this source recipe.');
    }
  };

  const handleCoffeeGramsChange = (newDose) => {
    if (typeof newDose !== 'number' || newDose <= 0) return;
    // A tap invalidates every in-flight mode request before React state or
    // persistence can observe the stale recipe. The next generation owns the
    // full dose/device/mode fingerprint.
    activeRequestRef.current = null;
    const fingerprint = `${handBrewRecipe?.device || 'v60'}:${newDose}:${handBrewRecipe?.mode || 'hot'}:${preferences?.grinder || 'fellow-ode-gen2'}`;
    requestedFingerprintRef.current = fingerprint;
    const chillingMethod = handBrewIcedRecipe?.chillingMethod;
    setUserCoffeeGrams(newDose);
    if (['v60', 'kalita'].includes(handBrewRecipe?.device) && handBrewBean) {
      setHandBrewIcedRecipe(null);
      setHandBrewIcedError(null);
      setHandBrewIcedLoading(true);
      if (doseDebounceRef.current) clearTimeout(doseDebounceRef.current);
      doseDebounceRef.current = setTimeout(() => {
        doseDebounceRef.current = null;
        if (!mountedRef.current || requestedFingerprintRef.current !== fingerprint) return;
        handleBrewHandBrew(handBrewBean, handBrewResearch, true, handBrewRecipe.device, { doseOverride: newDose, chillingMethod, doseRecipe: handBrewRecipe, keepCard: true, v60Variant: handBrewRecipe.variant });
      }, 350);
    } else if (SLOTLESS_DEVICES.includes(handBrewRecipe?.device) && !attemptContext?.id) {
      setHandBrewError(null);
      saveDoseSoon(newDose, handBrewRecipe);
    }
  };

  const separateIced = handBrewBean?.handBrewIcedRecipes?.[handBrewRecipe?.device];
  const openSavedIced = !attemptContext && handBrewIcedError && !handBrewIcedRecipe
    && separateIced?.sourceProjection && separateIced.mode === 'iced' && separateIced.device === handBrewRecipe?.device
    ? () => {
      // A delayed hot dose write must never reset the open iced sheet.
      if (doseDebounceRef.current) {
        clearTimeout(doseDebounceRef.current);
        doseDebounceRef.current = null;
        void persistDose(userCoffeeGrams, handBrewRecipe);
      }
      setUserCoffeeGrams(separateIced.userCoffeeGrams ?? separateIced.coffeeGrams);
      showSavedSourceRecipe(handBrewBean, separateIced, { icedUnsupported: true });
    } : undefined;

  const saveGrind = async (setting, iced) => {
    const current = iced ? handBrewIcedRecipe : handBrewRecipe;
    if (!current || !handBrewBean?.id || attemptContext?.id) throw new Error('Reopen the saved recipe to change its grind.');
    const changed = recipeWithGrind(current, setting, current.grinder || preferences?.grinder || 'fellow-ode-gen2');
    await queueLatestRecipeWrite(handBrewBean.id, grindUpdate(changed, iced));
    if (mountedRef.current) {
      const setRecipe = iced ? setHandBrewIcedRecipe : setHandBrewRecipe;
      setRecipe(prev => prev === current ? changed : prev);
    }
  };

  const saveTimingEvent = useCallback(async (snapshot) => {
    if (!handBrewBean?.id || !saveHandBrewTiming) return { status: 'ephemeral' };
    if (timingSaveInFlightRef.current) return timingSaveInFlightRef.current;
    const pending = saveHandBrewTiming(handBrewBean.id, snapshot);
    timingSaveInFlightRef.current = pending;
    try {
      return await pending;
    } finally {
      if (timingSaveInFlightRef.current === pending) timingSaveInFlightRef.current = null;
    }
  }, [handBrewBean?.id, saveHandBrewTiming]);

  return {
    handBrewModal, handBrewRecipe, handBrewIcedRecipe, handBrewIcedLoading, handBrewIcedError, handBrewIcedUnsupported, handBrewLoading, handBrewError, handBrewErrorCount,
    handBrewPhase, handBrewBean, handBrewResearch, attemptContext,
    autoStartAttempt: attemptContext?.autoStart === true,
    handleBrewHandBrew, closeHandBrewModal, openAttempt,
    startAttemptTimer,
    handleKalitaSizeChange,
    handleV60VariantChange,
    handleKalitaIcedChillingMethodChange,
    attachHandBrewBeanId,
    userCoffeeGrams,
    setUserCoffeeGrams,
    handleCoffeeGramsChange,
    handleSourceCoffeeGramsChange,
    persistDose,
    saveGrind,
    saveTimingEvent,
    onRetrySave: failedSave ? retrySave : undefined,
    onOpenSavedIced: openSavedIced,
    onRetryIced: regenerateIced,
    onRetry: handBrewBean ? () => handleBrewHandBrew(handBrewBean, handBrewResearch, false, handBrewRecipe?.device, {
      chillingMethod: handBrewRecipe?.device === 'kalita' ? handBrewIcedRecipe?.chillingMethod : undefined,
    }) : undefined,
    onRegenerate: handBrewBean ? (technique) => handleBrewHandBrew(handBrewBean, handBrewResearch, true, handBrewRecipe?.device, {
      doseOverride: userCoffeeGrams ?? handBrewRecipe?.coffeeGrams,
      doseRecipe: handBrewRecipe,
      ...(shopForWaveSource(technique) ? { kalitaSize: handBrewRecipe?.kalitaSize } : {}),
      technique,
      v60Variant: handBrewRecipe?.variant || 'classic',
      chillingMethod: handBrewRecipe?.device === 'kalita' ? handBrewIcedRecipe?.chillingMethod : undefined,
    }) : undefined,
  };
}
