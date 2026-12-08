package com.staituned.aura.paymentdetection.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class PaymentDetectorStorageSerialTest {
    @Test
    fun migrationDoesNotWaitForAnOwnerOperationAndLockRecovers() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val worker = Executors.newSingleThreadExecutor()
        try {
            val job = worker.submit {
                PaymentDetectorStorageSerial.run {
                    entered.countDown()
                    check(release.await(5, TimeUnit.SECONDS))
                    assertEquals(1, PaymentDetectorStorageSerial.run { 1 })
                }
            }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertThrows(IllegalStateException::class.java) {
                PaymentDetectorStorageSerial.tryRun { error("must not enter") }
            }
            release.countDown()
            job.get(5, TimeUnit.SECONDS)
            assertEquals(2, PaymentDetectorStorageSerial.tryRun { 2 })
        } finally {
            release.countDown()
            worker.shutdownNow()
        }
    }
}
