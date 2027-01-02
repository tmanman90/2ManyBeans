// Server-side product photography. Old clients receive JPEGs. Opted-in
// previews keep transparent, lossless package pixels through approval.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { normalizeProductShotBg } from './_lib/productShotBg.js';
import { withCorsAuth, getStorageBucket, adminGetDownloadURL, getDb, enforceUserRateLimit } from './_lib/cors-auth.js';
import { checkEntitlement } from './_lib/checkEntitlement.js';
import { createProductShot, MAX_SHOT_BYTES, MAX_SHOT_SIDE } from './_lib/productShot.js';
import { activeLegacyPhoto, beanPhotoPaths, nextPhotoPath } from '../src/lib/beanPhotoPaths.js';

// Free users get 3 completed product shots. Keep in sync with src/lib/subscriptionConfig.js
const FREE_PRODUCT_SHOTS = 3;
const QUOTA_RESERVATION_TTL_MS = 10 * 60 * 1000;
// Replace the whole reservations map. Deep merging retains completed IDs
// whenever another preview is still pending.
const USAGE_WRITE = { mergeFields: ['reservations', 'updatedAt'] };
const PRODUCT_SHOT_RATE_LIMIT = { key: 'productShot', limit: 20, windowMs: 60 * 60 * 1000 };
const PHOTO_UPLOAD_RATE_LIMIT = { key: 'photoUpload', limit: 60, windowMs: 60 * 60 * 1000 };

// Firestore doc IDs are URL-safe but we still want to forbid slashes,
// dots, and anything that could mess with Storage object paths.
const BEAN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5MB decoded

function beanDocument(uid, beanId) {
  return getDb().collection('users').doc(uid).collection('beans').doc(beanId);
}

async function savePhotoFile(uid, beanId, { kind, contentType, bytes }) {
  const current = (await beanDocument(uid, beanId).get()).data()?.photoUrl;
  const file = getStorageBucket().file(nextPhotoPath(uid, beanId, kind, current));
  await file.save(bytes, { metadata: {
    contentType,
    metadata: { firebaseStorageDownloadTokens: randomUUID() },
  } });
  return adminGetDownloadURL(file);
}

function createReservationId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function activeReservations(reservations = {}, now = Date.now()) {
  return Object.fromEntries(
    Object.entries(reservations).filter(([, value]) => {
      const createdAt = typeof value === 'string' ? value : value?.createdAt;
      const createdMs = Date.parse(createdAt);
      return createdAt && !Number.isNaN(createdMs) && now - createdMs < QUOTA_RESERVATION_TTL_MS;
    })
  );
}

async function reserveFreeProductShot(uid) {
  const db = getDb();
  const userRef = db.collection('users').doc(uid);
  const usageRef = userRef.collection('usage').doc('productShots');
  const reservationId = createReservationId();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  await db.runTransaction(async (tx) => {
    const [userSnap, usageSnap] = await Promise.all([tx.get(userRef), tx.get(usageRef)]);
    const used = userSnap.data()?.subscription?.freeUsage?.productShots ?? 0;
    const reservations = activeReservations(usageSnap.data()?.reservations, now);
    const activeCount = Object.keys(reservations).length;

    if (used >= FREE_PRODUCT_SHOTS) {
      const err = new Error('free_tier_exhausted');
      err.code = 'free_tier_exhausted';
      err.used = used;
      throw err;
    }

    if (used + activeCount >= FREE_PRODUCT_SHOTS) {
      const err = new Error('quota_reserved');
      err.code = 'quota_reserved';
      throw err;
    }

    tx.set(usageRef, {
      reservations: {
        ...reservations,
        [reservationId]: { createdAt: nowIso },
      },
      updatedAt: nowIso,
    }, USAGE_WRITE);
  });

  return reservationId;
}

async function finalizeFreeProductShot(uid, reservationId) {
  if (!reservationId) return;
  const db = getDb();
  const userRef = db.collection('users').doc(uid);
  const usageRef = userRef.collection('usage').doc('productShots');
  const nowIso = new Date().toISOString();

  await db.runTransaction(async (tx) => {
    const [userSnap, usageSnap] = await Promise.all([tx.get(userRef), tx.get(usageRef)]);
    const used = userSnap.data()?.subscription?.freeUsage?.productShots ?? 0;
    const reservations = activeReservations(usageSnap.data()?.reservations);
    delete reservations[reservationId];

    if (used >= FREE_PRODUCT_SHOTS) {
      const err = new Error('free_tier_exhausted');
      err.code = 'free_tier_exhausted';
      err.used = used;
      throw err;
    }

    tx.set(userRef, {
      subscription: { freeUsage: { productShots: used + 1 } },
    }, { merge: true });
    tx.set(usageRef, {
      reservations,
      updatedAt: nowIso,
    }, USAGE_WRITE);
  });
}

