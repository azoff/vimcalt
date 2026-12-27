package io.github.azoff.vimcalt.bg

import io.github.azoff.vimcalt.bg.WakePlan.HOLD_MS
import io.github.azoff.vimcalt.bg.WakePlan.LEAD_MS
import io.github.azoff.vimcalt.bg.WakePlan.MAX_RUN_MS
import io.github.azoff.vimcalt.bg.WakePlan.MINUTE_MS
import io.github.azoff.vimcalt.bg.WakePlan.REFRESH_MS
import org.junit.Assert.assertEquals
import org.junit.Test

class WakePlanTest {
    private val t0 = 1_800_000_000_000L - Math.floorMod(1_800_000_000_000L, MINUTE_MS) // a minute start
    private fun min(n: Int) = t0 + n * MINUTE_MS

    @Test fun normalizeKeepsFutureMinuteStartsSortedAndUnique() {
        val now = min(0) + 10_000
        val out = WakePlan.normalize(listOf(min(5) + 30_000, min(3), min(5), min(-2), min(0)), now)
        assertEquals(listOf(min(0), min(3), min(5)), out) // the current minute still counts
        assertEquals(emptyList<Long>(), WakePlan.normalize(listOf(now + WakePlan.HORIZON_MS + MINUTE_MS), now))
    }

    @Test fun refreshIsTenMinutesLaterAtAMinuteStart() {
        assertEquals(min(10), WakePlan.nextRefresh(min(0) + 2_000, lastRefresh = min(0)))
        assertEquals(min(11), WakePlan.nextRefresh(min(0) + 2_000, lastRefresh = min(0) + 1_500))
        // Overdue (phone was asleep): the next minute start, not a past time.
        assertEquals(min(31), WakePlan.nextRefresh(min(30) + 5_000, lastRefresh = min(0)))
        assertEquals(min(1), WakePlan.nextRefresh(min(0) + 5_000, lastRefresh = 0))
    }

    @Test fun nextWakeIsTheEarlierOfRefreshAndReminderLead() {
        val now = min(0) + 1_000
        assertEquals(min(4) - LEAD_MS, WakePlan.nextWake(now, listOf(min(4), min(20)), lastRefresh = min(0)))
        assertEquals(min(10), WakePlan.nextWake(now, listOf(min(20)), lastRefresh = min(0)))
        assertEquals(min(10), WakePlan.nextWake(now, emptyList(), lastRefresh = min(0)))
        // A reminder whose lead time has passed (the app closed moments before it) wakes at once; a
        // run already in progress just extends. One that is over (past its hold) is dropped.
        assertEquals(min(1) - 29_000, WakePlan.nextWake(min(1) - 30_000, listOf(min(1)), lastRefresh = min(0)))
        assertEquals(min(1) + 31_000, WakePlan.nextWake(min(1) + 30_000, listOf(min(1)), lastRefresh = min(0)))
        assertEquals(min(10), WakePlan.nextWake(min(2) + 1_000, listOf(min(1)), lastRefresh = min(0)))
    }

    @Test fun holdCoversTheReminderMinuteAndChainsCloseOnes() {
        val start = min(4) - LEAD_MS
        assertEquals(min(4) + HOLD_MS, WakePlan.holdUntil(start, listOf(min(4))))
        assertEquals(min(5) + HOLD_MS, WakePlan.holdUntil(start, listOf(min(4), min(5))))
        assertEquals(start + HOLD_MS, WakePlan.holdUntil(start, listOf(min(9))))
        assertEquals(start + MAX_RUN_MS, WakePlan.holdUntil(start, listOf(min(4), min(5), min(6), min(7))))
        assertEquals(min(10) + HOLD_MS, WakePlan.holdUntil(min(10), emptyList()))
        assertEquals(REFRESH_MS, 600_000L)
    }
}
