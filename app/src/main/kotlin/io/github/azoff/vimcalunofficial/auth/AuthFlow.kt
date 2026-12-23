package io.github.azoff.vimcalunofficial.auth

/** Sign-in method (SPEC §6.2 / §6.3). Method C is out of scope (§14). */
enum class AuthMethod(val key: String) {
    /** Desktop-login relay through `vimcal-production://` (primary). */
    DESKTOP_RELAY("A"),

    /** User-approved capture of the `https://calendar.vimcal.com/login` redirect. */
    LINK_CAPTURE("B");

    companion object {
        fun fromKey(key: String?): AuthMethod = entries.firstOrNull { it.key == key } ?: DESKTOP_RELAY
    }
}

/** A sign-in started from the WebView and waiting for its code. Holds the state string only. */
data class PendingAuth(
    val provider: Provider,
    val state: String,
    val startedAt: Long,
    /** True when redirect_uri was rewritten to /desktop-login (method A proper). */
    val desktopRelay: Boolean,
) {
    override fun toString() =
        "PendingAuth(provider=$provider, state=<redacted>, startedAt=$startedAt, desktopRelay=$desktopRelay)"
}

interface PendingStore {
    fun load(): PendingAuth?
    fun save(pending: PendingAuth?)
}

sealed interface AuthOutcome {
    /** Load [url] in the WebView; [authRelay] turns on the one-page-load auth-relay (SPEC §5.6). */
    data class Resume(val url: String, val authRelay: Boolean) : AuthOutcome {
        override fun toString() = "Resume(url=<redacted>, authRelay=$authRelay)"
    }

    data class Rejected(val reason: String) : AuthOutcome
}

/**
 * The platform-independent part of AuthController: deciding which URL to open in the
 * Custom Tab and what to load in the WebView when the code comes back.
 */
class AuthFlow(
    private val store: PendingStore,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    companion object {
        const val PENDING_TTL_MS = 15 * 60 * 1000L
    }

    /** Returns the URL to open in the Custom Tab, or null if [authorizeUrl] is not an OAuth start. */
    fun start(authorizeUrl: String, method: AuthMethod): String? {
        val provider = AuthUrls.providerOf(authorizeUrl) ?: return null
        val rewritten = if (method == AuthMethod.DESKTOP_RELAY) AuthUrls.rewriteRedirectToDesktop(authorizeUrl) else null
        val state = AuthUrls.queryParam(authorizeUrl, "state").orEmpty()
        store.save(PendingAuth(provider, state, clock(), desktopRelay = rewritten != null))
        return rewritten ?: authorizeUrl
    }

    /** Method A step 3–4: a `vimcal-production://` intent arrived. */
    fun onDesktopDeepLink(data: String?): AuthOutcome {
        val link = AuthUrls.parseDesktopDeepLink(data) ?: return AuthOutcome.Rejected("unrecognised deep link")
        val pending = validPending() ?: return AuthOutcome.Rejected("no pending sign-in (or it expired)")
        if (!pending.desktopRelay) return AuthOutcome.Rejected("pending sign-in was not a desktop relay")
        if (pending.provider != link.provider) return AuthOutcome.Rejected("provider mismatch")
        if (pending.state.isEmpty()) return AuthOutcome.Rejected("pending sign-in has no state")
        store.save(null)
        return AuthOutcome.Resume(AuthUrls.buildResumeUrl(link.code, pending.state), authRelay = true)
    }

    /** Method B step 3: Android delivered `https://calendar.vimcal.com/login?…` to the app. */
    fun onLoginLink(url: String): AuthOutcome {
        // Load that exact URL; Vimcal's own page does the rest. An ordinary /login link
        // (no code) is simply shown.
        if (AuthUrls.isLoginRedirectWithCode(url)) store.save(null)
        return AuthOutcome.Resume(url, authRelay = false)
    }

    fun validPending(): PendingAuth? {
        val pending = store.load() ?: return null
        val age = clock() - pending.startedAt
        if (age < 0 || age > PENDING_TTL_MS) {
            store.save(null)
            return null
        }
        return pending
    }
}
