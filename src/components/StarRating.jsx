// Interactive 5-bean rating widget — coffee bean icons
import { useState } from 'react';
import { m, spring } from '../lib/motion';
import { useReducedMotion } from 'framer-motion';
import { haptic } from '../lib/haptics';
import { C, fonts } from '../styles/theme';

// Refined coffee bean SVG — crisp filled/unfilled states using design tokens
const CoffeeBean = ({ filled, size, interactive }) => {
  const fillColor = filled ? C.accent : 'none';
  const strokeColor = filled ? C.accentDark : interactive ? C.textMuted : C.textLight;

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ display: 'block' }}>
      {/* Plump bean body — upright oval, slightly tilted for organic feel */}
      <ellipse
        cx="12" cy="12" rx="7.5" ry="10"
        transform="rotate(-15 12 12)"
        fill={fillColor}
        stroke={strokeColor}
        strokeWidth={filled ? 1.2 : 1.4}
        style={{ transition: `fill ${0.12}s, stroke ${0.12}s` }}
      />
      {/* Wavy center crease */}
      <path
        d="M12 3.5C10.5 7 10.2 10 11 12.5C11.8 15 11 18 12 21"
        stroke={strokeColor}
        strokeWidth={filled ? 1.1 : 1.0}
        strokeLinecap="round"
        fill="none"
        style={{ transition: `stroke ${0.12}s` }}
      />
    </svg>
  );
};

export const StarRating = ({ value, onChange, size = 22 }) => {
  const [hover, setHover] = useState(0);
  const reduced = useReducedMotion();
  const Item = onChange ? m.button : m.span;
  return (
    <div role={onChange ? 'group' : 'img'} aria-label={onChange ? 'Rating' : value ? value + ' out of 5' : 'Unrated'}
      style={{ display: 'flex', gap: onChange ? 'clamp(0px, calc(10vw - 32px), 4px)' : 4 }}>
      {[1, 2, 3, 4, 5].map(n => {
        const isFilled = n <= (hover || value);
        const isInteractive = !!onChange;
        return (
          <Item
            key={n}
            {...(isInteractive ? { type: 'button', 'aria-label': n + ' out of 5', 'aria-pressed': n === value } : {})}
            onClick={() => { if (onChange) { haptic.selection(); onChange(value === n ? 0 : n); } }}
            onPointerEnter={e => isInteractive && e.pointerType === 'mouse' && setHover(n)}
            onPointerLeave={() => setHover(0)}
            // Spring pop on selection; subtle press scale for interactivity
            whileTap={isInteractive && !reduced ? { scale: 0.82 } : undefined}
            animate={isFilled && isInteractive && !reduced ? { scale: [1, 1.18, 1] } : { scale: 1 }}
            transition={spring.bouncy}
            style={{
              padding: 0, border: 0, background: 'transparent',
              cursor: isInteractive ? 'pointer' : 'default',
              lineHeight: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              // 44px minimum tap target on iOS
              minWidth: isInteractive ? 44 : undefined,
              minHeight: isInteractive ? 44 : undefined,
              WebkitTapHighlightColor: 'transparent',
              touchAction: 'manipulation',
            }}
          >
            <span style={{ position: 'relative' }}>
              <CoffeeBean filled={isFilled} size={size} interactive={isInteractive} />
              {!hover && value === n - 0.5 && <span style={{ position: 'absolute', inset: 0, clipPath: 'inset(0 50% 0 0)' }}>
                <CoffeeBean filled size={size} />
              </span>}
            </span>
          </Item>
        );
      })}
    </div>
  );
};

// Keep the whole bean an easy tap. Half steps have their own targets so
// they work with VoiceOver and don't depend on the exact touch location.
export function RatingPicker({ value = 0, onChange }) {
  const adjustment = {
    minWidth: 46, minHeight: 44, padding: '0 8px', border: 0, borderRadius: 14,
    background: C.bgDeep, color: C.accentDark, fontFamily: fonts.body,
    fontWeight: 700, fontSize: 17, cursor: 'pointer', touchAction: 'manipulation',
  };
  return <div style={{ display: 'grid', justifyItems: 'center', gap: 8, fontFamily: fonts.body }}>
    <StarRating value={value} onChange={onChange} size={32} />
    {value > 0 ? <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button type="button" aria-label="Subtract half a bean" disabled={value <= 1}
        style={{ ...adjustment, opacity: value <= 1 ? 0.4 : 1 }} onClick={() => onChange(value - 0.5)}>−½</button>
      <strong aria-live="polite" style={{ color: C.text, fontSize: 17, minWidth: 74, textAlign: 'center' }}>{value} / 5</strong>
      <button type="button" aria-label="Add half a bean" disabled={value >= 5}
        style={{ ...adjustment, opacity: value >= 5 ? 0.4 : 1 }} onClick={() => onChange(value + 0.5)}>+½</button>
    </div> : <span style={{ color: C.textMuted, lineHeight: '44px', fontSize: 14 }}>Tap a bean to rate</span>}
  </div>;
}
