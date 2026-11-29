package com.infini.tv.flutter.platform

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.view.View
import android.widget.FrameLayout
import com.infini.tv.flutter.R
import com.infini.tv.flutter.platform.design.PlaybackTokens as T
import java.io.File
import java.util.Locale
import kotlin.math.min
import kotlin.math.roundToInt

/** Native whole-page composition. Geometry follows the read-only legacy visual audit. */
internal class PlaybackPage(context: Context) : FrameLayout(context) {
    private val chrome = PlaybackChrome(context)
    private val media = LocalPlaybackMedia(context)
    private var frame: PlaybackFrame? = null
    private var boundStage: PlaybackStage? = null
    private var boundSession: String? = null
    private var boundRevision: Long? = null
    private var grid: FrameLayout? = null
    private var bindingWidth = 0
    private var bindingHeight = 0

    init {
        setBackgroundColor(PlaybackPalette.background)
        addView(chrome, LayoutParams(-1, -1))
    }

    fun render(next: PlaybackFrame) {
        frame = next
        chrome.frame = next
        chrome.invalidate()
        if (width <= 0 || height <= 0) return
        if (boundStage != next.stage || boundSession != next.plan.sessionId ||
            bindingWidth != width || bindingHeight != height) {
            bind(next)
        } else if (boundRevision != next.plan.revision) {
            media.updateAnchor(next)
            boundRevision = next.plan.revision
        }
        if (next.elapsedMs >= next.plan.totalMs) media.freezeAtEnd()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        // Layout callbacks are removed by release; never bind stopped hosts from a posted task.
        if (boundSession != null) frame?.let { bind(it) }
        else if (isAttachedToWindow) frame?.let { render(it) }
    }

    private fun bind(next: PlaybackFrame) {
        media.begin(next)
        grid?.let(::removeView)
        grid = null
        chrome.gridGeometry = null
        boundStage = next.stage
        boundSession = next.plan.sessionId
        boundRevision = next.plan.revision
        bindingWidth = width
        bindingHeight = height
        if (next.stage.layout == PlaybackLayout.GRID && !next.plan.horizontal) buildGrid(next)
        chrome.loadLogo(next.stage.logoLocalPath)
        media.playCue(next)
    }

    private fun buildGrid(next: PlaybackFrame) {
        val rows = next.stage.tiles.groupBy { it.row }.toSortedMap().values.toList()
        val geometry = PlaybackGridGeometry.fit(width, height, resources.displayMetrics.density, rows.map { it.size })
        chrome.gridGeometry = geometry
        val container = FrameLayout(context)
        grid = container
        addView(container, LayoutParams(-1, -1))
        rows.forEachIndexed { index, row ->
            row.sortedBy { it.column }.forEachIndexed { column, tile ->
                val bounds = geometry.rows[index][column]
                val card = FrameLayout(context).apply { setBackgroundColor(PlaybackPalette.surface) }
                container.addView(card, LayoutParams(bounds.width, bounds.height).apply {
                    leftMargin = bounds.left; topMargin = bounds.top
                })
                media.addVideo(card, tile, next)
                card.addView(TileChrome(context, tile, row.size == 1), LayoutParams(-1, -1))
            }
        }
    }

    fun relayout() { bindingWidth = 0; requestLayout() }

    fun release() {
        media.release()
        frame = null
        boundStage = null
        boundSession = null
        boundRevision = null
        grid?.let(::removeView)
        grid = null
        chrome.releaseLogo()
        chrome.gridGeometry = null
    }
}

internal object PlaybackPalette {
    val background = T.background
    val surface = T.surface
    val white = T.white
    val blue = T.blue
    val red = T.red
    val hydrate = T.hydrate
    val green = T.green
    fun accent(phase: PlaybackPhase) = when (phase) {
        PlaybackPhase.READY, PlaybackPhase.REST -> red
        PlaybackPhase.HYDRATE, PlaybackPhase.COOLDOWN, PlaybackPhase.FINISH -> hydrate
        PlaybackPhase.MOVE_STATION, PlaybackPhase.MOVE_ZONE, PlaybackPhase.SWITCH_STATION -> green
        else -> blue
    }
}

