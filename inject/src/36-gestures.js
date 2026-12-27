/* 36-gestures: touch swipes. [fragile]
 *
 *   on the calendar grid   swipe left / right = next / previous period, through Vimcal's own
 *                          toolbar arrows (whatever view is showing)
 *   on a month calendar    swipe left / right = next / previous month, through its own arrows:
 *                          the mini calendar in the calendar list, the date pickers in forms
 *   from the left edge     swipe right = Vimcal's side menu; with a panel or modal open: Back
 *   from the right edge    swipe left = the calendar list
 *   with a drawer open     a swipe towards its own edge closes it (left for the side menu, right
 *                          for the calendar list)
 *
 * The edge bands must equal the strips the shell excludes from Android's back gesture (SPEC §3.1,
 * EdgeSwipeZone.kt): x < 24 (left) or x >= innerWidth - 24 (right), and |y - innerHeight/2| < 100,
 * in CSS px.
 *
 * All listeners are passive and never cancel anything: vertical scrolling stays with the browser
 * (touch-action: pan-y, layout.css L12), and a touch that rests before it moves is left to
 * Vimcal (long-press to create, drag or resize an event).
 *
 * VAU.gesture holds the pure decision functions (tested in inject/test/cases.js). */
VAU.gesture = (function () {
  const DEFAULTS = {
    edgeWidth: 24, // px from the left / right edge
    edgeBandHalf: 100, // px above/below the vertical centre
    slop: 10, // px of travel before a direction is locked
    lockRatio: 1.5, // |dx| must be at least this many times |dy| to count as horizontal
    holdMs: 220, // no clear direction within this time = a long-press or slow drag, not ours
    minDist: 56, // px for a swipe at any speed
    flickDist: 28, // px for a fast swipe ...
    flickVel: 0.5, // ... of at least this many px/ms
  };

  /** True if a touch starting at (x, y) is inside the left-edge band. */
  function inEdgeBand(x, y, viewportHeight, cfg) {
    const c = cfg || DEFAULTS;
    return x >= 0 && x < c.edgeWidth && Math.abs(y - viewportHeight / 2) < c.edgeBandHalf;
  }

  /** True if a touch starting at (x, y) is inside the right-edge band (mirror of the left one). */
  function inRightEdgeBand(x, y, viewportWidth, viewportHeight, cfg) {
    const c = cfg || DEFAULTS;
    return x < viewportWidth && x >= viewportWidth - c.edgeWidth && Math.abs(y - viewportHeight / 2) < c.edgeBandHalf;
  }

  /** Which edge band a touch starts in: "left" | "right" | null. */
  function edgeOf(x, y, viewportWidth, viewportHeight, cfg) {
    if (inEdgeBand(x, y, viewportHeight, cfg)) return 'left';
    return inRightEdgeBand(x, y, viewportWidth, viewportHeight, cfg) ? 'right' : null;
  }

  /**
   * Direction lock for a touch that has moved (dx, dy) in dt ms:
   * null = undecided, "h" = horizontal (ours), "v" = vertical (scrolling), "hold" = long-press.
   * The first non-null answer is final for that touch.
   */
  function lock(dx, dy, dt, cfg) {
    const c = cfg || DEFAULTS;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (dt > c.holdMs) return 'hold'; // the direction has to show within holdMs of touching down
    if (Math.max(ax, ay) < c.slop) return null;
    return ax >= ay * c.lockRatio ? 'h' : 'v';
  }

  /** Result of a horizontally locked touch that ended at (dx, dy) after dt ms: "left" | "right" | null. */
  function swipe(dx, dy, dt, cfg) {
    const c = cfg || DEFAULTS;
    const ax = Math.abs(dx);
    if (ax < Math.abs(dy) * c.lockRatio) return null;
    const fast = ax >= c.flickDist && dt > 0 && ax / dt >= c.flickVel;
    if (ax < c.minDist && !fast) return null;
    return dx < 0 ? 'left' : 'right';
  }

  /**
   * What a finished swipe does. s = {dir, edge, open, onGrid, onMonth}:
   * edge = null | "left" | "right" (the band the touch started in),
   * open = null | "calendars" | "menu" | "other" (a panel, pop-up, modal or sheet),
   * onMonth = the touch started on a month calendar (mini calendar, date picker).
   * Returns "next" | "prev" | "monthNext" | "monthPrev" | "calendars" | "menu" | "close" | "back" | null.
   */
  function action(s) {
    if (!s || !s.dir) return null;
    const right = s.dir === 'right';
    if (s.onMonth && !s.edge) return right ? 'monthPrev' : 'monthNext'; // wins over closing the drawer under it
    if (s.open === 'menu') return right ? null : 'close'; // the side menu leaves to the left
    if (s.open === 'calendars') return right ? 'close' : null; // the calendar list leaves to the right
    if (s.open === 'other') return right && s.edge === 'left' ? 'back' : null;
    if (right && s.edge === 'left') return 'menu';
    if (!right && s.edge === 'right') return 'calendars';
    if (s.onGrid) return right ? 'prev' : 'next';
    return null;
  }

  /** Tracker for one touch: start(), then move() until it returns a lock, then end(). */
  function tracker(cfg) {
    const c = cfg || DEFAULTS;
    let t0 = 0;
    let x0 = 0;
    let y0 = 0;
    let state = null;
    let active = false;
    return {
      start(x, y, t) {
        x0 = x;
        y0 = y;
        t0 = t;
        state = null;
        active = true;
      },
      move(x, y, t) {
        if (!active) return 'v';
        if (state === null) state = lock(x - x0, y - y0, t - t0, c);
        return state;
      },
      /** {dir, dx} of the finished touch; dir is null unless it was a horizontal swipe. */
      end(x, y, t) {
        if (!active) return { dir: null, dx: 0 };
        this.move(x, y, t);
        active = false;
        return { dir: state === 'h' ? swipe(x - x0, y - y0, t - t0, c) : null, dx: x - x0 };
      },
      cancel() {
        active = false;
      },
      get active() {
        return active;
      },
    };
  }

  return { DEFAULTS, inEdgeBand, inRightEdgeBand, edgeOf, lock, swipe, action, tracker };
})();

