package com.hackite.airlink

import android.Manifest
import android.app.ActivityManager
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object TelemetryController {

    fun collect(context: Context): JSONObject {
        val batteryIntent = context.registerReceiver(
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        )
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val batteryPct = if (level >= 0 && scale > 0) (level * 100) / scale else 0
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        val tempTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
        val healthCode = batteryIntent?.getIntExtra(
            BatteryManager.EXTRA_HEALTH,
            BatteryManager.BATTERY_HEALTH_UNKNOWN
        ) ?: BatteryManager.BATTERY_HEALTH_UNKNOWN

        val healthLabel = when (healthCode) {
            BatteryManager.BATTERY_HEALTH_GOOD -> "Good"
            BatteryManager.BATTERY_HEALTH_OVERHEAT -> "Overheat"
            BatteryManager.BATTERY_HEALTH_DEAD -> "Dead"
            BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "Over Voltage"
            BatteryManager.BATTERY_HEALTH_COLD -> "Cold"
            else -> "Unknown"
        }

        val storageRoot = Environment.getExternalStorageDirectory()
        val statFs = StatFs(storageRoot.absolutePath)
        val storageTotal = statFs.totalBytes
        val storageFree = statFs.availableBytes

        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)

        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork
        val caps = cm.getNetworkCapabilities(net)
        val networkType = when {
            caps == null -> "Offline"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Other"
        }

        @Suppress("DEPRECATION")
        val wifiMgr = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        val wifiInfo = wifiMgr.connectionInfo
        val rawSsid = wifiInfo?.ssid?.trim('"').orEmpty()
        val wifiSsid = if (rawSsid == "<unknown ssid>" || rawSsid.isBlank()) networkType else rawSsid
        val linkSpeedMbps = wifiInfo?.linkSpeed ?: 0

        val powerMgr = context.getSystemService(Context.POWER_SERVICE) as PowerManager

        val hasStorage = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }

        val hasCamera = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED

        val hasMicrophone = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        val hasCallLog = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED

        val hasContacts = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED

        val hasPostNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        val enabledListeners = Settings.Secure.getString(
            context.contentResolver,
            "enabled_notification_listeners"
        ).orEmpty()
        val hasNotifListener = enabledListeners.contains(context.packageName)

        val hasImeEnabled = AirLinkClipboardImeService.isEnabled(context)
        val hasImeSelected = AirLinkClipboardImeService.isSelected(context)
        val hasLocation = LocationController.hasAnyLocation(context)
        val hasFineLocation = LocationController.hasFineLocation(context)
        val hasBackgroundLocation = LocationController.hasBackgroundLocation(context)
        val locationServicesEnabled = LocationController.isLocationServicesEnabled(context)
        val hasUsageStats = UsageStatsController.hasUsageAccess(context)
        val currentApp = if (hasUsageStats) UsageStatsController.getCurrentForegroundApp(context) else null

        val permsJson = JSONObject().apply {
            put("storage", hasStorage)
            put("camera", hasCamera)
            put("microphone", hasMicrophone)
            put("callLog", hasCallLog)
            put("contacts", hasContacts)
            put("notifications", hasNotifListener)
            put("postNotifications", hasPostNotif)
            put("screenCapture", AirLinkState.projectionResultData != null)
            put("clipboardIme", hasImeSelected)
            put("clipboardImeEnabled", hasImeEnabled)
            put("location", hasLocation)
            put("fineLocation", hasFineLocation)
            put("backgroundLocation", hasBackgroundLocation)
            put("locationServicesEnabled", locationServicesEnabled)
            put("usageStats", hasUsageStats)
        }

        return JSONObject().apply {
            put("batteryLevel", batteryPct)
            put("isCharging", isCharging)
            put("batteryTempC", tempTenths / 10.0)
            put("batteryHealth", healthLabel)
            put("storageTotalBytes", storageTotal)
            put("storageFreeBytes", storageFree)
            put("ramTotalBytes", memInfo.totalMem)
            put("ramAvailableBytes", memInfo.availMem)
            put("networkType", networkType)
            put("wifiSsid", wifiSsid)
            put("ipAddress", findLocalIpv4())
            put("linkSpeedMbps", linkSpeedMbps)
            put("uptimeMs", SystemClock.elapsedRealtime())
            put("screenOn", powerMgr.isInteractive)
            put("lostMode", AirLinkBridgeEngine.isLostModeEnabled(context))
            put("locationStreaming", LocationController.isLiveTrackingActive())
            if (currentApp != null) {
                put("currentApp", currentApp)
            }
            put("permissions", permsJson)
            put("ts", System.currentTimeMillis())
        }
    }

    fun deviceIdentity(context: Context): JSONObject {
        val deviceName = try {
            Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
                ?: Build.MODEL
        } catch (_: Throwable) {
            Build.MODEL
        }
        val androidId = try {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
                ?: "unknown"
        } catch (_: Throwable) {
            "unknown"
        }
        return JSONObject().apply {
            put("id", androidId)
            put("name", deviceName)
            put("model", Build.MODEL)
            put("manufacturer", Build.MANUFACTURER)
            put("androidVersion", Build.VERSION.RELEASE)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("appVersion", BuildConfig.VERSION_NAME)
        }
    }

    private fun findLocalIpv4(): String {
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            for (iface in ifaces) {
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                for (addr in addrs) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        return addr.hostAddress.orEmpty()
                    }
                }
            }
        } catch (_: Throwable) {
            // ignore
        }
        return ""
    }
}

object FileController {

    private const val EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents"

    private data class SafMatch(
        val treeUri: Uri,
        val volumeId: String,
        val treeRel: String,
        val targetDocId: String,
    )

    private fun rootDir(context: Context): File {
        val ext = Environment.getExternalStorageDirectory()
        return if (ext.exists() && ext.canRead()) ext else (context.getExternalFilesDir(null) ?: context.filesDir)
    }

    private fun normalizePathString(context: Context, rawPath: String): String {
        val root = rootDir(context).absolutePath.trimEnd('/')
        val expanded = when {
            rawPath == "/sdcard" -> root
            rawPath.startsWith("/sdcard/") -> "$root/${rawPath.removePrefix("/sdcard/")}"
            else -> rawPath
        }
        return try {
            File(expanded).canonicalPath.trimEnd('/')
        } catch (_: Throwable) {
            expanded.trimEnd('/')
        }
    }

