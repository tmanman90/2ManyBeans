// Finish bag rating prompt -- intercepts finish flow for unrated beans
// Single modal with view swapping: 'prompt' (quick rate) | 'fullReview'
import { useState, useEffect, useRef } from 'react';
import { assetUrl } from "../lib/assetUrl";
import { useCelebrationClose } from '../hooks/useCelebrationClose';
import { ArrowLeft } from 'lucide-react';
import { C, fonts, type, radius } from '../styles/theme';
import { haptic } from '../lib/haptics';
import { today } from '../lib/peakStatus';
import { convertTastingScores } from '../lib/professorRuphus';
import { saveErrorMessage } from '../lib/confirmWrite';
import { Modal } from './Modal';
import { StarRating } from './StarRating';
import { TastingForm } from './TastingForm';
import { Btn } from './Btn';


export const FinishBagPrompt = ({ open, onClose, bean, onFinish, onAddTasting, onUpdateTasting }) => {
  const [view, setView] = useState('prompt');
  const [rating, setRating] = useState(0);
  const [oneWord, setOneWord] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [celebrating, setCelebrating] = useState(false);
  const savedTastingId = useRef(null); // the tasting saved by a try whose finish then failed

  // Reset state when the modal opens, and end any celebration when it closes,
  // so the next bag never starts on the last one's celebration.
  useEffect(() => {
    setCelebrating(false);
    if (!open) return;
    savedTastingId.current = null;
    setView('prompt');
    setRating(0);
    setOneWord('');
    setSaving(false);
    setError(null);
  }, [open]);

  // The fist pump stays 2.2 s once it plays, and never past 4 s from when the
  // celebration opened (a slow or failed clip cannot keep the sheet up).
  const handleClipPlay = useCelebrationClose({
    active: open && celebrating,
    afterPlayMs: 2200,
    maxMs: 4000,
    onDone: () => onClose('Saved & finished!'),
  });

  if (!bean) return null;

  const beanLabel = bean.roaster ? `${bean.name} -- ${bean.roaster}` : bean.name;

  // A second try updates the tasting the first one saved, so it is never doubled.
  const saveTasting = async (data) => {
    if (savedTastingId.current) await onUpdateTasting(savedTastingId.current, data);
    else savedTastingId.current = await onAddTasting(data);
    return savedTastingId.current;
  };

  const handleQuickSave = async () => {
    if (saving || rating === 0) return;
    setError(null);
    setSaving(true);
    try {
      await saveTasting({
        beanId: bean.id, date: today(), rating,
        oneWord, aroma: '', firstSip: '', acidity: '',
        sweetness: '', body: '', finish: '', notes: '', changeTomorrow: '',
      });
      await onFinish(bean.id);
      haptic.success();
      setCelebrating(true);
    } catch (err) {
      console.error('Quick save failed:', err);
      setError(saveErrorMessage(err, 'Failed to save rating. Try again.'));
      setSaving(false);
    }
  };

  const handleFullReview = async (tastingData) => {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const data = { ...tastingData, date: today() };
      const tastingId = await saveTasting(data);

      // Spider chart conversion if meaningful text present
      if (tastingId) {
        const hasText = data.aroma || data.acidity || data.sweetness ||
          data.body || data.firstSip || data.finish;
        if (hasText) {
          convertTastingScores(data, bean)
            .then(scores => onUpdateTasting(tastingId, { tastingScores: scores }))
            .catch(err => console.log('Score conversion skipped:', err.message));
        }
      }

      await onFinish(bean.id);
      haptic.success();
      setCelebrating(true);
      setView('prompt');
    } catch (err) {
      console.error('Full review save failed:', err);
      setError(saveErrorMessage(err, 'Failed to save review. Try again.'));
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      await onFinish(bean.id);
      onClose();
    } catch (err) {
      console.error('Skip finish failed:', err);
      setError(saveErrorMessage(err, 'Failed to finish bag. Try again.'));
      setSaving(false);
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 14px',
    borderRadius: radius.sm,
    border: `1px solid ${C.border}`,
    fontFamily: fonts.body,
    fontSize: 16,
    background: C.bgDeep,
    color: C.text,
    boxSizing: 'border-box',
    outline: 'none',
    WebkitAppearance: 'none',
  };

  if (view === 'fullReview') {
    return (
      <Modal open={open} onClose={() => onClose()} title="Full Review">
        <div style={{ marginBottom: 12 }}>
          <span
            onClick={() => setView('prompt')}
            style={{
              ...type.body,
              color: C.accent,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontWeight: 700,
              minHeight: 44,
              WebkitTapHighlightColor: 'transparent',
            }}
          >
            <ArrowLeft size={14} /> Back
          </span>
        </div>
        {error && (
          <div style={{
            background: C.redBg,
            color: C.red,
            padding: '10px 14px',
            borderRadius: radius.sm,
            ...type.body,
            marginBottom: 14,
          }}>
            {error}
          </div>
        )}
        <TastingForm
          beanId={bean.id}
          beanLabel={beanLabel}
          onSubmit={handleFullReview}
          submitLabel="Save & Finish"
          disabled={saving}
        />
      </Modal>
    );
  }

  return (
    <Modal open={open} onClose={() => onClose()} title={celebrating ? '' : 'Rate this bean?'} centered>
      {celebrating && (
        <div style={{ textAlign: 'center', padding: '8px 0 16px' }}>
          <video
            src={assetUrl("/images/ruphus-animations/ruphus-fist-pump.mp4")}
            poster={assetUrl("/images/ruphus-animations/ruphus-fist-pump-poster.jpg")}
            autoPlay muted playsInline
            onPlay={handleClipPlay}
            style={{
              width: 200, height: 200, objectFit: 'contain', margin: '0 auto 16px',
              display: 'block',
              WebkitMaskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
              maskImage: 'radial-gradient(ellipse 75% 55% at center 48%, black 60%, transparent 100%)',
            }}
          />
          <div style={{
            fontFamily: fonts.heading,
            fontSize: 22,
            color: C.text,
            fontWeight: 600,
            letterSpacing: '-0.01em',
            marginBottom: 6,
          }}>
            Bag finished!
          </div>
          <div style={{ ...type.bodyL, color: C.textMuted }}>
            On to the next one, brewer.
          </div>
        </div>
      )}

      {!celebrating && <>
      {/* Bean identity */}
      <div style={{ marginBottom: 22, paddingBottom: 18, borderBottom: `1px solid ${C.hairline}` }}>
        <div style={{
          fontFamily: fonts.heading,
          fontSize: 20,
          fontWeight: 600,
          color: C.text,
          letterSpacing: '-0.01em',
          lineHeight: 1.15,
        }}>
          {bean.name}
        </div>
        {bean.roaster && (
          <div style={{ ...type.body, color: C.textMuted, marginTop: 4 }}>{bean.roaster}</div>
        )}
      </div>

      {error && (
        <div style={{
          background: C.redBg,
          color: C.red,
          padding: '10px 14px',
          borderRadius: radius.sm,
          ...type.body,
          marginBottom: 14,
        }}>
          {error}
        </div>
      )}

      {/* Star rating */}
      <div style={{ marginBottom: 20 }}>
        <label style={{ ...type.label, color: C.textMuted, display: 'block', marginBottom: 10 }}>Rating</label>
        <StarRating value={rating} onChange={setRating} size={32} />
      </div>

      {/* One-word input */}
      <div style={{ marginBottom: 24 }}>
        <label style={{ ...type.label, color: C.textMuted, display: 'block', marginBottom: 8 }}>One word</label>
        <input
          value={oneWord}
          onChange={e => setOneWord(e.target.value)}
          placeholder="e.g. Smooth"
          style={inputStyle}
        />
      </div>

      {/* Quick Save */}
      <Btn
        variant="primary"
        onClick={handleQuickSave}
        disabled={saving || rating === 0}
        style={{ width: '100%', justifyContent: 'center', marginBottom: 10 }}
      >
        Quick Save
      </Btn>

      {/* Full Review */}
      <Btn
        variant="secondary"
        onClick={() => setView('fullReview')}
        disabled={saving}
        style={{ width: '100%', justifyContent: 'center', marginBottom: 20 }}
      >
        Full Review
      </Btn>

      {/* Skip */}
      <div style={{ textAlign: 'center', paddingBottom: 4 }}>
        <span
          onClick={handleSkip}
          style={{
            ...type.body,
            color: C.textLight,
            cursor: saving ? 'default' : 'pointer',
            opacity: saving ? 0.5 : 1,
            minHeight: 44,
            display: 'inline-flex',
            alignItems: 'center',
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          Just finish it
        </span>
      </div>
      </>}
    </Modal>
  );
};
