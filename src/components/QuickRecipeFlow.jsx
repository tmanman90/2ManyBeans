import { SCAN_EDGE } from '../lib/scanImages';
// Quick Recipe Flow — scan a coffee bag, pick any brewer, and get a recipe.
// The bean is kept in the Archive once a recipe loads; Save to Inventory moves it to inventory.
import { useState, useRef, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera as CameraIcon, X, Search, RotateCcw, Save, Coffee, Star, BookOpen } from 'lucide-react';
import { C, fonts, type, shadows, radius } from '../styles/theme';
import { m } from '../lib/motion';
import { fadeUp, popIn, spring } from '../lib/motion';
import { compressImage } from '../lib/claude';
import { scanBeanLabel, researchBeanOnline } from '../lib/gemini';
import { bagGrams, enrichmentPatch } from '../lib/beanAutofill';
import { useSubscription } from '../contexts/SubscriptionContext';
import { usePaywall } from '../hooks/usePaywall';
import { FREE_LIMITS } from '../lib/subscriptionConfig';
import { handlePaywallError } from '../lib/paywallHelpers';
import { RoastDateCheck } from './RoastDateCheck';
import { haptic } from '../lib/haptics';
import { ensurePhotoLibraryAccess, galleryPhotosToScanPhotos, isPhotoPickerCancel } from '../lib/photoPicker';
import { useAidenBrew } from '../hooks/useAidenBrew';
import { useHandBrew } from '../hooks/useHandBrew';
import { useEspressoBrew } from '../hooks/useEspressoBrew';
import { useProfessorRuphus } from '../hooks/useProfessorRuphus';
import { usePreferences } from '../hooks/useUserProfile';
import { AidenModal } from './AidenModal';
import { HandBrewModal } from './HandBrewModal';
import { EspressoModal } from './EspressoModal';
import { ProfessorRuphusSlideUp } from './ProfessorRuphusSlideUp';
import { QuickRateForm } from './QuickRateForm';
import { Modal } from './Modal';
import { Btn } from './Btn';
import { Toast } from './Toast';
import { useToast } from '../hooks/useToast';
import { saveErrorMessage } from '../lib/confirmWrite';
import { QUICK_RECIPE_BREWERS, quickRecipeStartBrewer, quickRecipeMethod, buildQuickRecipeRecord } from '../lib/quickRecipe';
import { executeRecipeCommand } from '../lib/recipeCommands';
import { editEspressoRecipe, espressoRecipeFingerprint, validateEspressoRecipe } from '../lib/espressoRecipes';
import { espressoTastingContext } from '../lib/brewContext';
import { keepsFlatRecipe } from '../lib/brewSlots';

const noop = () => {};

const toEphemeralBean = data => ({ ...data, bagSize: bagGrams(data?.bagSize) });

