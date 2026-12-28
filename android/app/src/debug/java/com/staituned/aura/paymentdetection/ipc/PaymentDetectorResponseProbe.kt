package com.staituned.aura.paymentdetection.ipc

import android.os.Bundle
import android.os.SharedMemory
import androidx.core.os.BundleCompat
import android.system.OsConstants
import com.staituned.aura.paymentdetection.data.AcceptanceRecoveryResult
import com.staituned.aura.paymentdetection.data.CandidatePayload
import com.staituned.aura.paymentdetection.data.CandidatePayloadCodec
import com.staituned.aura.paymentdetection.data.CandidateStatus
import com.staituned.aura.paymentdetection.data.PaymentCandidateRecord
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

/**
 * Debug-only response transport feasibility. This is not a production queue
 * limit or storage API. The client owns the allocation; the provider returns
 * only the status and byte length through Binder, and closes its descriptor.
 * A short buffer is explicitly rejected, never treated as a partial list.
 */
internal object PaymentDetectorResponseProbe {
    const val MAX_BYTES = 4 * 1024 * 1024
    private const val VERSION = 1
    private const val CANDIDATES_MAGIC = 0x41554331 // AUC1
    private const val RECOVERY_MAGIC = 0x41555232 // AUR2
    private const val MAX_RECORDS = 100_000 // defensive experiment bound, not product policy
    private const val MAX_PAYLOAD_BYTES = 1024
    private val idPattern = Regex("^[A-Za-z0-9_-]{24}$")

    fun respond(
        method: String,
        arg: String?,
        extras: Bundle?,
        reply: (String) -> Bundle,
    ): Bundle = try {
        val request = requireNotNull(extras)
        val memory = requireNotNull(BundleCompat.getParcelable(request, "payload", SharedMemory::class.java))
        memory.use {
            if (arg != null || request.keySet() != setOf("version", "payload") ||
                request.getInt("version", -1) != VERSION || memory.size !in 8..MAX_BYTES
            ) {
                reply("INVALID_REQUEST")
            } else {
                val bytes = when (method) {
                    "candidateResponseProbe" -> encodeCandidates(candidateFixture())
                    "recoveryResponseProbe" -> encodeRecovery(recoveryFixture())
                    else -> throw IllegalArgumentException("Unknown response probe.")
                }
                if (bytes.size > memory.size) {
                    reply("BUFFER_TOO_SMALL").apply { putInt("requiredBytes", bytes.size) }
                } else {
                    val mapping = memory.mapReadWrite()
                    try {
                        mapping.put(bytes)
                    } finally {
                        SharedMemory.unmap(mapping)
                    }
                    check(memory.setProtect(OsConstants.PROT_READ))
                    reply("OK").apply { putInt("responseBytes", bytes.size) }
                }
            }
        }
    } catch (_: Exception) {
        reply("INVALID_REQUEST")
    }

    /** Read only after an OK reply. No map or descriptor is retained here. */
    fun read(memory: SharedMemory, responseBytes: Int): ByteArray {
        require(memory.size in 8..MAX_BYTES)
        require(responseBytes in 8..memory.size)
        val mapping = memory.mapReadOnly()
        return try {
            ByteArray(responseBytes).also { mapping.get(it) }
        } finally {
            SharedMemory.unmap(mapping)
        }
    }

    fun encodeCandidates(records: List<PaymentCandidateRecord>): ByteArray = encode {
        writeInt(CANDIDATES_MAGIC)
        writeInt(records.size.also { require(it in 0..MAX_RECORDS) })
        val seen = mutableSetOf<String>()
        records.forEach { record ->
            validateRecord(record)
            require(seen.add(record.id))
            writeUTF(record.id)
            writeUTF(record.sourceAppId)
            writeLong(record.detectedAt)
            writeLong(record.expiresAt)
            writeUTF(record.matchTier.name)
            writeUTF(record.status.name)
            val payload = CandidatePayloadCodec.encode(record.payload)
            require(payload.size in 1..MAX_PAYLOAD_BYTES)
            writeInt(payload.size)
            write(payload)
            require(size() <= MAX_BYTES)
        }
    }

