package io.github.azoff.vimcalt.web

import android.graphics.Rect
import android.view.View

/**
 * The left-edge strip where the inject bundle's swipe-in-to-open-menu gesture works, taken
 * away from Android's back gesture with [View.setSystemGestureExclusionRects] (SPEC §3.1,
 * "Left-edge swipe band"). Android honours at most 200 dp of excluded height per edge, so the
 * band is a vertically centred 200 dp slice of the WebView; above and below it the left edge is
 * still the system back gesture. The JS gesture must use the same band.
 */
object EdgeSwipeZone {
    /** Width of the band from the WebView's left edge, in dp. */
    const val LEFT_EDGE_WIDTH_DP = 24

    /** Height of the band, in dp: the system's per-edge maximum. Centred in the WebView. */
    const val LEFT_EDGE_HEIGHT_DP = 200

    /**
     * The band in the view's own coordinates (px) for a view of [width] x [height] px, or null if
     * the view has no size. A view shorter than the band gets its full height.
     */
    fun leftBand(width: Int, height: Int, density: Float): Band? {
        if (width <= 0 || height <= 0) return null
        val w = minOf(width, Math.round(LEFT_EDGE_WIDTH_DP * density))
        val h = minOf(height, Math.round(LEFT_EDGE_HEIGHT_DP * density))
        val top = (height - h) / 2
        return Band(0, top, w, top + h)
    }

    /** A rectangle in px (kept free of android.graphics so it is unit-testable). */
    data class Band(val left: Int, val top: Int, val right: Int, val bottom: Int) {
        fun toRect() = Rect(left, top, right, bottom)
    }

    /** Keeps the band's exclusion rect up to date with the view's size. */
    fun install(view: View) {
        fun apply(v: View) {
            val band = leftBand(v.width, v.height, v.resources.displayMetrics.density)
            v.systemGestureExclusionRects = if (band == null) emptyList() else listOf(band.toRect())
        }
        view.addOnLayoutChangeListener { v, l, t, r, b, ol, ot, or_, ob ->
            if (r - l != or_ - ol || b - t != ob - ot) apply(v)
        }
        apply(view)
    }
}