    private fun relativePath(context: Context, absPath: String): String? {
        val root = rootDir(context).absolutePath.trimEnd('/')
        val norm = normalizePathString(context, absPath)
        return when {
            norm == root -> ""
            norm.startsWith("$root/") -> norm.removePrefix("$root/")
            else -> null
        }
    }

    private fun isRestrictedAndroidTree(relPath: String): Boolean {
        return relPath == "Android/data" ||
            relPath.startsWith("Android/data/") ||
            relPath == "Android/obb" ||
            relPath.startsWith("Android/obb/")
    }

    private fun findSafMatch(
        context: Context,
        relPath: String,
        requireWrite: Boolean = false
    ): SafMatch? {
        val cleanRel = relPath.trim('/')
        var best: SafMatch? = null
        var bestLen = -1
        val perms = try {
            context.contentResolver.persistedUriPermissions
        } catch (_: Throwable) {
            emptyList()
        }
        for (perm in perms) {
            if (!perm.isReadPermission) continue
            if (requireWrite && !perm.isWritePermission) continue
            if (perm.uri.authority != EXTERNAL_STORAGE_AUTHORITY) continue
            val treeDocId = try {
                DocumentsContract.getTreeDocumentId(perm.uri)
            } catch (_: Throwable) {
                continue
            }
            val colon = treeDocId.indexOf(':')
            if (colon < 0) continue
            val vol = treeDocId.substring(0, colon)
            val treeRel = treeDocId.substring(colon + 1).trim('/')
            val covers = cleanRel == treeRel ||
                (treeRel.isEmpty() && cleanRel.isNotEmpty()) ||
                cleanRel.startsWith("$treeRel/")
            if (covers && treeRel.length > bestLen) {
                bestLen = treeRel.length
                val targetDocId = if (cleanRel.isEmpty()) "$vol:" else "$vol:$cleanRel"
                best = SafMatch(perm.uri, vol, treeRel, targetDocId)
            }
        }
        return best
    }

    fun hasSafAccess(context: Context, relPath: String): Boolean {
        return findSafMatch(context, relPath, requireWrite = false) != null
    }

    fun countSafSubgrants(context: Context, parentRel: String): Int {
        val prefix = "${parentRel.trim('/')}/"
        val dirs = HashSet<String>()
        val perms = try {
            context.contentResolver.persistedUriPermissions
        } catch (_: Throwable) {
            emptyList()
        }
        for (perm in perms) {
            if (!perm.isReadPermission || perm.uri.authority != EXTERNAL_STORAGE_AUTHORITY) continue
            val treeDocId = try {
                DocumentsContract.getTreeDocumentId(perm.uri)
            } catch (_: Throwable) {
                continue
            }
            val treeRel = treeDocId.substringAfter(':', "").trim('/')
            if (treeRel == parentRel.trim('/') || treeRel.startsWith(prefix)) {
                dirs.add(treeRel)
            }
        }
        return dirs.size
    }

