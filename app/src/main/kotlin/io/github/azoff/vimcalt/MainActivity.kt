package io.github.azoff.vimcalt

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.net.toUri
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import io.github.azoff.vimcalt.auth.AuthController
import io.github.azoff.vimcalt.auth.AuthMethod
import io.github.azoff.vimcalt.auth.AuthOutcome
import io.github.azoff.vimcalt.bg.BackgroundReminders
import io.github.azoff.vimcalt.bg.PageRegistry
import io.github.azoff.vimcalt.notify.NotificationBridge
import io.github.azoff.vimcalt.notify.NotifyEvent
import io.github.azoff.vimcalt.notify.ScheduleMessage
import io.github.azoff.vimcalt.settings.BackgroundSetup
import io.github.azoff.vimcalt.settings.SettingsActivity
import io.github.azoff.vimcalt.settings.ShellPrefs
import io.github.azoff.vimcalt.update.ActiveBundle
import io.github.azoff.vimcalt.update.BundleStore
import io.github.azoff.vimcalt.update.UpdateChecker
import io.github.azoff.vimcalt.update.UpdateFlow
import io.github.azoff.vimcalt.update.UpdatePolicy
import io.github.azoff.vimcalt.web.BootConfig
import io.github.azoff.vimcalt.web.Bridge
import io.github.azoff.vimcalt.web.BridgeMessage
import io.github.azoff.vimcalt.web.EdgeSwipeZone
import io.github.azoff.vimcalt.web.InjectScript
import io.github.azoff.vimcalt.web.NavigationPolicy
import io.github.azoff.vimcalt.web.VimcalWebView
import org.json.JSONObject

/** The single Activity: a full-screen WebView on https://calendar.vimcal.com (SPEC §3.1). */
class MainActivity : Activity() {

    private lateinit var prefs: ShellPrefs
    private lateinit var auth: AuthController
    private lateinit var notifications: NotificationBridge
    private lateinit var bg: BackgroundReminders
    private lateinit var bundleStore: BundleStore
    private lateinit var updateChecker: UpdateChecker
    private lateinit var updates: UpdateFlow
    private lateinit var bridge: Bridge
    private var webView: WebView? = null

    private var activeBundle: ActiveBundle? = null
    private var scriptHandler: ScriptHandler? = null

    /** URL loaded with authRelay on; the flag is reset once that page has finished. */
    private var relayUrl: String? = null
    private var relayLoadStarted = false

    /** Incremented on every main-frame page start: identifies the live page instance. */
    private var pageGeneration = 0

    /** The bundle of the live page has sent `ready`. */
    private var pageReady = false
    /** System-bar insets in CSS px, as last sent to the page. */
    /** Starts as the last run's insets (ShellPrefs.lastInsets) until this window reports its own. */
    private var pageInsets: JSONObject? = null
    private var insetsKnown = false
    /** Why the page was last asked to re-scan reminders (logged with its answer), or null. */
    private var scanReason: String? = null

    /** `notify.open` waiting for the page to be ready (a tap that cold-started the app). */
    private var pendingOpen: JSONObject? = null

    /** Debug-only experiment switch (E0/E5): sign-in pages load inside the WebView. */
    private var allowAuthInWebView = false

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var backPending: Runnable? = null
    private var backSeq = 0

    /** True until the next successful page load has armed the cached-bundle health timer (§8.5). */
    private var healthArmPending = true
    private var healthTimer: Runnable? = null

