package io.github.azoff.vimcalt.update

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import io.github.azoff.vimcalt.VauLog
import java.io.File

/**
 * Hands a verified, downloaded APK to the system installer through a FileProvider URI.
 * The installer itself enforces that the new APK has the same signing key as this app.
 */
object ApkInstaller {
    private const val DIR = "updates"
    private const val MIME = "application/vnd.android.package-archive"

    /** Must match res/xml/file_paths.xml. */
    fun dir(context: Context) = File(context.cacheDir, DIR)

    fun canInstall(context: Context): Boolean = context.packageManager.canRequestPackageInstalls()

    /** Opens "Install unknown apps" for this app. */
    fun openInstallPermissionSettings(activity: Activity): Boolean = try {
        activity.startActivity(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${activity.packageName}".toUri())
        )
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

    fun install(activity: Activity, apk: File): Boolean {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", apk)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return try {
            activity.startActivity(intent)
            true
        } catch (e: ActivityNotFoundException) {
            VauLog.w("no package installer", e)
            false
        }
    }
}
