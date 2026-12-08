package com.staituned.aura.paymentdetection.ipc

import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructPollfd
import java.io.FileDescriptor
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.io.OutputStream

/**
 * Nonblocking anonymous pipe I/O with an absolute deadline, even when the
 * peer stops reading/writing. Descriptor lifetime belongs to the caller.
 */
internal class DeadlineDetectorPipe(
    private val fd: FileDescriptor,
    private val deadline: Long,
    writing: Boolean,
) {
    init {
        require(OsConstants.S_ISFIFO(Os.fstat(fd).st_mode))
        val flags = Os.fcntlInt(fd, OsConstants.F_GETFL, 0)
        val expected = if (writing) OsConstants.O_WRONLY else OsConstants.O_RDONLY
        require((flags and OsConstants.O_ACCMODE) == expected)
        Os.fcntlInt(fd, OsConstants.F_SETFL, flags or OsConstants.O_NONBLOCK)
    }

    private fun ready(events: Int) {
        if (Thread.currentThread().isInterrupted) throw InterruptedIOException("Detector pipe interrupted.")
        val remaining = deadline - SystemClock.elapsedRealtime()
        if (remaining <= 0L) throw InterruptedIOException("Detector pipe expired.")
        val poll = StructPollfd().apply {
            this.fd = this@DeadlineDetectorPipe.fd
            this.events = events.toShort()
        }
        if (Os.poll(arrayOf(poll), remaining.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()) == 0) {
            throw InterruptedIOException("Detector pipe expired.")
        }
    }

    fun input(): InputStream = object : InputStream() {
        override fun read(): Int {
            val single = ByteArray(1)
            return if (read(single, 0, 1) == -1) -1 else single[0].toInt() and 0xff
        }

        override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) return 0
            while (true) {
                ready(OsConstants.POLLIN)
                try {
                    val count = Os.read(fd, bytes, offset, length)
                    return if (count == 0) -1 else count
                } catch (error: ErrnoException) {
                    if (error.errno != OsConstants.EAGAIN && error.errno != OsConstants.EINTR) {
                        throw IOException("Detector pipe read failed.")
                    }
                }
            }
        }
    }

    fun output(): OutputStream = object : OutputStream() {
        override fun write(value: Int) = write(byteArrayOf(value.toByte()), 0, 1)

        override fun write(bytes: ByteArray, offset: Int, length: Int) {
            var written = 0
            while (written < length) {
                ready(OsConstants.POLLOUT)
                try {
                    val count = Os.write(fd, bytes, offset + written, length - written)
                    if (count <= 0) throw IOException("Detector pipe write failed.")
                    written += count
                } catch (error: ErrnoException) {
                    if (error.errno != OsConstants.EAGAIN && error.errno != OsConstants.EINTR) {
                        throw IOException("Detector pipe write failed.")
                    }
                }
            }
        }
    }
}
