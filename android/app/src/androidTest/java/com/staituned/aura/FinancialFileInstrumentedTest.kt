package com.staituned.aura

import android.os.Bundle
import android.os.Parcel
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException

@RunWith(AndroidJUnit4::class)
class FinancialFileInstrumentedTest {
    @Test
    fun largeExportPayloadIsRemovedBeforeActivityStateSerialization() {
        val bytes = ByteArray(1024 * 1024) { (it % 251).toByte() }
        val options = JSObject().apply {
            put("filename", "Aura_2025-01-06_2026-12-31.xlsx")
            put("mimeType", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
        assertArrayEquals(bytes, takeFinancialExportBytes(options))
        assertFalse(options.has("base64"))
        // Capacitor 8 serializes the call JSON both into the plugin Bundle and
        // the enclosing Bridge state. Even both copies must remain tiny.
        val parcel = Parcel.obtain()
        try {
            val state = Bundle().apply {
                putString("options", options.toString())
                putBundle("plugin", Bundle().apply { putString("_json", options.toString()) })
            }
            parcel.writeBundle(state)
            assertTrue(parcel.dataSize() < 4096)
        } finally {
            parcel.recycle()
        }
    }

    @Test
    fun emptyOrInvalidPayloadIsRejectedAndNotRetained() {
        for (encoded in listOf("", "!", Base64.encodeToString(ByteArray(8 * 1024 * 1024 + 1), Base64.NO_WRAP))) {
            val options = JSObject().put("base64", encoded)
            assertThrows(IllegalArgumentException::class.java) { takeFinancialExportBytes(options) }
            assertFalse(options.has("base64"))
        }
    }

    @Test
    fun contentProviderWriteTruncatesAndVerifiesBothFormats() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        for ((extension, bytes) in listOf(
            "csv" to "Title,Amount\r\nGroceries,42\r\n".toByteArray(),
            "xlsx" to ByteArray(128 * 1024) { (it % 251).toByte() },
        )) {
            val file = File.createTempFile("financial-export-", ".$extension", context.cacheDir)
            try {
                file.writeBytes(ByteArray(bytes.size + 100))
                val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
                writeVerifiedFinancialExport(context.contentResolver, uri, bytes)
                assertArrayEquals(bytes, file.readBytes())
            } finally {
                file.delete()
            }
        }
    }

    @Test
    fun readBackRejectsEmptyTruncatedCorruptAndTrailingData() {
        val expected = byteArrayOf(1, 2, 3)
        for (actual in listOf(byteArrayOf(), byteArrayOf(1, 2), byteArrayOf(1, 9, 3), byteArrayOf(1, 2, 3, 4))) {
            assertThrows(IOException::class.java) {
                ByteArrayInputStream(actual).use { verifyFinancialExport(it, expected) }
            }
        }
        ByteArrayInputStream(expected).use { verifyFinancialExport(it, expected) }
    }
}
