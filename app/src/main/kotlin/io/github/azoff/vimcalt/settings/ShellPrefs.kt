package io.github.azoff.vimcalt.settings

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import io.github.azoff.vimcalt.auth.AuthMethod
import io.github.azoff.vimcalt.auth.PendingAuth
import io.github.azoff.vimcalt.auth.PendingStore
import io.github.azoff.vimcalt.auth.Provider

/** The shell's own small preferences. Never holds codes, cookies or page content. */
class ShellPrefs(context: Context) : PendingStore {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("shell", Context.MODE_PRIVATE)

    var authMethod: AuthMethod
        get() = AuthMethod.fromKey(prefs.getString(KEY_AUTH_METHOD, null))
        set(value) = prefs.edit { putString(KEY_AUTH_METHOD, value.key) }

    /** Lets a computer with adb access inspect the page (chrome://inspect). Off unless turned on in About. */
    /** The page's last system-bar insets (CSS px JSON), so a cold start's first paint already pads for the bars. */
    var lastInsets: String?
        get() = prefs.getString(KEY_LAST_INSETS, null)
        set(value) = prefs.edit { putString(KEY_LAST_INSETS, value) }

    var remoteDebugging: Boolean
        get() = prefs.getBoolean(KEY_REMOTE_DEBUGGING, false)
        set(value) = prefs.edit { putBoolean(KEY_REMOTE_DEBUGGING, value) }

    override fun load(): PendingAuth? {
        val provider = prefs.getString(KEY_PENDING_PROVIDER, null)
            ?.let { name -> Provider.entries.firstOrNull { it.name == name } } ?: return null
        return PendingAuth(
            provider = provider,
            state = prefs.getString(KEY_PENDING_STATE, null).orEmpty(),
            startedAt = prefs.getLong(KEY_PENDING_STARTED, 0L),
            desktopRelay = prefs.getBoolean(KEY_PENDING_RELAY, false),
        )
    }

    override fun save(pending: PendingAuth?) = prefs.edit {
        if (pending == null) {
            remove(KEY_PENDING_PROVIDER)
            remove(KEY_PENDING_STATE)
            remove(KEY_PENDING_STARTED)
            remove(KEY_PENDING_RELAY)
        } else {
            putString(KEY_PENDING_PROVIDER, pending.provider.name)
            putString(KEY_PENDING_STATE, pending.state)
            putLong(KEY_PENDING_STARTED, pending.startedAt)
            putBoolean(KEY_PENDING_RELAY, pending.desktopRelay)
        }
    }

    private companion object {
        const val KEY_AUTH_METHOD = "auth.method"
        const val KEY_REMOTE_DEBUGGING = "remoteDebugging"
        const val KEY_LAST_INSETS = "lastInsets"
        const val KEY_PENDING_PROVIDER = "auth.pending.provider"
        const val KEY_PENDING_STATE = "auth.pending.state"
        const val KEY_PENDING_STARTED = "auth.pending.startedAt"
        const val KEY_PENDING_RELAY = "auth.pending.desktopRelay"
    }
}
