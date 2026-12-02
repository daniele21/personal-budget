package com.staituned.aura.paymentdetection.ipc

import android.os.SharedMemory
import android.system.OsConstants
import com.staituned.aura.paymentdetection.data.PaymentRecoveryTransactionIds
import java.nio.ByteOrder
import java.util.UUID

/**
 * Debug transport proof for a complete recovery request. Fixed-width UUIDs
 * avoid variable-length input and sending the full ID collection through
 * Binder. The receiver checks the whole payload before any future mutation.
 * Neither mapping nor descriptor is retained after a call.
 */
internal object PaymentRecoveryIpcPayload {
    private const val MAGIC = 0x41555231 // AUR1: format version 1
    private const val HEADER_BYTES = 8
    private const val ID_BYTES = 16
    private const val MAX_BYTES = HEADER_BYTES + ID_BYTES * PaymentRecoveryTransactionIds.MAX_COUNT

    fun encode(values: Collection<String>): SharedMemory {
        val ids = PaymentRecoveryTransactionIds.normalize(values)
        val memory = SharedMemory.create(
            "aura-recovery-probe",
            HEADER_BYTES + ID_BYTES * ids.size,
        )
        try {
            val buffer = memory.mapReadWrite()
            try {
                buffer.order(ByteOrder.BIG_ENDIAN)
                buffer.putInt(MAGIC)
                buffer.putInt(ids.size)
                ids.forEach { id ->
                    val uuid = UUID.fromString(id)
                    buffer.putLong(uuid.mostSignificantBits)
                    buffer.putLong(uuid.leastSignificantBits)
                }
            } finally {
                SharedMemory.unmap(buffer)
            }
            // Drop the writable mapping before passing the descriptor.
            check(memory.setProtect(OsConstants.PROT_READ))
            return memory
        } catch (error: Exception) {
            memory.close()
            throw error
        }
    }

    /** Caller owns the descriptor. This function owns only its mapping. */
    fun decode(memory: SharedMemory): Set<String> {
        val size = memory.size
        require(size in HEADER_BYTES..MAX_BYTES)
        val buffer = memory.mapReadOnly()
        try {
            buffer.order(ByteOrder.BIG_ENDIAN)
            require(buffer.getInt() == MAGIC)
            val count = buffer.getInt()
            require(count in 0..PaymentRecoveryTransactionIds.MAX_COUNT)
            require(size == HEADER_BYTES + ID_BYTES * count)
            val ids = ArrayList<String>(count)
            repeat(count) {
                ids.add(UUID(buffer.getLong(), buffer.getLong()).toString())
            }
            return PaymentRecoveryTransactionIds.normalize(ids)
        } finally {
            SharedMemory.unmap(buffer)
        }
    }
}
