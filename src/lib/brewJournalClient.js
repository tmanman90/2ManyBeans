import { getAuth } from 'firebase/auth';
import { ruphusApiUrl } from './apiBase.js';
import { ruphusClientVersion } from './ruphus/census.js';

export async function journalRequest(action, payload = {}, uid) {
  const user = getAuth().currentUser;
  if (!user?.uid || (uid && user.uid !== uid)) throw new Error('Sign in to see your brews.');
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(ruphusApiUrl('/api/brew-history'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      signal: controller.signal, body: JSON.stringify({ ...payload, action, clientVersion: ruphusClientVersion() }),
    });
    const data = await response.json();
    if (!response.ok || user.uid !== getAuth().currentUser?.uid) throw new Error(data.message || 'Couldn’t load this brew.');
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('No response from the journal. Try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