    private fun safDocExists(context: Context, docUri: Uri): Boolean {
        return try {
            context.contentResolver.query(
                docUri,
                arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID),
                null,
                null,
                null
            )?.use { it.moveToFirst() } == true
        } catch (_: Throwable) {
            false
        }
    }

    private fun listSafChildren(context: Context, match: SafMatch): List<JSONObject> {
        val root = rootDir(context).absolutePath.trimEnd('/')
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(match.treeUri, match.targetDocId)
        val out = mutableListOf<JSONObject>()
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        context.contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeIdx = cursor.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
            val modIdx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)

            while (cursor.moveToNext()) {
                val docId = cursor.getString(idIdx) ?: continue
                val name = cursor.getString(nameIdx) ?: continue
                val mime = cursor.getString(mimeIdx)
                val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                val docRel = docId.substringAfter(':', "").trim('/')
                val fullPath = if (docRel.isEmpty()) root else "$root/$docRel"
                val size = if (!isDir && sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else 0L
                val modifiedAt = if (modIdx >= 0 && !cursor.isNull(modIdx)) cursor.getLong(modIdx) else 0L
                out.add(JSONObject().apply {
                    put("name", name)
                    put("path", fullPath)
                    put("isDir", isDir)
                    put("size", size)
                    put("modifiedAt", modifiedAt)
                    if (!isDir && !mime.isNullOrBlank()) put("mime", mime)
                })
            }
        }
        return out.sortedWith(
            compareBy<JSONObject>({ !it.optBoolean("isDir", false) }, { it.optString("name").lowercase() })
        )
    }

    private fun listSafSubgrantsAsEntries(context: Context, parentRel: String): List<JSONObject> {
        val root = rootDir(context).absolutePath.trimEnd('/')
        val cleanParent = parentRel.trim('/')
        val prefix = "$cleanParent/"
        val seen = HashSet<String>()
        val entries = mutableListOf<JSONObject>()
        val perms = try {
            context.contentResolver.persistedUriPermissions
        } catch (_: Throwable) {
            emptyList()
        }
        for (perm in perms) {
            if (!perm.isReadPermission || perm.uri.authority != EXTERNAL_STORAGE_AUTHORITY) continue
            val treeDocId = try {
                DocumentsContract.getTreeDocumentId(perm.uri)
            } catch (_: Throwable) {
                continue
            }
            val treeRel = treeDocId.substringAfter(':', "").trim('/')
            if (!treeRel.startsWith(prefix)) continue
            val childName = treeRel.removePrefix(prefix).substringBefore('/')
            if (childName.isBlank() || !seen.add(childName)) continue
            entries.add(JSONObject().apply {
                put("name", childName)
                put("path", "$root/$cleanParent/$childName")
                put("isDir", true)
                put("size", 0L)
                put("modifiedAt", 0L)
            })
        }
        return entries
    }

    private fun ensureSafDir(context: Context, match: SafMatch, relDir: String): Uri {
        val cleanTarget = relDir.trim('/')
        val targetDocId = if (cleanTarget.isEmpty()) "${match.volumeId}:" else "${match.volumeId}:$cleanTarget"
        val targetUri = DocumentsContract.buildDocumentUriUsingTree(match.treeUri, targetDocId)
        if (safDocExists(context, targetUri)) return targetUri

        val baseRel = match.treeRel.trim('/')
        val remainder = if (baseRel.isEmpty()) cleanTarget else cleanTarget.removePrefix("$baseRel/")
        var currentRel = baseRel
        var currentUri = DocumentsContract.buildDocumentUriUsingTree(
            match.treeUri,
            if (baseRel.isEmpty()) "${match.volumeId}:" else "${match.volumeId}:$baseRel"
        )
        for (segment in remainder.split('/').filter { it.isNotBlank() }) {
            currentRel = if (currentRel.isEmpty()) segment else "$currentRel/$segment"
            val nextDocId = "${match.volumeId}:$currentRel"
            val nextUri = DocumentsContract.buildDocumentUriUsingTree(match.treeUri, nextDocId)
            if (safDocExists(context, nextUri)) {
                currentUri = nextUri
            } else {
                currentUri = DocumentsContract.createDocument(
                    context.contentResolver,
                    currentUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    segment
                ) ?: throw IllegalStateException("Unable to create SAF directory: $currentRel")
            }
        }
        return currentUri
    }

    private fun resolveSafe(context: Context, requestedPath: String?): File {
        val root = rootDir(context)
        if (requestedPath.isNullOrBlank()) return root
        val normalized = normalizePathString(context, requestedPath)
        val candidate = File(normalized)
        return if (candidate.isAbsolute) candidate else File(root, requestedPath)
    }

    fun list(context: Context, requestedPath: String?): JSONObject {
        val root = rootDir(context)
        val dir = resolveSafe(context, requestedPath)
        val rel = relativePath(context, dir.absolutePath)

        if (rel != null && isRestrictedAndroidTree(rel)) {
            val safMatch = findSafMatch(context, rel)
            if (safMatch != null) {
                val safEntries = listSafChildren(context, safMatch)
                val arr = JSONArray()
                for (entry in safEntries) arr.put(entry)
                val parent = if (dir.absolutePath == root.absolutePath) null else dir.parentFile?.absolutePath
                return JSONObject().apply {
                    put("path", dir.absolutePath)
                    put("parent", parent ?: JSONObject.NULL)
                    put("rootPath", root.absolutePath)
                    put("safActive", true)
                    put("entries", arr)
                }
            }

            if (rel == "Android/data" || rel == "Android/obb") {
                val merged = LinkedHashMap<String, JSONObject>()
                for (f in dir.listFiles()?.toList().orEmpty()) {
                    val ext = f.extension.lowercase()
                    val mime = if (f.isDirectory) null else MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                    merged[f.name] = JSONObject().apply {
                        put("name", f.name)
                        put("path", f.absolutePath)
                        put("isDir", f.isDirectory)
                        put("size", if (f.isDirectory) 0L else f.length())
                        put("modifiedAt", f.lastModified())
                        if (mime != null) put("mime", mime)
                    }
                }
                for (sub in listSafSubgrantsAsEntries(context, rel)) {
                    val name = sub.optString("name")
                    if (name.isNotBlank() && !merged.containsKey(name)) {
                        merged[name] = sub
                    }
                }
                if (merged.isNotEmpty() || dir.exists()) {
                    val sorted = merged.values.sortedWith(
                        compareBy<JSONObject>({ !it.optBoolean("isDir", false) }, { it.optString("name").lowercase() })
                    )
                    val arr = JSONArray()
                    for (entry in sorted) arr.put(entry)
                    val parent = dir.parentFile?.absolutePath
                    return JSONObject().apply {
                        put("path", dir.absolutePath)
                        put("parent", parent ?: JSONObject.NULL)
                        put("rootPath", root.absolutePath)
                        put("safRestricted", true)
                        put("entries", arr)
                    }
                }
            }
        }

        if (!dir.exists() || !dir.isDirectory) {
            throw IllegalArgumentException("Directory does not exist or is inaccessible: ${dir.absolutePath}")
        }
        val rawFiles = dir.listFiles()
        val children = rawFiles?.toList().orEmpty()
            .sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() }))

        val arr = JSONArray()
        for (f in children) {
            val ext = f.extension.lowercase()
            val mime = if (f.isDirectory) null else MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
            arr.put(JSONObject().apply {
                put("name", f.name)
                put("path", f.absolutePath)
                put("isDir", f.isDirectory)
                put("size", if (f.isDirectory) 0L else f.length())
                put("modifiedAt", f.lastModified())
                if (mime != null) put("mime", mime)
            })
        }

        val parent = if (dir.absolutePath == root.absolutePath) null else dir.parentFile?.absolutePath
        return JSONObject().apply {
            put("path", dir.absolutePath)
            put("parent", parent ?: JSONObject.NULL)
            put("rootPath", root.absolutePath)
            put("entries", arr)
        }
    }

    fun mkdir(context: Context, path: String): JSONObject {
        val dir = resolveSafe(context, path)
        if (dir.exists() || dir.mkdirs()) {
            return JSONObject().put("created", true).put("path", dir.absolutePath)
        }
        val rel = relativePath(context, dir.absolutePath)
        val safMatch = if (rel != null) findSafMatch(context, rel, requireWrite = true) else null
        if (safMatch != null && rel != null) {
            ensureSafDir(context, safMatch, rel)
            return JSONObject().put("created", true).put("path", dir.absolutePath)
        }
        throw IllegalStateException("Unable to create folder: ${dir.absolutePath}")
    }

    fun delete(context: Context, path: String): JSONObject {
        val target = resolveSafe(context, path)
        val rel = relativePath(context, target.absolutePath)
        if (target.exists() && target.deleteRecursively()) {
            return JSONObject().put("deleted", true).put("path", target.absolutePath)
        }
        val safMatch = if (rel != null) findSafMatch(context, rel, requireWrite = true) else null
        if (safMatch != null) {
            val docUri = DocumentsContract.buildDocumentUriUsingTree(safMatch.treeUri, safMatch.targetDocId)
            val deleted = DocumentsContract.deleteDocument(context.contentResolver, docUri)
            if (deleted) {
                return JSONObject().put("deleted", true).put("path", target.absolutePath)
            }
        }
        if (!target.exists()) throw IllegalArgumentException("Path does not exist: ${target.absolutePath}")
        throw IllegalStateException("Failed to delete: ${target.absolutePath}")
    }

    fun readChunk(context: Context, path: String, offset: Long, length: Int): JSONObject {
        val file = resolveSafe(context, path)
        val safeLen = length.coerceIn(1, 512 * 1024)
        if (file.exists() && file.isFile && file.canRead()) {
            val total = file.length()
            RandomAccessFile(file, "r").use { raf ->
                raf.seek(offset.coerceAtLeast(0L))
                val buf = ByteArray(safeLen)
                val read = raf.read(buf).coerceAtLeast(0)
                val slice = if (read == buf.size) buf else buf.copyOf(read)
                val b64 = Base64.encodeToString(slice, Base64.NO_WRAP)
                val eof = (offset + read) >= total || read == 0
                return JSONObject().apply {
                    put("dataBase64", b64)
                    put("bytesRead", read)
                    put("totalSize", total)
                    put("eof", eof)
                }
            }
        }

        val rel = relativePath(context, file.absolutePath)
        val safMatch = rel?.let { findSafMatch(context, it) }
            ?: throw IllegalArgumentException("File not found or inaccessible: ${file.absolutePath}")
        val docUri = DocumentsContract.buildDocumentUriUsingTree(safMatch.treeUri, safMatch.targetDocId)
        var total = -1L
        context.contentResolver.query(
            docUri,
            arrayOf(OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { c ->
            if (c.moveToFirst()) {
                val idx = c.getColumnIndex(OpenableColumns.SIZE)
                if (idx >= 0 && !c.isNull(idx)) total = c.getLong(idx)
            }
        }

        val safeOffset = offset.coerceAtLeast(0L)
        val buf = ByteArray(safeLen)
        var read = 0
        var usedChannel = false
        try {
            context.contentResolver.openAssetFileDescriptor(docUri, "r")?.use { afd ->
                if (afd.startOffset == 0L) {
                    FileInputStream(afd.fileDescriptor).use { fis ->
                        fis.channel.position(safeOffset)
                        while (read < safeLen) {
                            val n = fis.read(buf, read, safeLen - read)
                            if (n <= 0) break
                            read += n
                        }
                        usedChannel = true
                        if (total < 0L) total = afd.length
                    }
                }
            }
        } catch (_: Throwable) {
            usedChannel = false
            read = 0
        }

        if (!usedChannel) {
            context.contentResolver.openInputStream(docUri)?.use { input ->
                var remaining = safeOffset
                while (remaining > 0L) {
                    val skipped = input.skip(remaining)
                    if (skipped <= 0L) {
                        if (input.read() < 0) break else remaining--
                    } else {
                        remaining -= skipped
                    }
                }
                while (read < safeLen) {
                    val n = input.read(buf, read, safeLen - read)
                    if (n <= 0) break
                    read += n
                }
            } ?: throw IllegalStateException("Unable to open SAF file stream: ${file.absolutePath}")
        }

        val resolvedTotal = if (total >= 0L) total else (safeOffset + read)
        val slice = if (read == buf.size) buf else buf.copyOf(read)
        val b64 = Base64.encodeToString(slice, Base64.NO_WRAP)
        val eof = (safeOffset + read) >= resolvedTotal || read == 0
        return JSONObject().apply {
            put("dataBase64", b64)
            put("bytesRead", read)
            put("totalSize", resolvedTotal)
            put("eof", eof)
        }
    }

    fun writeChunk(
        context: Context,
        path: String,
        offset: Long,
        dataBase64: String,
        truncate: Boolean,
        finish: Boolean,
    ): JSONObject {
        val file = resolveSafe(context, path)
        val rel = relativePath(context, file.absolutePath)
        val bytes = if (dataBase64.isEmpty()) ByteArray(0) else Base64.decode(dataBase64, Base64.DEFAULT)

        if (rel == null || !isRestrictedAndroidTree(rel)) {
            file.parentFile?.mkdirs()
            RandomAccessFile(file, "rw").use { raf ->
                if (truncate && offset == 0L) {
                    raf.setLength(0L)
                }
                raf.seek(offset.coerceAtLeast(0L))
                if (bytes.isNotEmpty()) {
                    raf.write(bytes)
                }
            }
            return JSONObject().apply {
                put("written", bytes.size)
                put("finish", finish)
                put("path", file.absolutePath)
            }
        }

        val safMatch = findSafMatch(context, rel, requireWrite = true)
        if (safMatch == null) {
            file.parentFile?.mkdirs()
            RandomAccessFile(file, "rw").use { raf ->
                if (truncate && offset == 0L) raf.setLength(0L)
                raf.seek(offset.coerceAtLeast(0L))
                if (bytes.isNotEmpty()) raf.write(bytes)
            }
            return JSONObject().apply {
                put("written", bytes.size)
                put("finish", finish)
                put("path", file.absolutePath)
            }
        }

        var docUri = DocumentsContract.buildDocumentUriUsingTree(safMatch.treeUri, safMatch.targetDocId)
        if (!safDocExists(context, docUri)) {
            val parentRel = rel.substringBeforeLast('/', "")
            val parentUri = ensureSafDir(context, safMatch, parentRel)
            val ext = file.extension.lowercase()
            val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
            docUri = DocumentsContract.createDocument(
                context.contentResolver,
                parentUri,
                mime,
                file.name
            ) ?: throw IllegalStateException("Unable to create SAF file: ${file.name}")
        }

        val mode = if (truncate && offset == 0L) "wt" else "wa"
        context.contentResolver.openOutputStream(docUri, mode)?.use { out ->
            if (bytes.isNotEmpty()) {
                out.write(bytes)
                out.flush()
            }
        } ?: throw IllegalStateException("Unable to open SAF output stream: ${file.absolutePath}")

        return JSONObject().apply {
            put("written", bytes.size)
            put("finish", finish)
            put("path", file.absolutePath)
        }
    }
}

object ClipboardController {
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun readOnCurrentThread(context: Context): Pair<String, Boolean> {
        val readCtx = AirLinkClipboardImeService.instance ?: context
        return try {
            val cm = readCtx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = cm.primaryClip
            if (clip != null && clip.itemCount > 0) {
                val txt = clip.getItemAt(0).coerceToText(readCtx)?.toString().orEmpty()
                Pair(txt, true)
            } else {
                Pair("", false)
            }
        } catch (_: Throwable) {
            Pair("", false)
        }
    }

    fun getText(context: Context): String {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return readOnCurrentThread(context).first
        }
        var result = ""
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                result = readOnCurrentThread(context).first
            } finally {
                latch.countDown()
            }
        }
        latch.await(2, TimeUnit.SECONDS)
        return result
    }

    fun readStatus(context: Context): JSONObject {
        val readPair = if (Looper.myLooper() == Looper.getMainLooper()) {
            readOnCurrentThread(context)
        } else {
            var pair = Pair("", false)
            val latch = CountDownLatch(1)
            mainHandler.post {
                try {
                    pair = readOnCurrentThread(context)
                } finally {
                    latch.countDown()
                }
            }
            latch.await(2, TimeUnit.SECONDS)
            pair
        }

        val text = readPair.first
        val hasClip = readPair.second
        val imeEnabled = AirLinkClipboardImeService.isEnabled(context)
        val imeSelected = AirLinkClipboardImeService.isSelected(context)
        val hasFocus = AirLinkState.hasAppFocus
        val restricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            !hasClip &&
            !hasFocus &&
            !imeSelected

        return JSONObject().apply {
            put("text", text)
            put("ts", System.currentTimeMillis())
            put("blocked", restricted)
            put("imeEnabled", imeEnabled)
            put("imeSelected", imeSelected)
            if (restricted) {
                put(
                    "reason",
                    "Android 10+ restricts background clipboard reads. Select 'AirLink Clipboard Keyboard' on the phone for automatic background sync, or open AirLink on screen."
                )
            }
        }
    }

    fun setText(context: Context, text: String, openUrl: Boolean) {
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("AirLink", text))
                if (openUrl) {
                    val trimmed = text.trim()
                    val url = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                        trimmed
                    } else {
                        "https://$trimmed"
                    }
                    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    context.startActivity(intent)
                }
            } finally {
                latch.countDown()
            }
        }
        latch.await(2, TimeUnit.SECONDS)
    }
}

