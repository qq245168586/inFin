package com.infini.tv.flutter.platform

import android.content.Context
import android.content.Intent
import android.media.MediaPlayer
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.VideoView
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.util.UUID
import java.io.FileDescriptor

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = android.app.Application::class)
class NativePlaybackLifecycleTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    private fun plan(): PlaybackPlan {
        val dir = File(context.filesDir, "support").apply { mkdirs() }
        val file = File(dir, "fixture.mp4").apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val tile = PlaybackTile("tile", file.path, 0, 0, 1, "Title", "10", "1", true)
        val stage = PlaybackStage("work", 0, 10000, PlaybackPhase.WORK, PlaybackLayout.GRID,
            "WORK", "", 10000, "SET 1", 0, 3, listOf(tile), 0, true)
        return PlaybackPlan(1, UUID.randomUUID().toString(), 1, 0, true, false, 10000, 10000, true, listOf(stage)).also {
            PlaybackPlanValidator(PrivateMediaPaths(listOf(dir))).validate(it)
        }
    }

    private fun previewPlan(): PlaybackPlan {
        val base = plan()
        val stage = base.stages.single()
        return base.copy(playing = false, trainingTotalMs = 0, stages = listOf(stage.copy(
            phase = PlaybackPhase.PREVIEW, trainingAdvances = false,
            audioLocalPath = stage.tiles.single().localPath
        ))).also {
            PlaybackPlanValidator(PrivateMediaPaths(listOf(File(context.filesDir, "support")))).validate(it)
        }
    }

    @After fun cleanup() {
        PlaybackHostRegistry.execution.plan?.let {
            PlaybackHostRegistry.close(it.sessionId, it.revision, HostCloseReason.REQUESTED)
        }
        PlaybackHostRegistry.onChanged = null
        PlaybackHostRegistry.foregroundHost = null
        PlaybackHostRegistry.events = null
    }

    @Test fun onStopReleasesWithoutClosingAndStartRebindsSameLease() {
        PlaybackHostRegistry.open(plan())
        val lease = PlaybackHostRegistry.lease
        val controller = Robolectric.buildActivity(NativePlaybackActivity::class.java,
            Intent(context, NativePlaybackActivity::class.java).putExtra(NativePlaybackActivity.LEASE, lease))
            .create().start().resume().visible()
        controller.pause().stop()
        assertEquals(lease, PlaybackHostRegistry.lease)
        assertNotNull(PlaybackHostRegistry.execution.plan)
        assertNull(PlaybackHostRegistry.foregroundHost)
        controller.start().resume()
        assertSame(controller.get(), PlaybackHostRegistry.foregroundHost?.get())
        controller.get().onBackPressed()
        assertNull(PlaybackHostRegistry.execution.plan)
        controller.pause().stop().destroy()
    }

    @Test fun oldActivityDestroyDoesNotCloseReplacementSession() {
        PlaybackHostRegistry.open(plan())
        val controller = Robolectric.buildActivity(NativePlaybackActivity::class.java,
            Intent(context, NativePlaybackActivity::class.java).putExtra(NativePlaybackActivity.LEASE, PlaybackHostRegistry.lease))
            .create().start().resume()
        PlaybackHostRegistry.open(plan().copy(sessionId = "replacement"))
        controller.pause().stop().destroy()
        assertEquals("replacement", PlaybackHostRegistry.execution.plan!!.sessionId)
    }

    @Test fun stoppedHostStillClosesOnExplicitDartClose() {
        PlaybackHostRegistry.open(plan())
        val controller = Robolectric.buildActivity(NativePlaybackActivity::class.java,
            Intent(context, NativePlaybackActivity::class.java).putExtra(NativePlaybackActivity.LEASE, PlaybackHostRegistry.lease))
            .create().start().resume().pause().stop()
        val current = PlaybackHostRegistry.execution.plan!!
        PlaybackHostRegistry.close(current.sessionId, current.revision, HostCloseReason.REQUESTED)
        assertTrue(controller.get().isFinishing)
        controller.destroy()
    }

    @Test fun clockTicksAndAnchorUpdatesKeepSameVideoView() {
        val plan = plan()
        val state = PlaybackExecution().apply { open(plan, 0) }
        val page = PlaybackPage(context)
        page.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY))
        page.layout(0, 0, 1080, 1920)
        page.render(state.frame(0)!!)
        fun videos(view: View): List<VideoView> = when(view) {
            is VideoView -> listOf(view)
            is ViewGroup -> (0 until view.childCount).flatMap { videos(view.getChildAt(it)) }
            else -> emptyList()
        }
        val initial = videos(page).single()
        for (time in 50L..950L step 50) page.render(state.frame(time)!!)
        assertSame(initial, videos(page).single())
        state.update(plan.copy(revision = 2, playing = false, elapsedMs = 1500), 1000)
        page.render(state.frame(2000)!!)
        assertSame(initial, videos(page).single())
        page.release()
        assertTrue(videos(page).isEmpty())
    }

    @Test fun preparedAfterReleaseCannotStartOldVideo() {
        val plan = plan()
        PlaybackHostRegistry.open(plan)
        val frame = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!
        val video = CapturingVideoView(context)
        val media = LocalPlaybackMedia(context) { video }
        media.begin(frame)
        media.addVideo(FrameLayout(context), frame.stage.tiles.single(), frame)
        val stale = video.prepared!!
        media.release()
        val stalePlayer = MediaPlayer()
        stale.onPrepared(stalePlayer)
        stalePlayer.release()
        assertEquals(0, video.starts)
        assertEquals(1, video.stops)
        assertNull(video.prepared)
    }

    @Test fun tenStreamPageMeasuresWithoutScrollOrClippedLastRow() {
        val original = plan()
        val tile = original.stages.single().tiles.single()
        val tiles = List(10) { index -> tile.copy(id = "tile-$index", row = (index / 2).toLong(),
            column = (index % 2).toLong(), columns = 2) }
        val plan = original.copy(stages = listOf(original.stages.single().copy(tiles = tiles)))
        PlaybackPlanValidator(PrivateMediaPaths(listOf(File(context.filesDir, "support")))).validate(plan)
        val state = PlaybackExecution().apply { open(plan, 0) }
        val page = PlaybackPage(context)
        fun measure() {
            page.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY))
            page.layout(0, 0, 1080, 1920)
        }
        measure()
        page.render(state.frame(0)!!)
        measure()
        val grid = page.getChildAt(1) as FrameLayout
        assertFalse(grid is android.widget.ScrollView)
        assertFalse(grid.canScrollVertically(1))
        assertEquals(10, grid.childCount)
        val geometry = PlaybackGridGeometry.fit(1080, 1920, context.resources.displayMetrics.density, List(5) { 2 })
        for (index in 0 until grid.childCount) {
            val card = grid.getChildAt(index)
            assertTrue(card.top >= geometry.gridTop)
            assertTrue(card.bottom <= 1920 - geometry.inset)
            assertTrue(card.measuredWidth > 0 && card.measuredHeight > 0)
        }
        page.release()
    }

    @Test fun preparedCurrentLocalVideoStartsButPausedPlanDoesNot() {
        for (playing in listOf(true, false)) {
            val plan = plan().copy(playing = playing)
            PlaybackHostRegistry.open(plan)
            val frame = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!
            val video = CapturingVideoView(context)
            val media = LocalPlaybackMedia(context) { video }
            media.begin(frame)
            media.addVideo(FrameLayout(context), frame.stage.tiles.single(), frame)
            assertEquals(File(frame.stage.tiles.single().localPath!!).canonicalPath, video.boundPath)
            val player = PreparedPlayer()
            video.prepared!!.onPrepared(player)
            assertEquals(if (playing) 1 else 0, video.starts)
            assertEquals(if (playing) 0 else 1, video.pauses)
            media.release()
            player.release()
        }
    }

    @Test fun previewLoopsVideoWhileClockStaysFrozenAndAudioStaysSilent() {
        val plan = previewPlan()
        PlaybackHostRegistry.open(plan)
        val now = SystemClock.elapsedRealtime()
        val first = PlaybackHostRegistry.execution.frame(now)!!
        val later = PlaybackHostRegistry.execution.frame(now + 20000)!!
        assertEquals(0L, later.elapsedMs)
        assertEquals(0L, later.stageElapsedMs)
        assertEquals(first.remainingMs, later.remainingMs)
        val video = CapturingVideoView(context)
        var audioCreations = 0
        val media = LocalPlaybackMedia(context, createAudio = {
            audioCreations++
            CapturingAudioPlayer()
        }, createVideo = { video })
        media.begin(first)
        media.addVideo(FrameLayout(context), first.stage.tiles.single(), first)
        val prepared = video.prepared!!
        val player = PreparedPlayer()
        prepared.onPrepared(player)
        assertTrue(player.loopingRequested)
        assertEquals(1, video.starts)
        assertEquals(0, video.pauses)
        media.playCue(first)
        PlaybackHostRegistry.update(plan.copy(revision = 2))
        media.updateAnchor(PlaybackHostRegistry.execution.frame(now + 20000)!!)
        assertEquals(2, video.starts)
        assertEquals(0, video.pauses)
        assertEquals(0, audioCreations)
        media.release()
        assertEquals(1, video.stops)
        assertNull(video.prepared)
        prepared.onPrepared(player)
        assertEquals(2, video.starts)
        player.release()
    }

    @Test fun pausedNonPreviewAnchorStopsAlreadyPlayingVideo() {
        val plan = plan()
        PlaybackHostRegistry.open(plan)
        val first = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!
        val video = CapturingVideoView(context)
        val media = LocalPlaybackMedia(context) { video }
        media.begin(first)
        media.addVideo(FrameLayout(context), first.stage.tiles.single(), first)
        val player = PreparedPlayer()
        video.prepared!!.onPrepared(player)
        assertEquals(1, video.starts)
        PlaybackHostRegistry.update(plan.copy(revision = 2, playing = false, elapsedMs = 1500))
        val paused = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime() + 20000)!!
        media.updateAnchor(paused)
        assertEquals(1500L, paused.elapsedMs)
        assertEquals(1, video.starts)
        assertEquals(1, video.pauses)
        media.release()
        player.release()
    }

    @Test fun previewHostOnStopReleasesViewsWithoutAdvancingClockOrClosingPlan() {
        PlaybackHostRegistry.open(previewPlan())
        val controller = Robolectric.buildActivity(NativePlaybackActivity::class.java,
            Intent(context, NativePlaybackActivity::class.java).putExtra(NativePlaybackActivity.LEASE, PlaybackHostRegistry.lease))
            .create().start().resume().visible()
        val page = controller.get().findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as PlaybackPage
        page.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1920, View.MeasureSpec.EXACTLY))
        page.layout(0, 0, 1080, 1920)
        page.render(PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!)
        assertEquals(2, page.childCount)
        controller.pause().stop()
        assertEquals(1, page.childCount)
        assertNotNull(PlaybackHostRegistry.execution.plan)
        assertEquals(0L, PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime() + 20000)!!.elapsedMs)
        controller.destroy()
    }

    @Test fun audioSurvivesLayoutSplitButLatePreparedAfterStopIsInvalidated() {
        val base = plan()
        val original = base.stages.single()
        val split = base.copy(stages = listOf(
            original.copy(durationMs = 5000, audioLocalPath = original.tiles.single().localPath),
            original.copy(id = "tail", startMs = 5000, durationMs = 5000, trainingElapsedAtStartMs = 5000)
        ))
        PlaybackPlanValidator(PrivateMediaPaths(listOf(File(context.filesDir, "support")))).validate(split)
        PlaybackHostRegistry.open(split)
        val player = CapturingAudioPlayer()
        val media = LocalPlaybackMedia(context, createAudio = { player })
        val first = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!
        media.begin(first)
        media.playCue(first)
        val prepared = player.prepared!!
        prepared.onPrepared(player)
        assertEquals(1, player.starts)
        PlaybackHostRegistry.update(split.copy(revision = 2, elapsedMs = 5000))
        val second = PlaybackHostRegistry.execution.frame(SystemClock.elapsedRealtime())!!
        media.begin(second)
        media.playCue(second)
        assertEquals(0, player.releases)
        media.release()
        assertEquals(1, player.releases)
        val startsAtStop = player.starts
        prepared.onPrepared(player)
        assertEquals(startsAtStop, player.starts)
    }

    private class CapturingVideoView(context: Context) : VideoView(context) {
        var prepared: MediaPlayer.OnPreparedListener? = null
        var starts = 0
        var pauses = 0
        var stops = 0
        var boundPath: String? = null
        override fun setOnPreparedListener(listener: MediaPlayer.OnPreparedListener?) { prepared = listener }
        override fun setVideoPath(path: String?) { boundPath = path }
        override fun start() { starts++ }
        override fun pause() { pauses++ }
        override fun stopPlayback() { stops++ }
    }

    private class PreparedPlayer : MediaPlayer() {
        var loopingRequested = false
        override fun getDuration() = 10000
        override fun setLooping(looping: Boolean) { loopingRequested = looping }
        override fun setVolume(leftVolume: Float, rightVolume: Float) { }
    }

    private class CapturingAudioPlayer : MediaPlayer() {
        var prepared: MediaPlayer.OnPreparedListener? = null
        var starts = 0
        var releases = 0
        override fun setOnPreparedListener(listener: MediaPlayer.OnPreparedListener?) { prepared = listener }
        override fun setDataSource(fd: FileDescriptor) { }
        override fun prepareAsync() { }
        override fun start() { starts++ }
        override fun pause() { }
        override fun release() { releases++ }
    }
}
