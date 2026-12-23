package io.github.azoff.vimcalt.update

import org.json.JSONException
import org.json.JSONObject

/** What a verified manifest offers this install (SPEC §8.4). */
data class UpdateOffer(
    val manifest: ReleaseManifest,
    /** A newer APK exists. */
    val apk: Boolean,
    /** A newer bundle exists that this shell can run. */
    val bundle: Boolean,
) {
    val any: Boolean get() = apk || bundle
}

/** Pure decision rules for §8.3–8.5; everything Android-specific stays out of here. */
object UpdatePolicy {

    /** Automatic checks run at most this often (counted from the last successful check). */
    const val AUTO_CHECK_INTERVAL_MS = 6L * 60 * 60 * 1000

    /** A cached bundle must say `ready` this long after page load, or the start counts as failed. */
    const val HEALTH_TIMEOUT_MS = 20_000L

    /** Consecutive failed starts of an unconfirmed cached bundle before it is dropped. */
    const val MAX_FAILED_STARTS = 2

    fun shouldAutoCheck(nowMs: Long, lastSuccessMs: Long): Boolean =
        lastSuccessMs <= 0 || nowMs - lastSuccessMs >= AUTO_CHECK_INTERVAL_MS || nowMs < lastSuccessMs

    /**
     * §8.4. [skippedApkVersionCode]/[skippedBundleVersion]: the user chose "Skip this version"
     * for that version (and so everything up to it); ignored when [manual] is true.
     */
    fun decide(
        manifest: ReleaseManifest,
        installedVersionCode: Int,
        shellApi: Int,
        activeBundleVersion: Int,
        skippedApkVersionCode: Int = 0,
        skippedBundleVersion: Int = 0,
        manual: Boolean = false,
    ): UpdateOffer {
        val apkNewer = manifest.apk.versionCode > installedVersionCode &&
            (manual || manifest.apk.versionCode > skippedApkVersionCode)
        val bundleNewer = manifest.bundle.version > activeBundleVersion &&
            isCompatible(manifest.bundle.minShellApi, shellApi) &&
            (manual || manifest.bundle.version > skippedBundleVersion)
        return UpdateOffer(manifest, apk = apkNewer, bundle = bundleNewer)
    }

    fun isCompatible(minShellApi: Int, shellApi: Int): Boolean = minShellApi in 1..shellApi

    // --- Bundle selection (§8.5) ---------------------------------------------------------

    enum class Selection {
        /** Use the cached bundle. */
        CACHED,

        /** Use the embedded bundle; there is no cached one. */
        EMBEDDED,

        /** Use the embedded bundle and delete the cached one (stale, corrupt or incompatible). */
        EMBEDDED_DROP_CACHE,
    }

    /**
     * [cached] is the `active.json` record (null if none); [cachedSha256] the hash of the file
     * it names as found on disk (null if missing); [cachedHeader] that file's parsed first line.
     */
    fun select(
        embeddedVersion: Int,
        shellApi: Int,
        cached: CachedBundleRecord?,
        cachedSha256: String?,
        cachedHeader: BundleHeader?,
    ): Selection {
        if (cached == null) return Selection.EMBEDDED
        val valid = cachedSha256 != null && cachedSha256 == cached.sha256 &&
            cachedHeader != null && cachedHeader.version == cached.version &&
            isCompatible(cachedHeader.minShellApi, shellApi)
        return when {
            !valid -> Selection.EMBEDDED_DROP_CACHE
            cached.version > embeddedVersion -> Selection.CACHED
            else -> Selection.EMBEDDED_DROP_CACHE
        }
    }

    // --- Health / rollback (§8.5) --------------------------------------------------------

    /** Called when a page start with an unconfirmed cached bundle saw no `ready` in time. */
    fun afterFailedStart(record: CachedBundleRecord): Pair<CachedBundleRecord, Boolean> {
        val next = record.copy(failedStarts = record.failedStarts + 1)
        return next to (!next.confirmed && next.failedStarts >= MAX_FAILED_STARTS)
    }

    /** Called on a `ready` message from the page. */
    fun afterReady(record: CachedBundleRecord, readyBundleVersion: Int): CachedBundleRecord =
        if (readyBundleVersion == record.version) record.copy(confirmed = true, failedStarts = 0) else record
}

/** `filesDir/bundle/active.json`. */
data class CachedBundleRecord(
    val version: Int,
    val sha256: String,
    val confirmed: Boolean = false,
    val failedStarts: Int = 0,
) {
    fun toJson(): String = JSONObject()
        .put("version", version)
        .put("sha256", sha256)
        .put("confirmed", confirmed)
        .put("failedStarts", failedStarts)
        .toString()

    companion object {
        fun parse(json: String?): CachedBundleRecord? = try {
            val o = JSONObject(json ?: return null)
            CachedBundleRecord(
                version = o.getInt("version"),
                sha256 = o.getString("sha256"),
                confirmed = o.optBoolean("confirmed", false),
                failedStarts = o.optInt("failedStarts", 0),
            )
        } catch (_: JSONException) {
            null
        }
    }
}

/** The parts of a GitHub "latest release" response we use. */
data class GithubRelease(val tagName: String, val htmlUrl: String, val assets: Map<String, String>) {
    companion object {
        /** Only download URLs of this repository's releases are accepted. */
        const val DOWNLOAD_PREFIX = "https://github.com/azoff/vimcalt/releases/download/"

        fun parse(json: String): GithubRelease? = try {
            val o = JSONObject(json)
            if (o.optBoolean("draft") || o.optBoolean("prerelease")) {
                null
            } else {
                val assets = LinkedHashMap<String, String>()
                val arr = o.getJSONArray("assets")
                for (i in 0 until arr.length()) {
                    val a = arr.getJSONObject(i)
                    val name = a.getString("name")
                    val url = a.getString("browser_download_url")
                    if (url.startsWith(DOWNLOAD_PREFIX) && url.endsWith("/$name")) assets[name] = url
                }
                GithubRelease(o.getString("tag_name"), o.optString("html_url"), assets)
            }
        } catch (_: JSONException) {
            null
        }
    }
}
