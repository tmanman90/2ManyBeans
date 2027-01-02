// Firebase Storage helpers for bean product photos.
//
// NOTE: All UPLOADS are handled server-side (api/product-shot.js) to bypass
// CapacitorHttp XHR interception on iOS. Only delete remains client-side,
// and it's called from the deleteBean cascade -- not on the critical
// app-boot path. Both firebase/storage and the storage singleton are
// lazy-loaded here so the Storage SDK stays out of the main bundle.

import { Capacitor } from '@capacitor/core';
import { getAuth } from 'firebase/auth';
import { beanPhotoPaths } from './beanPhotoPaths';

// Originals and approved product shots are stored separately. Always pass
// the preview's actual media type so the server preserves its transparency.
export async function uploadOriginalPhoto(beanId, photo, { skipFirestoreWrite = false, writeMode = 'replace', approvedShot = false } = {}) {
  const baseUrl = Capacitor.isNativePlatform()
    ? 'https://2manybeans.vercel.app'
    : '';
  const token = await getAuth().currentUser?.getIdToken();
  const res = await fetch(`${baseUrl}/api/product-shot`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      action: 'upload-original',
      beanId,
      photo: { base64: photo.base64, mimeType: photo.mediaType || 'image/jpeg' },
      skipFirestoreWrite,
      writeMode,
      approvedShot,
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Photo upload failed');
  }
  return res.json();
}

export async function deleteBeanPhoto(uid, beanId) {
  try {
    const [{ ref, deleteObject }, { getAppStorage }] = await Promise.all([
      import('firebase/storage'),
      import('../firebase'),
    ]);
    const storage = await getAppStorage();
    await Promise.allSettled(beanPhotoPaths(uid, beanId).map(path => deleteObject(ref(storage, path))));
  } catch (err) {
    if (err.code !== 'storage/object-not-found') {
      console.error('Failed to delete bean photo:', err);
    }
  }
}
