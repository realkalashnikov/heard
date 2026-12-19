package io.github.realkalashnikov.heard

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class InstallArgs { lateinit var version: String }

@TauriPlugin
class InstallerPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun permission(invoke: Invoke) {
        try {
            val allowed = Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()
            if (!allowed) {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            }
            invoke.resolve(JSObject().apply { put("allowed", allowed) })
        } catch (_: Exception) { invoke.reject("Permission unavailable") }
    }

    @Suppress("DEPRECATION")
    private fun code(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

    @Command
    @Suppress("DEPRECATION")
    fun install(invoke: Invoke) {
        try {
            val version = invoke.parseArgs(InstallArgs::class.java).version
            require(version.matches(Regex("[0-9A-Za-z.+-]{1,100}")))
            val apk = File(activity.cacheDir, "updates/Heard_${version}_android-arm64.apk")
            val pm = activity.packageManager
            val current = pm.getPackageInfo(activity.packageName, PackageManager.GET_SIGNATURES)
            val candidate = requireNotNull(pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNATURES))
            require(candidate.packageName == current.packageName && candidate.versionName == version)
            require(code(candidate) > code(current))
            val trusted = requireNotNull(current.signatures).toSet()
            require(trusted.isNotEmpty() && requireNotNull(candidate.signatures).toSet() == trusted)
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
            activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            })
            invoke.resolve()
        } catch (_: Exception) { invoke.reject("Incompatible APK or installer unavailable") }
    }
}
