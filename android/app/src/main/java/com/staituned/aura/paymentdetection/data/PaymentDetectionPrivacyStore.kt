package com.staituned.aura.paymentdetection.data

import android.content.Context
import com.staituned.aura.paymentdetection.security.AcceptanceTokenFactory
import com.staituned.aura.paymentdetection.security.CandidateFieldProtector
import com.staituned.aura.paymentdetection.security.CandidateFingerprintHasher
import com.staituned.aura.paymentdetection.security.OwnerKeyHasher
import com.staituned.aura.paymentdetection.security.SecureOpaqueId

internal enum class NativePurgeReason(val bridgeValue: String) {
    LOGOUT("logout"),
    ACCOUNT_CHANGE("account_change"),
    LOCAL_RESET("local_reset"),
    TOTAL_DELETION("total_deletion");

    companion object {
        fun fromBridgeValue(value: String?): NativePurgeReason? =
            entries.firstOrNull { it.bridgeValue == value }
    }
}

internal class NotificationOwnerStamp(private val hash: String, private val session: String?) {
    override fun equals(other: Any?): Boolean =
        other is NotificationOwnerStamp && hash == other.hash && session == other.session

    override fun hashCode(): Int = 31 * hash.hashCode() + (session?.hashCode() ?: 0)
    override fun toString(): String = "NotificationOwnerStamp(redacted)"
}

