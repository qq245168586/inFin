package com.infini.tv.flutter.platform

import java.io.File
import com.infini.tv.flutter.platform.contract.BridgePolicy

/** Private canonical paths only. This is an IO boundary, not download policy. */
internal class PrivateMediaPaths(roots: List<File>) {
    private val roots = roots.map { it.canonicalFile }
    fun requireFile(path: String): File {
        require(path.startsWith("/") && !path.contains('\u0000')) { "local-path-required" }
        val file = File(path).canonicalFile
        require(roots.any { file.path.startsWith(it.path + File.separator) }) { "outside-private-storage" }
        require(file.isFile && file.canRead() && file.length() > 0) { "local-file-unavailable" }
        return file
    }
}

internal class PlaybackPlanValidator(private val paths: PrivateMediaPaths) {
    fun validate(plan: PlaybackPlan) {
        require(plan.schemaVersion == BridgePolicy.schemaVersion) { "unsupported-schema" }
        require(plan.sessionId.isNotBlank() && plan.revision >= 0) { "invalid-identity" }
        require(plan.totalMs > 0 && plan.elapsedMs in 0..plan.totalMs) { "invalid-anchor" }
        require(plan.trainingTotalMs in 0..plan.totalMs) { "invalid-training-time" }
        require(plan.stages.isNotEmpty()) { "missing-stages" }
        val ids = HashSet<String>()
        var end = 0L
        plan.stages.forEach { stage ->
            require(stage.id.isNotBlank() && ids.add(stage.id)) { "duplicate-stage" }
            require(stage.startMs == end && stage.durationMs > 0 &&
                stage.durationMs <= plan.totalMs - end) { "invalid-stage-range" }
            end += stage.durationMs
            require(stage.countdownEndMs >= stage.startMs) { "invalid-countdown" }
            require(stage.totalDots >= 0 && stage.completedDots in 0..stage.totalDots) { "invalid-dots" }
            require(stage.trainingElapsedAtStartMs in 0..plan.trainingTotalMs) { "invalid-training-anchor" }
            if (stage.trainingAdvances) require(stage.durationMs <= plan.trainingTotalMs - stage.trainingElapsedAtStartMs) { "invalid-training-range" }
            val rows = stage.tiles.groupBy { it.row }.toSortedMap()
            require(rows.keys.toList() == rows.keys.indices.map { it.toLong() }) { "noncontiguous-rows" }
            val tileIds = HashSet<String>()
            rows.values.forEach { row ->
                val columns = row.first().columns
                require(columns in BridgePolicy.singleColumn..BridgePolicy.doubleColumn && row.size.toLong() == columns) { "invalid-columns" }
                require(row.map { it.column }.sorted() == (0 until columns).toList()) { "invalid-column-position" }
                row.forEach { tile ->
                    require(tile.columns == columns && tile.id.isNotBlank() && tileIds.add(tile.id)) { "invalid-tile" }
                    tile.localPath?.let(paths::requireFile)
                }
            }
            stage.audioLocalPath?.let(paths::requireFile)
            stage.logoLocalPath?.let(paths::requireFile)
        }
        require(end == plan.totalMs) { "incomplete-plan" }
    }
}

internal data class PlaybackFrame(
    val plan: PlaybackPlan, val stage: PlaybackStage,
    val elapsedMs: Long, val stageElapsedMs: Long, val trainingElapsedMs: Long
) {
    val remainingMs: Long get() = (stage.countdownEndMs - elapsedMs).coerceAtLeast(0)
    val countdownProgress: Float get() {
        var first = plan.stages.indexOf(stage)
        while (first > 0 && plan.stages[first - 1].countdownEndMs == stage.countdownEndMs) first--
        val duration = stage.countdownEndMs - plan.stages[first].startMs
        return if (duration > 0) (remainingMs.toFloat() / duration).coerceIn(0f, 1f) else 0f
    }
}

/** Executes supplied ranges; no course, Pod, loop, sync or transport decisions. */
internal class PlaybackExecution {
    var plan: PlaybackPlan? = null
        private set
    private var receivedAt = 0L
    private val revisions = mutableMapOf<String, Long>()
    fun canOpen(next: PlaybackPlan) = next.revision > (revisions[next.sessionId] ?: -1)
    fun open(next: PlaybackPlan, now: Long): Boolean {
        if (!canOpen(next)) return false
        accept(next, now)
        return true
    }
    fun update(next: PlaybackPlan, now: Long): Boolean {
        val current = plan ?: return false
        if (current.sessionId != next.sessionId || next.revision <= current.revision) return false
        accept(next, now)
        return true
    }
    private fun accept(next: PlaybackPlan, now: Long) {
        plan = next.copy(stages = next.stages.map { it.copy(tiles = it.tiles.toList()) })
        receivedAt = now
        revisions[next.sessionId] = next.revision
    }
    fun close(sessionId: String, revision: Long): Boolean {
        val current = plan ?: return false
        if (current.sessionId != sessionId || revision < current.revision) return false
        revisions[sessionId] = revision
        plan = null
        return true
    }
    fun frame(now: Long): PlaybackFrame? {
        val current = plan ?: return null
        val remaining = current.totalMs - current.elapsedMs
        val delta = if (current.playing && now >= receivedAt) (now - receivedAt).coerceAtMost(remaining) else 0
        val elapsed = current.elapsedMs + delta
        val stage = current.stages.lastOrNull { it.startMs <= elapsed } ?: current.stages.first()
        val offset = (elapsed - stage.startMs).coerceIn(0, stage.durationMs)
        return PlaybackFrame(current, stage, elapsed, offset,
            stage.trainingElapsedAtStartMs + if (stage.trainingAdvances) offset else 0)
    }
}

internal class MediaGeneration {
    private var generation = 0L
    private var active = false
    fun begin(): Long { generation++; active = true; return generation }
    fun invalidate() { active = false; generation++ }
    fun accepts(token: Long) = active && token == generation
}
