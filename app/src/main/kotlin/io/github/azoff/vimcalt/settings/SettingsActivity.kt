package io.github.azoff.vimcalt.settings

import android.app.AlertDialog
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowInsets
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.Manifest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import io.github.azoff.vimcalt.notify.NotificationBridge
import io.github.azoff.vimcalt.update.BundleStore
import io.github.azoff.vimcalt.update.UpdateChecker
import io.github.azoff.vimcalt.update.UpdateFlow
import androidx.appcompat.widget.Toolbar
import androidx.core.net.toUri
import androidx.preference.ListPreference
import androidx.preference.Preference
import androidx.preference.PreferenceCategory
import androidx.preference.PreferenceFragmentCompat
import androidx.preference.PreferenceGroup
import androidx.preference.SwitchPreferenceCompat
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.R
import io.github.azoff.vimcalt.auth.AuthController
import io.github.azoff.vimcalt.auth.AuthMethod
import io.github.azoff.vimcalt.bg.BackgroundReminders
import io.github.azoff.vimcalt.bg.WakePlan

/**
 * Vimcalt's settings (SPEC §3.1) as a stock Android settings screen (AndroidX Preference). It
 * edits what lives in preferences itself; what needs the calendar page (check for updates, clear
 * site data, reset the phone fixes) is handed back to MainActivity as [EXTRA_ACTION].
 */
class SettingsActivity : AppCompatActivity() {
    private lateinit var toolbar: Toolbar

    /** Check for updates runs here, its progress under the row, so the page stays put while it does. */
    val updates: UpdateFlow by lazy {
        val store = BundleStore(this)
        UpdateFlow(
            activity = this,
            checker = UpdateChecker(this, store),
            activeBundleVersion = { intent.getIntExtra(EXTRA_BUNDLE_VERSION, store.active().version) },
            onBundleInstalled = { reloadNow ->
                bundleInstalled = true
                if (reloadNow) finishWith(ACTION_RELOAD) else setResult(RESULT_OK, result(null))
            },
            status = { message, busy ->
                updateStatus = message?.let { getString(it) }
                updateBusy = busy
                statusListener?.invoke()
            },
        )
    }
    var updateStatus: String? = null
        private set
    var updateBusy = false
        private set
    var statusListener: (() -> Unit)? = null
    private var bundleInstalled = false

    override fun onResume() {
        super.onResume()
        updates.onResume() // continues an APK install after the "Install unknown apps" screen
    }

