import { useRef, useState } from 'react';
import { Btn } from './Btn';
import { Modal } from './Modal';
import { RatingPicker } from './StarRating';
import { reviewCoffee, flightDetail } from '../lib/ruphus/tastingFlight';
import { saveErrorMessage } from '../lib/confirmWrite';
import { formatDate } from '../lib/peakStatus';
import { C, type, fonts, brewSize, radius } from '../styles/theme';

const fields = {
  notes: 'Notes', aroma: 'Aroma', firstSip: 'First sip', acidity: 'Acidity', sweetness: 'Sweetness',
  body: 'Body', finish: 'Finish', oneWord: 'One-word score', changeTomorrow: 'Change tomorrow?',
};
const field = {
  width: '100%', padding: '10px 12px', minHeight: 46, borderRadius: radius.md,
  border: '1px solid ' + C.border, fontFamily: fonts.body, fontSize: brewSize(16),
  background: C.cream, color: C.text, boxSizing: 'border-box',
};
const label = { ...type.body, fontSize: brewSize(14), fontWeight: 600, display: 'block', color: C.textMuted, marginBottom: 5 };
const action = { justifyContent: 'center', fontSize: brewSize(16), minHeight: 48 };

// Send only the fields actually edited. A linked tasting stays on its original cup.
export function TastingEditor({ tasting, beans, onUpdate, onClose }) {
  const [changes, setChanges] = useState({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const linked = Boolean(tasting.flight || tasting.attemptId || tasting.brewSessionId || tasting.cupContext?.brewSessionId);
  const form = { ...tasting, ...changes };
  const emptyCup = tasting.flight && !form.rating && !Object.keys(fields).some(key => String(form[key] || '').trim());
  const update = (key, value) => {
    setError('');
    setChanges(prev => {
      const next = { ...prev, [key]: value };
      const original = key === 'flight.name' ? tasting.flight?.name : tasting[key];
      if (value === (original ?? (key === 'rating' ? 0 : ''))) delete next[key];
      return next;
    });
  };
  const close = () => { if (!saving.current) onClose(); };
  const save = async () => {
    if (saving.current || emptyCup || !Object.keys(changes).length) return;
    saving.current = true;
    setPending(true);
    try {
      await onUpdate(tasting.id, changes);
      onClose();
    } catch (err) {
      setError(saveErrorMessage(err, "Couldn’t save this review. Check your connection and try again."));
    } finally {
      setPending(false);
      saving.current = false;
    }
  };
  const bean = reviewCoffee(tasting, beans);
  return <Modal solid manageFocus open title="Edit review" onClose={close} footer={<>
    {error && <div role="alert" style={{ ...label, color: C.red }}>{error}</div>}
    {emptyCup && <div role="status" style={label}>Keep a rating or a tasting note for this cup.</div>}
    <div style={{ display: 'flex', gap: 12 }}>
      <Btn variant="ghost" disabled={pending} onClick={close} style={{ ...action, color: C.accentText }}>Cancel</Btn>
      <Btn variant="primary" disabled={pending || emptyCup || !Object.keys(changes).length} onClick={save}
        style={{ ...action, flex: 1 }}>{pending ? 'Saving…' : 'Save'}</Btn>
    </div>
  </>}>
    <fieldset disabled={pending} style={{ border: 0, margin: 0, minWidth: 0, padding: '0 0 16px', display: 'grid', gap: 14 }}>
      {linked ? <div>
        <div style={{ ...type.body, fontSize: brewSize(18), fontWeight: 700, color: C.text, overflowWrap: 'anywhere' }}>{bean?.name || 'Saved brew'}</div>
        <div style={{ ...label, fontWeight: 400 }}>{[bean?.roaster, flightDetail(tasting), formatDate(tasting.date)].filter(Boolean).join(' · ')}</div>
      </div> : <label><span style={label}>Bean</span>
        <select value={form.beanId} onChange={e => update('beanId', e.target.value)} style={field}>
          {beans.map(b => <option key={b.id} value={b.id}>{b.name} ({b.roaster})</option>)}
        </select>
      </label>}
      {tasting.flight && !tasting.beanId && <label><span style={label}>Coffee name (optional)</span>
        <input style={field} maxLength={120} value={changes['flight.name'] ?? tasting.flight.name ?? ''}
          onChange={e => update('flight.name', e.target.value)} />
      </label>}
      <div>
        <div style={label}>Rating{form.rating ? ' · ' + form.rating + ' / 5' : ''}</div>
        <RatingPicker value={form.rating || 0} onChange={r => update('rating', r)} />
      </div>
      {Object.entries(fields).map(([key, title]) => {
        const props = { value: form[key] || '', onChange: e => update(key, e.target.value) };
        return <label key={key}>
          <span style={label}>{title}</span>
          {key === 'notes' ? <textarea {...props} rows={3} style={{ ...field, display: 'block', resize: 'vertical' }} />
            : <input {...props} style={field} />}
        </label>;
      })}
    </fieldset>
  </Modal>;
}
