package com.staituned.aura.paymentdetection.bridge

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.AcceptanceReservation
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.data.PaymentRecoveryTransactionIds
import com.staituned.aura.paymentdetection.data.SupportedPaymentAppCatalog

internal object PaymentDetectionBridgeValidator {
    private val candidateIdPattern = Regex("^[A-Za-z0-9_-]{24}$")
    private val acceptanceTokenPattern = Regex("^[A-Za-z0-9_-]{43}$")

    fun requireCandidateId(value: String?): String =
        requireNotNull(value).also {
            require(candidateIdPattern.matches(it))
        }

    fun requireAcceptanceToken(value: String?): String =
        requireNotNull(value).also {
            require(acceptanceTokenPattern.matches(it))
        }

    fun requireTransactionIds(value: JSArray?): Set<String> {
        requireNotNull(value)
        require(value.length() <= PaymentRecoveryTransactionIds.MAX_COUNT)
        return try {
            PaymentRecoveryTransactionIds.normalize(value.toList<String>())
        } catch (error: RuntimeException) {
            throw IllegalArgumentException("Invalid recovery transaction IDs.", error)
        }
    }
}

internal class PaymentDetectionBridgeMapper {
    fun candidate(record: PaymentCandidateRecord): JSObject {
        val source = SupportedPaymentAppCatalog.findById(record.sourceAppId)
        return JSObject().apply {
            put("id", record.id)
            put("operationType", record.payload.operationType)
            put("amountMinorUnits", record.payload.amountMinorUnits)
            put("currency", record.payload.currency)
            record.payload.merchant?.let { put("merchant", it) }
            put("occurredAtEpochMillis", record.payload.occurredAtEpochMillis)
            put("detectedAtEpochMillis", record.detectedAt)
            put("matchTier", record.matchTier.name.lowercase())
            put("status", record.status.storageValue)
            put("expiresAtEpochMillis", record.expiresAt)
            put(
                "sourceApp",
                JSObject().apply {
                    put("id", source?.id ?: UNKNOWN_SOURCE_ID)
                    put("displayName", source?.displayName ?: UNKNOWN_SOURCE_NAME)
                },
            )
        }
    }

    fun reservation(reservation: AcceptanceReservation): JSObject =
        JSObject().apply {
            put("candidate", candidate(reservation.candidate))
            put("acceptanceToken", reservation.acceptanceToken)
            put("reservedTransactionId", reservation.reservedTransactionId)
        }

    fun recovery(result: AcceptanceRecoveryResult): JSObject =
        JSObject().apply {
            put("completedCandidateIds", JSArray(result.completedCandidateIds.sorted()))
            put(
                "returnedToPendingCandidateIds",
                JSArray(result.returnedToPendingCandidateIds.sorted()),
            )
        }

    companion object {
        private const val UNKNOWN_SOURCE_ID = "unknown"
        private const val UNKNOWN_SOURCE_NAME = "Unknown source"
    }
}
