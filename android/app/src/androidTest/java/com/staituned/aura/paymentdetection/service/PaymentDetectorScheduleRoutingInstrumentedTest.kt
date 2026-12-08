package com.staituned.aura.paymentdetection.service

import android.app.Application
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectorScheduleRoutingInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun currentProductionRouteRemainsLocalAndReceiverIsPrivateInDefaultProcess() {
        assertEquals(context.packageName, Application.getProcessName())
        assertEquals(context.packageName, PaymentDetectorStorageOwner.productionProcessName(context))
        assertTrue(PaymentDetectorMaintenanceRoute.endpoint(context) is PaymentDetectorMaintenanceCommands)
        val info = context.packageManager.getReceiverInfo(
            ComponentName(context, PaymentDetectorScheduleSignalReceiver::class.java), 0,
        )
        assertFalse(info.exported)
        assertEquals(context.packageName, info.processName)
    }

    @Test
    fun explicitHintsHaveNoDataAndRejectUnexpectedPayloadOrAction() {
        for (hint in PaymentDetectorScheduleSignals.Hint.entries) {
            val intent = PaymentDetectorScheduleSignals.intent(context, hint)
            assertEquals(hint, PaymentDetectorScheduleSignals.decode(context, intent))
            assertNull(intent.extras)
            assertNull(PaymentDetectorScheduleSignals.decode(context, Intent(intent).putExtra("unexpected", true)))
            assertNull(PaymentDetectorScheduleSignals.decode(context, Intent(intent).setData(Uri.parse("aura://unexpected"))))
            assertNull(PaymentDetectorScheduleSignals.decode(context, Intent(intent).setAction("unexpected")))
            assertNull(PaymentDetectorScheduleSignals.decode(context, Intent(intent).setPackage(null)))
        }
    }
}
