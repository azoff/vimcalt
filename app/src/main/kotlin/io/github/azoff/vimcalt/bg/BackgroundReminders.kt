package io.github.azoff.vimcalt.bg

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import androidx.core.content.edit
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Background reminders (SPEC §7.2): an opt-in that wakes the page so Vimcal's own reminder check
 * can run while the app is closed. Stores the switch, the reminder times the page last sent (epoch
 * ms, nothing else) and when the last refresh ran; keeps exactly one alarm pending.
 */
class BackgroundReminders(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("bg", Context.MODE_PRIVATE)
    private val alarms = app.getSystemService(AlarmManager::class.java)

    var enabled: Boolean
        get() = prefs.getBoolean(KEY_ENABLED, false)
        set(value) {
            prefs.edit { putBoolean(KEY_ENABLED, value) }
            if (value) schedule() else cancel()
        }

    /** Minutes between refresh wakes (one of [WakePlan.REFRESH_CHOICES]). */
    var refreshMinutes: Int
        get() = prefs.getInt(KEY_INTERVAL, 10).takeIf { it in WakePlan.REFRESH_CHOICES } ?: 10
        set(value) {
            prefs.edit { putInt(KEY_INTERVAL, value) }
            if (enabled) schedule()
        }

    val times: List<Long>
        get() = prefs.getString(KEY_TIMES, null).orEmpty()
            .split(',').mapNotNull { it.toLongOrNull() }

    /** Whether the one-time "turn on background reminders?" offer was shown (accepted or not). */
    var offered: Boolean
        get() = prefs.getBoolean(KEY_OFFERED, false)
        set(value) = prefs.edit { putBoolean(KEY_OFFERED, value) }

    var lastRefresh: Long
        get() = prefs.getLong(KEY_LAST_REFRESH, 0L)
        set(value) = prefs.edit { putLong(KEY_LAST_REFRESH, value) }

    /** Replaces the reminder times with the page's latest list and re-arms the alarm. */
    fun updateTimes(raw: Collection<Long>, now: Long = System.currentTimeMillis()) {
        val clean = WakePlan.normalize(raw, now)
        prefs.edit { putString(KEY_TIMES, clean.joinToString(",")) }
        if (enabled) schedule(now)
    }

    fun upcoming(now: Long = System.currentTimeMillis()): List<Long> = WakePlan.normalize(times, now)

    fun canScheduleExact(): Boolean = alarms.canScheduleExactAlarms()

    fun isIgnoringBatteryOptimizations(): Boolean =
        app.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(app.packageName)

    /** Arms the single alarm for the next wake (exact when allowed, else as close as Android lets it). */
    fun schedule(now: Long = System.currentTimeMillis()) {
        if (!enabled) return cancel()
        val at = WakePlan.nextWake(now, upcoming(now), lastRefresh, refreshMinutes * WakePlan.MINUTE_MS)
        val pi = alarmIntent()
        val exact = try {
            if (canScheduleExact()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                true
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                false
            }
        } catch (_: SecurityException) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            false
        }
        if (prefs.getLong(KEY_NEXT_WAKE, 0L) != at) {
            prefs.edit { putLong(KEY_NEXT_WAKE, at) }
            val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)
            log("next wake ${fmt.format(Date(at))}${if (exact) "" else " (inexact)"}, ${upcoming(now).size} reminder(s) queued", now)
        }
    }

    /** When the pending alarm fires (0 = none armed). */
    val nextWakeAt: Long
        get() = if (enabled) prefs.getLong(KEY_NEXT_WAKE, 0L) else 0L

    /**
     * A short local history of what background reminders did, newest last: times and counts only,
     * never event text. Shown in settings so a missed reminder can be traced without adb.
     */
    fun log(line: String, now: Long = System.currentTimeMillis()) {
        val stamped = SimpleDateFormat("MMM d HH:mm:ss", Locale.US).format(Date(now)) + "  " + line
        val kept = (history() + stamped).takeLast(LOG_LINES)
        prefs.edit { putString(KEY_LOG, kept.joinToString("\n")) }
    }

    fun history(): List<String> = prefs.getString(KEY_LOG, null)?.split('\n')?.filter { it.isNotEmpty() }.orEmpty()

    fun cancel() {
        prefs.edit { remove(KEY_NEXT_WAKE) }
        alarms.cancel(alarmIntent())
    }

    private fun alarmIntent(): PendingIntent = PendingIntent.getBroadcast(
        app, 0,
        Intent(app, WakeReceiver::class.java).setAction(WakeReceiver.ACTION_WAKE),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private companion object {
        const val KEY_ENABLED = "enabled"
        const val KEY_TIMES = "times"
        const val KEY_LAST_REFRESH = "lastRefresh"
        const val KEY_OFFERED = "offered"
        const val KEY_NEXT_WAKE = "nextWake"
        const val KEY_LOG = "log"
        const val LOG_LINES = 60
        const val KEY_INTERVAL = "intervalMinutes"
    }
}
