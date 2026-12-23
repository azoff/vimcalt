package io.github.azoff.vimcalunofficial

import android.util.Log

/**
 * Debug-only logging (tag "VAU"; read with `adb logcat -s VAU`). Release builds log nothing.
 * Never pass codes, cookies, tokens, state strings, URLs with queries, or page content.
 */
object VauLog {
    private const val TAG = "VAU"

    fun d(msg: String) {
        if (BuildConfig.DEBUG) Log.d(TAG, msg)
    }

    fun w(msg: String, t: Throwable? = null) {
        if (BuildConfig.DEBUG) Log.w(TAG, msg, t)
    }
}
