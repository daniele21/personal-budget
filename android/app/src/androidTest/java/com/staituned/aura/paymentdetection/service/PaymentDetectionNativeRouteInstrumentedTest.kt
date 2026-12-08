package com.staituned.aura.paymentdetection.service

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.staituned.aura.paymentdetection.data.PaymentDetectorStorageOwner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PaymentDetectionNativeRouteInstrumentedTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    @Test
    fun currentProductionEndpointIsLocalOnlyOnWorkerThread() {
        instrumentation.runOnMainSync {
            assertThrows(IllegalStateException::class.java) {
                PaymentDetectionNativeRoute.endpoint(context)
            }
        }
        assertEquals(context.packageName, PaymentDetectorStorageOwner.productionProcessName(context))
        assertEquals("${context.packageName}.payment_detector", PaymentDetectorStorageOwner.productionAuthority(context))
        assertTrue(PaymentDetectionNativeRoute.endpoint(context) is PaymentDetectionNativeController)
    }
}
