package io.github.azoff.vimcalt.notify

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.core.net.toUri
import io.github.azoff.vimcalt.R

/**
 * A notification's Join / Directions button: clears the notification, then opens the link (Zoom,
 * Meet, Maps…). Android only auto-cancels a notification for a tap on its body, and a button that
 * opened the link directly never ran any of our code. Invisible; finishes at once. An activity, not
 * a receiver: Android 12+ blocks starting an activity from a notification's broadcast.
 */
class NotificationLinkActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getIntExtra(NotificationBridge.EXTRA_ANDROID_ID, 0)
        if (id != 0) NotificationBridge(this).markRead(id, cancel = true)
        val url = intent.getStringExtra(EXTRA_URL)
        if (url != null && url.startsWith("https://", ignoreCase = true)) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE))
            } catch (_: ActivityNotFoundException) {
                Toast.makeText(this, R.string.notify_no_app, Toast.LENGTH_SHORT).show()
            }
        }
        finish()
    }

    companion object {
        const val EXTRA_URL = "url"
    }
}
