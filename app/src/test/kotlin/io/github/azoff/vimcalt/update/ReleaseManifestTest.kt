package io.github.azoff.vimcalt.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

class ReleaseManifestTest {
    private val sha = "a".repeat(64)

    private fun manifest(
        tag: String = "v1.2.17",
        versionCode: Int = 1002,
        versionName: String = "1.2",
        bundleVersion: Int = 17,
        minShellApi: Int = 1,
        apkAsset: String = "vimcalt-1.2.apk",
        bundleSha: String = sha,
    ) = """
        {
          "schema": 1,
          "tag": "$tag",
          "apk":    { "versionCode": $versionCode, "versionName": "$versionName", "shellApi": 1,
                      "asset": "$apkAsset", "size": 1234567, "sha256": "$sha" },
          "bundle": { "version": $bundleVersion, "minShellApi": $minShellApi,
                      "asset": "inject.js", "size": 23456, "sha256": "$bundleSha" }
        }
    """.trimIndent()

    @Test fun parsesSpecExample() {
        val m = ReleaseManifest.parse(manifest())!!
        assertEquals(ReleaseTag(1, 2, 17), m.tag)
        assertEquals(1002, m.apk.versionCode)
        assertEquals("vimcalt-1.2.apk", m.apk.asset)
        assertEquals(17, m.bundle.version)
        assertEquals(1, m.bundle.minShellApi)
        assertEquals(23456L, m.bundle.size)
    }

    @Test fun rejectsInconsistentOrMalformed() {
        assertNull(ReleaseManifest.parse(manifest(tag = "v1.2.18")))
        assertNull(ReleaseManifest.parse(manifest(versionCode = 1003)))
        assertNull(ReleaseManifest.parse(manifest(versionName = "1.3")))
        assertNull(ReleaseManifest.parse(manifest(bundleVersion = 16)))
        assertNull(ReleaseManifest.parse(manifest(minShellApi = 0)))
        assertNull(ReleaseManifest.parse(manifest(apkAsset = "../evil.apk")))
        assertNull(ReleaseManifest.parse(manifest(bundleSha = "xyz")))
        assertNull(ReleaseManifest.parse(manifest().replace("\"schema\": 1", "\"schema\": 2")))
        assertNull(ReleaseManifest.parse("{}"))
        assertNull(ReleaseManifest.parse("not json"))
        assertNull(ReleaseManifest.parse(manifest().replace("23456", "99999999")))
    }

    @Test fun parsesTags() {
        assertEquals(ReleaseTag(1, 0, 4), ReleaseTag.parse("v1.0.4"))
        assertEquals(1000, ReleaseTag.parse("v1.0.4")!!.versionCode)
        assertEquals("1.0", ReleaseTag.parse("v1.0.4")!!.versionName)
        assertEquals("v1.0.4", ReleaseTag(1, 0, 4).toString())
        assertNull(ReleaseTag.parse("1.0.4"))
        assertNull(ReleaseTag.parse("v1.0"))
        assertNull(ReleaseTag.parse("v1.0.4-rc1"))
        assertNull(ReleaseTag.parse("v1.1000.4"))
    }

    @Test fun signatureRsaAndEc() {
        val data = manifest().toByteArray()
        for ((alg, sigAlg) in listOf("RSA" to "SHA256withRSA", "EC" to "SHA256withECDSA")) {
            val kp = KeyPairGenerator.getInstance(alg).apply { initialize(if (alg == "RSA") 2048 else 256) }.generateKeyPair()
            val other = KeyPairGenerator.getInstance(alg).apply { initialize(if (alg == "RSA") 2048 else 256) }.generateKeyPair()
            val sig = Signature.getInstance(sigAlg).run {
                initSign(kp.private); update(data); Base64.getEncoder().encodeToString(sign())
            }
            assertTrue(ManifestSignature.verify(data, sig, listOf(kp.public)))
            assertTrue(ManifestSignature.verify(data, sig + "\n", listOf(other.public, kp.public)))
            assertFalse(ManifestSignature.verify(data, sig, listOf(other.public)))
            assertFalse(ManifestSignature.verify(data + 0x20, sig, listOf(kp.public)))
            assertFalse(ManifestSignature.verify(data, sig, emptyList()))
            assertFalse(ManifestSignature.verify(data, "!!!not base64", listOf(kp.public)))
            assertFalse(ManifestSignature.verify(data, "", listOf(kp.public)))
        }
    }

