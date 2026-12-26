// Keeps a message in view inside a long sheet. When the message appears and part
// of it is outside the scrolling area, the sheet scrolls just far enough to show it.
//
// A failure that can repeat with the same words also passes a count of failures,
// so each one is shown again.
//
//   const errorRef = useMessageInView(error, failureCount);
//   {error && <div ref={errorRef} role="alert">{error}</div>}
import { useEffect, useRef } from 'react';

const GAP = 12;

function scrollParent(element) {
  let parent = element.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return parent;
}

export function useMessageInView(message, count = 0) {
  const ref = useRef(null);
  useEffect(() => {
    const scroller = message && ref.current && scrollParent(ref.current);
    if (!scroller) return;
    const box = ref.current.getBoundingClientRect();
    const area = scroller.getBoundingClientRect();
    const above = box.top - GAP - area.top;
    const below = box.bottom + GAP - area.bottom;
    const move = above < 0 ? above : Math.max(below, 0);
    // Stay within the content: iOS keeps a scroll that asks for less than 0.
    const end = scroller.scrollHeight - scroller.clientHeight;
    const top = Math.min(Math.max(scroller.scrollTop + move, 0), end);
    if (move) scroller.scrollTo({ top, behavior: 'smooth' });
  }, [message, count]);
  return ref;
}
