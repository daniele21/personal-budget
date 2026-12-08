package com.staituned.aura.paymentdetection.service

import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord

/** Bulk operations cannot be returned as a single Binder Bundle. */
internal interface PaymentDetectorBulkEndpoint {
    fun listCandidates(): List<PaymentCandidateRecord>
    fun recoverAcceptance(persistedTransactionIds: Set<String>): AcceptanceRecoveryResult
}
