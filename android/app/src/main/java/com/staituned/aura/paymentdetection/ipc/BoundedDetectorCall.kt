package com.staituned.aura.paymentdetection.ipc

import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Two fixed process-wide lanes: owner/UI commands and background maintenance.
 * Neither lane can consume the other's admission capacity. The detector
 * provider still serializes operations across both lanes under its command
 * boundary. A stuck Binder call cannot spawn a replacement thread; timeout
 * includes queue time and never authorizes replay of a delivered command.
 */
internal class BoundedDetectorCall(
    private val timeoutMillis: Long = 5_000L,
    lane: Lane = Lane.COMMAND,
) {
    internal enum class Lane { COMMAND, MAINTENANCE }

    private val executor = when (lane) {
        Lane.COMMAND -> commands
        Lane.MAINTENANCE -> maintenance
    }

    init {
        require(timeoutMillis in 1..30_000L)
    }

    fun <T> execute(operation: () -> T?): T? {
        val task = FutureTask<T?> { operation() }
        try {
            executor.execute(task)
            return task.get(timeoutMillis, TimeUnit.MILLISECONDS)
        } catch (_: RejectedExecutionException) {
            return null
        } catch (_: TimeoutException) {
            return null
        } catch (_: ExecutionException) {
            return null
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            return null
        } finally {
            if (!task.isDone) task.cancel(true)
            executor.remove(task)
        }
    }

    private companion object {
        val commands = newLane("aura-detector-ipc")
        val maintenance = newLane("aura-detector-maintenance-ipc")

        private fun newLane(name: String) = ThreadPoolExecutor(
            1, 1, 30L, TimeUnit.SECONDS, ArrayBlockingQueue<Runnable>(1),
            { work -> Thread(work, name).apply { isDaemon = true } },
            ThreadPoolExecutor.AbortPolicy(),
        ).apply {
            allowCoreThreadTimeOut(true)
        }
    }
}
