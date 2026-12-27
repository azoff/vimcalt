package io.github.azoff.vimcalt.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** A reminder was swiped away: it counts as read. */
class NotificationReadReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra(NotificationBridge.EXTRA_ANDROID_ID, 0)
        if (id != 0) NotificationBridge(context).markRead(id)
    }
}
