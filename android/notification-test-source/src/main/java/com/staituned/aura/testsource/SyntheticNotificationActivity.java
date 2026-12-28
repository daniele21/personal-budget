package com.staituned.aura.testsource;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Bundle;
import android.os.SystemClock;

/** Fixed synthetic fixture; the source APK has only a debug variant. */
public final class SyntheticNotificationActivity extends Activity {
    private static final String CHANNEL_ID = "aura-synthetic-payment-source";
    private static final int NOTIFICATION_ID = 43001;
    private static final String REQUEST_MARKER = "aura.synthetic.recovery_request";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        postNotification(this, getIntent().getBooleanExtra("aura_test_review", false), null);
        finish();
    }

    // Shared publisher; the host receiver requires evidence of actual posting.
    static void postNotification(Context context, boolean review, String request) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(
            new NotificationChannel(
                CHANNEL_ID,
                "Synthetic payment source",
                NotificationManager.IMPORTANCE_DEFAULT
            )
        );
        if (request != null && (!manager.areNotificationsEnabled()
            || manager.getNotificationChannel(CHANNEL_ID).getImportance() == NotificationManager.IMPORTANCE_NONE)) {
            throw new IllegalStateException("Synthetic notification delivery is disabled.");
        }
        Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Pagamento effettuato")
                .setContentText(
                    review
                        ? "Pagamento di 12,34 € via Wallet simulato"
                        : "12,34 € presso Negozio di prova · Wallet simulato"
                );
        if (request != null) {
            Bundle marker = new Bundle();
            marker.putString(REQUEST_MARKER, request);
            builder.addExtras(marker);
        }
        manager.notify(NOTIFICATION_ID, builder.build());
        if (request != null) {
            // Posting is asynchronous in NotificationManager. Wait off the main
            // thread for this exact submission, not a prior active notification
            // sharing the same stable ID. The marker is synthetic and the
            // product envelope only reads title/text/bigText.
            long deadline = SystemClock.elapsedRealtime() + 3000;
            do {
                if (java.util.Arrays.stream(manager.getActiveNotifications())
                    .anyMatch(notification -> notification.getId() == NOTIFICATION_ID
                        && CHANNEL_ID.equals(notification.getNotification().getChannelId())
                        && request.equals(notification.getNotification().extras.getString(REQUEST_MARKER)))) return;
                SystemClock.sleep(50);
            } while (SystemClock.elapsedRealtime() < deadline);
            throw new IllegalStateException("Fresh synthetic notification is not active.");
        }
    }
}
