package io.github.azoff.vimcalunofficial.auth

import io.github.azoff.vimcalunofficial.web.NavigationPolicy
import java.io.ByteArrayOutputStream

/** OAuth provider, derived from the authorize URL host or the deep-link key. */
enum class Provider { GOOGLE, MICROSOFT }

/** The useful part of a `vimcal-production://…` hand-off (SPEC §2.2, §6.2 step 3). */
data class DesktopDeepLink(val provider: Provider, val code: String) {
    override fun toString() = "DesktopDeepLink(provider=$provider, code=<redacted>)"
}

/**
 * Pure string helpers for the sign-in flows. No android.* types so they run in JVM tests.
 * Query strings are edited textually so every other parameter is preserved byte for byte.
 */
object AuthUrls {

    const val LOGIN_REDIRECT = "https://calendar.vimcal.com/login"
    const val DESKTOP_REDIRECT = "https://calendar.vimcal.com/desktop-login"
    private const val DESKTOP_PREFIX = NavigationPolicy.DESKTOP_SCHEME + ":"

    fun providerOf(authorizeUrl: String): Provider? =
        when (NavigationPolicy.hostOf(authorizeUrl)) {
            "accounts.google.com" -> Provider.GOOGLE
            "login.microsoftonline.com" -> Provider.MICROSOFT
            else -> null
        }

    /** Decoded value of the first query parameter [name], or null. */
    fun queryParam(url: String, name: String): String? =
        queryPairs(url).firstOrNull { it.first == name }?.second?.let(::percentDecode)

    /**
     * Method A step 1: rewrite `redirect_uri` from exactly [LOGIN_REDIRECT] to
     * [DESKTOP_REDIRECT]. Returns null when the URL must not be rewritten (no such parameter,
     * a different redirect such as /welcome or /magic-link, or the parameter repeated).
     */
    fun rewriteRedirectToDesktop(url: String): String? {
        val queryStart = url.indexOf('?')
        if (queryStart < 0) return null
        val fragmentStart = url.indexOf('#', queryStart).let { if (it < 0) url.length else it }
        val query = url.substring(queryStart + 1, fragmentStart)
        val parts = query.split('&')
        val matches = parts.withIndex().filter { it.value.substringBefore('=') == "redirect_uri" }
        if (matches.size != 1) return null
        val (index, part) = matches.single()
        val raw = part.substringAfter('=', "")
        if (percentDecode(raw) != LOGIN_REDIRECT || !raw.endsWith("login")) return null
        // Both "https://…/login" and "https%3A%2F%2F…%2Flogin" end in the literal "login".
        val newRaw = raw.dropLast("login".length) + "desktop-login"
        val newParts = parts.toMutableList().also { it[index] = "redirect_uri=$newRaw" }
        return url.substring(0, queryStart + 1) + newParts.joinToString("&") + url.substring(fragmentStart)
    }

    /**
     * Parse `vimcal-production://code=<code>&accountType=<T>&oauthNonce=<hex>` (Google) or
     * `…://outlook=<code>&…` (Microsoft). The URI is not well formed (the parameters sit where
     * the host would be), so it is split by hand. Anything else (`sso_login_token=`, junk,
     * both keys, empty code) yields null.
     */
    fun parseDesktopDeepLink(data: String?): DesktopDeepLink? {
        if (data == null || !data.regionMatches(0, DESKTOP_PREFIX, 0, DESKTOP_PREFIX.length, ignoreCase = true)) {
            return null
        }
        var rest = data.substring(DESKTOP_PREFIX.length).trimStart('/')
        rest = rest.substringBefore('#').removePrefix("?").trimEnd('/')
        val pairs = rest.split('&').filter { it.isNotEmpty() }.map {
            it.substringBefore('=') to it.substringAfter('=', "")
        }
        val google = pairs.filter { it.first == "code" }
        val microsoft = pairs.filter { it.first == "outlook" }
        if (google.size + microsoft.size != 1) return null
        val (provider, raw) = if (google.isNotEmpty()) {
            Provider.GOOGLE to google.single().second
        } else {
            Provider.MICROSOFT to microsoft.single().second
        }
        val code = percentDecode(raw)
        if (code.isBlank()) return null
        return DesktopDeepLink(provider, code)
    }

    /** Method A step 4: the URL the WebView loads so Vimcal's own /login page does the exchange. */
    fun buildResumeUrl(code: String, state: String): String =
        "$LOGIN_REDIRECT?code=${percentEncode(code)}&state=${percentEncode(state)}"

    /** True for `https://calendar.vimcal.com/login?…code=…` (method B's captured redirect). */
    fun isLoginRedirectWithCode(url: String?): Boolean {
        if (url == null || !NavigationPolicy.isAppUrl(url)) return false
        val path = url.substringAfter("://").substringAfter('/', "").substringBefore('?').substringBefore('#')
        return path == "login" && queryParam(url, "code") != null
    }

    private fun queryPairs(url: String): List<Pair<String, String>> {
        val query = url.substringAfter('?', "").substringBefore('#')
        if (query.isEmpty()) return emptyList()
        return query.split('&').filter { it.isNotEmpty() }.map {
            it.substringBefore('=') to it.substringAfter('=', "")
        }
    }

    /** RFC 3986 percent-encoding: only unreserved characters are left as they are. */
    fun percentEncode(s: String): String {
        val sb = StringBuilder()
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xff
            val ch = c.toChar()
            if (ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' || ch == '-' || ch == '.' || ch == '_' || ch == '~') {
                sb.append(ch)
            } else {
                sb.append('%').append("0123456789ABCDEF"[c shr 4]).append("0123456789ABCDEF"[c and 0xf])
            }
        }
        return sb.toString()
    }

    /** Decodes %XX escapes (UTF-8). '+' is kept literally; malformed escapes are kept as is. */
    fun percentDecode(s: String): String {
        if ('%' !in s) return s
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            if (ch == '%' && i + 2 < s.length) {
                val hi = Character.digit(s[i + 1], 16)
                val lo = Character.digit(s[i + 2], 16)
                if (hi >= 0 && lo >= 0) {
                    out.write(hi * 16 + lo)
                    i += 3
                    continue
                }
            }
            out.write(ch.toString().toByteArray(Charsets.UTF_8))
            i++
        }
        return out.toString(Charsets.UTF_8.name())
    }
}
