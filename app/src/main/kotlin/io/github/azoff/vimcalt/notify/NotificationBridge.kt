package io.github.azoff.vimcalt.notify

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
import androidx.core.net.toUri
import io.github.azoff.vimcalt.MainActivity
import io.github.azoff.vimcalt.R

/**
 * Notification shim's native side (SPEC §7). Text is displayed and discarded: never stored
 * or logged. With the event a reminder is for ([NotifyEvent]), a tap opens that event and the
 * notification offers Join (conference link), Directions (location) and Email guests (Vimcal's
 * running-late e-mail). Read state is local: a reminder is unread until it is tapped or swiped
 * away; the unread count is the notification number, and the launcher shows its dot while any
 * reminder is in the shade.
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
        ).apply {
            // Pop up with the default sound and a buzz, in ring mode as well as vibrate mode.
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 250, 150, 250)
        }
        val nm = context.getSystemService(NotificationManager::class.java)
        // Channels are immutable once created; the first one had vibration off, so it is replaced.
        nm.deleteNotificationChannel(OLD_CHANNEL_ID)
        nm.createNotificationChannel(channel)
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
    /** Android shows its permission prompt once; after that the state reads "denied" until allowed in settings. */
    fun markPermissionAsked() = prefs.edit { putBoolean(KEY_ASKED, true) }

    fun requestPermission(activity: Activity, requestCode: Int): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || permissionState() != "default") return false
        prefs.edit { putBoolean(KEY_ASKED, true) }
        activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), requestCode)
        return true
    }

    @SuppressLint("MissingPermission") // checked through permissionState()
    fun show(nid: Int, title: String, body: String, tag: String?, pageGeneration: Int, event: NotifyEvent? = null) {
        if (permissionState() != "granted") return
        // A reminder for an event gets a stable id per event and start, so a second page (or a
        // second reminder minute) replaces it instead of stacking a copy.
        val androidId = if (event != null) "${event.key}@${event.start}".hashCode() else androidIdFor(nid, tag)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        fun toApp(action: String) = Intent(context, MainActivity::class.java)
            .setAction(action)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_NID, nid)
            .putExtra(EXTRA_PAGE_GENERATION, pageGeneration)
            .putExtra(EXTRA_ANDROID_ID, androidId)
            .putExtra(EXTRA_EVENT_KEY, event?.key)
            .putExtra(EXTRA_EVENT_CAL, event?.cal)
        val tap = PendingIntent.getActivity(context, androidId, toApp(ACTION_NOTIFICATION_TAP), flags)
        val dismissed = PendingIntent.getBroadcast(
            context, androidId,
            Intent(context, NotificationReadReceiver::class.java).putExtra(EXTRA_ANDROID_ID, androidId),
            flags,
        )
        markUnread(androidId)
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(if (event != null) NotificationCompat.CATEGORY_EVENT else NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setDeleteIntent(dismissed)
            .setNumber(unreadIds().size)
        event?.start?.let { builder.setWhen(it).setShowWhen(true) }
        if (event != null) {
            event.conf?.let { url ->
                builder.addAction(0, context.getString(R.string.notify_join), view(url, androidId, androidId * 4 + 1))
            }
            event.directionsUrl()?.let { url ->
                builder.addAction(0, context.getString(R.string.notify_directions), view(url, androidId, androidId * 4 + 2))
            }
            if (event.guests) {
                val email = PendingIntent.getActivity(context, androidId * 4 + 3, toApp(ACTION_NOTIFICATION_EMAIL), flags)
                builder.addAction(0, context.getString(R.string.notify_email_guests), email)
            }
        }
        manager.notify(androidId, builder.build())
        if (tag != null) tagsByNid[nid] = tag
    }

    /** Opens [url] in the app that owns it (Meet, Zoom, Maps…) or the browser. */
    /** Opens [url] through NotificationLinkActivity, which clears notification [androidId] first. */
    private fun view(url: String, androidId: Int, requestCode: Int): PendingIntent = PendingIntent.getActivity(
        context, requestCode,
        Intent(context, NotificationLinkActivity::class.java)
            .putExtra(NotificationLinkActivity.EXTRA_URL, url)
            .putExtra(EXTRA_ANDROID_ID, androidId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    fun close(nid: Int) {
        manager.cancel(androidIdFor(nid, tagsByNid.remove(nid)))
    }

    // --- Read state (local only: notification ids, nothing about the event) -----------------

    private fun unreadIds(): Set<String> = prefs.getStringSet(KEY_UNREAD, emptySet()).orEmpty()

    private fun markUnread(androidId: Int) {
        prefs.edit { putStringSet(KEY_UNREAD, liveUnread() + androidId.toString()) }
    }

    /** Marks a reminder read (tapped, acted on or swiped away); [cancel] also removes it. */
    fun markRead(androidId: Int, cancel: Boolean = false) {
        if (cancel) manager.cancel(androidId)
        prefs.edit { putStringSet(KEY_UNREAD, liveUnread() - androidId.toString()) }
    }

    /** Unread ids still in the shade: anything the system dropped no longer counts. */
    private fun liveUnread(): Set<String> {
        val active = context.getSystemService(NotificationManager::class.java)
            .activeNotifications.map { it.id.toString() }.toSet()
        return unreadIds().filterTo(HashSet()) { it in active }
    }

    fun unreadCount(): Int = liveUnread().size

    companion object {
        const val CHANNEL_ID = "event_reminders"
        private const val OLD_CHANNEL_ID = "reminders"
        const val ACTION_NOTIFICATION_TAP = "io.github.azoff.vimcalt.action.NOTIFICATION_TAP"
        const val ACTION_NOTIFICATION_EMAIL = "io.github.azoff.vimcalt.action.NOTIFICATION_EMAIL"
        const val EXTRA_NID = "nid"
        const val EXTRA_PAGE_GENERATION = "pageGeneration"
        const val EXTRA_ANDROID_ID = "androidId"
        const val EXTRA_EVENT_KEY = "eventKey"
        const val EXTRA_EVENT_CAL = "eventCal"
        private const val KEY_ASKED = "permissionAsked"
        private const val KEY_UNREAD = "unread"

        /** Stable id: a hash of the tag when there is one, else the page's nid. */
        fun androidIdFor(nid: Int, tag: String?): Int =
            if (tag.isNullOrEmpty()) nid else tag.hashCode()
    }
}
