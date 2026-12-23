package io.github.azoff.vimcalunofficial.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthFlowTest {

    private class MemoryStore : PendingStore {
        var value: PendingAuth? = null
        override fun load() = value
        override fun save(pending: PendingAuth?) {
            value = pending
        }
    }

    private var now = 1_000_000L
    private val store = MemoryStore()
    private val flow = AuthFlow(store) { now }

    private val state = "google_login_nonce_0123456789abcdef0123456789abcdef"
    private val google = "https://accounts.google.com/o/oauth2/auth?client_id=1" +
        "&redirect_uri=https%3A%2F%2Fcalendar.vimcal.com%2Flogin&response_type=code&state=$state"
    private val microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1" +
        "&redirect_uri=https%3A%2F%2Fcalendar.vimcal.com%2Flogin&state=outlook_login_nonce_ab"

    @Test fun methodAFullRoundTrip() {
        val opened = flow.start(google, AuthMethod.DESKTOP_RELAY)!!
        assertTrue(opened.contains("redirect_uri=https%3A%2F%2Fcalendar.vimcal.com%2Fdesktop-login"))
        assertEquals(PendingAuth(Provider.GOOGLE, state, now, desktopRelay = true), store.value)

        now += 60_000
        val outcome = flow.onDesktopDeepLink("vimcal-production://code=4/0TEST&oauthNonce=x")
        assertEquals(
            AuthOutcome.Resume("https://calendar.vimcal.com/login?code=4%2F0TEST&state=$state", authRelay = true),
            outcome,
        )
        assertNull("pending is cleared", store.value)
        // A replayed link is rejected.
        assertTrue(flow.onDesktopDeepLink("vimcal-production://code=4/0TEST") is AuthOutcome.Rejected)
    }

    @Test fun microsoftUsesOutlookKey() {
        flow.start(microsoft, AuthMethod.DESKTOP_RELAY)
        val outcome = flow.onDesktopDeepLink("vimcal-production://outlook=M.CODE") as AuthOutcome.Resume
        assertEquals("https://calendar.vimcal.com/login?code=M.CODE&state=outlook_login_nonce_ab", outcome.url)
    }

    @Test fun deepLinkWithoutPendingIsRejected() {
        assertTrue(flow.onDesktopDeepLink("vimcal-production://code=TEST") is AuthOutcome.Rejected)
    }

    @Test fun pendingExpiresAfter15Minutes() {
        flow.start(google, AuthMethod.DESKTOP_RELAY)
        now += AuthFlow.PENDING_TTL_MS + 1
        assertTrue(flow.onDesktopDeepLink("vimcal-production://code=TEST") is AuthOutcome.Rejected)
        assertNull(store.value)
    }

    @Test fun clockGoingBackwardsInvalidatesPending() {
        flow.start(google, AuthMethod.DESKTOP_RELAY)
        now -= 1
        assertNull(flow.validPending())
    }

    @Test fun providerMismatchIsRejected() {
        flow.start(google, AuthMethod.DESKTOP_RELAY)
        assertTrue(flow.onDesktopDeepLink("vimcal-production://outlook=X") is AuthOutcome.Rejected)
        assertNotNull("pending survives a mismatched link", store.value)
    }

    @Test fun nonLoginRedirectFallsBackToMethodB() {
        val welcome = google.replace("%2Flogin", "%2Fwelcome")
        assertEquals(welcome, flow.start(welcome, AuthMethod.DESKTOP_RELAY))
        assertEquals(false, store.value!!.desktopRelay)
        assertTrue(flow.onDesktopDeepLink("vimcal-production://code=TEST") is AuthOutcome.Rejected)
    }

    @Test fun methodBOpensUnmodifiedAndLoadsExactUrl() {
        assertEquals(google, flow.start(google, AuthMethod.LINK_CAPTURE))
        val back = "https://calendar.vimcal.com/login?code=4%2F0TEST&scope=email&state=$state"
        assertEquals(AuthOutcome.Resume(back, authRelay = false), flow.onLoginLink(back))
        assertNull(store.value)
    }

    @Test fun plainLoginLinkIsShownAndKeepsPending() {
        flow.start(google, AuthMethod.LINK_CAPTURE)
        val plain = "https://calendar.vimcal.com/login"
        assertEquals(AuthOutcome.Resume(plain, authRelay = false), flow.onLoginLink(plain))
        assertNotNull(store.value)
    }

    @Test fun nonOAuthUrlIsNotStarted() {
        assertNull(flow.start("https://calendar.vimcal.com/home", AuthMethod.DESKTOP_RELAY))
        assertNull(store.value)
    }

    @Test fun missingStateIsRejectedOnReturn() {
        flow.start("https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fcalendar.vimcal.com%2Flogin", AuthMethod.DESKTOP_RELAY)
        assertTrue(flow.onDesktopDeepLink("vimcal-production://code=TEST") is AuthOutcome.Rejected)
    }

    @Test fun methodKeys() {
        assertEquals(AuthMethod.DESKTOP_RELAY, AuthMethod.fromKey(null))
        assertEquals(AuthMethod.DESKTOP_RELAY, AuthMethod.fromKey("C"))
        assertEquals(AuthMethod.LINK_CAPTURE, AuthMethod.fromKey("B"))
    }
}
