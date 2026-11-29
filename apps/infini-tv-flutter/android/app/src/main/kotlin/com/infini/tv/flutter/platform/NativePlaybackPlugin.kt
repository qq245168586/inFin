package com.infini.tv.flutter.platform

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import java.io.File
import java.util.Locale
import com.infini.tv.flutter.platform.contract.BridgePolicy

class NativePlaybackPlugin : FlutterPlugin, ActivityAware, NativePlaybackApi {
    private lateinit var binding: FlutterPlugin.FlutterPluginBinding
    private var activity: Activity? = null
    private lateinit var paths: PrivateMediaPaths
    private lateinit var validator: PlaybackPlanValidator
    private var network: NativeNetworkMonitor? = null

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        this.binding = binding
        val context = binding.applicationContext
        paths = PrivateMediaPaths(listOf(File(context.filesDir, "support"), context.cacheDir))
        validator = PlaybackPlanValidator(paths)
        NativePlaybackApi.setUp(binding.binaryMessenger, this)
        PlaybackHostRegistry.events = PlaybackEvents(binding.binaryMessenger)
        network = NativeNetworkMonitor(context) { available ->
            PlaybackHostRegistry.events?.networkChanged(available) { }
        }.also { it.start() }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        NativePlaybackApi.setUp(binding.binaryMessenger, null)
        network?.stop()
        network = null
        PlaybackHostRegistry.execution.plan?.let {
            PlaybackHostRegistry.close(it.sessionId, it.revision, HostCloseReason.ENGINE_DETACHED)
        }
        PlaybackHostRegistry.events = null
        activity = null
    }
    override fun onAttachedToActivity(binding: ActivityPluginBinding) { activity = binding.activity }
    override fun onDetachedFromActivityForConfigChanges() { activity = null }
    override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) { activity = binding.activity }
    override fun onDetachedFromActivity() { activity = null }

    override fun isNetworkAvailable() = network?.available() ?: false
    override fun getPlaybackAssets() = NativePlaybackResources.export(binding.applicationContext)
    override fun getBootAutostartEnabled() = NativeBootAutostart.enabled(binding.applicationContext)
    override fun setBootAutostartEnabled(enabled: Boolean) = NativeBootAutostart.setEnabled(binding.applicationContext, enabled)
    override fun readNativeCrash() = NativeCrashStore.read(binding.applicationContext)
    override fun clearNativeCrash(expectedRecord: String) = NativeCrashStore.clear(binding.applicationContext, expectedRecord)

    @Suppress("DEPRECATION")
    override fun getCapabilities(): NativeCapabilities {
        val context = binding.applicationContext
        val support = File(context.filesDir, "support")
        check(support.isDirectory || support.mkdirs()) { "support-directory-unavailable" }
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        check(!androidId.isNullOrBlank()) { "android-id-unavailable" }
        return NativeCapabilities(BridgePolicy.schemaVersion,
            "${context.packageName.replace('.', '-')}-$androidId".uppercase(Locale.ROOT),
            context.packageName, info.versionName ?: "", support.canonicalPath,
            context.cacheDir.canonicalPath, Build.VERSION.SDK_INT.toLong(), true,
            context.packageManager.canRequestPackageInstalls())
    }

    override fun openPlayback(plan: PlaybackPlan): PlaybackCommandResult = command {
        validator.validate(plan)
        if (PlaybackHostRegistry.execution.plan?.sessionId == plan.sessionId) {
            return@command PlaybackHostRegistry.update(plan)
        }
        val host = PlaybackHostRegistry.foregroundHost?.get() ?: activity ?: return@command false
        if (host.isFinishing || host.isDestroyed || !host.hasWindowFocus()) return@command false
        if (!PlaybackHostRegistry.open(plan)) return@command false
        try {
            host.startActivity(Intent(host, NativePlaybackActivity::class.java)
                .putExtra(NativePlaybackActivity.LEASE, PlaybackHostRegistry.lease))
        } catch (error: RuntimeException) {
            PlaybackHostRegistry.close(plan.sessionId, plan.revision, HostCloseReason.UNAVAILABLE)
            throw error
        }
        true
    }

    override fun updatePlayback(plan: PlaybackPlan): PlaybackCommandResult = command {
        validator.validate(plan)
        PlaybackHostRegistry.update(plan)
    }

    override fun closePlayback(sessionId: String, revision: Long) = command {
        PlaybackHostRegistry.close(sessionId, revision, HostCloseReason.REQUESTED)
    }

    private fun command(action: () -> Boolean): PlaybackCommandResult = try {
        if (action()) PlaybackCommandResult(true, "") else PlaybackCommandResult(false, "stale-or-unavailable")
    } catch (error: IllegalArgumentException) {
        PlaybackCommandResult(false, error.message ?: "invalid-plan")
    } catch (_: RuntimeException) {
        PlaybackCommandResult(false, "platform-unavailable")
    }

    @Suppress("DEPRECATION")
    private fun inspectFile(localPath: String): Pair<File?, ApkInspection> {
        val context = binding.applicationContext
        val file = try { paths.requireFile(localPath) } catch (_: Exception) {
            return null to ApkInspection(false, "", "", "private-apk-unavailable")
        }
        val manager = context.packageManager
        // Require exact current signer set, including multi-signer APKs. Rotation is fail-closed.
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val candidate = manager.getPackageArchiveInfo(file.path, flags)
            ?: return null to ApkInspection(false, "", "", "invalid-apk")
        val installed = manager.getPackageInfo(context.packageName, flags)
        fun signatures(info: android.content.pm.PackageInfo): Set<String> =
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else info.signatures)
                ?.map { it.toCharsString() }?.toSet() ?: emptySet()
        val inspection = ApkIdentity.inspect(context.packageName, candidate.packageName,
            candidate.versionName ?: "", signatures(installed), signatures(candidate))
        return (if (inspection.accepted) file else null) to inspection
    }

    override fun inspectApk(localPath: String): ApkInspection = try {
        inspectFile(localPath).second
    } catch (_: RuntimeException) { ApkInspection(false, "", "", "inspection-unavailable") }

    override fun installApk(localPath: String): InstallStatus {
        val host = activity ?: return InstallStatus.UNAVAILABLE
        if (host.isFinishing || !host.hasWindowFocus()) return InstallStatus.UNAVAILABLE
        val file = try { inspectFile(localPath).first } catch (_: RuntimeException) { null }
            ?: return InstallStatus.INVALID_PACKAGE
        val manager = host.packageManager
        if (!manager.canRequestPackageInstalls()) return InstallStatus.PERMISSION_REQUIRED
        return try {
            val uri = FileProvider.getUriForFile(host, "${host.packageName}.isolated.installer", file)
            host.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            InstallStatus.LAUNCHED
        } catch (_: RuntimeException) { InstallStatus.UNAVAILABLE }
    }

    override fun openInstallPermissionSettings(): Boolean {
        val host = activity ?: return false
        if (host.isFinishing || !host.hasWindowFocus()) return false
        return try {
            host.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${host.packageName}")))
            true
        } catch (_: RuntimeException) { false }
    }
}
