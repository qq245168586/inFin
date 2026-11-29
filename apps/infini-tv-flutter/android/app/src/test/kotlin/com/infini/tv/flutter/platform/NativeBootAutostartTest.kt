package com.infini.tv.flutter.platform

import android.app.AlarmManager
import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class NativeBootAutostartTest {
    private val context: Application get() = RuntimeEnvironment.getApplication()
    @After fun disable() { NativeBootAutostart.setEnabled(context, false) }

    @Test fun defaultDisabledBootCannotLaunchOrSchedule() {
        assertFalse(NativeBootAutostart.enabled(context))
        NativeBootCompletedReceiver().onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertTrue(shadowOf(context.getSystemService(AlarmManager::class.java)).scheduledAlarms.isEmpty())
        NativeBootLaunchReceiver().onReceive(context, Intent())
        assertNull(shadowOf(context).nextStartedActivity)
    }

    @Test fun explicitOptInSchedulesOnlyOwnReceiverAndOptOutCancels() {
        assertTrue(NativeBootAutostart.setEnabled(context, true))
        assertEquals(PackageManager.COMPONENT_ENABLED_STATE_ENABLED, context.packageManager.getComponentEnabledSetting(
            ComponentName(context, NativeBootCompletedReceiver::class.java)))
        val receiver = NativeBootCompletedReceiver()
        receiver.onReceive(context, Intent("com.infini.tv.action.DEBUG_AUTOSTART"))
        val alarms = shadowOf(context.getSystemService(AlarmManager::class.java))
        assertTrue(alarms.scheduledAlarms.isEmpty())
        receiver.onReceive(context, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(1, alarms.scheduledAlarms.size)
        assertTrue(NativeBootAutostart.setEnabled(context, false))
        assertTrue(alarms.scheduledAlarms.isEmpty())
        NativeBootLaunchReceiver().onReceive(context, Intent())
        assertNull(shadowOf(context).nextStartedActivity)
    }
}
