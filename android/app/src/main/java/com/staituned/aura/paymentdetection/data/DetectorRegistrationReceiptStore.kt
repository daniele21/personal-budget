package com.staituned.aura.paymentdetection.data

/** One owner-scoped completed registration; never survives native purge. */
internal interface DetectorRegistrationReceiptStore {
    fun clearCompletedRegistration()
    fun recordCompletedRegistration(operationId: String, session: String)
    fun readCompletedRegistration(operationId: String): String?
}
