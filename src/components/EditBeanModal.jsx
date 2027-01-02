// Edit Bean Modal — edit any bean field + grind settings + enriched details + photo
import { useState, useEffect, useRef, useId, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { Save, Camera, Trash2, X, Search } from 'lucide-react';
import { C, fonts, type, shadows, radius, glass, motion } from '../styles/theme';
// motion variants available for future animation enhancements (m, fadeUp, popIn, spring)

import { getPeakStatus, daysSinceRoast, parseShelfLifeDays } from '../lib/peakStatus';
import { prepareBagPhoto } from '../lib/photoPicker';
import { productShotSource } from '../lib/productShotSource';
import { generateProductShot, researchBeanOnline, summarizeNotes } from '../lib/gemini';
import { uploadOriginalPhoto } from '../lib/storage';
import { bagGrams, enrichmentPatch, FILL_FIELDS, sameCoffee } from '../lib/beanAutofill';
import { RoastDateCheck } from './RoastDateCheck';
import { handlePaywallError } from '../lib/paywallHelpers';
import { buildSourceContextHash, summarizeSourceInsights } from '../lib/sourceInsights';
import { Modal } from './Modal';
import { Btn } from './Btn';
import { Toast } from './Toast';
import { scrollOnFocus } from '../lib/formHelpers';
import { PROCESS_TYPES } from '../lib/beanFields';
import { saveErrorMessage } from '../lib/confirmWrite';
import { useErrorToast } from '../hooks/useErrorToast';
import { useSubscription } from '../contexts/SubscriptionContext';
import { usePaywall } from '../hooks/usePaywall';
import { usePreferences } from '../hooks/useUserProfile';
import { GRINDER_LABELS } from '../lib/brewMethods';
import { ROAST_STYLE_CATEGORIES } from '../lib/roasterProfiles';
import { FREE_LIMITS } from '../lib/subscriptionConfig';

const SprigDivider = ({ color = C.accentLight, size = 12 }) => (
  <svg width={size} height={size} viewBox="0 0 14 14" style={{ flexShrink: 0, opacity: 0.7 }}>
    <path d="M7 12 Q7 7 7 2" stroke={color} strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M7 5 Q4 4 2.5 5.5" stroke={color} strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M7 5 Q10 4 11.5 5.5" stroke={color} strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M7 8 Q4.5 7.5 3 9" stroke={color} strokeWidth="1" fill="none" strokeLinecap="round"/>
    <path d="M7 8 Q9.5 7.5 11 9" stroke={color} strokeWidth="1" fill="none" strokeLinecap="round"/>
    <ellipse cx="2.5" cy="5.5" rx="1.2" ry="0.6" fill={color} opacity="0.55"/>
    <ellipse cx="11.5" cy="5.5" rx="1.2" ry="0.6" fill={color} opacity="0.55"/>
    <ellipse cx="3" cy="9" rx="1" ry="0.5" fill={color} opacity="0.55"/>
    <ellipse cx="11" cy="9" rx="1" ry="0.5" fill={color} opacity="0.55"/>
  </svg>
);

const ChapterHeader = ({ number, title, subtitle, collapsible, open, onToggle }) => (
  <div
    onClick={collapsible ? onToggle : undefined}
    style={{
      display: 'flex', alignItems: 'center', gap: 10, margin: '26px 0 14px',
      cursor: collapsible ? 'pointer' : 'default',
      minHeight: 44,
    }}
  >
    <div style={{
      width: 24, height: 24, borderRadius: '50%',
      border: `1.5px solid ${C.accentLight}`,
      color: C.accent, fontFamily: fonts.body, fontSize: 11, fontWeight: 800,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      background: C.cream,
      boxShadow: shadows.e1,
    }}>{number}</div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ ...type.h3, fontSize: 15, color: C.text, lineHeight: 1.15 }}>
        {title}
      </div>
      {subtitle && (
        <div style={{ ...type.caption, color: C.textMuted, marginTop: 2 }}>{subtitle}</div>
      )}
    </div>
    <SprigDivider />
    <div style={{ flex: '0 1 60px', height: 1, background: `linear-gradient(to right, ${C.accentLight}, transparent)`, opacity: 0.7 }} />
    {collapsible && (
      <div style={{
        width: 22, height: 22, borderRadius: '50%', background: C.bgDeep,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        color: C.textMuted, fontSize: 13, fontFamily: fonts.body, fontWeight: 700,
      }}>
        {open ? '\u2212' : '+'}
      </div>
    )}
  </div>
);

const PeakTimeline = ({ bean }) => {
  if (!bean.peakStart || !bean.peakEnd) return null;
  const ps = getPeakStatus(bean);
  const days = daysSinceRoast(bean.roastDate, bean);
  const totalRange = bean.peakEnd + 14;
  const pct = Math.max(0, Math.min(1, (days ?? 0) / totalRange));
  const peakStartPct = bean.peakStart / totalRange;
  const peakEndPct = bean.peakEnd / totalRange;
  const degasPct = (bean.degasMin || 0) / totalRange;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <div style={{ fontFamily: fonts.heading, fontSize: 22, color: ps.color, lineHeight: 1 }}>
            {days != null ? `Day ${days}` : '\u2014'}
          </div>
          <div style={{ fontSize: 11, fontWeight: 700, color: ps.color, textTransform: 'uppercase', letterSpacing: 0.6 }}>
            {ps.label}
          </div>
        </div>
        <div style={{ fontSize: 10, color: C.textMuted, fontFamily: fonts.body }}>
          Peak {bean.peakStart}{'\u2013'}{bean.peakEnd}d
        </div>
      </div>
      <div style={{ position: 'relative', height: 46, marginBottom: 4 }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 18, height: 10, borderRadius: 5, background: C.cardMuted }} />
        <div style={{ position: 'absolute', left: 0, top: 18, height: 10, borderRadius: '5px 0 0 5px', width: `${degasPct*100}%`, background: '#6B5B95', opacity: 0.18 }} />
        <div style={{ position: 'absolute', top: 14, height: 18, borderRadius: 9, left: `${peakStartPct*100}%`, width: `${(peakEndPct-peakStartPct)*100}%`, background: C.green, opacity: 0.25, border: `1px solid ${C.green}` }} />
        <div style={{ position: 'absolute', top: 18, height: 10, left: `${peakStartPct*100}%`, width: `${(peakEndPct-peakStartPct)*100}%`, background: `linear-gradient(90deg, ${C.green}, ${C.accentLight})`, opacity: 0.85, borderRadius: 5 }} />
        <div style={{ position: 'absolute', top: 0, left: `${peakStartPct*100}%`, transform: 'translateX(-50%)', fontSize: 9, color: C.green, fontWeight: 700 }}>{bean.peakStart}d</div>
        <div style={{ position: 'absolute', top: 0, left: `${peakEndPct*100}%`, transform: 'translateX(-50%)', fontSize: 9, color: C.green, fontWeight: 700 }}>{bean.peakEnd}d</div>
        <div style={{ position: 'absolute', top: 8, left: `${pct*100}%`, transform: 'translateX(-50%)', width: 2, height: 30, background: ps.color, borderRadius: 1 }} />
        <div style={{ position: 'absolute', top: 2, left: `${pct*100}%`, transform: 'translateX(-50%)', width: 12, height: 12, borderRadius: '50%', background: C.card, border: `2px solid ${ps.color}`, boxShadow: '0 1px 3px rgba(59,36,23,0.15)' }} />
        <div style={{ position: 'absolute', top: 34, right: 0, fontSize: 9, color: C.textMuted }}>+14d</div>
      </div>
    </div>
  );
};

