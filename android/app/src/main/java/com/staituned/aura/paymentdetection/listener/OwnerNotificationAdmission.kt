package com.staituned.aura.paymentdetection.listener

import com.staituned.aura.paymentdetection.data.NotificationOwnerStamp
import com.staituned.aura.paymentdetection.data.PaymentDetectionPrivacyStore
import com.staituned.aura.paymentdetection.data.PaymentDetectionSettingsStore
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageSerial

/** The callback captures only owner/selection metadata; the worker owns extras. */
internal fun ownerNotificationAdmission(
    privacyStore: PaymentDetectionPrivacyStore,
    settingsStore: PaymentDetectionSettingsStore,
    ownerStamp: NotificationOwnerStamp,
    admissionWindow: Long,
    packageName: String,
    shouldProcess: () -> Boolean = { true },
): PaymentNotificationAdmission = PaymentNotificationAdmission { process ->
    // Keep extraction, persistence and alert publication inside the owner
    // exclusion. Never take this lock on the listener's callback path.
    PaymentDetectorStorageSerial.run {
        if (privacyStore.notificationOwnerStamp() == ownerStamp &&
            settingsStore.notificationAdmissionWindow(packageName) == admissionWindow &&
            settingsStore.isProcessingAllowed(packageName) &&
            shouldProcess()
        ) process()
    }
}
