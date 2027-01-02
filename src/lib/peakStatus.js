// Peak status utilities — ported from prototype lines 86-107
import { C } from '../styles/theme.js';

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const daysBetween = (a, b) => {
  if (!a || !b) return null;
  return Math.floor((new Date(b) - new Date(a)) / 86400000);
};

export const daysSinceRoast = (roastDate, bean = {}) => {
  const { frozenAt, frozenDays = 0 } = bean;
  if (frozenAt) {
    // Frozen: count days from roast to freeze date, minus any prior frozen time
    const raw = daysBetween(roastDate, frozenAt);
    return raw === null ? null : raw - frozenDays;
  }
  // Not frozen: normal calculation minus total frozen days
  const raw = daysBetween(roastDate, today());
  return raw === null ? null : raw - frozenDays;
};

export const daysOpen = (openDate) => openDate ? daysBetween(openDate, today()) : null;

// Format ISO date (YYYY-MM-DD) as "Oct 24, 2026" for display
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatDate = (isoDate) => {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

export const effectivePeakEnd = (bean) => bean.shelfLifeOverride ?? bean.peakEnd;

export const parseShelfLifeDays = (str) => {
  if (!str) return null;
  const s = str.toLowerCase();
  const num = parseFloat(s);
  if (isNaN(num) || !isFinite(num) || num <= 0) return null;
  let days;
  if (/month/.test(s)) days = Math.round(num * 30);
  else if (/week/.test(s)) days = Math.round(num * 7);
  else if (/day/.test(s)) days = Math.round(num);
  else return null;
  return days > 0 && days <= 730 ? days : null;
};

export const lifePct = (bean) => {
  const days = daysSinceRoast(bean.roastDate, bean);
  const peak = effectivePeakEnd(bean);
  if (days === null || !peak) return 0;
  return Math.min(1, Math.max(0, days / peak));
};

export const getPeakStatus = (bean) => {
  const days = daysSinceRoast(bean.roastDate, bean);
  const peak = effectivePeakEnd(bean);
  const frozen = !!bean.frozenAt;
  if (days === null) return { label: "Unknown", phase: "unknown", color: C.textMuted, bg: C.borderLight };
  if (frozen) {
    return { label: `Frozen (${days}d)`, phase: "frozen", color: C.blue, bg: C.blueBg, days, frozen: true };
  }
  if (days < bean.degasMin) return { label: "Degassing", phase: "degassing", color: C.purple, bg: C.purpleBg, days };
  if (days < bean.peakStart) return { label: "Resting", phase: "resting", color: C.amber, bg: C.amberBg, days };
  if (days <= peak) {
    const pct = Math.round(((days - bean.peakStart) / Math.max(1, peak - bean.peakStart)) * 100);
    return { label: `In Peak (${pct}%)`, phase: "peak", color: C.green, bg: C.greenBg, days };
  }
  const over = days - peak;
  if (over <= 14) return { label: `Fading (+${over}d)`, phase: "fading", color: C.amber, bg: C.amberBg, days };
  if (over <= 30) return { label: `Past Peak (+${over}d)`, phase: "past", color: C.red, bg: C.redBg, days };
  return { label: `Stale (+${over}d)`, phase: "stale", color: C.red, bg: C.redBg, days };
};
