package io.github.azoff.vimcalt.web

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import io.github.azoff.vimcalt.settings.ShellPrefs
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.github.azoff.vimcalt.BuildConfig

/** WebView construction and the settings table of SPEC §3.1. */
object VimcalWebView {

    /** Features the shell cannot work without (else: "update Android System WebView"). */
    fun isSupported(): Boolean =
        WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

    /** Must stay free of " electron/" so Vimcal never enters its Electron mode (SPEC §2.1). */
    fun userAgent(defaultUa: String): String =
        "$defaultUa Vimcalt/${BuildConfig.VERSION_NAME}"

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature") // features checked by isSupported() first
    fun create(context: Context, bridge: Bridge): WebView {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG || ShellPrefs(context).remoteDebugging)
        val webView = WebView(context)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = userAgent(WebSettings.getDefaultUserAgent(context))
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, false)
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }
        WebViewCompat.addWebMessageListener(
            webView, Bridge.JS_OBJECT_NAME, setOf(NavigationPolicy.APP_ORIGIN), bridge,
        )
        return webView
    }
}
