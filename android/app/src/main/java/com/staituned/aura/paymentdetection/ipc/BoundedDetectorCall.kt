package com.staituned.aura.paymentdetection.ipc

import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * One process-wide bounded lane for blocking provider calls. If Binder does
 * not respond to cancellation, no replacement thread is spawned. A caller
 * timeout includes queue time and never authorizes replay of a delivered call.
 */
internal class BoundedDetectorCall(private val timeoutMillis: Long = 5_000L) {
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
        val executor = ThreadPoolExecutor(
            1, 1, 30L, TimeUnit.SECONDS, ArrayBlockingQueue<Runnable>(1),
            { work -> Thread(work, "aura-detector-ipc").apply { isDaemon = true } },
            ThreadPoolExecutor.AbortPolicy(),
        ).apply {
            allowCoreThreadTimeOut(true)
        }
    }
}
