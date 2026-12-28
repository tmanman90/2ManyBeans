// useBeanDetail — shared detail-card + hero-morph state for any tab that opens the
// flip BeanDetailCard. Owns the selected bean and the originating bag rect (captured
// on tap) that the card flies the bag from. Each tab renders <BeanDetailCard
// bean={detailBean} originRect={morphRect} onClose={closeDetail} …/> with its own
// action handlers. Tabs are conditionally mounted (App.jsx), so only the active tab's
// card exists — no double host.
import { useState, useCallback, useEffect, useRef } from 'react';
import { currentBeanForControl } from '../lib/ruphus/appActions';

// Reuse each tab's existing editors, access checks and save path. Consume
// once even when a profile refresh renders the tab again mid-transition.
export function useBeanLaunch(launch, beans, { openDetail, setEditBean, aiden, openEspresso, openQuickRecipe, preferences }) {
  const handled = useRef(null);
  useEffect(() => {
    if (!launch || launch === handled.current) return;
    handled.current = launch;
    const { card, done } = launch;
    if (card.kind === 'quick_recipe' && openQuickRecipe) { openQuickRecipe(); done(); return; }
    const bean = currentBeanForControl(card, beans, preferences);
    if (!bean) { done('This coffee has changed. Open it again.'); return; }
    if (card.kind === 'edit_bean') setEditBean(bean);
    else if (card.kind === 'open_recipe' && card.slot === 'aiden' && aiden) {
      if (!aiden.openSavedAiden(bean)) { done('This profile is out of date. Open the coffee to refresh it.'); return; }
    }
    else if (card.kind === 'open_recipe' && card.slot === 'espresso' && openEspresso) openEspresso(bean);
    else openDetail(bean);
    done();
  }, [launch, beans, openDetail, setEditBean, aiden, openEspresso, openQuickRecipe, preferences]);
}

export function useBeanDetail() {
  const [detailBean, setDetailBean] = useState(null);
  const [morphRect, setMorphRect] = useState(null);
  const openDetail = useCallback((bean, rect) => { setMorphRect(rect || null); setDetailBean(bean); }, []);
  const closeDetail = useCallback(() => setDetailBean(null), []);
  return { detailBean, morphRect, openDetail, closeDetail };
}
