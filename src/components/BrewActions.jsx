import { MessageCircle } from 'lucide-react';
import { C, fonts, radius, glass, brewSize } from '../styles/theme';

export function BrewActions({ onChat, onStartTasting, onDone, saving }) {
  const button = {
    font: '600 ' + brewSize(16) + ' ' + fonts.body, border: '1px solid ' + C.border, background: glass.sheet,
    color: C.text, borderRadius: radius.md, minHeight: 48, padding: '10px 8px', cursor: 'pointer',
  };
  const primary = {
    ...button, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8,
    minHeight: 54, fontWeight: 700, color: 'white', border: 'none',
    background: 'linear-gradient(135deg, ' + C.accent + ', ' + C.accentDark + ')',
  };
  return (
    <div style={{ width: '100%', maxWidth: 460, display: 'grid', gap: 8, alignSelf: 'center', flexShrink: 0 }}>
      {onChat && <button type="button" onClick={onChat} style={primary}>
        <MessageCircle aria-hidden size={20} /> Chat with Ruphus
      </button>}
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: onChat && onStartTasting ? 'minmax(0, 2fr) minmax(min(40%, ' + brewSize(72) + '), 1fr)' : '1fr' }}>
        {onStartTasting && <button type="button" onClick={onStartTasting} style={onChat ? button : primary}>
          {onChat ? 'Guided tasting' : 'Start Tasting Session'}
        </button>}
        <button type="button" onClick={onDone} disabled={saving} aria-busy={saving}
          style={saving ? { ...button, color: C.textMuted, cursor: 'wait' } : button}>Done</button>
      </div>
    </div>
  );
}