internal open class PlaybackDrawing(context: Context) : View(context) {
    protected val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    protected fun dp(value: Float) = value * resources.displayMetrics.density
    protected fun sp(value: Float) = value * resources.displayMetrics.scaledDensity
    protected fun label(canvas: Canvas, text: String, box: RectF, size: Float,
                        color: Int = PlaybackPalette.white, bold: Boolean = true) {
        if (box.width() <= 0 || box.height() <= 0 || text.isEmpty()) return
        paint.style = Paint.Style.FILL
        paint.color = color
        paint.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        paint.textAlign = Paint.Align.CENTER
        val lines = text.split('\n')
        paint.textSize = min(size, box.height() / (lines.size * T.lineHeightFactor))
        val widest = lines.maxOf { paint.measureText(it) }.coerceAtLeast(1f)
        if (widest > box.width()) paint.textSize *= box.width() / widest
        val lineHeight = paint.fontSpacing
        var baseline = box.centerY() - lineHeight * (lines.size - 1) / T.centerDivisor - (paint.ascent() + paint.descent()) / T.centerDivisor
        lines.forEach { canvas.drawText(it, box.centerX(), baseline, paint); baseline += lineHeight }
    }
    protected fun fill(canvas: Canvas, box: RectF, color: Int, radius: Float = 0f) {
        paint.color = color; paint.style = Paint.Style.FILL
        canvas.drawRoundRect(box, radius, radius, paint)
    }
}

internal class TileChrome(context: Context, private val tile: PlaybackTile, private val wide: Boolean) : PlaybackDrawing(context) {
    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat(); val h = height.toFloat()
        if (!tile.active) canvas.drawColor(T.dim)
        val captionH = min(dp(T.captionHeightDp), h * T.quarter)
        fill(canvas, RectF(0f, h - captionH, w, h), T.caption)
        label(canvas, tile.title, RectF(dp(T.smallDp), h - captionH, w - dp(T.smallDp), h), sp(if (wide) T.captionWideSp else T.captionGridSp))
        val badge = min(dp(T.stationBadgeDp), h * T.transitionCountdownRatio)
        fill(canvas, RectF(dp(T.smallDp), dp(T.badgeInsetDp), dp(T.smallDp) + badge, dp(T.badgeInsetDp) + badge), PlaybackPalette.blue, dp(T.tinyDp))
        label(canvas, tile.station, RectF(dp(T.innerDp), dp(T.smallDp), dp(T.badgeInsetDp) + badge, dp(T.tinyDp) + badge), sp(if (wide) T.stationWideSp else T.stationGridSp))
        if (tile.reps.isNotEmpty()) {
            val size = min(dp(T.repsBadgeDp), h * T.repsHeightRatio)
            fill(canvas, RectF(w - size - dp(T.smallDp), dp(T.badgeInsetDp), w - dp(T.smallDp), size + dp(T.badgeInsetDp)), PlaybackPalette.white, size / T.centerDivisor)
            label(canvas, tile.reps, RectF(w - size - dp(T.tinyDp), dp(T.smallDp), w - dp(T.mediumDp), size + dp(T.tinyDp)), sp(T.repsSp), PlaybackPalette.background)
        }
    }
}

internal class PlaybackChrome(context: Context) : PlaybackDrawing(context) {
    var frame: PlaybackFrame? = null
    var gridGeometry: PlaybackGridGeometry? = null
    private var logo: Bitmap? = null
    private var logoPath: String? = null
    private val icons by lazy { mapOf(
        PlaybackPhase.REST to BitmapFactory.decodeResource(resources, R.drawable.icon_heart),
        PlaybackPhase.HYDRATE to BitmapFactory.decodeResource(resources, R.drawable.icon_water),
        PlaybackPhase.MOVE_STATION to BitmapFactory.decodeResource(resources, R.drawable.icon_cicle),
        PlaybackPhase.MOVE_ZONE to BitmapFactory.decodeResource(resources, R.drawable.icon_cicle)
    ) }

