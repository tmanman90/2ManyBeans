import { C, radius, type } from '../styles/theme';
import { formatDate } from '../lib/peakStatus';
import { Btn } from './Btn';

export function RoastDateCheck({ bean, onChoose, photos }) {
  const date = bean?.scanEvidence?.date;
  if (!date?.choices?.length) return null;
  const photo = photos?.[date.photoIndex];
  return (
    <div style={{
      textAlign: 'left', background: C.accentSoft, border: `1px solid ${C.accentLight}`,
      borderRadius: radius.md, marginBottom: 16, padding: 14, color: C.text,
    }}>
      <div style={{ ...type.body, fontWeight: 700 }}>
        {bean.roastDate ? 'Roast date selected' : 'Check the roast date'}
      </div>
      <div style={{ ...type.caption, marginTop: 4, marginBottom: 10, overflowWrap: 'anywhere' }}>
        {bean.roastDate ? formatDate(bean.roastDate) : `We read “${date.label} ${date.raw}” on photo ${date.photoIndex + 1}. Choose a date or leave it blank.`}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {bean.roastDate
          ? <Btn variant="secondary" onClick={() => onChoose('')}>Clear date</Btn>
          : date.choices.map(day => (
            <Btn key={day} variant="primary" onClick={() => onChoose(day)} style={{ minHeight: 44 }}>
              {formatDate(day)}
            </Btn>
          ))}
      </div>
      {photo?.base64 && !bean.roastDate && (
        <details>
          <summary style={{ ...type.caption, lineHeight: '44px', cursor: 'pointer' }}>View date photo</summary>
          <img src={`data:${photo.mediaType || 'image/jpeg'};base64,${photo.base64}`} alt="Roast date on package"
            style={{ display: 'block', width: '100%', borderRadius: radius.sm }} />
        </details>
      )}
    </div>
  );
}
