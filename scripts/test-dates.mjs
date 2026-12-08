// Local-calendar YYYY-MM-DD for N days before today, matching how
// src/lib/peakStatus.js counts days off roast. Counts calendar days, not
// 24-hour blocks: across a clock change, N x 24 hours before a late-evening
// run lands on the wrong date.
export function localDaysAgo(days) {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