VAU.define('gestures', function () {
  const G = VAU.gesture;
  const cfg = Object.assign({}, G.DEFAULTS, VAU.config.gestures || {});
  const GRID = '#layout.app-wrapper-mobile .rbc-time-view, #layout.app-wrapper-mobile .rbc-month-view';
  const NAV_BUTTONS = '#layout.app-wrapper-mobile .main-calendar-tool-bar-navigation-wrapper > button';
  const MONTH = '.react-calendar';
  const MONTH_PREV = ':scope > .react-calendar__navigation > .react-calendar__navigation__prev-button';
  const MONTH_NEXT = ':scope > .react-calendar__navigation > .react-calendar__navigation__next-button';
  const stats = { swipes: 0, last: null };
  const track = G.tracker(cfg);
  let ctx = null;

  /** Go to the previous (-1) or next (+1) period with Vimcal's toolbar arrows. */
  function navigate(step) {
    const buttons = document.querySelectorAll(NAV_BUTTONS);
    if (buttons.length !== 2) {
      VAU.log('warn', 'navigation arrows not found');
      return false;
    }
    buttons[step < 0 ? 0 : 1].click();
    return true;
  }

  /** Previous (-1) or next (+1) month on the react-calendar the swipe started on. */
  function navigateMonth(cal, step) {
    const button = cal && cal.isConnected ? cal.querySelector(step < 0 ? MONTH_PREV : MONTH_NEXT) : null;
    if (!button || button.disabled) {
      VAU.log('warn', 'month arrows not found');
      return false;
    }
    button.click();
    return true;
  }

  function openState() {
    const vs = VAU.api['view-switcher'];
    if (vs && vs.sheetOpen) return 'other';
    const layout = VAU.mod('layout');
    const sel = layout ? layout.openThing() : null;
    if (sel && sel !== layout.SIDE_MENU) return 'other';
    const drawers = VAU.mod('drawers');
    if (drawers) return drawers.state();
    return sel ? 'menu' : null;
  }

  // Leave touches alone that start in a text field or in something that scrolls sideways.
  function reserved(target) {
    for (let el = target; el && el instanceof Element; el = el.parentElement) {
      if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
      if (el.scrollWidth > el.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
    }
    return false;
  }

  function perform(what, month) {
    const drawers = VAU.mod('drawers');
    const layout = VAU.mod('layout');
    switch (what) {
      case 'monthNext':
        return navigateMonth(month, 1);
      case 'monthPrev':
        return navigateMonth(month, -1);
      case 'next':
        return navigate(1);
      case 'prev':
        return navigate(-1);
      case 'calendars':
        return !!drawers && drawers.openCalendars();
      case 'menu':
        return !!drawers && drawers.openMenu();
      case 'close':
        return drawers ? drawers.close() : !!layout && layout.back();
      case 'back':
        return !!layout && layout.back();
      default:
        return false;
    }
  }

  function point(e) {
    return (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || null;
  }

  function onStart(e) {
    const p = point(e);
    if (!p || (e.touches && e.touches.length !== 1)) {
      track.cancel();
      ctx = null;
      return;
    }
    const target = e.target instanceof Element ? e.target : null;
    const edge = G.edgeOf(p.clientX, p.clientY, window.innerWidth, window.innerHeight, cfg);
    if (!edge && (!target || reserved(target))) {
      track.cancel();
      ctx = null;
      return;
    }
    const month = target && target.closest(MONTH);
    ctx = { edge, onGrid: !!(target && target.closest(GRID)), month: month && month.querySelector(MONTH_NEXT) ? month : null };
    track.start(p.clientX, p.clientY, e.timeStamp);
  }

  function onMove(e) {
    if (!track.active) return;
    const p = point(e);
    if (!p || (e.touches && e.touches.length !== 1)) return track.cancel();
    const state = track.move(p.clientX, p.clientY, e.timeStamp);
    if (state === 'v' || state === 'hold') track.cancel();
  }

  function onEnd(e) {
    if (!track.active || !ctx) return;
    const p = (e.changedTouches && e.changedTouches[0]) || null;
    if (!p || (e.touches && e.touches.length > 0)) return track.cancel();
    const r = track.end(p.clientX, p.clientY, e.timeStamp);
    if (!r.dir) return;
    const what = G.action({
      dir: r.dir,
      edge: ctx.edge,
      open: openState(),
      onGrid: ctx.onGrid,
      onMonth: !!ctx.month,
    });
    if (!what) return;
    stats.swipes++;
    stats.last = what;
    try {
      perform(what, ctx.month);
    } catch (err) {
      VAU.log('warn', 'gesture failed:', what, err && err.message);
    }
  }

  const opts = { capture: true, passive: true };
  window.addEventListener('touchstart', onStart, opts);
  window.addEventListener('touchmove', onMove, opts);
  window.addEventListener('touchend', onEnd, opts);
  window.addEventListener('touchcancel', () => track.cancel(), opts);

  return { cfg, stats, navigate, edge: { width: cfg.edgeWidth, bandHalf: cfg.edgeBandHalf } };
});
