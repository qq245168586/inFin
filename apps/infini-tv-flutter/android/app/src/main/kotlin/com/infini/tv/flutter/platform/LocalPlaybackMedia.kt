package com.infini.tv.flutter.platform

import android.content.Context
import android.media.MediaPlayer
import android.media.AudioAttributes
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.VideoView
import java.io.File
import java.io.FileInputStream

/** All async callbacks carry the current presentation generation, including prepared-after-stop. */
internal class LocalPlaybackMedia(
    private val context: Context,
    private val createAudio: () -> MediaPlayer = { MediaPlayer() },
    private val createVideo: (Context) -> VideoView = { VideoView(it) }
) {
    private val generation = MediaGeneration()
    private val audioGeneration = MediaGeneration()
    private val videos = mutableListOf<VideoView>()
    private var audio: MediaPlayer? = null
    private val paths = PrivateMediaPaths(listOf(File(context.filesDir, "support"), context.cacheDir))
    private var token = generation.begin()
    private var current: PlaybackFrame? = null
    private var lastAudioKey: String? = null
    private var audioKey: String? = null
    private var audioPrepared = false
    private var audioSessionId: String? = null

    fun begin(frame: PlaybackFrame) {
        releaseVideos()
        if (audioSessionId != frame.plan.sessionId) {
            releaseAudio()
            lastAudioKey = null
            audioSessionId = frame.plan.sessionId
        }
        current = frame
        token = generation.begin()
        syncAudio(frame)
    }

    fun addVideo(container: FrameLayout, tile: PlaybackTile, frame: PlaybackFrame) {
        val path = tile.localPath ?: return
        val captured = token
        val video = createVideo(context)
        videos.add(video)
        container.addView(video, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
        fun valid() = generation.accepts(captured)
        video.setOnPreparedListener { player ->
            if (!valid()) return@setOnPreparedListener
            player.isLooping = true
            player.setVolume(0f, 0f)
            val live = PlaybackHostRegistry.execution.frame(android.os.SystemClock.elapsedRealtime()) ?: return@setOnPreparedListener
            if (live.plan.sessionId != current?.plan?.sessionId || live.stage.id != current?.stage?.id) return@setOnPreparedListener
            val position = if (player.duration > 0) (live.stageElapsedMs % player.duration).toInt() else 0
            video.seekTo(position)
            if (shouldPlayVideo(live)) video.start() else video.pause()
        }
        video.setOnErrorListener { _, what, extra ->
            if (valid()) current?.let { PlaybackHostRegistry.failure(it, tile.id, "video-$what-$extra") }
            true
        }
        try {
            // Only this canonical, private, readable absolute path reaches VideoView.
            video.setVideoPath(paths.requireFile(path).path)
        } catch (_: Exception) {
            if (valid()) PlaybackHostRegistry.failure(frame, tile.id, "local-file-unavailable")
        }
    }

    fun updateAnchor(frame: PlaybackFrame) {
        current = frame
        videos.forEach {
            if (it.duration > 0) it.seekTo((frame.stageElapsedMs % it.duration).toInt())
            if (shouldPlayVideo(frame)) it.start() else it.pause()
        }
        syncAudio(frame)
        playCue(frame)
    }

    // Preview freezes the supplied course clock, not the local demonstration video.
    private fun shouldPlayVideo(frame: PlaybackFrame) =
        (frame.plan.playing || frame.stage.phase == PlaybackPhase.PREVIEW) &&
            frame.elapsedMs < frame.plan.totalMs

    private fun syncAudio(frame: PlaybackFrame) {
        if (!audioPrepared) return
        if (!frame.plan.playing) audio?.pause()
        else { audio?.start(); lastAudioKey = audioKey }
    }

    fun playCue(frame: PlaybackFrame) {
        val path = frame.stage.audioLocalPath ?: return
        val key = "${frame.plan.sessionId}/${frame.stage.id}"
        if (!frame.plan.playing || lastAudioKey == key || audioKey == key) return
        releaseAudio()
        val captured = audioGeneration.begin()
        val player = createAudio()
        player.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        audio = player
        audioKey = key
        audioPrepared = false
        player.setOnPreparedListener {
            if (audioGeneration.accepts(captured)) {
                audioPrepared = true
                val live = PlaybackHostRegistry.execution.frame(android.os.SystemClock.elapsedRealtime())
                if (current?.plan?.playing == true && live != null && live.plan.sessionId == frame.plan.sessionId && live.elapsedMs < live.plan.totalMs) {
                    lastAudioKey = key
                    it.start()
                }
            }
        }
        player.setOnErrorListener { _, what, extra ->
            if (audioGeneration.accepts(captured)) {
                PlaybackHostRegistry.failure(frame, "", "audio-$what-$extra")
                lastAudioKey = key
                releaseAudio()
            }
            true
        }
        player.setOnCompletionListener {
            if (audioGeneration.accepts(captured)) releaseAudio()
        }
        try {
            FileInputStream(paths.requireFile(path)).use { player.setDataSource(it.fd) }
            player.prepareAsync()
        } catch (_: Exception) {
            if (audioGeneration.accepts(captured)) PlaybackHostRegistry.failure(frame, "", "audio-file-unavailable")
            lastAudioKey = key
            releaseAudio()
        }
    }

    fun freezeAtEnd() {
        videos.forEach { if (it.isPlaying) it.pause() }
        if (audioPrepared) audio?.pause()
    }

    fun release() {
        releaseVideos()
        releaseAudio()
        current = null
    }

    private fun releaseVideos() {
        generation.invalidate()
        videos.forEach {
            it.setOnPreparedListener(null)
            it.setOnErrorListener(null)
            it.setOnCompletionListener(null)
            it.stopPlayback()
        }
        videos.clear()
    }

    private fun releaseAudio() {
        audioGeneration.invalidate()
        audio?.setOnPreparedListener(null)
        audio?.setOnErrorListener(null)
        audio?.setOnCompletionListener(null)
        audio?.release()
        audio = null
        audioKey = null
        audioPrepared = false
    }
}
