package io.github.azoff.vimcalt.notify

import java.net.URLEncoder
import org.json.JSONArray
import org.json.JSONObject

/**
 * The event a reminder is for, as the bundle sends it with `notify.show` (55-reminders): enough
 * to open it, join its call, get directions or e-mail its guests. Lives only in the
 * notification's intents; never stored or logged.
 */
data class NotifyEvent(
    val key: String,
    val cal: String,
    val start: Long?,
    /** https conference link, or null. */
    val conf: String?,
    /** Free-text location, or empty. */
    val loc: String,
    val guests: Boolean,
) {
    /** Google Maps directions; the Maps app takes this link when installed. */
    fun directionsUrl(): String? =
        if (loc.isBlank()) null
        else "https://www.google.com/maps/dir/?api=1&destination=" + URLEncoder.encode(loc, "UTF-8")

    companion object {
        /**
         * One log line on how a notification was matched to its event: by the page's scan, a
         * direct lookup, or not at all, how long that took, and which buttons it got. No titles.
         */
        fun matchLine(body: JSONObject, event: NotifyEvent?, where: String): String {
            val m = body.optJSONObject("match")
            val how = m?.optString("how")?.take(48)?.ifEmpty { null } ?: "unknown"
            val ms = m?.optLong("ms", -1L) ?: -1L
            val got = when {
                event == null -> "no event: no buttons"
                else -> listOfNotNull(
                    "event",
                    if (event.conf != null) "Join" else "no meeting link",
                    if (event.guests) "Email guests" else null,
                    if (event.loc.isNotEmpty()) "Directions" else null,
                ).joinToString(", ")
            }
            return "notification ($where): matched by $how" + (if (ms >= 0) " in ${ms} ms" else "") + "; $got"
        }

        fun parse(obj: JSONObject?): NotifyEvent? {
            if (obj == null) return null
            val key = obj.optString("key").takeIf { it.isNotEmpty() && it.length <= 512 } ?: return null
            val conf = obj.optString("conf").takeIf {
                it.startsWith("https://", ignoreCase = true) && it.length <= 2048
            }
            return NotifyEvent(
                key = key,
                cal = obj.optString("cal").take(512),
                start = if (obj.has("start") && !obj.isNull("start")) obj.optLong("start") else null,
                conf = conf,
                loc = obj.optString("loc").take(300),
                guests = obj.optBoolean("guests", false),
            )
        }
    }
}

/** `bg.schedule {times: [epoch ms, ...]}`. */
object ScheduleMessage {
    fun times(body: JSONObject): List<Long> {
        val arr: JSONArray = body.optJSONArray("times") ?: return emptyList()
        return (0 until minOf(arr.length(), 500)).mapNotNull { i ->
            arr.optLong(i, Long.MIN_VALUE).takeIf { it > 0 }
        }
    }
}
