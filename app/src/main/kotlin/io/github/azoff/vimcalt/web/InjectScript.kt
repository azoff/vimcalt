package io.github.azoff.vimcalt.web

import org.json.JSONObject

/** Boot config handed to the bundle before any page script runs (SPEC §3.1). */
data class BootConfig(
    val shellApi: Int,
    val shellVersion: String,
    val bundleVersion: Int,
    val bundleSource: String,
    /** "desktop" for exactly one page load after a method-A sign-in, else null. */
    val authRelay: String?,
    /** "default" | "granted" | "denied". */
    val notificationPermission: String,
    /** Background reminders are switched on: the page sends its reminder times (SPEC §7.2). */
    val bgReminders: Boolean = false,
    /** This page runs headless for a background-reminder wake, with no activity on screen. */
    val background: Boolean = false,
    /** System-bar insets in CSS px ({top, right, bottom, left}) the page pads for (edge to edge). */
    val insets: JSONObject? = null,
) {
    fun toJson(): String = JSONObject()
        .put("shellApi", shellApi)
        .put("shellVersion", shellVersion)
        .put("bundleVersion", bundleVersion)
        .put("bundleSource", bundleSource)
        .put("authRelay", authRelay ?: JSONObject.NULL)
        .put("notificationPermission", notificationPermission)
        .put("bgReminders", bgReminders)
        .put("background", background)
        .put("insets", insets ?: JSONObject.NULL)
        .toString()
}

/** Builds the single document-start script: [probe] + boot config + [spike] + bundle. */
object InjectScript {
    fun assemble(boot: BootConfig, bundle: String, spike: Boolean, probe: Boolean): String = buildString {
        if (probe) append(SpikeScripts.ENV_PROBE).append('\n')
        append("window.__VAU_BOOT = ").append(boot.toJson()).append(";\n")
        if (spike) append(SpikeScripts.ROUTE_GUARD_AND_AUTH_RELAY).append('\n')
        append(bundle)
        append('\n')
    }
}
