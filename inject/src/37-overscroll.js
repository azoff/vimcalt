/* 37-overscroll: elastic overscroll for inner scrollers.
 *
 * Android's stretch overscroll belongs to the WebView's root scroller; Vimcal's page never scrolls
 * at the root (every list is its own overflow container, and layout.css L3 switches the page
 * frame's overscroll off), so nothing stretches natively. This module gives every vertical
 * scroller a rubber band: while a finger pulls it past its top or bottom the scroller is moved
 * with the independent CSS `translate` property (compositor only, does not disturb any
 * `transform` Vimcal sets), with resistance, and it springs back on release (CSS transition, L17).
 * A scroller that paints its own background is a panel (the side menu is its own scroller): moving
 * it would lift the whole panel off the screen, so its contents move inside it instead, minus any
 * sticky or fixed children (e.g. the side menu's pinned footer), which stay put.
 *
 * All listeners are passive and nothing is cancelled. A touch takes part only once it has locked
 * vertical by the same rule 36-gestures uses for horizontal, so sideways swipes and long-press
 * drags (Vimcal's create / move / resize) are never touched.
 *
 * VAU.rubber holds the pure math (tested in inject/test/cases.js). */
VAU.rubber = (function () {
  const DEFAULTS = {
    resistance: 0.55, // 0..1, share of the finger's travel followed at the start of the pull
    maxFrac: 0.5, // the band never stretches further than this share of the scroller's height
    maxPx: 220, // ... nor further than this
  };

  /** How far a scroller of height `dim` moves for a pull of `over` px past its end (same sign). */
  function offset(over, dim, cfg) {
    const c = cfg || DEFAULTS;
    const d = Math.min(Math.max(dim, 1) * c.maxFrac, c.maxPx);
    const x = Math.abs(over);
    if (!x || !isFinite(x)) return 0;
    const y = (1 - 1 / ((x * c.resistance) / d + 1)) * d;
    return over < 0 ? -y : y;
  }

  /** Ends a scroller is resting at: {top, bottom}. A scroller that cannot scroll is at both. */
  function ends(scrollTop, scrollHeight, clientHeight) {
    return { top: scrollTop <= 0, bottom: scrollTop + clientHeight >= scrollHeight - 1 };
  }

  /**
   * New pull distance after the finger moved `step` px (positive = down) with the scroller at
   * `at` ({top, bottom}). Positive = pulled down past the top, negative = up past the bottom.
   * A pull grows only at the matching end; moving back shrinks it to 0 and never flips its sign.
   */
  function advance(over, step, at) {
    if (over > 0) return Math.max(0, over + step);
    if (over < 0) return Math.min(0, over + step);
    if (step > 0 && at.top) return step;
    if (step < 0 && at.bottom) return step;
    return 0;
  }

  return { DEFAULTS, offset, ends, advance };
})();

VAU.define('overscroll', function () {
  const R = VAU.rubber;
  const G = VAU.gesture;
  const cfg = Object.assign({}, R.DEFAULTS, VAU.config.overscroll || {});
  const SETTLE_CLASS = 'vau-os-settle';
  const SETTLE_MS = 340;
  const stats = { pulls: 0 };
  let chain = null; // scrollers under the finger, innermost first
  let el = null; // the one being pulled
  let moved = []; // what the band translates: el, or el's children when el is a panel
  let x0 = 0;
  let y0 = 0;
  let t0 = 0;
  let lastY = 0;
  let locked = null;
  let over = 0;
  let frame = 0;

  function scrollers(target) {
    const out = [];
    for (let e = target; e && e instanceof Element && e !== document.documentElement; e = e.parentElement) {
      if (e.scrollHeight <= e.clientHeight + 1) continue;
      if (/(auto|scroll)/.test(getComputedStyle(e).overflowY)) out.push(e);
      if (out.length >= 4) break;
    }
    return out;
  }

  function at(e) {
    return R.ends(e.scrollTop, e.scrollHeight, e.clientHeight);
  }

  /** The scroller this touch drives: the innermost one that can still scroll that way, else the innermost. */
  function pick(step) {
    for (const e of chain) {
      const a = at(e);
      if (step > 0 ? !a.top : !a.bottom) return e;
    }
    return chain[0] || null;
  }

  /** Elements a pull of `e` translates: the scroller itself, or its in-flow children if it is a panel. */
  function targets(e) {
    const cs = getComputedStyle(e);
    const bg = cs.backgroundColor;
    const painted = cs.backgroundImage !== 'none' || !(bg === 'transparent' || /rgba\(.*,\s*0\)$/.test(bg));
    if (!painted || e.children.length > 40) return [e];
    const kids = [...e.children].filter((k) => !/^(sticky|fixed)$/.test(getComputedStyle(k).position));
    return kids.length ? kids : [e];
  }

  function paint() {
    frame = 0;
    if (!el) return;
    const v = over ? '0 ' + R.offset(over, el.clientHeight, cfg).toFixed(1) + 'px' : '';
    for (const t of moved) t.style.translate = v;
  }

  function schedule() {
    if (frame) return;
    // rAF batches style writes to one per frame; it stalls while the WebView is hidden, hence the timer.
    const run = () => {
      clearTimeout(timer);
      if (frame) paint();
    };
    const timer = setTimeout(run, 50);
    frame = requestAnimationFrame(run) || 1;
  }

  function release() {
    const e = el;
    const ts = moved;
    const pulled = over !== 0;
    chain = null;
    el = null;
    moved = [];
    over = 0;
    locked = null;
    frame = 0;
    if (!e || !pulled) return;
    for (const t of ts) {
      t.classList.add(SETTLE_CLASS);
      t.style.translate = '';
    }
    setTimeout(() => ts.forEach((t) => t.classList.remove(SETTLE_CLASS)), SETTLE_MS);
  }

  function onStart(e) {
    if (el) release();
    const p = e.touches && e.touches.length === 1 ? e.touches[0] : null;
    chain = p && e.target instanceof Element ? scrollers(e.target) : null;
    if (!chain || !chain.length) return void (chain = null);
    x0 = p.clientX;
    y0 = lastY = p.clientY;
    t0 = e.timeStamp;
    locked = null;
    over = 0;
  }

  function onMove(e) {
    if (!chain) return;
    const p = e.touches && e.touches.length === 1 ? e.touches[0] : null;
    if (!p) return release();
    if (locked === null) {
      locked = G.lock(p.clientX - x0, p.clientY - y0, e.timeStamp - t0);
      if (locked === null) return;
      if (locked !== 'v') return release(); // sideways swipe or long-press: not ours
      lastY = p.clientY;
      el = pick(p.clientY - y0);
      moved = el ? targets(el) : [];
      // Our band replaces the browser's own effect and stops the pull from chaining outwards.
      if (el && el.style.overscrollBehaviorY !== 'none') el.style.overscrollBehaviorY = 'none';
      return;
    }
    if (!el) return;
    const step = p.clientY - lastY;
    lastY = p.clientY;
    if (!step) return;
    const next = R.advance(over, step, at(el));
    if (next === over) return;
    if (!over) {
      stats.pulls++;
      for (const t of moved) t.classList.remove(SETTLE_CLASS);
    }
    over = next;
    schedule();
  }

  const opts = { capture: true, passive: true };
  window.addEventListener('touchstart', onStart, opts);
  window.addEventListener('touchmove', onMove, opts);
  window.addEventListener('touchend', release, opts);
  window.addEventListener('touchcancel', release, opts);

  return { cfg, stats };
});
