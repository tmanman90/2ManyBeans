// Shown while a tap on a paid feature waits for the user's plan, and when the
// plan could not be checked. State lives in usePaywall (requirePlan).
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { Btn } from './Btn';
import { C } from '../styles/theme';

// Most checks finish sooner than this, and then no dialog flashes up.
const SHOW_AFTER_MS = 400;

const COPY = {
  checking: { title: 'Checking your plan', body: "This only takes a moment. We'll carry on as soon as it's done." },
  failed: { title: "Couldn't check your plan", body: 'Nothing changed on your account. Check your connection, then try again.' },
};

/** `phase` is null (nothing waiting), 'checking' or 'failed'. */
export function PlanCheckDialog({ phase, onRetry, onCancel }) {
  const [slow, setSlow] = useState(false);
  const waiting = phase !== null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SHOW_AFTER_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [waiting]);

  const copy = COPY[phase];
  return (
    <Modal open={waiting && slow} onClose={onCancel} title={copy?.title} centered>
      <div role="status" style={{ fontSize: 14, color: C.text, marginBottom: 16, lineHeight: 1.5 }}>
        {copy?.body}
      </div>
      {phase === 'failed' && (
        <Btn variant="primary" onClick={onRetry} style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}>
          Try again
        </Btn>
      )}
      <Btn variant="ghost" onClick={onCancel} style={{ width: '100%', justifyContent: 'center' }}>
        {phase === 'failed' ? 'Not now' : 'Cancel'}
      </Btn>
    </Modal>
  );
}
