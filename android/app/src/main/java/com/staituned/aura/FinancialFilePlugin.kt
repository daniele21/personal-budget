package com.staituned.aura

import android.app.Activity
import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

private const val MAX_BYTES = 8 * 1024 * 1024
private const val MAX_BASE64 = ((MAX_BYTES + 2) / 3) * 4

// Capacitor 8 persists PluginCall.data in the Activity's saved-state Bundle.
// Remove the payload before launching any external Activity. Never persist
// financial contents in a Bundle or send them through the activity-result IPC.
internal fun takeFinancialExportBytes(options: JSObject): ByteArray {
    val encoded = options.remove("base64") as? String
        ?: throw IllegalArgumentException("Missing export payload")
    require(encoded.isNotEmpty() && encoded.length <= MAX_BASE64)
    val bytes = Base64.decode(encoded, Base64.NO_WRAP)
    require(bytes.isNotEmpty() && bytes.size <= MAX_BYTES)
    return bytes
}

// Verify the actual provider contents after closing the output stream. Bound
// the read by the expected payload and one extra byte; do not allocate a copy.
internal fun verifyFinancialExport(input: InputStream, expected: ByteArray) {
    val buffer = ByteArray(8192)
    var offset = 0
    while (offset < expected.size) {
        val count = input.read(buffer, 0, minOf(buffer.size, expected.size - offset))
        if (count <= 0) throw IOException("Incomplete export")
        for (index in 0 until count) {
            if (buffer[index] != expected[offset + index]) throw IOException("Export content mismatch")
        }
        offset += count
    }
    if (input.read() != -1) throw IOException("Unexpected trailing export data")
}

internal fun writeVerifiedFinancialExport(resolver: ContentResolver, uri: Uri, bytes: ByteArray) {
    require(uri.scheme == "content" && bytes.isNotEmpty() && bytes.size <= MAX_BYTES)
    val output = resolver.openOutputStream(uri, "wt") ?: throw IOException("No output stream")
    output.use { it.write(bytes) }
    val input = resolver.openInputStream(uri) ?: throw IOException("No verification stream")
    input.use { verifyFinancialExport(it, bytes) }
}

/** User-selected document export only. No broad storage permission or app-owned copy. */
@CapacitorPlugin(name = "FinancialFile")
class FinancialFilePlugin : Plugin() {
    private val busy = AtomicBoolean(false)

    private data class PendingExport(val callbackId: String, val bytes: ByteArray)

    @Volatile
    private var pending: PendingExport? = null

    @PluginMethod
    fun save(call: PluginCall) {
        val filename = call.getString("filename") ?: ""
        val mime = call.getString("mimeType") ?: ""
        val expectedMime = when {
            filename.endsWith(".xlsx") -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            filename.endsWith(".csv") -> "text/csv"
            else -> ""
        }
        if (!filename.matches(Regex("Aura_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}-[0-9]{2}-[0-9]{2}\\.(xlsx|csv)"))
            || mime != expectedMime
        ) {
            call.reject("Invalid financial export.")
            return
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("A file export is already in progress.")
            return
        }
        val bytes = try {
            takeFinancialExportBytes(call.data)
        } catch (_: IllegalArgumentException) {
            busy.set(false)
            call.reject("Invalid or empty financial export.")
            return
        }
        pending = PendingExport(call.callbackId, bytes)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, filename)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        try {
            startActivityForResult(call, intent, "documentSelected")
        } catch (_: Exception) {
            clearPending()
            call.reject("Could not open the file picker.")
        }
    }

    override fun restoreState(state: Bundle) {
        // The restored call has metadata only. Never resurrect financial data
        // after Activity/process loss; wait for its result and fail explicitly.
        busy.set(true)
    }

    @ActivityCallback
    private fun documentSelected(call: PluginCall?, result: ActivityResult) {
        val export = pending
        if (call == null) {
            clearPending()
            return
        }
        if (result.resultCode != Activity.RESULT_OK) {
            clearPending()
            call.resolve(JSObject().put("saved", false))
            return
        }
        val uri = result.data?.data
        if (uri == null || uri.scheme != "content") {
            clearPending()
            call.reject("Invalid document destination.")
            return
        }
        if (export == null || export.callbackId != call.callbackId) {
            clearPending()
            call.reject("Export was interrupted. Try again; the selected document may be incomplete.")
            return
        }
        Thread {
            try {
                writeVerifiedFinancialExport(context.contentResolver, uri, export.bytes)
                call.resolve(JSObject().put("saved", true))
            } catch (_: Exception) {
                // A provider may have allowed replacement of an existing
                // document. Do not delete user-selected documents on failure.
                call.reject("Could not write or verify the selected document. It may be incomplete.")
            } finally {
                clearPending()
            }
        }.start()
    }

    private fun clearPending() {
        pending = null
        busy.set(false)
    }
}
