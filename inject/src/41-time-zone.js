/* 41-time-zone: the calendar's time zone in the corner above the hour labels, as on desktop.
 *
 * In mobile mode Vimcal renders the time-gutter header empty (its desktop timezone box, which
 * opens Time Travel, is skipped when isMobileView). This puts the zone's abbreviation there and
 * a tap opens Time Travel the way the desktop box's shortcut does ("Z", Mousetrap on document).
 * The zone is the gutter component's own `currentTimeZone` prop (Vimcal's setting, which can
 * differ from the phone's), found through the React fiber; the phone's zone is the fallback. [fragile] */
VAU.define('time-zone', function () {
  const HOST = '#layout.app-wrapper-mobile .rbc-time-header-gutter .time-gutter-header';

  VAU.addStyle(
    [
      '#vau-time-zone{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;padding:0;margin:0;',
      'border:0;background:none;color:inherit;opacity:.7;font:inherit;font-size:11px;letter-spacing:.02em;cursor:pointer;',
      '-webkit-tap-highlight-color:transparent;white-space:nowrap;overflow:hidden}',
      '#vau-time-zone:active{opacity:1}',
    ].join(''),
    'vau-time-zone-style'
  );

  /** Vimcal's current time zone (IANA name), from the gutter header's props. */
  function currentZone(el) {
    try {
      const key = el && Object.keys(el).find((k) => k.indexOf('__reactFiber$') === 0);
      for (let f = key ? el[key] : null, i = 0; f && i < 12; f = f.return, i++) {
        const z = f.memoizedProps && f.memoizedProps.currentTimeZone;
        if (typeof z === 'string' && z) return z;
      }
    } catch (e) {
      /* fall through */
    }
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  /** "PST", "CET", or "GMT+1" where the locale has no abbreviation. */
  function abbreviation(zone, at) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(at || new Date());
      const p = parts.find((x) => x.type === 'timeZoneName');
      return p ? p.value : zone;
    } catch (e) {
      return zone || '';
    }
  }

  /** Open Time Travel with Vimcal's own shortcut. */
  function openTimeTravel() {
    const target = document.body || document.documentElement;
    for (const type of ['keydown', 'keypress', 'keyup']) {
      const code = type === 'keypress' ? 122 : 90;
      const ev = new KeyboardEvent(type, { key: 'z', code: 'KeyZ', keyCode: code, which: code, charCode: type === 'keypress' ? 122 : 0, bubbles: true, cancelable: true, composed: true });
      for (const k of ['keyCode', 'which']) if (ev[k] !== code) Object.defineProperty(ev, k, { get: () => code });
      target.dispatchEvent(ev);
    }
  }

  const button = document.createElement('button');
  button.id = 'vau-time-zone';
  button.type = 'button';
  button.setAttribute('aria-label', 'Time zone. Tap for Time Travel');
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    openTimeTravel();
  });

  function refresh() {
    const host = button.parentNode;
    if (!host) return;
    const zone = currentZone(host);
    const label = abbreviation(zone);
    if (button.textContent !== label) button.textContent = label;
    button.title = zone;
  }

  VAU.keepIn(button, HOST, (host, el) => {
    host.appendChild(el);
    refresh();
  });
  setInterval(refresh, 30000); // DST changes, or the zone changed in Vimcal's settings

  /* Time Travel's banner ("Your calendar is currently displayed in EST. Press ESC to return to
     PST."): ESC is a keyboard hint and the link is 14 px tall, so a tap anywhere on the banner
     follows the link. */
  document.addEventListener(
    'click',
    (e) => {
      const bar = e.target instanceof Element && e.target.closest('#layout.app-wrapper-mobile .top-bar');
      if (!bar || e.target.closest('.text-link-top-bar')) return;
      const link = bar.querySelector('.text-link-top-bar');
      if (!link || !/displayed in/i.test(bar.textContent)) return;
      e.preventDefault();
      e.stopPropagation();
      link.click();
    },
    true
  );

  return { currentZone, abbreviation, openTimeTravel, refresh };
});
