package io.github.azoff.vimcalt.update

import android.content.Context
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.VauLog
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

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

/** The bundle the WebView gets. [source] is "embedded", "cached" or "dev" (debug override). */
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
 * Selects the active inject bundle (SPEC §8.5): the higher version of the embedded asset and
 * a cached, verified download (`filesDir/bundle/inject-<v>.js` + `active.json`), plus the
 * debug-only override `files/dev-inject.js` on external app storage (§9.3). Also installs
 * verified downloads (§8.4) and keeps the health record used for rollback.
 */
class BundleStore(private val context: Context) {

    private val dir: File get() = File(context.filesDir, DIR)
    private val recordFile: File get() = File(dir, RECORD)

    fun active(): ActiveBundle {
        if (BuildConfig.DEBUG) devOverride()?.let { return it }
        val embedded = embedded()
        val record = readRecord()
        val file = record?.let { cachedFile(it.version) }
        val bytes = file?.takeIf { it.isFile && it.length() <= ReleaseManifest.MAX_BUNDLE_BYTES }?.let {
            try {
                it.readBytes()
            } catch (e: Exception) {
                VauLog.w("cached bundle unreadable", e)
                null
            }
        }
        val code = bytes?.toString(Charsets.UTF_8)
        val selection = UpdatePolicy.select(
            embeddedVersion = embedded.version,
            shellApi = BuildConfig.SHELL_API,
            cached = record,
            cachedSha256 = bytes?.let { Hashes.sha256Hex(it) },
            cachedHeader = code?.let { BundleHeader.parse(it) },
        )
        return when (selection) {
            UpdatePolicy.Selection.CACHED -> ActiveBundle(SOURCE_CACHED, code!!, BundleHeader.parse(code))
            UpdatePolicy.Selection.EMBEDDED -> {
                if (record == null) clearCache() // stray files without a record
                embedded
            }
            UpdatePolicy.Selection.EMBEDDED_DROP_CACHE -> {
                VauLog.d("dropping cached bundle v${record?.version} (stale, corrupt or incompatible)")
                clearCache()
                embedded
            }
        }
    }

    fun embedded(): ActiveBundle {
        val code = context.assets.open(EMBEDDED_ASSET).bufferedReader().use { it.readText() }
        return ActiveBundle(SOURCE_EMBEDDED, code, BundleHeader.parse(code))
    }

    /**
     * Installs a downloaded bundle whose bytes were already checked against the signed manifest
     * (size, sha256). Checks the header, writes atomically, then points `active.json` at it.
     */
    fun install(bytes: ByteArray, expected: ReleaseManifest.Bundle): Boolean {
        val sha = Hashes.sha256Hex(bytes)
        if (bytes.size.toLong() != expected.size || sha != expected.sha256) return false
        val header = BundleHeader.parse(bytes.toString(Charsets.UTF_8)) ?: return false
        if (header.version != expected.version || !UpdatePolicy.isCompatible(header.minShellApi, BuildConfig.SHELL_API)) {
            return false
        }
        return try {
            dir.mkdirs()
            val target = cachedFile(expected.version)
            writeAtomically(target, bytes)
            writeAtomically(recordFile, CachedBundleRecord(expected.version, sha).toJson().toByteArray())
            dir.listFiles()?.filter { it.name.startsWith("inject-") && it != target }?.forEach { it.delete() }
            true
        } catch (e: Exception) {
            VauLog.w("bundle install failed", e)
            false
        }
    }

    fun readRecord(): CachedBundleRecord? = try {
        if (recordFile.isFile) CachedBundleRecord.parse(recordFile.readText()) else null
    } catch (_: Exception) {
        null
    }

    fun writeRecord(record: CachedBundleRecord) {
        try {
            writeAtomically(recordFile, record.toJson().toByteArray())
        } catch (e: Exception) {
            VauLog.w("bundle record write failed", e)
        }
    }

    /** "Reset bundle to embedded". */
    fun clearCache() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private fun cachedFile(version: Int) = File(dir, "inject-$version.js")

    private fun writeAtomically(target: File, bytes: ByteArray) {
        val tmp = File(target.parentFile, target.name + ".tmp")
        FileOutputStream(tmp).use {
            it.write(bytes)
            it.fd.sync()
        }
        if (!tmp.renameTo(target)) {
            tmp.delete()
            throw IOException("rename failed: ${target.name}")
        }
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
        return ActiveBundle(SOURCE_DEV, code, header)
    }

    companion object {
        const val EMBEDDED_ASSET = "inject.js"
        const val DEV_FILE = "dev-inject.js"
        const val SOURCE_EMBEDDED = "embedded"
        const val SOURCE_CACHED = "cached"
        const val SOURCE_DEV = "dev"
        private const val DIR = "bundle"
        private const val RECORD = "active.json"
    }
}
