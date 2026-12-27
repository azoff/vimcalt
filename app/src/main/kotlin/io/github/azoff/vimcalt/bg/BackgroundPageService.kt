package io.github.azoff.vimcalt.bg

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.MainActivity
import io.github.azoff.vimcalt.R
import io.github.azoff.vimcalt.VauLog
import io.github.azoff.vimcalt.notify.NotificationBridge
import io.github.azoff.vimcalt.notify.NotifyEvent
import io.github.azoff.vimcalt.notify.ScheduleMessage
import io.github.azoff.vimcalt.update.BundleStore
import io.github.azoff.vimcalt.web.BootConfig
import io.github.azoff.vimcalt.web.Bridge
import io.github.azoff.vimcalt.web.BridgeMessage
import io.github.azoff.vimcalt.web.InjectScript
import io.github.azoff.vimcalt.web.NavigationPolicy
import io.github.azoff.vimcalt.web.VimcalWebView

/**
 * One background-reminder wake (SPEC §7.2): a short foreground service that keeps the process
 * running until [WakePlan.holdUntil]. If the activity's page is alive it simply keeps it running;
 * otherwise it loads Vimcal in a headless WebView with the same inject bundle, so Vimcal's own
 * reminder check runs and its notifications reach Android through the shim. The page's new list
 * of reminder times (`bg.schedule`) re-arms the alarm. Notification text is shown and discarded.
 */
class BackgroundPageService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var bg: BackgroundReminders
    private lateinit var notifications: NotificationBridge
    private var wakeLock: PowerManager.WakeLock? = null
    private var webView: WebView? = null
    private var startedAt = 0L
    private var endAt = 0L
    private val finishRunnable = Runnable { finish() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        bg = BackgroundReminders(this)
        notifications = NotificationBridge(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        goForeground()
        val now = System.currentTimeMillis()
        if (!bg.enabled) {
            finish()
            return START_NOT_STICKY
        }
        if (startedAt == 0L) {
            startedAt = now
            bg.lastRefresh = now
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vimcalt:bg-reminders")
                .apply { acquire(WakePlan.MAX_RUN_MS + 10_000L) }
            PageRegistry.setActivityListener { dropHeadless("activity started") }
            if (!PageRegistry.activityPage) startHeadless()
            else bg.log("wake: app page already open, kept running")
        }
        extend(WakePlan.holdUntil(now, bg.upcoming(now)))
        return START_NOT_STICKY
    }

    private fun extend(until: Long) {
        val capped = minOf(until, startedAt + WakePlan.MAX_RUN_MS)
        if (capped <= endAt) return
        endAt = capped
        handler.removeCallbacks(finishRunnable)
        handler.postDelayed(finishRunnable, (endAt - System.currentTimeMillis()).coerceAtLeast(0L))
    }

    private fun goForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        // A check is not news: no launcher dot for it (the first release's channel badged, so it is replaced).
        nm.deleteNotificationChannel(OLD_CHANNEL_ID)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, getString(R.string.bg_channel), NotificationManager.IMPORTANCE_MIN)
                .apply { setShowBadge(false) }
        )
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
        )
        val n = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.bg_running))
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(FOREGROUND_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
        } else {
            startForeground(FOREGROUND_ID, n)
        }
    }

    @SuppressLint("RequiresFeature") // checked through VimcalWebView.isSupported()
    private fun startHeadless() {
        if (!VimcalWebView.isSupported()) return bg.log("wake: WebView lacks document-start scripts, nothing to run")
        val bridge = Bridge(::onBridgeMessage)
        val wv = VimcalWebView.create(this, bridge)
        val bundle = BundleStore(this).active()
        val boot = BootConfig(
            shellApi = BuildConfig.SHELL_API,
            shellVersion = BuildConfig.VERSION_NAME,
            bundleVersion = bundle.version,
            bundleSource = bundle.source,
            authRelay = null,
            notificationPermission = notifications.permissionState(),
            bgReminders = true,
            background = true,
        )
        val script = InjectScript.assemble(
            boot = boot,
            bundle = bundle.code,
            spike = BuildConfig.SPIKE_SCRIPTS || bundle.isPlaceholder,
            probe = false,
        )
        WebViewCompat.addDocumentStartJavaScript(wv, script, setOf(NavigationPolicy.APP_ORIGIN))
        wv.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                bridge.reset()
            }

            // Nothing leaves Vimcal's page here: no sign-in, no links, no other sites.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                !NavigationPolicy.isAppUrl(request.url.toString())

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (view == webView) dropHeadless("renderer gone")
                return true
            }
        }
        webView = wv
        wv.loadUrl(MainActivity.HOME_URL)
        bg.log("wake: loading background page (bundle v${bundle.version})")
        VauLog.d("bg: headless page loading (bundle v${bundle.version})")
    }

    private fun onBridgeMessage(msg: BridgeMessage) {
        val body = msg.body
        when (msg.type) {
            "ready" -> bg.log(
                "background page ready after ${(System.currentTimeMillis() - startedAt) / 1000}s, " +
                    "modules ${body.optJSONObject("modules")?.let { m -> m.keys().asSequence().count { m.optString(it) == "ok" } } ?: 0} ok"
            )
            "notify.show" -> {
                bg.log(
                    if (notifications.permissionState() == "granted") "reminder notification shown"
                    else "reminder not shown: notifications are off for Vimcalt"
                )
                bg.log(NotifyEvent.matchLine(body, NotifyEvent.parse(body.optJSONObject("event")), "background"))
                notifications.show(
                    nid = body.optInt("nid", -1),
                    title = body.optString("title"),
                    body = body.optString("body"),
                    tag = body.optString("tag").ifEmpty { null },
                    pageGeneration = -1, // this page is gone by the time of a tap: the event opens by key
                    event = NotifyEvent.parse(body.optJSONObject("event")),
                )
            }
            "notify.close" -> notifications.close(body.optInt("nid", -1))
            "bg.schedule" -> {
                bg.log("background page scanned: ${ScheduleMessage.times(body).size} reminder minute(s) ahead. ${body.optString("diag")}".trim())
                bg.updateTimes(ScheduleMessage.times(body))
                extend(WakePlan.holdUntil(startedAt, bg.upcoming()))
            }
            "log" -> VauLog.d("bg page[${body.optString("level", "info")}]: ${body.optString("msg").take(500)}")
            else -> Unit
        }
    }

    private fun dropHeadless(why: String) {
        val wv = webView ?: return
        webView = null
        VauLog.d("bg: headless page dropped ($why)")
        bg.log("background page closed ($why)")
        wv.stopLoading()
        wv.destroy()
    }

    private fun finish() {
        handler.removeCallbacks(finishRunnable)
        PageRegistry.setActivityListener(null)
        dropHeadless("run over")
        CookieManager.getInstance().flush()
        bg.schedule()
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        startedAt = 0L
        endAt = 0L
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // Android 14+: a short service that overruns is told to stop.
    override fun onTimeout(startId: Int, fgsType: Int) {
        finish()
    }

    override fun onDestroy() {
        if (startedAt != 0L) finish()
        super.onDestroy()
    }

    companion object {
        const val CHANNEL_ID = "background_checks"
        private const val OLD_CHANNEL_ID = "background"
        private const val FOREGROUND_ID = 7301
    }
}
