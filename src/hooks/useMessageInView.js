// Keeps a message in view inside a long sheet. When the message appears and part
// of it is outside the scrolling area, the sheet scrolls just far enough to show it.
//
//   const errorRef = useMessageInView(error);
//   {error && <div ref={errorRef} role="alert">{error}</div>}
import { useEffect, useRef } from 'react';

const GAP = 12;

function scrollParent(element) {
  let parent = element.parentElement;
  while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
  return parent;
}

export function useMessageInView(message) {
  const ref = useRef(null);
  useEffect(() => {
    const scroller = message && ref.current && scrollParent(ref.current);
    if (!scroller) return;
    const box = ref.current.getBoundingClientRect();
    const area = scroller.getBoundingClientRect();
    const above = box.top - GAP - area.top;
    const below = box.bottom + GAP - area.bottom;
    if (above < 0) scroller.scrollBy({ top: above, behavior: 'smooth' });
    else if (below > 0) scroller.scrollBy({ top: below, behavior: 'smooth' });
  }, [message]);
  return ref;
}
