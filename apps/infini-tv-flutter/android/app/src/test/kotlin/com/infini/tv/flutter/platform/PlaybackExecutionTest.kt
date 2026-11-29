package com.infini.tv.flutter.platform

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class PlaybackExecutionTest {
    private fun plan(revision: Long = 1, playing: Boolean = true) = PlaybackPlan(
        1, "session", revision, 250, playing, false, 2000, 1000, true,
        listOf(
            PlaybackStage("a", 0, 1000, PlaybackPhase.READY, PlaybackLayout.INFORMATION,
                "READY", "", 1000, "", 0, 0, emptyList(), 0, false),
            PlaybackStage("b", 1000, 1000, PlaybackPhase.WORK, PlaybackLayout.GRID,
                "WORK", "", 2000, "", 0, 0, emptyList(), 0, true)
        )
    )

    @Test fun monotonicAnchorSelectsOnlySuppliedStages() {
        val state = PlaybackExecution()
        assertTrue(state.open(plan(), 10000))
        assertEquals("a", state.frame(10000)!!.stage.id)
        assertEquals("b", state.frame(11000)!!.stage.id)
        assertEquals(250L, state.frame(11000)!!.trainingElapsedMs)
        assertEquals(2000L, state.frame(Long.MAX_VALUE)!!.elapsedMs)
    }

    @Test fun pauseAndStaleRevisionCannotRestart() {
        val state = PlaybackExecution()
        state.open(plan(), 0)
        assertTrue(state.update(plan(2, false), 1000))
        assertEquals(250L, state.frame(9000)!!.elapsedMs)
        assertFalse(state.update(plan(1), 10000))
        assertFalse(state.update(plan(3).copy(sessionId = "other"), 10000))
        assertFalse(state.close("session", 1))
        assertTrue(state.close("session", 2))
        assertNull(state.frame(10001))
        assertFalse(state.update(plan(4), 10002))
        assertFalse(state.open(plan(1), 10003))
        assertTrue(state.open(plan(3), 10004))
    }

    @Test fun splitStageCountdownUsesOriginalAbsoluteEndpoint() {
        val state = PlaybackExecution()
        val split = plan().copy(stages = plan().stages.map { it.copy(countdownEndMs = 2000) })
        PlaybackPlanValidator(PrivateMediaPaths(emptyList())).validate(split)
        state.open(split, 10000)
        val frame = state.frame(11000)!!
        assertEquals(750L, frame.remainingMs)
        assertEquals(.375f, frame.countdownProgress, .0001f)
    }

    @Test fun stopAndReplacementInvalidateOldMediaCallbacks() {
        val gate = MediaGeneration()
        val first = gate.begin()
        assertTrue(gate.accepts(first))
        gate.invalidate()
        assertFalse(gate.accepts(first))
        val second = gate.begin()
        assertFalse(gate.accepts(first))
        assertTrue(gate.accepts(second))
        gate.invalidate()
        gate.invalidate()
        assertFalse(gate.accepts(second))
    }

    @Test fun localMediaRejectsRemoteTraversalAndSymlinkEscape() {
        val root = Files.createTempDirectory("playback-root").toFile()
        val outside = File.createTempFile("outside", ".mp4")
        try {
            val valid = File(root, "video.mp4").apply { writeBytes(byteArrayOf(1)) }
            val paths = PrivateMediaPaths(listOf(root))
            assertEquals(valid.canonicalFile, paths.requireFile(valid.path))
            for (path in listOf("https://host/video.mp4", "file://${valid.path}", outside.path, File(root, "missing.mp4").path)) {
                assertThrows(IllegalArgumentException::class.java) { paths.requireFile(path) }
            }
            Files.createSymbolicLink(File(root, "escape.mp4").toPath(), outside.toPath())
            assertThrows(IllegalArgumentException::class.java) { paths.requireFile(File(root, "escape.mp4").path) }
        } finally { root.deleteRecursively(); outside.delete() }
    }

    @Test fun validatorRejectsUnknownSchemaOverlapsAndMalformedGeometry() {
        val validator = PlaybackPlanValidator(PrivateMediaPaths(emptyList()))
        validator.validate(plan())
        assertThrows(IllegalArgumentException::class.java) { validator.validate(plan().copy(schemaVersion = 2)) }
        assertThrows(IllegalArgumentException::class.java) {
            validator.validate(plan().copy(stages = plan().stages.map { it.copy(startMs = 0) }))
        }
        assertThrows(IllegalArgumentException::class.java) {
            validator.validate(plan().copy(stages = listOf(plan().stages[0].copy(durationMs = 2000,
                tiles = listOf(PlaybackTile("tile", null, 1, 0, 1, "", "", "", true))))))
        }
    }
}
