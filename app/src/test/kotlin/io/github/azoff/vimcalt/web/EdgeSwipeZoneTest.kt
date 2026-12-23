package io.github.azoff.vimcalt.web

import io.github.azoff.vimcalt.web.EdgeSwipeZone.Band
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EdgeSwipeZoneTest {
    @Test fun centredBandAtSystemMaximum() {
        // 1080 x 2200 px at 2.625 density: 24dp = 63px, 200dp = 525px.
        assertEquals(Band(0, 837, 63, 1362), EdgeSwipeZone.leftBand(1080, 2200, 2.625f))
    }

    @Test fun shortViewGetsFullHeight() {
        assertEquals(Band(0, 0, 48, 300), EdgeSwipeZone.leftBand(1000, 300, 2f))
    }

    @Test fun noSizeNoBand() {
        assertNull(EdgeSwipeZone.leftBand(0, 2000, 3f))
        assertNull(EdgeSwipeZone.leftBand(1000, 0, 3f))
    }

    @Test fun bandStaysWithinSystemLimit() {
        assertEquals(200, EdgeSwipeZone.LEFT_EDGE_HEIGHT_DP)
    }

    @org.junit.Test
    fun rightBandMirrorsLeft() {
        val l = EdgeSwipeZone.leftBand(1080, 2400, 2.625f)!!
        val r = EdgeSwipeZone.rightBand(1080, 2400, 2.625f)!!
        org.junit.Assert.assertEquals(1080, r.right)
        org.junit.Assert.assertEquals(l.right - l.left, r.right - r.left)
        org.junit.Assert.assertEquals(l.top, r.top)
        org.junit.Assert.assertEquals(l.bottom, r.bottom)
    }
}
