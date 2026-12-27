package io.github.azoff.vimcalt.bg

/**
 * Which page is alive in this process: the activity's, or the background service's headless one.
 * Only one may run, because Vimcal fires reminders from a single page (its tab-id check).
 * Main thread only.
 */
object PageRegistry {
    /** True while MainActivity holds a WebView. */
    var activityPage: Boolean = false
        private set

    private var onActivityPage: (() -> Unit)? = null

    fun activityAttached() {
        activityPage = true
        onActivityPage?.invoke()
    }

    fun activityDetached() {
        activityPage = false
    }

    /** The background service listens so it can drop its headless page when the activity starts. */
    fun setActivityListener(listener: (() -> Unit)?) {
        onActivityPage = listener
    }
}