async function releaseFreeProductShot(uid, reservationId) {
  if (!reservationId) return;
  try {
    const db = getDb();
    const usageRef = db.collection('users').doc(uid).collection('usage').doc('productShots');
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(usageRef);
      const reservations = activeReservations(snap.data()?.reservations);
      delete reservations[reservationId];
      tx.set(usageRef, {
        reservations,
        updatedAt: new Date().toISOString(),
      }, USAGE_WRITE);
    });
  } catch {
    console.warn('[product-shot] Failed to release quota reservation');
  }
}

async function decodePhoto(photo) {
  if (typeof photo.base64 !== 'string' || photo.base64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4) {
    throw Object.assign(new Error('Invalid photo size'), { statusCode: 413 });
  }
  const buffer = Buffer.from(photo.base64, 'base64');
  if (buffer.length > MAX_PHOTO_BYTES) throw Object.assign(new Error('Photo too large'), { statusCode: 413 });
  const metadata = await sharp(buffer, { limitInputPixels: 54_000_000 }).metadata().catch(() => null);
  if (!metadata || !['jpeg', 'png', 'webp', 'heif'].includes(metadata.format)) {
    throw Object.assign(new Error('Unsupported image'), { statusCode: 400 });
  }
  return { buffer, metadata };
}

async function normalizeUpload(photo, approvedShot) {
  const { buffer, metadata } = await decodePhoto(photo);
  if (approvedShot && photo.mimeType === 'image/webp') {
    if (metadata.format !== 'webp' || !metadata.hasAlpha || (metadata.pages || 1) !== 1 ||
        metadata.width !== metadata.height || metadata.width > MAX_SHOT_SIDE || buffer.length > MAX_SHOT_BYTES) {
      throw Object.assign(new Error('Invalid cutout'), { statusCode: 400 });
    }
    // Never trust a client-supplied blob. Decode, strip metadata and preserve RGBA.
    const bytes = await sharp(buffer).webp({ lossless: true, effort: 2 }).toBuffer();
    return { bytes, kind: 'cutout', contentType: 'image/webp' };
  }
  const bytes = await sharp(buffer).rotate()
    .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4', progressive: true, mozjpeg: true })
    .toBuffer();
  return { bytes, kind: approvedShot ? 'legacy' : 'original', contentType: 'image/jpeg' };
}

// Upload user's original photo. Any authenticated user (no Pro gate).
async function handleUploadOriginal(req, res, uid) {
  const { photo, beanId, skipFirestoreWrite, writeMode = 'replace' } = req.body;

  if (!beanId) return res.status(400).json({ error: 'beanId is required' });
  if (typeof beanId !== 'string' || !BEAN_ID_PATTERN.test(beanId)) {
    return res.status(400).json({ error: 'Invalid beanId format' });
  }
  if (!photo?.base64 || !photo?.mimeType) {
    return res.status(400).json({ error: 'photo with base64 and mimeType is required' });
  }
  if (!ALLOWED_MIME.includes(photo.mimeType)) {
    return res.status(400).json({ error: 'Unsupported image type' });
  }
  const resolvedWriteMode = skipFirestoreWrite ? 'none' : writeMode;
  if (!['none', 'if-empty', 'replace'].includes(resolvedWriteMode)) {
    return res.status(400).json({ error: 'Invalid writeMode' });
  }

  try {
    const upload = await normalizeUpload(photo, req.body.approvedShot === true);
    const photoUrl = await savePhotoFile(uid, beanId, upload);

    if (resolvedWriteMode === 'replace') {
      await beanDocument(uid, beanId).update({
        photoUrl,
        updatedAt: new Date(),
      });
    } else if (resolvedWriteMode === 'if-empty') {
      const db = getDb();
      const beanRef = beanDocument(uid, beanId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(beanRef);
        if (!snap.exists) return;
        if (snap.data()?.photoUrl) return;
        tx.update(beanRef, {
          photoUrl,
          updatedAt: new Date(),
        });
      });
    }

    return res.status(200).json({ photoUrl });
  } catch (error) {
    console.error('[product-shot] Upload failed', error.statusCode || 500);
    const status = error.statusCode || 500;
    return res.status(status).json({ error: 'Photo upload failed' });
  }
}

