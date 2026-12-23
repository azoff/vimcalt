package io.github.azoff.vimcalt.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BundleHeaderTest {
    @Test fun parsesHeader() {
        assertEquals(
            BundleHeader(17, 1),
            BundleHeader.parse("/* vimcal-android-unofficial inject bundle v17 (minShellApi 1) */\n(function(){})();"),
        )
        assertEquals(BundleHeader(3, 2), BundleHeader.parse("\uFEFF/* vimcal-android-unofficial inject bundle v3 (minShellApi 2) */"))
        assertEquals(BundleHeader(8, 1), BundleHeader.parse("/* vimcalt inject bundle v8 (minShellApi 1) */"))
    }

    @Test fun rejectsOthers() {
        assertNull(BundleHeader.parse(""))
        assertNull(BundleHeader.parse("/* vimcal-android-unofficial inject bundle PLACEHOLDER (minShellApi 1) */"))
        assertNull(BundleHeader.parse("/* vimcalt inject bundle PLACEHOLDER (minShellApi 1) */"))
        assertNull(BundleHeader.parse("/* someone-else inject bundle v3 (minShellApi 1) */"))
        assertNull(BundleHeader.parse("(function(){})();\n/* vimcal-android-unofficial inject bundle v3 (minShellApi 1) */"))
        assertNull(BundleHeader.parse("/* vimcal-android-unofficial inject bundle v99999999999 (minShellApi 1) */"))
    }

    @Test fun placeholderFlag() {
        assertEquals(true, ActiveBundle("embedded", "x", null).isPlaceholder)
        assertEquals(0, ActiveBundle("embedded", "x", null).version)
        assertEquals(5, ActiveBundle("embedded", "x", BundleHeader(5, 1)).version)
    }
}
