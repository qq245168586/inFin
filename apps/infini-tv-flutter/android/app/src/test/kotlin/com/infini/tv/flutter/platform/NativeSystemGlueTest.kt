package com.infini.tv.flutter.platform

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.provider.Settings
import io.flutter.embedding.engine.plugins.FlutterPlugin
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities
import java.io.File
import java.security.MessageDigest
import java.util.Locale

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = Application::class)
class NativeSystemGlueTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()

    @Test fun capabilitiesDeviceIdIsIndependentUppercaseAndDiagnosticsSafe() {
        val oldLocale = Locale.getDefault()
        val oldId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        try {
            Locale.setDefault(Locale("tr", "TR"))
            Settings.Secure.putString(context.contentResolver, Settings.Secure.ANDROID_ID, "0123456789abcdef")
            // Only applicationContext is used by getCapabilities; do not start a native Flutter engine.
            val binding = FlutterPlugin.FlutterPluginBinding::class.java.constructors.single()
                .newInstance(context, null, null, null, null, null, null)
            val plugin = NativePlaybackPlugin()
            NativePlaybackPlugin::class.java.getDeclaredField("binding").apply { isAccessible = true }
                .set(plugin, binding)
            val capabilities = plugin.getCapabilities()
            assertEquals("COM-INFINI-TV-FLUTTER-0123456789ABCDEF", capabilities.deviceId)
            assertEquals(context.packageName, capabilities.applicationId)
            assertFalse(capabilities.deviceId.contains('.'))
            assertTrue(capabilities.deviceId.matches(Regex("^[A-Za-z0-9_-]{1,80}$")))
            assertEquals(capabilities.deviceId, plugin.getCapabilities().deviceId)
            assertEquals("0123456789abcdef", Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID))
        } finally {
            Settings.Secure.putString(context.contentResolver, Settings.Secure.ANDROID_ID, oldId)
            Locale.setDefault(oldLocale)
        }
    }

    @Test fun bundledCueExportMatchesReadOnlyLegacyBytes() {
        val assets = NativePlaybackResources.export(context)
        val expected = mapOf(
            assets.warmCuePath to "382728c222c23f29ea4be8ab45150860d9a52bfda7f8f965b2153e781fe732ab",
            assets.coolCuePath to "51ec9ca44758118825c2a2f17b99dbcbe19af1a14f4e45656c45135c032abfbf",
            assets.dingCuePath to "382728c222c23f29ea4be8ab45150860d9a52bfda7f8f965b2153e781fe732ab",
            assets.endCuePath to "796dba61fefa790b9df7b4a5fbb270484bea56e9e2bbdf5bac8e659ade721321"
        )
        val paths = PrivateMediaPaths(listOf(File(context.filesDir, "support")))
        expected.forEach { (path, hash) ->
            val bytes = paths.requireFile(path).readBytes()
            assertEquals(hash, MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) })
        }
        assertEquals(assets, NativePlaybackResources.export(context))
    }

    @Test fun crashRecordOmitsMessagesAndCompareClearPreservesNewerRecord() {
        NativeCrashStore.record(context, IllegalStateException("secret-mqtt-credential"))
        val first = NativeCrashStore.read(context)!!
        assertFalse(first.contains("secret-mqtt-credential"))
        assertEquals(IllegalStateException::class.java.name, JSONObject(first).getString("exceptionType"))
        NativeCrashStore.record(context, IllegalArgumentException("different-secret"))
        NativeCrashStore.clear(context, first)
        val second = NativeCrashStore.read(context)!!
        assertNotEquals(first, second)
        NativeCrashStore.clear(context, second)
        assertNull(NativeCrashStore.read(context))
    }

    @Test fun networkCallbackReportsCapabilityAndDetachesWithoutLateEvents() {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val shadow = shadowOf(manager)
        val current = manager.activeNetwork!!
        val caps = ShadowNetworkCapabilities.newInstance()
        shadowOf(caps).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadow.setNetworkCapabilities(current, caps)
        val events = mutableListOf<Boolean>()
        val monitor = NativeNetworkMonitor(context) { events.add(it) }
        monitor.start()
        assertTrue(monitor.available())
        val callback = shadow.networkCallbacks.single()
        shadowOf(caps).removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        callback.onCapabilitiesChanged(current, caps)
        assertEquals(listOf(true, false), events)
        monitor.stop()
        assertTrue(shadow.networkCallbacks.isEmpty())
        shadowOf(caps).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        callback.onCapabilitiesChanged(current, caps)
        assertEquals(listOf(true, false), events)
    }
}
