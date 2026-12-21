package com.android.airlink

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Accessibility-backed silent screenshot helper.
 *
 * Uses documented Android Accessibility APIs once explicitly enabled by the user
 * in Settings -> Accessibility:
 * 1) On Android 11+ (API 30+), captures the display in memory via takeScreenshot(),
 *    producing zero MediaProjection dialogs and writing nothing to phone storage.
 * 2) On Android 9-10 (API 28-29) or as fallback, invokes GLOBAL_ACTION_TAKE_SCREENSHOT,
 *    reads the resulting screenshot, and immediately deletes it from mobile storage & MediaStore.
 */
class AirLinkAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        AirLinkState.addLog("Accessibility Screenshot Helper connected")
        AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(applicationContext)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Passive helper: triggered explicitly via RPC only.
    }

    override fun onInterrupt() {
        // No continuous feedback state to interrupt.
    }

    override fun onDestroy() {
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    fun captureScreenshotSilent(maxWidth: Int, quality: Int): JSONObject {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                return captureViaDirectApi30(maxWidth, quality)
            } catch (err: Throwable) {
                AirLinkState.addLog("Direct Accessibility screenshot fallback: ${err.message}")
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return triggerGlobalActionAndDelete(maxWidth, quality)
        }
        throw IllegalStateException("Accessibility silent screenshot requires Android 9 (API 28)+")
    }

    private fun captureViaDirectApi30(maxWidth: Int, quality: Int): JSONObject {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            throw IllegalStateException("Requires API 30+")
        }
        val latch = CountDownLatch(1)
        val resultRef = AtomicReference<JSONObject?>()
        val errorRef = AtomicReference<String?>()

        takeScreenshot(
            Display.DEFAULT_DISPLAY,
            mainExecutor,
            object : TakeScreenshotCallback {
                override fun onSuccess(screenshot: ScreenshotResult) {
                    val hwBuffer = screenshot.hardwareBuffer
                    try {
                        val hwBitmap = Bitmap.wrapHardwareBuffer(hwBuffer, screenshot.colorSpace)
                        if (hwBitmap == null) {
                            errorRef.set("Failed to decode HardwareBuffer screenshot")
                        } else {
                            val soft = try {
                                hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
                            } finally {
                                hwBitmap.recycle()
                            }
                            if (soft == null) {
                                errorRef.set("Failed to copy screenshot bitmap")
                            } else {
                                try {
                                    resultRef.set(encodeBitmap(soft, maxWidth, quality, deletedFromDevice = true))
                                } finally {
                                    soft.recycle()
                                }
                            }
                        }
                    } catch (t: Throwable) {
                        errorRef.set(t.message ?: "Screenshot processing failed")
                    } finally {
                        try {
                            hwBuffer.close()
                        } catch (_: Throwable) {
                        }
                        latch.countDown()
                    }
                }

                override fun onFailure(errorCode: Int) {
                    errorRef.set("takeScreenshot error code $errorCode")
                    latch.countDown()
                }
            }
        )

        val completed = latch.await(8, TimeUnit.SECONDS)
        if (!completed) {
            throw IllegalStateException("Timed out waiting for Accessibility takeScreenshot")
        }
        return resultRef.get()
            ?: throw IllegalStateException(errorRef.get() ?: "Failed to capture screenshot")
    }

    private fun triggerGlobalActionAndDelete(maxWidth: Int, quality: Int): JSONObject {
        val dirs = screenshotDirectories()
        val existingPaths = HashSet<String>()
        for (dir in dirs) {
            dir.listFiles()?.forEach { existingPaths.add(it.absolutePath) }
        }
        val triggerTs = System.currentTimeMillis()

        val triggered = performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)
        if (!triggered) {
            throw IllegalStateException("System rejected GLOBAL_ACTION_TAKE_SCREENSHOT")
        }

        val deadline = triggerTs + 6500L
        while (System.currentTimeMillis() < deadline) {
            // 1. Check screenshot directories directly first
            for (dir in dirs) {
                val candidates = dir.listFiles()
                    ?.filter { f ->
                        f.isFile &&
                            !f.name.startsWith(".") &&
                            !f.name.endsWith(".tmp") &&
                            f.length() > 0 &&
                            (!existingPaths.contains(f.absolutePath) || f.lastModified() >= triggerTs - 1000L)
                    }
                    ?.sortedByDescending { it.lastModified() }
                    ?: emptyList()

                for (file in candidates) {
                    val bmp = tryDecodeStableBitmap(file)
                    if (bmp != null) {
                        try {
                            val json = encodeBitmap(bmp, maxWidth, quality, deletedFromDevice = true)
                            deleteScreenshotFileAndMediaStore(file, null)
                            return json
                        } finally {
                            bmp.recycle()
                        }
                    }
                }
            }

            // 2. Fallback: check MediaStore in case the ROM saves to a non-standard directory
            val mediaMatch = findRecentMediaStoreScreenshot(triggerTs)
            if (mediaMatch != null) {
                val (uri, path) = mediaMatch
                val bmp = try {
                    contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }
                } catch (_: Throwable) {
                    null
                }
                if (bmp != null) {
                    try {
                        val json = encodeBitmap(bmp, maxWidth, quality, deletedFromDevice = true)
                        deleteScreenshotFileAndMediaStore(path?.let { File(it) }, uri)
                        return json
                    } finally {
                        bmp.recycle()
                    }
                }
            }

            Thread.sleep(200)
        }

        throw IllegalStateException("Triggered system screenshot, but could not locate file (check All Files Storage permission)")
    }

    private fun screenshotDirectories(): List<File> {
        val list = mutableListOf<File>()
        @Suppress("DEPRECATION")
        val ext = Environment.getExternalStorageDirectory()
        list.add(File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Screenshots"))
        list.add(File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM), "Screenshots"))
        list.add(File(ext, "Screenshots"))
        return list.filter { it.exists() && it.isDirectory }
    }

    private fun tryDecodeStableBitmap(file: File): Bitmap? {
        return try {
            val s1 = file.length()
            if (s1 <= 0) return null
            Thread.sleep(100)
            val s2 = file.length()
            if (s2 != s1 || s2 <= 0) return null
            BitmapFactory.decodeFile(file.absolutePath)
        } catch (_: Throwable) {
            null
        }
    }

    private fun findRecentMediaStoreScreenshot(triggerTs: Long): Pair<Uri, String?>? {
        return try {
            val cutoffSec = (triggerTs / 1000L) - 2L
            val projection = mutableListOf(
                MediaStore.Images.Media._ID,
                MediaStore.Images.Media.DATE_ADDED,
                MediaStore.Images.Media.DISPLAY_NAME,
            )
            @Suppress("DEPRECATION")
            projection.add(MediaStore.Images.Media.DATA)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                projection.add(MediaStore.Images.Media.RELATIVE_PATH)
            }
            contentResolver.query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                projection.toTypedArray(),
                "${MediaStore.Images.Media.DATE_ADDED} >= ?",
                arrayOf(cutoffSec.toString()),
                "${MediaStore.Images.Media.DATE_ADDED} DESC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                @Suppress("DEPRECATION")
                val dataIdx = cursor.getColumnIndex(MediaStore.Images.Media.DATA)
                val nameIdx = cursor.getColumnIndex(MediaStore.Images.Media.DISPLAY_NAME)
                val relIdx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
                } else -1

                while (cursor.moveToNext()) {
                    val name = if (nameIdx >= 0) cursor.getString(nameIdx).orEmpty() else ""
                    if (name.startsWith(".pending")) continue
                    val rel = if (relIdx >= 0) cursor.getString(relIdx).orEmpty() else ""
                    val dataPath = if (dataIdx >= 0) cursor.getString(dataIdx) else null
                    val looksLikeShot =
                        rel.contains("Screenshot", ignoreCase = true) ||
                            (dataPath?.contains("Screenshot", ignoreCase = true) == true) ||
                            name.contains("Screenshot", ignoreCase = true)
                    if (!looksLikeShot) continue
                    val id = cursor.getLong(idIdx)
                    val uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
                    return Pair(uri, dataPath)
                }
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun deleteScreenshotFileAndMediaStore(file: File?, mediaUri: Uri?) {
        try {
            if (mediaUri != null) {
                contentResolver.delete(mediaUri, null, null)
            }
        } catch (_: Throwable) {
        }
        try {
            if (file != null) {
                if (file.exists()) {
                    file.delete()
                }
                @Suppress("DEPRECATION")
                contentResolver.delete(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    "${MediaStore.Images.Media.DATA} = ?",
                    arrayOf(file.absolutePath)
                )
            }
        } catch (_: Throwable) {
        }
    }

    private fun encodeBitmap(
        src: Bitmap,
        maxWidth: Int,
        quality: Int,
        deletedFromDevice: Boolean
    ): JSONObject {
        val targetW = maxWidth.coerceIn(320, 1440)
        val scaled = if (src.width > targetW) {
            val targetH = ((src.height.toFloat() / src.width.toFloat()) * targetW).toInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(src, targetW, targetH, true)
        } else {
            src
        }
        val baos = ByteArrayOutputStream()
        try {
            scaled.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(30, 95), baos)
            return JSONObject()
                .put("dataBase64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
                .put("width", scaled.width)
                .put("height", scaled.height)
                .put("ts", System.currentTimeMillis())
                .put("deletedFromDevice", deletedFromDevice)
        } finally {
            if (scaled !== src) {
                scaled.recycle()
            }
        }
    }

    fun clickWhatsAppSendButton(): Boolean {
        val root = try {
            rootInActiveWindow
        } catch (_: Throwable) {
            null
        } ?: return false

        val pkg = root.packageName?.toString().orEmpty()
        if (pkg != "com.whatsapp" && pkg != "com.whatsapp.w4b") {
            return false
        }

        val viewIds = listOf("com.whatsapp:id/send", "com.whatsapp.w4b:id/send")
        for (vid in viewIds) {
            val found = root.findAccessibilityNodeInfosByViewId(vid)
            if (!found.isNullOrEmpty()) {
                for (node in found) {
                    if (node.isClickable && node.isEnabled) {
                        if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                            return true
                        }
                    }
                }
            }
        }

        val byDesc = root.findAccessibilityNodeInfosByText("Send")
        if (!byDesc.isNullOrEmpty()) {
            for (node in byDesc) {
                val desc = node.contentDescription?.toString().orEmpty()
                if (desc.equals("Send", ignoreCase = true) && node.isClickable && node.isEnabled) {
                    if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        return true
                    }
                }
            }
        }
        return false
    }

    companion object {
        @Volatile
        var instance: AirLinkAccessibilityService? = null

        fun isEnabled(context: Context): Boolean {
            if (instance != null) return true
            val enabled = Settings.Secure.getString(
                context.contentResolver,
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
            ) ?: return false
            val cn = ComponentName(context, AirLinkAccessibilityService::class.java).flattenToString()
            return enabled.split(":").any { it.equals(cn, ignoreCase = true) }
        }
    }
}
