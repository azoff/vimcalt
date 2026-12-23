/* 38-single-day: day view as one consolidated column. [fragile]
 *
 * Vimcal's main calendar component treats the 1-day view as "split view": as soon as more than
 * one account/calendar owner has something to show, react-big-calendar gets `resources` and
 * draws one column per owner. There is no setting for it (isInSplitView() is
 * `month ? false : appSettings.isSplitView ? true : isDayView`). This module patches two methods
 * on that component's prototype, found through the React fiber of the mounted calendar:
 *   isInSplitView    -> only Vimcal's explicit, device-local "Split view" toggle counts
 *   mergeSameEvents  -> an explicit inputView of 1 no longer forces per-owner merging
 * Nothing is hidden in the DOM and nothing is written to the account. */
VAU.define('single-day', function () {
  const MARK = '__vauSingleDay';
  let patched = false;
  let warned = false;
  let reactSeen = false;

  /** The mounted calendar component (the class instance that owns isInSplitView), or null. */
  function findInstance() {
    const start = document.querySelector('#main-calendar-id .rbc-calendar') || document.querySelector('#main-calendar-id');
    if (!start) return null;
    const key = Object.keys(start).find((k) => k.indexOf('__reactFiber$') === 0);
    reactSeen = reactSeen || !!key;
    let fiber = key ? start[key] : null;
    for (let i = 0; fiber && i < 60; i++, fiber = fiber.return) {
      const node = fiber.stateNode;
      if (node && typeof node === 'object' && typeof node.isInSplitView === 'function' && !(node instanceof Node)) return node;
    }
    return null;
  }

  function explicitSplit(self) {
    const s = self.props && self.props.appSettings;
    return !!(s && s.isSplitView);
  }

  function patch(inst) {
    const proto = Object.getPrototypeOf(inst);
    if (!proto || proto[MARK]) return !!proto;
    const origSplit = proto.isInSplitView;
    const origMerge = proto.mergeSameEvents;
    proto.isInSplitView = function () {
      try {
        if (typeof this.isInMonthlyView === 'function' && this.isInMonthlyView()) return false;
        return explicitSplit(this);
      } catch (e) {
        return origSplit.apply(this, arguments);
      }
    };
    if (typeof origMerge === 'function') {
      proto.mergeSameEvents = function (arg) {
        let a = arg;
        try {
          if (a && typeof a === 'object' && a.inputView != null && !explicitSplit(this)) a = Object.assign({}, a, { inputView: null });
        } catch (e) {
          a = arg;
        }
        return origMerge.call(this, a);
      };
    }
    proto[MARK] = true;
    return true;
  }

  function apply(final) {
    if (patched) return true;
    const inst = findInstance();
    if (!inst) {
      // The calendar is up but its component is not where we look: Vimcal changed.
      if (!warned && reactSeen && final) {
        warned = true;
        VAU.warn('single-day', 'component-not-found');
      }
      return false;
    }
    patched = patch(inst);
    // Events on screen were merged per owner; rebuild them the consolidated way.
    try {
      if (typeof inst.resetEvents === 'function') inst.resetEvents();
      else inst.forceUpdate();
    } catch (e) {
      VAU.log('warn', 'single-day: refresh failed', e && e.message);
    }
    return patched;
  }

  VAU.waitFor('#main-calendar-id .rbc-calendar', 0).then(() => {
    if (apply(false)) return;
    setTimeout(() => apply(true), 500); // in case the fiber is attached after the node
  });

  return {
    apply,
    get patched() {
      return patched;
    },
  };
});
