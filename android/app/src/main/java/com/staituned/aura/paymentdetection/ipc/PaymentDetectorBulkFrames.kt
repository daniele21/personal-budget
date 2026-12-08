package com.staituned.aura.paymentdetection.ipc

import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.CandidatePayloadCodec
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import java.io.DataInputStream
import java.io.DataOutputStream

/**
 * Versioned complete streams. Bound individual records, never truncate a
 * product list or preallocate from an untrusted count. EOF after the footer
 * is required; incomplete streams are not usable results.
 */
internal object PaymentDetectorBulkFrames {
    private const val CANDIDATES_MAGIC = 0x41554332 // AUC2
    private const val RECOVERY_MAGIC = 0x41555233 // AUR3
    private const val END_MAGIC = 0x41554531 // AUE1
    private const val MAX_PAYLOAD_BYTES = 1024
    private val idPattern = Regex("^[A-Za-z0-9_-]{24}$")

    fun writeCandidates(output: DataOutputStream, records: List<PaymentCandidateRecord>) {
        output.writeInt(CANDIDATES_MAGIC)
        output.writeInt(records.size)
        val seen = mutableSetOf<String>()
        records.forEach { record ->
            validateRecord(record)
            require(seen.add(record.id))
            output.writeUTF(record.id)
            output.writeUTF(record.sourceAppId)
            output.writeLong(record.detectedAt)
            output.writeLong(record.expiresAt)
            output.writeUTF(record.matchTier.name)
            output.writeUTF(record.status.name)
            val payload = CandidatePayloadCodec.encode(record.payload)
            require(payload.size in 1..MAX_PAYLOAD_BYTES)
            output.writeInt(payload.size)
            output.write(payload)
        }
        output.writeInt(END_MAGIC)
    }

    fun readCandidates(input: DataInputStream): List<PaymentCandidateRecord> {
        require(input.readInt() == CANDIDATES_MAGIC)
        val count = input.readInt()
        require(count >= 0)
        val records = mutableListOf<PaymentCandidateRecord>()
        val seen = mutableSetOf<String>()
        repeat(count) {
            val id = input.readUTF()
            val source = input.readUTF()
            val detected = input.readLong()
            val expires = input.readLong()
            val tier = PaymentMatchTier.valueOf(input.readUTF())
            val status = CandidateStatus.valueOf(input.readUTF())
            val size = input.readInt()
            require(size in 1..MAX_PAYLOAD_BYTES)
            val payload = ByteArray(size).also { input.readFully(it) }
            val record = PaymentCandidateRecord(
                id, source, CandidatePayloadCodec.decode(payload), detected, tier, status, expires,
            )
            validateRecord(record)
            require(seen.add(record.id))
            records.add(record)
        }
        requireComplete(input)
        return records
    }

    fun writeRecovery(output: DataOutputStream, recovery: AcceptanceRecoveryResult) {
        require(recovery.completedCandidateIds.intersect(recovery.returnedToPendingCandidateIds).isEmpty())
        output.writeInt(RECOVERY_MAGIC)
        writeIds(output, recovery.completedCandidateIds)
        writeIds(output, recovery.returnedToPendingCandidateIds)
        output.writeInt(END_MAGIC)
    }

    fun readRecovery(input: DataInputStream): AcceptanceRecoveryResult {
        require(input.readInt() == RECOVERY_MAGIC)
        val completed = readIds(input)
        val pending = readIds(input)
        require(completed.intersect(pending).isEmpty())
        requireComplete(input)
        return AcceptanceRecoveryResult(completed, pending)
    }

    private fun writeIds(output: DataOutputStream, ids: Set<String>) {
        output.writeInt(ids.size)
        ids.forEach {
            require(idPattern.matches(it))
            output.writeUTF(it)
        }
    }

    private fun readIds(input: DataInputStream): Set<String> {
        val count = input.readInt()
        require(count >= 0)
        val ids = linkedSetOf<String>()
        repeat(count) {
            val id = input.readUTF()
            require(idPattern.matches(id) && ids.add(id))
        }
        return ids
    }

    private fun requireComplete(input: DataInputStream) {
        require(input.readInt() == END_MAGIC && input.read() == -1)
    }

    private fun validateRecord(record: PaymentCandidateRecord) {
        require(idPattern.matches(record.id))
        require(record.sourceAppId.isNotBlank() && record.sourceAppId.length <= 128)
        require(record.detectedAt > 0 && record.expiresAt >= record.detectedAt)
        require(record.status == CandidateStatus.PENDING)
        require(record.matchTier == PaymentMatchTier.EXACT || record.matchTier == PaymentMatchTier.REVIEW)
    }
}
