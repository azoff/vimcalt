package io.github.azoff.vimcalunofficial.web

import io.github.azoff.vimcalunofficial.web.NavigationPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Test

class NavigationPolicyTest {

    private fun decide(url: String?, inWebView: Boolean = false) = NavigationPolicy.decide(url, inWebView)

    @Test fun appPagesStayInWebView() {
        assertEquals(Action.WEBVIEW, decide("https://calendar.vimcal.com/home"))
        assertEquals(Action.WEBVIEW, decide("https://calendar.vimcal.com/login?code=x&state=y"))
        assertEquals(Action.WEBVIEW, decide("https://CALENDAR.vimcal.com./home"))
        assertEquals(Action.WEBVIEW, decide("about:blank"))
    }

    @Test fun oauthStartsGoToAuth() {
        assertEquals(Action.AUTH, decide("https://accounts.google.com/o/oauth2/auth?client_id=1"))
        assertEquals(Action.AUTH, decide("https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1"))
        assertEquals(Action.AUTH, decide("vimcal-production://code=abc&oauthNonce=0"))
        assertEquals(Action.AUTH, decide("VIMCAL-PRODUCTION://code=abc"))
    }

    @Test fun everythingElseIsExternal() {
        assertEquals(Action.EXTERNAL, decide("https://meet.example.com/abc"))
        assertEquals(Action.EXTERNAL, decide("http://calendar.vimcal.com/home")) // not https
        assertEquals(Action.EXTERNAL, decide("https://vimcal.com/pricing"))
        assertEquals(Action.EXTERNAL, decide("https://prod.vimcal.com/app/v1/x"))
        assertEquals(Action.EXTERNAL, decide("mailto:user@example.com"))
        assertEquals(Action.EXTERNAL, decide("tel:+10000000000"))
        assertEquals(Action.EXTERNAL, decide("geo:0,0?q=Example"))
        assertEquals(Action.EXTERNAL, decide("intent://x#Intent;scheme=https;end"))
    }

    @Test fun hostConfusionIsNotTheApp() {
        assertEquals(Action.EXTERNAL, decide("https://calendar.vimcal.com@evil.example.com/home"))
        assertEquals(Action.EXTERNAL, decide("https://evil.example\\@calendar.vimcal.com/home"))
        assertEquals(Action.EXTERNAL, decide("https://calendar.vimcal.com.evil.example/home"))
        assertEquals(Action.EXTERNAL, decide("https://accounts.google.com.evil.example/o/oauth2"))
        assertEquals(Action.WEBVIEW, decide("https://user" + "@calendar.vimcal.com:443/home"))
    }

    @Test fun dangerousSchemesAreBlocked() {
        assertEquals(Action.BLOCK, decide(null))
        assertEquals(Action.BLOCK, decide(""))
        assertEquals(Action.BLOCK, decide("javascript:alert(1)"))
        assertEquals(Action.BLOCK, decide("data:text/html,x"))
        assertEquals(Action.BLOCK, decide("file:///sdcard/x"))
        assertEquals(Action.BLOCK, decide("content://x/y"))
        assertEquals(Action.BLOCK, decide("https://"))
    }

    @Test fun debugSwitchLoadsSignInInWebView() {
        assertEquals(Action.WEBVIEW, decide("https://accounts.google.com/o/oauth2/auth", inWebView = true))
        assertEquals(Action.WEBVIEW, decide("https://accounts.youtube.com/x", inWebView = true))
        assertEquals(Action.EXTERNAL, decide("mailto:user@example.com", inWebView = true))
        assertEquals(Action.AUTH, decide("vimcal-production://code=a", inWebView = true))
    }
}
