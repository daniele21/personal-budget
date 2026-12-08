package com.staituned.aura.paymentdetection.listener

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.Executor

@RunWith(AndroidJUnit4::class)
class OwnerNotificationAdmissionInstrumentedTest {
    @Test
    fun queuedExtrasAreRejectedAfterRealStoreTransitionsAndFreshAdmissionWorks() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val namespace = "payment_detection_notification_admission_test"
        val owner = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
        val packageName = SupportedPaymentAppCatalog.packageNames().first()
        var clock = 1_800_000_000_000L
        val settings = PaymentDetectionSettingsStore(context, owner, namespace, now = { clock })
        val pending = mutableListOf<Runnable>()
        var reads = 0
        var processed = 0
        val gate = PaymentNotificationGate(
            isProcessingAllowed = settings::isProcessingAllowed,
            executor = Executor { pending.add(it) },
            sink = { _, _ -> processed++ },
        )

        fun enqueue() {
            val stamp = checkNotNull(owner.notificationOwnerStamp())
            val window = checkNotNull(settings.notificationAdmissionWindow(packageName))
            gate.onNotificationPosted(
                packageName,
                ownerNotificationAdmission(owner, settings, stamp, window, packageName),
            ) {
                reads++
                PaymentNotificationEnvelope("Synthetic", "Synthetic", null, clock, "synthetic-key")
            }
        }

        fun drain() {
            pending.toList().also { pending.clear() }.forEach { it.run() }
        }

        owner.purge(NativePurgeReason.LOCAL_RESET)
        try {
            owner.registerOwner("synthetic-owner-a")
            settings.updateSettings(true, setOf(packageName))
            enqueue()
            settings.updateSettings(false, emptySet())
            clock++
            settings.updateSettings(true, setOf(packageName))
            drain()
            assertEquals(0, reads)

            enqueue()
            val old = owner.notificationOwnerStamp()
            owner.registerOwner("synthetic-owner-b")
            owner.registerOwner("synthetic-owner-a")
            // Reuse the same opt-in timestamp: owner lifetime alone rejects.
            settings.updateSettings(true, setOf(packageName))
            assertNotEquals(old, owner.notificationOwnerStamp())
            drain()
            assertEquals(0, reads)

            enqueue()
            owner.purge(NativePurgeReason.LOGOUT)
            assertNull(owner.notificationOwnerStamp())
            drain()
            assertEquals(0, reads)
            assertEquals(0, processed)

            owner.registerOwner("synthetic-owner-a")
            settings.updateSettings(true, setOf(packageName))
            val prefs = context.getSharedPreferences("aura_${namespace}_private", android.content.Context.MODE_PRIVATE)
            check(prefs.edit().remove("active_owner_session_v1").commit())
            // Old installations still process selected notifications.
            enqueue()
            drain()
            assertEquals(1, reads)
            assertEquals(1, processed)
            enqueue()
            owner.registerOwner("synthetic-owner-a")
            drain()
            assertEquals(1, reads)
            enqueue()
            drain()
            assertEquals(2, reads)
            assertEquals(2, processed)
        } finally {
            owner.purge(NativePurgeReason.LOCAL_RESET)
        }
    }
}