    @SuppressLint("SourceLockedOrientationActivity") // phones only (smallest width < 600dp), SPEC §3.1
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (resources.configuration.smallestScreenWidthDp < 600) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        }
        prefs = ShellPrefs(this)
        auth = AuthController(this, prefs)
        notifications = NotificationBridge(this)
        bg = BackgroundReminders(this)
        bundleStore = BundleStore(this)
        updateChecker = UpdateChecker(this, bundleStore)
        updates = UpdateFlow(
            activity = this,
            checker = updateChecker,
            activeBundleVersion = { (activeBundle ?: bundleStore.active()).version },
            onBundleInstalled = ::onBundleInstalled,
        )

        if (!VimcalWebView.isSupported()) {
            setContentView(TextView(this).apply {
                setText(R.string.webview_unsupported)
                gravity = Gravity.CENTER
                setPadding(48, 48, 48, 48)
            })
            return
        }

        pageInsets = prefs.lastInsets?.let { runCatching { JSONObject(it) }.getOrNull() }
        bridge = Bridge(::onBridgeMessage)
        val wv = VimcalWebView.create(this, bridge)
        wv.webViewClient = ShellWebViewClient()
        wv.webChromeClient = ShellChromeClient()
        webView = wv
        PageRegistry.activityAttached()

        val root = FrameLayout(this)
        root.addView(wv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        // Edge to edge: the page runs under the status and navigation bars and pads for them itself
        // (--vau-inset-*, layout.css L18), so its header colour fills the status bar. Only the
        // keyboard pushes the page up.
        root.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            val ime = insets.getInsets(WindowInsets.Type.ime())
            v.setPadding(0, 0, 0, ime.bottom)
            val d = resources.displayMetrics.density
            val css = JSONObject()
                .put("top", bars.top / d)
                .put("right", bars.right / d)
                .put("bottom", if (ime.bottom > 0) 0.0 else (bars.bottom / d).toDouble())
                .put("left", bars.left / d)
            if (css.toString() != pageInsets?.toString()) {
                val first = !insetsKnown
                insetsKnown = true
                pageInsets = css
                if (ime.bottom == 0) prefs.lastInsets = css.toString()
                val sent = bridge.send("insets", css)
                VauLog.d("insets: $css sent=$sent")
                // Before the page has started, rebuild its boot config so its first paint pads for the bars.
                if (first && !sent && !pageReady) installScript(authRelay = relayUrl != null)
            }
            WindowInsets.CONSUMED
        }
        setContentView(root)
        // The bundle's left-edge swipe opens menus; keep that strip away from the back gesture.
        EdgeSwipeZone.install(wv)
        registerBack()

        installScript(authRelay = false)
        if (!handleIntent(intent, coldStart = true)) wv.loadUrl(HOME_URL)

        // Background reminders (SPEC §7.2): make sure the alarm survives app updates.
        if (bg.enabled) bg.schedule()

        // Updates (SPEC §8.3): rate-limited, off the main thread, silent when offline.
        updateChecker.deleteDownloadedApks()
        updates.check(manual = false)
    }

    override fun onResume() {
        super.onResume()
        if (webView != null) updates.onResume()
        requestReminderScan("app opened")
    }

    /**
     * Background reminders (SPEC §7.2): the page re-reads its reminders whenever the app comes to
     * the front or leaves it, so an event created just before closing the app is already queued.
     */
    private fun requestReminderScan(why: String) {
        if (!bg.enabled || !pageReady) return
        scanReason = why
        bridge.send("bg.request")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (webView != null) handleIntent(intent, coldStart = false)
    }

    override fun onPause() {
        super.onPause()
        // Deliberately no webView.onPause()/pauseTimers(): reminders run on page timers (SPEC §7.1).
        CookieManager.getInstance().flush()
        // Vimcal holds a new or changed event until its undo window ends; the page confirms it now,
        // before a swipe from recents can end the process (57-commit-on-leave).
        if (pageReady) bridge.send("app.background")
        requestReminderScan("app closed")
    }

    override fun onDestroy() {
        cancelHealthTimer()
        if (webView != null) PageRegistry.activityDetached()
        webView?.destroy()
        webView = null
        super.onDestroy()
    }

    // --- Intents ---------------------------------------------------------------------------

    /** Returns true if something was loaded into the WebView. */
    private fun handleIntent(intent: Intent, coldStart: Boolean): Boolean {
        val wv = webView ?: return false
        if (BuildConfig.DEBUG) applyDebugExtras(intent)

        when (intent.action) {
            ACTION_SETTINGS -> {
                if (coldStart) wv.loadUrl(HOME_URL)
                showSettings()
                return coldStart
            }
            NotificationBridge.ACTION_NOTIFICATION_TAP, NotificationBridge.ACTION_NOTIFICATION_EMAIL -> {
                val email = intent.action == NotificationBridge.ACTION_NOTIFICATION_EMAIL
                val androidId = intent.getIntExtra(NotificationBridge.EXTRA_ANDROID_ID, 0)
                if (androidId != 0) notifications.markRead(androidId, cancel = email)
                val key = intent.getStringExtra(NotificationBridge.EXTRA_EVENT_KEY)
                // Consume the intent so a recreation does not replay the tap.
                setIntent(Intent(this, MainActivity::class.java))
                if (!key.isNullOrEmpty()) {
                    openEvent(key, intent.getStringExtra(NotificationBridge.EXTRA_EVENT_CAL).orEmpty(), if (email) "email" else null)
                    return false
                }
                val nid = intent.getIntExtra(NotificationBridge.EXTRA_NID, -1)
                val gen = intent.getIntExtra(NotificationBridge.EXTRA_PAGE_GENERATION, -1)
                if (!coldStart && gen == pageGeneration && nid >= 0) {
                    bridge.send("notify.click", JSONObject().put("nid", nid))
                }
                return false
            }
        }

        val outcome = auth.handleIntent(intent) ?: return false
        // Consume the intent so a recreation does not replay the code.
        setIntent(Intent(this, MainActivity::class.java))
        when (outcome) {
            is AuthOutcome.Resume -> {
                VauLog.d("auth: resuming in WebView, authRelay=${outcome.authRelay}")
                if (outcome.authRelay) {
                    relayUrl = outcome.url
                    installScript(authRelay = true)
                }
                wv.loadUrl(outcome.url)
                return true
            }
            is AuthOutcome.Rejected -> {
                VauLog.w("auth: deep link rejected: ${outcome.reason}")
                Toast.makeText(this, getString(R.string.sign_in_failed, outcome.reason), Toast.LENGTH_LONG).show()
                return false
            }
        }
    }

    private fun applyDebugExtras(intent: Intent) {
        intent.getStringExtra(EXTRA_DEBUG_AUTH_METHOD)?.let {
            auth.method = AuthMethod.fromKey(it)
            VauLog.d("debug: auth method set to ${auth.method.key}")
        }
        if (intent.hasExtra(EXTRA_DEBUG_AUTH_IN_WEBVIEW)) {
            allowAuthInWebView = intent.getBooleanExtra(EXTRA_DEBUG_AUTH_IN_WEBVIEW, false)
            VauLog.d("debug: sign-in pages in WebView = $allowAuthInWebView")
        }
    }

    // --- Script injection ------------------------------------------------------------------

    @SuppressLint("RequiresFeature") // DOCUMENT_START_SCRIPT is checked in onCreate (VimcalWebView.isSupported)
    private fun installScript(authRelay: Boolean) {
        val wv = webView ?: return
        val bundle = bundleStore.active().also { activeBundle = it }
        val boot = BootConfig(
            shellApi = BuildConfig.SHELL_API,
            shellVersion = BuildConfig.VERSION_NAME,
            bundleVersion = bundle.version,
            bundleSource = bundle.source,
            authRelay = if (authRelay) "desktop" else null,
            notificationPermission = notifications.permissionState(),
            bgReminders = bg.enabled,
            insets = pageInsets,
        )
        val script = InjectScript.assemble(
            boot = boot,
            bundle = bundle.code,
            spike = BuildConfig.SPIKE_SCRIPTS || bundle.isPlaceholder,
            probe = BuildConfig.DEBUG,
        )
        scriptHandler?.remove()
        scriptHandler = WebViewCompat.addDocumentStartJavaScript(wv, script, setOf(NavigationPolicy.APP_ORIGIN))
        VauLog.d(
            "script installed: bundle=${bundle.source} v${bundle.version} placeholder=${bundle.isPlaceholder} " +
                "authRelay=$authRelay"
        )
    }

    // --- Navigation ------------------------------------------------------------------------

    /** Applies the navigation table; returns true if the WebView must not load [url] itself. */
    private fun route(url: String, fromNewWindow: Boolean): Boolean {
        return when (NavigationPolicy.decide(url, allowAuthInWebView)) {
            NavigationPolicy.Action.WEBVIEW -> {
                if (fromNewWindow) {
                    if (NavigationPolicy.isAppUrl(url)) webView?.loadUrl(url) else openExternal(url)
                    true
                } else {
                    false
                }
            }
            NavigationPolicy.Action.AUTH -> {
                if (url.startsWith(NavigationPolicy.DESKTOP_SCHEME + ":", ignoreCase = true)) {
                    handleIntent(Intent(Intent.ACTION_VIEW, url.toUri()), coldStart = false)
                } else if (!auth.startSignIn(url)) {
                    Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show()
                }
                true
            }
            NavigationPolicy.Action.EXTERNAL -> {
                openExternal(url)
                true
            }
            NavigationPolicy.Action.BLOCK -> true
        }
    }

    private fun openExternal(url: String) {
        val intent = if (url.startsWith("intent:", ignoreCase = true)) {
            try {
                Intent.parseUri(url, Intent.URI_INTENT_SCHEME).apply {
                    component = null
                    selector = null
                    addCategory(Intent.CATEGORY_BROWSABLE)
                }
            } catch (_: Exception) {
                return
            }
        } else {
            Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE)
        }
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_SHORT).show()
        }
    }

    private inner class ShellWebViewClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            return route(request.url.toString(), fromNewWindow = false)
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            pageGeneration++
            pageReady = false
            if (relayUrl != null) relayLoadStarted = true
            bridge.reset()
            permissionRequestIds.clear()
            cancelBackWait()
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (relayLoadStarted) {
                // authRelay applies to exactly one page load (SPEC §6.2 step 4). The URL is not
                // compared: the page may already have rewritten it with history.replaceState.
                relayUrl = null
                relayLoadStarted = false
                installScript(authRelay = false)
            }
            if (NavigationPolicy.isAppUrl(url)) armHealthTimer()
            if (BuildConfig.DEBUG && NavigationPolicy.isAppUrl(url)) logSessionPresence("page finished")
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            // Offline or unreachable: Vimcal never ran, so this start says nothing about the bundle.
            if (request.isForMainFrame && healthTimer != null) {
                cancelHealthTimer()
                healthArmPending = true
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // The renderer crashed or was killed for memory: drop this WebView and start over
            // instead of letting the whole app crash.
            VauLog.w("renderer gone (crash=${detail.didCrash()}); recreating the activity")
            if (view == webView) {
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                webView = null
                scriptHandler = null
                recreate()
            }
            return true
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            if (BuildConfig.DEBUG && NavigationPolicy.isAppUrl(url)) {
                val path = url!!.substringAfter("://").substringAfter('/', "").substringBefore('?').substringBefore('#')
                VauLog.d("route: /$path")
                if (path == "home") logSessionPresence("route /home")
            }
        }
    }

    /** E2: presence of a session cookie only, never its value. */
    private fun logSessionPresence(where: String) {
        val cookies = CookieManager.getInstance().getCookie("https://prod.vimcal.com")
        VauLog.d("E2 ($where): prod.vimcal.com cookie present=${!cookies.isNullOrEmpty()}")
    }

    private inner class ShellChromeClient : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            // Capture the target URL of window.open(_blank) and route it; never show a second WebView.
            val temp = WebView(this@MainActivity)
            var routed = false
            fun once(url: String?) {
                if (routed || url.isNullOrEmpty() || url == "about:blank") return
                routed = true
                route(url, fromNewWindow = true)
                mainHandler.post { temp.destroy() }
            }
            temp.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                    once(request.url.toString())
                    return true
                }

                override fun onPageStarted(v: WebView, url: String?, favicon: Bitmap?) {
                    once(url)
                    v.stopLoading()
                }

                override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                    v.destroy()
                    return true
                }
            }
            (resultMsg.obj as WebView.WebViewTransport).webView = temp
            resultMsg.sendToTarget()
            return true
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            return try {
                @Suppress("DEPRECATION")
                startActivityForResult(fileChooserParams.createIntent(), REQUEST_FILE)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    @Deprecated("Platform Activity result API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_FILE) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        }
        if (requestCode == REQUEST_SETTINGS) onSettingsResult(data)
    }

    // --- Bridge ----------------------------------------------------------------------------

    private fun onBridgeMessage(msg: BridgeMessage) {
        val body = msg.body
        when (msg.type) {
            "ready" -> {
                VauLog.d(
                    "bridge: ready bundleVersion=${body.optInt("bundleVersion")} " +
                        "modules=${body.optJSONObject("modules")} checks=${body.opt("checks")}"
                )
                onBundleReady(body.optInt("bundleVersion", -1))
                pageReady = true
                pendingOpen?.let { bridge.send("notify.open", it) }
                pendingOpen = null
                pageInsets?.let { bridge.send("insets", it) }
                // Signed in and on the calendar: the moment to offer background reminders, once.
                if (webView?.url?.startsWith(HOME_URL) == true && !isFinishing) BackgroundSetup(this, bg, ::onBackgroundRemindersChanged).offer()
            }
            // Diagnostics banner "Check" button.
            "update.check" -> updates.check(manual = true)
            "log" -> VauLog.d("page[${body.optString("level", "info")}]: ${body.optString("msg").take(500)}")
            "notify.show" -> {
                val event = NotifyEvent.parse(body.optJSONObject("event"))
                bg.log(NotifyEvent.matchLine(body, event, "app open"))
                notifications.show(
                    nid = body.optInt("nid", -1),
                    title = body.optString("title"),
                    body = body.optString("body"),
                    tag = body.optString("tag").ifEmpty { null },
                    pageGeneration = pageGeneration,
                    event = event,
                )
            }
            "bars" -> {
                // Light icons on a dark page, dark icons on a light one.
                val light = if (body.optBoolean("dark", true)) 0 else
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                window.insetsController?.setSystemBarsAppearance(
                    light,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                )
            }
            "bg.schedule" -> {
                // The open page just scanned: that counts as a refresh, so no wake is spent re-checking.
                bg.lastRefresh = System.currentTimeMillis()
                val times = ScheduleMessage.times(body)
                val why = scanReason ?: body.optString("reason").ifEmpty { null }
                why?.let { bg.log("$it: app page scanned, ${times.size} reminder minute(s) ahead. ${body.optString("diag")}".trim()) }
                scanReason = null
                bg.updateTimes(times)
            }
            "notify.close" -> notifications.close(body.optInt("nid", -1))
            "notify.requestPermission" -> {
                msg.id?.let { permissionRequestIds += it }
                if (!notifications.requestPermission(this, REQUEST_NOTIFICATIONS)) replyPermission()
            }
            "open.external" -> body.optString("url").takeIf { it.isNotEmpty() }?.let { url ->
                if (NavigationPolicy.decide(url) != NavigationPolicy.Action.BLOCK) openExternal(url)
            }
            "open.settings" -> showSettings()
            "back.result" -> onBackResult(body.optBoolean("handled", false))
            else -> VauLog.d("bridge: unknown message type ${msg.type.take(40)}")
        }
    }

    /** Pending `notify.requestPermission` ids; each gets a reply with `re` (bridge correlation). */
    private val permissionRequestIds = mutableListOf<Int>()

    private fun replyPermission() {
        val state = notifications.permissionState()
        if (permissionRequestIds.isEmpty()) {
            bridge.send("notify.permission", JSONObject().put("state", state))
        }
        permissionRequestIds.forEach { bridge.send("notify.permission", JSONObject().put("state", state).put("re", it)) }
        permissionRequestIds.clear()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_NOTIFICATIONS) {
            replyPermission()
            // Keep boot config truthful for the next page load.
            installScript(authRelay = relayUrl != null)
        }
    }

    /** Opens a reminder's event in the page, now or once the page is ready. */
    private fun openEvent(key: String, cal: String, action: String?) {
        val msg = JSONObject().put("key", key).put("cal", cal)
        if (action != null) msg.put("action", action)
        if (pageReady && bridge.send("notify.open", msg)) return
        pendingOpen = msg
    }

    // --- Back ------------------------------------------------------------------------------

    private fun registerBack() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                OnBackInvokedCallback { onBack() },
            )
        }
    }

    // Only reached on Android 12 (API 31-32); 13+ is handled by the OnBackInvokedCallback above.
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Used on Android 12 only; 13+ uses OnBackInvokedCallback")
    override fun onBackPressed() {
        onBack()
    }

    /** Ask the page to close a panel/modal; if it does not answer in time, background the app. */
    private fun onBack() {
        if (webView == null || !bridge.isConnected) {
            moveTaskToBack(true)
            return
        }
        cancelBackWait()
        val timeout = Runnable {
            backPending = null
            moveTaskToBack(true)
        }
        backPending = timeout
        if (bridge.send("back", JSONObject().put("id", ++backSeq))) {
            mainHandler.postDelayed(timeout, BACK_TIMEOUT_MS)
        } else {
            backPending = null
            moveTaskToBack(true)
        }
    }

    private fun onBackResult(handled: Boolean) {
        val pending = backPending ?: return
        cancelBackWait()
        if (!handled) pending.run()
    }

    private fun cancelBackWait() {
        backPending?.let { mainHandler.removeCallbacks(it) }
        backPending = null
    }

    // --- Settings --------------------------------------------------------------------------

    /** Background-reminder state when settings opened, to tell on return whether it changed. */
    private var bgAtSettings: Pair<Boolean, Int>? = null

    private fun showSettings() {
        val b = activeBundle ?: bundleStore.active()
        val intent = Intent(this, SettingsActivity::class.java)
            .putExtra(SettingsActivity.EXTRA_BUNDLE_VERSION, b.version)
            .putExtra(SettingsActivity.EXTRA_BUNDLE_SOURCE, b.source)
            .putExtra(SettingsActivity.EXTRA_BUNDLE_PLACEHOLDER, b.isPlaceholder)
        if (b.source == BundleStore.SOURCE_CACHED) intent.putExtra(SettingsActivity.EXTRA_RESETTABLE_TO, bundleStore.embedded().version)
        bgAtSettings = bg.enabled to bg.refreshMinutes
        @Suppress("DEPRECATION") // platform Activity: no AndroidX result API here
        startActivityForResult(intent, REQUEST_SETTINGS)
    }

    private fun onSettingsResult(data: Intent?) {
        if (bgAtSettings != (bg.enabled to bg.refreshMinutes)) onBackgroundRemindersChanged()
        bgAtSettings = null
        val action = data?.getStringExtra(SettingsActivity.EXTRA_ACTION)
        // Settings downloaded a bundle: install it now, reloading if the user chose Reload now there.
        if (data?.getBooleanExtra(SettingsActivity.EXTRA_BUNDLE_INSTALLED, false) == true) {
            onBundleInstalled(reloadNow = action == SettingsActivity.ACTION_RELOAD)
        }
        when (action) {
            SettingsActivity.ACTION_CHECK_UPDATES -> updates.check(manual = true)
            SettingsActivity.ACTION_CLEAR_SITE_DATA -> clearSiteData()
            SettingsActivity.ACTION_RESET_BUNDLE -> resetBundleToEmbedded()
        }
    }

    /** The background-reminder switch or interval changed in settings. */
    private fun onBackgroundRemindersChanged() {
        installScript(authRelay = relayUrl != null)
        if (!bg.enabled) return
        if (notifications.permissionState() == "default") notifications.requestPermission(this, REQUEST_NOTIFICATIONS)
        bridge.send("bg.request")
    }

    // --- Bundle updates and health (SPEC §8.4-8.5) -------------------------------------------

    private fun onBundleInstalled(reloadNow: Boolean) {
        installScript(authRelay = relayUrl != null)
        if (reloadNow) {
            cancelHealthTimer()
            healthArmPending = true
            webView?.reload()
        } else {
            // The next page load is the new bundle's first start.
            healthArmPending = true
        }
    }

    private fun resetBundleToEmbedded() {
        cancelHealthTimer()
        bundleStore.clearCache()
        installScript(authRelay = relayUrl != null)
        webView?.loadUrl(HOME_URL)
    }

    /** Arms the `ready` timeout once per start when an unconfirmed cached bundle is active. */
    private fun armHealthTimer() {
        if (!healthArmPending || healthTimer != null) return
        healthArmPending = false
        if (activeBundle?.source != BundleStore.SOURCE_CACHED) return
        val record = bundleStore.readRecord() ?: return
        if (record.confirmed) return
        val timer = Runnable {
            healthTimer = null
            onHealthTimeout()
        }
        healthTimer = timer
        mainHandler.postDelayed(timer, UpdatePolicy.HEALTH_TIMEOUT_MS)
    }

    private fun cancelHealthTimer() {
        healthTimer?.let { mainHandler.removeCallbacks(it) }
        healthTimer = null
    }

    private fun onBundleReady(version: Int) {
        if (activeBundle?.source != BundleStore.SOURCE_CACHED) return
        val record = bundleStore.readRecord() ?: return
        val next = UpdatePolicy.afterReady(record, version)
        if (next != record) {
            bundleStore.writeRecord(next)
            cancelHealthTimer()
            VauLog.d("cached bundle v$version confirmed")
        }
    }

    private fun onHealthTimeout() {
        if (activeBundle?.source != BundleStore.SOURCE_CACHED) return
        val record = bundleStore.readRecord() ?: return
        val (next, rollback) = UpdatePolicy.afterFailedStart(record)
        if (!rollback) {
            VauLog.w("cached bundle v${record.version}: no ready within ${UpdatePolicy.HEALTH_TIMEOUT_MS} ms")
            bundleStore.writeRecord(next)
            return
        }
        VauLog.w("cached bundle v${record.version} failed twice; rolling back to embedded")
        updateChecker.skippedBundleVersion = maxOf(updateChecker.skippedBundleVersion, record.version)
        resetBundleToEmbedded()
        Toast.makeText(
            this,
            getString(R.string.update_rolled_back, record.version, activeBundle?.version ?: 0),
            Toast.LENGTH_LONG,
        ).show()
    }

    /** "Sign out everywhere locally": the WebView only ever holds Vimcal's cookies and storage. */
    private fun clearSiteData() {
        CookieManager.getInstance().removeAllCookies { CookieManager.getInstance().flush() }
        WebStorage.getInstance().deleteAllData()
        webView?.clearCache(true)
        webView?.loadUrl(HOME_URL)
    }

    companion object {
        const val HOME_URL = "https://calendar.vimcal.com/home"
        const val ACTION_SETTINGS = "io.github.azoff.vimcalt.action.SETTINGS"

        /** Debug builds only: `--es vau.authMethod A|B` persists the sign-in method. */
        const val EXTRA_DEBUG_AUTH_METHOD = "vau.authMethod"

        /** Debug builds only: `--ez vau.authInWebView true` disables sign-in interception (E0). */
        const val EXTRA_DEBUG_AUTH_IN_WEBVIEW = "vau.authInWebView"

        private const val REQUEST_FILE = 1
        private const val REQUEST_NOTIFICATIONS = 2
        private const val REQUEST_SETTINGS = 3
        private const val BACK_TIMEOUT_MS = 400L
    }
}
