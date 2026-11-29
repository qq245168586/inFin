package com.infini.tv.flutter.platform

import android.os.SystemClock
import java.util.UUID
import java.lang.ref.WeakReference
import android.app.Activity

/** Process-local presentation lease. Dart remains the only session owner. */
internal object PlaybackHostRegistry {
    val execution = PlaybackExecution()
    var lease: String? = null
        private set
    var onChanged: (() -> Unit)? = null
    var events: PlaybackEvents? = null
    var foregroundHost: WeakReference<Activity>? = null

    fun open(plan: PlaybackPlan): Boolean {
        if (!execution.canOpen(plan)) return false
        val old = execution.plan
        if (old?.sessionId == plan.sessionId) return update(plan)
        if (old != null) close(old.sessionId, old.revision, HostCloseReason.REPLACED)
        if (!execution.open(plan, SystemClock.elapsedRealtime())) return false
        lease = UUID.randomUUID().toString()
        return true
    }

    fun update(plan: PlaybackPlan): Boolean {
        if (!execution.update(plan, SystemClock.elapsedRealtime())) return false
        onChanged?.invoke()
        return true
    }

    fun close(sessionId: String, revision: Long, reason: HostCloseReason): Boolean {
        val old = execution.plan ?: return false
        if (!execution.close(sessionId, revision)) return false
        lease = null
        val listener = onChanged
        onChanged = null
        listener?.invoke()
        events?.hostClosed(PlaybackHostClosed(old.sessionId, revision, reason)) { }
        return true
    }

    fun failure(frame: PlaybackFrame, tileId: String, code: String) {
        val current = execution.plan ?: return
        if (frame.plan.sessionId != current.sessionId || frame.plan.revision != current.revision) return
        if (execution.frame(SystemClock.elapsedRealtime())?.stage?.id != frame.stage.id) return
        events?.playerFailure(PlayerFailure(current.sessionId, current.revision, frame.stage.id, tileId, code)) { }
    }
}
