import { useRef, useState } from 'react';
import { Modal } from './Modal';
import { Btn } from './Btn';
import { C, type, brewSize } from '../styles/theme';
import { appControlLabel, bagActionAllowed, currentBeanForControl } from '../lib/ruphus/appActions';
import { daysBetween, today } from '../lib/peakStatus';
import { saveErrorMessage } from '../lib/confirmWrite';
import { haptic } from '../lib/haptics';

const explanations = {
  finish_bag: 'This moves the coffee to Archive. You’ll keep your brews, recipes and reviews.',
  return_bag: 'This returns the coffee to sealed inventory and clears its open date.',
  restore_bag: 'This returns the bag to sealed inventory. Your brews, recipes and reviews stay with it.',
  freeze_bag: 'Pause the freshness clock starting today. The bag stays where it is.',
  thaw_bag: 'Resume the freshness clock today. Days in the freezer stay out of its age.',
  choose_jar: 'Choose an empty jar. Today will be the open date.',
};

// Chat only proposes. This is the same user-owned action as the coffee card,
// with a fresh check before invoking the existing inventory save functions.
export function RuphusBagAction({ card, beans, count, getBeanById, openBean, finishBean, returnBean, updateBean, onClose, onComplete }) {
  const [slot, setSlot] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const kind = card.kind;
  const bean = currentBeanForControl(card, beans);
  const choose = kind === 'choose_jar';
  const empty = Array.from({ length: count }, (_, i) => i + 1).filter(n => !beans.some(b => b.status === 'ACTIVE' && b.jarSlot === n));
  const changed = !bagActionAllowed(kind, bean);
  const blocked = saving || changed || (choose && !empty.includes(slot));
  const submit = async () => {
    if (busy.current || blocked) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const latest = await getBeanById(card.beanId, { fresh: true });
      if (!latest || !currentBeanForControl(card, [latest]) || !bagActionAllowed(kind, latest)) {
        setError('I couldn’t verify this bag. Check your connection and reopen the coffee.');
        return;
      }
      if (choose) await openBean(latest.id, slot, count, { requireEmpty: true });
      else if (kind === 'finish_bag') await finishBean(latest.id);
      else if (kind === 'restore_bag') await updateBean(latest.id, { status: 'SEALED', finishDate: null });
      else if (kind === 'return_bag') await returnBean(latest.id);
      else if (kind === 'freeze_bag') await updateBean(latest.id, { frozenAt: today() });
      else if (kind === 'thaw_bag') await updateBean(latest.id, {
        frozenAt: null, frozenDays: (latest.frozenDays || 0) + (daysBetween(latest.frozenAt, today()) || 0),
      });
      haptic.success();
      const toInventory = kind === 'return_bag' || kind === 'restore_bag' || (!choose && latest.status === 'SEALED');
      onComplete(kind === 'finish_bag' ? 'archive' : toInventory ? 'inventory' : 'rotation');
    } catch (err) {
      setError(err.code === 'jar_unavailable' ? 'That jar is unavailable. Check your rotation.' : saveErrorMessage(err, 'Couldn’t confirm the change. Check the bag before trying again.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return <Modal open centered solid manageFocus title={appControlLabel(card)} onClose={() => { if (!busy.current) onClose(); }}>
    <div style={{ display: 'grid', gap: 14, color: C.text, overflowWrap: 'anywhere' }}>
      <div>
        <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted }}>{card.status === 'FINISHED' ? 'Archive' : card.jarSlot ? 'Jar ' + card.jarSlot : 'Inventory'}</div>
        <div style={{ ...type.h3, marginTop: 4 }}>{card.name}</div>
      </div>
      <div style={{ ...type.body, color: C.textMuted }}>{explanations[kind]}</div>
      {choose && (empty.length
        ? <div role="group" aria-label="Empty jars" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {empty.map(n => <button type="button" key={n} aria-pressed={slot === n} onClick={() => setSlot(n)} disabled={saving}
            style={{ ...type.body, minHeight: 46, padding: '8px 16px', background: slot === n ? C.accentDark : C.card,
              color: slot === n ? C.cream : C.text, borderRadius: 24, border: '1px solid ' + C.border }}>Jar {n}</button>)}
        </div>
        : <div role="status">All jars are full. Return or finish a bag to free a jar.</div>)}
      {!saving && (changed || error) && <div role="alert" style={{ ...type.body, color: C.red }}>
        {changed ? 'This bag has changed. Open it again to see its current state.' : error}
      </div>}
      <Btn disabled={blocked} onClick={submit} style={{ justifyContent: 'center', minHeight: 48 }}>
        {saving ? 'Saving…' : choose && slot ? 'Open in Jar ' + slot : appControlLabel(card)}
      </Btn>
      <Btn variant="ghost" disabled={saving} onClick={onClose} style={{ justifyContent: 'center', minHeight: 44, color: C.accentText, fontSize: brewSize(16) }}>Cancel</Btn>
    </div>
  </Modal>;
}
