package com.staituned.aura.paymentdetection.ipc

import android.app.Application
import android.content.Context
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.domain.PaymentDetectionResult
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier

/**
 * Debug-only storage command boundary. The transport provider cannot choose
 * a namespace, database, owner, source or arbitrary repository operation.
 * All operations require the actual isolated probe process and share the
 * listener's lock. Only counts and a fixed fixture's reservation ID escape.
 */
internal class SyntheticAcceptanceRecoveryCommands(context: Context) {
    private val context = context.applicationContext

    init {
        check(Application.getProcessName() == "${this.context.packageName}:payment_detector_ipc_probe")
    }

    private val owner = PaymentDetectionPrivacyStore(
        this.context,
        namespace = PaymentDetectorIsolatedProbeState.NAMESPACE,
    )
    private val repository = PaymentCandidateRepository(
        this.context,
        owner,
        databaseName = owner.candidateDatabaseName,
    )

    fun prepare(): String = synchronized(PaymentDetectorIsolatedProbeState.lock) {
        owner.purge(NativePurgeReason.LOCAL_RESET)
        PaymentDetectorIsolatedProbeState.clearReceipt(context)
        owner.registerOwner("detector-ipc-probe-owner")
        val first = repository.persist(syntheticCandidate(1234L), "ipc-recovery-first")
        val second = repository.persist(syntheticCandidate(4321L), "ipc-recovery-second")
        val reservation = repository.beginAcceptance(first.candidateId)
        repository.beginAcceptance(second.candidateId)
        reservation.reservedTransactionId
    }

    fun recover(ids: Set<String>): Counts? = synchronized(PaymentDetectorIsolatedProbeState.lock) {
        if (!owner.hasActiveOwner()) return@synchronized null
        val recovery = repository.recoverAccepting(ids)
        Counts(recovery.completedCandidateIds.size, recovery.returnedToPendingCandidateIds.size)
    }

    fun state(): State? = synchronized(PaymentDetectorIsolatedProbeState.lock) {
        if (!owner.hasActiveOwner()) return@synchronized null
        val entities = repository.entitiesForActiveOwner()
        State(
            accepting = entities.count { it.status == CandidateStatus.ACCEPTING.storageValue },
            accepted = entities.count { it.status == CandidateStatus.ACCEPTED.storageValue },
            pending = entities.count { it.status == CandidateStatus.PENDING.storageValue },
        )
    }

    data class Counts(val completedCount: Int, val returnedCount: Int)
    data class State(val accepting: Int, val accepted: Int, val pending: Int)

    private fun syntheticCandidate(amount: Long) = PaymentDetectionResult.Candidate(
        tier = PaymentMatchTier.EXACT,
        sourceAppId = "aura-synthetic-source",
        operationType = "card_payment",
        amountMinorUnits = amount,
        currency = "EUR",
        merchant = null,
        occurredAtEpochMillis = System.currentTimeMillis(),
        matchedRuleId = "synthetic-wallet-card-payment-v1",
        ruleVersion = "synthetic-wallet-v1",
    )
}
