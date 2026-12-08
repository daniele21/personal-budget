package com.staituned.aura.paymentdetection.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class DetectorEndpointStartupTest {
    @Test
    fun lazyStartupRetriesOnlyInitializationAndReusesEndpoint() {
        val endpoint = Any()
        var creates = 0
        var attempts = 0
        val startup = DetectorEndpointStartup(
            create = { creates++; endpoint },
            initialize = { if (++attempts == 1) error("synthetic startup failure") },
            requireWorker = {},
        )
        assertEquals(0, creates)
        assertThrows(IllegalStateException::class.java) { startup.get() }
        assertSame(endpoint, startup.get())
        assertSame(endpoint, startup.get())
        assertEquals(1, creates)
        assertEquals(2, attempts)
    }

    @Test
    fun rejectedThreadAndClosedStartupNeverConstructEndpoint() {
        var creates = 0
        var allowed = false
        val startup = DetectorEndpointStartup(
            create = { creates++; Any() },
            initialize = {},
            requireWorker = { check(allowed) },
        )
        assertThrows(IllegalStateException::class.java) { startup.get() }
        allowed = true
        startup.close()
        assertThrows(IllegalStateException::class.java) { startup.get() }
        assertEquals(0, creates)
    }

    @Test
    fun destroyDoesNotWaitForInFlightInitializationOrPublishItsEndpoint() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val worker = Executors.newSingleThreadExecutor()
        val startup = DetectorEndpointStartup(
            create = { Any() },
            initialize = {
                entered.countDown()
                check(release.await(5, TimeUnit.SECONDS))
            },
            requireWorker = {},
        )
        try {
            val result = worker.submit<Boolean> { runCatching { startup.get() }.isFailure }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            startup.close()
            release.countDown()
            assertTrue(result.get(5, TimeUnit.SECONDS))
            assertThrows(IllegalStateException::class.java) { startup.get() }
        } finally {
            release.countDown()
            worker.shutdownNow()
        }
    }
}
