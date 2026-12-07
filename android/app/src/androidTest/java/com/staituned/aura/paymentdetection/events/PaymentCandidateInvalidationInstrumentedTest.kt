package com.staituned.aura.paymentdetection.events

import android.content.Intent
import android.os.Bundle
import android.os.Process
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class PaymentCandidateInvalidationInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val authority = "${context.packageName}.payment_detector_ipc_probe"

    private fun signalRemote() {
        checkNotNull(context.contentResolver.acquireUnstableContentProviderClient(authority)).use {
            val reply = checkNotNull(it.call("emitCandidateInvalidation", null, Bundle().apply {
                putInt("version", 1)
            }))
            assertEquals("OK", reply.getString("status"))
            assertNotEquals(Process.myPid(), reply.getInt("pid"))
        }
    }

    @Test
    fun actualSecondProcessDeliversCoalescedContentFreeHintAndUnsubscribeStopsDelivery() {
        val firstSignal = CountDownLatch(1)
        val firstCount = AtomicInteger()
        val subscription = PaymentCandidateInvalidation.subscribe(context) {
            firstCount.incrementAndGet()
            firstSignal.countDown()
        }
        try {
            signalRemote()
            assertTrue(firstSignal.await(5, TimeUnit.SECONDS))
            // Allow more than one coalescing window for a duplicate hint.
            SystemClock.sleep(350L)
            InstrumentationRegistry.getInstrumentation().waitForIdleSync()
            assertEquals(1, firstCount.get())
            subscription.close()
            subscription.close()
            val nextSignal = CountDownLatch(1)
            PaymentCandidateInvalidation.subscribe(context) {
                nextSignal.countDown()
            }.use {
                signalRemote()
                assertTrue(nextSignal.await(5, TimeUnit.SECONDS))
            }
            assertEquals(1, firstCount.get())
        } finally {
            subscription.close()
        }
    }

    @Test
    fun localEventsRetainExactFieldsAndPayloadBearingHintsAreIgnored() {
        val local = PaymentCandidateChange(PaymentCandidateChangeReason.CREATED, "synthetic-only")
        val seen = mutableListOf<PaymentCandidateChange>()
        val observer: (PaymentCandidateChange) -> Unit = { seen.add(it) }
        val remote = CountDownLatch(1)
        val remoteCount = AtomicInteger()
        PaymentCandidateEventBus.addListener(observer)
        try {
            PaymentCandidateInvalidation.subscribe(context) {
                remoteCount.incrementAndGet()
                remote.countDown()
            }.use {
                PaymentCandidateEventBus.publish(context, local)
                assertEquals(listOf(local), seen)
                // Even a same-app message must be strictly payload-free.
                context.sendBroadcast(
                    Intent(PaymentCandidateInvalidation.action(context))
                        .setPackage(context.packageName)
                        .putExtra("unexpected", true),
                )
                // Drain main-thread callbacks for the earlier broadcast before
                // asserting that only the valid remote hint was observed.
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                assertEquals(0, remoteCount.get())
                signalRemote()
                assertTrue(remote.await(5, TimeUnit.SECONDS))
                assertEquals(1, remoteCount.get())
            }
            assertEquals(listOf(local), seen)
        } finally {
            PaymentCandidateEventBus.removeListener(observer)
        }
    }
}
