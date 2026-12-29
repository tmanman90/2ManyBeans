// TastingDetailCard — tap a journal cup to open this. An organized, animated review:
// the FlavorRadar draws in as the hero, then rating + one-word, then each flavor axis
// reveals in sequence with its descriptor, the free notes, and redesigned actions. A
// slide-up sheet (iOS curve), swipe-to-dismiss. Presentation only — no data writes here.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Share2, Pencil, Trash2, Sparkles } from 'lucide-react';
import { C, fonts, type, glass, shadows, radius, brewSize } from '../styles/theme';
import { m } from '../lib/motion';
import { useReducedMotion, useDragControls } from 'framer-motion';
import { StarRating } from './StarRating';
import { flightDetail } from '../lib/ruphus/tastingFlight';
import { SwipeDownHandle } from './SwipeDownHandle';
import { splitTastingNotes } from '../lib/tastingHero';
import { radarScores } from './TasteFingerprint';
import { FlavorRadar } from './FlavorRadar';
import { resolveTastingLaunchMethod } from '../lib/ruphus/launch.js';
import { describeCupContext } from '../lib/brewContext.js';

const IOS = 'cubic-bezier(0.32, 0.72, 0, 1)';
// The organized flavor rows — one descriptor per line (no wall of text).
const DETAIL_AXES = [
  ['aroma', 'Aroma'], ['firstSip', 'First sip'], ['acidity', 'Acidity'],
  ['sweetness', 'Sweetness'], ['body', 'Body'], ['finish', 'Finish'], ['changeTomorrow', 'Next brew'],
];

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + 'T12:00:00');
  return isNaN(d) ? iso : d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function ActionBtn({ icon, label, danger, onClick }) {
  return (
    <m.button
      onClick={onClick}
      whileTap={{ scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 600, damping: 28 }}
      style={{
        flex: `1 0 ${brewSize(64)}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
        padding: '11px 6px', background: C.bgDeep, border: `1px solid ${C.hairline}`, borderRadius: radius.md,
        cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
        color: danger ? C.redText : C.textMuted, fontFamily: fonts.body, fontWeight: 700, fontSize: brewSize(11), letterSpacing: '0.03em',
      }}
    >
      <span style={{ display: 'inline-flex', color: danger ? C.redText : C.text }}>{icon}</span>
      {label}
    </m.button>
  );
}

export function TastingDetailCard({ tasting, bean, onClose, onShare, onEdit, onDelete, onOpenRuphus, onOpenBrew, z = 1200 }) {
  const reduce = useReducedMotion();
  const dragControls = useDragControls();
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const close = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    setTimeout(() => { setMounted(false); setClosing(false); closingRef.current = false; onClose?.(); }, 240);
  };

  useEffect(() => {
    if (!tasting) { setMounted(false); setClosing(false); closingRef.current = false; return; }
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, [tasting]);

  useEffect(() => {
    if (!tasting) return;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasting]);

  if (!tasting) return null;

  const brewSessionId = tasting.brewSessionId || tasting.cupContext?.brewSessionId;
  const visible = mounted && !closing;
  const rows = DETAIL_AXES.filter(([k]) => tasting[k] && String(tasting[k]).trim());
  // The named flavors + the user's own-words reflection are stored together in `notes`; split them
  // so flavors show as their own element and "Your notes" is the reflection, not the auto line.
  const { flavors: flavorStr, reflection } = tasting.flight
    ? { reflection: tasting.notes?.trim() } : splitTastingNotes(tasting.notes);
  const flavorList = flavorStr ? flavorStr.split(',').map(s => s.trim()).filter(Boolean) : [];
  const openRuphusFromTasting = () => {
    if (!onOpenRuphus || !bean?.id) return;
    const recordedMethod = resolveTastingLaunchMethod(tasting);
    if (brewSessionId) {
      onOpenRuphus({
        surface: 'brew_summary', coffeeRef: bean.id,
        launchItem: { kind: 'brew', ref: brewSessionId, ...(recordedMethod ? { method: recordedMethod } : {}) },
      });
      onClose?.();
      return;
    }
    onOpenRuphus({
      coffeeRef: bean.id,
      surface: 'tasting_card',
      ...(tasting.id ? { launchItem: { kind: 'tasting', ref: tasting.id, ...(recordedMethod ? { method: recordedMethod } : {}) } } : {}),
    }, reflection || tasting.notes || 'This was my last cup. What should I change for the next brew?');
    onClose?.();
  };
  const reveal = (i) => reduce ? {} : {
    initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 },
    transition: { delay: 0.15 + i * 0.05, duration: 0.28, ease: [0.16, 1, 0.3, 1] },
  };

  return createPortal(
    <div
      onClick={close}
      style={{
        position: 'fixed', inset: 0, zIndex: z, background: glass.scrim,
        WebkitBackdropFilter: 'blur(3px)', backdropFilter: 'blur(3px)',
        opacity: visible ? 1 : 0, transition: reduce ? 'opacity 0.01ms' : 'opacity 220ms ease',
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      }}
    >
      <m.div
        role="dialog" aria-modal="true" aria-label={`${bean?.name || 'Tasting'} review`}
        onClick={e => e.stopPropagation()}
        drag="y" dragListener={false} dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0, bottom: 0.6 }}
        onDragEnd={(e, info) => { if (info.offset.y > 110 || info.velocity.y > 600) close(); }}
        initial={{ y: '100%' }}
        animate={{ y: visible ? 0 : '100%' }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 340, damping: 36 }}
        style={{
          width: '100%', maxWidth: 520, maxHeight: '92dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
          background: C.bg, borderRadius: `${radius.xl}px ${radius.xl}px 0 0`, border: `1px solid ${glass.chromeBorder}`,
          boxShadow: shadows.modal, touchAction: 'pan-y',
          paddingBottom: 'max(20px, env(safe-area-inset-bottom, 0px))',
        }}
      >
        {/* Drag the handle to dismiss. All review content scrolls on smaller phones. */}
        <div onPointerDown={(e) => dragControls.start(e)} style={{ flexShrink: 0, touchAction: 'none', cursor: 'grab' }}>
          <SwipeDownHandle onClose={close} />
        </div>
        <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch' }}>
          <div style={{ padding: '4px 22px 0', textAlign: 'center' }}>
            <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted }}>{bean?.roaster || 'Tasting'}</div>
            <div style={{ ...type.h1, fontSize: brewSize(type.h1.fontSize), overflowWrap: "anywhere", color: C.text, marginTop: 3 }}>{bean?.name || 'Tasting'}</div>
            <div style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{formatDate(tasting.date)}</div>
            {tasting.flight ? <div style={{ ...type.body, color: C.accentText, marginTop: 5 }}>{flightDetail(tasting)}</div> :
              tasting.cupContext && <div style={{ ...type.caption, fontSize: brewSize(11), color: C.textMuted, marginTop: 5 }}>{describeCupContext(tasting.cupContext).join(' · ')}</div>}
          </div>
          {radarScores(tasting) && <div style={{ padding: '10px 16px 4px' }}>
            <FlavorRadar tasting={tasting} size={252} />
          </div>}
          {/* rating + one-word headline */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '10px 22px 6px' }}>
            {tasting.rating ? <StarRating value={tasting.rating} size={24} /> : null}
            {tasting.oneWord && (
              <div style={{ fontFamily: fonts.heading, fontStyle: 'italic', fontSize: brewSize(26), fontWeight: 600, color: C.accentDark, lineHeight: 1.1, textAlign: 'center', letterSpacing: '-0.01em' }}>
                “{tasting.oneWord}”
              </div>
            )}
          </div>

          {/* organized flavor rows */}
          {rows.length > 0 && (
            <div style={{ padding: '12px 20px 4px' }}>
              <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, marginBottom: 8 }}>Flavor notes</div>
              <div>
                {rows.map(([k, label], i) => (
                  <m.div key={k} {...reveal(i)} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'baseline', padding: '11px 0', borderBottom: i < rows.length - 1 ? `1px solid ${C.hairline}` : 'none' }}>
                    <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, width: brewSize(88), flexShrink: 0 }}>{label}</div>
                    <div style={{ ...type.body, fontSize: brewSize(14), color: C.text, flex: `1 1 ${brewSize(135)}`, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.45 }}>{tasting[k]}</div>
                  </m.div>
                ))}
              </div>
            </div>
          )}

          {/* flavors — their own element (chips) */}
          {flavorList.length > 0 && (
            <div style={{ padding: '12px 20px 4px' }}>
              <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, marginBottom: 8 }}>Flavors</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
                {flavorList.map(f => (
                  <span key={f} style={{ background: C.accentSoft, color: C.accentDark, borderRadius: radius.pill, padding: '6px 12px', fontFamily: fonts.body, fontWeight: 700, fontSize: 12.5, textTransform: 'capitalize' }}>{f}</span>
                ))}
              </div>
            </div>
          )}

          {/* your notes — the user's own-words reflection */}
          {reflection && (
            <div style={{ padding: '12px 20px 4px' }}>
              <div style={{ ...type.label, fontSize: brewSize(12), color: C.textMuted, marginBottom: 8 }}>Your notes</div>
              <div style={{ fontFamily: fonts.heading, fontStyle: 'italic', fontSize: brewSize(16), color: C.text, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere', background: C.cream, border: `1px solid ${C.borderLight}`, borderRadius: radius.md, padding: '14px 16px' }}>
                “{reflection}”
              </div>
            </div>
          )}

          {onOpenBrew && brewSessionId && bean?.id && <div style={{ padding: '12px 20px 0' }}>
            <button type="button" onClick={() => onOpenBrew(bean.id, brewSessionId)}
              style={{ width: '100%', minHeight: 46, background: C.card, border: '1px solid ' + C.border,
                color: C.accentDark, borderRadius: radius.md, font: '600 ' + brewSize(16) + ' ' + fonts.body, cursor: 'pointer' }}>
              View brew
            </button>
          </div>}

          {/* actions */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '16px 20px 8px' }}>
            {onOpenRuphus && bean?.id && <ActionBtn icon={<Sparkles size={17} />} label="Ask Ruphus" onClick={openRuphusFromTasting} />}
            {onShare && <ActionBtn icon={<Share2 size={17} />} label="Share" onClick={() => onShare(tasting)} />}
            {onEdit && <ActionBtn icon={<Pencil size={17} />} label="Edit" onClick={() => { onClose?.(); onEdit(tasting); }} />}
            {onDelete && <ActionBtn icon={<Trash2 size={17} />} label="Delete" danger onClick={() => onDelete(tasting)} />}
          </div>
        </div>
      </m.div>
    </div>,
    document.body
  );
}
