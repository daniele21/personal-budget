package com.staituned.aura.paymentdetection.ipc

import android.content.ContentProviderClient
import android.content.Context
import android.os.Looper

/** Shared identity check for private remote detector clients. */
internal class PrivateDetectorConnection(
    context: Context,
    private val authority: String,
    private val detectorProcess: String,
    private val bounded: BoundedDetectorCall,
) {
    private val app = context.applicationContext

    fun <T> call(operation: (ContentProviderClient) -> T?): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) return null
        return bounded.execute {
            val provider = app.packageManager.resolveContentProvider(authority, 0)
                ?: return@execute null
            if (provider.packageName != app.packageName ||
                provider.applicationInfo.uid != app.applicationInfo.uid ||
                provider.exported || provider.grantUriPermissions ||
                provider.processName != detectorProcess || detectorProcess == app.packageName
            ) return@execute null

            app.contentResolver.acquireUnstableContentProviderClient(authority)?.use(operation)
        }
    }
}
