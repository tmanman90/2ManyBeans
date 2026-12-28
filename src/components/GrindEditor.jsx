import { useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Modal } from './Modal';
import { GRINDER_LABELS, moveOdeClicks, nearestOdeStep } from '../lib/brewMethods';
import { dialValue, grindLabel, validGrind } from '../lib/brewJournal';
import { C, fonts, radius, type, brewSize } from '../styles/theme';
import { haptic } from '../lib/haptics';

export function GrindEditor({ grinder, initial, history = false, cup, allowRecipe = true, paired = false, savedGrind, onSave, onClose }) {
  const [value, setValue] = useState(String(initial ?? ''));
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const ode = grinder === 'fellow-ode-gen2';
  const clicks = ['1zpresso-jx-pro', 'comandante-c40', 'baratza-encore-esp', 'baratza-virtuoso-plus'].includes(grinder);
  const valid = validGrind(value, grinder);
  const step = delta => {
    const current = dialValue(value, grinder);
    if (ode) return moveOdeClicks(current ?? nearestOdeStep(Number(value) || 7), delta);
    if (clicks) return grindLabel(Math.min(999, Math.max(1, (current || 0) + delta)), grinder);
    return Math.max(0, Math.round(((current || 0) + delta / 10) * 10) / 10);
  };
  const save = async alsoRecipe => {
    if (saving.current || !valid) return;
    saving.current = true;
    setPending(true);
    setError('');
    try {
      await onSave(grindLabel(value, grinder), alsoRecipe);
      haptic.success();
      onClose();
    } catch (err) {
      setError(err.message || 'Couldn’t save the grind. Try again.');
    } finally {
      setPending(false);
      saving.current = false;
    }
  };
  const button = { cursor: 'pointer', borderRadius: radius.md, padding: '12px', font: '700 ' + brewSize(16) + ' ' + fonts.body,
    minWidth: 48, minHeight: 48, background: C.card, color: C.text, border: '1px solid ' + C.border };
  const change = delta => (
    <button type="button" aria-label={delta < 0 ? 'Finer' : 'Coarser'}
      style={{ ...button, borderRadius: '50%', display: 'grid', placeItems: 'center' }}
      disabled={pending || (valid && String(value) === String(step(delta)))}
      onClick={() => { haptic.selection(); setValue(String(step(delta))); setError(''); }}>
      {delta < 0 ? <Minus size={22} /> : <Plus size={22} />}
    </button>
  );
  return <Modal solid manageFocus open title={history ? 'Grind used' : 'Adjust grind'} onClose={() => { if (!saving.current) onClose(); }}>
    {cup && <div style={{ textAlign: 'center', marginBottom: 18, overflowWrap: 'anywhere' }}>
      <div style={{ ...type.body, fontSize: brewSize(17), fontWeight: 700, color: C.text }}>{cup.name}</div>
      <div style={{ ...type.body, fontSize: brewSize(14), color: C.textMuted }}>
        {cup.brewer} · {new Date(cup.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
      </div>
    </div>}
    <div style={{ textAlign: 'center', ...type.body, fontSize: brewSize(14), color: C.textMuted }}>
      {GRINDER_LABELS[grinder] || 'Grinder setting'}{cup?.planned && ' · Planned ' + cup.planned}
      {cup?.logged && ' · Logged ' + cup.logged}
    </div>
    <div style={{ margin: '14px auto 20px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
      {change(-1)}
      <input aria-label="Grind setting" inputMode="decimal" value={value} maxLength={14} disabled={pending}
        onFocus={e => e.target.select()} onChange={e => { setValue(e.target.value.replace(',', '.')); setError(''); }}
        style={{ width: brewSize(clicks ? 155 : 116), maxWidth: '56%', minWidth: 0, minHeight: 56, textAlign: 'center', color: C.text,
          borderRadius: radius.md, border: '1px solid ' + C.border, background: C.card, font: '600 ' + brewSize(clicks ? 21 : 32) + ' ' + fonts.heading }} />
      {change(1)}
    </div>
    <div style={{ display: 'grid', gap: 8, paddingBottom: 4 }}>
      {(!valid || error) && <div role="alert" style={{ ...type.body, fontSize: brewSize(14), color: C.red, textAlign: 'center' }}>
        {error || (ode ? 'Choose an Ode click from 1 to 11. Use a whole number, .2 or .6.' : 'Enter a grinder setting.')}
      </div>}
      {history && allowRecipe && savedGrind != null && <div style={{ ...type.body, textAlign: 'center',
        fontSize: brewSize(14), color: C.textMuted, marginBottom: 4 }}>Saved recipe · {savedGrind}</div>}
      {(allowRecipe ? [paired, !paired] : [false]).map((both, index) =>
        <button key={String(both)} type="button" disabled={pending || !valid} onClick={() => save(both)}
          style={{ ...button, ...(index === 0 && { color: 'white', background: C.accentDark }), opacity: valid ? 1 : 0.55 }}>
          {pending && !index ? 'Saving…' : both ? history ? 'Update brew and saved recipe' : 'Save to this bean’s recipe'
            : history ? 'Update this brew' : 'Use for this brew'}
        </button>)}
    </div>
  </Modal>;
}
