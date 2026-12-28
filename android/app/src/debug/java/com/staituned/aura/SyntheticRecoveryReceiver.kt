package com.staituned.aura

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo

/**
 * Debug-only explicit shell test command. Manifest requires android.permission.DUMP.
 * No arbitrary owner, source, payload, package or component is accepted.
 */
class SyntheticRecoveryReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (!isOrderedBroadcast || intent.action != "com.staituned.aura.test.RECOVERY" ||
            context.packageName != "com.staituned.aura.debug" ||
            (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0) return
        val request = intent.getStringExtra("recovery_request")
            ?.takeIf { it.matches(Regex("[0-9a-f]{32}")) } ?: return
        val mode = intent.getStringExtra("mode") ?: return
        if (mode !in setOf("seed", "probe", "cleanup", "isolated-prepare", "isolated-cleanup")) return
        val pending = goAsync()
        val app = context.applicationContext
        Thread({
            try {
                SyntheticRecoveryHarness(app).execute(mode)
                pending.setResult(Activity.RESULT_OK, "$request:OK", null)
            } catch (_: Exception) {
                pending.setResult(Activity.RESULT_CANCELED, "$request:FAILED", null)
            } finally {
                pending.finish()
            }
        }, "aura-synthetic-recovery").start()
    }
}