    /** Signature made by tools/sign-manifest.sh (keytool PKCS12 + openssl) with a throwaway test key. */
    @Test fun signatureFromReleaseTooling() {
        val keys = ManifestSignature.publicKeys(listOf(Base64.getDecoder().decode(FIXTURE_CERT)))
        assertEquals(1, keys.size)
        assertTrue(ManifestSignature.verify(FIXTURE_MANIFEST.toByteArray(), FIXTURE_SIG, keys))
        assertFalse(ManifestSignature.verify(FIXTURE_MANIFEST.replace("4", "5").toByteArray(), FIXTURE_SIG, keys))
        assertTrue(ManifestSignature.publicKeys(listOf(byteArrayOf(1, 2, 3))).isEmpty())
    }

    @Test fun sha256() {
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", Hashes.sha256Hex(ByteArray(0)))
        assertNotNull(Hashes.sha256Hex("x".toByteArray()))
    }

    private companion object {
        const val FIXTURE_MANIFEST = "{\n  \"schema\": 1,\n  \"tag\": \"v1.0.4\"\n}\n"
        const val FIXTURE_SIG = "n2qQiFbadEh8cdQ04wK/V6FCwVPRyFXuOyUK/Obh0HaFuacOb+wQDS+hjS0Y2MOoUsM27uw2hGyoWr3XN9MkVVJ22wjJrKyvgZzv+fLOl8b00/IP/ipziElSLAbwdLLvFAnI6SXQFhem2QsIsPGdGEZuXHx6gh3BwLB5pC03FoGW4HNNbuD4ZeLyQ5k8Fruc32QocMS0Ka2nJBUUBaxvMRMpFm0xpb/RDKrOq1W0VX0kcIF7t5LYCBSRjdluM+YgkscOw4OYxhIIQqE5b9/UMHkWtGIit8m0Tct1Y8ovJ0y+wWQ+oRRNbEEvgpQkbwbri0S69i/9mfliZEJBBedCVA=="
        const val FIXTURE_CERT =
            "MIIC1DCCAbygAwIBAgIJAMxB3ovRxsbsMA0GCSqGSIb3DQEBCwUAMBcxFTATBgNVBAMTDHZpbWNh" +
            "bHQtdGVzdDAgFw0yNjEyMjMyMzQ4MjZaGA8yMTI2MTEyOTIzNDgyNlowFzEVMBMGA1UEAxMMdmlt" +
            "Y2FsdC10ZXN0MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuFsbNuW3tE6S8ScdC2fl" +
            "BalOWbb+TOOF6eDoe74s+ogpqQxH7j1ig5KjXE3fT/A1p4O0V24wY9VVjIaa49Z5nsu4fA2gAoXR" +
            "7Z/kAfGp7xSNGguuwwYRDKYvOpvA1Po/u1e20WA+0elGOBKshcl9xvb9N0jRkibHe+Oa5xFMRFPN" +
            "9Fm+6L/KxOyiZkyZA1irwT/MWU6kljw/1DIpntmNnNRP74T29pMGEzR9mNReoJ8LMXPSPGo3X9qj" +
            "8H6keIvODDi624ijSlgcTl2doKuDKyQZwM7kKO6j7vKI/Xn8CaXAviY5YcTEdgy+1m2BK9F1ERHI" +
            "WrQYFN/t5k1fHrc1kQIDAQABoyEwHzAdBgNVHQ4EFgQUxOO+1rtbEY+t92wDNZ/IPzQYmxIwDQYJ" +
            "KoZIhvcNAQELBQADggEBAFnPSXR7DYU0iHnsALIusURywmQXfJwYfN+ZQFYUtskIo9AF/+wYF7V3" +
            "GDpMZFoERpt0/ZIDhvrUtFgpLx2nsMmgdCRrS/LzgwwvMLWEJaJrG5xeM3UhljZbORkQ+0vYiRJN" +
            "QIuqA+7G3F3UEnucpM/+WxwRHGFU7Huz7zxNVbJD8YkWbuCF6Oy03x1sKyD/vgxVdSmmJgM/osM1" +
            "3E5za6naQ5V4dNeyqbw8v8lasovqCWMb28Uyv0U98b3JdoKvllucfjdulOQYvL7r0KiKweb1SmfX" +
            "IytEgTFiOC9NXntc+4ldxMraW58B1FvsgpQsIcJg2abaJj/6WDmzklCu8x0="
    }
}
