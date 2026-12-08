package com.staituned.aura.paymentdetection.service

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.ArrayDeque
import java.util.concurrent.Executor

class RecoveryScheduleReconcilerTest {
    private class ManualExecutor : Executor {
        private val tasks = ArrayDeque<Runnable>()
        val queued: Int get() = tasks.size
        override fun execute(command: Runnable) { tasks.addLast(command) }
        fun drain() { while (tasks.isNotEmpty()) tasks.removeFirst().run() }
    }

    @Test
    fun burstCoalescesAndReadsOnlyLatestRequestOffCaller() {
        val executor = ManualExecutor()
        val reconciler = RecoveryScheduleReconciler(executor)
        val results = mutableListOf<RecoverySchedulingDecision>()
        var reads = 0
        repeat(100) {
            reconciler.request(
                read = {
                    reads++
                    if (it == 99) RecoverySchedulingDecision.DISABLE else RecoverySchedulingDecision.ENABLE
                },
                apply = { results.add(it) },
            )
        }
        assertEquals(0, reads)
        assertEquals(1, executor.queued)
        executor.drain()
        assertEquals(1, reads)
        assertEquals(listOf(RecoverySchedulingDecision.DISABLE), results)
    }

    @Test
    fun logoutInvalidatesInFlightEnableAndQueuedReads() {
        val executor = ManualExecutor()
        val reconciler = RecoveryScheduleReconciler(executor)
        val actions = mutableListOf<String>()
        reconciler.request(
            read = {
                reconciler.request(
                    read = { error("Queued read must be discarded") },
                    apply = { actions.add("unexpected") },
                )
                reconciler.invalidateAndRun { actions.add("cancel") }
                RecoverySchedulingDecision.ENABLE
            },
            apply = { actions.add(it.name) },
        )
        executor.drain()
        assertEquals(listOf("cancel"), actions)
        reconciler.request(
            read = { RecoverySchedulingDecision.DISABLE },
            apply = { actions.add(it.name) },
        )
        executor.drain()
        assertEquals(listOf("cancel", "DISABLE"), actions)
    }

    @Test
    fun newerSyncInvalidatesEarlierReadAndFailurePreservesSchedule() {
        val executor = ManualExecutor()
        val reconciler = RecoveryScheduleReconciler(executor)
        val results = mutableListOf<RecoverySchedulingDecision>()
        reconciler.request(
            read = {
                reconciler.request(
                    read = { throw IllegalStateException("synthetic transport failure") },
                    apply = { results.add(it) },
                )
                RecoverySchedulingDecision.ENABLE
            },
            apply = { results.add(it) },
        )
        executor.drain()
        assertEquals(listOf(RecoverySchedulingDecision.PRESERVE_EXISTING), results)
    }

    @Test
    fun schedulerFailureDoesNotStrandLane() {
        val executor = ManualExecutor()
        val reconciler = RecoveryScheduleReconciler(executor)
        val results = mutableListOf<RecoverySchedulingDecision>()
        reconciler.request(
            read = { RecoverySchedulingDecision.ENABLE },
            apply = { throw IllegalStateException("synthetic scheduler failure") },
        )
        executor.drain()
        reconciler.request(
            read = { RecoverySchedulingDecision.DISABLE },
            apply = { results.add(it) },
        )
        executor.drain()
        assertEquals(listOf(RecoverySchedulingDecision.DISABLE), results)
    }
}
