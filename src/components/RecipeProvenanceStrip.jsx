import { useState } from 'react';
import { loadRecipeChanges } from '../lib/ruphus/recipeChanges';
import { useTemperature } from '../hooks/useTemperature.js';
import { C, radius } from '../styles/theme';

export function RecipeProvenanceStrip({ provenance = {}, coffeeId, onUndo }) {
  // Ordinary saved recipes have no Ruphus provenance; callers may pass null.
  if (!['apply', 'promote'].includes(provenance?.source)) return null;
  return <RecipeHistory key={provenance.revisionId} provenance={provenance} coffeeId={coffeeId} onUndo={onUndo} />;
}

const buttonStyle = { minHeight: 40, padding: '0 4px', border: 0, background: 'transparent', color: C.accent, fontWeight: 700, fontSize: 13 };

function RecipeHistory({ provenance, coffeeId, onUndo }) {
  const { text } = useTemperature();
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setOpen(!open);
    if (open || changes) return;
    setError('');
    try {
      setChanges(await loadRecipeChanges(provenance, coffeeId));
    } catch {
      setError('Couldn’t load changes. Close and reopen to try again.');
    }
  }
  async function undo() {
    setBusy(true);
    setError('');
    try {
      await onUndo();
    } catch {
      setError('Couldn’t undo this change. Reopen the recipe and try again.');
    } finally {
      setBusy(false);
    }
  }
  return <div data-recipe-provenance="true" style={{ padding: '2px 10px', borderRadius: radius.sm, background: C.accentSoft, color: C.textMuted, fontSize: 13 }}>
    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, minHeight: 40 }}>
      <span style={{ marginRight: 'auto' }}>Personalized by Ruphus</span>
      {coffeeId && provenance.revisionId && <button type="button" aria-expanded={open} onClick={toggle} style={buttonStyle}>{open ? 'Hide changes' : 'View changes'}</button>}
      {onUndo && <button type="button" disabled={busy} onClick={undo} style={buttonStyle}>{busy ? 'Undoing…' : 'Undo'}</button>}
    </div>
    {open && <div aria-live="polite" style={{ paddingBottom: 8, lineHeight: 1.6 }}>
      {changes ? changes.map((change, i) => <div key={i}>{text(change)}</div>) : !error && 'Loading changes…'}
    </div>}
    {error && <div role="alert" style={{ paddingBottom: 8 }}>{error}</div>}
  </div>;
}
