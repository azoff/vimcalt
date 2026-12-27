/* 57-commit-on-leave: confirm Vimcal's pending changes when the app leaves the screen.
 *
 * Vimcal saves a new, moved or deleted event as a deferred mutation: the server holds it until
 * the page confirms it, which the undo pop-up does when its few-second timer runs out
 * (COMMIT_PENDING_MUTATION_NOW). Swiping the app away inside that window lost the change. When
 * the shell reports `app.background` (shell 1.8+, every onPause), the bridge's `bg.request`
 * (older shells, background reminders on) or the page becomes hidden, this calls the calendar
 * component's own commitShownPendingMutation(), which Vimcal itself calls before the next change.
 * The undo window ends early in exchange. [fragile] */
VAU.define('commit-on-leave', function () {
  const bridge = VAU.mod('bridge');

  /** The mounted component holding Vimcal's pending mutations, searched from React's root. */
  function findHost() {
    const root = document.getElementById('root');
    const key = root && Object.keys(root).find((k) => k.indexOf('__reactContainer$') === 0);
    const stack = key && root[key] ? [root[key]] : [];
    for (let n = 0; stack.length && n < 50000; n++) {
      const f = stack.pop();
      const s = f.stateNode;
      if (s && typeof s === 'object' && !(s instanceof Node) && s._pendingMutationContext && typeof s.commitShownPendingMutation === 'function') return s;
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return null;
  }

  /** Commit what is pending. Returns how many mutations were waiting. */
  function commitPending(why, host) {
    let n = 0;
    try {
      const h = host || findHost();
      n = h ? Object.keys(h._pendingMutationContext || {}).length : 0;
      if (n) {
        h.commitShownPendingMutation();
        VAU.log('info', 'commit-on-leave: committed', n, 'pending change(s) on', why);
      }
    } catch (e) {
      VAU.warn('commit-on-leave', 'failed', e && e.message);
    }
    return n;
  }

  if (bridge) {
    bridge.on('app.background', () => commitPending('app.background'));
    bridge.on('bg.request', () => commitPending('bg.request'));
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') commitPending('hidden');
  });
  window.addEventListener('pagehide', () => commitPending('pagehide'));

  return { commitPending, findHost };
});