object AppsController {

    fun list(context: Context, includeSystem: Boolean): JSONObject {
        val pm = context.packageManager
        val packages = pm.getInstalledPackages(0)
        val list = mutableListOf<JSONObject>()

        for (pkg in packages) {
            val appInfo = pkg.applicationInfo ?: continue
            val isSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
            if (!includeSystem && isSystem) continue
            val label = pm.getApplicationLabel(appInfo).toString()
            list.add(JSONObject().apply {
                put("packageName", pkg.packageName)
                put("label", label)
                put("versionName", pkg.versionName ?: "1.0")
                put("isSystem", isSystem)
                put("firstInstallTime", pkg.firstInstallTime)
            })
        }

        list.sortBy { it.optString("label").lowercase() }
        val arr = JSONArray()
        list.forEach { arr.put(it) }
        return JSONObject().put("apps", arr)
    }

    fun launch(context: Context, packageName: String) {
        val intent = context.packageManager.getLaunchIntentForPackage(packageName)
            ?: throw IllegalArgumentException("App cannot be launched: $packageName")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }
}

object ShellController {

    private const val MAX_OUTPUT_BYTES = 128 * 1024

    fun exec(context: Context, command: String, timeoutSec: Int = 15): JSONObject {
        val cleanCmd = command.trim()
        if (cleanCmd.isEmpty()) {
            throw IllegalArgumentException("Command cannot be empty")
        }
        val safeTimeout = timeoutSec.coerceIn(1, 30)
        val ext = Environment.getExternalStorageDirectory()
        val cwd = if (ext.exists() && ext.canRead()) ext else context.filesDir
        val started = System.currentTimeMillis()

        val pb = ProcessBuilder("/system/bin/sh", "-c", cleanCmd)
            .directory(cwd)
        pb.environment()["HOME"] = context.filesDir.absolutePath
        pb.environment()["TMPDIR"] = context.cacheDir.absolutePath

        val proc = pb.start()
        val outBuf = java.io.ByteArrayOutputStream()
        val errBuf = java.io.ByteArrayOutputStream()

        val tOut = Thread {
            try {
                proc.inputStream.use { inp ->
                    val chunk = ByteArray(4096)
                    while (true) {
                        val n = inp.read(chunk)
                        if (n <= 0) break
                        if (outBuf.size() < MAX_OUTPUT_BYTES) {
                            outBuf.write(chunk, 0, minOf(n, MAX_OUTPUT_BYTES - outBuf.size()))
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }
        val tErr = Thread {
            try {
                proc.errorStream.use { inp ->
                    val chunk = ByteArray(4096)
                    while (true) {
                        val n = inp.read(chunk)
                        if (n <= 0) break
                        if (errBuf.size() < MAX_OUTPUT_BYTES) {
                            errBuf.write(chunk, 0, minOf(n, MAX_OUTPUT_BYTES - errBuf.size()))
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }
        tOut.start()
        tErr.start()

        val finished = proc.waitFor(safeTimeout.toLong(), TimeUnit.SECONDS)
        if (!finished) {
            proc.destroyForcibly()
        }
        tOut.join(1000)
        tErr.join(1000)

        val durationMs = System.currentTimeMillis() - started
        val stdout = outBuf.toString("UTF-8")
        val stderrBase = errBuf.toString("UTF-8")
        val stderr = if (finished) stderrBase else "$stderrBase\n[Timed out after ${safeTimeout}s]".trim()
        val exitCode = if (finished) proc.exitValue() else 124

        return JSONObject().apply {
            put("command", cleanCmd)
            put("exitCode", exitCode)
            put("stdout", stdout)
            put("stderr", stderr)
            put("durationMs", durationMs)
            put("cwd", cwd.absolutePath)
            put("ts", System.currentTimeMillis())
        }
    }
}

object CallLogController {

    fun list(context: Context, limit: Int = 200, typeFilter: String = "all"): JSONObject {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Call Log permission (READ_CALL_LOG) not granted in AirLink app")
        }

        val hasContacts = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED

        val safeLimit = limit.coerceIn(1, 500)
        val projection = mutableListOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION,
            CallLog.Calls.GEOCODED_LOCATION
        )

        val entries = JSONArray()
        val contactCache = HashMap<String, String>()

        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection.toTypedArray(),
            null,
            null,
            "${CallLog.Calls.DATE} DESC"
        )?.use { cursor ->
            val idxId = cursor.getColumnIndex(CallLog.Calls._ID)
            val idxNum = cursor.getColumnIndex(CallLog.Calls.NUMBER)
            val idxName = cursor.getColumnIndex(CallLog.Calls.CACHED_NAME)
            val idxType = cursor.getColumnIndex(CallLog.Calls.TYPE)
            val idxDate = cursor.getColumnIndex(CallLog.Calls.DATE)
            val idxDuration = cursor.getColumnIndex(CallLog.Calls.DURATION)
            val idxGeo = cursor.getColumnIndex(CallLog.Calls.GEOCODED_LOCATION)

            while (cursor.moveToNext() && entries.length() < safeLimit) {
                val rawType = if (idxType >= 0) cursor.getInt(idxType) else 0
                val callType = mapCallType(rawType)
                if (typeFilter != "all" && callType != typeFilter) continue

                val idStr = if (idxId >= 0) cursor.getString(idxId).orEmpty() else ""
                val number = if (idxNum >= 0) cursor.getString(idxNum).orEmpty().ifBlank { "Private / Unknown" } else "Unknown"
                var contactName = if (idxName >= 0) cursor.getString(idxName).orEmpty().trim() else ""
                val dateMs = if (idxDate >= 0) cursor.getLong(idxDate) else 0L
                val durationSec = if (idxDuration >= 0) cursor.getLong(idxDuration) else 0L
                val geo = if (idxGeo >= 0) cursor.getString(idxGeo).orEmpty().trim() else ""

                if (contactName.isEmpty() && hasContacts && number != "Private / Unknown" && number != "Unknown") {
                    contactName = contactCache.getOrPut(number) {
                        lookupContactName(context, number)
                    }
                }

                val item = JSONObject()
                    .put("id", idStr.ifBlank { "${dateMs}-${entries.length()}" })
                    .put("number", number)
                    .put("type", callType)
                    .put("date", dateMs)
                    .put("durationSec", durationSec)
                if (contactName.isNotEmpty()) {
                    item.put("contactName", contactName)
                }
                if (geo.isNotEmpty()) {
                    item.put("geocodedLocation", geo)
                }
                entries.put(item)
            }
        }

        return JSONObject()
            .put("entries", entries)
            .put("count", entries.length())
            .put("ts", System.currentTimeMillis())
    }

    private fun mapCallType(typeCode: Int): String {
        return when (typeCode) {
            CallLog.Calls.INCOMING_TYPE -> "incoming"
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.MISSED_TYPE -> "missed"
            CallLog.Calls.VOICEMAIL_TYPE -> "voicemail"
            CallLog.Calls.REJECTED_TYPE -> "rejected"
            CallLog.Calls.BLOCKED_TYPE -> "blocked"
            else -> "unknown"
        }
    }

    private fun lookupContactName(context: Context, phoneNumber: String): String {
        return try {
            val uri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phoneNumber)
            )
            context.contentResolver.query(
                uri,
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) c.getString(0).orEmpty().trim() else ""
            } ?: ""
        } catch (_: Throwable) {
            ""
        }
    }
}

object ContactsController {

    private data class MutableContact(
        val id: String,
        val displayName: String,
        val starred: Boolean,
        val timesContacted: Int,
        val lastUpdatedTs: Long,
        val phones: LinkedHashMap<String, String> = LinkedHashMap(),
        val emails: LinkedHashSet<String> = LinkedHashSet(),
    )

    fun list(context: Context, limit: Int = 1500, query: String? = null): JSONObject {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Contacts permission (READ_CONTACTS) not granted in AirLink app")
        }

        val safeLimit = limit.coerceIn(1, 5000)
        val contactsMap = LinkedHashMap<String, MutableContact>()

        // 1. Load contacts metadata
        val contactProj = arrayOf(
            ContactsContract.Contacts._ID,
            ContactsContract.Contacts.DISPLAY_NAME_PRIMARY,
            ContactsContract.Contacts.STARRED,
            ContactsContract.Contacts.TIMES_CONTACTED,
            ContactsContract.Contacts.CONTACT_LAST_UPDATED_TIMESTAMP
        )
        context.contentResolver.query(
            ContactsContract.Contacts.CONTENT_URI,
            contactProj,
            null,
            null,
            "${ContactsContract.Contacts.DISPLAY_NAME_PRIMARY} COLLATE NOCASE ASC"
        )?.use { cursor ->
            val idxId = cursor.getColumnIndex(ContactsContract.Contacts._ID)
            val idxName = cursor.getColumnIndex(ContactsContract.Contacts.DISPLAY_NAME_PRIMARY)
            val idxStar = cursor.getColumnIndex(ContactsContract.Contacts.STARRED)
            val idxTimes = cursor.getColumnIndex(ContactsContract.Contacts.TIMES_CONTACTED)
            val idxUpdated = cursor.getColumnIndex(ContactsContract.Contacts.CONTACT_LAST_UPDATED_TIMESTAMP)

            while (cursor.moveToNext()) {
                val id = if (idxId >= 0) cursor.getString(idxId).orEmpty().trim() else ""
                if (id.isEmpty()) continue
                val name = if (idxName >= 0) cursor.getString(idxName).orEmpty().trim() else ""
                val starred = idxStar >= 0 && cursor.getInt(idxStar) == 1
                val times = if (idxTimes >= 0) cursor.getInt(idxTimes) else 0
                val updated = if (idxUpdated >= 0) cursor.getLong(idxUpdated) else 0L
                contactsMap[id] = MutableContact(
                    id = id,
                    displayName = name.ifBlank { "Unnamed Contact" },
                    starred = starred,
                    timesContacted = times,
                    lastUpdatedTs = updated
                )
            }
        }

        // 2. Bulk load phone numbers
        val phoneProj = arrayOf(
            ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
            ContactsContract.CommonDataKinds.Phone.NUMBER,
            ContactsContract.CommonDataKinds.Phone.TYPE,
            ContactsContract.CommonDataKinds.Phone.LABEL
        )
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            phoneProj,
            null,
            null,
            null
        )?.use { cursor ->
            val idxCid = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
            val idxNum = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
            val idxType = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.TYPE)
            val idxLabel = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.LABEL)

