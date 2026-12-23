package io.github.azoff.vimcalunofficial.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthUrlsTest {

    private val state = "google_login_account_type_start_x_account_type_end_nonce_0123456789abcdef0123456789abcdef"

    private fun googleUrl(redirect: String) =
        "https://accounts.google.com/o/oauth2/auth?access_type=offline&client_id=123.apps.example" +
            "&prompt=consent%20select_account&redirect_uri=$redirect&response_type=code" +
            "&scope=openid%20email&state=$state"

    // --- rewrite ---------------------------------------------------------------------------

    @Test fun rewritesEncodedLoginRedirect() {
        val url = googleUrl("https%3A%2F%2Fcalendar.vimcal.com%2Flogin")
        assertEquals(googleUrl("https%3A%2F%2Fcalendar.vimcal.com%2Fdesktop-login"), AuthUrls.rewriteRedirectToDesktop(url))
    }

    @Test fun rewritesLiteralLoginRedirect() {
        val url = googleUrl("https://calendar.vimcal.com/login")
        assertEquals(googleUrl("https://calendar.vimcal.com/desktop-login"), AuthUrls.rewriteRedirectToDesktop(url))
    }

    @Test fun rewritePreservesOtherParamsAndFragment() {
        val url = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?a=%2b+%20&redirect_uri=" +
            "https%3a%2f%2fcalendar.vimcal.com%2flogin&b=&state=outlook_login_nonce_ab#frag"
        assertEquals(
            "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?a=%2b+%20&redirect_uri=" +
                "https%3a%2f%2fcalendar.vimcal.com%2fdesktop-login&b=&state=outlook_login_nonce_ab#frag",
            AuthUrls.rewriteRedirectToDesktop(url),
        )
    }

    @Test fun doesNotRewriteOtherRedirects() {
        assertNull(AuthUrls.rewriteRedirectToDesktop(googleUrl("https%3A%2F%2Fcalendar.vimcal.com%2Fwelcome")))
        assertNull(AuthUrls.rewriteRedirectToDesktop(googleUrl("https%3A%2F%2Fcalendar.vimcal.com%2Fmagic-link")))
        assertNull(AuthUrls.rewriteRedirectToDesktop(googleUrl("https%3A%2F%2Fcalendar.vimcal.com%2Flogin%2F")))
        assertNull(AuthUrls.rewriteRedirectToDesktop(googleUrl("https%3A%2F%2Fevil.example%2Flogin")))
        assertNull(AuthUrls.rewriteRedirectToDesktop("https://accounts.google.com/o/oauth2/auth"))
        assertNull(AuthUrls.rewriteRedirectToDesktop("https://accounts.google.com/o/oauth2/auth?client_id=1"))
        // Repeated parameter: ambiguous, leave alone.
        assertNull(
            AuthUrls.rewriteRedirectToDesktop(
                googleUrl("https://calendar.vimcal.com/login") + "&redirect_uri=https://calendar.vimcal.com/login"
            )
        )
        // A parameter that merely ends in "redirect_uri" is not it.
        assertNull(AuthUrls.rewriteRedirectToDesktop("https://accounts.google.com/x?x_redirect_uri=https://calendar.vimcal.com/login"))
    }

    @Test fun providerAndState() {
        assertEquals(Provider.GOOGLE, AuthUrls.providerOf(googleUrl("x")))
        assertEquals(Provider.MICROSOFT, AuthUrls.providerOf("https://login.microsoftonline.com/common/oauth2/v2.0/authorize"))
        assertNull(AuthUrls.providerOf("https://calendar.vimcal.com/login"))
        assertEquals(state, AuthUrls.queryParam(googleUrl("x"), "state"))
        assertEquals("consent select_account", AuthUrls.queryParam(googleUrl("x"), "prompt"))
    }

    // --- deep link -------------------------------------------------------------------------

    @Test fun parsesGoogleDeepLink() {
        val link = AuthUrls.parseDesktopDeepLink(
            "vimcal-production://code=4/0TESTCODE&accountType=default&confirmedEnterprise=true&oauthNonce=0123456789abcdef0123456789abcdef"
        )
        assertEquals(DesktopDeepLink(Provider.GOOGLE, "4/0TESTCODE"), link)
    }

    @Test fun parsesMicrosoftDeepLink() {
        assertEquals(
            DesktopDeepLink(Provider.MICROSOFT, "M.TEST_CODE-1"),
            AuthUrls.parseDesktopDeepLink("vimcal-production://outlook=M.TEST_CODE-1&oauthNonce=ab"),
        )
    }

    @Test fun deepLinkDecodesAndTolerates() {
        assertEquals(
            DesktopDeepLink(Provider.GOOGLE, "4/0A+b c"),
            AuthUrls.parseDesktopDeepLink("vimcal-production://code=4%2F0A+b%20c/"),
        )
        assertEquals(DesktopDeepLink(Provider.GOOGLE, "TEST"), AuthUrls.parseDesktopDeepLink("vimcal-production://code=TEST"))
        assertEquals(DesktopDeepLink(Provider.GOOGLE, "TEST"), AuthUrls.parseDesktopDeepLink("vimcal-production:code=TEST"))
        assertEquals(DesktopDeepLink(Provider.GOOGLE, "TEST"), AuthUrls.parseDesktopDeepLink("Vimcal-Production://?code=TEST&x#frag"))
        assertEquals(DesktopDeepLink(Provider.GOOGLE, "TEST"), AuthUrls.parseDesktopDeepLink("vimcal-production://oauthNonce=ab&&code=TEST"))
    }

    @Test fun deepLinkRejectsJunk() {
        assertNull(AuthUrls.parseDesktopDeepLink(null))
        assertNull(AuthUrls.parseDesktopDeepLink(""))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://code="))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://code"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://sso_login_token=abc"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://accountType=x&oauthNonce=y"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://code=a&outlook=b"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-production://code=a&code=b"))
        assertNull(AuthUrls.parseDesktopDeepLink("vimcal-staging://code=abc"))
        assertNull(AuthUrls.parseDesktopDeepLink("https://calendar.vimcal.com/login?code=abc"))
    }

    @Test fun deepLinkToStringRedactsCode() {
        assertFalse(DesktopDeepLink(Provider.GOOGLE, "SECRET").toString().contains("SECRET"))
    }

    // --- resume URL ------------------------------------------------------------------------

    @Test fun resumeUrlEncodesCodeAndState() {
        assertEquals(
            "https://calendar.vimcal.com/login?code=4%2F0A%2Bb%20c%26d%3De&state=google_login_nonce_0123abcd",
            AuthUrls.buildResumeUrl("4/0A+b c&d=e", "google_login_nonce_0123abcd"),
        )
        assertEquals(
            "https://calendar.vimcal.com/login?code=x&state=a%C3%A9~-._",
            AuthUrls.buildResumeUrl("x", "aé~-._"),
        )
    }

    @Test fun resumeUrlRoundTrips() {
        val code = "4/0Ab_c-d.e~f/g+h"
        val url = AuthUrls.buildResumeUrl(code, state)
        assertEquals(code, AuthUrls.queryParam(url, "code"))
        assertEquals(state, AuthUrls.queryParam(url, "state"))
        assertTrue(AuthUrls.isLoginRedirectWithCode(url))
    }

    @Test fun loginRedirectDetection() {
        assertTrue(AuthUrls.isLoginRedirectWithCode("https://calendar.vimcal.com/login?code=a&state=b"))
        assertFalse(AuthUrls.isLoginRedirectWithCode("https://calendar.vimcal.com/login"))
        assertFalse(AuthUrls.isLoginRedirectWithCode("https://calendar.vimcal.com/login-other?code=a"))
        assertFalse(AuthUrls.isLoginRedirectWithCode("https://calendar.vimcal.com/home?code=a"))
        assertFalse(AuthUrls.isLoginRedirectWithCode("https://evil.example/login?code=a"))
        assertFalse(AuthUrls.isLoginRedirectWithCode(null))
    }

    @Test fun percentDecodeKeepsMalformedEscapes() {
        assertEquals("a%zz%", AuthUrls.percentDecode("a%zz%"))
        assertEquals("a%2", AuthUrls.percentDecode("a%2"))
        assertEquals("é", AuthUrls.percentDecode("%C3%A9"))
    }
}
