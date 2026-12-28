package com.staituned.aura;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.ByteArrayOutputStream;
import java.util.UUID;
import android.security.NetworkSecurityPolicy;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class AuraRuntimeInstrumentedTest {

    @Test
    public void debugBuildUsesIsolatedPackageAndDisablesAndroidBackup() throws Exception {
        Context appContext =
            InstrumentationRegistry.getInstrumentation().getTargetContext();

        assertEquals("com.staituned.aura.debug", appContext.getPackageName());
        ApplicationInfo applicationInfo = appContext.getPackageManager()
            .getApplicationInfo(appContext.getPackageName(), 0);
        assertEquals("Debug and release inherit the Android 9 compatibility floor.", 28, applicationInfo.minSdkVersion);
        assertFalse(
            "Android Auto Backup must remain disabled.",
            (applicationInfo.flags & ApplicationInfo.FLAG_ALLOW_BACKUP) != 0
        );
    }

    @Test
    public void allowlistedDebugDeepLinkResolvesOnlyInsideAura() {
        Context appContext =
            InstrumentationRegistry.getInstrumentation().getTargetContext();
        Intent intent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("com.staituned.aura.debug://open/data")
        );
        intent.setPackage(appContext.getPackageName());

        ResolveInfo resolved = appContext.getPackageManager().resolveActivity(intent, 0);

        assertNotNull("Aura debug deep link must resolve.", resolved);
        assertEquals(
            MainActivity.class.getName(),
            resolved.activityInfo.name
        );
        assertEquals(
            appContext.getPackageName(),
            resolved.activityInfo.packageName
        );
    }

    @Test
    public void repeatedOrderedShellProbesAcknowledgeFreshRequests() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String previous = null;
        for (int i = 0; i < 3; i++) {
            String request = UUID.randomUUID().toString().replace("-", "");
            String result = shellProbe(app.getPackageName(), request, "probe");
            assertTrue(result.contains("Broadcast completed: result=-1, data=\"" + request + ":OK\""));
            if (previous != null) assertFalse(result.contains(previous + ":OK"));
            previous = request;
        }
        String invalidRequest = UUID.randomUUID().toString().replace("-", "");
        assertFalse(shellProbe(app.getPackageName(), invalidRequest, "unknown").contains(invalidRequest + ":OK"));
    }

    private String shellProbe(String packageName, String request, String mode) throws Exception {
        String command = "am broadcast -f 0x20 --receiver-foreground -a com.staituned.aura.test.RECOVERY -n "
            + packageName + "/com.staituned.aura.SyntheticRecoveryReceiver --es recovery_request "
            + request + " --es mode " + mode;
        ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation()
            .getUiAutomation().executeShellCommand(command);
        try (ParcelFileDescriptor.AutoCloseInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(descriptor);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            for (int n; (n = in.read(buffer)) != -1;) output.write(buffer, 0, n);
            return output.toString("UTF-8");
        }
    }

    @Test
    public void runtimeDisablesCleartextAndExportsNoProductBackgroundComponents()
        throws Exception {
        Context appContext =
            InstrumentationRegistry.getInstrumentation().getTargetContext();

        assertFalse(
            "Cleartext traffic must remain disabled.",
            NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted()
        );

        int flags = android.content.pm.PackageManager.GET_SERVICES
            | android.content.pm.PackageManager.GET_RECEIVERS
            | android.content.pm.PackageManager.GET_PROVIDERS
            | android.content.pm.PackageManager.MATCH_DISABLED_COMPONENTS;
        PackageInfo packageInfo;
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            packageInfo = appContext.getPackageManager().getPackageInfo(
                appContext.getPackageName(),
                android.content.pm.PackageManager.PackageInfoFlags.of(flags)
            );
        } else {
            packageInfo = appContext.getPackageManager().getPackageInfo(
                appContext.getPackageName(), flags
            );
        }

        assertNotNull(packageInfo.services);
        android.content.pm.ServiceInfo[] auraServices =
            java.util.Arrays.stream(packageInfo.services)
                .filter(service -> service.name.startsWith("com.staituned.aura."))
                .toArray(android.content.pm.ServiceInfo[]::new);
        java.util.Set<String> serviceNames =
            java.util.Arrays.stream(auraServices)
                .map(service -> service.name)
                .collect(java.util.stream.Collectors.toSet());
        assertEquals(
            "Debug may contain only the two product listeners and the isolated synthetic probe.",
            new java.util.HashSet<>(java.util.Arrays.asList(
                "com.staituned.aura.paymentdetection.listener.AuraNotificationListenerService",
                "com.staituned.aura.paymentdetection.listener.AuraNotificationListenerServiceV2",
                "com.staituned.aura.paymentdetection.ipc.PaymentDetectorIsolatedListenerProbe"
            )),
            serviceNames
        );
        assertEquals(3, auraServices.length);
        for (android.content.pm.ServiceInfo service : auraServices) {
            assertFalse(
                "System-bound payment listeners must not be exported.",
                service.exported
            );
            assertEquals(
                "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
                service.permission
            );
            String expectedProcess = service.name.endsWith(".PaymentDetectorIsolatedListenerProbe")
                ? appContext.getPackageName() + ":payment_detector_ipc_probe"
                : appContext.getPackageName();
            assertEquals("Unexpected listener process.", expectedProcess, service.processName);
        }
        android.content.pm.ActivityInfo[] exportedAuraReceivers =
            java.util.Arrays.stream(packageInfo.receivers)
                .filter(receiver -> receiver.name.startsWith("com.staituned.aura.") && receiver.exported)
                .toArray(android.content.pm.ActivityInfo[]::new);
        assertEquals("Only the debug shell recovery receiver may be exported.", 1, exportedAuraReceivers.length);
        assertEquals("com.staituned.aura.SyntheticRecoveryReceiver", exportedAuraReceivers[0].name);
        assertEquals("android.permission.DUMP", exportedAuraReceivers[0].permission);
        assertEquals(appContext.getPackageName(), exportedAuraReceivers[0].processName);
        assertFalse(
            "The Aura FileProvider must remain non-exported.",
            packageInfo.providers != null
                && java.util.Arrays.stream(packageInfo.providers)
                    .anyMatch(provider ->
                        provider.name.contains("FileProvider")
                            && provider.exported
                    )
        );
    }
}