            while (cursor.moveToNext()) {
                val cid = if (idxCid >= 0) cursor.getString(idxCid).orEmpty().trim() else ""
                val num = if (idxNum >= 0) cursor.getString(idxNum).orEmpty().trim() else ""
                if (cid.isEmpty() || num.isEmpty()) continue
                val contact = contactsMap[cid] ?: continue
                val type = if (idxType >= 0) cursor.getInt(idxType) else ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE
                val customLabel = if (idxLabel >= 0) cursor.getString(idxLabel) else null
                val label = try {
                    ContactsContract.CommonDataKinds.Phone.getTypeLabel(context.resources, type, customLabel).toString()
                } catch (_: Throwable) {
                    "Phone"
                }
                val normKey = num.replace(Regex("[\\s\\-()]"), "")
                if (!contact.phones.containsKey(normKey)) {
                    contact.phones[normKey] = "$num\u0000$label"
                }
            }
        }

        // 3. Bulk load emails
        val emailProj = arrayOf(
            ContactsContract.CommonDataKinds.Email.CONTACT_ID,
            ContactsContract.CommonDataKinds.Email.ADDRESS
        )
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Email.CONTENT_URI,
            emailProj,
            null,
            null,
            null
        )?.use { cursor ->
            val idxCid = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Email.CONTACT_ID)
            val idxAddr = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Email.ADDRESS)
            while (cursor.moveToNext()) {
                val cid = if (idxCid >= 0) cursor.getString(idxCid).orEmpty().trim() else ""
                val addr = if (idxAddr >= 0) cursor.getString(idxAddr).orEmpty().trim() else ""
                if (cid.isEmpty() || addr.isEmpty()) continue
                contactsMap[cid]?.emails?.add(addr)
            }
        }

        val cleanQuery = query?.trim()?.lowercase().orEmpty()
        val now = System.currentTimeMillis()
        val entries = JSONArray()

        for (c in contactsMap.values) {
            if (entries.length() >= safeLimit) break
            if (c.phones.isEmpty() && c.emails.isEmpty() && c.displayName == "Unnamed Contact") continue

            val phonesArr = JSONArray()
            var primaryNumber = ""
            for (packed in c.phones.values) {
                val sep = packed.indexOf('\u0000')
                val num = if (sep >= 0) packed.substring(0, sep) else packed
                val label = if (sep >= 0) packed.substring(sep + 1) else "Phone"
                if (primaryNumber.isEmpty()) primaryNumber = num
                phonesArr.put(JSONObject().put("number", num).put("label", label))
            }

            val emailsArr = JSONArray()
            for (em in c.emails) {
                emailsArr.put(em)
            }

            if (cleanQuery.isNotEmpty()) {
                val matchesName = c.displayName.lowercase().contains(cleanQuery)
                val matchesPhone = c.phones.values.any { it.lowercase().contains(cleanQuery) }
                val matchesEmail = c.emails.any { it.lowercase().contains(cleanQuery) }
                if (!matchesName && !matchesPhone && !matchesEmail) continue
            }

            val effectiveName = if (c.displayName == "Unnamed Contact" && primaryNumber.isNotEmpty()) {
                primaryNumber
            } else {
                c.displayName
            }

            entries.put(
                JSONObject().apply {
                    put("id", c.id)
                    put("displayName", effectiveName)
                    if (primaryNumber.isNotEmpty()) put("primaryNumber", primaryNumber)
                    put("phones", phonesArr)
                    put("emails", emailsArr)
                    put("starred", c.starred)
                    put("timesContacted", c.timesContacted)
                    put("lastUpdatedTs", c.lastUpdatedTs)
                    put("syncedAt", now)
                }
            )
        }

        return JSONObject()
            .put("entries", entries)
            .put("count", entries.length())
            .put("ts", now)
    }
}

