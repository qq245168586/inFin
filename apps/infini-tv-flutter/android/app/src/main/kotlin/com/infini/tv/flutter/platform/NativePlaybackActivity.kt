package com.infini.tv.flutter.platform

import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import com.infini.tv.flutter.platform.design.PlaybackTokens
import java.lang.ref.WeakReference

class NativePlaybackActivity : Activity() {
    companion object { internal const val LEASE = "playback-presentation-lease" }
    private val handler = Handler(Looper.getMainLooper())
    private var lease: String? = null
    private lateinit var page: PlaybackPage
    private var started = false
    private val changed: () -> Unit = { refresh() }
    private val ticker = object : Runnable {
        override fun run() {
            refresh()
            if (started && !isFinishing) handler.postDelayed(this, PlaybackTokens.redrawIntervalMs)
        }
    }

    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lease = intent.getStringExtra(LEASE)
        if (lease == null || lease != PlaybackHostRegistry.lease) { finish(); return }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        page = PlaybackPage(this)
        setContentView(page)
    }

    override fun onStart() {
        super.onStart()
        if (!::page.isInitialized || lease != PlaybackHostRegistry.lease) { finish(); return }
        started = true
        PlaybackHostRegistry.foregroundHost = WeakReference(this)
        PlaybackHostRegistry.onChanged = changed
        handler.post(ticker)
    }

    private fun refresh() {
        if (lease != PlaybackHostRegistry.lease) {
            if (::page.isInitialized) page.release()
            finish()
            return
        }
        if (!started) return
        val frame = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime()) ?: return
        val orientation = if (frame.plan.horizontal) ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        if (requestedOrientation != orientation) requestedOrientation = orientation
        page.render(frame)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (::page.isInitialized) page.relayout()
    }

    override fun onStop() {
        started = false
        if (PlaybackHostRegistry.foregroundHost?.get() === this) PlaybackHostRegistry.foregroundHost = null
        handler.removeCallbacksAndMessages(null)
        if (::page.isInitialized) page.release()
        // Keep the close listener attached while stopped; explicit Dart close must finish this host.
        super.onStop()
    }

    @Deprecated("Android callback retained for API 26+ TV remotes")
    override fun onBackPressed() {
        closeOwnLease(HostCloseReason.BACK)
        finish()
    }

    private fun closeOwnLease(reason: HostCloseReason) {
        if (lease == PlaybackHostRegistry.lease) PlaybackHostRegistry.execution.plan?.let {
            PlaybackHostRegistry.close(it.sessionId, it.revision, reason)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::page.isInitialized) page.release()
        if (PlaybackHostRegistry.onChanged === changed) PlaybackHostRegistry.onChanged = null
        if (!isChangingConfigurations && isFinishing) closeOwnLease(HostCloseReason.UNAVAILABLE)
        super.onDestroy()
    }
}
