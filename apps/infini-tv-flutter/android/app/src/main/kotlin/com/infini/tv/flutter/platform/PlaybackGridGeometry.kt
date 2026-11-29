package com.infini.tv.flutter.platform

import com.infini.tv.flutter.platform.design.PlaybackTokens as T
import kotlin.math.min

internal data class PlaybackPixelRect(val left: Int, val top: Int, val width: Int, val height: Int) {
    val right get() = left + width
    val bottom get() = top + height
}

/** One pixel budget for the whole grid; row rounding must never grow its bounds. */
internal data class PlaybackGridGeometry(
    val inset: Int,
    val headerHeight: Int,
    val gridTop: Int,
    val gridBottom: Int,
    val rows: List<List<PlaybackPixelRect>>
) {
    companion object {
        fun fit(width: Int, height: Int, density: Float, columns: List<Int>): PlaybackGridGeometry {
            require(width > 0 && height > 0 && density > 0 && columns.all { it > 0 })
            fun dp(value: Float) = value * density
            val inset = min(dp(T.pageInsetDp), min(width, height) * T.edgeRatio).toInt()
            val contentWidth = (width - inset * T.centerDivisor).coerceAtLeast(0)
            val preferredHeader = (width * T.headerHeightRatio).coerceIn(dp(T.headerMinDp), dp(T.headerMaxDp))
            val headerLimit = height * if (columns.size >= T.denseRowThreshold) T.denseHeaderMaxHeightRatio else T.gridHeaderMaxHeightRatio
            val header = min(preferredHeader, headerLimit).toInt()
            val headerGap = min(dp(T.mediumDp), height * T.stateGapRatio).toInt()
            val bottom = height - inset
            val top = (inset + header + headerGap).coerceAtMost(bottom)
            val availableHeight = bottom - top
            if (columns.isEmpty()) return PlaybackGridGeometry(inset, header, top, bottom, emptyList())
            val gapCount = (columns.size - 1).coerceAtLeast(0)
            val rowGap = if (gapCount == 0) 0 else min(
                dp(if (columns.size >= T.denseRowThreshold) T.smallDp else T.mediumDp),
                availableHeight * T.gridGapBudgetRatio / gapCount
            ).toInt()
            val columnGap = min(dp(T.columnGapDp), contentWidth * T.quarter).toInt()
            val widths = columns.map { ((contentWidth - columnGap * (it - 1)) / it).coerceAtLeast(0) }
            val desired = widths.map { it * T.videoAspectHeight / T.videoAspectWidth }
            val rowBudget = (availableHeight - rowGap * gapCount).coerceAtLeast(0)
            val scale = min(1f, rowBudget / desired.sum().coerceAtLeast(1f))
            val heights = desired.map { (it * scale).toInt() }
            var y = top + (availableHeight - heights.sum() - rowGap * gapCount) / T.centerDivisor
            val rows = columns.mapIndexed { index, count ->
                val rowHeight = heights[index]
                val cardWidth = min(widths[index], (rowHeight * T.videoAspectWidth / T.videoAspectHeight).toInt())
                val usedWidth = count * cardWidth + (count - 1) * columnGap
                val left = inset + (contentWidth - usedWidth) / T.centerDivisor
                List(count) { column -> PlaybackPixelRect(left + column * (cardWidth + columnGap), y, cardWidth, rowHeight) }
                    .also { y += rowHeight + rowGap }
            }
            return PlaybackGridGeometry(inset, header, top, bottom, rows)
        }
    }
}
