package com.staituned.aura.paymentdetection.events

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean
import androidx.core.content.ContextCompat

/**
 * Best-effort, same-app invalidation only. No candidate ID, owner, source,
 * notification text or payment payload crosses this channel. UI reads remain
 * authoritative on initial attach and resume; a process death may lose hints.
 * The current default-process detector retains its detailed local events.
 */
internal object PaymentCandidateInvalidation {
    private const val COALESCE_DELAY_MS = 100L
    private val pending = AtomicBoolean(false)
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

    internal fun action(context: Context): String =
        "${context.packageName}.paymentdetection.CANDIDATES_INVALIDATED_V1"

    fun subscribe(context: Context, onInvalidated: () -> Unit): AutoCloseable {
        val app = context.applicationContext
        check(Application.getProcessName() == app.packageName)
        val active = AtomicBoolean(true)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (!active.get() || intent.action != action(app) ||
                    intent.data != null || intent.type != null ||
                    intent.clipData != null || intent.extras?.isEmpty == false
                ) return
                runCatching { onInvalidated() }
            }
        }
        // AndroidX enforces non-exported semantics on API 30–32 via its
        // same-app signature permission, and the platform flag on API 33+.
        ContextCompat.registerReceiver(app, receiver, IntentFilter(action(app)), ContextCompat.RECEIVER_NOT_EXPORTED)
        return AutoCloseable {
            if (active.compareAndSet(true, false)) app.unregisterReceiver(receiver)
        }
    }

    fun signalFromDetector(context: Context) {
        val app = context.applicationContext
        if (Application.getProcessName() == app.packageName) return
        // A bulk recovery can publish thousands of local events. Send a
        // coalesced invalidation instead of thousands of Binder broadcasts.
        if (!pending.compareAndSet(false, true)) return
        if (!mainHandler.postDelayed({
                pending.set(false)
                // A failed hint must not alter a committed candidate operation.
                runCatching { app.sendBroadcast(Intent(action(app)).setPackage(app.packageName)) }
            }, COALESCE_DELAY_MS)
        ) {
            pending.set(false)
        }
    }
}
