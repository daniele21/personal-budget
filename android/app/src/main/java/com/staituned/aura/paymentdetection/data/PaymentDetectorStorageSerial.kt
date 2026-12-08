package com.staituned.aura.paymentdetection.data

import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Process-local storage exclusion. Keep this lock off the listener callback
 * thread, except a nonblocking legacy-window migration. Never hold it while
 * waiting for the listener's main-looper health probe or a response pipe.
 */
internal object PaymentDetectorStorageSerial {
    internal val lock = ReentrantLock()

    inline fun <T> run(action: () -> T): T = lock.withLock(action)

    fun <T> tryRun(action: () -> T): T {
        check(lock.tryLock()) { "Detector storage busy." }
        try {
            return action()
        } finally {
            lock.unlock()
        }
    }
}
