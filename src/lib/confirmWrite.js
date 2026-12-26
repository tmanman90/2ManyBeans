// Firestore answers a write only once the server has it. With no connection
// that answer never comes, and a form waiting for it stays on "Saving..."
// forever. Bean and tasting writes go through confirmWrite, which finishes or
// fails instead.
//
// On the web Firestore keeps an unsent write on disk and sends it later, so the
// write counts as saved. On the phone (src/firebase.js) it is only kept in
// memory and is lost when the app closes, so there the save fails with a
// message the form can show (error.code 'no_connection').
import { Capacitor } from '@capacitor/core';

const WAIT_MS = 10000;
const UNANSWERED = Symbol('unanswered');

/** What to tell the user after a failed save. */
export const saveErrorMessage = (error, fallback = "That didn't save. Please try again.") => (
  error?.code === 'no_connection' ? error.message : fallback);

const noConnection = (message) => Object.assign(new Error(message), { code: 'no_connection' });

/** The error for a save that got no answer. Offline it was never sent. */
export const unansweredSaveError = () => noConnection(navigator.onLine === false
  ? "You're offline, so this is not saved yet. Try again once you're back online."
  : "We can't tell if this is saved. Check your connection, then try again.");

/**
 * @param {() => Promise} write  starts the Firestore write
 * @param {{ repeatable?: boolean }} options  false when doing the write twice
 *   would make two records. The phone then never gives up on a write it has
 *   started, because the user would try again and get both.
 */
export async function confirmWrite(write, { repeatable = true } = {}) {
  const native = Capacitor.isNativePlatform();
  const offline = navigator.onLine === false;
  if (native && offline) throw unansweredSaveError();
  const pending = write();
  if (native && !repeatable) return pending;

  let timer;
  const unanswered = new Promise((resolve) => { timer = setTimeout(resolve, offline ? 0 : WAIT_MS, UNANSWERED); });
  const result = await Promise.race([pending, unanswered]).finally(() => clearTimeout(timer));
  if (result !== UNANSWERED) return result;
  pending.catch((error) => console.error('A late save was refused:', error?.message || error));
  if (native) throw unansweredSaveError();
}
