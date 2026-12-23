package io.github.azoff.vimcalt.update

import android.app.Activity
import android.app.AlertDialog
import android.widget.Toast
import io.github.azoff.vimcalt.BuildConfig
import io.github.azoff.vimcalt.R
import java.io.File

/**
 * The update prompts (SPEC §8.4): nothing is downloaded or applied without the user's consent.
 * A newer APK is offered first; the JS-only update is offered after it unless the user chose to
 * install the APK (which embeds the same bundle).
 */
class UpdateFlow(
    private val activity: Activity,
    private val checker: UpdateChecker,
    private val activeBundleVersion: () -> Int,
    /** A new bundle is cached; re-install the document-start script, and reload if asked. */
    private val onBundleInstalled: (reloadNow: Boolean) -> Unit,
) {
    private var checking = false
    private var downloading = false

    /** A verified APK waiting for the "Install unknown apps" permission. */
    private var pendingApk: File? = null

    fun check(manual: Boolean) {
        if (checking || downloading) {
            if (manual) toast(R.string.update_busy)
            return
        }
        checking = true
        if (manual) toast(R.string.update_checking)
        checker.check(manual, activeBundleVersion()) { result ->
            checking = false
            if (!alive()) return@check
            when (result) {
                is UpdateChecker.Result.Offer -> offer(result.offer)
                UpdateChecker.Result.UpToDate -> if (manual) toast(R.string.update_up_to_date)
                UpdateChecker.Result.NoRelease -> if (manual) toast(R.string.update_no_release)
                UpdateChecker.Result.BadSignature -> if (manual) toast(R.string.update_bad_signature)
                UpdateChecker.Result.Failed -> if (manual) toast(R.string.update_failed)
                UpdateChecker.Result.NotDue -> Unit
            }
        }
    }

    /** Call from Activity.onResume: continues an install after the permission screen. */
    fun onResume() {
        val apk = pendingApk ?: return
        if (ApkInstaller.canInstall(activity)) {
            pendingApk = null
            if (!ApkInstaller.install(activity, apk)) toast(R.string.update_no_installer)
        }
    }

    private fun offer(offer: UpdateOffer) {
        if (offer.apk) offerApk(offer) else if (offer.bundle) offerBundle(offer.manifest)
    }

    private fun offerApk(offer: UpdateOffer) {
        val m = offer.manifest
        var thenBundle = offer.bundle
        AlertDialog.Builder(activity)
            .setTitle(R.string.update_apk_title)
            .setMessage(activity.getString(R.string.update_apk_message, m.apk.versionName, BuildConfig.VERSION_NAME))
            .setPositiveButton(R.string.update_apk_install) { _, _ ->
                thenBundle = false
                downloadApk(m)
            }
            .setNeutralButton(R.string.update_skip) { _, _ -> checker.skippedApkVersionCode = m.apk.versionCode }
            .setNegativeButton(R.string.update_later, null)
            .setOnDismissListener { if (thenBundle && alive()) offerBundle(m) }
            .show()
    }

    private fun offerBundle(m: ReleaseManifest) {
        AlertDialog.Builder(activity)
            .setTitle(R.string.update_bundle_title)
            .setMessage(activity.getString(R.string.update_bundle_message, m.bundle.version, activeBundleVersion()))
            .setPositiveButton(R.string.update_bundle_update) { _, _ -> downloadBundle(m) }
            .setNeutralButton(R.string.update_skip) { _, _ -> checker.skippedBundleVersion = m.bundle.version }
            .setNegativeButton(R.string.update_later, null)
            .show()
    }

    private fun downloadBundle(m: ReleaseManifest) {
        downloading = true
        toast(R.string.update_downloading)
        checker.downloadBundle(m) { ok ->
            downloading = false
            if (!alive()) return@downloadBundle
            if (!ok) {
                toast(R.string.update_download_failed)
                return@downloadBundle
            }
            onBundleInstalled(false)
            AlertDialog.Builder(activity)
                .setTitle(R.string.update_bundle_title)
                .setMessage(activity.getString(R.string.update_bundle_ready, m.bundle.version))
                .setPositiveButton(R.string.update_reload_now) { _, _ -> onBundleInstalled(true) }
                .setNegativeButton(R.string.update_later, null)
                .show()
        }
    }

    private fun downloadApk(m: ReleaseManifest) {
        downloading = true
        toast(R.string.update_downloading)
        checker.downloadApk(m) { file ->
            downloading = false
            if (!alive()) return@downloadApk
            when {
                file == null -> toast(R.string.update_download_failed)
                ApkInstaller.canInstall(activity) -> {
                    if (!ApkInstaller.install(activity, file)) toast(R.string.update_no_installer)
                }
                else -> askInstallPermission(file)
            }
        }
    }

    private fun askInstallPermission(apk: File) {
        AlertDialog.Builder(activity)
            .setTitle(R.string.update_apk_title)
            .setMessage(R.string.update_install_permission)
            .setPositiveButton(R.string.settings_open_settings) { _, _ ->
                pendingApk = apk
                if (!ApkInstaller.openInstallPermissionSettings(activity)) {
                    pendingApk = null
                    toast(R.string.update_no_installer)
                }
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun alive() = !activity.isFinishing && !activity.isDestroyed

    private fun toast(res: Int) = Toast.makeText(activity, res, Toast.LENGTH_SHORT).show()
}
