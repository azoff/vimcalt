package io.github.azoff.vimcalt.update

import org.json.JSONException
import org.json.JSONObject
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.util.Base64

/** A release tag `v<MAJOR>.<MINOR>.<BUNDLE>` (SPEC §8.1). */
data class ReleaseTag(val major: Int, val minor: Int, val bundle: Int) {
    val versionName: String get() = "$major.$minor"
    val versionCode: Int get() = versionCode(major, minor)

    override fun toString() = "v$major.$minor.$bundle"

    companion object {
        private val TAG = Regex("""^v(\d{1,4})\.(\d{1,3})\.(\d{1,6})$""")

        fun parse(tag: String): ReleaseTag? {
            val m = TAG.matchEntire(tag) ?: return null
            val (major, minor, bundle) = m.destructured
            return ReleaseTag(major.toInt(), minor.toInt(), bundle.toInt())
        }

        /** `versionCode = MAJOR*1000 + MINOR`; minor must stay below 1000. */
        fun versionCode(major: Int, minor: Int): Int = major * 1000 + minor
    }
}

/** The signed `manifest.json` of a release (SPEC §8.2). Construct with [parse]. */
data class ReleaseManifest(
    val tag: ReleaseTag,
    val apk: Apk,
    val bundle: Bundle,
) {
    data class Apk(
        val versionCode: Int,
        val versionName: String,
        val shellApi: Int,
        val asset: String,
        val size: Long,
        val sha256: String,
    )

    data class Bundle(
        val version: Int,
        val minShellApi: Int,
        val asset: String,
        val size: Long,
        val sha256: String,
    )

    companion object {
        const val SCHEMA = 1
        const val MAX_MANIFEST_BYTES = 64 * 1024
        const val MAX_BUNDLE_BYTES = 1024 * 1024
        const val MAX_APK_BYTES = 64L * 1024 * 1024

        private val SHA256_HEX = Regex("^[0-9a-f]{64}$")
        private val ASSET_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")

        /**
         * Parses and sanity-checks a manifest. Returns null for anything malformed or
         * self-inconsistent (tag vs versions, sizes out of range, bad hashes or asset names).
         * Only call this on bytes whose signature has already been verified.
         */
        fun parse(json: String): ReleaseManifest? = try {
            parseOrThrow(json)
        } catch (_: JSONException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }

        private fun parseOrThrow(json: String): ReleaseManifest? {
            if (json.length > MAX_MANIFEST_BYTES) return null
            val root = JSONObject(json)
            if (root.getInt("schema") != SCHEMA) return null
            val tag = ReleaseTag.parse(root.getString("tag")) ?: return null

            val a = root.getJSONObject("apk")
            val apk = Apk(
                versionCode = a.getInt("versionCode"),
                versionName = a.getString("versionName"),
                shellApi = a.getInt("shellApi"),
                asset = a.getString("asset"),
                size = a.getLong("size"),
                sha256 = a.getString("sha256").lowercase(),
            )
            val b = root.getJSONObject("bundle")
            val bundle = Bundle(
                version = b.getInt("version"),
                minShellApi = b.getInt("minShellApi"),
                asset = b.getString("asset"),
                size = b.getLong("size"),
                sha256 = b.getString("sha256").lowercase(),
            )

            val ok = apk.versionCode == tag.versionCode && apk.versionName == tag.versionName &&
                bundle.version == tag.bundle && bundle.version > 0 &&
                apk.shellApi > 0 && bundle.minShellApi > 0 &&
                apk.size in 1..MAX_APK_BYTES && bundle.size in 1..MAX_BUNDLE_BYTES.toLong() &&
                SHA256_HEX.matches(apk.sha256) && SHA256_HEX.matches(bundle.sha256) &&
                ASSET_NAME.matches(apk.asset) && ASSET_NAME.matches(bundle.asset) &&
                apk.asset.endsWith(".apk") && bundle.asset.endsWith(".js")
            return if (ok) ReleaseManifest(tag, apk, bundle) else null
        }
    }
}

/**
 * Verifies `manifest.json.sig` (base64 signature of the exact manifest bytes) against the
 * public keys of the app's own signing certificates (SPEC §8.3, §8.6). RSA keys use
 * SHA256withRSA (the documented scheme); EC keys use SHA256withECDSA, which is what
 * `openssl dgst -sha256 -sign` produces for an EC key.
 */
object ManifestSignature {
    const val MAX_SIG_BYTES = 64 * 1024

    fun verify(manifest: ByteArray, signatureBase64: String, keys: Collection<PublicKey>): Boolean {
        if (keys.isEmpty() || signatureBase64.length > MAX_SIG_BYTES) return false
        val sig = try {
            Base64.getMimeDecoder().decode(signatureBase64.trim())
        } catch (_: IllegalArgumentException) {
            return false
        }
        if (sig.isEmpty()) return false
        return keys.any { key -> verifyOne(manifest, sig, key) }
    }

    private fun verifyOne(data: ByteArray, sig: ByteArray, key: PublicKey): Boolean {
        val algorithm = when (key.algorithm) {
            "RSA" -> "SHA256withRSA"
            "EC" -> "SHA256withECDSA"
            else -> return false
        }
        return try {
            Signature.getInstance(algorithm).run {
                initVerify(key)
                update(data)
                verify(sig)
            }
        } catch (_: Exception) {
            false
        }
    }

    /** Public keys of DER-encoded X.509 certificates (as `Signature.toByteArray()` gives them). */
    fun publicKeys(certificates: List<ByteArray>): List<PublicKey> {
        val factory = CertificateFactory.getInstance("X.509")
        return certificates.mapNotNull { der ->
            try {
                factory.generateCertificate(der.inputStream()).publicKey
            } catch (_: Exception) {
                null
            }
        }
    }
}

object Hashes {
    fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
