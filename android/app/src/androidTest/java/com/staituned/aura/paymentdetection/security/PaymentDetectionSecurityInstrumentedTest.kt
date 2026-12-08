package com.staituned.aura.paymentdetection.security

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog
import androidx.test.platform.app.InstrumentationRegistry
import java.nio.charset.StandardCharsets
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectionSecurityInstrumentedTest {
    @Test
    fun ownerHashIsStableAndDoesNotExposeTheFirebaseUid() {
        val hasher = OwnerKeyHasher()
        val first = hasher.hashFirebaseUid("firebase-user-a")
        val repeated = hasher.hashFirebaseUid("firebase-user-a")
        val other = hasher.hashFirebaseUid("firebase-user-b")

        assertTrue(first.length >= 40)
        assertTrue(first.matches(Regex("^[A-Za-z0-9_-]+$")))
        assertFalse(first.contains("firebase-user-a"))
        assertArrayEquals(
            first.toByteArray(StandardCharsets.UTF_8),
            repeated.toByteArray(StandardCharsets.UTF_8),
        )
        assertNotEquals(first, other)
    }

    @Test
    fun candidatePayloadUsesAuthenticatedEncryption() {
        val protector = CandidateFieldProtector()
        val plaintext = """{"amountMinorUnits":1234,"merchant":"Synthetic"}"""
            .toByteArray(StandardCharsets.UTF_8)
        val protectedField = protector.protect(
            plaintext = plaintext,
            candidateId = "candidate-1",
            ownerKeyHash = "owner-1",
            schemaVersion = 1,
        )

        assertFalse(protectedField.ciphertext.contentEquals(plaintext))
        assertArrayEquals(
            plaintext,
            protector.unprotect(
                protectedField = protectedField,
                candidateId = "candidate-1",
                ownerKeyHash = "owner-1",
                schemaVersion = 1,
            ),
        )

        try {
            protector.unprotect(
                protectedField = protectedField,
                candidateId = "candidate-1",
                ownerKeyHash = "owner-2",
                schemaVersion = 1,
            )
            fail("Associated-data mismatch must be rejected.")
        } catch (_: CandidateAuthenticationException) {
            // Expected.
        }
    }

    @Test
    fun candidateFingerprintsAreKeyedStableAndOwnerScoped() {
        val hasher = CandidateFingerprintHasher()
        val technical = hasher.hashTechnical(
            ownerKeyHash = "owner-a",
            sourceAppId = "synthetic-source",
            notificationKey = "notification-key",
        )
        val repeated = hasher.hashTechnical(
            ownerKeyHash = "owner-a",
            sourceAppId = "synthetic-source",
            notificationKey = "notification-key",
        )
        val otherOwner = hasher.hashTechnical(
            ownerKeyHash = "owner-b",
            sourceAppId = "synthetic-source",
            notificationKey = "notification-key",
        )
        val merchantCaseVariant = hasher.hashSemantic(
            "owner-a",
            "card_payment",
            1234,
            "EUR",
            "Negozio",
        )
        val normalizedMerchantCaseVariant = hasher.hashSemantic(
            "owner-a",
            "card_payment",
            1234,
            "EUR",
            "NEGOZIO",
        )
        val punctuationAndAccentVariant = hasher.hashSemantic(
            "owner-a",
            "card_payment",
            1234,
            "EUR",
            "NÉGOZIO.",
        )
        val differentMerchant = hasher.hashSemantic(
            "owner-a",
            "card_payment",
            1234,
            "EUR",
            "Altro negozio",
        )

        assertEquals(technical, repeated)
        assertNotEquals(technical, otherOwner)
        assertFalse(technical.contains("notification-key"))
        assertEquals(merchantCaseVariant, normalizedMerchantCaseVariant)
        assertEquals(merchantCaseVariant, punctuationAndAccentVariant)
        assertNotEquals(merchantCaseVariant, differentMerchant)
    }

    @Test
    fun acceptanceTokenIsDeterministicForOneReservationAndCannotBeReusedForAnother() {
        val factory = AcceptanceTokenFactory()
        val token = factory.create("owner-a", "candidate-a", "transaction-a")
        val repeated = factory.create("owner-a", "candidate-a", "transaction-a")
        val otherReservation =
            factory.create("owner-a", "candidate-a", "transaction-b")

        assertEquals(token, repeated)
        assertNotEquals(token, otherReservation)
        assertTrue(factory.matches(token, factory.hash(token)))
        assertFalse(factory.matches(otherReservation, factory.hash(token)))
    }

    @Test
    fun ownerSessionSurvivesColdStoreButNotPurgeOrAccountChange() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val namespace = "payment_detection_owner_session_test"
        val store = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
        store.purge(NativePurgeReason.LOCAL_RESET)
        try {
            store.registerOwner("firebase-user-a")
            val first = checkNotNull(store.activeOwnerSession())
            assertEquals(24, first.length)
            val cold = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
            assertEquals(first, cold.activeOwnerSession())
            assertFalse(cold.registerOwner("firebase-user-a"))
            assertEquals(first, cold.activeOwnerSession())
            val prefs = context.getSharedPreferences("aura_${namespace}_private", android.content.Context.MODE_PRIVATE)
            // Backfill an upgraded installation without discarding its settings.
            val selected = setOf(SupportedPaymentAppCatalog.packageNames().first())
            val settings = PaymentDetectionSettingsStore(context, cold, namespace)
            settings.updateSettings(true, selected)
            assertTrue(prefs.edit().remove("active_owner_session_v1").commit())
            assertEquals(null, cold.activeOwnerSession())
            assertFalse(cold.registerOwner("firebase-user-a"))
            val upgraded = checkNotNull(cold.activeOwnerSession())
            assertNotEquals(first, upgraded)
            assertTrue(settings.getSettings().requestedEnabled)
            assertEquals(selected, settings.getSettings().selectedPackages)
            cold.registerOwner("firebase-user-b")
            assertNotEquals(upgraded, cold.activeOwnerSession())
            cold.purge(NativePurgeReason.LOGOUT)
            assertEquals(null, cold.activeOwnerSession())
            cold.registerOwner("firebase-user-a")
            assertNotEquals(first, cold.activeOwnerSession())
            assertNotEquals(upgraded, cold.activeOwnerSession())
        } finally {
            store.purge(NativePurgeReason.LOCAL_RESET)
        }
    }

    @Test
    fun completedRegistrationIsOwnerScopedAndNeverSurvivesPurge() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val namespace = "payment_detection_registration_receipt_test"
        val store = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
        val operation = SecureOpaqueId.create()
        val nextOperation = SecureOpaqueId.create()
        store.purge(NativePurgeReason.LOCAL_RESET)
        try {
            store.registerOwner("firebase-user-a")
            val session = checkNotNull(store.activeOwnerSession())
            assertEquals(null, store.readCompletedRegistration(operation))
            store.recordCompletedRegistration(operation, session)
            val cold = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
            assertEquals(session, cold.readCompletedRegistration(operation))
            assertEquals(null, cold.readCompletedRegistration(nextOperation))

            // Even a direct local same-owner registration supersedes proof.
            assertFalse(cold.registerOwner("firebase-user-a"))
            assertEquals(session, cold.activeOwnerSession())
            assertEquals(null, cold.readCompletedRegistration(operation))
            cold.recordCompletedRegistration(nextOperation, session)
            cold.registerOwner("firebase-user-b")
            assertEquals(null, cold.readCompletedRegistration(nextOperation))

            val newSession = checkNotNull(cold.activeOwnerSession())
            cold.recordCompletedRegistration(operation, newSession)
            val prefsName = "aura_${namespace}_private"
            val prefs = context.getSharedPreferences(prefsName, android.content.Context.MODE_PRIVATE)
            // A journal surviving interruption revokes proof before cleanup.
            assertTrue(prefs.edit().putString("purge_in_progress", "logout").commit())
            assertEquals(null, cold.readCompletedRegistration(operation))
            cold.recoverInterruptedPurge()
            assertFalse(cold.hasActiveOwner())
            assertTrue(context.getSharedPreferences(prefsName, android.content.Context.MODE_PRIVATE).all.isEmpty())
            assertEquals(null, cold.readCompletedRegistration(operation))
            cold.registerOwner("firebase-user-a")
            assertEquals(null, cold.readCompletedRegistration(operation))
        } finally {
            store.purge(NativePurgeReason.LOCAL_RESET)
        }
    }

    @Test
    fun interruptedPurgeBlocksColdDetectorBeforeUiRecovery() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val namespace = "payment_detection_interrupted_purge_test"
        val store = PaymentDetectionPrivacyStore(context = context, namespace = namespace)
        val packageName = SupportedPaymentAppCatalog.packageNames().first()
        store.purge(NativePurgeReason.LOCAL_RESET)
        try {
            store.registerOwner("firebase-user-a")
            val settings = PaymentDetectionSettingsStore(context, store, namespace)
            settings.updateSettings(true, setOf(packageName))
            assertTrue(settings.isProcessingAllowed(packageName))

            // Persist precisely the journal that would survive death before
            // completePurge; do not start an Activity or use real notifications.
            val journal = context.getSharedPreferences(
                "aura_${namespace}_private",
                android.content.Context.MODE_PRIVATE,
            )
            assertTrue(journal.edit().putString("purge_in_progress", "logout").commit())
            val coldStore = PaymentDetectionPrivacyStore(
                context = context,
                namespace = namespace,
            )
            val coldSettings = PaymentDetectionSettingsStore(context, coldStore, namespace)
            assertFalse(coldStore.hasActiveOwner())
            assertFalse(coldSettings.isProcessingAllowed(packageName))
            assertTrue(runCatching { coldStore.requireActiveOwnerHash() }.isFailure)
            assertTrue(runCatching { coldSettings.getSettings() }.isFailure)

            coldStore.recoverInterruptedPurge()
            assertFalse(coldStore.hasActiveOwner())
            assertTrue(coldStore.registerOwner("firebase-user-b"))
            val freshSettings = PaymentDetectionSettingsStore(context, coldStore, namespace)
            assertFalse(freshSettings.isProcessingAllowed(packageName))
            // The old listener/controller store instances must not retain
            // the prior owner's opt-in, selection or recovery window.
            for (existingSettings in listOf(settings, coldSettings)) {
                assertFalse(existingSettings.isProcessingAllowed(packageName))
                assertFalse(existingSettings.getSettings().requestedEnabled)
                assertTrue(existingSettings.getSettings().selectedPackages.isEmpty())
                assertEquals(null, existingSettings.recoveryWindowStartedAt())
            }
        } finally {
            store.purge(NativePurgeReason.LOCAL_RESET)
        }
    }

    @Test
    fun purgeRemovesTheOwnerBoundaryAndCanRecoverForAReLogin() {
        val context =
            InstrumentationRegistry.getInstrumentation().targetContext
        val store = PaymentDetectionPrivacyStore(
            context = context,
            namespace = "payment_detection_instrumentation",
        )

        store.purge(NativePurgeReason.LOCAL_RESET)
        var ownerTransitions = 0
        assertTrue(store.registerOwner("firebase-user-a") { ownerTransitions += 1 })
        assertTrue(store.hasActiveOwner())
        assertFalse(store.registerOwner("firebase-user-a") { ownerTransitions += 1 })
        assertEquals(1, ownerTransitions)

        assertTrue(store.registerOwner("firebase-user-b") { ownerTransitions += 1 })
        assertTrue(store.hasActiveOwner())
        assertEquals(2, ownerTransitions)

        val operation = SecureOpaqueId.create()
        store.recordCompletedRegistration(operation, checkNotNull(store.activeOwnerSession()))
        store.purge(NativePurgeReason.TOTAL_DELETION)
        assertFalse(store.hasActiveOwner())
        assertEquals(null, store.readCompletedRegistration(operation))
        assertTrue(context.getSharedPreferences(
            "aura_payment_detection_instrumentation_private",
            android.content.Context.MODE_PRIVATE,
        ).all.isEmpty())

        store.registerOwner("firebase-user-a")
        assertTrue(store.hasActiveOwner())
        store.purge(NativePurgeReason.TOTAL_DELETION)
    }
}
