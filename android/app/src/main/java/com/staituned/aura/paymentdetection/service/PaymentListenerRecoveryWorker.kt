package com.staituned.aura.paymentdetection.service

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class PaymentListenerRecoveryWorker(
    appContext: Context,
    workerParameters: WorkerParameters,
) : Worker(appContext, workerParameters) {
    override fun doWork(): Result =
        when (
            PaymentDetectorMaintenanceRoute.endpoint(applicationContext).recoverListener()
        ) {
            PaymentListenerRecoveryResult.FAILED,
            PaymentListenerRecoveryResult.SETTINGS_FAILURE -> Result.retry()
            else -> Result.success()
        }
}

/**
 * Failure to read current settings is not equivalent to opting out.
 * Existing worker instances must survive a transient storage failure;
 * the worker itself still enforces owner/opt-in before processing data.
 */
internal enum class RecoverySchedulingDecision {
    ENABLE,
    DISABLE,
    PRESERVE_EXISTING,
}

internal fun recoverySchedulingDecision(enabled: Boolean?): RecoverySchedulingDecision =
    when (enabled) {
        true -> RecoverySchedulingDecision.ENABLE
        false -> RecoverySchedulingDecision.DISABLE
        null -> RecoverySchedulingDecision.PRESERVE_EXISTING
    }

object PaymentListenerRecoveryScheduler {
    private const val PERIODIC_WORK =
        "aura-payment-listener-recovery-periodic-v2"
    private const val IMMEDIATE_WORK =
        "aura-payment-listener-recovery-immediate-v2"
    private const val LEGACY_PERIODIC_WORK =
        "aura-payment-listener-recovery-periodic-v1"
    private const val LEGACY_IMMEDIATE_WORK =
        "aura-payment-listener-recovery-immediate-v1"

    private val reconciler = RecoveryScheduleReconciler(
        Executors.newSingleThreadExecutor { work ->
            Thread(work, "aura-recovery-scheduler").apply { isDaemon = true }
        },
    )

    @JvmStatic
    fun sync(context: Context) = requestSync(context, replaceImmediate = false)

    /** Remote repair is a hint: check current opt-in before scheduling work. */
    internal fun syncForRepair(context: Context) = requestSync(context, replaceImmediate = true)

    private fun requestSync(context: Context, replaceImmediate: Boolean) {
        val appContext = context.applicationContext
        PaymentDetectorSchedulerOwner.requireDefaultProcess(appContext)
        reconciler.request(
            read = { PaymentDetectorMaintenanceRoute.endpoint(appContext).recoveryScheduling() },
            apply = { decision ->
                when (decision) {
                    RecoverySchedulingDecision.PRESERVE_EXISTING -> Unit
                    RecoverySchedulingDecision.DISABLE -> {
                        cancelLegacy(appContext)
                        cancelCurrent(appContext)
                    }
                    RecoverySchedulingDecision.ENABLE -> {
                        cancelLegacy(appContext)
                        schedule(appContext)
                        // Do not cancel a pending recovery on each getStatus().
                        enqueueImmediate(
                            appContext,
                            if (replaceImmediate) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP,
                        )
                    }
                }
            },
        )
    }

    @JvmStatic
    fun schedule(context: Context) {
        PaymentDetectorSchedulerOwner.requireDefaultProcess(context)
        val work = PeriodicWorkRequestBuilder<PaymentListenerRecoveryWorker>(
            15,
            TimeUnit.MINUTES,
        ).build()
        WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
            PERIODIC_WORK,
            ExistingPeriodicWorkPolicy.KEEP,
            work,
        )
    }

    /** Explicit user repair can supersede a pending recovery. */
    @JvmStatic
    fun runSoon(context: Context) {
        PaymentDetectorSchedulerOwner.requireDefaultProcess(context)
        reconciler.runSerialized {
            enqueueImmediate(context, ExistingWorkPolicy.REPLACE)
        }
    }

    private fun enqueueImmediate(context: Context, policy: ExistingWorkPolicy) {
        val work = OneTimeWorkRequestBuilder<PaymentListenerRecoveryWorker>().build()
        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
            IMMEDIATE_WORK,
            policy,
            work,
        )
    }

    @JvmStatic
    fun cancel(context: Context) {
        PaymentDetectorSchedulerOwner.requireDefaultProcess(context)
        reconciler.invalidateAndRun { cancelCurrent(context) }
    }

    private fun cancelCurrent(context: Context) {
        WorkManager.getInstance(context.applicationContext).apply {
            cancelUniqueWork(PERIODIC_WORK)
            cancelUniqueWork(IMMEDIATE_WORK)
        }
    }

    private fun cancelLegacy(context: Context) {
        WorkManager.getInstance(context.applicationContext).apply {
            cancelUniqueWork(LEGACY_PERIODIC_WORK)
            cancelUniqueWork(LEGACY_IMMEDIATE_WORK)
        }
    }
}
