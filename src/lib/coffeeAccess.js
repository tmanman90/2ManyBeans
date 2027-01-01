import { getAuth } from 'firebase/auth';
import { ruphusApiUrl } from './apiBase.js';

export async function coffeeRequest(uid, data, signal) {
  const current = getAuth().currentUser;
  if (!uid || current?.uid !== uid) throw new Error('Account changed.');
  const token = await current.getIdToken(data.action === 'issue');
  // Use WKWebView's own fetch. It supplies the Origin used by the owner
  // endpoint and keeps the one-time key out of native bridge logs.
  const send = (window.CapacitorWebFetch || window.fetch).bind(window);
  const res = await send(ruphusApiUrl('/api/coffee-connection'), {
    method: 'POST', signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (getAuth().currentUser?.uid !== uid) throw new Error('Account changed.');
  if (!res.ok) throw Object.assign(new Error('Coffee connection unavailable.'), { code: result.error });
  return result;
}
