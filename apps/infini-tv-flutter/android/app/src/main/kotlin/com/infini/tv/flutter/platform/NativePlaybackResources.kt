package com.infini.tv.flutter.platform

import android.content.Context
import android.util.AtomicFile
import com.infini.tv.flutter.R
import java.io.File

/** Exposes bundled bytes as private local files; Dart decides whether/when each cue is scheduled. */
internal object NativePlaybackResources {
    fun export(context: Context): NativePlaybackAssets {
        val root = File(context.filesDir, "support/bundled-playback")
        check(root.isDirectory || root.mkdirs()) { "playback-assets-unavailable" }
        fun copy(resource: Int, name: String): String {
            val file = File(root, name)
            val atomic = AtomicFile(file)
            val output = atomic.startWrite()
            try {
                context.resources.openRawResource(resource).use { it.copyTo(output) }
                atomic.finishWrite(output)
            } catch (failure: Exception) {
                atomic.failWrite(output)
                throw failure
            }
            return file.canonicalPath
        }
        return NativePlaybackAssets(copy(R.raw.warm, "warm.mp3"), copy(R.raw.cool, "cool.mp3"),
            copy(R.raw.ding, "ding.mp3"), copy(R.raw.end, "end.mp3"))
    }
}
