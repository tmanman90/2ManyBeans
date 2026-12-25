import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { C, radius, shadows, type as typeScale } from '../../styles/theme';
import { useTemperature } from '../../hooks/useTemperature.js';
import { holdBackScan } from '../../lib/streamChat';
import { stripMarkdown } from '../../lib/textFormat';

export const StreamingBubble = forwardRef(function StreamingBubble({ onFlush }, ref) {
  const { text } = useTemperature();
  const textRef = useRef('');
  const rafRef = useRef(0);
  const revealedRef = useRef(0);
  const flushRef = useRef(null);
  const [display, setDisplay] = useState('');

  // The rAF chain below outlives the render that scheduled it, so it must not
  // close over `onFlush` directly -- a mid-stream prop change would leave the
  // running chain calling the old callback for the rest of the message. Read
  // it through a ref instead so the next frame picks up the current one.
  const onFlushRef = useRef(onFlush);
  useEffect(() => { onFlushRef.current = onFlush; }, [onFlush]);

  // Anthropic streams in bursty multi-word chunks; rendering them raw reads
  // as lag-then-lump. Smooth the reveal: each frame advances a character
  // cursor toward the safe (hold-back-scanned) target at a rate proportional
  // to the backlog, so text flows steadily and catches up when behind.
  const flush = useCallback(() => {
    rafRef.current = 0;
    const safe = stripMarkdown(holdBackScan(textRef.current).display);
    const backlog = safe.length - revealedRef.current;
    if (backlog > 0) {
      const step = Math.max(2, Math.ceil(backlog / 12));
      revealedRef.current = Math.min(safe.length, revealedRef.current + step);
    } else {
      // Hold-back can shrink the safe target (a marker opened) — never
      // display beyond it.
      revealedRef.current = safe.length;
    }
    setDisplay(safe.slice(0, revealedRef.current));
    onFlushRef.current?.();
    if (revealedRef.current < safe.length) {
      // Re-enter through the ref rather than naming `flush` inside its own
      // initializer. `flush` is stable (no deps), so the ref always points at
      // this same instance; it is assigned on mount, well before `append()`
      // can start a chain.
      rafRef.current = requestAnimationFrame(() => flushRef.current?.());
    }
  }, []);

  useEffect(() => { flushRef.current = flush; }, [flush]);

  const schedule = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(flush);
  }, [flush]);

  useImperativeHandle(ref, () => ({
    append(delta) {
      textRef.current += delta || '';
      schedule();
    },
    getText() {
      return textRef.current;
    },
  }), [schedule]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  return (
    <div
      className="chat-bubble-in"
      data-streaming-bubble="true"
      aria-hidden="true"
      style={{ display: 'flex', alignItems: 'flex-end', gap: 8, justifyContent: 'flex-start' }}
    >
      <img
        src="/images/ruphus-avatar.png"
        alt="Professor Ruphus"
        style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover', objectPosition: 'center top', border: `1px solid ${C.borderLight}`, flexShrink: 0, alignSelf: 'flex-start', marginTop: 2 }}
      />
      <div
        className="chat-streaming-text"
        style={{
          maxWidth: '82%',
          background: C.cream,
          color: C.text,
          borderRadius: `${radius.lg}px ${radius.lg}px ${radius.lg}px ${radius.sm}px`,
          padding: '12px 16px',
          ...typeScale.bodyL,
          border: `1px solid ${C.hairline}`,
          boxShadow: shadows.e1,
          whiteSpace: 'pre-wrap',
          lineHeight: 1.55,
          '--chat-caret-color': C.accent,
        }}
      >
        {text(display)}
      </div>
    </div>
  );
});
