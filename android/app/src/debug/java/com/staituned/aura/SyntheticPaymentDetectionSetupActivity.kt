package com.staituned.aura

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle

/** Debug-only manual Wallet simulation. Host recovery uses the ordered receiver. */
class SyntheticPaymentDetectionSetupActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val harness = SyntheticRecoveryHarness(applicationContext)
        try {
            when (val mode = intent.getStringExtra("mode")) {
                "isolated-prepare", "isolated-cleanup",
                SyntheticRecoveryHarness.MODE_CLEANUP, SyntheticRecoveryHarness.MODE_PROBE ->
                    harness.execute(checkNotNull(mode))
                "post" -> postSyntheticNotification()
                else -> {
                    harness.execute("seed")
                    postSyntheticNotification()
                }
            }
        } finally {
            finish()
        }
    }

    private fun postSyntheticNotification() {
        startActivity(Intent().setComponent(ComponentName(
            SyntheticRecoveryHarness.SYNTHETIC_PACKAGE,
            "com.staituned.aura.testsource.SyntheticNotificationActivity",
        )))
    }
}
