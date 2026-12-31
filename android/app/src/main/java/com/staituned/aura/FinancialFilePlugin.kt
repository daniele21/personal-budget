package com.staituned.aura

import android.app.Activity
import android.content.Intent
import android.util.Base64
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.atomic.AtomicBoolean

/** User-selected document export only. No broad storage permission or app-owned copy. */
@CapacitorPlugin(name = "FinancialFile")
class FinancialFilePlugin : Plugin() {
    private val busy = AtomicBoolean(false)

    @PluginMethod
    fun save(call: PluginCall) {
        val filename = call.getString("filename") ?: ""
        val mime = call.getString("mimeType") ?: ""
        val data = call.getString("base64") ?: ""
        val expectedMime = when {
            filename.endsWith(".xlsx") -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            filename.endsWith(".csv") -> "text/csv"
            else -> ""
        }
        if (!filename.matches(Regex("Aura_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}-[0-9]{2}-[0-9]{2}\\.(xlsx|csv)"))
            || mime != expectedMime || data.isEmpty() || data.length > MAX_BASE64
        ) {
            call.reject("Invalid financial export.")
            return
        }
        if (!busy.compareAndSet(false, true)) {
            call.reject("A file export is already in progress.")
            return
        }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, filename)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        try {
            startActivityForResult(call, intent, "documentSelected")
        } catch (_: Exception) {
            busy.set(false)
            call.reject("Could not open the file picker.")
        }
    }

    @ActivityCallback
    private fun documentSelected(call: PluginCall?, result: ActivityResult) {
        if (call == null) {
            busy.set(false)
            return
        }
        if (result.resultCode != Activity.RESULT_OK) {
            busy.set(false)
            call.resolve(JSObject().put("saved", false))
            return
        }
        val uri = result.data?.data
        if (uri == null || uri.scheme != "content") {
            busy.set(false)
            call.reject("Invalid document destination.")
            return
        }
        Thread {
            try {
                val encoded = call.getString("base64") ?: throw IllegalArgumentException()
                if (encoded.length > MAX_BASE64) throw IllegalArgumentException()
                val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                if (bytes.isEmpty() || bytes.size > MAX_BYTES) throw IllegalArgumentException()
                val stream = context.contentResolver.openOutputStream(uri, "wt")
                    ?: throw IllegalStateException()
                stream.use { it.write(bytes) }
                call.resolve(JSObject().put("saved", true))
            } catch (_: Exception) {
                call.reject("Could not write the selected document. It may be incomplete.")
            } finally {
                busy.set(false)
            }
        }.start()
    }

    companion object {
        private const val MAX_BYTES = 8 * 1024 * 1024
        private const val MAX_BASE64 = ((MAX_BYTES + 2) / 3) * 4
    }
}
