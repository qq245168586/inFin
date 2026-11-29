package com.infini.tv.flutter.platform

import org.junit.Assert.*
import org.junit.Test

class ApkIdentityTest {
    @Test fun onlySameIsolatedPackageAndExactNonemptySignerSetCanInstall() {
        val app = "com.infini.tv.flutter"
        assertTrue(ApkIdentity.matches(app, app, setOf("test-signer"), setOf("test-signer")))
        assertFalse(ApkIdentity.matches(app, "com.infini.tv", setOf("test-signer"), setOf("test-signer")))
        assertFalse(ApkIdentity.matches(app, app, setOf("test-signer"), setOf("foreign-signer")))
        assertFalse(ApkIdentity.matches(app, app, emptySet(), emptySet()))
        assertFalse(ApkIdentity.matches(app, app, setOf("a", "b"), setOf("a")))
        assertFalse(ApkIdentity.matches(app, null, setOf("a"), setOf("a")))
        assertFalse(ApkIdentity.inspect(app, "com.infini.tv", "1.0", setOf("a"), setOf("a")).accepted)
        assertFalse(ApkIdentity.inspect(app, app, "1.0", setOf("a"), setOf("b")).accepted)
        assertEquals("wrong-application-id", ApkIdentity.inspect(app, "com.infini.tv", "1.0", setOf("a"), setOf("a")).reason)
        assertEquals("signer-mismatch", ApkIdentity.inspect(app, app, "1.0", setOf("a"), setOf("b")).reason)
    }
}
