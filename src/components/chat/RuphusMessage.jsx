import { C, fonts, type as typeScale, brewSize } from '../../styles/theme';
import { useTemperature } from '../../hooks/useTemperature.js';
import { stripMarkdown } from '../../lib/textFormat';

export function RuphusMessage({ text, children, legacy = false, wide = false }) {
  const temperature = useTemperature();
  return <div data-ruphus-message={legacy ? 'legacy' : 'agent-v3'} style={{
    display: 'flex', alignItems: 'flex-start', gap: 9, padding: wide ? '8px 0' : '8px 14px', color: C.text,
    fontFamily: fonts.body, ...(wide ? { flexWrap: 'wrap' } : {}), ...(legacy ? { background: C.cream, borderRadius: 16 } : {}),
  }}>
    <img src="/images/ruphus-avatar.png" alt="Professor Ruphus" style={{ width: 24, height: 24, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
    <div style={{ ...typeScale.body, lineHeight: 1.5, whiteSpace: 'pre-wrap', minWidth: 0, ...(wide ? { flex: 1 } : {}) }}>
      <span style={{ fontSize: brewSize(typeScale.body.fontSize), overflowWrap: 'anywhere' }}>{temperature.text(stripMarkdown(text))}</span>
      {!wide && children}
    </div>
    {wide && <div style={{ width: '100%', minWidth: 0 }}>{children}</div>}
  </div>;
}
