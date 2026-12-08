package com.staituned.aura.paymentdetection.service

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectionNativeControllerInstrumentedTest {
    @Test
    fun maintenanceCommandsPreserveOwnerAndOptInBoundaries() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val owner = PaymentDetectionPrivacyStore(context)
        val commands = PaymentDetectorMaintenanceCommands(context)
        owner.purge(NativePurgeReason.LOCAL_RESET)
        try {
            assertEquals(RecoverySchedulingDecision.DISABLE, commands.recoveryScheduling())
            assertEquals(PaymentListenerRecoveryResult.DISABLED, commands.recoverListener())
            assertEquals(CandidateCleanupOutcome.COMPLETED, commands.cleanupCandidates())

            owner.registerOwner("maintenance-commands-synthetic-owner")
            assertEquals(RecoverySchedulingDecision.DISABLE, commands.recoveryScheduling())
            assertEquals(PaymentListenerRecoveryResult.DISABLED, commands.recoverListener())
            assertEquals(CandidateCleanupOutcome.COMPLETED, commands.cleanupCandidates())
            // Exercise the owner's settings without scheduling or starting a listener.
            val settings = PaymentDetectionSettingsStore(context, owner)
            val selected = setOf("com.staituned.aura.syntheticnotifications")
            settings.updateSettings(true, selected)
            assertEquals(RecoverySchedulingDecision.ENABLE, commands.recoveryScheduling())
            settings.updateSettings(false, selected)
            assertEquals(RecoverySchedulingDecision.DISABLE, commands.recoveryScheduling())
            owner.purge(NativePurgeReason.LOGOUT)
            assertEquals(RecoverySchedulingDecision.DISABLE, commands.recoveryScheduling())
            assertEquals(PaymentListenerRecoveryResult.DISABLED, commands.recoverListener())
        } finally {
            owner.purge(NativePurgeReason.LOCAL_RESET)
        }
    }

    @Test
    fun nativeCommandsNeedNoActivityAndPreserveOwnerAndOptInBoundaries() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val controller: PaymentDetectionNativeEndpoint = PaymentDetectionNativeController(context)
        controller.purge(NativePurgeReason.LOCAL_RESET)
        try {
            controller.initialize()
            assertTrue(runCatching { controller.getSettings() }.isFailure)
            assertTrue(runCatching { controller.listCandidates() }.isFailure)

            controller.registerOwner("native-controller-synthetic-owner")
            assertFalse(controller.getStatusSettings().requestedEnabled)
            assertTrue(controller.listCandidates().isEmpty())
            val source = "com.staituned.aura.syntheticnotifications"
            val settings = controller.updateSettings(false, setOf(source))
            assertEquals(setOf(source), settings.selectedPackages)
            assertFalse(settings.requestedEnabled)
            assertEquals(settings, controller.getSettings())

            controller.purge(NativePurgeReason.LOGOUT)
            assertTrue(runCatching { controller.getSettings() }.isFailure)
            assertTrue(runCatching { controller.listCandidates() }.isFailure)
            controller.registerOwner("native-controller-second-synthetic-owner")
            assertFalse(controller.getSettings().requestedEnabled)
            assertTrue(controller.getSettings().selectedPackages.isEmpty())
        } finally {
            controller.purge(NativePurgeReason.LOCAL_RESET)
        }
    }
}
