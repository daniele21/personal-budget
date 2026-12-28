package com.staituned.aura

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat

/** Runtime permission was introduced in API 33; the app-wide switch is separate. */
internal object AuraNotificationAccess {
    fun runtimePermissionGranted(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED

    fun canPost(context: Context): Boolean =
        runtimePermissionGranted(context) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()
}