// Base auth wrapper: any authenticated user. Actions that need Pro
// check entitlement inside the handler.
export default withCorsAuth(async (req, res, decodedToken) => {
  const uid = decodedToken?.uid;
  if (!uid) return res.status(401).json({ error: 'Authentication required' });

  const { action } = req.body;
  const isGenerateAction = !action || action === 'generate' || action === 'preview';
  if (action && !['generate', 'preview', 'upload-original', 'delete', 'reprocess'].includes(action)) {
    return res.status(400).json({ error: 'Unsupported product-shot action' });
  }

  // Upload-original: any authenticated user (no Pro check)
  if (action === 'upload-original') {
    const limited = await enforceUserRateLimit(uid, PHOTO_UPLOAD_RATE_LIMIT, res);
    if (limited) return limited;
    return handleUploadOriginal(req, res, uid);
  }

  const { photo, beanId, skipFirestoreWrite } = req.body;

  // Validate paths and required payload before metering so malformed requests
  // cannot burn a free user's one product-shot credit.
  if (beanId && (typeof beanId !== 'string' || !BEAN_ID_PATTERN.test(beanId))) {
    return res.status(400).json({ error: 'Invalid beanId format' });
  }
  if ((action === 'delete' || action === 'reprocess') && !beanId) {
    return res.status(400).json({ error: 'beanId required' });
  }
  if (isGenerateAction) {
    if (!photo?.base64 || !photo?.mimeType) {
      return res.status(400).json({ error: 'photo with base64 and mimeType is required' });
    }
    if (!beanId) {
      return res.status(400).json({ error: 'beanId is required' });
    }
    if (!ALLOWED_MIME.includes(photo.mimeType)) {
      return res.status(400).json({ error: 'Unsupported image type' });
    }
  }

  // Cleanup is owner-scoped and must keep working during entitlement outages.
  if (action === 'delete') {
    const bucket = getStorageBucket();
    const results = await Promise.allSettled(beanPhotoPaths(uid, beanId)
      .map(path => bucket.file(path).delete({ ignoreNotFound: true })));
    if (results.some(result => result.status === 'rejected')) {
      return res.status(500).json({ error: 'Could not remove all photos' });
    }
    return res.status(200).json({ ok: true });
  }

  // Only completed previews and legacy generations use a Product Shot credit.
  const result = await checkEntitlement(uid);
  if (result.unavailable) {
    return res.status(503).json({
      error: 'entitlement_check_unavailable',
      code: 'entitlement_check_unavailable',
    });
  }

  const limited = await enforceUserRateLimit(uid, PRODUCT_SHOT_RATE_LIMIT, res);
  if (limited) return limited;

  let quotaReservationId = null;
  if (!result.pro && isGenerateAction) {
    try {
      quotaReservationId = await reserveFreeProductShot(uid);
    } catch (err) {
      if (err?.code === 'free_tier_exhausted') {
        return res.status(403).json({
          error: 'free_tier_exhausted',
          code: 'free_tier_exhausted',
          feature: 'productShots',
          used: err.used,
          limit: FREE_PRODUCT_SHOTS,
          tier: 'pro',
        });
      }
      if (err?.code === 'quota_reserved') {
        return res.status(429).json({
          error: 'rate_limited',
          message: 'A product shot is already processing. Please wait for it to finish.',
        });
      }
      console.error('[product-shot] Metering error');
      return res.status(500).json({ error: 'Failed to check usage quota' });
    }
  }

  // Older clients can clean up the background of a current legacy photo.
  // Never republish a retired JPEG over an approved cutout or an original.
  if (action === 'reprocess') {
    try {
      const photoUrl = (await beanDocument(uid, beanId).get()).data()?.photoUrl;
      const path = activeLegacyPhoto(uid, beanId, photoUrl);
      if (!path) return res.status(409).json({ error: 'No active legacy photo' });
      const file = getStorageBucket().file(path);
      const [meta] = await file.getMetadata();
      const [imageBuffer] = await file.download();
      const pngBuffer = await sharp(imageBuffer).png().toBuffer();
      const normalized = await normalizeProductShotBg(pngBuffer);
      const jpegBuffer = await sharp(normalized).jpeg({ quality: 80 }).toBuffer();

      await file.save(jpegBuffer, {
        preconditionOpts: { ifGenerationMatch: meta.generation },
        metadata: { contentType: 'image/jpeg', metadata: meta.metadata },
      });

      return res.status(200).json({ photoUrl });
    } catch (err) {
      if (err.code === 404) return res.status(404).json({ error: 'No photo found for this bean' });
      if (err.code === 412) return res.status(409).json({ error: 'Photo changed' });
      console.error('[product-shot] Reprocess failed');
      return res.status(500).json({ error: 'Reprocess failed' });
    }
  }

  try {
    const { buffer } = await decodePhoto(photo);
    const transparent = action === 'preview' && req.body.previewFormat === 'webp';
    const studio = transparent && req.body.previewStyle === 'studio';
    const { bytes, treatment } = await createProductShot(buffer, { transparent, studio });
    if (action === 'preview') {
      if (req.aborted || res.destroyed) {
        await releaseFreeProductShot(uid, quotaReservationId);
        return;
      }
      await finalizeFreeProductShot(uid, quotaReservationId);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({
        preview: {
          base64: bytes.toString('base64'), mediaType: transparent ? 'image/webp' : 'image/jpeg',
          ...(studio ? { treatment } : {}),
        },
      });
    }

    // Legacy clients published directly. Keep that contract and file format.
    const photoUrl = await savePhotoFile(uid, beanId, { kind: 'legacy', bytes, contentType: 'image/jpeg' });

    if (!skipFirestoreWrite) {
      await beanDocument(uid, beanId).update({
        photoUrl,
        updatedAt: new Date(),
      });
    }

    await finalizeFreeProductShot(uid, quotaReservationId);

    return res.status(200).json({ photoUrl });
  } catch (error) {
    await releaseFreeProductShot(uid, quotaReservationId);
    const status = error.statusCode || 500;
    if (status >= 500) console.error('[product-shot] Could not isolate package', status);
    return res.status(status).json({ error: status === 422 ? 'photo_not_isolated' : 'Product shot failed' });
  }
});
