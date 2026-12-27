package io.github.azoff.vimcalt.settings

import android.content.Context
import android.view.View
import androidx.preference.Preference
import androidx.preference.PreferenceViewHolder
import io.github.azoff.vimcalt.R

/** A tappable row with a small spinner on the right while [busy]. */
class SpinnerPreference(context: Context) : Preference(context) {
    var busy = false
        set(value) {
            if (field == value) return
            field = value
            notifyChanged()
        }

    init {
        widgetLayoutResource = R.layout.pref_spinner
    }

    override fun onBindViewHolder(holder: PreferenceViewHolder) {
        super.onBindViewHolder(holder)
        holder.findViewById(R.id.pref_spinner)?.visibility = if (busy) View.VISIBLE else View.GONE
    }
}