export const EditBeanModal = ({ open, onClose, bean, updateBean, deleteBean, uid, isNewBean = false }) => {
  const formId = useId();
  const { hasPro, freeUsage, planKnown } = useSubscription();
  const { openPaywall, requirePlan } = usePaywall();
  const { preferences } = usePreferences();
  const [f, setF] = useState({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [discardFailed, setDiscardFailed] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { errorMsg, showError, hideError } = useErrorToast();
  const [photoGenerating, setPhotoGenerating] = useState(false);
  const [photoError, setPhotoError] = useState(false);
  const roastDateInput = useRef(null);
  const [pendingPhoto, setPendingPhoto] = useState(null);
  const [shotPreview, setShotPreview] = useState(null);
  const photoSession = useRef(0);
  const previewRequest = useRef(null);
  const [displayPhotoUrl, setDisplayPhotoUrl] = useState('');
  const [aiFilling, setAiFilling] = useState(false);
  const fileRef = useRef(null);
  const photoInFlight = useRef(false);
  const savedRef = useRef(false);
  const editing = useRef(null);
  const latestBean = useRef(null);
  const fillRequest = useRef(0);
  const [enrichedOpen, setEnrichedOpen] = useState(false);
  const [grindOpen, setGrindOpen] = useState(false);

  const invalidatePhoto = useCallback(() => {
    previewRequest.current?.abort();
    previewRequest.current = null;
    photoSession.current++;
    photoInFlight.current = false;
  }, []);

  useEffect(() => () => {
    fillRequest.current++;
    invalidatePhoto();
  }, [open, bean?.id, invalidatePhoto]);

  useEffect(() => {
    latestBean.current = open ? bean : null;
    if (open && bean && (!editing.current || editing.current.id !== bean.id)) {
      editing.current = bean;
      setF({
        clearedFields: bean.clearedFields || [],
        brand: bean.brand || '',
        edition: bean.edition || '',
        components: bean.components,
        webEvidence: bean.webEvidence,
        scanEvidence: bean.scanEvidence,
        drinkingWindow: bean.drinkingWindow,
        peakStart: bean.peakStart,
        peakEnd: bean.peakEnd,
        degasMin: bean.degasMin,
        degasMax: bean.degasMax,
        roastedIn: bean.roastedIn || '',
        roasterLocation: bean.roasterLocation || '',
        roasterDescription: bean.roasterDescription || '',
        roasterFounded: bean.roasterFounded || '',
        roaster: bean.roaster || '',
        name: bean.name || '',
        origin: bean.origin || '',
        variety: bean.variety || '',
        process: bean.process || '',
        bagSize: bean.bagSize ?? '',
        roastDate: bean.roastDate || '',
        producer: bean.producer || '',
        bagNotes: bean.bagNotes || '',
        ssGrind: bean.aidenGrind?.singleServe ?? '',
        batchGrind: bean.aidenGrind?.batch ?? '',
        region: bean.region || '',
        altitude: bean.altitude || '',
        farm: bean.farm || '',
        roastLevel: bean.roastLevel || '',
        cupScore: bean.cupScore || '',
        brewingRec: bean.brewingRec || '',
        sourcedBy: bean.sourcedBy || '',
        shelfLifeOverride: bean.shelfLifeOverride ? `${bean.shelfLifeOverride} days` : '',
        roasterStyle: bean.roasterStyle || '',
        sourceInsights: bean.sourceInsights || null,
      });
      setShotPreview(null);
      if (!photoInFlight.current) {
        setPhotoGenerating(false);
        setPhotoError(false);
        setPendingPhoto(isNewBean && bean._scanPhotos?.length > 0 ? bean._scanPhotos[bean.scanEvidence?.frontPhotoIndex ?? 0] : null);
      }
      setDisplayPhotoUrl(bean.photoUrl || '');
      setSaveError(null);
      setDiscardFailed(false);
      setConfirmDelete(false);
      setEnrichedOpen(false);
      setGrindOpen(false);
      setAiFilling(false);
      savedRef.current = false;
    }
    if (!open || !bean) editing.current = null;
  }, [bean, isNewBean, open]);

  // Clearing the preview after approval must not restore the pre-save URL
  // while the parent waits for the Firestore snapshot.
  useEffect(() => {
    setDisplayPhotoUrl(bean?.photoUrl || '');
  }, [bean?.photoUrl]);

  if (!bean) return null;

  const hasIdentity = Boolean((f.roaster?.trim() || f.brand?.trim()) && f.name?.trim());
  const canSearch = hasIdentity || (f.name?.trim() && f.bagNotes?.split(/[,/|;]+/).filter(part => part.trim()).length >= 2);
  const needsPhotoChoice = Boolean(shotPreview || (pendingPhoto && !bean._scanPhotos?.includes(pendingPhoto)));
  // ScanSheet owns and releases its object URLs when it closes.
  const pendingPhotoPreviewSrc = pendingPhoto?.base64
    ? `data:${pendingPhoto.mediaType || 'image/jpeg'};base64,${pendingPhoto.base64}`
    : pendingPhoto?.previewUrl || '';

  const changeField = (key, value) => {
    setF(prev => {
      const next = { ...prev, [key]: value };
      if (FILL_FIELDS.includes(key)) {
        const cleared = new Set(prev.clearedFields || []);
        if (String(value).trim()) cleared.delete(key);
        else cleared.add(key);
        next.clearedFields = [...cleared];
        if (prev.webEvidence?.appliedFields?.includes(key)) {
          const appliedFields = prev.webEvidence.appliedFields.filter(field => field !== key);
          next.webEvidence = appliedFields.length ? { ...prev.webEvidence, appliedFields } : null;
        }
      }
      return next;
    });
  };

  const NOTE_CHIPS = ['Floral','Citrus','Stonefruit','Chocolate','Nutty','Berry','Caramel','Spice'];
  const addChip = (chip) => {
    const notes = (f.bagNotes || '').trim();
    if (!notes) changeField('bagNotes', chip);
    else if (!notes.toLowerCase().includes(chip.toLowerCase())) {
      changeField('bagNotes', notes + (notes.endsWith(',') ? ' ' : ', ') + chip.toLowerCase());
    }
  };

  const handleDelete = async () => {
    if (!deleteBean || !bean.id) return;
    fillRequest.current++;
    invalidatePhoto();
    setPhotoGenerating(false);
    try {
      await deleteBean(bean.id);
    } catch (err) {
      showError(saveErrorMessage(err, "Couldn't delete this bean. Please try again."));
      return;
    }
    onClose();
  };

  const handleCancel = async () => {
    fillRequest.current++;
    invalidatePhoto();
    setPhotoGenerating(false);
    setAiFilling(false);
    // After a failed discard the next tap closes, so nobody is stuck here.
    if (isNewBean && !savedRef.current && !discardFailed && deleteBean && bean.id) {
      try {
        await bean._scanUpload?.catch(() => null);
        await deleteBean(bean.id);
      } catch (err) {
        console.error('Discard failed:', err?.message || err);
        setDiscardFailed(true);
        setSaveError("We couldn't discard this bean. It stays in your inventory, where you can delete it later.");
        return;
      }
    }
    onClose();
  };

  const handleAiFill = async () => {
    if (aiFilling || saving) return;
    const request = ++fillRequest.current;
    setAiFilling(true);
    try {
      if (!hasPro && (freeUsage?.aiScans ?? 0) >= FREE_LIMITS.aiScans
        && !(await requirePlan({ feature: 'scan_cap', promote: 'pro' }))) return;
      if (request !== fillRequest.current) return;
      const research = await researchBeanOnline(f, { metered: true });
      if (request !== fillRequest.current) return;
      const now = new Date().toISOString();
      const synced = latestBean.current;
      if (!synced || !sameCoffee(synced, bean)) return;
      setF(prev => {
        if (!sameCoffee(prev, f)) return { ...prev, fillStatus: 'Coffee changed. Search again to check this label.' };
        const current = { ...prev };
        for (const key of FILL_FIELDS) {
          if (synced[key] && !current[key] && !current.clearedFields.includes(key)) current[key] = synced[key];
        }
        const updates = enrichmentPatch(current, research, { requested: f, now });
        const fillStatus = updates.enrichedAt ? 'Filled from the product listing.'
          : research ? 'No additional details confirmed.' : 'No matching listing confirmed. Your details are unchanged.';
        return { ...current, ...updates, fillStatus };
      });
    } catch (err) {
      if (request === fillRequest.current && !handlePaywallError(err, openPaywall, 'scan_cap')) {
        showError('Could not check the product listing. You can still edit and save.');
      }
    } finally {
      if (request === fillRequest.current) setAiFilling(false);
    }
  };

  // Each preview belongs to exactly one source, even if two picker
  // operations finish in reverse order.
  const startCapture = () => {
    invalidatePhoto();
    setShotPreview(null);
    setPhotoGenerating(false);
    return photoSession.current;
  };

  const handlePhotoCapture = async (file) => {
    const session = startCapture();
    try {
      const compressed = await prepareBagPhoto(file, 1800, 0.92);
      if (compressed.previewUrl && compressed.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(compressed.previewUrl);
        delete compressed.previewUrl;
      }
      if (session !== photoSession.current) return;
      setPendingPhoto(compressed);
      setPhotoError(false);
    } catch (err) {
      if (session !== photoSession.current) return;
      console.error('Image compression failed:', err);
      setPhotoError(true);
    }
  };

  const handleNativePhoto = async () => {
    const session = startCapture();
    try {
      const { Camera: CapCamera, CameraResultType, CameraSource } = await import('@capacitor/camera');
      const perms = await CapCamera.checkPermissions();
      if (perms.camera !== 'granted' || perms.photos !== 'granted') {
        const requested = await CapCamera.requestPermissions({ permissions: ['camera', 'photos'] });
        if (requested.camera === 'denied') return;
      }
      const image = await CapCamera.getPhoto({
        quality: 92,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Prompt,
        width: 1800,
        height: 1800,
      });
      if (session !== photoSession.current) return;
      const base64 = image.dataUrl.split(',')[1];
      setPendingPhoto({ base64, mediaType: 'image/jpeg' });
      setPhotoError(false);
    } catch (err) {
      if (err.message !== 'User cancelled photos app') {
        console.error('Camera error:', err);
      }
    }
  };

  const savePhoto = async (photo, approvedShot = false) => {
    if (!photo || !bean.id || photoInFlight.current) return;
    const session = photoSession.current;
    photoInFlight.current = true;
    setPhotoGenerating(true);
    setPhotoError(false);
    try {
      const scan = await bean._scanUpload?.catch(() => null);
      const original = bean._scanPhotos?.includes(pendingPhoto) ? scan : null;
      if (session !== photoSession.current) return;
      if (approvedShot && !original?.photoUrl) {
        await uploadOriginalPhoto(bean.id, pendingPhoto, { skipFirestoreWrite: true });
        if (session !== photoSession.current) return;
      }
      const result = !approvedShot && original?.photoUrl
        ? original : await uploadOriginalPhoto(bean.id, photo, { approvedShot, skipFirestoreWrite: Boolean(updateBean) });
      if (session !== photoSession.current) return;
      if (!result?.photoUrl) throw new Error('Missing photo');
      if (updateBean) await updateBean(bean.id, { photoUrl: result.photoUrl });
      if (session !== photoSession.current) return;
      setDisplayPhotoUrl(result.photoUrl);
      setPendingPhoto(null);
      setShotPreview(null);
    } catch {
      if (session === photoSession.current) {
        showError('Photo upload failed');
        setPhotoError(true);
      }
    } finally {
      if (session === photoSession.current) {
        photoInFlight.current = false;
        setPhotoGenerating(false);
      }
    }
  };

  const handleProductShot = async () => {
    if (!pendingPhoto || photoInFlight.current || !bean.id) return;
    const session = photoSession.current;
    photoInFlight.current = true;
    setPhotoGenerating(true);
    setPhotoError(false);
    try {
      if (!hasPro && (freeUsage?.productShots ?? 0) >= FREE_LIMITS.productShots
        && !(await requirePlan({ feature: 'product_shot', promote: 'pro' }))) return;
      if (session !== photoSession.current) return;
      const source = await productShotSource(pendingPhoto);
      if (session !== photoSession.current) return;
      previewRequest.current = new AbortController();
      const preview = await generateProductShot(source, bean.id, previewRequest.current.signal);
      if (session === photoSession.current) setShotPreview(preview);
    } catch (err) {
      if (session !== photoSession.current) return;
      if (err?.code === 'subscription_required' || err?.code === 'free_tier_exhausted') {
        openPaywall({ feature: 'product_shot', promote: 'pro' });
        return;
      }
      showError(err?.message === 'photo_not_isolated'
        ? 'Try one whole package with space around it. You can still use the original.'
        : 'Product Shot failed. Your original photo is still available.');
      setPhotoError(true);
    } finally {
      if (session === photoSession.current) {
        previewRequest.current = null;
        photoInFlight.current = false;
        setPhotoGenerating(false);
      }
    }
  };

  // Remove the current photo from the bean entirely.
  const handleRemovePhoto = async () => {
    if (!bean.id || !updateBean || photoInFlight.current) return;
    const session = ++photoSession.current;
    photoInFlight.current = true;
    setPhotoGenerating(true);
    try {
      await bean._scanUpload?.catch(() => null);
      if (session !== photoSession.current) return;
      await updateBean(bean.id, { photoUrl: null });
      if (session !== photoSession.current) return;
      setDisplayPhotoUrl('');
      // Best-effort Storage cleanup (deleteBeanPhoto is already imported lazily in storage.js)
      const { deleteBeanPhoto } = await import('../lib/storage');
      await deleteBeanPhoto(uid, bean.id).catch(() => {});
    } catch {
      if (session === photoSession.current) showError('Failed to remove photo');
    } finally {
      if (session === photoSession.current) {
        photoInFlight.current = false;
        setPhotoGenerating(false);
      }
    }
  };

  const handleSave = async () => {
    if (!hasIdentity || needsPhotoChoice || photoGenerating || saving) return;
    // Compare the form with what the user opened. A refresh may have
    // delivered a date or weight while the user was editing another field.
    const original = editing.current || bean;
    if (!sameCoffee(bean, original)) {
      setSaveError('The coffee name or brand changed. Reopen it to review the latest details.');
      return;
    }
    if (f.bagSize !== '' && !bagGrams(f.bagSize)) {
      setSaveError('Enter a weight of at least 1 gram or leave it blank.');
      return;
    }
    fillRequest.current++;
    setAiFilling(false);
    savedRef.current = true;
    setSaving(true);
    setSaveError(null);

    const changes = {};
    for (const key of ['roaster', 'name', 'brand', 'origin', 'variety', 'process', 'roastDate',
      'producer', 'bagNotes', 'region', 'altitude', 'farm', 'roastLevel', 'cupScore', 'brewingRec', 'sourcedBy']) {
      const value = String(f[key] ?? '').trim();
      if (value !== String(original[key] ?? '') && value !== String(bean[key] ?? '')) changes[key] = value;
    }
    if (bagGrams(f.bagSize) !== bagGrams(original.bagSize) && bagGrams(f.bagSize) !== bagGrams(bean.bagSize)) changes.bagSize = bagGrams(f.bagSize);
    if (JSON.stringify(f.clearedFields) !== JSON.stringify(original.clearedFields || [])) changes.clearedFields = f.clearedFields;
    if (f.webEvidence !== original.webEvidence && f.webEvidence !== undefined) changes.webEvidence = f.webEvidence;
    if (f.components && f.components !== original.components) changes.components = f.components;
    if (f.drinkingWindow && f.drinkingWindow !== original.drinkingWindow) {
      for (const key of ['drinkingWindow', 'degasMin', 'degasMax', 'peakStart', 'peakEnd', 'guidance']) {
        if (f[key] != null) changes[key] = f[key];
      }
    }
    if (f.scanEvidence?.date?.choices?.length) {
      changes.scanEvidence = { ...f.scanEvidence, date: { ...f.scanEvidence.date, choices: [] } };
    }
    if (f.roasterStyle !== (original.roasterStyle || '')) changes.roasterStyle = f.roasterStyle || null;

    // Roaster context + enrichedAt (set by AI Fill, not user-editable)
    for (const key of ['roasterLocation', 'roasterDescription', 'roasterFounded', 'roastedIn', 'enrichedAt']) {
      if (f[key] && f[key] !== (original[key] || '')) changes[key] = f[key];
    }

    // Do not let AI Fill overwrite a value that synced during research.
    // Explicit local edits already removed themselves from appliedFields.
    if (f.webEvidence?.appliedFields && f.webEvidence !== original.webEvidence) {
      const appliedFields = f.webEvidence.appliedFields.filter(key => {
        if (!Object.hasOwn(changes, key) || (bean[key] === original[key] && !bean.clearedFields?.includes(key))) return true;
        delete changes[key];
        if (key === 'drinkingWindow') {
          for (const field of ['degasMin', 'degasMax', 'peakStart', 'peakEnd', 'guidance']) delete changes[field];
        }
        return false;
      });
      changes.webEvidence = appliedFields.length ? { ...f.webEvidence, appliedFields } : (bean.webEvidence ?? null);
    }
    const sourceHashBefore = buildSourceContextHash(bean);
    const sourceHashAfter = buildSourceContextHash({ ...bean, ...changes, sourceInsights: f.sourceInsights || bean.sourceInsights });
    if (sourceHashAfter && sourceHashAfter !== sourceHashBefore) {
      changes.sourceContextHash = sourceHashAfter;
      if (bean.story?.intro) changes.storyStatus = 'stale';
    }

    // Shelf-life override
    const newShelfDays = parseShelfLifeDays(f.shelfLifeOverride);
    const oldShelfDays = original.shelfLifeOverride ?? null;
    if (newShelfDays !== oldShelfDays) {
      changes.shelfLifeOverride = newShelfDays ?? null;
    }

    // Grind handling
    const ssNum = Number(f.ssGrind);
    const ss = f.ssGrind !== '' && !isNaN(ssNum) ? ssNum : null;
    const batchNum = Number(f.batchGrind);
    const batch = f.batchGrind !== '' && !isNaN(batchNum) ? batchNum : null;
    const oldSs = original.aidenGrind?.singleServe ?? null;
    const oldBatch = original.aidenGrind?.batch ?? null;

    if (ss !== oldSs || batch !== oldBatch) {
      if (ss !== null || batch !== null) {
        changes.aidenGrind = { singleServe: ss, batch };
      } else {
        changes.aidenGrind = null;
      }
    }

    if (Object.keys(changes).length > 0) {
      try {
        await updateBean(bean.id, changes);
      } catch (err) {
        console.error('Edit Bean save failed:', err?.message || err);
        savedRef.current = false;
        setSaving(false);
        setSaveError(saveErrorMessage(err, 'Your changes are not saved yet. Please try again.'));
        return;
      }
    }

    // Fire-and-forget: regenerate notesSummary if bagNotes changed
    const newBagNotes = f.bagNotes.trim();
    const oldBagNotes = original.bagNotes || '';
    if (newBagNotes !== oldBagNotes && newBagNotes && newBagNotes !== '(not logged)') {
      const capturedId = bean.id;
      summarizeNotes(newBagNotes)
        .then(result => {
          if (result != null && updateBean) {
            return updateBean(capturedId, { notesSummary: result });
          }
        })
        .catch(() => {});
    }

    setSaving(false);
    onClose();
  };

  const inputStyle = {
    width: '100%', minHeight: 44, padding: '11px 14px', borderRadius: radius.md,
    border: `1px solid ${C.hairline}`, fontFamily: fonts.body,
    fontSize: 16, background: C.cream, color: C.text, boxSizing: 'border-box',
    outline: 'none', boxShadow: shadows.e1,
    transition: `border-color 0.18s, box-shadow 0.18s`,
  };
  const labelStyle = {
    ...type.label, color: C.textMuted,
    marginBottom: 6, display: 'block',
  };
  const rowStyle = { marginBottom: 14 };
  const filled = [f.roaster, f.name, f.origin, f.variety, f.process, f.bagSize, f.roastDate, f.bagNotes].filter(v => v && String(v).trim()).length;
  const total = 8;
  const sourceSummary = summarizeSourceInsights(f, { maxChars: 420 });

  return (
    <Modal open={open} onClose={handleCancel} title={
      <div>
        <div style={{ ...type.h1, fontSize: 22, color: C.accentDark, lineHeight: 1.1 }}>
          {isNewBean ? 'New Bean' : 'Edit Bean'}
        </div>
        <div style={{ ...type.label, color: C.textMuted, marginTop: 3 }}>
          {bean.roaster || bean.brand} {'\u00B7'} {bean.name.length > 28 ? bean.name.slice(0,28) + '\u2026' : bean.name}
        </div>
      </div>
    } footer={
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <div style={{ flex: 1, height: 2, background: C.bgDeep, borderRadius: 2, overflow: 'hidden' }}>
            <div style={{
              width: `${(filled/total)*100}%`, height: '100%',
              background: `linear-gradient(90deg, ${C.accentLight}, ${C.accent})`,
              borderRadius: 2,
              transition: `width 0.3s ${motion.cssOut}`,
            }} />
          </div>
          <span style={{ ...type.caption, color: C.textMuted }}>{filled}/{total} filled</span>
        </div>
        {needsPhotoChoice && <p role="status" style={{ ...type.caption, color: C.textMuted, marginBottom: 8 }}>Choose a photo or cancel the preview before saving.</p>}
        {saveError && (
          <div role="alert" style={{ ...type.body, color: C.red, background: C.redBg, border: `1px solid ${C.red}30`, borderRadius: radius.md, padding: '10px 12px', marginBottom: 10, lineHeight: 1.45 }}>
            {saveError}
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <Btn variant="secondary" onClick={handleCancel}>{discardFailed ? 'Close' : isNewBean ? 'Discard' : 'Cancel'}</Btn>
          <Btn
            variant="primary"
            onClick={handleSave}
            disabled={saving || photoGenerating || needsPhotoChoice || !hasIdentity}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            <Save size={14} /> {saving ? 'Saving...' : isNewBean ? 'Add Bean' : 'Save Changes'}
          </Btn>
        </div>
      </div>
    }>
      <RoastDateCheck bean={f} onChoose={date => changeField('roastDate', date)} photos={bean._scanPhotos} />
      {isNewBean && f.scanEvidence && !f.roastDate && !f.scanEvidence.date?.choices?.length && (
        <div style={{ ...type.caption, color: C.textMuted, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
          <span>We couldn’t confirm the roast date.</span>
          <Btn variant="secondary" onClick={() => roastDateInput.current?.focus()} style={{ minHeight: 44 }}>Add date</Btn>
        </div>
      )}
      {/* Photo section */}
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ marginBottom: 20, ['--nb-i']: 0 }}>
        <input ref={fileRef} type="file" accept="image/*" disabled={photoGenerating} onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) handlePhotoCapture(file);
        }} style={{ display: 'none' }} />

        {/* Pending photo: show preview with choice buttons */}
        {pendingPhoto ? (
          <div>
            <div style={{
              borderRadius: radius.lg, overflow: 'hidden',
              border: `1px solid ${C.hairline}`, background: C.bgDeep,
              boxShadow: shadows.e2,
            }}>
              <img
                src={pendingPhotoPreviewSrc}
                alt="New photo"
                style={{
                  width: '100%', height: shotPreview ? 'min(104px, 12dvh)' : 200, objectFit: 'contain', objectPosition: 'center',
                  display: 'block',
                }}
              />
            </div>
            {shotPreview && (
              <div style={{ textAlign: 'center', ...type.caption, color: C.text }}>
                <img src={`data:${shotPreview.mediaType};base64,${shotPreview.base64}`} alt="Product shot preview"
                  style={{ display: 'block', width: '100%', height: 'min(245px, 27dvh)', objectFit: 'contain' }} />
                {shotPreview.treatment === 'pouch'
                  ? 'Your label on a studio pouch. Check the print before saving.'
                  : 'Check that the whole package and label are visible.'}
              </div>
            )}
            {photoGenerating ? (
              <div style={{ ...type.caption, color: C.textMuted, textAlign: 'center', marginTop: 10 }}>Processing...</div>
            ) : (
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <Btn
                  variant={shotPreview ? 'secondary' : 'primary'}
                  onClick={() => savePhoto(pendingPhoto)}
                  style={{ flex: 1, justifyContent: 'center', fontSize: 13, minHeight: 44, paddingInline: 8 }}
                >
                  {shotPreview ? 'Keep Original' : 'Use This Photo'}
                </Btn>
                <Btn
                  variant={shotPreview ? 'primary' : 'secondary'}
                  onClick={shotPreview ? () => savePhoto(shotPreview, true) : handleProductShot}
                  style={{ flex: 1, justifyContent: 'center', fontSize: 13, minHeight: 44, paddingInline: 8 }}
                >
                  {shotPreview ? 'Use Product Shot' : 'Product Shot'}
                </Btn>
              </div>
            )}
            {!photoGenerating && (
              <Btn
                variant="ghost"
                onClick={() => { invalidatePhoto(); setShotPreview(null); setPendingPhoto(null); }}
                style={{ width: '100%', justifyContent: 'center', fontSize: 12, marginTop: 6 }}
              >
                Cancel
              </Btn>
            )}
          </div>
        ) : displayPhotoUrl ? (
          <div style={{
            position: 'relative', width: '100%', height: 200,
            background: C.bgDeep, overflow: 'hidden',
            borderRadius: radius.lg, boxShadow: shadows.e2,
            border: `1px solid ${C.hairline}`,
          }}>
            <img
              src={displayPhotoUrl}
              alt={`${bean.name} bag`}
              style={{ width: '100%', height: 200, objectFit: 'contain', objectPosition: 'center' }}
            />
            <div style={{
              position: 'absolute', inset: 0, pointerEvents: 'none',
              background: [
                `linear-gradient(to right, ${C.bgDeep}, transparent 30%)`,
                `linear-gradient(to left, ${C.bgDeep}, transparent 30%)`,
                `linear-gradient(to top, ${C.bgDeep}, transparent 18%)`,
              ].join(', '),
            }} />
            <div style={{ position: 'absolute', bottom: 10, right: 10, display: 'flex', gap: 6 }}>
              <Btn
                variant="ghost"
                onClick={handleRemovePhoto}
                disabled={photoGenerating}
                style={{
                  fontSize: 12, padding: '6px 12px', minHeight: 32,
                  background: glass.chrome, backdropFilter: glass.blur, WebkitBackdropFilter: glass.blur,
                  border: `1px solid ${glass.chromeBorder}`, borderRadius: radius.sm,
                }}
              >
                <X size={12} /> Remove
              </Btn>
              <Btn
                variant="ghost"
                onClick={() => { setPhotoError(false); Capacitor.isNativePlatform() ? handleNativePhoto() : fileRef.current?.click(); }}
                disabled={photoGenerating}
                style={{
                  fontSize: 12, padding: '6px 12px', minHeight: 32,
                  background: glass.chrome, backdropFilter: glass.blur, WebkitBackdropFilter: glass.blur,
                  border: `1px solid ${glass.chromeBorder}`, borderRadius: radius.sm,
                }}
              >
                {photoError ? 'Failed. Retry?' : <><Camera size={12} /> Change</>}
              </Btn>
            </div>
          </div>
        ) : (
          <>
            {photoError ? (
              <button
                onClick={() => Capacitor.isNativePlatform() ? handleNativePhoto() : fileRef.current?.click()}
                style={{
                  width: '100%', minHeight: 80, padding: '18px 0',
                  borderRadius: radius.lg, border: `1.5px dashed ${C.amber}`,
                  background: C.amberBg, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: C.amber, ...type.body, fontWeight: 600, gap: 8,
                }}
              >
                Failed. Tap to retry.
              </button>
            ) : (
              <button
                onClick={() => Capacitor.isNativePlatform() ? handleNativePhoto() : fileRef.current?.click()}
                disabled={photoGenerating}
                style={{
                  width: '100%', minHeight: 80, padding: '20px 0',
                  borderRadius: radius.lg, border: `1.5px dashed ${C.accentLight}`,
                  background: C.bgDeep, cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  gap: 8, transition: `opacity 0.18s`,
                }}
              >
                <Camera size={22} color={C.accent} />
                <span style={{ ...type.body, color: C.textMuted, fontWeight: 600 }}>
                  {photoGenerating ? 'Processing...' : 'Add a Photo'}
                </span>
              </button>
            )}
          </>
        )}
      </div>

      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ['--nb-i']: 1 }}>
        <ChapterHeader number="1" title="Identity" />
      </div>
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ...rowStyle, ['--nb-i']: 2 }}>
        {!f.roaster?.trim() && !f.brand?.trim() && <p style={{ ...type.caption, color: C.textMuted, marginBottom: 8 }}>Add a roaster or brand to save.</p>}
        <label htmlFor={formId + '-roaster'} style={labelStyle}>Roaster</label>
        <input id={formId + '-roaster'} value={f.roaster} onChange={e => changeField('roaster', e.target.value)} style={inputStyle} onFocus={scrollOnFocus} />
      </div>

      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ...rowStyle, ['--nb-i']: 2 }}>
        <label htmlFor={formId + '-coffee-name'} style={labelStyle}>Coffee Name *</label>
        <input id={formId + '-coffee-name'} aria-label="Coffee name" value={f.name} onChange={e => changeField('name', e.target.value)} style={inputStyle} onFocus={scrollOnFocus} />
      </div>

      <div style={rowStyle}>
        <label htmlFor={formId + '-brand'} style={labelStyle}>Brand</label>
        <input id={formId + '-brand'} value={f.brand || ''} onChange={e => changeField('brand', e.target.value)}
          placeholder="Name on the label" style={inputStyle} onFocus={scrollOnFocus} />
      </div>
      {canSearch && (
        <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ['--nb-i']: 2 }}>
          <Btn
            variant="ghost"
            onClick={handleAiFill}
            disabled={aiFilling || saving}
            style={{
              width: '100%', justifyContent: 'center', marginBottom: 14,
              fontSize: 13, fontWeight: 700,
              background: C.accentSoft, border: `1px solid ${C.accentLight}`,
              borderRadius: radius.md, padding: '10px 0', minHeight: 44,
              color: C.accentText,
            }}
          >
            <Search size={13} /> {aiFilling ? 'Researching...' : 'AI Fill'}
          </Btn>
          {planKnown && !hasPro && <p style={{ ...type.caption, color: C.textMuted, marginBottom: 10 }}>
            AI Fill uses one free scan to check the product listing.
          </p>}
        </div>
      )}

      {f.fillStatus && <p role="status" style={{ ...type.caption, color: C.textMuted }}>{f.fillStatus}</p>}
      {f.webEvidence?.sourceUrl?.startsWith('https://') && (
        <a href={f.webEvidence.sourceUrl} target="_blank" rel="noopener noreferrer"
          style={{ ...type.caption, color: C.accentText, display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>
          View listing on {f.webEvidence.host}
        </a>
      )}
      {f.components?.length > 1 && (
        <div style={{ ...rowStyle, ...type.caption, color: C.text }}>
          {f.components.map((lot, i) => (
            <div key={i} style={{ padding: '8px 0', overflowWrap: 'anywhere' }}>
              <strong>{lot.farm || `Lot ${i + 1}`}</strong>
              <div>{[lot.variety, lot.process, lot.region, lot.producer].filter(Boolean).join(' · ')}</div>
            </div>
          ))}
        </div>
      )}
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ['--nb-i']: 3 }}>
        <ChapterHeader number="2" title="Origin Story" subtitle="Where this coffee comes from" />
      </div>
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, ...rowStyle, ['--nb-i']: 4 }}>
        <div>
          <label htmlFor={formId + '-origin'} style={labelStyle}>Origin</label>
          <input id={formId + '-origin'} value={f.origin} onChange={e => changeField('origin', e.target.value)} style={inputStyle} onFocus={scrollOnFocus} />
        </div>
        <div>
          <label htmlFor={formId + '-variety'} style={labelStyle}>Variety</label>
          <input id={formId + '-variety'} value={f.variety} onChange={e => changeField('variety', e.target.value)} style={inputStyle} onFocus={scrollOnFocus} />
        </div>
      </div>

      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, ...rowStyle, ['--nb-i']: 4 }}>
        <div>
          <label htmlFor={formId + '-process'} style={labelStyle}>Process</label>
          <select id={formId + '-process'} value={f.process} onChange={e => changeField('process', e.target.value)} style={inputStyle} onFocus={scrollOnFocus}>
            <option value="">Unknown</option>
            {f.process && !PROCESS_TYPES.includes(f.process) && (
              <option value={f.process}>{f.process}</option>
            )}
            {PROCESS_TYPES.map(p => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={formId + '-bag-size-g'} style={labelStyle}>Bag Size (g)</label>
          <input id={formId + '-bag-size-g'} placeholder="Unknown" value={f.bagSize} onChange={e => changeField('bagSize', e.target.value)} type="number" min={1} style={inputStyle} onFocus={scrollOnFocus} />
        </div>
      </div>

      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ['--nb-i']: 5 }}>
        <ChapterHeader number="3" title="On the Shelf" subtitle="Roast date sets the peak window" />
      </div>
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ background: C.cream, borderRadius: radius.lg, padding: '16px 16px 12px', border: `1px solid ${C.hairline}`, marginBottom: 14, boxShadow: shadows.e2, ['--nb-i']: 6 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
          <div style={{ minWidth: 0 }}>
            <label htmlFor={formId + '-roast-date'} style={labelStyle}>Roast Date</label>
            <div style={{
              ...inputStyle,
              padding: 0,
              overflow: 'hidden',
              display: 'flex',
              alignItems: 'center',
              background: C.bg,
            }}>
              <input ref={roastDateInput} id={formId + '-roast-date'}
                value={f.roastDate}
                onChange={e => changeField('roastDate', e.target.value)}
                type="date"
                style={{
                  width: '100%', border: 'none', background: 'transparent',
                  padding: '9px 12px', minHeight: 44, fontFamily: fonts.body, fontSize: 16,
                  color: C.text, outline: 'none', minWidth: 0,
                }}
                onFocus={scrollOnFocus}
              />
            </div>
          </div>
          <div style={{ minWidth: 0 }}>
            <label htmlFor={formId + '-producer'} style={labelStyle}>Producer</label>
            <input id={formId + '-producer'} value={f.producer} onChange={e => changeField('producer', e.target.value)} placeholder="Optional" style={{ ...inputStyle, minWidth: 0, textOverflow: 'ellipsis' }} onFocus={scrollOnFocus} />
          </div>
        </div>
        {!f.roastDate && !f.scanEvidence?.date?.choices?.length && (
          <p style={{ ...type.caption, color: C.textMuted }}>Add a roast date from the package to track freshness.</p>
        )}
        <PeakTimeline bean={{ ...bean, ...f, roastDate: f.roastDate,
          shelfLifeOverride: undefined,
          peakEnd: parseShelfLifeDays(f.shelfLifeOverride) || f.peakEnd }} />
      </div>

      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ ['--nb-i']: 7 }}>
        <ChapterHeader number="4" title="Tasting Notes" subtitle="From the bag or what you're finding" />
      </div>
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ marginBottom: 10, ['--nb-i']: 8 }}>
        <textarea
          value={f.bagNotes}
          onChange={e => changeField('bagNotes', e.target.value)}
          placeholder="e.g. nectarine, honeysuckle, lavender finish..."
          rows={3}
          style={{
            width: '100%', padding: '13px 15px', borderRadius: radius.md,
            border: `1px solid ${C.hairline}`,
            background: `repeating-linear-gradient(to bottom, ${C.cream} 0px, ${C.cream} 27px, ${C.borderLight} 27px, ${C.borderLight} 28px)`,
            fontFamily: fonts.heading, fontSize: 16, color: C.text, lineHeight: '28px',
            boxSizing: 'border-box', resize: 'vertical', outline: 'none',
            fontStyle: f.bagNotes ? 'normal' : 'italic',
            boxShadow: shadows.e1,
          }}
          onFocus={scrollOnFocus}
        />
      </div>
      <div className={isNewBean ? 'nb-reveal' : undefined} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8, ['--nb-i']: 8 }}>
        {NOTE_CHIPS.map(chip => (
          <button
            key={chip}
            onClick={() => addChip(chip)}
            style={{
              padding: '6px 13px', borderRadius: radius.pill,
              border: `1px solid ${C.accentLight}`, background: C.cream,
              fontFamily: fonts.body, fontSize: 12, fontWeight: 600, color: C.accent,
              cursor: 'pointer', minHeight: 44,
              boxShadow: shadows.e1,
              transition: `background 0.15s, transform 0.15s`,
            }}
          >+ {chip}</button>
        ))}
      </div>
      {sourceSummary && (
        <div className={isNewBean ? 'nb-reveal' : undefined} style={{
          marginTop: 12,
          padding: '12px 14px',
          borderRadius: radius.md,
          background: C.amberBg,
          border: `1px solid ${C.accentLight}`,
          boxShadow: shadows.e1,
          color: C.text,
          lineHeight: 1.5,
          ['--nb-i']: 8,
        }}>
          <div style={{ ...type.label, color: C.textMuted, marginBottom: 5 }}>
            Source insight
          </div>
          <div style={{ ...type.body, fontSize: 13 }}>{sourceSummary}</div>
        </div>
      )}

      <ChapterHeader
        number="5" title="Deeper Details"
        subtitle={enrichedOpen ? 'Region, farm, altitude, cup score' : 'Region, farm, altitude...'}
        collapsible open={enrichedOpen}
        onToggle={() => setEnrichedOpen(o => !o)}
      />
      {enrichedOpen && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label htmlFor={formId + '-region'} style={labelStyle}>Region</label>
              <input id={formId + '-region'} value={f.region} onChange={e => changeField('region', e.target.value)} placeholder="e.g. Huila" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
            <div>
              <label htmlFor={formId + '-farm'} style={labelStyle}>Farm</label>
              <input id={formId + '-farm'} value={f.farm} onChange={e => changeField('farm', e.target.value)} placeholder="e.g. Finca La Palma" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label htmlFor={formId + '-altitude'} style={labelStyle}>Altitude</label>
              <input id={formId + '-altitude'} value={f.altitude} onChange={e => changeField('altitude', e.target.value)} placeholder="e.g. 1800 masl" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
            <div>
              <label htmlFor={formId + '-roast-level'} style={labelStyle}>Roast Level</label>
              <select id={formId + '-roast-level'} value={f.roastLevel} onChange={e => changeField('roastLevel', e.target.value)} style={inputStyle} onFocus={scrollOnFocus}>
                <option value="">--</option>
                {['light', 'medium-light', 'medium', 'medium-dark', 'dark'].map(l => (
                  <option key={l} value={l}>{l.charAt(0).toUpperCase() + l.slice(1)}</option>
                ))}
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label htmlFor={formId + '-cup-score'} style={labelStyle}>Cup Score</label>
              <input id={formId + '-cup-score'} value={f.cupScore} onChange={e => changeField('cupScore', e.target.value)} placeholder="e.g. 87.5" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
            <div>
              <label htmlFor={formId + '-sourced-by'} style={labelStyle}>Sourced By</label>
              <input id={formId + '-sourced-by'} value={f.sourcedBy} onChange={e => changeField('sourcedBy', e.target.value)} placeholder="e.g. Dayglow" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label htmlFor={formId + '-brewing-rec'} style={labelStyle}>Brewing Rec</label>
              <input id={formId + '-brewing-rec'} value={f.brewingRec} onChange={e => changeField('brewingRec', e.target.value)} placeholder="From roaster" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
            <div>
              <label htmlFor={formId + '-shelf-life'} style={labelStyle}>Shelf Life</label>
              <input id={formId + '-shelf-life'} value={f.shelfLifeOverride} onChange={e => changeField('shelfLifeOverride', e.target.value)} placeholder="e.g. 60 days" style={inputStyle} onFocus={scrollOnFocus} />
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label htmlFor={formId + '-roast-style'} style={labelStyle}>Roast Style</label>
            <select id={formId + '-roast-style'} value={f.roasterStyle} onChange={e => changeField('roasterStyle', e.target.value)} style={inputStyle} onFocus={scrollOnFocus}>
              <option value="">Auto-detect</option>
              {Object.entries(ROAST_STYLE_CATEGORIES).map(([key, cat]) => (
                <option key={key} value={key}>{cat.label}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      <ChapterHeader
        number="6" title="Grind Settings" subtitle={GRINDER_LABELS[preferences?.grinder] || preferences?.grinderCustomName || 'Grinder'}
        collapsible open={grindOpen}
        onToggle={() => setGrindOpen(o => !o)}
      />
      {grindOpen && (
        <div style={{
          background: `linear-gradient(145deg, ${C.cream}, ${C.bgDeep})`,
          borderRadius: radius.lg, padding: 16, border: `1px solid ${C.hairline}`,
          position: 'relative', overflow: 'hidden', marginBottom: 14,
          boxShadow: shadows.e2,
        }}>
          <div style={{ position: 'absolute', top: -6, right: -6, opacity: 0.1 }}>
            <svg width="70" height="70" viewBox="0 0 70 70">
              <circle cx="35" cy="35" r="26" fill="none" stroke={C.accent} strokeWidth="1"/>
              <circle cx="35" cy="35" r="18" fill="none" stroke={C.accent} strokeWidth="1"/>
              <circle cx="35" cy="35" r="10" fill="none" stroke={C.accent} strokeWidth="1"/>
              <line x1="35" y1="4" x2="35" y2="12" stroke={C.accent} strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, position: 'relative' }}>
            <div>
              <label htmlFor={formId + '-single-serve'} style={labelStyle}>Single Serve</label>
              <input id={formId + '-single-serve'}
                value={f.ssGrind}
                onChange={e => changeField('ssGrind', e.target.value)}
                type="number"
                step={0.1}
                min={0}
                placeholder="4.0"
                style={{ ...inputStyle, fontFamily: fonts.heading, fontSize: 22, textAlign: 'center', letterSpacing: '-0.01em' }}
                onFocus={scrollOnFocus}
              />
            </div>
            <div>
              <label htmlFor={formId + '-batch'} style={labelStyle}>Batch</label>
              <input id={formId + '-batch'}
                value={f.batchGrind}
                onChange={e => changeField('batchGrind', e.target.value)}
                type="number"
                step={0.1}
                min={0}
                placeholder="6.2"
                style={{ ...inputStyle, fontFamily: fonts.heading, fontSize: 22, textAlign: 'center', letterSpacing: '-0.01em' }}
                onFocus={scrollOnFocus}
              />
            </div>
          </div>
        </div>
      )}

      {/* Delete bean (hidden for new beans — cancel/discard handles cleanup) */}
      {deleteBean && !isNewBean && (
        <div style={{ marginTop: 28, marginBottom: 6 }}>
          {!confirmDelete ? (
            <button
              onClick={() => setConfirmDelete(true)}
              style={{
                width: '100%', minHeight: 44, padding: '10px 16px', borderRadius: radius.md,
                background: 'transparent', border: `1.5px dashed ${C.accentLight}`,
                color: C.textMuted, fontFamily: fonts.body, fontSize: 13, fontWeight: 600,
                cursor: 'pointer', display: 'flex', alignItems: 'center',
                justifyContent: 'center', gap: 7,
                transition: `border-color 0.18s, color 0.18s`,
              }}
            >
              <Trash2 size={14} /> Delete this bean
            </button>
          ) : (
            <div style={{
              padding: 16, borderRadius: radius.lg, background: C.redBg,
              border: `1.5px solid ${C.red}`, textAlign: 'center',
              boxShadow: shadows.e1,
            }}>
              <div style={{ ...type.body, color: C.text, marginBottom: 12 }}>
                Delete <strong>{bean.name}</strong>? This cannot be undone.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Btn variant="secondary" onClick={() => setConfirmDelete(false)} style={{ flex: 1, justifyContent: 'center' }}>
                  Keep
                </Btn>
                <Btn
                  variant="primary"
                  onClick={handleDelete}
                  style={{ flex: 1, justifyContent: 'center', background: C.red }}
                >
                  <Trash2 size={14} /> Delete
                </Btn>
              </div>
            </div>
          )}
        </div>
      )}

      <Toast message={errorMsg} open={!!errorMsg} onClose={hideError} variant="error" />
    </Modal>
  );
};
