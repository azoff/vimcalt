package io.github.azoff.vimcalt.settings

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.provider.Settings
import androidx.core.net.toUri
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.R
import io.github.azoff.vimcalt.auth.AuthController
import io.github.azoff.vimcalt.auth.AuthMethod
import io.github.azoff.vimcalt.bg.BackgroundReminders
import io.github.azoff.vimcalt.bg.WakePlan
import io.github.azoff.vimcalt.update.ActiveBundle

/**
 * The one native settings dialog (SPEC §3.1): sign-in method (A/B) with the method-B
 * link-approval status, bundle info, check for updates, reset bundle to embedded (when a
 * downloaded one is active), background reminders (off / check interval), clear site data, about.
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
    private val bg: BackgroundReminders,
    /** Called after the background-reminder switch or interval changed. */
    private val onBackgroundChanged: () -> Unit,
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
            add(backgroundLabel() to ::chooseBackground)
            if (bg.enabled || bg.history().isNotEmpty()) add(activity.getString(R.string.settings_bg_log) to ::showLog)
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

    private fun backgroundLabel(): String = activity.getString(
        R.string.settings_bg,
        if (bg.enabled) activity.getString(R.string.settings_bg_every, bg.refreshMinutes) else activity.getString(R.string.settings_bg_off),
    )

    /** What background reminders did lately (times and counts only), newest first. */
    private fun showLog() {
        val next = bg.nextWakeAt
        val head = if (next > 0) {
            activity.getString(R.string.settings_bg_log_next, java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(next)), bg.upcoming().size)
        } else {
            activity.getString(R.string.settings_bg_log_off)
        }
        val lines = bg.history().reversed()
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_log)
            .setMessage(head + "\n\n" + lines.ifEmpty { listOf(activity.getString(R.string.settings_bg_log_empty)) }.joinToString("\n"))
            .setPositiveButton(android.R.string.ok, null)
            .show()
    }

    private fun chooseBackground() {
        val labels = listOf(activity.getString(R.string.settings_bg_off_long)) +
            WakePlan.REFRESH_CHOICES.map { activity.getString(R.string.settings_bg_choice, it) }
        val current = if (bg.enabled) 1 + WakePlan.REFRESH_CHOICES.indexOf(bg.refreshMinutes) else 0
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_title)
            .setSingleChoiceItems(labels.toTypedArray(), current) { d, which ->
                d.dismiss()
                if (which == 0) {
                    bg.enabled = false
                    onBackgroundChanged()
                    return@setSingleChoiceItems
                }
                enableBackground(WakePlan.REFRESH_CHOICES[which - 1])
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /**
     * Asked once, the first time Vimcal is open after install or update: turn on background
     * reminders? "Not now" is final; settings keep the switch either way.
     */
    fun offerBackground() {
        if (bg.enabled || bg.offered) return
        bg.offered = true
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_offer_title)
            .setMessage(R.string.settings_bg_offer)
            .setPositiveButton(R.string.settings_bg_offer_yes) { _, _ -> enableBackground(bg.refreshMinutes) }
            .setNegativeButton(R.string.settings_bg_offer_no, null)
            .show()
    }

    private fun enableBackground(minutes: Int) {
        bg.refreshMinutes = minutes
        bg.enabled = true
        onBackgroundChanged()
        if (!bg.isIgnoringBatteryOptimizations()) explainBattery()
        else if (!bg.canScheduleExact()) openExactAlarmSettings()
    }

    /** Without this, Android delays the wakes and cuts the page off the network while the phone sleeps. */
    private fun explainBattery() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_title)
            .setMessage(R.string.settings_bg_battery_explain)
            .setPositiveButton(R.string.settings_bg_allow) { _, _ ->
                @Suppress("BatteryLife") // the user turned on background reminders, which need it
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${activity.packageName}".toUri())
                try {
                    activity.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                }
            }
            .setNegativeButton(R.string.update_later, null)
            .show()
    }

    private fun openExactAlarmSettings() {
        try {
            activity.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, "package:${activity.packageName}".toUri()))
        } catch (_: ActivityNotFoundException) {
            // Not offered on this device: the wakes run as close to on time as Android allows.
        }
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