    private fun result(action: String?) = Intent().apply {
        if (action != null) putExtra(EXTRA_ACTION, action)
        putExtra(EXTRA_BUNDLE_INSTALLED, bundleInstalled)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        toolbar = Toolbar(this).apply {
            setNavigationIcon(R.drawable.ic_arrow_back)
            setNavigationContentDescription(R.string.settings_back)
            setNavigationOnClickListener { onBackPressedDispatcher.onBackPressed() }
        }
        val container = FrameLayout(this).apply { id = R.id.settings_container }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(toolbar, LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
            addView(container, LinearLayout.LayoutParams.MATCH_PARENT, 0)
            (container.layoutParams as LinearLayout.LayoutParams).weight = 1f
        }
        // Edge to edge (targetSdk 35+): keep the toolbar below the status bar and the list above the nav bar.
        root.setOnApplyWindowInsetsListener { v, insets ->
            val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            v.setPadding(i.left, i.top, i.right, 0)
            container.setPadding(0, 0, 0, i.bottom)
            insets
        }
        setContentView(root)
        if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction().replace(R.id.settings_container, SettingsFragment.of(PAGE_MAIN)).commit()
        }
    }

    /** Opens one of the nested screens; Back (or the toolbar arrow) returns to the main one. */
    fun open(page: String) {
        supportFragmentManager.beginTransaction()
            .setCustomAnimations(android.R.animator.fade_in, android.R.animator.fade_out, android.R.animator.fade_in, android.R.animator.fade_out)
            .replace(R.id.settings_container, SettingsFragment.of(page))
            .addToBackStack(page)
            .commit()
    }

    fun setScreenTitle(title: CharSequence) {
        toolbar.title = title
    }

    /** Ends settings and asks MainActivity to do [action] on the page. */
    fun finishWith(action: String) {
        setResult(RESULT_OK, result(action))
        finish()
    }

    /**
     * One settings screen: the main page (sections linking to the nested screens) or one of
     * reminders, sign-in, updates and about. Values live in the app's own stores, not in the
     * preference file, so every preference is non-persistent and read back in [refresh].
     */
    class SettingsFragment : PreferenceFragmentCompat() {
        private lateinit var bg: BackgroundReminders
        private lateinit var auth: AuthController
        private lateinit var setup: BackgroundSetup

        private val page get() = requireArguments().getString(ARG_PAGE, PAGE_MAIN)
        private val host get() = requireActivity() as SettingsActivity
        private val extras get() = requireActivity().intent

        override fun onCreatePreferences(savedInstanceState: Bundle?, rootKey: String?) {
            val ctx = requireContext()
            bg = BackgroundReminders(ctx)
            auth = AuthController(requireActivity(), ShellPrefs(ctx))
            setup = BackgroundSetup(requireActivity(), bg) { refresh() }
            preferenceScreen = preferenceManager.createPreferenceScreen(ctx)
            when (page) {
                PAGE_REMINDERS -> buildReminders()
                PAGE_SIGN_IN -> buildSignIn()
                PAGE_UPDATES -> buildUpdates()
                PAGE_ABOUT -> buildAbout()
                else -> buildMain()
            }
            flatten(preferenceScreen)
        }

        override fun onResume() {
            super.onResume()
            host.setScreenTitle(getString(titleOf(page)))
            refresh() // battery, notification and link-approval state can change in system settings
        }

        private fun buildMain() {
            val general = category(preferenceScreen, R.string.settings_cat_general)
            general.addPreference(link(K_REMINDERS, R.string.settings_reminders, PAGE_REMINDERS))
            general.addPreference(link(K_SIGN_IN, R.string.settings_sign_in, PAGE_SIGN_IN))
            val app = category(preferenceScreen, R.string.settings_cat_app)
            app.addPreference(link(K_UPDATES, R.string.settings_updates, PAGE_UPDATES))
            app.addPreference(action(K_CLEAR, R.string.settings_clear_site_data_title) {
                confirm(R.string.settings_clear_site_data_title, R.string.settings_clear_site_data_confirm, R.string.settings_clear) {
                    host.finishWith(ACTION_CLEAR_SITE_DATA)
                }
            }.apply { setSummary(R.string.settings_clear_site_data_summary) })
            preferenceScreen.addPreference(link(K_ABOUT, R.string.settings_about, PAGE_ABOUT))
        }

        private fun buildReminders() {
            val bgCat = category(preferenceScreen, R.string.settings_cat_background)
            bgCat.addPreference(SwitchPreferenceCompat(requireContext()).apply {
                key = K_BG
                setTitle(R.string.settings_bg_title)
                setSummaryOn(R.string.settings_bg_summary_on)
                setSummaryOff(R.string.settings_bg_summary_off)
                isPersistent = false
                setOnPreferenceChangeListener { _, v ->
                    if (v == true) setup.enable(bg.refreshMinutes) else setup.disable()
                    true
                }
            })
            bgCat.addPreference(ListPreference(requireContext()).apply {
                key = K_INTERVAL
                setTitle(R.string.settings_bg_interval)
                setDialogTitle(R.string.settings_bg_interval)
                entries = WakePlan.REFRESH_CHOICES.map { getString(R.string.settings_bg_interval_choice, it) }.toTypedArray()
                entryValues = WakePlan.REFRESH_CHOICES.map { it.toString() }.toTypedArray()
                summaryProvider = ListPreference.SimpleSummaryProvider.getInstance()
                isPersistent = false
                setOnPreferenceChangeListener { _, v ->
                    bg.refreshMinutes = (v as String).toInt()
                    true
                }
            })
            val perms = category(preferenceScreen, R.string.settings_cat_permissions)
            perms.addPreference(action(K_NOTIFICATIONS, R.string.settings_notifications) {
                startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, requireContext().packageName))
            })
            perms.addPreference(action(K_BATTERY, R.string.settings_battery) { setup.requestBatteryExemption() })
            perms.addPreference(action(K_TEST, R.string.settings_test_notification) { testNotification() }.apply {
                setSummary(R.string.settings_test_notification_summary)
            })
            val diag = category(preferenceScreen, R.string.settings_cat_troubleshooting)
            diag.addPreference(action(K_LOG, R.string.settings_bg_log) { setup.showLog() })
        }

        private fun buildSignIn() {
            preferenceScreen.addPreference(ListPreference(requireContext()).apply {
                key = K_METHOD
                setTitle(R.string.settings_sign_in_method_title)
                setDialogTitle(R.string.settings_sign_in_method_title)
                entries = AuthMethod.entries.map { methodLabel(it) }.toTypedArray()
                entryValues = AuthMethod.entries.map { it.name }.toTypedArray()
                summaryProvider = ListPreference.SimpleSummaryProvider.getInstance()
                isPersistent = false
                setOnPreferenceChangeListener { _, v ->
                    val m = AuthMethod.valueOf(v as String)
                    auth.method = m
                    if (m == AuthMethod.LINK_CAPTURE && !auth.isLinkCaptureApproved()) explainLinkCapture()
                    refreshSoon()
                    true
                }
            })
            preferenceScreen.addPreference(action(K_LINK, R.string.settings_link_capture_title) { auth.openLinkCaptureSettings() })
            preferenceScreen.addPreference(Preference(requireContext()).apply {
                key = K_SIGN_IN_NOTE
                isSelectable = false
                isPersistent = false
                setSummary(R.string.settings_sign_in_note)
            })
        }

        private fun buildUpdates() {
            preferenceScreen.addPreference(SpinnerPreference(requireContext()).apply {
                key = K_CHECK
                setTitle(R.string.settings_check_updates)
                isPersistent = false
                setOnPreferenceClickListener { host.updates.check(manual = true); true }
            })
            host.statusListener = { showUpdateStatus() }
            showUpdateStatus()
            val resetTo = extras.getIntExtra(EXTRA_RESETTABLE_TO, -1)
            if (resetTo >= 0) {
                preferenceScreen.addPreference(action(K_RESET, R.string.settings_reset_bundle_title) {
                    confirm(R.string.settings_reset_bundle_title, R.string.settings_reset_bundle_confirm, R.string.settings_reset) {
                        host.finishWith(ACTION_RESET_BUNDLE)
                    }
                }.apply { summary = getString(R.string.settings_reset_bundle_summary, resetTo) })
            }
        }

        private fun buildAbout() {
            preferenceScreen.addPreference(info(K_APP_VERSION, R.string.settings_app_version, BuildConfig.VERSION_NAME))
            preferenceScreen.addPreference(info(K_BUNDLE_VERSION, R.string.settings_bundle_version, bundleLabel()))
            preferenceScreen.addPreference(action(K_SOURCE, R.string.settings_source) {
                startActivity(Intent(Intent.ACTION_VIEW, REPO_URL.toUri()))
            }.apply { summary = REPO_URL.removePrefix("https://") })
            val dev = category(preferenceScreen, R.string.settings_cat_troubleshooting)
            dev.addPreference(SwitchPreferenceCompat(requireContext()).apply {
                key = K_REMOTE_DEBUGGING
                setTitle(R.string.settings_remote_debugging)
                setSummary(R.string.settings_remote_debugging_summary)
                isPersistent = false
                isChecked = ShellPrefs(requireContext()).remoteDebugging
                setOnPreferenceChangeListener { _, v ->
                    ShellPrefs(requireContext()).remoteDebugging = v == true
                    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG || v == true)
                    true
                }
            })
            preferenceScreen.addPreference(Preference(requireContext()).apply {
                key = K_DISCLAIMER
                isSelectable = false
                isPersistent = false
                setSummary(R.string.settings_disclaimer)
            })
        }

        private fun refresh() {
            if (!isAdded) return
            val ctx = requireContext()
            val notificationsOn = ctx.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
            findPreference<Preference>(K_REMINDERS)?.summary = when {
                !bg.enabled -> getString(R.string.settings_reminders_summary_off)
                else -> getString(R.string.settings_reminders_summary_on, bg.refreshMinutes)
            }
            findPreference<Preference>(K_SIGN_IN)?.summary = methodLabel(auth.method)
            findPreference<Preference>(K_UPDATES)?.summary = getString(R.string.settings_updates_summary, BuildConfig.VERSION_NAME, bundleVersion())
            findPreference<Preference>(K_ABOUT)?.summary = getString(R.string.settings_about_summary, BuildConfig.VERSION_NAME)
            findPreference<SwitchPreferenceCompat>(K_BG)?.isChecked = bg.enabled
            findPreference<ListPreference>(K_INTERVAL)?.apply {
                value = bg.refreshMinutes.toString()
                isEnabled = bg.enabled
            }
            findPreference<Preference>(K_BATTERY)?.apply {
                val free = bg.isIgnoringBatteryOptimizations()
                setSummary(if (free) R.string.settings_battery_unrestricted else R.string.settings_battery_restricted)
                isEnabled = !free
            }
            findPreference<Preference>(K_NOTIFICATIONS)?.setSummary(if (notificationsOn) R.string.settings_notifications_on else R.string.settings_notifications_off)
            findPreference<Preference>(K_LOG)?.summary = bg.nextWakeAt.takeIf { it > 0 }?.let {
                getString(R.string.settings_bg_log_summary_next, java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(it)))
            } ?: getString(R.string.settings_bg_log_summary)
            findPreference<ListPreference>(K_METHOD)?.value = auth.method.name
            findPreference<Preference>(K_LINK)?.apply {
                isVisible = auth.method == AuthMethod.LINK_CAPTURE
                setSummary(if (auth.isLinkCaptureApproved()) R.string.settings_link_approved_long else R.string.settings_link_not_approved_long)
            }
            showUpdateStatus()
        }

        private fun refreshSoon() = view?.post { refresh() }

        private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) sendTest() else testSays(R.string.settings_test_notification_off)
            refresh()
        }

        /** A sample reminder through the same notification path as Vimcal's own (SPEC §7.1). */
        private fun testNotification() {
            when (NotificationBridge(requireContext()).permissionState()) {
                "granted" -> sendTest()
                "default" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    NotificationBridge(requireContext()).markPermissionAsked()
                    askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    sendTest() // Android 12: no runtime prompt for notifications
                }
                else -> {
                    testSays(R.string.settings_test_notification_off)
                    startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, requireContext().packageName))
                }
            }
        }

        private fun sendTest() {
            NotificationBridge(requireContext()).show(
                nid = TEST_NID,
                title = getString(R.string.settings_test_notification_title),
                body = getString(if (bg.enabled) R.string.settings_test_notification_body_bg else R.string.settings_test_notification_body),
                tag = "vau-test",
                pageGeneration = -1,
            )
            testSays(R.string.settings_test_notification_sent)
        }

        private fun testSays(text: Int) {
            val p = findPreference<Preference>(K_TEST) ?: return
            p.setSummary(text)
            view?.postDelayed({ if (isAdded) p.setSummary(R.string.settings_test_notification_summary) }, 6000)
        }

        private fun bundleVersion() = extras.getIntExtra(EXTRA_BUNDLE_VERSION, 0)

        private fun bundleLabel(): String = when {
            extras.getBooleanExtra(EXTRA_BUNDLE_PLACEHOLDER, false) -> getString(R.string.settings_bundle_unavailable)
            extras.getStringExtra(EXTRA_BUNDLE_SOURCE) == "cached" -> getString(R.string.settings_bundle_downloaded, bundleVersion())
            else -> getString(R.string.settings_bundle_builtin, bundleVersion())
        }

        private fun methodLabel(m: AuthMethod) = getString(
            when (m) {
                AuthMethod.DESKTOP_RELAY -> R.string.auth_method_a
                AuthMethod.LINK_CAPTURE -> R.string.auth_method_b
            }
        )

        private fun explainLinkCapture() {
            AlertDialog.Builder(requireContext())
                .setTitle(R.string.auth_method_b)
                .setMessage(R.string.settings_link_capture_explain)
                .setPositiveButton(R.string.settings_open_settings) { _, _ -> auth.openLinkCaptureSettings() }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
        }

        private fun confirm(title: Int, message: Int, ok: Int, then: () -> Unit) {
            AlertDialog.Builder(requireContext())
                .setTitle(title)
                .setMessage(message)
                .setPositiveButton(ok) { _, _ -> then() }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
        }

        /** No icons on these screens, so no empty icon column either. */
        private fun flatten(group: PreferenceGroup) {
            for (i in 0 until group.preferenceCount) {
                val p = group.getPreference(i)
                p.isIconSpaceReserved = false
                if (p is PreferenceGroup) flatten(p)
            }
        }

        private fun category(parent: PreferenceGroup, title: Int): PreferenceCategory =
            PreferenceCategory(requireContext()).apply {
                setTitle(title)
                parent.addPreference(this)
            }

        private fun showUpdateStatus() {
            val row = findPreference<SpinnerPreference>(K_CHECK) ?: return
            row.summary = host.updateStatus ?: getString(R.string.settings_updates_summary, BuildConfig.VERSION_NAME, bundleVersion())
            row.busy = host.updateBusy
            row.isEnabled = !host.updateBusy
        }

        override fun onDestroyView() {
            if (page == PAGE_UPDATES) host.statusListener = null
            super.onDestroyView()
        }

        private fun action(key: String, title: Int, onTap: () -> Unit): Preference =
            Preference(requireContext()).apply {
                this.key = key
                setTitle(title)
                isPersistent = false
                setOnPreferenceClickListener { onTap(); true }
            }

        private fun link(key: String, title: Int, page: String): Preference = action(key, title) { host.open(page) }

        private fun info(key: String, title: Int, value: String): Preference =
            Preference(requireContext()).apply {
                this.key = key
                setTitle(title)
                summary = value
                isPersistent = false
                // Selectable so it is drawn at full contrast like system Settings' info rows; a tap does nothing.
            }

        override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
            super.onViewCreated(view, savedInstanceState)
            listView.clipToPadding = false
        }

        companion object {
            private const val ARG_PAGE = "page"

            fun of(page: String) = SettingsFragment().apply { arguments = Bundle().apply { putString(ARG_PAGE, page) } }

            fun titleOf(page: String) = when (page) {
                PAGE_REMINDERS -> R.string.settings_reminders
                PAGE_SIGN_IN -> R.string.settings_sign_in
                PAGE_UPDATES -> R.string.settings_updates
                PAGE_ABOUT -> R.string.settings_about
                else -> R.string.settings_title
            }
        }
    }

    companion object {
        const val EXTRA_ACTION = "io.github.azoff.vimcalt.settings.ACTION"
        const val EXTRA_BUNDLE_VERSION = "io.github.azoff.vimcalt.settings.BUNDLE_VERSION"
        const val EXTRA_BUNDLE_SOURCE = "io.github.azoff.vimcalt.settings.BUNDLE_SOURCE"
        const val EXTRA_BUNDLE_PLACEHOLDER = "io.github.azoff.vimcalt.settings.BUNDLE_PLACEHOLDER"
        const val EXTRA_RESETTABLE_TO = "io.github.azoff.vimcalt.settings.RESETTABLE_TO"
        const val ACTION_CHECK_UPDATES = "check_updates"
        const val ACTION_RELOAD = "reload"
        const val EXTRA_BUNDLE_INSTALLED = "bundleInstalled"
        const val ACTION_CLEAR_SITE_DATA = "clear_site_data"
        const val ACTION_RESET_BUNDLE = "reset_bundle"
        const val REPO_URL = "https://github.com/azoff/vimcalt"

        const val PAGE_MAIN = "main"
        const val PAGE_REMINDERS = "reminders"
        const val PAGE_SIGN_IN = "sign_in"
        const val PAGE_UPDATES = "updates"
        const val PAGE_ABOUT = "about"

        private const val K_REMINDERS = "reminders"
        private const val K_SIGN_IN = "sign_in"
        private const val K_UPDATES = "updates"
        private const val K_ABOUT = "about"
        private const val K_BG = "bg"
        private const val K_INTERVAL = "bg_interval"
        private const val K_BATTERY = "battery"
        private const val K_NOTIFICATIONS = "notifications"
        private const val K_LOG = "bg_log"
        private const val K_TEST = "test_notification"
        private const val TEST_NID = 0x7e57
        private const val K_METHOD = "sign_in_method"
        private const val K_LINK = "link_capture"
        private const val K_SIGN_IN_NOTE = "sign_in_note"
        private const val K_CHECK = "check_updates"
        private const val K_RESET = "reset_bundle"
        private const val K_CLEAR = "clear_site_data"
        private const val K_APP_VERSION = "app_version"
        private const val K_BUNDLE_VERSION = "bundle_version"
        private const val K_SOURCE = "source"
        private const val K_DISCLAIMER = "disclaimer"
        private const val K_REMOTE_DEBUGGING = "remote_debugging"
    }
}