export const QuickRecipeFlow = ({ open, onClose, onSaveToInventory, addBean, addTasting, onStartTastingSession }) => {
  const { preferences } = usePreferences();
  const { hasPro, freeUsage, planKnown } = useSubscription();
  const { requirePlan, openPaywall } = usePaywall();
  const startBrewer = quickRecipeStartBrewer(preferences.brewMethod);

  const [step, setStep] = useState('photo'); // photo | scanning | enriching | bagSize | brewing
  const [photos, setPhotos] = useState([]); // up to 3 { base64, mediaType, previewUrl }
  const [scanData, setScanData] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [bagSizeInput, setBagSizeInput] = useState('');
  const [brewer, setBrewer] = useState(startBrewer); // aiden | a hand brew device key | espresso
  const activeMethod = quickRecipeMethod(brewer);
  const [savedBeanId, setSavedBeanId] = useState(null);
  const [quickRateOpen, setQuickRateOpen] = useState(false);
  const { toastProps, setToast, showError } = useToast();
  const fileRef = useRef(null);
  const savingRef = useRef(null); // guards against double-tap race on auto-save
  const photosRef = useRef([]);
  const scanNumber = useRef(0);
  useEffect(() => () => { scanNumber.current++; }, []);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  const clearPhotos = useCallback(() => {
    photosRef.current.forEach(p => {
      if (p?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
    });
    photosRef.current = [];
    setPhotos([]);
  }, []);

  // Brew hooks with noop updateBean (ephemeral, no Firestore writes)
  const aiden = useAidenBrew(noop);
  const handBrew = useHandBrew(noop);
  const espresso = useEspressoBrew();
  const { handleLearn, ruphusProps } = useProfessorRuphus(noop);

  // Reset on close + revoke blob URL
  useEffect(() => {
    if (!open) {
      scanNumber.current++;
      clearPhotos();
      setStep('photo');
      setScanData(null);
      setScanError(null);
      setBagSizeInput('');
      setBrewer(startBrewer);
      setSavedBeanId(null);
      savingRef.current = null;
      setQuickRateOpen(false);
      setToast(null);
    }
  }, [clearPhotos, startBrewer, open, setToast]);

  const takeNativePhoto = async () => {
    try {
      const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
      const perms = await Camera.checkPermissions();
      if (perms.camera !== 'granted') {
        const requested = await Camera.requestPermissions({ permissions: ['camera'] });
        if (requested.camera === 'denied') {
          setScanError('Camera permission denied. Enable it in Settings > 2manybeans.');
          return;
        }
      }
      const image = await Camera.getPhoto({
        quality: 85,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
        width: SCAN_EDGE,
        height: SCAN_EDGE,
      });
      const mediaType = 'image/jpeg';
      const base64 = image.dataUrl.split(',')[1];
      handlePhotosReady([{ base64, mediaType, previewUrl: image.dataUrl }]);
    } catch (err) {
      if (!isPhotoPickerCancel(err)) {
        setScanError(`Failed to capture photo: ${err.message || 'Unknown error'}`);
      }
    }
  };

  const pickNativePhotos = async () => {
    try {
      const { Camera } = await import('@capacitor/camera');
      const canReadPhotos = await ensurePhotoLibraryAccess(Camera);
      if (!canReadPhotos) {
        setScanError('Photo library permission denied. Enable it in Settings > 2manybeans.');
        return;
      }
      const result = await Camera.pickImages({
        quality: 85,
        width: SCAN_EDGE,
        height: SCAN_EDGE,
        limit: 3,
      });
      const converted = await galleryPhotosToScanPhotos(result.photos, { limit: 3 });
      if (converted.length > 0) {
        handlePhotosReady(converted);
      }
    } catch (err) {
      if (!isPhotoPickerCancel(err)) {
        setScanError(`Failed to choose photos: ${err.message || 'Unknown error'}`);
      }
    }
  };

  const handleFileInput = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    if (files.length === 0) return;
    try {
      const compressed = await Promise.all(files.map(file => compressImage(file, SCAN_EDGE)));
      handlePhotosReady(compressed);
    } catch (err) {
      setScanError('Failed to process photo. Try another.');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const handlePhotosReady = async (photoObjs) => {
    const id = ++scanNumber.current;
    const nextPhotos = photoObjs.slice(0, 3);
    photosRef.current.forEach(p => {
      if (p?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
    });
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
    setScanError(null);
    setStep('scanning');

    try {
      if (!hasPro && (freeUsage?.aiScans ?? 0) >= FREE_LIMITS.aiScans
        && !(await requirePlan({ feature: 'scan_cap', promote: 'pro' }))) {
        if (id === scanNumber.current) setStep('photo');
        return;
      }
      if (id !== scanNumber.current) return;
      const scanResult = await scanBeanLabel(nextPhotos);
      if (id !== scanNumber.current) return;

      // Set scan data immediately so enriching step can show bean name/roaster
      setScanData(scanResult);

      // Enrich via web search (merge into a new copy, don't mutate scanResult)
      let enriched = scanResult;
      if (hasPro || !planKnown) {
        setStep('enriching');
        try {
          const research = await researchBeanOnline(scanResult);
          if (id !== scanNumber.current) return;
          enriched = { ...scanResult, ...enrichmentPatch(scanResult, research) };
          setScanData(enriched);
        } catch {
          if (id !== scanNumber.current) return;
        }
      }

      if (!bagGrams(enriched.bagSize) || enriched.scanEvidence?.date?.choices?.length) {
        setBagSizeInput(bagGrams(enriched.bagSize) || '');
        setStep('bagSize');
      } else {
        startBrew(enriched);
      }
    } catch (err) {
      if (id !== scanNumber.current) return;
      if (!handlePaywallError(err, openPaywall, 'scan_cap')) {
        setScanError(err.message || "Couldn't read the label. Try a clearer photo.");
      }
      setStep('photo');
    }
  };

  const handleBagSizeSubmit = () => {
    const grams = bagGrams(bagSizeInput);
    if (!grams || grams < 1) return;
    const updated = { ...scanData, bagSize: grams };
    if (scanData.scanEvidence?.date?.choices?.length) {
      updated.scanEvidence = { ...scanData.scanEvidence, date: { ...scanData.scanEvidence.date, choices: [] } };
    }
    setScanData(updated);
    startBrew(updated);
  };

  // One dispatch for every brewer. Research already fetched for this bean is
  // reused so switching brewers does not search the web again.
  const brewWith = (nextBrewer, data) => {
    const ephemeralBean = toEphemeralBean(data);
    const research = handBrew.handBrewResearch || aiden.aidenResearch || null;
    setBrewer(nextBrewer);
    const method = quickRecipeMethod(nextBrewer);
    if (method === 'aiden') aiden.handleBrewWithAiden(ephemeralBean, research);
    else if (method === 'espresso') espresso.handleBrewEspresso(ephemeralBean);
    else handBrew.handleBrewHandBrew(ephemeralBean, research, false, nextBrewer);
  };

  // Start with the brewer picked in Settings
  const startBrew = (data) => {
    setStep('brewing');
    brewWith(startBrewer, data);
  };

  const handlePickBrewer = (nextBrewer) => {
    if (!scanData || nextBrewer === brewer) return;
    haptic.light();
    brewWith(nextBrewer, scanData);
  };

  const handleRetryPhoto = () => {
    scanNumber.current++;
    clearPhotos();
    setScanData(null);
    setScanError(null);
    setBagSizeInput('');
    setStep('photo');
  };

  // Save to Inventory turns the Archive record into the inventory bean,
  // carrying every recipe made in this session (any brewer, hot or iced).
  const handleSave = async (espressoPatch = {}) => {
    if (!scanData || !onSaveToInventory) return;
    let espressoForSave = null;
    if (activeMethod === 'espresso' && espresso.espressoRecipe) {
      const edited = editEspressoRecipe(espresso.espressoRecipe, espressoPatch);
      if (edited.ok) espressoForSave = edited.recipe;
      else if (espressoPatch.doseGrams != null || espressoPatch.yieldGrams != null) {
        showError(edited.errors?.join(' ') || 'Check your espresso targets.');
        return;
      }
    }
    const recordedBeanId = await handleAutoSave();
    if (!recordedBeanId) return;
    const handBrewForSave = handBrew.handBrewRecipe
      ? {
          ...handBrew.handBrewRecipe,
          ...(typeof handBrew.userCoffeeGrams === 'number'
            ? { userCoffeeGrams: handBrew.userCoffeeGrams }
            : {}),
        }
      : null;
    const icedForSave = handBrew.handBrewIcedRecipe
      ? { ...handBrew.handBrewIcedRecipe, generatedAt: handBrew.handBrewIcedRecipe.generatedAt || new Date().toISOString() }
      : null;
    const saveData = {
      ...scanData,
      recordedBeanId,
      aidenRecipe: aiden.aidenRecipe,
      aidenLink: aiden.aidenResult?.link || null,
      aidenGrind: aiden.aidenRecipe?.grindRecommendation || null,
      handBrewRecipe: handBrewForSave && keepsFlatRecipe(handBrewForSave) ? handBrewForSave : null,
      ...(handBrewForSave ? { handBrewRecipes: { [handBrewForSave.device || 'v60']: handBrewForSave } } : {}),
      ...(icedForSave ? { handBrewIcedRecipes: { [icedForSave.device || 'v60']: icedForSave } } : {}),
      ...(espressoForSave ? { espressoRecipe: espressoForSave } : {}),
      photo: photos[scanData.scanEvidence?.frontPhotoIndex] || photos[0] || null,
      scanPhotos: photos,
    };
    onClose();
    onSaveToInventory(saveData);
  };

  // Record the bean in the Archive once (recipe loaded, or any action that
  // needs a real bean id). Every later action reuses the same record.
  const handleAutoSave = async () => {
    if (savedBeanId) return savedBeanId;
    // Ref guard: if a save is already in flight, await it instead of starting a second
    if (savingRef.current) return savingRef.current;
    if (!addBean || !scanData) return null;
    const savePromise = (async () => {
      try {
        const beanData = buildQuickRecipeRecord(scanData);
        // Attach any generated recipes
        if (aiden.aidenRecipe) {
          beanData.aidenRecipe = { ...aiden.aidenRecipe, generatedAt: new Date().toISOString() };
          if (aiden.aidenResult?.link) beanData.aidenLink = aiden.aidenResult.link;
          if (aiden.aidenRecipe?.grindRecommendation) beanData.aidenGrind = aiden.aidenRecipe.grindRecommendation;
        }
        if (handBrew.handBrewRecipe) {
          const hotRecipe = { ...handBrew.handBrewRecipe, generatedAt: new Date().toISOString() };
          if (typeof handBrew.userCoffeeGrams === 'number') {
            hotRecipe.userCoffeeGrams = handBrew.userCoffeeGrams;
          }
          if (keepsFlatRecipe(hotRecipe)) beanData.handBrewRecipe = hotRecipe;
          const dev = hotRecipe.device || 'v60';
          beanData.handBrewRecipes = { [dev]: hotRecipe };
        }
        if (handBrew.handBrewIcedRecipe) {
          const icedRecipe = { ...handBrew.handBrewIcedRecipe, generatedAt: handBrew.handBrewIcedRecipe.generatedAt || new Date().toISOString() };
          beanData.handBrewIcedRecipes = { [icedRecipe.device || 'v60']: icedRecipe };
        }
        const newId = await addBean(beanData);
        let espressoAttachFailed = false;
        if (espresso.espressoRecipe && validateEspressoRecipe(espresso.espressoRecipe).valid) {
          // The scan bean is ephemeral until addBean returns its canonical id.
          // Attach the edited snapshot through the authenticated command so a
          // null coffeeId can never become a stored recipe projection.
          const reboundBase = { ...espresso.espressoRecipe, coffeeId: newId };
          const rebound = { ...reboundBase, fingerprint: espressoRecipeFingerprint(reboundBase) };
          try {
            await executeRecipeCommand({
              actionId: crypto.randomUUID(),
              mode: 'replace_active_recipe',
              coffeeId: newId,
              slotKey: 'espresso',
              recipe: rebound,
              patch: { espressoRecipe: rebound },
            });
          } catch (recipeError) {
            console.error('Scanned espresso recipe attach failed:', recipeError);
            espressoAttachFailed = true;
          }
        }
        setSavedBeanId(newId);
        handBrew.attachHandBrewBeanId(newId);
        if (espressoAttachFailed) showError('Bean saved, but its espresso recipe could not be attached. Open the bean and save again.');
        else setToast(`${scanData.name || 'Bean'} saved to your Archive`);
        return newId;
      } catch (err) {
        console.error('Auto-save failed:', err);
        showError(saveErrorMessage(err, 'Failed to save bean'));
        // Clear ref on failure so user can retry
        savingRef.current = null;
        return null;
      }
    })();
    savingRef.current = savePromise;
    return savePromise;
  };

  const handleQuickRate = async () => {
    const beanId = await handleAutoSave();
    if (beanId) setQuickRateOpen(true);
  };

  const handleQuickRateSubmit = async ({ rating, notes }) => {
    const beanId = savedBeanId;
    if (!beanId || !addTasting) return;
    await addTasting({ beanId, rating, notes });
    haptic.success();
    setToast('Rating saved');
  };

  // Called from BrewTimer completion screen. The "bean" at this point is the
  // ephemeral scanData, so we auto-save it to Firestore first (if not already),
  // then fire the App-level tasting bridge with the real Firestore id.
  const handleBrewTimerStartTasting = async () => {
    const beanId = await handleAutoSave();
    if (!beanId) return;
    onClose?.();
    onStartTastingSession?.(beanId, null, activeMethod === 'espresso' && espresso.espressoRecipe
      ? espressoTastingContext({ recipe: espresso.espressoRecipe, savedRecipe: espresso.espressoBean?.espressoRecipe, setup: espresso.espressoRecipe.setup, revisionId: espresso.espressoBean?.activeRevisionIds?.espresso })
      : null);
  };

  const handleLearnPress = () => {
    if (!scanData) return;
    handleLearn(toEphemeralBean(scanData));
  };

  // Refined CSS spinner
  const spinner = (
    <div style={{
      width: 20,
      height: 20,
      border: `2px solid ${C.borderLight}`,
      borderTopColor: C.accent,
      borderRadius: '50%',
      animation: 'spin 0.7s linear infinite',
      flexShrink: 0,
    }} />
  );

  const inputStyle = {
    width: '100%',
    padding: '13px 16px',
    borderRadius: radius.md,
    border: `1px solid ${C.border}`,
    fontFamily: fonts.body,
    fontSize: 16,
    background: C.card,
    color: C.text,
    boxSizing: 'border-box',
    textAlign: 'center',
    outline: 'none',
    boxShadow: shadows.e1,
  };

  // Build the action buttons shown in the recipe footer
  const recipeHasLoaded = Boolean(activeMethod === 'aiden'
    ? aiden.aidenRecipe && !aiden.aidenLoading
    : activeMethod === 'handbrew'
      ? handBrew.handBrewRecipe && !handBrew.handBrewLoading
      : espresso.espressoRecipe && !espresso.espressoLoading);

  // Keep the bean in the Archive as soon as a recipe has loaded, so the app
  // remembers it was brewed even if nothing else is tapped.
  useEffect(() => {
    if (open && step === 'brewing' && recipeHasLoaded) handleAutoSave();
  }, [open, step, recipeHasLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // The brewer picker stays whenever a scanned bean is brewing, including
  // while a recipe failed or for Espresso, so the user can always switch.
  // The other actions need a loaded recipe. Espresso's own sheet already has
  // a Taste button, so Tasting with Ruphus is not repeated there.
  const isEspressoSheet = activeMethod === 'espresso';
  const actionButtons = step === 'brewing' && scanData ? (
    <m.div
      {...fadeUp}
      style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}
    >
      {/* Divider */}
      <div style={{ borderTop: `1px solid ${C.hairline}`, marginBottom: 4 }} />

      {/* Brewer picker: every brewer the app has a recipe for */}
      <div style={{ ...type.caption, color: C.textMuted, textAlign: 'center' }}>Brew with</div>
      <div role="radiogroup" aria-label="Brew with" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', marginBottom: 4 }}>
        {QUICK_RECIPE_BREWERS.map(({ key, label }) => {
          const selected = key === brewer;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => handlePickBrewer(key)}
              style={{
                minHeight: 44,
                padding: '0 14px',
                borderRadius: radius.pill,
                border: `1px solid ${selected ? C.accent : C.border}`,
                background: selected ? C.accentSoft : C.card,
                color: selected ? C.accent : C.text,
                fontFamily: fonts.body,
                fontSize: 14,
                fontWeight: 600,
                cursor: selected ? 'default' : 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      {recipeHasLoaded && <>
      {/* Quick Rate */}
      <Btn variant="ghost" onClick={handleQuickRate} style={{ width: '100%', justifyContent: 'center' }}>
        <Star size={14} /> Quick Rate
      </Btn>

      {/* Ruphus Tasting */}
      {!isEspressoSheet && (
        <Btn variant="ghost" onClick={handleBrewTimerStartTasting} style={{ width: '100%', justifyContent: 'center' }}>
          <Coffee size={14} /> Tasting with Ruphus
        </Btn>
      )}

      {/* Learn */}
      <Btn variant="ghost" onClick={handleLearnPress} style={{ width: '100%', justifyContent: 'center' }}>
        <BookOpen size={14} /> Learn About This Bean
      </Btn>

      {/* Save to Inventory */}
      {onSaveToInventory && (
        <Btn variant="ghost" onClick={() => handleSave()} style={{ width: '100%', justifyContent: 'center' }}>
          <Save size={14} /> Save to Inventory
        </Btn>
      )}
      </>}
    </m.div>
  ) : null;

  // During brew phase, show the appropriate modal
  if (step === 'brewing') {
    return (
      <>
        {activeMethod === 'aiden' ? (
          <AidenModal
            open={open}
            onClose={onClose}
            bean={aiden.aidenBean}
            recipe={aiden.aidenRecipe}
            result={aiden.aidenResult}
            loading={aiden.aidenLoading}
            error={aiden.aidenError}
            phase={aiden.aidenPhase}
            onRetry={aiden.onRetry}
            onRetryPush={aiden.onRetryPush}
            onRegenerate={aiden.onRegenerate}
            onPushCached={aiden.onPushCached}
            icedResult={aiden.icedResult}
            icedLoading={aiden.icedLoading}
            icedError={aiden.icedError}
            onPushIced={aiden.onPushIced}
            onRetryIcedPush={aiden.onRetryIcedPush}
            extraFooter={actionButtons}
          />
        ) : activeMethod === 'handbrew' ? (
          <HandBrewModal
            open={open}
            onClose={onClose}
            recipe={handBrew.handBrewRecipe}
            icedRecipe={handBrew.handBrewIcedRecipe}
            icedLoading={handBrew.handBrewIcedLoading}
            icedError={handBrew.handBrewIcedError}
            onRetryIced={handBrew.onRetryIced}
            onOpenSavedIced={handBrew.onOpenSavedIced}
            loading={handBrew.handBrewLoading}
            error={handBrew.handBrewError}
            errorCount={handBrew.handBrewErrorCount}
            phase={handBrew.handBrewPhase}
            onRetry={handBrew.onRetry}
            onRegenerate={handBrew.onRegenerate}
            onKalitaSizeChange={handBrew.handleKalitaSizeChange}
            onV60VariantChange={handBrew.handleV60VariantChange}
            onKalitaIcedChillingMethodChange={handBrew.handleKalitaIcedChillingMethodChange}
            extraFooter={actionButtons}
            bean={handBrew.handBrewBean}
            onStartTasting={handleBrewTimerStartTasting}
            userCoffeeGrams={handBrew.userCoffeeGrams}
            onCoffeeGramsChange={handBrew.handleCoffeeGramsChange}
            onSourceCoffeeGramsChange={handBrew.handleSourceCoffeeGramsChange}
            onPersistDose={handBrew.persistDose}
          />
        ) : (
          <EspressoModal
            open={open}
            onClose={onClose}
            bean={espresso.espressoBean || toEphemeralBean(scanData)}
            recipe={espresso.espressoRecipe}
            loading={espresso.espressoLoading}
            error={espresso.espressoError}
            phase={espresso.espressoPhase}
            notice={espresso.espressoNotice}
            setupMismatch={espresso.espressoSetupMismatch}
            onStartCurrentSetup={espresso.startEspressoForCurrentSetup}
            onRetry={espresso.onRetry}
            onRegenerate={espresso.onRegenerate}
            // A scanned bean has no owner bean id yet. Route Save through the
            // existing inventory path so the bean is created before any
            // recipe mutation can be attempted.
            onSave={handleSave}
            onUndo={espresso.undoEspressoRecipe}
            onDoseChange={espresso.editEspressoDose}
            onYieldChange={espresso.editEspressoYield}
            onStartTasting={handleBrewTimerStartTasting}
            extraFooter={actionButtons}
          />
        )}
        <ProfessorRuphusSlideUp {...ruphusProps} />
        <QuickRateForm
          open={quickRateOpen}
          onClose={() => setQuickRateOpen(false)}
          beanName={scanData?.name}
          onSubmit={handleQuickRateSubmit}
        />
        <Toast {...toastProps} />
      </>
    );
  }

  return (
    <Modal open={open} onClose={onClose} title="Quick Recipe" centered>
      {/* Photo capture step */}
      {step === 'photo' && (
        <m.div {...fadeUp} style={{ textAlign: 'center', padding: '12px 0 20px' }}>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleFileInput} style={{ display: 'none' }} />

          {/* Drop zone */}
          <div style={{
            background: C.card,
            border: `2px dashed ${C.accentLight}`,
            borderRadius: radius.lg,
            padding: '40px 24px 36px',
            marginBottom: 16,
          }}>
            <div style={{
              width: 56, height: 56,
              borderRadius: radius.lg,
              background: C.accentSoft,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 14px',
            }}>
              <CameraIcon size={26} color={C.accent} />
            </div>
            <div style={{
              fontFamily: fonts.heading,
              fontSize: type.h2.fontSize,
              fontWeight: 600,
              color: C.text,
              marginBottom: 6,
            }}>Snap the bag</div>
            <div style={{ ...type.body, color: C.textMuted, marginBottom: 20 }}>
              Bag plus pamphlet photos are welcome
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              {Capacitor.isNativePlatform() ? (
                <>
                  <Btn variant="secondary" onClick={takeNativePhoto}>Take Photo</Btn>
                  <Btn variant="primary" onClick={pickNativePhotos}>Choose Photos</Btn>
                </>
              ) : (
                <Btn variant="primary" onClick={() => fileRef.current?.click()}>Choose Photos</Btn>
              )}
            </div>
          </div>

          {scanError && (
            <m.div
              {...popIn}
              style={{
                padding: '10px 14px',
                borderRadius: radius.sm,
                ...type.body,
                background: C.amberBg,
                color: C.amber,
                marginBottom: 12,
                textAlign: 'left',
              }}
            >
              {scanError}
            </m.div>
          )}
        </m.div>
      )}

      {/* Scanning step */}
      {step === 'scanning' && (
        <m.div {...fadeUp} style={{ textAlign: 'center', padding: '36px 0' }}>
          {photos.length > 0 && (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 20 }}>
              {photos.map((photo, idx) => (
                <img
                  key={idx}
                  src={photo.previewUrl}
                  alt={`Scanned photo ${idx + 1}`}
                  style={{
                    width: 72,
                    height: 72,
                    objectFit: 'cover',
                    borderRadius: radius.sm,
                    opacity: 0.8,
                    boxShadow: shadows.e1,
                  }}
                />
              ))}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            {spinner}
            <span style={{ ...type.bodyL, color: C.textMuted }}>
              Reading {photos.length > 1 ? 'photos' : 'label'}...
            </span>
          </div>
        </m.div>
      )}

      {/* Enriching step */}
      {step === 'enriching' && (
        <m.div {...fadeUp} style={{ textAlign: 'center', padding: '36px 0' }}>
          {scanData && (scanData.name || scanData.roaster) && (
            <div style={{ marginBottom: 20 }}>
              {scanData.name && (
                <div style={{
                  fontFamily: fonts.heading,
                  fontSize: type.h2.fontSize,
                  fontWeight: 600,
                  color: C.text,
                  marginBottom: 4,
                }}>
                  {scanData.name}
                </div>
              )}
              {scanData.roaster && (
                <div style={{ ...type.body, color: C.textMuted }}>
                  by {scanData.roaster}
                </div>
              )}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            {spinner}
            <span style={{ ...type.bodyL, color: C.textMuted }}>Researching online...</span>
          </div>
        </m.div>
      )}

      {/* Bag size prompt */}
      {step === 'bagSize' && (
        <m.div {...fadeUp} style={{ textAlign: 'center', padding: '20px 0' }}>
          {scanData?.name && (
            <div style={{
              fontFamily: fonts.heading,
              fontSize: type.h2.fontSize,
              fontWeight: 600,
              color: C.text,
              marginBottom: 4,
            }}>
              {scanData.name}
            </div>
          )}
          {!scanData?.name && (
            <div style={{
              fontFamily: fonts.heading,
              fontSize: type.h2.fontSize,
              fontWeight: 600,
              color: C.text,
              marginBottom: 4,
            }}>Unknown Bean</div>
          )}
          {scanData?.roaster && (
            <div style={{ ...type.body, color: C.textMuted, marginBottom: 20 }}>
              by {scanData.roaster}
            </div>
          )}
          {!scanData?.roaster && <div style={{ marginBottom: 20 }} />}

          <RoastDateCheck
            bean={scanData} photos={photos}
            onChoose={date => setScanData(prev => ({ ...prev, roastDate: date }))}
          />
          <div style={{ ...type.bodyL, color: C.text, marginBottom: 12 }}>
            How many grams do you have?
          </div>
          <input
            type="number"
            min={1}
            value={bagSizeInput}
            onChange={e => setBagSizeInput(e.target.value)}
            placeholder="e.g. 200"
            style={{ ...inputStyle, maxWidth: 160, margin: '0 auto 16px', display: 'block' }}
            autoFocus={!scanData?.bagSize}
            aria-label="Bag weight in grams"
          />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <Btn variant="ghost" onClick={handleRetryPhoto}>
              <RotateCcw size={12} /> Retake
            </Btn>
            <Btn variant="primary" onClick={handleBagSizeSubmit} disabled={!bagGrams(bagSizeInput)}>
              <Search size={14} /> Get Recipe
            </Btn>
          </div>
        </m.div>
      )}
    </Modal>
  );
};
