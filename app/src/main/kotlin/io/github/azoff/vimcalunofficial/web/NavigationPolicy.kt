package io.github.azoff.vimcalunofficial.web

/**
 * What to do with a main-frame navigation (SPEC §3.1). Pure function of the URL string so it
 * can be unit tested on the JVM.
 */
object NavigationPolicy {

    const val APP_ORIGIN = "https://calendar.vimcal.com"
    const val APP_HOST = "calendar.vimcal.com"
    const val DESKTOP_SCHEME = "vimcal-production"

    private val AUTH_HOSTS = setOf("accounts.google.com", "login.microsoftonline.com")

    enum class Action {
        /** Load in the WebView. */
        WEBVIEW,

        /** Hand to AuthController (OAuth start, or the desktop deep link). */
        AUTH,

        /** ACTION_VIEW outside the app; never load in the WebView. */
        EXTERNAL,

        /** Drop silently (e.g. javascript: or empty URLs). */
        BLOCK,
    }

    /**
     * @param allowAuthInWebView debug-only experiment switch (E0, and the "plain in-WebView"
     *   part of E5): sign-in pages are loaded in the WebView instead of being intercepted.
     */
    fun decide(url: String?, allowAuthInWebView: Boolean = false): Action {
        if (url.isNullOrBlank()) return Action.BLOCK
        val scheme = url.substringBefore(':', "").lowercase()
        if (scheme == DESKTOP_SCHEME) return Action.AUTH
        if (scheme == "about" && url == "about:blank") return Action.WEBVIEW
        if (scheme == "javascript" || scheme == "data" || scheme == "file" || scheme == "blob" ||
            scheme == "content"
        ) {
            return Action.BLOCK
        }
        if (scheme != "https" && scheme != "http") return Action.EXTERNAL
        val host = hostOf(url) ?: return Action.BLOCK
        if (allowAuthInWebView) return Action.WEBVIEW
        if (scheme == "https" && host == APP_HOST) return Action.WEBVIEW
        if (scheme == "https" && host in AUTH_HOSTS) return Action.AUTH
        return Action.EXTERNAL
    }

    fun isAppUrl(url: String?): Boolean =
        url != null && url.startsWith("https://") && hostOf(url) == APP_HOST

    /**
     * Host of an http(s) URL, parsed the way Chromium splits the authority (a backslash ends
     * it, like a slash), so "https://evil.example\@calendar.vimcal.com" is not mistaken for
     * the app host. Lenient about characters java.net.URI would reject elsewhere in the URL.
     */
    internal fun hostOf(url: String): String? {
        val afterScheme = url.substringAfter("://", "")
        if (afterScheme.isEmpty()) return null
        val authority = afterScheme.takeWhile { it != '/' && it != '?' && it != '#' && it != '\\' }
        val hostPort = authority.substringAfterLast('@')
        val host = if (hostPort.startsWith("[")) {
            hostPort.substringBefore(']') + "]"
        } else {
            hostPort.substringBefore(':')
        }
        return host.lowercase().trimEnd('.').ifEmpty { null }
    }
}
