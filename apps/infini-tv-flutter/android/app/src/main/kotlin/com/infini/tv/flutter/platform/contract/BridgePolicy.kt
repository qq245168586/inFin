package com.infini.tv.flutter.platform.contract

/** Local bridge schema constraints; not server protocol or business timing. */
internal object BridgePolicy {
    const val schemaVersion = 1L
    const val singleColumn = 1L
    const val doubleColumn = 2L
    const val bootPreferences = "native-host-preferences"
    const val bootEnabledKey = "boot-autostart-enabled"
    const val bootLaunchDelayMs = 3500L
}