    fun decodeCandidates(bytes: ByteArray): List<PaymentCandidateRecord> = decode(bytes) {
        require(readInt() == CANDIDATES_MAGIC)
        val count = readInt()
        require(count in 0..MAX_RECORDS && count <= available() / 24)
        val seen = mutableSetOf<String>()
        List(count) {
            val id = readUTF()
            val source = readUTF()
            val detected = readLong()
            val expires = readLong()
            val tier = PaymentMatchTier.valueOf(readUTF())
            val status = CandidateStatus.valueOf(readUTF())
            val size = readInt()
            require(size in 1..MAX_PAYLOAD_BYTES && size <= available())
            val payload = ByteArray(size).also { readFully(it) }
            PaymentCandidateRecord(
                id, source, CandidatePayloadCodec.decode(payload), detected, tier, status, expires,
            ).also {
                validateRecord(it)
                require(seen.add(it.id))
            }
        }
    }

    fun encodeRecovery(result: AcceptanceRecoveryResult): ByteArray = encode {
        require(result.completedCandidateIds.intersect(result.returnedToPendingCandidateIds).isEmpty())
        writeInt(RECOVERY_MAGIC)
        writeIds(result.completedCandidateIds)
        writeIds(result.returnedToPendingCandidateIds)
    }

    fun decodeRecovery(bytes: ByteArray): AcceptanceRecoveryResult = decode(bytes) {
        require(readInt() == RECOVERY_MAGIC)
        val completed = readIds()
        val pending = readIds()
        require(completed.intersect(pending).isEmpty())
        AcceptanceRecoveryResult(completed, pending)
    }

    private fun DataOutputStream.writeIds(ids: Set<String>) {
        writeInt(ids.size.also { require(it in 0..MAX_RECORDS) })
        ids.sorted().forEach {
            require(idPattern.matches(it))
            writeUTF(it)
            require(size() <= MAX_BYTES)
        }
    }

    private fun DataInputStream.readIds(): Set<String> {
        val count = readInt()
        require(count in 0..MAX_RECORDS && count <= available() / 26)
        val ids = LinkedHashSet<String>()
        repeat(count) {
            val id = readUTF()
            require(idPattern.matches(id) && ids.add(id))
        }
        return ids
    }

    private fun validateRecord(record: PaymentCandidateRecord) {
        require(idPattern.matches(record.id))
        // Preserve the record's source ID (the existing UI mapper handles unknown sources).
        require(record.sourceAppId.isNotBlank() && record.sourceAppId.length <= 128)
        require(record.detectedAt > 0 && record.expiresAt >= record.detectedAt)
        require(record.status == CandidateStatus.PENDING)
        require(record.matchTier == PaymentMatchTier.EXACT || record.matchTier == PaymentMatchTier.REVIEW)
    }

    private fun encode(block: DataOutputStream.() -> Unit): ByteArray {
        val bytes = ByteArrayOutputStream()
        DataOutputStream(bytes).use(block)
        require(bytes.size() in 8..MAX_BYTES)
        return bytes.toByteArray()
    }

    private fun <T> decode(bytes: ByteArray, block: DataInputStream.() -> T): T {
        require(bytes.size in 8..MAX_BYTES)
        return DataInputStream(ByteArrayInputStream(bytes)).use {
            val result = it.block()
            require(it.available() == 0) // reject trailing bytes and incomplete frames
            result
        }
    }

    private fun fixtureId(index: Int) = index.toString(16).padStart(24, '0')

    fun candidateFixture(count: Int = 4096): List<PaymentCandidateRecord> = List(count) { index ->
        PaymentCandidateRecord(
            id = fixtureId(index),
            sourceAppId = "aura-synthetic-source",
            payload = CandidatePayload(
                "card_payment", index + 1L, "EUR",
                if (index % 16 == 0) null else "€".repeat(120),
                1_754_000_000_000L + index,
            ),
            detectedAt = 1_754_000_000_000L + index,
            matchTier = if (index % 2 == 0) PaymentMatchTier.EXACT else PaymentMatchTier.REVIEW,
            status = CandidateStatus.PENDING,
            expiresAt = 1_754_100_000_000L + index,
        )
    }

    fun recoveryFixture(): AcceptanceRecoveryResult = AcceptanceRecoveryResult(
        (0 until 25_000).mapTo(linkedSetOf(), ::fixtureId),
        (25_000 until 50_000).mapTo(linkedSetOf(), ::fixtureId),
    )
}
