package io.github.azoff.vimcalt.update

import io.github.azoff.vimcalt.update.UpdatePolicy.Selection
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatePolicyTest {
    private val sha = "b".repeat(64)

    private fun m(major: Int = 1, minor: Int = 0, bundle: Int = 4, minShellApi: Int = 1) = ReleaseManifest(
        tag = ReleaseTag(major, minor, bundle),
        apk = ReleaseManifest.Apk(major * 1000 + minor, "$major.$minor", 1, "vimcalt-$major.$minor.apk", 10, sha),
        bundle = ReleaseManifest.Bundle(bundle, minShellApi, "inject.js", 10, sha),
    )

    @Test fun decisionTable() {
        // Same APK, newer compatible bundle → JS-only update.
        UpdatePolicy.decide(m(), 1000, 1, 3).let { assertFalse(it.apk); assertTrue(it.bundle) }
        // Nothing newer.
        assertFalse(UpdatePolicy.decide(m(), 1000, 1, 4).any)
        assertFalse(UpdatePolicy.decide(m(), 1000, 1, 5).any)
        // Newer APK and bundle: both offered.
        UpdatePolicy.decide(m(minor = 1, bundle = 5), 1000, 1, 4).let { assertTrue(it.apk); assertTrue(it.bundle) }
        // Bundle needs a newer shell: only the APK.
        UpdatePolicy.decide(m(minor = 1, bundle = 5, minShellApi = 2), 1000, 1, 4).let {
            assertTrue(it.apk); assertFalse(it.bundle)
        }
        // Older APK in the release (installed is newer): no APK offer.
        assertFalse(UpdatePolicy.decide(m(), 1001, 1, 4).apk)
    }

    @Test fun versionCodeComparesNumerically() {
        // 1.10 > 1.9 (1010 > 1009); 2.0 > 1.999.
        assertTrue(UpdatePolicy.decide(m(minor = 10), 1009, 1, 99).apk)
        assertTrue(UpdatePolicy.decide(m(major = 2, minor = 0), 1999, 1, 99).apk)
    }

    @Test fun skipHonouredOnlyForAutomaticChecks() {
        val r = m(minor = 1, bundle = 5)
        UpdatePolicy.decide(r, 1000, 1, 4, skippedApkVersionCode = 1001, skippedBundleVersion = 5).let {
            assertFalse(it.any)
        }
        UpdatePolicy.decide(r, 1000, 1, 4, skippedApkVersionCode = 1001, skippedBundleVersion = 5, manual = true).let {
            assertTrue(it.apk); assertTrue(it.bundle)
        }
        // Skipping an older version does not hide a newer one.
        assertTrue(UpdatePolicy.decide(r, 1000, 1, 4, skippedBundleVersion = 4).bundle)
    }

    @Test fun compatibility() {
        assertTrue(UpdatePolicy.isCompatible(1, 1))
        assertTrue(UpdatePolicy.isCompatible(1, 2))
        assertFalse(UpdatePolicy.isCompatible(2, 1))
        assertFalse(UpdatePolicy.isCompatible(0, 1))
    }

    @Test fun autoCheckRateLimit() {
        val h = 60L * 60 * 1000
        assertTrue(UpdatePolicy.shouldAutoCheck(10 * h, 0))
        assertFalse(UpdatePolicy.shouldAutoCheck(10 * h, 9 * h))
        assertTrue(UpdatePolicy.shouldAutoCheck(10 * h, 4 * h))
        assertTrue(UpdatePolicy.shouldAutoCheck(10 * h, 11 * h)) // clock went backwards
    }

    @Test fun selection() {
        val rec = CachedBundleRecord(5, sha)
        val h5 = BundleHeader(5, 1)
        assertEquals(Selection.EMBEDDED, UpdatePolicy.select(4, 1, null, null, null))
        assertEquals(Selection.CACHED, UpdatePolicy.select(4, 1, rec, sha, h5))
        // After an APK update the embedded bundle catches up: cache is dropped.
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(5, 1, rec, sha, h5))
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(6, 1, rec, sha, h5))
        // Tampered / missing file, header mismatch, incompatible.
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(4, 1, rec, "c".repeat(64), h5))
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(4, 1, rec, null, null))
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(4, 1, rec, sha, BundleHeader(6, 1)))
        assertEquals(Selection.EMBEDDED_DROP_CACHE, UpdatePolicy.select(4, 1, rec, sha, BundleHeader(5, 2)))
    }

    @Test fun rollbackStateMachine() {
        val start = CachedBundleRecord(5, sha)
        val (one, rollback1) = UpdatePolicy.afterFailedStart(start)
        assertEquals(1, one.failedStarts)
        assertFalse(rollback1)
        val (_, rollback2) = UpdatePolicy.afterFailedStart(one)
        assertTrue(rollback2)

        // A ready in between resets the count and confirms the bundle for good.
        val confirmed = UpdatePolicy.afterReady(one, 5)
        assertTrue(confirmed.confirmed)
        assertEquals(0, confirmed.failedStarts)
        assertFalse(UpdatePolicy.afterFailedStart(confirmed).second)

        // A ready from another bundle version does not confirm this one.
        assertEquals(one, UpdatePolicy.afterReady(one, 4))
    }

    @Test fun recordJsonRoundTrip() {
        val r = CachedBundleRecord(7, sha, confirmed = true, failedStarts = 1)
        assertEquals(r, CachedBundleRecord.parse(r.toJson()))
        assertNull(CachedBundleRecord.parse("{"))
        assertNull(CachedBundleRecord.parse(null))
    }

    @Test fun githubReleaseAssets() {
        val json = """
            {"tag_name":"v1.0.4","html_url":"https://github.com/azoff/vimcalt/releases/tag/v1.0.4","assets":[
              {"name":"manifest.json","browser_download_url":"https://github.com/azoff/vimcalt/releases/download/v1.0.4/manifest.json"},
              {"name":"inject.js","browser_download_url":"https://evil.example.com/inject.js"},
              {"name":"manifest.json.sig","browser_download_url":"https://github.com/azoff/vimcalt/releases/download/v1.0.4/other"}
            ]}
        """.trimIndent()
        val r = GithubRelease.parse(json)!!
        assertEquals("v1.0.4", r.tagName)
        assertEquals(setOf("manifest.json"), r.assets.keys)
        assertNull(GithubRelease.parse(json.replace("{\"tag_name\"", "{\"draft\":true,\"tag_name\"")))
        assertNull(GithubRelease.parse("[]"))
    }
}
