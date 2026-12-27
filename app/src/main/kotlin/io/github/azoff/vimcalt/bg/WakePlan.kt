package io.github.azoff.vimcalt.bg

/**
 * When background reminders wake the page, and for how long (SPEC §7.2). Pure: times are epoch
 * milliseconds.
 *
 * Vimcal fires a reminder only in its exact minute (its check compares "event start − reminder
 * minutes" to the current minute), so the page has to be running during that minute. Two kinds
 * of wake:
 *   - refresh: every [REFRESH_MS] (or the interval chosen in settings), at the start of a minute, so the page can sync and send a new
 *     list of reminder times;
 *   - reminder: [LEAD_MS] before the minute a reminder is due, so a page loaded from cold is up
 *     before the minute starts.
 * Each run lasts until [HOLD_MS] after the start of its last reminder minute, or [HOLD_MS] after
 * it began, never longer than [MAX_RUN_MS].
 */
object WakePlan {
    const val MINUTE_MS = 60_000L
    const val REFRESH_MS = 10 * MINUTE_MS

    /** Refresh intervals offered in settings, in minutes. */
    val REFRESH_CHOICES = listOf(5, 10, 15, 30)
    const val LEAD_MS = 45_000L
    const val HOLD_MS = 60_000L
    const val MAX_RUN_MS = 170_000L // under Android's 3-minute short-service limit

    /** Reminder times this far ahead are kept; later ones arrive with a later refresh. */
    const val HORIZON_MS = 26 * 60 * MINUTE_MS
    const val MAX_TIMES = 200

    fun minuteStart(t: Long): Long = t - Math.floorMod(t, MINUTE_MS)

    /** Cleans times sent by the page: minute starts, future (within the horizon), sorted, unique. */
    fun normalize(times: Collection<Long>, now: Long): List<Long> =
        times.asSequence()
            .map(::minuteStart)
            .filter { it + HOLD_MS > now && it <= now + HORIZON_MS }
            .distinct()
            .sorted()
            .take(MAX_TIMES)
            .toList()

    /** Start of the minute of the next refresh: the first minute start at least REFRESH_MS after [lastRefresh]. */
    fun nextRefresh(now: Long, lastRefresh: Long, interval: Long = REFRESH_MS): Long =
        ceilMinute(maxOf(lastRefresh + interval, now + 1))

    private fun ceilMinute(t: Long): Long = if (Math.floorMod(t, MINUTE_MS) == 0L) t else minuteStart(t) + MINUTE_MS

    /** When the next alarm should fire. */
    fun nextWake(now: Long, reminders: List<Long>, lastRefresh: Long, interval: Long = REFRESH_MS): Long {
        val refresh = nextRefresh(now, lastRefresh, interval)
        // A reminder still due whose lead time has passed (the app closed moments before it) wakes
        // at once instead of being skipped.
        val reminder = reminders.asSequence()
            .filter { it + HOLD_MS > now }
            .map { maxOf(it - LEAD_MS, now + 1_000L) }
            .minOrNull()
        return if (reminder != null && reminder < refresh) reminder else refresh
    }

    /** When a run that starts at [now] may stop. */
    fun holdUntil(now: Long, reminders: List<Long>): Long {
        val cap = now + MAX_RUN_MS
        var end = now + HOLD_MS
        for (r in reminders.sorted()) {
            if (r + HOLD_MS <= now) continue
            if (r - LEAD_MS > end) break
            end = maxOf(end, r + HOLD_MS)
        }
        return minOf(end, cap)
    }
}
