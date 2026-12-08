package com.staituned.aura

import android.app.Activity
import android.content.ComponentName
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.util.AtomicFile
import com.staituned.aura.paymentdetection.data.CandidateNotFoundException
import com.staituned.aura.paymentdetection.data.CandidatePayloadUnavailableException
import com.staituned.aura.paymentdetection.data.NativePurgeReason
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import com.staituned.aura.paymentdetection.data.WrongPaymentDetectorStorageProcessException
import com.staituned.aura.paymentdetection.events.PaymentCandidateInvalidation
import com.staituned.aura.paymentdetection.ipc.DetectorBulkUnavailableException
import com.staituned.aura.paymentdetection.ipc.DetectorNativeUnavailableException
import com.staituned.aura.paymentdetection.ipc.PaymentDetectionNativeIpcClient
import com.staituned.aura.paymentdetection.ipc.PaymentDetectorMaintenanceIpcClient
import com.staituned.aura.paymentdetection.listener.AuraNotificationListenerService
import com.staituned.aura.paymentdetection.listener.AuraNotificationListenerServiceV2
import com.staituned.aura.paymentdetection.notification.PaymentCandidateActionReceiver
import com.staituned.aura.paymentdetection.service.CandidateCleanupOutcome
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeEndpoint
import com.staituned.aura.paymentdetection.service.PaymentDetectionNativeRoute
import com.staituned.aura.paymentdetection.service.PaymentDetectorMaintenanceRoute
import com.staituned.aura.paymentdetection.service.PaymentDetectorScheduleSignalReceiver
import com.staituned.aura.paymentdetection.service.RecoverySchedulingDecision
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Debug API36 emulator only. Fixed synthetic owner/source, no caller-supplied
 * account, candidate, notification or payment data. Receipts contain only
 * counts/booleans and a host-generated test request ID, never candidate IDs.
 */
class DetectorTopologyQualificationActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mode = intent.getStringExtra("mode")
        val request = intent.getStringExtra("request")
        if (!packageName.endsWith(".debug") ||
            Build.VERSION.SDK_INT != 36 ||
            Build.HARDWARE !in setOf("ranchu", "goldfish") ||
            !File(filesDir, HOST_OPT_IN).isFile ||
            request == null || !request.matches(Regex("^[a-f0-9]{32}$")) ||
            mode !in setOf("seed", "probe", "checkpoint", "exercise", "owner-change", "cleanup")
        ) {
            finish()
            return
        }
        // Match the real adapter's one endpoint and serial command lane per
        // UI process. A read probe must not register the owner again and
        // schedule extra recovery work on each observation.
        commandExecutor.execute {
            val receipt = JSONObject().put("request", request).put("stage", "route")
            try {
                execute(checkNotNull(mode), receipt)
                receipt.put("ok", true)
            } catch (failure: Exception) {
                // Fixed classifications only; never expose an exception
                // message, stack trace, session, or candidate identifier.
                receipt.put("error", when (failure) {
                    is DetectorNativeUnavailableException ->
                        if (failure.ownerSessionStale) "OWNER_SESSION_STALE" else "NATIVE_UNAVAILABLE"
                    is DetectorBulkUnavailableException -> "BULK_" + failure.failure.name
                    is CandidatePayloadUnavailableException -> "PAYLOAD_UNAVAILABLE"
                    is CandidateNotFoundException -> "CANDIDATE_NOT_FOUND"
                    is IllegalArgumentException -> "ARGUMENT_INVALID"
                    is IllegalStateException -> "CHECK_FAILED"
                    else -> "UNEXPECTED"
                })
                receipt.put("ok", false)
            }
            try {
                val file = AtomicFile(File(filesDir, RECEIPT))
                val output = file.startWrite()
                try {
                    output.write(receipt.toString().toByteArray(Charsets.UTF_8))
                    file.finishWrite(output)
                } catch (_: Exception) {
                    file.failWrite(output)
                }
            } finally {
                runOnUiThread { finish() }
            }
        }
    }

    private fun execute(mode: String, receipt: JSONObject) {
        val app = applicationContext
        val ownerProcess = PaymentDetectorStorageOwner.productionProcessName(app)
        val qualified = ownerProcess != packageName
        val native = nativeEndpoint ?: PaymentDetectionNativeRoute.endpoint(app).also {
            nativeEndpoint = it
        }
        val maintenance = PaymentDetectorMaintenanceRoute.endpoint(app)
        check((native is PaymentDetectionNativeIpcClient) == qualified)
        check((maintenance is PaymentDetectorMaintenanceIpcClient) == qualified)
        val pm = packageManager
        listOf(AuraNotificationListenerService::class.java, AuraNotificationListenerServiceV2::class.java).forEach {
            check(pm.getServiceInfo(ComponentName(app, it), android.content.pm.PackageManager.MATCH_DISABLED_COMPONENTS).processName == ownerProcess)
        }
        check(pm.getReceiverInfo(ComponentName(app, PaymentCandidateActionReceiver::class.java), 0).processName == ownerProcess)
        val scheduler = pm.getReceiverInfo(ComponentName(app, PaymentDetectorScheduleSignalReceiver::class.java), 0)
        check(!scheduler.exported && scheduler.processName == packageName)
        if (qualified) {
            val provider = checkNotNull(pm.resolveContentProvider(PaymentDetectorStorageOwner.productionAuthority(app), 0))
            check(!provider.exported && !provider.grantUriPermissions && provider.processName == ownerProcess)
            check(runCatching { PaymentDetectionPrivacyStore(app) }.exceptionOrNull() is WrongPaymentDetectorStorageProcessException)
        }
        val prefs = getSharedPreferences("aura_topology_qualification", MODE_PRIVATE)
        receipt.put("qualified", qualified)
        receipt.put("uiPid", Process.myPid())
        receipt.put("stage", mode)
        when (mode) {
            "seed" -> {
                check(!qualified)
                native.initialize()
                registered = false
                native.purge(NativePurgeReason.LOCAL_RESET)
                registerFixtureOwner(native)
                native.updateSettings(true, setOf(SOURCE))
                check(prefs.edit().clear().commit())
            }
            "cleanup" -> {
                registered = false
                native.purge(NativePurgeReason.LOCAL_RESET)
                check(prefs.edit().clear().commit())
                return
            }
            "owner-change" -> {
                check(qualified)
                receipt.put("stage", "owner-register")
                registerFixtureOwner(native)
                receipt.put("stage", "owner-before-list")
                check(native.listCandidates().isNotEmpty())
                receipt.put("stage", "owner-stale-register")
                val stale = PaymentDetectionNativeRoute.endpoint(app)
                stale.registerOwner(OWNER)
                registered = false
                receipt.put("stage", "owner-switch")
                native.registerOwner(OTHER_OWNER)
                receipt.put("stage", "owner-after-list")
                check(native.listCandidates().isEmpty())
                check(!native.getSettings().requestedEnabled)
                receipt.put("stage", "owner-stale-update")
                val rejectedUpdate = runCatching { stale.updateSettings(true, setOf(SOURCE)) }.exceptionOrNull()
                check(rejectedUpdate is DetectorNativeUnavailableException && rejectedUpdate.ownerSessionStale)
                receipt.put("stage", "owner-stale-purge")
                val rejectedPurge = runCatching { stale.purge(NativePurgeReason.LOGOUT) }.exceptionOrNull()
                check(rejectedPurge is DetectorNativeUnavailableException && rejectedPurge.ownerSessionStale)
                check(!native.getSettings().requestedEnabled)
                receipt.put("stage", "owner-logout")
                native.purge(NativePurgeReason.LOGOUT)
                receipt.put("stage", "owner-scheduling")
                check(maintenance.recoveryScheduling() == RecoverySchedulingDecision.DISABLE)
                receipt.put("ownerIsolation", true)
                return
            }
            else -> {
                receipt.put("stage", "register")
                registerFixtureOwner(native)
            }
        }

        receipt.put("stage", "settings")
        val settings = native.getSettings()
        check(settings.requestedEnabled && settings.selectedPackages == setOf(SOURCE))
        receipt.put("stage", "candidates")
        val before = native.listCandidates()
        if (mode == "checkpoint") {
            val candidate = before.single()
            check(candidate.sourceAppId == "aura-synthetic-source")
            check(candidate.payload.amountMinorUnits == 1234L)
            check(prefs.edit().putString("fixture", candidate.id).commit())
        }
        val candidates = if (mode == "exercise") {
            check(qualified)
            receipt.put("stage", "maintenance")
            native.initialize()
            check(maintenance.recoveryScheduling() == RecoverySchedulingDecision.ENABLE)
            check(maintenance.cleanupCandidates() == CandidateCleanupOutcome.COMPLETED)
            receipt.put("stage", "acceptance")
            val id = before.single().id
            exerciseAcceptance(native, id)
            receipt.put("stage", "get-candidate")
            val individual = native.getCandidate(id)
            check(individual.id == id && individual.payload.amountMinorUnits == 1234L)
            receipt.put("stage", "candidates-after-acceptance")
            native.listCandidates().also { check(it.single().id == id) }
        } else {
            before
        }
        receipt.put("stage", "fixture")
        val expected = prefs.getString("fixture", null)
        val fixture = candidates.singleOrNull()
        receipt.put("stage", "diagnostics")
        val diag = native.diagnostics()
        receipt.put("stage", "access")
        val access = native.accessSnapshot()
        receipt.put("stage", "receipt")
        receipt.put("pending", candidates.size)
        receipt.put("sameFixture", expected != null && fixture?.id == expected &&
            fixture.payload.amountMinorUnits == 1234L && fixture.sourceAppId == "aura-synthetic-source")
        receipt.put("enabled", settings.requestedEnabled)
        receipt.put("connected", access.listenerConnected)
        receipt.put("approved", access.androidFrameworkV2Approved == true)
        receipt.put("selectedCallbacks", diag.selectedCallbacks)
        receipt.put("exact", diag.exactMatches)
        receipt.put("persisted", diag.createdCandidates + diag.updatedCandidates)
        receipt.put("legacyConnections", diag.legacyListenerConnections)
    }

    private fun registerFixtureOwner(native: PaymentDetectionNativeEndpoint) {
        if (registered) return
        // Explicit first registration in a new UI process. The same client
        // retains the durable owner session when only the detector dies.
        native.registerOwner(OWNER)
        registered = true
    }

    private fun exerciseAcceptance(native: PaymentDetectionNativeEndpoint, id: String) {
        val invalidated = CountDownLatch(1)
        PaymentCandidateInvalidation.subscribe(applicationContext) {
            invalidated.countDown()
        }.use {
            val reservation = native.beginAcceptance(id)
            check(reservation.candidate.id == id)
            val result = native.recoverAcceptance(emptySet())
            check(result.completedCandidateIds.isEmpty() && result.returnedToPendingCandidateIds == setOf(id))
            check(invalidated.await(5, TimeUnit.SECONDS))
        }
    }

    companion object {
        private val commandExecutor = Executors.newSingleThreadExecutor()
        // Accessed only by the serial qualification command lane.
        private var nativeEndpoint: PaymentDetectionNativeEndpoint? = null
        private var registered = false
        private const val OWNER = "aura-topology-qualification-owner"
        private const val OTHER_OWNER = "aura-topology-qualification-other"
        private const val SOURCE = "com.staituned.aura.syntheticnotifications"
        private const val RECEIPT = "aura_detector_topology_qualification.json"
        private const val HOST_OPT_IN = "aura_detector_topology_host_opt_in"
    }
}
