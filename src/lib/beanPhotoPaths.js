// The editor stages an upload before it commits the URL. Reusing a file
// that is still on the card would change the image even if the save fails.
// Two slots per format keep storage bounded and deletion deterministic.
function paths(uid, beanId, suffix = '') {
  const base = `users/${uid}/bean-photos/${beanId}`;
  return {
    original: `${base}-original${suffix}.jpg`,
    cutout: `${base}${suffix}.webp`,
    legacy: `${base}${suffix}.jpg`,
  };
}

export function pointsToPhoto(url, path) {
  if (!url) return false;
  try {
    return decodeURIComponent(new URL(url).pathname).endsWith('/' + path);
  } catch {
    return false;
  }
}

export function nextPhotoPath(uid, beanId, kind, currentUrl) {
  const primary = paths(uid, beanId);
  return pointsToPhoto(currentUrl, primary[kind]) ? paths(uid, beanId, '.alt')[kind] : primary[kind];
}

export function activeLegacyPhoto(uid, beanId, url) {
  return [paths(uid, beanId).legacy, paths(uid, beanId, '.alt').legacy]
    .find(path => pointsToPhoto(url, path));
}

export function beanPhotoPaths(uid, beanId) {
  return [
    ...Object.values(paths(uid, beanId)),
    ...Object.values(paths(uid, beanId, '.alt')),
    `users/${uid}/bean-photos/${beanId}.png`,
  ];
}
