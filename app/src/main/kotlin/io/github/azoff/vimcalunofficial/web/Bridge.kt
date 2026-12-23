package io.github.azoff.vimcalunofficial.web

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import io.github.azoff.vimcalunofficial.VauLog
import org.json.JSONException
import org.json.JSONObject

/** A decoded bridge message: `{ t: "<type>", id?: n, ...payload }` (SPEC §3.1). */
data class BridgeMessage(val type: String, val body: JSONObject) {
    val id: Int? get() = if (body.has("id")) body.optInt("id") else null

    companion object {
        const val MAX_BYTES = 64 * 1024

        /** Returns null for anything that is not a JSON object with a string `t`. */
        fun parse(data: String?): BridgeMessage? {
            if (data == null || data.length > MAX_BYTES) return null
            val obj = try {
                JSONObject(data)
            } catch (_: JSONException) {
                return null
            }
            val type = obj.opt("t") as? String ?: return null
            if (type.isEmpty()) return null
            return BridgeMessage(type, obj)
        }

        fun encode(type: String, payload: JSONObject = JSONObject()): String =
            JSONObject(payload.toString()).put("t", type).toString()
    }
}

/**
 * Native side of the `VauNative` bridge: a WebMessageListener locked to the app origin and the
 * top frame (never addJavascriptInterface). Messages from other frames or origins are dropped.
 */
class Bridge(private val onMessage: (BridgeMessage) -> Unit) : WebViewCompat.WebMessageListener {

    /** Reply channel to the current top-level document; reset on every main-frame page start. */
    private var replyProxy: JavaScriptReplyProxy? = null

    override fun onPostMessage(
        view: WebView,
        message: WebMessageCompat,
        sourceOrigin: Uri,
        isMainFrame: Boolean,
        replyProxy: JavaScriptReplyProxy,
    ) {
        if (!isMainFrame || sourceOrigin.toString() != NavigationPolicy.APP_ORIGIN) return
        val msg = BridgeMessage.parse(message.data) ?: run {
            VauLog.w("bridge: dropped malformed message")
            return
        }
        this.replyProxy = replyProxy
        onMessage(msg)
    }

    val isConnected: Boolean get() = replyProxy != null

    fun reset() {
        replyProxy = null
    }

    /** Sends a native → JS message; returns false when no page has talked to us yet. */
    @SuppressLint("RequiresFeature") // a proxy only exists if WEB_MESSAGE_LISTENER is supported
    fun send(type: String, payload: JSONObject = JSONObject()): Boolean {
        val proxy = replyProxy ?: return false
        return try {
            proxy.postMessage(BridgeMessage.encode(type, payload))
            true
        } catch (e: IllegalStateException) {
            VauLog.w("bridge: send failed", e)
            false
        }
    }

    companion object {
        const val JS_OBJECT_NAME = "VauNative"
    }
}