object UsageStatsController {

    fun hasUsageAccess(context: Context): Boolean {
        return try {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName
                )
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (_: Throwable) {
            false
        }
    }

    private fun resolveAppMeta(pm: PackageManager, pkgName: String): Pair<String, Boolean> {
        return try {
            val info = pm.getApplicationInfo(pkgName, 0)
            val label = pm.getApplicationLabel(info).toString().ifBlank { pkgName }
            val isSys = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0
            Pair(label, isSys)
        } catch (_: Throwable) {
            Pair(pkgName, false)
        }
    }

    private fun isResumedEvent(type: Int): Boolean {
        @Suppress("DEPRECATION")
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type == UsageEvents.Event.ACTIVITY_RESUMED || type == UsageEvents.Event.MOVE_TO_FOREGROUND
        } else {
            type == UsageEvents.Event.MOVE_TO_FOREGROUND
        }
    }

    private fun isPausedOrStoppedEvent(type: Int): Boolean {
        @Suppress("DEPRECATION")
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type == UsageEvents.Event.ACTIVITY_PAUSED ||
                type == UsageEvents.Event.ACTIVITY_STOPPED ||
                type == UsageEvents.Event.MOVE_TO_BACKGROUND
        } else {
            type == UsageEvents.Event.MOVE_TO_BACKGROUND
        }
    }

    fun getCurrentForegroundApp(context: Context): JSONObject? {
        if (!hasUsageAccess(context)) return null
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
            val pm = context.packageManager
            val powerMgr = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            val now = System.currentTimeMillis()
            val events = usm.queryEvents(now - 12L * 3600L * 1000L, now)
            val ev = UsageEvents.Event()
            var lastPkg: String? = null
            var lastClass: String? = null
            var lastTs = 0L

            while (events.hasNextEvent()) {
                events.getNextEvent(ev)
                if (isResumedEvent(ev.eventType)) {
                    val pkg = ev.packageName.orEmpty()
                    if (pkg.isNotBlank()) {
                        lastPkg = pkg
                        lastClass = ev.className
                        lastTs = ev.timeStamp
                    }
                }
            }

            if (lastPkg.isNullOrBlank()) return null
            val (label, isSys) = resolveAppMeta(pm, lastPkg)
            JSONObject().apply {
                put("packageName", lastPkg)
                put("appName", label)
                if (!lastClass.isNullOrBlank()) put("activityClass", lastClass)
                put("isSystem", isSys)
                put("sinceTs", lastTs)
                put("durationMs", (now - lastTs).coerceAtLeast(0L))
                put("isInteractive", powerMgr.isInteractive)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private data class AppUsageAcc(
        var totalTimeMs: Long = 0L,
        var launchCount: Int = 0,
        var lastTimeUsed: Long = 0L,
        var openStartTs: Long? = null,
    )

    fun collect(context: Context, range: String = "today", includeSystem: Boolean = false): JSONObject {
        if (!hasUsageAccess(context)) {
            throw SecurityException("Digital Wellbeing (Usage Access) permission not granted in Find My Device app")
        }

        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val pm = context.packageManager
        val powerMgr = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val now = System.currentTimeMillis()

        val startMs = when (range.lowercase()) {
            "24h" -> now - 24L * 3600L * 1000L
            "7d" -> now - 7L * 24L * 3600L * 1000L
            else -> {
                val cal = java.util.Calendar.getInstance()
                cal.timeInMillis = now
                cal.set(java.util.Calendar.HOUR_OF_DAY, 0)
                cal.set(java.util.Calendar.MINUTE, 0)
                cal.set(java.util.Calendar.SECOND, 0)
                cal.set(java.util.Calendar.MILLISECOND, 0)
                cal.timeInMillis
            }
        }

        val accMap = HashMap<String, AppUsageAcc>()
        val recentOpens = mutableListOf<JSONObject>()
        var unlockCount = 0
        var lastScreenInteractiveSeen = false
        var currentPkg: String? = null
        var currentClass: String? = null
        var currentSinceTs = 0L

        val events = usm.queryEvents(startMs, now)
        val ev = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            val pkg = ev.packageName.orEmpty()
            val ts = ev.timeStamp

            when {
                isResumedEvent(ev.eventType) && pkg.isNotBlank() -> {
                    val acc = accMap.getOrPut(pkg) { AppUsageAcc() }
                    if (acc.openStartTs == null) {
                        acc.openStartTs = ts
                    }
                    if (currentPkg != pkg) {
                        acc.launchCount += 1
                        val (label, isSys) = resolveAppMeta(pm, pkg)
                        if (includeSystem || !isSys) {
                            recentOpens.add(
                                JSONObject()
                                    .put("packageName", pkg)
                                    .put("appName", label)
                                    .put("isSystem", isSys)
                                    .put("ts", ts)
                            )
                        }
                    }
                    acc.lastTimeUsed = maxOf(acc.lastTimeUsed, ts)
                    currentPkg = pkg
                    currentClass = ev.className
                    currentSinceTs = ts
                }
                isPausedOrStoppedEvent(ev.eventType) && pkg.isNotBlank() -> {
                    val acc = accMap[pkg]
                    val start = acc?.openStartTs
                    if (acc != null && start != null) {
                        acc.totalTimeMs += (ts - start).coerceAtLeast(0L)
                        acc.lastTimeUsed = maxOf(acc.lastTimeUsed, ts)
                        acc.openStartTs = null
                    }
                }
                ev.eventType == UsageEvents.Event.KEYGUARD_HIDDEN -> {
                    unlockCount += 1
                    lastScreenInteractiveSeen = true
                }
                ev.eventType == UsageEvents.Event.SCREEN_INTERACTIVE -> {
                    if (!lastScreenInteractiveSeen) {
                        // Track wake fallback when KEYGUARD_HIDDEN is absent (e.g., no lockscreen)
                    }
                }
                ev.eventType == UsageEvents.Event.SCREEN_NON_INTERACTIVE ||
                    ev.eventType == UsageEvents.Event.KEYGUARD_SHOWN -> {
                    for (acc in accMap.values) {
                        val start = acc.openStartTs
                        if (start != null) {
                            acc.totalTimeMs += (ts - start).coerceAtLeast(0L)
                            acc.lastTimeUsed = maxOf(acc.lastTimeUsed, ts)
                            acc.openStartTs = null
                        }
                    }
                }
            }
        }

        if (powerMgr.isInteractive) {
            for (acc in accMap.values) {
                val start = acc.openStartTs
                if (start != null) {
                    acc.totalTimeMs += (now - start).coerceAtLeast(0L)
                    acc.lastTimeUsed = maxOf(acc.lastTimeUsed, now)
                    acc.openStartTs = null
                }
            }
        }

        // For 7d range (or if OS trimmed old UsageEvents), merge aggregated stats so long-term screen time is accurate
        if (range.equals("7d", ignoreCase = true) || accMap.isEmpty()) {
            try {
                val agg = usm.queryAndAggregateUsageStats(startMs, now)
                for ((pkg, stat) in agg) {
                    if (pkg.isBlank() || stat.totalTimeInForeground <= 0L) continue
                    val acc = accMap.getOrPut(pkg) { AppUsageAcc() }
                    if (stat.totalTimeInForeground > acc.totalTimeMs) {
                        acc.totalTimeMs = stat.totalTimeInForeground
                    }
                    acc.lastTimeUsed = maxOf(acc.lastTimeUsed, stat.lastTimeUsed)
                }
            } catch (_: Throwable) {
            }
        }

        val currentAppObj = if (!currentPkg.isNullOrBlank()) {
            val (label, isSys) = resolveAppMeta(pm, currentPkg)
            JSONObject().apply {
                put("packageName", currentPkg)
                put("appName", label)
                if (!currentClass.isNullOrBlank()) put("activityClass", currentClass)
                put("isSystem", isSys)
                put("sinceTs", currentSinceTs)
                put("durationMs", (now - currentSinceTs).coerceAtLeast(0L))
                put("isInteractive", powerMgr.isInteractive)
            }
        } else {
            getCurrentForegroundApp(context)
        }

        val activePkg = currentAppObj?.optString("packageName").orEmpty()
        var totalScreenTimeMs = 0L
        var totalLaunches = 0
        val appRows = mutableListOf<JSONObject>()

        for ((pkg, acc) in accMap) {
            val (label, isSys) = resolveAppMeta(pm, pkg)
            if (!includeSystem && isSys && pkg != activePkg) continue
            if (acc.totalTimeMs <= 0L && acc.launchCount <= 0 && pkg != activePkg) continue
            totalScreenTimeMs += acc.totalTimeMs
            totalLaunches += acc.launchCount
            appRows.add(
                JSONObject().apply {
                    put("packageName", pkg)
                    put("appName", label)
                    put("isSystem", isSys)
                    put("totalTimeMs", acc.totalTimeMs)
                    put("launchCount", acc.launchCount)
                    put("lastTimeUsed", acc.lastTimeUsed)
                    put("isCurrent", pkg == activePkg && powerMgr.isInteractive)
                }
            )
        }

        appRows.sortWith(
            compareByDescending<JSONObject> { it.optLong("totalTimeMs", 0L) }
                .thenByDescending { it.optInt("launchCount", 0) }
        )

        val appsArr = JSONArray()
        for (row in appRows) {
            val ms = row.optLong("totalTimeMs", 0L)
            val pct = if (totalScreenTimeMs > 0L) {
                Math.round((ms.toDouble() / totalScreenTimeMs.toDouble()) * 1000.0) / 10.0
            } else {
                0.0
            }
            row.put("pct", pct)
            appsArr.put(row)
        }

        val recentArr = JSONArray()
        for (item in recentOpens.asReversed().take(35)) {
            recentArr.put(item)
        }

        return JSONObject().apply {
            put("granted", true)
            put("range", range.lowercase())
            put("startMs", startMs)
            put("endMs", now)
            put("totalScreenTimeMs", totalScreenTimeMs)
            put("totalLaunches", totalLaunches)
            put("unlockCount", unlockCount)
            put("screenInteractive", powerMgr.isInteractive)
            if (currentAppObj != null) {
                put("currentApp", currentAppObj)
            }
            put("apps", appsArr)
            put("recentEvents", recentArr)
            put("ts", now)
        }
    }
}
