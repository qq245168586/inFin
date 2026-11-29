package com.infini.tv.flutter.platform

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.SystemClock
import android.os.UserManager
import com.infini.infini_tv_flutter.MainActivity
import com.infini.tv.flutter.platform.contract.BridgePolicy

/** Per-application, explicit opt-in. No old-app preferences, service, network or watchdog. */
internal object NativeBootAutostart {
    private fun preferences(context: Context) = context.getSharedPreferences(BridgePolicy.bootPreferences, Context.MODE_PRIVATE)
    fun enabled(context: Context) = preferences(context).getBoolean(BridgePolicy.bootEnabledKey, false)

    fun setEnabled(context: Context, enabled: Boolean): Boolean {
        if (!preferences(context).edit().putBoolean(BridgePolicy.bootEnabledKey, enabled).commit()) return false
        return try {
            if (!enabled) context.getSystemService(AlarmManager::class.java)?.cancel(pending(context))
            context.packageManager.setComponentEnabledSetting(
                ComponentName(context, NativeBootCompletedReceiver::class.java),
                if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP)
            true
        } catch (_: RuntimeException) {
            preferences(context).edit().putBoolean(BridgePolicy.bootEnabledKey, false).commit()
            false
        }
    }

    private fun pending(context: Context): PendingIntent = PendingIntent.getBroadcast(context, 0,
        Intent(context, NativeBootLaunchReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    fun schedule(context: Context) {
        if (!enabled(context)) return
        val alarm = context.getSystemService(AlarmManager::class.java)
        if (alarm == null) launch(context)
        else alarm.set(AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + BridgePolicy.bootLaunchDelayMs, pending(context))
    }

    fun launch(context: Context) {
        if (!enabled(context) || context.getSystemService(UserManager::class.java)?.isUserUnlocked != true) return
        // Modern Android may deny background Activity launch. Do not bypass that restriction.
        try {
            context.startActivity(Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        } catch (_: RuntimeException) { }
    }
}

class NativeBootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        NativeBootAutostart.schedule(context)
    }
}

class NativeBootLaunchReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = NativeBootAutostart.launch(context)
}
