package io.github.azoff.vimcalunofficial.auth

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.verify.domain.DomainVerificationManager
import android.content.pm.verify.domain.DomainVerificationUserState
import android.provider.Settings
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.net.toUri
import io.github.azoff.vimcalunofficial.VauLog
import io.github.azoff.vimcalunofficial.settings.ShellPrefs
import io.github.azoff.vimcalunofficial.web.NavigationPolicy

/**
 * Sign-in (SPEC §6): opens the provider's authorize URL in a Custom Tab, captures the code on
 * its way back (method A: `vimcal-production://`, method B: `https://calendar.vimcal.com/login`)
 * and tells the activity what to load in the WebView. Never touches cookies or tokens.
 */
class AuthController(private val activity: Activity, private val prefs: ShellPrefs) {

    private val flow = AuthFlow(prefs)

    var method: AuthMethod
        get() = prefs.authMethod
        set(value) {
            prefs.authMethod = value
        }

    /** Called by the navigation policy for an OAuth start. Returns true when handled. */
    fun startSignIn(authorizeUrl: String): Boolean {
        val target = flow.start(authorizeUrl, method) ?: return false
        VauLog.d(
            "auth: start provider=${AuthUrls.providerOf(authorizeUrl)} method=${method.key} " +
                "redirectRewritten=${target != authorizeUrl}"
        )
        val tab = CustomTabsIntent.Builder().setShowTitle(true).build()
        return try {
            tab.launchUrl(activity, target.toUri())
            true
        } catch (e: ActivityNotFoundException) {
            VauLog.w("auth: no browser to open the sign-in page", e)
            false
        }
    }

    /**
     * Handles an incoming VIEW intent if it is one of ours; null means "not an auth intent".
     * Logs presence facts only (never the code or state) for experiments E1/E3.
     */
    fun handleIntent(intent: Intent): AuthOutcome? {
        if (intent.action != Intent.ACTION_VIEW) return null
        val data = intent.dataString ?: return null
        return when {
            data.startsWith(NavigationPolicy.DESKTOP_SCHEME + ":", ignoreCase = true) -> {
                val link = AuthUrls.parseDesktopDeepLink(data)
                VauLog.d(
                    "E1: vimcal-production intent received; parsed=${link != null} " +
                        "provider=${link?.provider} hasPending=${flow.validPending() != null}"
                )
                flow.onDesktopDeepLink(data)
            }
            NavigationPolicy.isAppUrl(data) -> {
                VauLog.d("E3: https app-link intent received; loginWithCode=${AuthUrls.isLoginRedirectWithCode(data)}")
                flow.onLoginLink(data)
            }
            else -> null
        }
    }

    /** Method B setup: has the user approved `calendar.vimcal.com` under "Open by default"? */
    fun isLinkCaptureApproved(): Boolean {
        val dvm = activity.getSystemService(DomainVerificationManager::class.java) ?: return false
        val state = try {
            dvm.getDomainVerificationUserState(activity.packageName)
        } catch (_: Exception) {
            null
        } ?: return false
        return state.hostToStateMap[NavigationPolicy.APP_HOST] == DomainVerificationUserState.DOMAIN_STATE_SELECTED
    }

    fun openLinkCaptureSettings() {
        val intent = Intent(
            Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS,
            "package:${activity.packageName}".toUri(),
        )
        try {
            activity.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            activity.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${activity.packageName}".toUri())
            )
        }
    }
}
