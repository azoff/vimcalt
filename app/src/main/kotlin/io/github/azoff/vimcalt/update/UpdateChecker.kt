package io.github.azoff.vimcalt.update

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import androidx.core.content.edit
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.VauLog
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.PublicKey
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/**
 * GitHub Releases → signed manifest → verify → offer (SPEC §8.3–8.4). All network work runs on
 * one background thread; callbacks arrive on the main thread. Nothing here blocks startup.
 */
class UpdateChecker(private val context: Context, private val bundleStore: BundleStore) {

    sealed interface Result {
        data class Offer(val offer: UpdateOffer) : Result
        data object UpToDate : Result
        data object NotDue : Result
        data object NoRelease : Result
        data object BadSignature : Result
        data object Failed : Result
    }

    private val prefs: SharedPreferences = context.getSharedPreferences("update", Context.MODE_PRIVATE)
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    var skippedApkVersionCode: Int
        get() = prefs.getInt(KEY_SKIP_APK, 0)
        set(v) = prefs.edit { putInt(KEY_SKIP_APK, v) }

    var skippedBundleVersion: Int
        get() = prefs.getInt(KEY_SKIP_BUNDLE, 0)
        set(v) = prefs.edit { putInt(KEY_SKIP_BUNDLE, v) }

    /** Checks for a release. Automatic checks ([manual] false) are rate-limited and honour "skip". */
    fun check(manual: Boolean, activeBundleVersion: Int, callback: (Result) -> Unit) {
        val now = System.currentTimeMillis()
        if (!manual && !UpdatePolicy.shouldAutoCheck(now, prefs.getLong(KEY_LAST_SUCCESS, 0))) {
            callback(Result.NotDue)
            return
        }
        executor.execute {
            val result = try {
                fetchManifest(now)?.let { manifest ->
                    val offer = UpdatePolicy.decide(
                        manifest = manifest,
                        installedVersionCode = BuildConfig.VERSION_CODE,
                        shellApi = BuildConfig.SHELL_API,
                        activeBundleVersion = activeBundleVersion,
                        skippedApkVersionCode = skippedApkVersionCode,
                        skippedBundleVersion = skippedBundleVersion,
                        manual = manual,
                    )
                    if (offer.any) Result.Offer(offer) else Result.UpToDate
                } ?: Result.NoRelease
            } catch (e: SignatureException) {
                VauLog.w("update: ${e.message}")
                Result.BadSignature
            } catch (e: Exception) {
                VauLog.w("update: check failed: ${e.javaClass.simpleName}")
                Result.Failed
            }
            main.post { callback(result) }
        }
    }

    /** Downloads, verifies and installs the manifest's bundle; true if it is now cached. */
    fun downloadBundle(manifest: ReleaseManifest, callback: (Boolean) -> Unit) {
        executor.execute {
            val ok = try {
                val url = assetUrl(manifest.bundle.asset) ?: throw IOException("no bundle asset")
                val bytes = get(url, ReleaseManifest.MAX_BUNDLE_BYTES.toLong()).body
                bundleStore.install(bytes, manifest.bundle).also {
                    if (!it) VauLog.w("update: bundle rejected (size, hash or header mismatch)")
                }
            } catch (e: Exception) {
                VauLog.w("update: bundle download failed: ${e.javaClass.simpleName}")
                false
            }
            main.post { callback(ok) }
        }
    }

    /** Downloads the manifest's APK to the cache and checks size + sha256; null on failure. */
    fun downloadApk(manifest: ReleaseManifest, callback: (File?) -> Unit) {
        executor.execute {
            val dir = ApkInstaller.dir(context).apply { mkdirs() }
            val target = File(dir, manifest.apk.asset)
            val tmp = File(dir, manifest.apk.asset + ".part")
            val file = try {
                val url = assetUrl(manifest.apk.asset) ?: throw IOException("no APK asset")
                val digest = MessageDigest.getInstance("SHA-256")
                val size = FileOutputStream(tmp).use { out -> stream(url, manifest.apk.size, out, digest) }
                val sha = digest.digest().joinToString("") { "%02x".format(it) }
                if (size != manifest.apk.size || sha != manifest.apk.sha256) throw IOException("APK size/hash mismatch")
                if (!tmp.renameTo(target)) throw IOException("rename failed")
                target
            } catch (e: Exception) {
                VauLog.w("update: APK download failed: ${e.javaClass.simpleName}: ${e.message}")
                tmp.delete()
                null
            }
            main.post { callback(file) }
        }
    }

    /** Cold-start housekeeping: old downloaded APKs are never needed again. */
    fun deleteDownloadedApks() {
        executor.execute { ApkInstaller.dir(context).listFiles()?.forEach { it.delete() } }
    }

    // --- Internals ---------------------------------------------------------------------------

    private class SignatureException(msg: String) : Exception(msg)

    private data class Response(val code: Int, val body: ByteArray, val etag: String?)

