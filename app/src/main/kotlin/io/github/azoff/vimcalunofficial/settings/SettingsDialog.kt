package io.github.azoff.vimcalunofficial.settings

import android.app.Activity
import android.app.AlertDialog
import io.github.azoff.vimcalunofficial.BuildConfig
import io.github.azoff.vimcalunofficial.R
import io.github.azoff.vimcalunofficial.auth.AuthController
import io.github.azoff.vimcalunofficial.auth.AuthMethod
import io.github.azoff.vimcalunofficial.update.ActiveBundle

/**
 * The one native settings dialog (SPEC §3.1). M1 contents: sign-in method (A/B) with the
 * method-B link-approval status, bundle info, clear site data, about. Update checks, local view
 * settings and diagnostics are added with their milestones.
 */
class SettingsDialog(
    private val activity: Activity,
    private val auth: AuthController,
    private val bundle: () -> ActiveBundle,
    private val clearSiteData: () -> Unit,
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
        val items = arrayOf(
            activity.getString(R.string.settings_sign_in_method, methodLabel),
            activity.getString(R.string.settings_link_capture, linkState),
            bundleLabel,
            activity.getString(R.string.settings_clear_site_data),
            activity.getString(R.string.settings_about),
        )
        AlertDialog.Builder(activity)
            .setTitle(res.getString(R.string.settings_title))
            .setItems(items) { _, which ->
                when (which) {
                    0 -> chooseMethod()
                    1 -> auth.openLinkCaptureSettings()
                    2 -> Unit
                    3 -> confirmClear()
                    4 -> about()
                }
            }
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

    private fun about() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.app_name)
            .setMessage(activity.getString(R.string.about_text, BuildConfig.VERSION_NAME, BuildConfig.SHELL_API))
            .setPositiveButton(android.R.string.ok, null)
            .show()
    }
}
