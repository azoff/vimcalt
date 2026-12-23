/* Structural scroll/overflow probe for the Vimcal page. Paste into DevTools (or evaluate
 * over CDP); it returns JSON and never reads text content, attribute values other than
 * tag/id/class, storage or cookies. Safe to share the output. */
(function vauScrollAudit() {
  'use strict';
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const sel = (el) => {
    if (!(el instanceof Element)) return String(el);
    let s = el.tagName.toLowerCase();
    if (el.id && !/\d{3,}|@/.test(el.id)) s += '#' + el.id;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter((c) => c && !/\d{4,}|@/.test(c)) : [];
    if (cls.length) s += '.' + cls.slice(0, 4).join('.');
    return s;
  };
  const path = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.documentElement && parts.length < 6; e = e.parentElement) parts.unshift(sel(e));
    return parts.join(' > ');
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const scrollers = [];
  const offscreen = [];
  const fixedWide = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const ox = cs.overflowX;
    const oy = cs.overflowY;
    const scrollY = (oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1;
    const scrollX = (ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 1;
    if (scrollX || scrollY) {
      scrollers.push({ el: path(el), box: box(el), x: scrollX, y: scrollY, sw: el.scrollWidth, sh: el.scrollHeight, overscroll: cs.overscrollBehavior });
    }
    const b = box(el);
    if (b.w > 0 && b.h > 0 && (b.x + b.w > vw + 1 || b.x < -1) && !(b.x + b.w <= 0) && !(b.x >= vw)) {
      // Partly off-screen horizontally (fully hidden off-canvas elements are skipped).
      if (el.parentElement && box(el.parentElement).x + box(el.parentElement).w <= vw + 1) offscreen.push({ el: path(el), box: b });
    }
    const minW = parseFloat(cs.minWidth) || 0;
    const w = parseFloat(cs.width) || 0;
    if ((minW > vw || (cs.width.endsWith('px') && w > vw)) && b.w > 0) fixedWide.push({ el: path(el), width: cs.width, minWidth: cs.minWidth });
  }
  return JSON.stringify(
    {
      viewport: { w: vw, h: vh, dpr: window.devicePixelRatio },
      route: location.pathname,
      layoutClass: (document.getElementById('layout') || {}).className || null,
      doc: { sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight },
      scrollers,
      offscreen: offscreen.slice(0, 40),
      fixedWide: fixedWide.slice(0, 40),
    },
    null,
    1
  );
})();