    /** Returns the verified manifest of the latest release, or null if there is no release. */
    private fun fetchManifest(now: Long): ReleaseManifest? {
        val storedEtag = prefs.getString(KEY_ETAG, null)
        val haveCache = prefs.getString(KEY_MANIFEST, null) != null
        val release = get(
            LATEST_URL, MAX_RELEASE_JSON,
            etag = storedEtag.takeIf { haveCache },
            accept = "application/vnd.github+json",
            allowNotFound = true,
        )
        if (release.code == HttpURLConnection.HTTP_NOT_FOUND) return null

        if (release.code == HttpURLConnection.HTTP_NOT_MODIFIED) {
            val manifest = verified(prefs.getString(KEY_MANIFEST, "")!!, prefs.getString(KEY_SIG, "")!!)
            prefs.edit { putLong(KEY_LAST_SUCCESS, now) }
            return manifest
        }

        val info = GithubRelease.parse(release.body.toString(Charsets.UTF_8)) ?: return null
        val manifestUrl = info.assets[MANIFEST_ASSET] ?: return null
        val sigUrl = info.assets[SIG_ASSET] ?: return null
        val manifestText = get(manifestUrl, ReleaseManifest.MAX_MANIFEST_BYTES.toLong()).body.toString(Charsets.UTF_8)
        val sigText = get(sigUrl, ManifestSignature.MAX_SIG_BYTES.toLong()).body.toString(Charsets.UTF_8)
        val manifest = verified(manifestText, sigText)
        if (manifest.tag.toString() != info.tagName) throw SignatureException("manifest tag does not match the release")
        prefs.edit {
            putString(KEY_MANIFEST, manifestText)
            putString(KEY_SIG, sigText)
            putString(KEY_ASSETS, JSONObject(info.assets as Map<*, *>).toString())
            putString(KEY_ETAG, release.etag)
            putLong(KEY_LAST_SUCCESS, now)
        }
        return manifest
    }

    private fun verified(manifestText: String, sigText: String): ReleaseManifest {
        if (!ManifestSignature.verify(manifestText.toByteArray(Charsets.UTF_8), sigText, signingKeys)) {
            throw SignatureException("manifest signature does not match this app's signing key")
        }
        return ReleaseManifest.parse(manifestText) ?: throw SignatureException("signed manifest is malformed")
    }

    private fun assetUrl(name: String): String? {
        val json = prefs.getString(KEY_ASSETS, null) ?: return null
        return try {
            JSONObject(json).optString(name).takeIf { it.startsWith(GithubRelease.DOWNLOAD_PREFIX) }
        } catch (_: Exception) {
            null
        }
    }

    private val signingKeys: List<PublicKey> by lazy {
        val info = context.packageManager
            .getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            .signingInfo ?: return@lazy emptyList()
        // The current signer(s) only; certificates rotated away from are not trusted.
        ManifestSignature.publicKeys(info.apkContentsSigners.map { it.toByteArray() })
    }

    private fun open(url: String, etag: String? = null, accept: String? = null): HttpsURLConnection {
        val conn = URL(url).openConnection() as? HttpsURLConnection ?: throw IOException("not https")
        conn.connectTimeout = TIMEOUT_MS
        conn.readTimeout = TIMEOUT_MS
        conn.instanceFollowRedirects = true // https → https only (HttpURLConnection never changes protocol)
        conn.useCaches = false
        conn.setRequestProperty("User-Agent", "Vimcalt-Updater")
        accept?.let { conn.setRequestProperty("Accept", it) }
        etag?.let { conn.setRequestProperty("If-None-Match", it) }
        return conn
    }

    private fun get(
        url: String,
        max: Long,
        etag: String? = null,
        accept: String? = null,
        allowNotFound: Boolean = false,
    ): Response {
        val conn = open(url, etag, accept)
        try {
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_NOT_MODIFIED || (allowNotFound && code == HttpURLConnection.HTTP_NOT_FOUND)) {
                return Response(code, ByteArray(0), null)
            }
            if (code != HttpURLConnection.HTTP_OK) throw IOException("HTTP $code")
            if (conn.url.protocol != "https") throw IOException("redirected off https")
            val out = ByteArrayOutputStream()
            conn.inputStream.use { copyCapped(it, out, max, null) }
            return Response(code, out.toByteArray(), conn.getHeaderField("ETag"))
        } finally {
            conn.disconnect()
        }
    }

    private fun stream(url: String, max: Long, out: OutputStream, digest: MessageDigest): Long {
        val conn = open(url)
        try {
            if (conn.responseCode != HttpURLConnection.HTTP_OK) throw IOException("HTTP ${conn.responseCode}")
            return conn.inputStream.use { copyCapped(it, out, max, digest) }
        } finally {
            conn.disconnect()
        }
    }

    private fun copyCapped(input: InputStream, out: OutputStream, max: Long, digest: MessageDigest?): Long {
        val buf = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            total += n
            if (total > max) throw IOException("response larger than $max bytes")
            out.write(buf, 0, n)
            digest?.update(buf, 0, n)
        }
        return total
    }

    companion object {
        const val LATEST_URL = "https://api.github.com/repos/azoff/vimcalt/releases/latest"
        const val MANIFEST_ASSET = "manifest.json"
        const val SIG_ASSET = "manifest.json.sig"
        private const val MAX_RELEASE_JSON = 1024L * 1024
        private const val TIMEOUT_MS = 20_000

        private const val KEY_LAST_SUCCESS = "lastSuccessMs"
        private const val KEY_ETAG = "etag"
        private const val KEY_MANIFEST = "manifest"
        private const val KEY_SIG = "manifestSig"
        private const val KEY_ASSETS = "assets"
        private const val KEY_SKIP_APK = "skipApkVersionCode"
        private const val KEY_SKIP_BUNDLE = "skipBundleVersion"
    }
}
