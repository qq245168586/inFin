package com.infini.tv.flutter.platform

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper

/** OS transport availability only. No reachability probes, auth or reconnect policy. */
internal class NativeNetworkMonitor(context: Context, private val publish: (Boolean) -> Unit) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private var attached = false
    private var last: Boolean? = null
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = emit()
        override fun onLost(network: Network) = emit()
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = emit()
        override fun onUnavailable() = emit()
    }

    fun available(): Boolean {
        val network = manager?.activeNetwork ?: return false
        return manager.getNetworkCapabilities(network)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    }

    fun start() {
        if (attached) return
        attached = true
        try { manager?.registerDefaultNetworkCallback(callback, handler) }
        catch (_: RuntimeException) { attached = false }
        emit()
    }

    private fun emit() {
        if (!attached) return
        val current = available()
        if (current == last) return
        last = current
        publish(current)
    }

    fun stop() {
        if (attached) try { manager?.unregisterNetworkCallback(callback) } catch (_: RuntimeException) { }
        attached = false
        handler.removeCallbacksAndMessages(null)
        last = null
    }
}
