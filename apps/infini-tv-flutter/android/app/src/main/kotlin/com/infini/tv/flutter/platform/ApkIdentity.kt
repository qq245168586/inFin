package com.infini.tv.flutter.platform

/** Rejects foreign packages and signer changes; signature rotation is intentionally not automatic. */
internal object ApkIdentity {
    fun matches(applicationId: String, archiveId: String?, currentSigners: Set<String>, archiveSigners: Set<String>) =
        archiveId == applicationId && currentSigners.isNotEmpty() && archiveSigners == currentSigners

    fun inspect(applicationId: String, archiveId: String?, version: String,
                currentSigners: Set<String>, archiveSigners: Set<String>): ApkInspection {
        val accepted = matches(applicationId, archiveId, currentSigners, archiveSigners)
        val reason = when {
            archiveId != applicationId -> "wrong-application-id"
            !accepted -> "signer-mismatch"
            else -> ""
        }
        return ApkInspection(accepted, archiveId ?: "", version, reason)
    }
}
