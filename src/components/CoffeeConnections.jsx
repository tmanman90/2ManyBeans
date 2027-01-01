import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, KeyRound } from 'lucide-react';
import { useAuthContext } from '../contexts/AuthContext';
import { coffeeRequest } from '../lib/coffeeAccess.js';
import { C, fonts, radius, shadows, type } from '../styles/theme';

const group = { margin: '0 16px 8px', borderRadius: radius.lg, background: C.card, border: '1px solid ' + C.hairline,
  boxShadow: shadows.e2, font: 'inherit', color: C.text, lineHeight: 1.45, fontSize: 16 };
const row = { width: '100%', display: 'flex', gap: 10, textAlign: 'left', alignItems: 'center', color: C.text, padding: '13px 16px',
  background: 'transparent', border: 0, minHeight: 52, font: 'inherit', cursor: 'pointer' };
const panel = { display: 'grid', gap: 12, padding: '16px 0', margin: '0 16px', borderTop: '1px solid ' + C.border };
const action = { minHeight: 46, padding: '10px 12px', border: 'none', borderRadius: radius.md, font: 'inherit', fontWeight: 650,
  display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', background: C.accentSoft, color: C.accentText, cursor: 'pointer' };
const primary = { ...action, color: C.cream, background: C.accentText };
const input = { width: '100%', minWidth: 0, boxSizing: 'border-box', border: '1px solid ' + C.border,
  borderRadius: radius.md, padding: '10px 12px', font: 'inherit', minHeight: 46, color: C.text, background: C.cream };
const small = { color: C.textMuted, fontSize: 15 };
const date = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const messages = {
  sign_in_again: 'Confirm your account before creating a key.',
  connection_limit: 'You have five active keys. Revoke one before adding another.',
  consent_required: 'Enable AI features before connecting a bot.',
  connection_unavailable: 'Access is paused. You can still revoke a key.',
};

function OneTimeKey({ endpoint, token, onDone }) {
  const [status, setStatus] = useState('');
  const [manual, setManual] = useState(false);
  async function copy(what, value) {
    try {
      await navigator.clipboard.writeText(value);
      setStatus(what + ' copied.');
    } catch {
      setManual(true);
      setStatus('Select and copy each value below.');
    }
  }
  return <section style={panel} aria-label="New read-only key">
    <strong>Connect Grok Bot</strong>
    <div>In Grok Bot, open Connect apps and add a custom connector. Choose Remote HTTPS and paste the server URL.</div>
    <button style={action} onClick={() => copy('Server URL', endpoint)}><Copy size={17} />Copy server URL</button>
    <div>Add a private header named <strong>Authorization</strong>. Paste the full value, including Bearer.</div>
    <button style={primary} onClick={() => copy('Header', 'Bearer ' + token)}><Copy size={17} />Copy authorization header</button>
    {manual && <>
      <input style={input} aria-label="Server URL" value={endpoint} readOnly onFocus={e => e.target.select()} />
      <input style={input} aria-label="Authorization header" value={'Bearer ' + token} readOnly onFocus={e => e.target.select()} />
    </>}
    <div role="status" style={{ color: C.greenText }}>{status}</div>
    <div style={small}>This key is shown once. Keep it out of chat. Anyone with it can read your coffee records.</div>
    <button style={action} onClick={onDone}>Done</button>
  </section>;
}

export function CoffeeConnections({ uid, consent }) {
  const { verifyAccount } = useAuthContext();
  const [state, setState] = useState(null);
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [name, setName] = useState('Grok Bot');
  const [error, setError] = useState('');
  const [revoke, setRevoke] = useState('');
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    coffeeRequest(uid, { action: 'connections' }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setState(result); })
      .catch(() => { if (!controller.signal.aborted) setError('offline'); });
    return () => controller.abort();
  }, [uid, refresh]);
  if (!state?.enabled && !state?.connections?.length) return null;

  const reload = () => { setSecret(''); setRevoke(''); setError(''); setRefresh(n => n + 1); };
  async function submit(request) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      if (request.action === 'issue' && error === 'sign_in_again') await verifyAccount();
      const result = await coffeeRequest(uid, request);
      if (result.token) { setError(''); setSecret(result.token); }
      else reload();
    } catch (e) {
      setError(e.code === 'auth/popup-closed-by-user' ? 'sign_in_again' : e.code || 'offline');
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  return <section aria-label="Coffee connections">
    <h3 style={{ ...type.label, color: C.textMuted, padding: '16px 20px 6px', margin: 0 }}>Connected apps</h3>
    <div style={group}>
      <button style={row} aria-expanded={open} onClick={() => { if (open) reload(); setOpen(!open); }} disabled={busy || !!secret}>
        <KeyRound size={20} color={C.accentText} aria-hidden />
        <span style={{ flex: 1 }}>Coffee access</span>
        <span style={small}>Read only</span>
        {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
      </button>
      {open && (secret ? <OneTimeKey endpoint={state.endpoint} token={secret} onDone={reload} /> : <>
        {state.connections.map(c => <section style={panel} key={c.id}>
          <div>
            <strong style={{ fontFamily: fonts.body, overflowWrap: 'anywhere' }}>{c.name}</strong>
            <div style={small}>{c.lastUsed ? 'Last used ' + date(c.lastUsed) : 'No reads yet'} · Expires {date(c.expires)}</div>
          </div>
          {revoke === c.id && <div>This disconnects {c.name}. Your recipes and journal stay intact.</div>}
          <button style={{ ...action, color: C.redText, background: C.redBg }} disabled={busy} onClick={() => revoke === c.id
            ? submit({ action: 'revoke', connection: c.id }) : setRevoke(c.id)}>
            {revoke === c.id ? 'Confirm revocation' : 'Revoke access'}
          </button>
          {revoke === c.id && <button style={action} disabled={busy} onClick={() => setRevoke('')}>Cancel</button>}
        </section>)}
        {state.enabled && !revoke && <section style={panel}>
          <strong>{state.connections.length ? 'Connect another app' : 'Ask about your brews'}</strong>
          <div>For 30 days, the app you connect can read your beans, recipes, brews and linked reviews. It can’t make changes.</div>
          {consent ? <>
            <label>Connection name<input style={{ ...input, marginTop: 6 }} value={name} maxLength={50} onChange={e => setName(e.target.value)} /></label>
            <button style={primary} disabled={busy || !name.trim()} onClick={() => submit({ action: 'issue', name: name.trim() })}>
              {busy ? 'Connecting…' : error === 'sign_in_again' ? 'Verify account and create key' : 'Create read-only key'}
            </button>
          </> : <div style={small}>Enable AI features below to create a key.</div>}
        </section>}
        {error && <div role="alert" style={{ ...panel, color: C.redText }}>
          {messages[error] || 'Couldn’t confirm access. Check your keys before trying again.'}
          {error !== 'sign_in_again' && <button style={action} onClick={reload}>Refresh keys</button>}
        </div>}
      </>)}
    </div>
  </section>;
}
