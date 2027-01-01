// Brew summary with a scale (mockup 06): water vs target, real ratio, bloom,
// flow, the pour curve against the targets and the last brew of this bean,
// and each pour's target vs poured vs time reached.

import { useEffect } from 'react';
import { BrewActions } from '../BrewActions';
import { C, fonts, radius, brewSize } from '../../styles/theme';
import { haptic } from '../../lib/haptics';
import { formatMMSS } from '../../hooks/useBrewTimer';
import { formatCompletedTime } from '../../lib/brewTimingMemory';
import { reviewScale } from '../../lib/scale/pourReview';

const W = 320;
const H = 134;
const PAD = { left: 33, right: 17, top: 8, bottom: 21 };

export function PourChart({ summary, lastCurve }) {
  const curve = summary.curve;
  const seconds = Math.max(60, curve.length - 1, lastCurve ? lastCurve.length - 1 : 0);
  const topG = Math.max(...curve, ...summary.perStep.map((step) => step.targetG || 0), ...(lastCurve || [0]));
  const maxG = Math.ceil((topG * 1.08) / 50) * 50 || 50;
  const x = (second) => PAD.left + (second / seconds) * (W - PAD.left - PAD.right);
  const y = (grams) => H - PAD.bottom - (grams / maxG) * (H - PAD.top - PAD.bottom);
  const line = (values) => values.map((grams, second) => `${second ? 'L' : 'M'}${x(second).toFixed(1)},${y(grams).toFixed(1)}`).join(' ');
  // Targets as steps: each target applies from the second its pour was due.
  const targetPath = summary.perStep.reduce((path, step, index) => {
    if (!Number.isFinite(step.targetG)) return path;
    const from = step.dueSec ?? 0;
    const prev = index === 0 ? 0 : summary.perStep[index - 1].targetG;
    return `${path} L${x(from).toFixed(1)},${y(prev).toFixed(1)} L${x(from).toFixed(1)},${y(step.targetG).toFixed(1)}`;
  }, `M${x(0)},${y(0)}`) + ` L${x(seconds)},${y(summary.perStep.at(-1)?.targetG || 0)}`;
  // Keep the raw line, but don't draw a pour for a verified one-sample spike.
  const flows = curve.map((grams, second) => second && second !== summary.briefPeakAtSec
    ? Math.max(0, grams - curve[second - 1]) : 0);
  const maxFlow = Math.max(8, ...flows);
  const gridG = [...new Set([0, maxG / 3, (2 * maxG) / 3].map(value => Math.round(value / 50) * 50))];
  const tickEvery = Math.max(60, Math.ceil(seconds / 240) * 60);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Pour curve">
      {gridG.map((grams) => (
        <g key={grams}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(grams)} y2={y(grams)} stroke={C.hairline} />
          <text x={PAD.left - 5} y={y(grams) + 3} textAnchor="end" fontSize="11.5" fill={C.textMuted} fontFamily={fonts.body}>{grams}</text>
        </g>
      ))}
      {Array.from({ length: Math.floor(seconds / tickEvery) + 1 }, (_, index) => index * tickEvery).map((second) => (
        <text key={second} x={x(second)} y={H - 6} textAnchor="middle" fontSize="11.5" fill={C.textMuted} fontFamily={fonts.body}>{formatMMSS(second * 1000)}</text>
      ))}
      {flows.map((gps, second) => gps > 0.3 && (
        <rect key={second} x={x(second) - 1} width={2} y={H - PAD.bottom - (gps / maxFlow) * 40} height={(gps / maxFlow) * 40} fill={C.green} opacity={0.6} />
      ))}
      <path d={targetPath} fill="none" stroke={C.textMuted} strokeWidth="1.2" strokeDasharray="3 3" />
      {lastCurve && <path d={line(lastCurve)} fill="none" stroke={C.textMuted} strokeWidth="1.2" strokeDasharray="1.5 2.5" />}
      <path d={line(curve)} fill="none" stroke={C.accent} strokeWidth="2.2" strokeLinejoin="round" />
    </svg>
  );
}

