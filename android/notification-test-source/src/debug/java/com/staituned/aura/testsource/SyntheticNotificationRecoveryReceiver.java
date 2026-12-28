package com.staituned.aura.testsource;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Debug-only shell entrypoint for fixed synthetic notification posting. */
public final class SyntheticNotificationRecoveryReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!isOrderedBroadcast() || !"com.staituned.aura.test.RECOVERY".equals(intent.getAction())
            || !"post".equals(intent.getStringExtra("mode"))) return;
        String request = intent.getStringExtra("recovery_request");
        if (request == null || !request.matches("[0-9a-f]{32}")) return;
        PendingResult pending = goAsync();
        Context app = context.getApplicationContext();
        new Thread(() -> {
            try {
                SyntheticNotificationActivity.postNotification(app, false, request);
                pending.setResult(Activity.RESULT_OK, request + ":OK", null);
            } catch (RuntimeException error) {
                pending.setResult(Activity.RESULT_CANCELED, request + ":FAILED", null);
            } finally {
                pending.finish();
            }
        }, "aura-synthetic-post").start();
    }
}
