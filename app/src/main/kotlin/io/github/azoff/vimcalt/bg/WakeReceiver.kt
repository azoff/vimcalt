package io.github.azoff.vimcalt.bg

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import io.github.azoff.vimcalt.VauLog

/** The background-reminder alarm, plus the system events after which the alarm must be re-armed. */
class WakeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val bg = BackgroundReminders(context)
        if (!bg.enabled) return bg.cancel()
        when (intent.action) {
            ACTION_WAKE -> {
                // An exact alarm lets the app start a foreground service from the background.
                bg.log("alarm fired")
                try {
                    context.startForegroundService(Intent(context, BackgroundPageService::class.java))
                } catch (e: IllegalStateException) {
                    VauLog.w("bg: could not start the page service: ${e.javaClass.simpleName}")
                    bg.log("could not start the background page: ${e.javaClass.simpleName}")
                    bg.schedule()
                }
            }
            else -> {
                bg.log("re-arm after ${intent.action?.substringAfterLast('.')}")
                bg.schedule() // boot, app update, exact-alarm permission changed
            }
        }
    }

    companion object {
        const val ACTION_WAKE = "io.github.azoff.vimcalt.action.BG_WAKE"
    }
}
