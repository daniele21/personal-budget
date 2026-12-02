package com.staituned.aura.paymentdetection.ipc

import android.content.Context
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.AtomicFile
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentCandidateRepository
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.domain.PaymentDetectionInput
import com.staituned.aura.paymentdetection.domain.PaymentDetectionResult
import com.staituned.aura.paymentdetection.domain.PaymentMatchTier
import com.staituned.aura.paymentdetection.domain.PaymentRuleEngine
import com.staituned.aura.paymentdetection.listener.PaymentNotificationEnvelopeReader
import com.staituned.aura.paymentdetection.listener.PaymentNotificationGate
import java.io.File

/**
 * One synthetic-only storage owner, shared by the debug provider and listener
 * in the same private process. No production namespace or alerts.
 */
internal object PaymentDetectorIsolatedProbeState {
    const val NAMESPACE = "payment_detector_ipc_probe"
    const val SYNTHETIC_SOURCE = "com.staituned.aura.syntheticnotifications"
    private const val RECEIPT_FILE = "aura_isolated_listener_probe.txt"
    val lock = Any()
    private var persistedCallbacks = 0

    fun clearReceipt(context: Context) {
        persistedCallbacks = 0
        AtomicFile(File(context.filesDir, RECEIPT_FILE)).delete()
    }

    fun writeReceipt(context: Context, pending: Int) {
        val file = AtomicFile(File(context.filesDir, RECEIPT_FILE))
        val output = file.startWrite()
        try {
            val receipt = "pid=${Process.myPid()}\n" +
                "persistedCallbacks=${++persistedCallbacks}\n" +
                "pending=${pending}\n"
            output.write(receipt.toByteArray(Charsets.UTF_8))
            file.finishWrite(output)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        }
    }
}

/**
 * Real Android listener binding in the experimental process. Uses production
 * gate, envelope reader, rule engine and encrypted repository, but only the
 * fixed synthetic source and separate namespace. This is not the V2 service
 * or its recovery coordinator, and never reads a real payment notification.
 */
class PaymentDetectorIsolatedListenerProbe : NotificationListenerService() {
    private val owner by lazy {
        PaymentDetectionPrivacyStore(applicationContext, namespace = PaymentDetectorIsolatedProbeState.NAMESPACE)
    }
    private val settings by lazy {
        PaymentDetectionSettingsStore(applicationContext, owner, PaymentDetectorIsolatedProbeState.NAMESPACE)
    }
    private val repository by lazy {
        PaymentCandidateRepository(applicationContext, owner, databaseName = owner.candidateDatabaseName)
    }
    private val engine = PaymentRuleEngine()
    private val gate = PaymentNotificationGate(
        isProcessingAllowed = { source -> allowed(source) },
        sink = { source, envelope ->
            synchronized(PaymentDetectorIsolatedProbeState.lock) {
                if (allowed(source)) {
                    val result = engine.evaluate(
                        PaymentDetectionInput(
                            sourceAppId = "aura-synthetic-source",
                            title = envelope.title,
                            text = envelope.text,
                            bigText = envelope.bigText,
                            postedAtEpochMillis = envelope.postedAtEpochMillis,
                        ),
                    )
                    if (result is PaymentDetectionResult.Candidate && result.tier == PaymentMatchTier.EXACT) {
                        repository.persist(result, envelope.notificationKey)
                        PaymentDetectorIsolatedProbeState.writeReceipt(
                            applicationContext,
                            repository.listPending().size,
                        )
                    }
                }
            }
        },
    )

    private fun allowed(source: String): Boolean =
        source == PaymentDetectorIsolatedProbeState.SYNTHETIC_SOURCE &&
            settings.isProcessingAllowed(source)

    override fun onNotificationPosted(notification: StatusBarNotification) {
        val source = notification.packageName
        // Gate before reading extras, including on the executor after enqueue.
        if (!allowed(source)) return
        gate.onNotificationPosted(source) {
            synchronized(PaymentDetectorIsolatedProbeState.lock) {
                check(allowed(source))
                PaymentNotificationEnvelopeReader.read(
                    notification.notification,
                    notification.postTime,
                    notification.key,
                )
            }
        }
    }

    override fun onDestroy() {
        gate.close()
        super.onDestroy()
    }
}
