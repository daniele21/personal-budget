package com.staituned.aura.testsource;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Bundle;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Controlled, static and synthetic M4 fixture. This APK is test tooling and
 * must never be included in an Aura distribution artifact.
 */
public final class SyntheticNotificationActivity extends Activity {
    private static final String CHANNEL_ID = "aura-synthetic-payment-source";
    private static final int NOTIFICATION_ID = 43001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(
            new NotificationChannel(
                CHANNEL_ID,
                "Synthetic payment source",
                NotificationManager.IMPORTANCE_DEFAULT
            )
        );
        // The REVIEW variant exercises the real listener-to-alert path, not
        // just the notifier in isolation. Synthetic data never leaves tests.
        boolean review = getIntent().getBooleanExtra("aura_test_review", false);
        String request = getIntent().getStringExtra("recovery_request");
        if (request != null && request.matches("[0-9a-f]{32}")) {
            if (!manager.areNotificationsEnabled()
                || manager.getNotificationChannel(CHANNEL_ID).getImportance() == NotificationManager.IMPORTANCE_NONE) {
                throw new IllegalStateException("Synthetic notification delivery is disabled.");
            }
        }
        manager.notify(
            NOTIFICATION_ID,
            new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Pagamento effettuato")
                .setContentText(
                    review
                        ? "Pagamento di 12,34 € via Wallet simulato"
                        : "12,34 € presso Negozio di prova · Wallet simulato"
                )
                .build()
        );
        // Only the synthetic publisher can acknowledge a submission. This
        // prevents a negative (revocation) test passing if the source never ran.
        if (request != null && request.matches("[0-9a-f]{32}")) {
            writeRecoveryReceipt(request);
        }
        finish();
    }

    private void writeRecoveryReceipt(String request) {
        AtomicFile receipt = new AtomicFile(new File(getFilesDir(), "aura_recovery_receipt.txt"));
        FileOutputStream stream = null;
        try {
            stream = receipt.startWrite();
            stream.write((request + ":OK\n").getBytes(StandardCharsets.UTF_8));
            receipt.finishWrite(stream);
        } catch (IOException error) {
            if (stream != null) receipt.failWrite(stream);
            throw new IllegalStateException("Synthetic receipt write failed.", error);
        }
    }
}
