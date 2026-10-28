(() => {
  'use strict';

  const lists = new Map();
  const dirtyLists = new Set();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let queued = false;
  let scanNeeded = true;

  function cancelMotion(state) {
    for (const animation of state.animations.values()) animation.cancel();
    state.animations.clear();
  }

  // offsetTop is layout geometry, so an in-progress transform cannot become the
  // baseline for the next trade. The list is its cards' positioned container.
  function positions(list) {
    return new Map(Array.from(list.children)
      .filter(card => card.matches('.trade-ledger-card'))
      .map(card => [card, card.offsetTop]));
  }

  function animateCard(state, card, keyframes, delay = 0) {
    if (typeof card.animate !== 'function') return;
    const animation = card.animate(keyframes, {
      duration: 340,
      delay,
      easing: 'cubic-bezier(.22, 1, .36, 1)',
      fill: 'backwards'
    });
    state.animations.set(card, animation);
    animation.onfinish = animation.oncancel = () => {
      if (state.animations.get(card) === animation) state.animations.delete(card);
    };
  }

  function updateList(list, state) {
    const next = positions(list);
    const previous = state.positions;
    cancelMotion(state);
    state.positions = next;

    // Leave older entries still while the user reads them. Never change scrollTop.
    if (motion.matches || document.hidden || list.scrollTop > 2) return;
    let entered = 0;
    for (const [card, top] of next) {
      if (top >= list.clientHeight || top + card.offsetHeight <= 0) continue;
      if (!previous.has(card)) {
        animateCard(state, card, [
          { opacity: 0, transform: 'translateY(-10px)' },
          { opacity: 1, transform: 'translateY(0)' }
        ], Math.min(entered++ * 35, 105));
      } else {
        const distance = previous.get(card) - top;
        if (Math.abs(distance) > 1 && Math.abs(distance) <= list.clientHeight) {
          animateCard(state, card, [
            { transform: `translateY(${distance}px)` },
            { transform: 'translateY(0)' }
          ]);
        }
      }
    }
  }

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(entries => {
      for (const { target: list } of entries) {
        const state = lists.get(list);
        if (state && state.width !== list.clientWidth) {
          state.width = list.clientWidth;
          cancelMotion(state);
          state.positions = positions(list);
        }
      }
    }) : null;

  function decorate() {
    queued = false;
    for (const [list, state] of lists) {
      if (!list.isConnected) {
        cancelMotion(state);
        resizeObserver?.unobserve(list);
        lists.delete(list);
        dirtyLists.delete(list);
      }
    }
    if (scanNeeded) {
      scanNeeded = false;
      for (const list of document.querySelectorAll('.trade-ledger-list')) {
        if (lists.has(list)) continue;
        lists.set(list, { positions: new Map(), animations: new Map(), width: list.clientWidth });
        resizeObserver?.observe(list);
        dirtyLists.add(list);
      }
    }
    for (const list of dirtyLists) {
      const state = lists.get(list);
      if (state) updateList(list, state);
    }
    dirtyLists.clear();
  }

  function schedule() {
    if (!queued) {
      queued = true;
      requestAnimationFrame(decorate);
    }
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      const nodes = [...record.addedNodes, ...record.removedNodes];
      if (record.target.nodeType === 1 && record.target.matches('.trade-ledger-list') &&
          nodes.some(node => node.nodeType === 1 && node.matches('.trade-ledger-card'))) {
        dirtyLists.add(record.target);
      }
      if (nodes.some(node => node.nodeType === 1 && (
        node.matches('.dex-chart, .dex-chart-toolbar, .trade-ledger-list') ||
        node.querySelector('.dex-chart, .dex-chart-toolbar, .trade-ledger-list')
      ))) scanNeeded = true;
    }
    // Text updates and chart crosshairs do not replay card motion.
    if (scanNeeded || dirtyLists.size) schedule();
  });

  motion.addEventListener?.('change', () => {
    if (motion.matches) for (const state of lists.values()) cancelMotion(state);
  });

  function start() {
    observer.observe(document.getElementById('root') || document.body, { childList: true, subtree: true });
    decorate();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();