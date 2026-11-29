package com.infini.tv.flutter.platform

import kotlin.math.abs
import org.junit.Assert.*
import org.junit.Test

class PlaybackGridGeometryTest {
    @Test fun allRowsFitAcrossDenseMixedAndHighDensityViewports() {
        val viewports = listOf(Triple(1080, 1920, 3f), Triple(720, 1280, 2f),
            Triple(320, 480, 4f), Triple(1920, 1080, 1f), Triple(240, 320, 3f))
        val configurations = listOf(listOf(1), listOf(2, 2, 2), listOf(2, 2, 2, 2),
            listOf(2, 2, 2, 2, 2), listOf(1, 2, 1, 2, 2), List(6) { 2 })
        for ((width, height, density) in viewports) for (columns in configurations) {
            val fit = PlaybackGridGeometry.fit(width, height, density, columns)
            assertEquals(columns.size, fit.rows.size)
            var previousBottom = fit.gridTop
            fit.rows.forEachIndexed { index, row ->
                assertEquals(columns[index], row.size)
                var previousRight = fit.inset
                row.forEach { card ->
                    assertTrue(card.width > 0 && card.height > 0)
                    assertTrue(card.left >= previousRight)
                    assertTrue(card.top >= previousBottom)
                    assertTrue(card.right <= width - fit.inset)
                    assertTrue(card.bottom <= height - fit.inset)
                    assertTrue(abs(card.width * 9 - card.height * 16) <= 16)
                    previousRight = card.right
                }
                previousBottom = row.first().bottom
            }
        }
    }

    @Test fun sonyTenStreamsReserveBottomInsetAndCompactHeader() {
        val fit = PlaybackGridGeometry.fit(1080, 1920, 3f, List(5) { 2 })
        assertEquals(10, fit.rows.flatten().size)
        assertEquals(54, fit.inset)
        assertTrue(fit.headerHeight < 1920 * .20f)
        assertTrue(fit.rows.last().first().bottom <= 1920 - 54)
    }
}