internal class PaymentDetectionPrivacyStore(
    private val context: Context,
    private val ownerKeyHasher: OwnerKeyHasher = OwnerKeyHasher(),
    private val candidateFieldProtector: CandidateFieldProtector =
        CandidateFieldProtector(),
    private val candidateFingerprintHasher: CandidateFingerprintHasher =
        CandidateFingerprintHasher(),
    private val acceptanceTokenFactory: AcceptanceTokenFactory =
        AcceptanceTokenFactory(),
    private val namespace: String = PaymentDetectorStorageOwner.PRODUCTION_NAMESPACE,
) : DetectorRegistrationReceiptStore {
    init {
        PaymentDetectorStorageOwner.requireNamespace(context, namespace)
    }

    private val preferencesName = "aura_${namespace}_private"
    internal val candidateDatabaseName = "aura_${namespace}_candidates.db"
    private val preferences
        get() = context.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)

    fun recoverInterruptedPurge() = PaymentDetectorStorageSerial.run {
        val state = preferences.all
        if (!state.containsKey(PURGE_JOURNAL_KEY)) return@run
        val reason = checkNotNull(
            NativePurgeReason.fromBridgeValue(state[PURGE_JOURNAL_KEY] as? String),
        ) {
            "Invalid native purge journal."
        }
        completePurge(reason)
    }

    /**
     * The same native owner can be registered repeatedly during auth refresh.
     * Only actual owner transitions clear previous-owner alerts or diagnostics.
     */
    fun registerOwner(
        firebaseUid: String,
        onOwnerTransition: () -> Unit = {},
    ): Boolean = PaymentDetectorStorageSerial.run {
        recoverInterruptedPurge()
        // Local and remote registration both supersede older completion proof,
        // even when the owner lifetime itself is preserved.
        clearCompletedRegistration()
        val ownerKeyHash = ownerKeyHasher.hashFirebaseUid(firebaseUid)
        val previousOwner = preferences.getString(ACTIVE_OWNER_KEY, null)
        if (previousOwner == ownerKeyHash) {
            // Existing installations may predate the private IPC session.
            // Backfill only after explicit registration of the same owner.
            if (activeOwnerSession() == null) {
                check(preferences.edit().putString(OWNER_SESSION_KEY, SecureOpaqueId.create()).commit())
            }
            return@run false
        }

        // Clear Android alerts before deleting the previous owner's local state.
        onOwnerTransition()
        if (previousOwner != null) {
            purge(NativePurgeReason.ACCOUNT_CHANGE)
        }
        check(
            preferences.edit()
                .putString(ACTIVE_OWNER_KEY, ownerKeyHash)
                .putString(OWNER_SESSION_KEY, SecureOpaqueId.create())
                .commit(),
        ) {
            "Unable to persist the native owner boundary."
        }
        true
    }

    fun purge(reason: NativePurgeReason) = PaymentDetectorStorageSerial.run {
        if (reason == NativePurgeReason.TOTAL_DELETION) {
            PaymentDetectorStorageOwner.requireProductionProcess(context)
        }
        check(
            preferences.edit()
                .putString(PURGE_JOURNAL_KEY, reason.bridgeValue)
                .remove(REGISTRATION_RECEIPT_KEY)
                .commit(),
        ) {
            "Unable to start the native purge journal."
        }
        completePurge(reason)
    }

    /** The receipt is in the existing owner preferences, not another journal.
     * Invalidation must succeed before a newer lifecycle mutation is admitted.
     */
    override fun clearCompletedRegistration(): Unit = PaymentDetectorStorageSerial.run {
        val prefs = preferences
        // A failed commit may already have changed the in-memory map.
        // Confirm removal again while an owner exists, even if the cached
        // receipt is absent; do not allow a newer mutation on failed cleanup.
        if (prefs.contains(ACTIVE_OWNER_KEY) || prefs.contains(REGISTRATION_RECEIPT_KEY)) {
            check(prefs.edit().remove(REGISTRATION_RECEIPT_KEY).commit()) {
                "Unable to retire native registration proof."
            }
        }
    }

    override fun recordCompletedRegistration(operationId: String, session: String) =
        PaymentDetectorStorageSerial.run {
            PaymentDetectorCommandArguments.lifecycleOperationId(operationId)
            PaymentDetectorCommandArguments.ownerSession(session)
            check(activeOwnerSession() == session)
            // Store one fixed-width pair, never UID, hash, reason or payload.
            val prefs = preferences
            if (!prefs.edit().putString(REGISTRATION_RECEIPT_KEY, "$operationId:$session").commit()) {
                // A failed disk write may still publish the value in memory.
                // Do not let a subsequent readback treat it as committed proof.
                prefs.edit().remove(REGISTRATION_RECEIPT_KEY).commit()
                error("Unable to persist native registration proof.")
            }
        }

    override fun readCompletedRegistration(operationId: String): String? =
        PaymentDetectorStorageSerial.run {
            PaymentDetectorCommandArguments.lifecycleOperationId(operationId)
            val state = preferences.all
            val session = ownerSessionFrom(state) ?: return@run null
            if (state[REGISTRATION_RECEIPT_KEY] == "$operationId:$session") session else null
        }

    /** Opaque lifetime ID, not a UID or hash. A purge journal revokes it immediately. */
    internal fun activeOwnerSession(): String? = ownerSessionFrom(preferences.all)

    private fun ownerSessionFrom(state: Map<String, *>): String? {
        if (state.containsKey(PURGE_JOURNAL_KEY) || state[ACTIVE_OWNER_KEY] !is String) return null
        val session = state[OWNER_SESSION_KEY] as? String ?: return null
        return runCatching { PaymentDetectorCommandArguments.ownerSession(session) }.getOrNull()
    }

    /** Process-local equality stamp; never placed in an event, log or IPC reply.
     * Legacy installations without a session retain their existing owner gate
     * until registration backfills the durable lifetime.
     */
    internal fun notificationOwnerStamp(): NotificationOwnerStamp? {
        val state = preferences.all
        if (state.containsKey(PURGE_JOURNAL_KEY)) return null
        val owner = state[ACTIVE_OWNER_KEY] as? String ?: return null
        val session = state[OWNER_SESSION_KEY]
        if (session != null && (session !is String ||
                runCatching { PaymentDetectorCommandArguments.ownerSession(session) }.isFailure)
        ) return null
        return NotificationOwnerStamp(owner, session as? String)
    }

    internal fun hasActiveOwner(): Boolean =
        activeOwnerHash() != null

    internal fun requireActiveOwnerHash(): String =
        checkNotNull(activeOwnerHash()) {
            "No active native owner."
        }

    // A cold listener/worker can start before the Capacitor plugin has
    // recovered an interrupted purge. Read both fields from one snapshot;
    // a journal of any value blocks new owner-dependent work.
    private fun activeOwnerHash(): String? {
        val state = preferences.all
        if (state.containsKey(PURGE_JOURNAL_KEY)) return null
        return state[ACTIVE_OWNER_KEY] as? String
    }

    private fun completePurge(reason: NativePurgeReason) {
        // Keystore aliases are package-wide, even for synthetic namespaces.
        if (reason == NativePurgeReason.TOTAL_DELETION) {
            PaymentDetectorStorageOwner.requireProductionProcess(context)
        }
        PaymentCandidateDatabaseProvider.closeAndDelete(
            context,
            candidateDatabaseName,
        )
        context.deleteSharedPreferences("aura_${namespace}_settings")
        if (reason == NativePurgeReason.TOTAL_DELETION) {
            ownerKeyHasher.deleteKey()
            candidateFieldProtector.deleteKey()
            candidateFingerprintHasher.deleteKey()
            acceptanceTokenFactory.deleteKey()
        }
        check(context.deleteSharedPreferences(preferencesName)) {
            "Unable to clear native private preferences."
        }
    }

    companion object {
        private const val ACTIVE_OWNER_KEY = "active_owner_key_hash"
        private const val OWNER_SESSION_KEY = "active_owner_session_v1"
        private const val PURGE_JOURNAL_KEY = "purge_in_progress"
        private const val REGISTRATION_RECEIPT_KEY = "completed_registration_v1"
    }
}
