package com.infini.tv.flutter.platform.contract

/** Private crash capture capacity, never a transport/retry policy. */
internal object NativeDiagnosticResources {
    const val maxStackFrames = 64
    const val maxFrameCharacters = 512
    const val maxRecordBytes = 65536L
    const val fileName = "native-crash.json"
}
