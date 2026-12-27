package io.github.azoff.vimcalt.settings

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.core.net.toUri
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.R
import io.github.azoff.vimcalt.bg.BackgroundReminders
import java.text.DateFormat
import java.util.Date

/**
 * Turning background reminders on (SPEC §7.2), shared by the one-time offer on the calendar and
 * the settings screen: the switch, then the battery exemption, then exact alarms if needed.
 */
class BackgroundSetup(
    private val activity: Activity,
    private val bg: BackgroundReminders,
    /** Called after the switch or the interval changed. */
    private val onChanged: () -> Unit,
) {
    /**
     * Asked once, the first time Vimcal is open after install or update: turn on background
     * reminders? "Not now" is final; settings keep the switch either way.
     */
    fun offer() {
        if (bg.enabled || bg.offered) return
        bg.offered = true
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_offer_title)
            .setMessage(R.string.settings_bg_offer)
            .setPositiveButton(R.string.settings_bg_offer_yes) { _, _ -> enable(bg.refreshMinutes) }
            .setNegativeButton(R.string.settings_bg_offer_no, null)
            .show()
    }

    fun enable(minutes: Int) {
        bg.refreshMinutes = minutes
        bg.enabled = true
        onChanged()
        if (!bg.isIgnoringBatteryOptimizations()) explainBattery()
        else if (!bg.canScheduleExact()) openExactAlarmSettings()
    }

    fun disable() {
        bg.enabled = false
        onChanged()
    }

    /** Without this, Android delays the wakes and cuts the page off the network while the phone sleeps. */
    fun explainBattery() {
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_title)
            .setMessage(R.string.settings_bg_battery_explain)
            .setPositiveButton(R.string.settings_bg_allow) { _, _ -> requestBatteryExemption() }
            .setNegativeButton(R.string.update_later, null)
            .show()
    }

    fun requestBatteryExemption() {
        @Suppress("BatteryLife") // the user turned on background reminders, which need it
        val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, "package:${activity.packageName}".toUri())
        try {
            activity.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    fun openExactAlarmSettings() {
        try {
            activity.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, "package:${activity.packageName}".toUri()))
        } catch (_: ActivityNotFoundException) {
            // Not offered on this device: the wakes run as close to on time as Android allows.
        }
    }

    /** What background reminders did lately (times and counts only), newest first. */
    fun showLog() {
        val next = bg.nextWakeAt
        val head = if (next > 0) {
            activity.getString(R.string.settings_bg_log_next, DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(next)), bg.upcoming().size)
        } else {
            activity.getString(R.string.settings_bg_log_off)
        }
        val lines = bg.history().reversed().ifEmpty { listOf(activity.getString(R.string.settings_bg_log_empty)) }
        val text = head + "\n\n" + lines.joinToString("\n")
        AlertDialog.Builder(activity)
            .setTitle(R.string.settings_bg_log)
            .setMessage(text)
            .setPositiveButton(android.R.string.ok, null)
            // Times, counts and match outcomes only (no titles), so it is safe to paste into a bug report.
            .setNeutralButton(R.string.settings_bg_log_copy) { _, _ ->
                val cm = activity.getSystemService(ClipboardManager::class.java)
                cm.setPrimaryClip(ClipData.newPlainText(activity.getString(R.string.settings_bg_log), "Vimcalt ${BuildConfig.VERSION_NAME}\n$text"))
                // Android 13+ shows its own "copied" confirmation.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) Toast.makeText(activity, R.string.settings_bg_log_copied, Toast.LENGTH_SHORT).show()
            }
            .show()
    }
}