    fun headerHeight() = gridGeometry?.headerHeight ?: (width * T.headerHeightRatio).coerceIn(dp(T.headerMinDp), dp(T.headerMaxDp)).roundToInt().coerceAtMost(height / T.maxHeaderHeightDivisor)

    fun loadLogo(path: String?) {
        if (path == logoPath) return
        releaseLogo()
        if (path == null) return
        try {
            val file = PrivateMediaPaths(listOf(File(context.filesDir, "support"), context.cacheDir)).requireFile(path)
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.path, options)
            options.inSampleSize = 1
            while (options.outWidth / options.inSampleSize > T.bitmapMaxDimensionPx || options.outHeight / options.inSampleSize > T.bitmapMaxDimensionPx) options.inSampleSize *= T.centerDivisor
            options.inJustDecodeBounds = false
            logo = BitmapFactory.decodeFile(file.path, options)
            logoPath = path
        } catch (_: Exception) { logoPath = null }
    }

    fun releaseLogo() { logo?.recycle(); logo = null; logoPath = null }

    override fun onDraw(canvas: Canvas) {
        val current = frame ?: return
        val w = width.toFloat(); val h = height.toFloat()
        val remaining = current.remainingMs
        val progress = current.countdownProgress
        when (current.stage.layout) {
            PlaybackLayout.FINISH -> finish(canvas, current)
            PlaybackLayout.TRANSITION -> transition(canvas, current, remaining, progress)
            PlaybackLayout.INFORMATION -> information(canvas, current, remaining, progress)
            PlaybackLayout.GRID -> if (current.plan.horizontal) information(canvas, current, remaining, progress) else portrait(canvas, current, remaining, progress)
        }
    }

    private fun finish(canvas: Canvas, frame: PlaybackFrame) {
        canvas.drawColor(PlaybackPalette.background)
        val w = width.toFloat(); val h = height.toFloat(); val short = min(w, h)
        val horizontal = frame.plan.horizontal
        val padding = dp(if (horizontal) T.rowMinHeightDp else T.extraLargeDp)
        val availableWidth = (w - padding * T.centerDivisor).coerceAtLeast(1f)
        val textSize = if (horizontal) (short * T.finishLandscapeTextRatio).coerceIn(sp(T.finishLandscapeMinSp), sp(T.finishLandscapeMaxSp))
            else (short * T.finishPortraitTextRatio).coerceIn(sp(T.finishPortraitMinSp), sp(T.finishPortraitMaxSp))
        val textHeight = textSize * T.lineHeightFactor
        var logoWidth = 0f; var logoHeight = 0f
        val gap = if (logo == null) 0f else dp(T.pageInsetDp)
        logo?.let { bitmap ->
            val maxWidth = (if (horizontal) (w * T.landscapeLogoWidthRatio).coerceIn(dp(T.finishLandscapeLogoMinWidthDp), dp(T.finishLandscapeLogoMaxWidthDp))
                else (short * T.portraitLogoWidthRatio).coerceIn(dp(T.finishPortraitLogoMinWidthDp), dp(T.finishPortraitLogoMaxWidthDp))).coerceAtMost(availableWidth)
            val maxHeight = (if (horizontal) (h * T.finishLogoHeightRatio).coerceIn(dp(T.finishLandscapeLogoMinHeightDp), dp(T.finishLandscapeLogoMaxHeightDp))
                else (short * T.finishLogoHeightRatio).coerceIn(dp(T.finishPortraitLogoMinHeightDp), dp(T.finishPortraitLogoMaxHeightDp)))
                .coerceAtMost((h - padding * T.centerDivisor - gap - textHeight).coerceAtLeast(1f))
            val scale = min(maxWidth / bitmap.width, maxHeight / bitmap.height)
            logoWidth = bitmap.width * scale; logoHeight = bitmap.height * scale
        }
        val top = (h - logoHeight - gap - textHeight) / T.centerDivisor
        logo?.let { canvas.drawBitmap(it, null, RectF((w-logoWidth)/T.centerDivisor, top, (w+logoWidth)/T.centerDivisor, top+logoHeight), null) }
        label(canvas, frame.stage.label.replace('\n', ' '), RectF(padding, top+logoHeight+gap, w-padding, top+logoHeight+gap+textHeight), textSize)
    }

    private fun portrait(canvas: Canvas, f: PlaybackFrame, remaining: Long, progress: Float) {
        val w = width.toFloat(); val hh = headerHeight().toFloat(); val pad = gridGeometry?.inset?.toFloat() ?: dp(T.pageInsetDp)
        val preview = f.stage.phase == PlaybackPhase.PREVIEW
        val timerW = if (preview) 0f else (w - pad*T.centerDivisor) * T.portraitTimerWidthRatio
        val accent = PlaybackPalette.accent(f.stage.phase)
        if (!preview) {
            fill(canvas, RectF(pad, pad, pad + timerW, pad + hh), PlaybackPalette.surface, dp(T.smallDp))
            val inset = min(dp(T.largeDp), timerW * T.insetRatio)
            val size = min(timerW - inset, hh - inset).coerceAtLeast(1f)
            ring(canvas, pad + timerW/T.centerDivisor, pad + hh/T.centerDivisor, size, min(dp(T.ringInsetDp), size*T.gridGapBudgetRatio), progress, accent)
            label(canvas, time(remaining), RectF(pad+dp(T.fineDp), pad, pad+timerW-dp(T.fineDp), pad+hh), sp(T.stationWideSp))
        }
        val left = if (preview) pad else pad + timerW + dp(T.mediumDp)
        fill(canvas, RectF(left, pad, w-pad, pad+hh), accent, dp(T.smallDp))
        label(canvas, f.stage.label, RectF(left+dp(T.innerDp), pad, w-pad-dp(T.innerDp), pad+hh*T.iconWideRatio), sp(T.headerTitleSp))
        label(canvas, f.stage.secondaryText, RectF(left+dp(T.innerDp), pad+hh*T.iconWideRatio, w-pad-dp(T.innerDp), pad+hh*T.secondaryBottomRatio), sp(T.secondarySp), bold=false)
        dots(canvas, f.stage, RectF(left+dp(T.innerDp), pad+hh*T.dotsTopRatio, w-pad-dp(T.innerDp), pad+hh*T.safeRightRatio))
    }

    private fun information(canvas: Canvas, f: PlaybackFrame, remaining: Long, progress: Float) {
        val w = width.toFloat(); val h = height.toFloat(); val short = min(w,h)
        val ringSize = (short*T.headerHeightRatio).coerceIn(dp(T.infoRingMinDp), dp(T.infoRingMaxDp)).coerceAtMost(short*T.infoRingLimitRatio)
        val left = (w*T.infoLeftRatio).coerceIn(dp(T.rowMinHeightDp), dp(T.infoLeftMaxDp)).coerceAtMost(w*T.insetRatio)
        val top = (short*T.infoTopRatio).coerceIn(dp(T.infoTopMinDp), dp(T.infoTopMaxDp)).coerceAtMost(h*T.topLimitRatio)
        ring(canvas, left+ringSize/T.centerDivisor, top+ringSize/T.centerDivisor, ringSize, dp(T.innerDp), progress, PlaybackPalette.accent(f.stage.phase))
        label(canvas, time(remaining), RectF(left+dp(T.smallDp), top, left+ringSize-dp(T.smallDp), top+ringSize), sp(T.infoCountdownSp))
        val stateLeft = left+ringSize+w*T.stateGapRatio
        label(canvas, f.stage.label, RectF(stateLeft, top, w-left, top+ringSize*T.infoPrimaryRatio), sp(T.infoTitleSp))
        label(canvas, f.stage.secondaryText, RectF(stateLeft, top+ringSize*T.infoRingRatio, w-left, top+ringSize), sp(T.infoSecondarySp), bold=false)
        if (f.plan.showTrainingTime) label(canvas, "${time(f.trainingElapsedMs)} / ${time(f.plan.trainingTotalMs)}", RectF(left,h*T.infoPrimaryRatio,w-left,h*T.trainingTimeBottomRatio), sp(T.trainingTimeSp))
        val bar = RectF(left,h*T.progressTopRatio,w-left,h*T.progressTopRatio+dp(T.largeDp))
        fill(canvas, bar, T.progressTrack, dp(T.smallDp))
        val amount = if (f.plan.trainingTotalMs > 0) f.trainingElapsedMs.toFloat()/f.plan.trainingTotalMs else 0f
        fill(canvas, RectF(bar.left,bar.top,bar.left+bar.width()*amount.coerceIn(0f,1f),bar.bottom), PlaybackPalette.blue, dp(T.smallDp))
    }

    private fun transition(canvas: Canvas, f: PlaybackFrame, remaining: Long, progress: Float) {
        val w=width.toFloat(); val h=height.toFloat(); val short=min(w,h); val horizontal=f.plan.horizontal
        val phase=f.stage.phase
        val hydrate=phase==PlaybackPhase.HYDRATE || phase==PlaybackPhase.FINISH
        val rest=phase==PlaybackPhase.REST
        canvas.drawColor(if(phase==PlaybackPhase.WORK) PlaybackPalette.background else PlaybackPalette.accent(phase))
        val size=if(horizontal) (short*T.infoRingRatio).coerceIn(dp(T.transitionRingMinDp),dp(T.transitionRingMaxDp)).coerceAtMost(short*T.transitionRingLimit) else short*(if(hydrate) T.hydrateRingRatio else T.portraitRingRatio)
        val cx=w*if(horizontal) T.transitionCountdownRatio else T.half
        val cy=h*if(horizontal) T.half else if(hydrate) T.ringCenterY else if(rest) T.restRingCenterY else T.landscapeLogoWidthRatio
        ring(canvas,cx,cy,size,short*T.transitionStrokeRatio,progress,PlaybackPalette.white)
        label(canvas, if(remaining<T.millisPerMinute) "${ceilSeconds(remaining)}" else time(remaining), RectF(cx-size*T.countdownInsetRatio,cy-size*T.transitionCountdownRatio,cx+size*T.countdownInsetRatio,cy+size*T.transitionCountdownRatio), short*(if(horizontal) T.headerHeightRatio else T.transitionCountdownRatio))
        val titleBox=if(horizontal) RectF(w*T.transitionTitleLeft,h*(if(hydrate) T.transitionTitleTop else if(rest) T.restTitleTop else T.ringCenterY),w*T.safeRightRatio,h*T.landscapeTitleBottom)
            else RectF(w*T.edgeRatio,h*(if(hydrate) T.hydrateTitlePortraitTop else if(rest) T.restTitlePortraitTop else T.portraitTitleTop),w*T.safeRightRatio,h*T.portraitTitleBottom)
        label(canvas,f.stage.label,titleBox,short*if(horizontal) T.transitionTitleRatio else T.portraitTitleRatio)
        if(phase==PlaybackPhase.SWITCH_STATION) {
            switchFlow(canvas,if(horizontal) RectF(w*T.transitionTitleTop,h*T.transitionTitleRatio,w*T.contentRightRatio,h*T.countdownInsetRatio) else RectF(w*T.flowPortraitLeft,h*T.edgeRatio,w*T.dotsTopRatio,h*T.quarter),1f-progress)
        } else icons[phase]?.let { icon ->
            val iw=short*if(phase==PlaybackPhase.HYDRATE) T.iconSmallRatio else if(rest) T.portraitTimerWidthRatio else T.iconWideRatio
            val ih=iw*icon.height/icon.width
            val ix=w*if(horizontal) T.portraitTitleTop else T.half; val iy=h*if(horizontal) T.quarter else T.portraitIconCenterY
            canvas.drawBitmap(icon,null,RectF(ix-iw/T.centerDivisor,iy-ih/T.centerDivisor,ix+iw/T.centerDivisor,iy+ih/T.centerDivisor),null)
        }
    }

    private fun switchFlow(canvas:Canvas,box:RectF,progress:Float) {
        val labelW=box.width()*T.iconSmallRatio
        label(canvas,"A",RectF(box.left,box.top,box.left+labelW,box.centerY()),box.height()*T.transitionCountdownRatio)
        label(canvas,"B",RectF(box.right-labelW,box.centerY(),box.right,box.bottom),box.height()*T.transitionCountdownRatio)
        for (track in 0..1) for (segment in 0..T.flowLastSegment) {
            val step=if(track==0) segment else T.flowLastSegment-segment
            val x=box.left+labelW+(box.width()-labelW*T.centerDivisor)*step/T.flowSegments
            val y=box.top+box.height()*(if(track==0) T.transitionCountdownRatio else T.threeQuarters)
            paint.color=if(segment<=progress*T.flowSegments) PlaybackPalette.white else T.translucentWhite
            paint.strokeWidth=dp(T.tinyDp); paint.style=Paint.Style.STROKE
            val direction=if(track==0) 1 else -1
            canvas.drawLine(x-direction*dp(T.fineDp),y-dp(T.ringInsetDp),x+direction*dp(T.tinyDp),y,paint)
            canvas.drawLine(x+direction*dp(T.tinyDp),y,x-direction*dp(T.fineDp),y+dp(T.ringInsetDp),paint)
        }
    }

    private fun ring(canvas: Canvas,cx:Float,cy:Float,size:Float,stroke:Float,progress:Float,color:Int) {
        val radius=(size-stroke)/T.centerDivisor
        paint.style=Paint.Style.STROKE; paint.strokeWidth=stroke; paint.strokeCap=Paint.Cap.ROUND
        paint.color=T.translucentWhite; canvas.drawCircle(cx,cy,radius,paint)
        paint.color=color
        canvas.drawArc(RectF(cx-radius,cy-radius,cx+radius,cy+radius),T.ringStartDegrees,T.fullCircleDegrees*progress.coerceIn(0f,1f),false,paint)
        paint.style=Paint.Style.FILL
    }
    private fun dots(canvas: Canvas, stage: PlaybackStage, box: RectF) {
        if (stage.totalDots <= 0) return
        val diameter = min(dp(T.largeDp), min(box.height(), box.width() / (stage.totalDots * T.dotPitchFactor)))
        val gap = diameter * T.threeQuarters
        val total = stage.totalDots * diameter + (stage.totalDots - 1) * gap
        var x = box.centerX() - total / T.centerDivisor + diameter / T.centerDivisor
        for (index in 0 until stage.totalDots) {
            paint.style = Paint.Style.FILL
            paint.color = if (index < stage.completedDots) PlaybackPalette.white else T.translucentWhite
            canvas.drawCircle(x, box.centerY(), diameter / T.centerDivisor, paint)
            x += diameter + gap
        }
    }
    private fun time(ms:Long):String {
        val seconds=ceilSeconds(ms)
        return String.format(Locale.US,"%02d:%02d",seconds/T.secondsPerMinute,seconds%T.secondsPerMinute)
    }
    private fun ceilSeconds(ms: Long): Long {
        val safe = ms.coerceAtLeast(0)
        return safe / T.millisPerSecond + if (safe % T.millisPerSecond == 0L) 0 else 1
    }
}
