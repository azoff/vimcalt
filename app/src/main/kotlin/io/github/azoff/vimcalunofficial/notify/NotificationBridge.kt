package io.github.azoff.vimcalunofficial.notify

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import io.github.azoff.vimcalunofficial.MainActivity
import io.github.azoff.vimcalunofficial.R

/**
 * Notification shim's native side (SPEC §7). Text is displayed and discarded: never stored
 * or logged.
 */
class NotificationBridge(private val context: Context) {

    private val manager = NotificationManagerCompat.from(context)
    private val prefs = context.getSharedPreferences("notify", Context.MODE_PRIVATE)
    private val tagsByNid = HashMap<Int, String>()

    init {
        val channel = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.notification_channel_reminders),
            NotificationManager.IMPORTANCE_HIGH,
        )
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    /** Web-style permission state: "granted" | "denied" | "default". */
    fun permissionState(): String {
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return when {
            granted && manager.areNotificationsEnabled() -> "granted"
            granted -> "denied" // notifications switched off in system settings
            prefs.getBoolean(KEY_ASKED, false) -> "denied"
            else -> "default"
        }
    }

    /** Asks for POST_NOTIFICATIONS when needed; returns false if no prompt was shown. */
    fun requestPermission(activity: Activity, requestCode: Int): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || permissionState() != "default") return false
        prefs.edit { putBoolean(KEY_ASKED, true) }
        activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), requestCode)
        return true
    }

    @SuppressLint("MissingPermission") // checked through permissionState()
    fun show(nid: Int, title: String, body: String, tag: String?, pageGeneration: Int) {
        if (permissionState() != "granted") return
        val tap = Intent(context, MainActivity::class.java)
            .setAction(ACTION_NOTIFICATION_TAP)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_NID, nid)
            .putExtra(EXTRA_PAGE_GENERATION, pageGeneration)
        val androidId = androidIdFor(nid, tag)
        val pending = PendingIntent.getActivity(
            context, androidId, tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        manager.notify(androidId, notification)
        if (tag != null) tagsByNid[nid] = tag
    }

    fun close(nid: Int) {
        manager.cancel(androidIdFor(nid, tagsByNid.remove(nid)))
    }

    companion object {
        const val CHANNEL_ID = "reminders"
        const val ACTION_NOTIFICATION_TAP = "io.github.azoff.vimcalunofficial.action.NOTIFICATION_TAP"
        const val EXTRA_NID = "nid"
        const val EXTRA_PAGE_GENERATION = "pageGeneration"
        private const val KEY_ASKED = "permissionAsked"

        /** Stable id: a hash of the tag when there is one, else the page's nid. */
        fun androidIdFor(nid: Int, tag: String?): Int =
            if (tag.isNullOrEmpty()) nid else tag.hashCode()
    }
}
