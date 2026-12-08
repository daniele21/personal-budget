package com.staituned.aura.paymentdetection.listener

import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Test

class PaymentNotificationGateTest {
    private val directExecutor = Executor { it.run() }

    @Test
    fun unsupportedPackageReturnsBeforeExtrasAreRead() {
        var extrasReads = 0
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { false },
            executor = directExecutor,
        )

        gate.onNotificationPosted("com.example.unsupported") {
            extrasReads += 1
            envelope()
        }

        assertEquals(0, extrasReads)
    }

    @Test
    fun supportedButUnselectedPackageReturnsBeforeExtrasAreRead() {
        var extrasReads = 0
        val selected = emptySet<String>()
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { it in selected },
            executor = directExecutor,
        )

        gate.onNotificationPosted("com.staituned.aura.syntheticnotifications") {
            extrasReads += 1
            envelope()
        }

        assertEquals(0, extrasReads)
    }

    @Test
    fun selectedSyntheticPackageReadsExtrasOffTheCallingPathOnce() {
        var extrasReads = 0
        var accepted = 0
        val gate = PaymentNotificationGate(
            isProcessingAllowed = {
                it == "com.staituned.aura.syntheticnotifications"
            },
            executor = directExecutor,
            sink = { packageName, _ ->
                assertEquals("com.staituned.aura.syntheticnotifications", packageName)
                accepted += 1
            },
        )

        gate.onNotificationPosted("com.staituned.aura.syntheticnotifications") {
            extrasReads += 1
            envelope()
        }

        assertEquals(1, extrasReads)
        assertEquals(1, accepted)
    }

    @Test
    fun sinkFailureIsContainedWithoutEscapingTheExecutor() {
        var failures = 0
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { true },
            executor = directExecutor,
            sink = { _, _ -> throw IllegalStateException("synthetic") },
            onFailure = { failures += 1 },
        )

        gate.onNotificationPosted("com.staituned.aura.syntheticnotifications") {
            envelope()
        }

        assertEquals(1, failures)
    }

    @Test
    fun rejectedExecutionCountsFailureWithoutInspectingNotificationExtras() {
        var extrasReads = 0
        var failures = 0
        val rejectingExecutor = Executor {
            throw java.util.concurrent.RejectedExecutionException("listener retired")
        }
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { it == "com.staituned.aura.syntheticnotifications" },
            executor = rejectingExecutor,
            onFailure = { failures += 1 },
        )

        gate.onNotificationPosted("com.staituned.aura.syntheticnotifications") {
            extrasReads += 1
            envelope()
        }
        gate.onNotificationPosted("com.example.unselected") {
            extrasReads += 1
            envelope()
        }

        assertEquals(0, extrasReads)
        assertEquals(1, failures)
    }

    @Test
    fun queuedNotificationDoesNotReadExtrasAfterSelectionIsRevoked() {
        var allowed = true
        var reads = 0
        val pending = mutableListOf<Runnable>()
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { allowed },
            executor = Executor { pending.add(it) },
        )
        gate.onNotificationPosted("synthetic") { reads++; envelope() }
        allowed = false
        pending.single().run()
        assertEquals(0, reads)
    }

    @Test
    fun queuedNotificationDoesNotReadExtrasAfterOwnerLifetimeChanges() {
        var owner = "first"
        var reads = 0
        var accepted = 0
        val pending = mutableListOf<Runnable>()
        val gate = PaymentNotificationGate(
            isProcessingAllowed = { true },
            executor = Executor { pending.add(it) },
            sink = { _, _ -> accepted++ },
        )
        val captured = owner
        gate.onNotificationPosted("synthetic", PaymentNotificationAdmission { process ->
            if (captured == owner) process()
        }) { reads++; envelope() }
        owner = "second"
        pending.single().run()
        assertEquals(0, reads)
        assertEquals(0, accepted)
    }

    private fun envelope() = PaymentNotificationEnvelope(
        title = "Synthetic",
        text = "Synthetic",
        bigText = null,
        postedAtEpochMillis = 1_754_000_000_000L,
        notificationKey = "synthetic-key",
    )
}