function Stat({ value, label, detail, detailColor = C.greenText }) {
  return (
    <div style={{ background: C.card, border: `1px solid ${C.hairline}`, borderRadius: 14, padding: '9px 4px', textAlign: 'center', minWidth: 0, flex: `1 1 ${brewSize(72)}` }}>
      <div style={{ fontFamily: fonts.heading, fontSize: brewSize(19), fontWeight: 600, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em', color: C.text }}>{value}</div>
      <div style={{ fontSize: brewSize(10), fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.textMuted, marginTop: 2 }}>{label}</div>
      {detail && <div style={{ fontSize: brewSize(11), fontWeight: 700, color: detailColor, marginTop: 1 }}>{detail}</div>}
    </div>
  );
}

export function ScaleSummary({ summary: recorded, lift, lastCurve, totalElapsedMs, brewer, doseGrams, grind, saveState, onRetrySave, onStartTasting, onChat, onDone }) {
  const summary = reviewScale(recorded, doseGrams);
  useEffect(() => {
    haptic.success().catch(() => {});
  }, []);
  const finalTarget = summary.perStep.at(-1)?.targetG;
  const waterDelta = Number.isFinite(finalTarget) && Number.isFinite(summary.finalWaterG) ? Math.round(summary.finalWaterG - finalTarget) : null;
  const bloomPour = summary.perStep[0]?.reachedAtSec;
  const eyebrow = saveState === 'saved' ? 'Brew saved' : saveState === 'saving' ? 'Saving brew' : saveState === 'failed' ? 'Save unconfirmed' : 'Brew complete';
  return (
    <div style={{
      position: 'absolute', inset: 0, zIndex: 2, background: C.bg, overflowY: 'auto', fontFamily: fonts.body,
      padding: '8px 20px calc(20px + env(safe-area-inset-bottom, 0px))', display: 'flex', flexDirection: 'column',
    }}>
      <div style={{ fontSize: brewSize(12), fontWeight: 800, letterSpacing: '0.10em', textTransform: 'uppercase', color: saveState === 'failed' ? C.redText : C.greenText, textAlign: 'center', marginTop: 6 }}>{eyebrow}</div>
      <h1 style={{ fontFamily: fonts.heading, fontSize: brewSize(30), fontWeight: 600, textAlign: 'center', letterSpacing: '-0.02em', margin: '4px 0 0', color: C.text }}>{formatCompletedTime(totalElapsedMs)} brew</h1>
      <div style={{ textAlign: 'center', color: C.textMuted, fontSize: brewSize(14), fontWeight: 600, marginTop: 2 }}>
        {brewer}
        {grind && <span style={{ whiteSpace: 'nowrap' }}> · {grind.basis === 'reported' ? 'Grind used ' : 'Recipe grind '}{grind.setting}</span>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', flexShrink: 0, gap: 6, marginTop: 14 }}>
        <Stat
          value={summary.finalWaterG == null ? '--' : (summary.peakWaterG ? summary.finalWaterG : Math.round(summary.finalWaterG)) + ' g'}
          label={summary.peakWaterG && summary.finalWaterG != null ? 'Settled' : 'Water'}
          detail={waterDelta == null ? null : waterDelta === 0 ? 'On target' : `${waterDelta >= 0 ? '+' : ''}${waterDelta} g`}
          detailColor={waterDelta != null && Math.abs(waterDelta) > 5 ? C.accentDark : C.greenText}
        />
        <Stat value={summary.ratio ? `1:${summary.ratio}` : '--'} label="Ratio" detail={Number.isFinite(doseGrams) ? `${doseGrams} g dose` : null} detailColor={C.textMuted} />
        <Stat value={Number.isFinite(summary.bloomSec) ? formatMMSS(summary.bloomSec * 1000) : '--'} label="Bloom" detail={Number.isFinite(bloomPour) ? `alert ${formatMMSS(bloomPour * 1000)}` : null} detailColor={C.textMuted} />
        <Stat value={summary.peakFlowGps?.toFixed(1) ?? '--'} label="Peak g/s" detail={Number.isFinite(summary.avgFlowGps) ? `avg ${summary.avgFlowGps.toFixed(1)}` : null} detailColor={C.textMuted} />
      </div>

      <PourBreakdown summary={summary} lastCurve={lastCurve} lift={lift} />

      {saveState === 'failed' && (
        <button type="button" onClick={onRetrySave} style={{ alignSelf: 'center', minHeight: 44, marginTop: 12, padding: '9px 14px', borderRadius: radius.pill, border: `1px solid ${C.red}55`, background: C.redBg, color: C.redText, fontWeight: 700, cursor: 'pointer' }}>Try Again</button>
      )}
      {saveState === 'ephemeral' && <div style={{ fontSize: brewSize(11), fontWeight: 600, color: C.textMuted, textAlign: 'center', marginTop: 10 }}>Not saved for this quick recipe</div>}

      <div style={{ marginTop: 'auto', paddingTop: 18, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <BrewActions saving={saveState === 'saving' || !saveState} onChat={onChat} onStartTasting={onStartTasting} onDone={onDone} />
      </div>
    </div>
  );
}

export function PourBreakdown({ summary, lastCurve, lift }) {
  const cell = { padding: '6px 4px', borderTop: `1px solid ${C.hairline}`, textAlign: 'right', fontWeight: 700 };
  const measuredLabel = summary.peakWaterG && summary.perStep.every(step => step.settledG != null) ? 'Settled' : 'Poured';
  return (
    <>
      <div style={{ background: C.card, border: `1px solid ${C.hairline}`, borderRadius: 18, padding: '12px 12px 8px', marginTop: 8 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: brewSize(11), fontWeight: 700, color: C.textMuted, marginBottom: 4 }}>
          <span><i style={{ display: 'inline-block', width: 14, borderTop: `2.5px solid ${C.accent}`, verticalAlign: 'middle', marginRight: 4 }} />{summary.peakWaterG ? 'Scale' : 'Poured'}</span>
          <span><i style={{ display: 'inline-block', width: 14, borderTop: `2px dashed ${C.textMuted}`, verticalAlign: 'middle', marginRight: 4 }} />Targets</span>
          <span><i style={{ display: 'inline-block', width: 14, borderTop: `6px solid ${C.green}`, verticalAlign: 'middle', marginRight: 4 }} />Flow</span>
          {lastCurve && <span style={{ marginLeft: 'auto' }}>vs last brew · dotted</span>}
        </div>
        <PourChart summary={summary} lastCurve={lastCurve} />
      </div>

      <div className="brew-pours" style={{ overflowX: 'auto', flexShrink: 0, fontSize: brewSize(13) }}>
        <table aria-label="Pour targets and measurements" style={{ width: '100%', borderCollapse: 'collapse', whiteSpace: 'nowrap', marginTop: 10, fontSize: 'inherit', fontVariantNumeric: 'tabular-nums', color: C.text }}>
          <thead>
            <tr>
              {['Pour', 'Target', measuredLabel, 'Reached'].map((head, index) => (
                <th key={head} scope="col" style={{ fontSize: brewSize(11), fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: C.textMuted, textAlign: index ? 'right' : 'left', padding: '0 4px 4px' }}>{head}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.perStep.map((step, index) => {
              const water = summary.peakWaterG ? step.settledG ?? step.actualG : step.actualG;
              const measured = Number.isFinite(water);
              const off = measured && Math.abs(water - (step.targetG ?? 0)) > 5;
              return (
                <tr key={index}>
                  <th scope="row" style={{ ...cell, textAlign: 'left' }}>{index === 0 ? 'Bloom' : `Pour ${index + 1}`}</th>
                  <td data-label="Target" style={cell}>{step.targetG}</td>
                  <td data-label={measuredLabel} style={{ ...cell, color: !measured ? C.textMuted : off ? C.accentDark : C.greenText }}>{measured ? (summary.peakWaterG ? water : Math.round(water)) : '--'}</td>
                  <td data-label="Reached" style={cell}>{Number.isFinite(step.reachedAtSec) ? formatMMSS(step.reachedAtSec * 1000) : '--'}</td>
                </tr>
              );
            })}
            {lift && <tr className="brew-lift">
              <th scope="row" style={{ ...cell, textAlign: 'left' }}>Lifted</th>
              <td colSpan={2} style={{ ...cell, textAlign: 'center', fontWeight: 500, color: C.textMuted, whiteSpace: 'normal' }}>
                {lift.afterTargetSec != null && `${lift.afterTargetSec}s after ${lift.targetG} g alert`}
              </td>
              <td style={{ ...cell, color: C.accentDark }}>{formatMMSS(lift.atSec * 1000)}</td>
            </tr>}
          </tbody>
        </table>
        {summary.peakWaterG && <div style={{ padding: '3px 4px', fontSize: brewSize(12), color: C.textMuted }}>
          {summary.briefPeakAtSec != null ? 'The scale briefly read ' : 'The scale peaked at '}{summary.peakWaterG} g.{' '}
          {summary.finalWaterG == null ? 'The readings don’t confirm the final weight.' : 'We used the steady weight of ' + summary.finalWaterG + ' g.'}
        </div>}
      </div>
    </>
  );
}
