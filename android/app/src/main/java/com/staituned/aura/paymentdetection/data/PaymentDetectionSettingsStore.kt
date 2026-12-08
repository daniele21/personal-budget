package com.staituned.aura.paymentdetection.data

import android.content.Context

internal data class PaymentDetectionSettings(
    val requestedEnabled: Boolean,
    val selectedPackages: Set<String>,
)

internal class PaymentDetectionSettingsStore(
    context: Context,
    private val privacyStore: PaymentDetectionPrivacyStore =
        PaymentDetectionPrivacyStore(context),
    namespace: String = PaymentDetectorStorageOwner.PRODUCTION_NAMESPACE,
    private val now: () -> Long = System::currentTimeMillis,
) {
    init {
        PaymentDetectorStorageOwner.requireNamespace(context, namespace)
    }

    private val applicationContext = context.applicationContext
    private val preferencesName = "aura_${namespace}_settings"

    // A native controller can outlive an owner purge. Do not retain the old
    // SharedPreferences instance after deleteSharedPreferences removes it.
    private val preferences
        get() = applicationContext.getSharedPreferences(preferencesName, Context.MODE_PRIVATE)

    @Synchronized
    fun getSettings(): PaymentDetectionSettings {
        privacyStore.requireActiveOwnerHash()
        val preferences = preferences
        return PaymentDetectionSettings(
            requestedEnabled = preferences.getBoolean(REQUESTED_ENABLED, false),
            selectedPackages = preferences.getStringSet(SELECTED_PACKAGES, emptySet())
                ?.toSet()
                ?: emptySet(),
        )
    }

    fun updateSettings(
        requestedEnabled: Boolean,
        selectedPackages: Set<String>,
    ): PaymentDetectionSettings = PaymentDetectorStorageSerial.run {
        privacyStore.requireActiveOwnerHash()
        require(SupportedPaymentAppCatalog.packageNames().containsAll(selectedPackages)) {
            "Unsupported payment source."
        }

        val preferences = preferences
        val wasEnabled = preferences.getBoolean(REQUESTED_ENABLED, false)
        val previousPackages = preferences.getStringSet(SELECTED_PACKAGES, emptySet())
            ?.toSet()
            ?: emptySet()
        val editor = preferences.edit()
            .putBoolean(REQUESTED_ENABLED, requestedEnabled)
            .putStringSet(SELECTED_PACKAGES, selectedPackages)
            .remove(LEGACY_RECOVERY_BASELINE_AT)

        if (!requestedEnabled) {
            editor.remove(RECOVERY_WINDOW_STARTED_AT)
        } else if (
            !wasEnabled ||
            previousPackages != selectedPackages ||
            !preferences.contains(RECOVERY_WINDOW_STARTED_AT)
        ) {
            // Recovery begins at the latest affirmative enable/source-selection
            // boundary. The window does not advance after callbacks: replay is
            // intentionally idempotent through the technical fingerprint so an
            // out-of-order or missed callback cannot move past an older payment.
            editor.putLong(RECOVERY_WINDOW_STARTED_AT, now())
        }

        check(editor.commit()) {
            "Unable to persist payment-detection settings."
        }
        getSettings()
    }

    /**
     * Lower bound for active-notification reconciliation.
     *
     * Existing 1.0.15 installs may have a monotonic legacy watermark. That
     * value is already inside the user's enabled period, so it is safe to use
     * once as the start of the stable V2 recovery window. Older installs with
     * no recovery metadata start at "now" and never retroactively inspect tray
     * content that predates this migration.
     */
    fun recoveryWindowStartedAt(): Long? {
        privacyStore.requireActiveOwnerHash()
        val preferences = preferences
        if (!preferences.getBoolean(REQUESTED_ENABLED, false)) return null

        val existing = preferences.getLong(RECOVERY_WINDOW_STARTED_AT, 0L)
        if (existing > 0L) return existing

        // A callback must never block behind a storage command while that
        // command waits for a listener health probe. Only the legacy write
        // needs exclusion; re-read state after acquiring it, or fail closed.
        return PaymentDetectorStorageSerial.tryRun {
            privacyStore.requireActiveOwnerHash()
            val current = this.preferences
            if (!current.getBoolean(REQUESTED_ENABLED, false)) return@tryRun null
            val persisted = current.getLong(RECOVERY_WINDOW_STARTED_AT, 0L)
            if (persisted > 0L) return@tryRun persisted
            val legacy = current.getLong(LEGACY_RECOVERY_BASELINE_AT, 0L)
            val startedAt = legacy.takeIf { it > 0L }?.coerceAtMost(now()) ?: now()
            check(
                current.edit()
                    .putLong(RECOVERY_WINDOW_STARTED_AT, startedAt)
                    .remove(LEGACY_RECOVERY_BASELINE_AT)
                    .commit(),
            ) {
                "Unable to persist listener recovery window."
            }
            startedAt
        }
    }

    /** Read-only opt-in epoch used by deferred notification admission. */
    internal fun notificationAdmissionWindow(packageName: String): Long? {
        if (!privacyStore.hasActiveOwner() ||
            SupportedPaymentAppCatalog.findByPackageName(packageName) == null
        ) return null
        val state = preferences.all
        if (state[REQUESTED_ENABLED] != true ||
            packageName !in (state[SELECTED_PACKAGES] as? Set<*> ?: emptySet<Any>())
        ) return null
        return (state[RECOVERY_WINDOW_STARTED_AT] as? Long)?.takeIf { it > 0L }
            ?: (state[LEGACY_RECOVERY_BASELINE_AT] as? Long)?.takeIf { it > 0L }
            ?: 0L
    }

    fun isProcessingAllowed(packageName: String): Boolean {
        return try {
            if (!privacyStore.hasActiveOwner()) return false
            if (SupportedPaymentAppCatalog.findByPackageName(packageName) == null) {
                return false
            }
            val settings = getSettings()
            settings.requestedEnabled && packageName in settings.selectedPackages
        } catch (_: RuntimeException) {
            false
        }
    }

    companion object {
        internal const val PREFERENCES_SUFFIX = "_settings"
        private const val REQUESTED_ENABLED = "requested_enabled"
        private const val SELECTED_PACKAGES = "selected_packages"
        private const val RECOVERY_WINDOW_STARTED_AT =
            "listener_recovery_window_started_at_v2"
        private const val LEGACY_RECOVERY_BASELINE_AT =
            "listener_recovery_baseline_at"
    }
}
