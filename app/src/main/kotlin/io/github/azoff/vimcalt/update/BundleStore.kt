package io.github.azoff.vimcalt.update

import android.content.Context
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.VauLog
import java.io.File

/** Parsed first line of an inject bundle (SPEC §5): `/* … inject bundle v<N> (minShellApi <M>) */`. */
data class BundleHeader(val version: Int, val minShellApi: Int) {
    companion object {
        // "vimcalt" since the rename; the pre-rename prefix stays accepted so either bundle loads.
        private val HEADER = Regex("""^/\* (?:vimcalt|vimcal-android-unofficial) inject bundle v(\d+) \(minShellApi (\d+)\) \*/""")

        fun parse(source: String): BundleHeader? {
            val first = source.lineSequence().firstOrNull() ?: return null
            val m = HEADER.find(first.trimStart('\uFEFF')) ?: return null
            val version = m.groupValues[1].toIntOrNull() ?: return null
            val minApi = m.groupValues[2].toIntOrNull() ?: return null
            return BundleHeader(version, minApi)
        }
    }
}

/** The bundle the WebView gets. [source] is "embedded", "cached" (M6) or "dev" (debug override). */
data class ActiveBundle(
    val source: String,
    val code: String,
    /** Null for the build-time placeholder or an unparseable file. */
    val header: BundleHeader?,
) {
    val version: Int get() = header?.version ?: 0
    val isPlaceholder: Boolean get() = header == null
}

/**
 * Selects the active inject bundle. M1 scope: the embedded asset, plus the debug-only
 * override `files/dev-inject.js` on external app storage (SPEC §9.3). Cached, verified
 * downloads and rollback (§8.4–8.5) arrive with the update checker in M6.
 */
class BundleStore(private val context: Context) {

    fun active(): ActiveBundle {
        if (BuildConfig.DEBUG) devOverride()?.let { return it }
        val code = context.assets.open(EMBEDDED_ASSET).bufferedReader().use { it.readText() }
        return ActiveBundle("embedded", code, BundleHeader.parse(code))
    }

    private fun devOverride(): ActiveBundle? {
        val file = context.getExternalFilesDir(null)?.let { File(it, DEV_FILE) } ?: return null
        if (!file.isFile) return null
        val code = try {
            file.readText()
        } catch (e: Exception) {
            VauLog.w("dev bundle unreadable", e)
            return null
        }
        val header = BundleHeader.parse(code)
        if (header != null && header.minShellApi > BuildConfig.SHELL_API) {
            VauLog.w("dev bundle needs shell API ${header.minShellApi}; ignoring it")
            return null
        }
        VauLog.d("using debug bundle override $DEV_FILE (v${header?.version})")
        return ActiveBundle("dev", code, header)
    }

    companion object {
        const val EMBEDDED_ASSET = "inject.js"
        const val DEV_FILE = "dev-inject.js"
    }
}
