package com.infini.tv.flutter.platform

import android.app.Application
import android.content.Context
import android.util.AtomicFile
import com.infini.tv.flutter.platform.contract.NativeDiagnosticResources
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** One bounded durable last-crash record; exception messages are omitted to avoid leaking credentials. */
internal object NativeCrashStore {
    private val lock = Any()
    private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, NativeDiagnosticResources.fileName))

    fun record(context: Context, throwable: Throwable) = synchronized(lock) {
        val stack = JSONArray()
        throwable.stackTrace.take(NativeDiagnosticResources.maxStackFrames).forEach {
            stack.put("${it.className}.${it.methodName}:${it.lineNumber}".take(NativeDiagnosticResources.maxFrameCharacters))
        }
        val record = JSONObject().put("recordId", UUID.randomUUID().toString())
            .put("occurredAtMs", System.currentTimeMillis())
            .put("exceptionType", throwable.javaClass.name).put("frames", stack).toString()
        val destination = file(context)
        val output = destination.startWrite()
        try {
            output.write(record.toByteArray(Charsets.UTF_8))
            destination.finishWrite(output)
        } catch (failure: Throwable) {
            destination.failWrite(output)
            throw failure
        }
    }

    fun read(context: Context): String? = synchronized(lock) {
        val source = file(context)
        if (source.baseFile.length() > NativeDiagnosticResources.maxRecordBytes) return@synchronized null
        try {
            val bytes = source.readFully()
            if (bytes.size > NativeDiagnosticResources.maxRecordBytes) null else String(bytes, Charsets.UTF_8)
        } catch (_: Exception) { null }
    }

    fun clear(context: Context, expectedRecord: String) = synchronized(lock) {
        if (read(context) == expectedRecord) file(context).delete()
    }
}

class NativeHostApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try { NativeCrashStore.record(this, throwable) } catch (_: Throwable) { }
            if (previous != null) previous.uncaughtException(thread, throwable)
            else android.os.Process.killProcess(android.os.Process.myPid())
        }
    }
}
