package io.github.azoff.vimcalt.settings

import android.app.Activity
import android.app.AlertDialog
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.R
import io.github.azoff.vimcalt.auth.AuthController
import io.github.azoff.vimcalt.auth.AuthMethod
import io.github.azoff.vimcalt.update.ActiveBundle

/**
 * The one native settings dialog (SPEC §3.1): sign-in method (A/B) with the method-B
 * link-approval status, bundle info, check for updates, reset bundle to embedded (when a
 * downloaded one is active), clear site data, about.
 */
class SettingsDialog(
    private val activity: Activity,
    private val auth: AuthController,
    private val bundle: () -> ActiveBundle,
    private val clearSiteData: () -> Unit,
    private val checkForUpdates: () -> Unit,
    /** Version of the embedded bundle; non-null only when a downloaded bundle is active. */
    private val resettableTo: () -> Int?,
    private val resetBundle: () -> Unit,
) {
    fun show() {
        val res = activity.resources
        val methodLabel = methodLabel(auth.method)
        val linkState = activity.getString(
            if (auth.isLinkCaptureApproved()) R.string.settings_link_approved else R.string.settings_link_not_approved
        )
        val b = bundle()
        val bundleLabel = if (b.isPlaceholder) {
            activity.getString(R.string.settings_bundle_placeholder, b.source)
        } else {
            activity.getString(R.string.settings_bundle, b.version, b.source)
        }
        val resetTo = resettableTo()
        val entries = buildList<Pair<String, () -> Unit>> {
            add(activity.getString(R.string.settings_sign_in_method, methodLabel) to ::chooseMethod)
            add(activity.getString(R.string.settings_link_capture, linkState) to { auth.openLinkCaptureSettings() })
            add(bundleLabel to {})
            add(activity.getString(R.string.settings_check_updates) to checkForUpdates)
            if (resetTo != null) add(activity.getString(R.string.settings_reset_bundle, resetTo) to ::confirmReset)
            add(activity.getString(R.string.settings_clear_site_data) to ::confirmClear)
            add(activity.getString(R.string.settings_about) to ::about)
        }
        AlertDialog.Builder(activity)
            .setTitle(res.getString(R.string.settings_title))
            .setItems(entries.map { it.first }.toTypedArray()) { _, which -> entries[which].second() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun methodLabel(m: AuthMethod) = activity.getString(
        when (m) {
            AuthMethod.DESKTOP_RELAY -> R.string.auth_method_a
            AuthMethod.LINK_CAPTURE -> R.string.auth_method_b
        }
    )

    private fun chooseMethod() {
        val methods = AuthMethod.entries.toTypedArray()
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_sign_in_method_title)
            .setSingleChoiceItems(methods.map { methodLabel(it) }.toTypedArray(), methods.indexOf(auth.method)) { d, which ->
                auth.method = methods[which]
                d.dismiss()
                if (methods[which] == AuthMethod.LINK_CAPTURE && !auth.isLinkCaptureApproved()) explainLinkCapture()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun explainLinkCapture() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.auth_method_b)
            .setMessage(R.string.settings_link_capture_explain)
            .setPositiveButton(R.string.settings_open_settings) { _, _ -> auth.openLinkCaptureSettings() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun confirmClear() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_clear_site_data)
            .setMessage(R.string.settings_clear_site_data_confirm)
            .setPositiveButton(R.string.settings_clear) { _, _ -> clearSiteData() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun confirmReset() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_reset_bundle_title)
            .setMessage(R.string.settings_reset_bundle_confirm)
            .setPositiveButton(R.string.settings_reset) { _, _ -> resetBundle() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun about() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.app_name)
            .setMessage(activity.getString(R.string.about_text, BuildConfig.VERSION_NAME, BuildConfig.SHELL_API))
            .setPositiveButton(android.R.string.ok, null)
            .show()
    }
}
