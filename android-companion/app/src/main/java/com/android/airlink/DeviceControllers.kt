package com.android.airlink

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.AppOpsManager
import android.app.NotificationManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.ContentUris
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.pdf.PdfRenderer
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioManager
import android.media.ExifInterface
import android.media.MediaMetadata
import android.media.MediaMetadataRetriever
import android.media.ThumbnailUtils
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.provider.Telephony
import android.telephony.SmsManager
import android.util.Base64
import android.util.Size
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.NetworkInterface
import java.nio.file.Files
import java.nio.file.attribute.BasicFileAttributes
import java.security.MessageDigest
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
                    put("canRead", true)
                    put("canWrite", true)
                    put("isHidden", name.startsWith("."))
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

    fun list(context: Context, requestedPath: String?, offset: Int = 0, limit: Int = 0): JSONObject {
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

        val totalEntries = children.size
        val safeOffset = offset.coerceAtLeast(0).coerceAtMost(totalEntries)
        val slice = if (limit > 0) {
            children.subList(safeOffset, (safeOffset + limit).coerceAtMost(totalEntries))
        } else {
            children
        }
        val hasMore = limit > 0 && (safeOffset + slice.size) < totalEntries

        val arr = JSONArray()
        for (f in slice) {
            arr.put(fileToEntryJson(f, includeAccess = false))
        }

        val parent = if (dir.absolutePath == "/" || dir.absolutePath.isEmpty()) null else (dir.parentFile?.absolutePath ?: "/")
        return JSONObject().apply {
            put("path", dir.absolutePath)
            put("parent", parent ?: JSONObject.NULL)
            put("rootPath", root.absolutePath)
            put("totalEntries", totalEntries)
            put("offset", safeOffset)
            put("hasMore", hasMore)
            if (safeOffset == 0) {
                put("roots", collectStorageRoots(context, root))
            }
            put("entries", arr)
        }
    }

    private fun collectStorageRoots(context: Context, primaryRoot: File): JSONArray {
        val arr = JSONArray()
        val seen = HashSet<String>()
        fun addRoot(label: String, file: File?) {
            if (file == null || !file.exists() || !file.canRead()) return
            val path = file.absolutePath.trimEnd('/').ifEmpty { "/" }
            if (!seen.add(path)) return
            arr.put(JSONObject().apply {
                put("label", label)
                put("path", path)
                put("writable", file.canWrite())
            })
        }
        addRoot("Internal", primaryRoot)
        try {
            val extDirs = context.getExternalFilesDirs(null)
            var sdIndex = 1
            for (d in extDirs) {
                val p = d?.absolutePath ?: continue
                val idx = p.indexOf("/Android/data/")
                if (idx > 0) {
                    val volRoot = File(p.substring(0, idx))
                    if (volRoot.absolutePath.trimEnd('/') != primaryRoot.absolutePath.trimEnd('/')) {
                        addRoot("SD/USB ${sdIndex++}", volRoot)
                    }
                }
            }
        } catch (_: Throwable) {
        }
        addRoot("Storage", File("/storage"))
        addRoot("System /", File("/"))
        return arr
    }

    private fun fileToEntryJson(f: File, includeAccess: Boolean = true): JSONObject {
        var isDir = false
        var size = 0L
        var modifiedAt = 0L
        try {
            val attrs = Files.readAttributes(f.toPath(), BasicFileAttributes::class.java)
            isDir = attrs.isDirectory
            size = if (isDir) 0L else attrs.size()
            modifiedAt = attrs.lastModifiedTime().toMillis()
        } catch (_: Throwable) {
            isDir = f.isDirectory
            size = if (isDir) 0L else f.length()
            modifiedAt = f.lastModified()
        }
        val ext = if (isDir) "" else f.extension.lowercase()
        val mime = if (isDir) null else MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
        return JSONObject().apply {
            put("name", f.name)
            put("path", f.absolutePath)
            put("isDir", isDir)
            put("size", size)
            put("modifiedAt", modifiedAt)
            if (includeAccess) {
                put("canRead", f.canRead())
                put("canWrite", f.canWrite())
            }
            put("isHidden", f.name.startsWith("."))
            if (mime != null) put("mime", mime)
        }
    }

    fun rename(context: Context, path: String, newName: String): JSONObject {
        val cleanName = newName.trim().replace("/", "").replace("\\", "")
        if (cleanName.isEmpty()) throw IllegalArgumentException("Invalid new name")
        val target = resolveSafe(context, path)
        if (target.exists()) {
            val dest = File(target.parentFile, cleanName)
            if (dest.exists()) throw IllegalStateException("Destination already exists: ${dest.name}")
            if (target.renameTo(dest)) {
                return JSONObject().put("renamed", true).put("path", dest.absolutePath)
            }
        }
        val rel = relativePath(context, target.absolutePath)
        val safMatch = if (rel != null) findSafMatch(context, rel, requireWrite = true) else null
        if (safMatch != null) {
            val docUri = DocumentsContract.buildDocumentUriUsingTree(safMatch.treeUri, safMatch.targetDocId)
            val renamedUri = DocumentsContract.renameDocument(context.contentResolver, docUri, cleanName)
            if (renamedUri != null) {
                return JSONObject().put("renamed", true).put("path", File(target.parentFile, cleanName).absolutePath)
            }
        }
        throw IllegalStateException("Unable to rename: ${target.name}")
    }

    fun copy(context: Context, srcPath: String, destPath: String): JSONObject {
        val src = resolveSafe(context, srcPath)
        val dest = resolveSafe(context, destPath)
        if (!src.exists()) throw IllegalArgumentException("Source does not exist: ${src.absolutePath}")
        if (dest.exists()) throw IllegalStateException("Destination already exists: ${dest.absolutePath}")
        dest.parentFile?.mkdirs()
        if (src.isDirectory) {
            src.copyRecursively(dest, overwrite = false)
        } else {
            src.copyTo(dest, overwrite = false)
        }
        return JSONObject().put("copied", true).put("path", dest.absolutePath)
    }

    fun move(context: Context, srcPath: String, destPath: String): JSONObject {
        val src = resolveSafe(context, srcPath)
        val dest = resolveSafe(context, destPath)
        if (!src.exists()) throw IllegalArgumentException("Source does not exist: ${src.absolutePath}")
        if (dest.exists()) throw IllegalStateException("Destination already exists: ${dest.absolutePath}")
        dest.parentFile?.mkdirs()
        if (src.renameTo(dest)) {
            return JSONObject().put("moved", true).put("path", dest.absolutePath)
        }
        if (src.isDirectory) {
            src.copyRecursively(dest, overwrite = false)
            src.deleteRecursively()
        } else {
            src.copyTo(dest, overwrite = false)
            src.delete()
        }
        return JSONObject().put("moved", true).put("path", dest.absolutePath)
    }

    fun stat(context: Context, path: String): JSONObject {
        val f = resolveSafe(context, path)
        if (!f.exists()) throw IllegalArgumentException("Path does not exist: ${f.absolutePath}")
        val obj = fileToEntryJson(f)
        if (f.isDirectory) {
            obj.put("childCount", f.listFiles()?.size ?: 0)
        } else if (f.canRead() && f.length() <= 32L * 1024L * 1024L) {
            try {
                val md5 = MessageDigest.getInstance("MD5")
                val sha256 = MessageDigest.getInstance("SHA-256")
                val buf = ByteArray(16 * 1024)
                FileInputStream(f).use { fis ->
                    while (true) {
                        val n = fis.read(buf)
                        if (n <= 0) break
                        md5.update(buf, 0, n)
                        sha256.update(buf, 0, n)
                    }
                }
                obj.put("md5", md5.digest().joinToString("") { "%02x".format(it) })
                obj.put("sha256", sha256.digest().joinToString("") { "%02x".format(it) })
            } catch (_: Throwable) {
            }
        }
        return obj
    }

    fun search(context: Context, basePath: String?, query: String, maxResults: Int): JSONObject {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return JSONObject().put("entries", JSONArray())
        val startDir = resolveSafe(context, basePath)
        if (!startDir.exists() || !startDir.isDirectory) {
            throw IllegalArgumentException("Search root inaccessible: ${startDir.absolutePath}")
        }
        val cap = maxResults.coerceIn(1, 200)
        val deadline = System.currentTimeMillis() + 4500L
        val results = JSONArray()
        val queue = ArrayDeque<File>()
        queue.add(startDir)
        while (queue.isNotEmpty() && results.length() < cap && System.currentTimeMillis() < deadline) {
            val dir = queue.removeFirst()
            val children = dir.listFiles() ?: continue
            for (child in children) {
                if (child.name.lowercase().contains(q)) {
                    results.put(fileToEntryJson(child))
                    if (results.length() >= cap) break
                }
                if (child.isDirectory && !child.name.startsWith(".")) {
                    queue.addLast(child)
                }
            }
        }
        return JSONObject().apply {
            put("path", startDir.absolutePath)
            put("query", query)
            put("entries", results)
        }
    }

    fun thumbnailsBatch(context: Context, paths: JSONArray?, maxSize: Int): JSONObject {
        val out = JSONArray()
        if (paths == null) return JSONObject().put("thumbnails", out)
        val count = paths.length().coerceAtMost(12)
        for (i in 0 until count) {
            val p = paths.optString(i, "").trim()
            if (p.isEmpty()) continue
            try {
                out.put(thumbnail(context, p, maxSize))
            } catch (_: Throwable) {
                // Skip individual missing/unsupported items without failing batch
            }
        }
        return JSONObject().put("thumbnails", out)
    }

    fun thumbnail(context: Context, path: String, maxSize: Int): JSONObject {
        val f = resolveSafe(context, path)
        if (!f.exists() || !f.isFile || !f.canRead()) {
            throw IllegalArgumentException("File not readable for thumbnail: ${f.absolutePath}")
        }
        val targetPx = maxSize.coerceIn(48, 320)
        val ext = f.extension.lowercase()
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        var bmp: Bitmap? = null

        try {
            when {
                mime.startsWith("image/") || ext in setOf("jpg", "jpeg", "png", "webp", "gif", "bmp") -> {
                    // Fast path: extract embedded EXIF thumbnail (~2ms vs decoding 48MP photos)
                    if (ext == "jpg" || ext == "jpeg") {
                        try {
                            val exifBytes = ExifInterface(f.absolutePath).thumbnailBytes
                            if (exifBytes != null && exifBytes.isNotEmpty()) {
                                bmp = BitmapFactory.decodeByteArray(exifBytes, 0, exifBytes.size)
                            }
                        } catch (_: Throwable) {
                        }
                    }
                    if (bmp == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        try {
                            bmp = ThumbnailUtils.createImageThumbnail(f, Size(targetPx, targetPx), null)
                        } catch (_: Throwable) {
                        }
                    }
                    if (bmp == null) {
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(f.absolutePath, opts)
                        var sample = 1
                        while ((opts.outWidth / sample) > targetPx * 2 || (opts.outHeight / sample) > targetPx * 2) {
                            sample *= 2
                        }
                        val decodeOpts = BitmapFactory.Options().apply {
                            inSampleSize = sample
                            inPreferredConfig = Bitmap.Config.RGB_565
                        }
                        bmp = BitmapFactory.decodeFile(f.absolutePath, decodeOpts)
                    }
                }
                mime.startsWith("video/") || ext in setOf("mp4", "mkv", "webm", "mov", "3gp", "avi") -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        try {
                            bmp = ThumbnailUtils.createVideoThumbnail(f, Size(targetPx, targetPx), null)
                        } catch (_: Throwable) {
                        }
                    }
                    if (bmp == null) {
                        val mmr = MediaMetadataRetriever()
                        try {
                            mmr.setDataSource(f.absolutePath)
                            bmp = mmr.getFrameAtTime(1_000_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                                ?: mmr.getFrameAtTime(0L)
                        } finally {
                            try { mmr.release() } catch (_: Throwable) {}
                        }
                    }
                }
                ext == "pdf" -> {
                    ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)?.use { pfd ->
                        PdfRenderer(pfd).use { renderer ->
                            if (renderer.pageCount > 0) {
                                renderer.openPage(0).use { page ->
                                    val scale = minOf(targetPx.toFloat() / page.width, targetPx.toFloat() / page.height, 1.5f)
                                    val w = (page.width * scale).toInt().coerceAtLeast(1)
                                    val h = (page.height * scale).toInt().coerceAtLeast(1)
                                    val outBmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                                    outBmp.eraseColor(android.graphics.Color.WHITE)
                                    page.render(outBmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    bmp = outBmp
                                }
                            }
                        }
                    }
                }
                ext == "apk" -> {
                    val pm = context.packageManager
                    val info = pm.getPackageArchiveInfo(f.absolutePath, 0)
                    val appInfo = info?.applicationInfo
                    if (appInfo != null) {
                        appInfo.sourceDir = f.absolutePath
                        appInfo.publicSourceDir = f.absolutePath
                        val drawable = appInfo.loadIcon(pm)
                        val outBmp = Bitmap.createBitmap(targetPx, targetPx, Bitmap.Config.ARGB_8888)
                        val canvas = Canvas(outBmp)
                        drawable.setBounds(0, 0, targetPx, targetPx)
                        drawable.draw(canvas)
                        bmp = outBmp
                    }
                }
            }
        } catch (_: Throwable) {
            bmp = null
        }

        val srcBmp = bmp ?: throw IllegalStateException("No thumbnail available for ${f.name}")
        val scale = minOf(targetPx.toFloat() / srcBmp.width, targetPx.toFloat() / srcBmp.height, 1f)
        val scaled = if (scale < 1f) {
            val w = (srcBmp.width * scale).toInt().coerceAtLeast(1)
            val h = (srcBmp.height * scale).toInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(srcBmp, w, h, true).also {
                if (it !== srcBmp) srcBmp.recycle()
            }
        } else {
            srcBmp
        }

        val baos = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 68, baos)
        val w = scaled.width
        val h = scaled.height
        scaled.recycle()

        return JSONObject().apply {
            put("path", f.absolutePath)
            put("mime", "image/jpeg")
            put("width", w)
            put("height", h)
            put("dataBase64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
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
        val safeLen = length.coerceIn(1, 1024 * 1024)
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

    /**
     * Launches Android's built-in DocumentsUI system file manager directly (the same
     * mechanism used by Files shortcut apps such as com.marc.files), allowing on-device
     * interactive browsing of Android/data and Android/obb on Android 13+.
     */
    fun openSystemFilesUi(context: Context, requestedPath: String? = null): JSONObject {
        val pm = context.packageManager
        val raw = requestedPath?.trim().orEmpty()
        val rootPath = rootDir(context).absolutePath.trimEnd('/')
        val cleanRel = when {
            raw.isEmpty() || raw == "/" || raw == "/sdcard" || raw == rootPath -> ""
            raw.startsWith("/") -> relativePath(context, raw)?.trim('/') ?: raw.trim('/')
            else -> raw.trim('/')
        }

        val installedDocUiPkgs = listOf(
            "com.google.android.documentsui",
            "com.android.documentsui"
        ).filter { pkg ->
            try {
                pm.getPackageInfo(pkg, 0)
                true
            } catch (_: Throwable) {
                false
            }
        }

        val candidates = mutableListOf<Pair<String, Intent>>()
        val rootUri = DocumentsContract.buildRootUri(EXTERNAL_STORAGE_AUTHORITY, "primary")

        if (cleanRel.isNotEmpty()) {
            val docUri = DocumentsContract.buildDocumentUri(EXTERNAL_STORAGE_AUTHORITY, "primary:$cleanRel")
            for (pkg in installedDocUiPkgs) {
                candidates.add(
                    "view_dir:$pkg" to Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(docUri, DocumentsContract.Document.MIME_TYPE_DIR)
                        setPackage(pkg)
                    }
                )
                candidates.add(
                    "files_activity_dir:$pkg" to Intent(Intent.ACTION_VIEW, docUri).apply {
                        component = ComponentName(pkg, "com.android.documentsui.files.FilesActivity")
                    }
                )
                if (pkg != "com.android.documentsui") {
                    candidates.add(
                        "files_activity_dir_alt:$pkg" to Intent(Intent.ACTION_VIEW, docUri).apply {
                            component = ComponentName(pkg, "$pkg.files.FilesActivity")
                        }
                    )
                }
            }
        }

        for (pkg in installedDocUiPkgs) {
            candidates.add(
                "view_root:$pkg" to Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(rootUri, "vnd.android.document/root")
                    setPackage(pkg)
                }
            )
            candidates.add(
                "files_activity:$pkg" to Intent(Intent.ACTION_MAIN).apply {
                    component = ComponentName(pkg, "com.android.documentsui.files.FilesActivity")
                }
            )
            if (pkg != "com.android.documentsui") {
                candidates.add(
                    "files_activity_alt:$pkg" to Intent(Intent.ACTION_MAIN).apply {
                        component = ComponentName(pkg, "$pkg.files.FilesActivity")
                    }
                )
            }
            pm.getLaunchIntentForPackage(pkg)?.let { launchIntent ->
                candidates.add("launch_pkg:$pkg" to launchIntent)
            }
        }

        candidates.add(
            "view_root:system" to Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(rootUri, "vnd.android.document/root")
            }
        )

        var lastError: Throwable? = null
        for ((method, intent) in candidates) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            val resolved = try {
                pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
                    ?: pm.resolveActivity(intent, 0)
            } catch (_: Throwable) {
                null
            } ?: continue

            try {
                context.startActivity(intent)
                val resolvedPkg = resolved.activityInfo?.packageName ?: intent.`package`.orEmpty()
                val resolvedActivity = resolved.activityInfo?.name.orEmpty()
                return JSONObject().apply {
                    put("launched", true)
                    put("packageName", resolvedPkg)
                    put("activityName", resolvedActivity)
                    put("method", method)
                    put("targetPath", if (cleanRel.isEmpty()) "/" else cleanRel)
                }
            } catch (err: ActivityNotFoundException) {
                lastError = err
            } catch (err: SecurityException) {
                lastError = err
            }
        }

        throw IllegalStateException(
            "System DocumentsUI file manager is unavailable on this device" +
                (lastError?.message?.let { ": $it" } ?: "")
        )
    }

    fun openOnPhone(context: Context, rawPath: String): JSONObject {
        val file = File(rawPath.trim())
        if (!file.exists()) {
            throw IllegalArgumentException("File not found: $rawPath")
        }
        val ext = file.extension.lowercase()
        val mime = if (ext.isNotEmpty()) {
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
        } else {
            "*/*"
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mime)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(viewIntent)
        return JSONObject()
            .put("opened", true)
            .put("path", file.absolutePath)
            .put("mime", mime)
    }
}

object WhatsAppController {

    private val mainHandler = Handler(Looper.getMainLooper())

    fun resolvePackage(context: Context, preferBusiness: Boolean = false): String {
        val pm = context.packageManager
        val order = if (preferBusiness) {
            listOf("com.whatsapp.w4b", "com.whatsapp")
        } else {
            listOf("com.whatsapp", "com.whatsapp.w4b")
        }
        for (pkg in order) {
            try {
                pm.getPackageInfo(pkg, 0)
                return pkg
            } catch (_: Throwable) {
            }
        }
        throw IllegalStateException("WhatsApp or WhatsApp Business is not installed on this device")
    }

    fun openChat(
        context: Context,
        rawPhone: String,
        message: String = "",
        preferBusiness: Boolean = false,
        autoSend: Boolean = false
    ): JSONObject {
        val digits = rawPhone.replace(Regex("[^0-9+]"), "").trimStart('+')
        if (digits.isEmpty()) {
            throw IllegalArgumentException("Valid phone number with digits is required")
        }
        val pkg = resolvePackage(context, preferBusiness)
        val uriBuilder = Uri.parse("https://api.whatsapp.com/send").buildUpon()
            .appendQueryParameter("phone", digits)
        if (message.isNotBlank()) {
            uriBuilder.appendQueryParameter("text", message)
        }
        val intent = Intent(Intent.ACTION_VIEW, uriBuilder.build()).apply {
            setPackage(pkg)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)

        var autoSendScheduled = false
        if (autoSend && AirLinkAccessibilityService.instance != null) {
            autoSendScheduled = true
            mainHandler.postDelayed({
                val svc = AirLinkAccessibilityService.instance ?: return@postDelayed
                if (!svc.clickWhatsAppSendButton()) {
                    mainHandler.postDelayed({
                        AirLinkAccessibilityService.instance?.clickWhatsAppSendButton()
                    }, 900L)
                }
            }, 1500L)
        }

        return JSONObject()
            .put("opened", true)
            .put("packageName", pkg)
            .put("phone", digits)
            .put("autoSendScheduled", autoSendScheduled)
    }

    fun shareFile(
        context: Context,
        rawPath: String,
        caption: String = "",
        preferBusiness: Boolean = false
    ): JSONObject {
        val file = File(rawPath.trim())
        if (!file.exists() || !file.isFile) {
            throw IllegalArgumentException("File not found: $rawPath")
        }
        val pkg = resolvePackage(context, preferBusiness)
        val ext = file.extension.lowercase()
        val mime = if (ext.isNotEmpty()) {
            MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
        } else {
            "*/*"
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            if (caption.isNotBlank()) {
                putExtra(Intent.EXTRA_TEXT, caption)
            }
            setPackage(pkg)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return JSONObject()
            .put("shared", true)
            .put("packageName", pkg)
            .put("path", file.absolutePath)
            .put("mime", mime)
    }

    fun probeMediaRoots(context: Context): JSONObject {
        val extRoot = Environment.getExternalStorageDirectory()?.absolutePath ?: "/sdcard"
        val candidateBases = listOf(
            "$extRoot/Android/media/com.whatsapp/WhatsApp/Media",
            "$extRoot/Android/media/com.whatsapp.w4b/WhatsApp Business/Media",
            "$extRoot/WhatsApp/Media",
            "$extRoot/WhatsApp Business/Media"
        )
        var resolvedBase = candidateBases.first()
        for (base in candidateBases) {
            val f = File(base)
            if (f.exists() && f.isDirectory) {
                resolvedBase = base
                break
            }
        }
        val categories = mapOf(
            "statuses" to "$resolvedBase/.Statuses",
            "images" to "$resolvedBase/WhatsApp Images",
            "video" to "$resolvedBase/WhatsApp Video",
            "voice" to "$resolvedBase/WhatsApp Voice Notes",
            "audio" to "$resolvedBase/WhatsApp Audio",
            "documents" to "$resolvedBase/WhatsApp Documents"
        )
        val pathsJson = JSONObject()
        val countsJson = JSONObject()
        for ((k, p) in categories) {
            pathsJson.put(k, p)
            val dir = File(p)
            val cnt = try {
                if (dir.exists() && dir.isDirectory) dir.list()?.size ?: 0 else 0
            } catch (_: Throwable) {
                0
            }
            countsJson.put(k, cnt)
        }
        val installed = try {
            resolvePackage(context, false)
        } catch (_: Throwable) {
            ""
        }
        return JSONObject()
            .put("installedPackage", installed)
            .put("basePath", resolvedBase)
            .put("paths", pathsJson)
            .put("counts", countsJson)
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
            val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkg.longVersionCode
            } else {
                @Suppress("DEPRECATION")
                pkg.versionCode.toLong()
            }
            val apkSizeBytes = try {
                val src = appInfo.sourceDir
                if (!src.isNullOrBlank()) File(src).length() else 0L
            } catch (_: Throwable) {
                0L
            }
            list.add(JSONObject().apply {
                put("packageName", pkg.packageName)
                put("label", label)
                put("versionName", pkg.versionName ?: "1.0")
                put("versionCode", versionCode)
                put("isSystem", isSystem)
                put("enabled", appInfo.enabled)
                put("targetSdk", appInfo.targetSdkVersion)
                put("firstInstallTime", pkg.firstInstallTime)
                put("lastUpdateTime", pkg.lastUpdateTime)
                put("apkSizeBytes", apkSizeBytes)
            })
        }

        list.sortBy { it.optString("label").lowercase() }
        val arr = JSONArray()
        list.forEach { arr.put(it) }
        return JSONObject().put("apps", arr)
    }

    fun inspect(context: Context, packageName: String): JSONObject {
        val pm = context.packageManager
        val pkg = pm.getPackageInfo(packageName, PackageManager.GET_PERMISSIONS)
        val appInfo = pkg.applicationInfo
            ?: throw IllegalArgumentException("Application info missing for $packageName")
        val isSystem = (appInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
        val label = pm.getApplicationLabel(appInfo).toString()
        val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pkg.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            pkg.versionCode.toLong()
        }
        val minSdk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) appInfo.minSdkVersion else 0
        val apkSizeBytes = try {
            val src = appInfo.sourceDir
            if (!src.isNullOrBlank()) File(src).length() else 0L
        } catch (_: Throwable) {
            0L
        }

        val permsArr = JSONArray()
        val requested = pkg.requestedPermissions
        val flags = pkg.requestedPermissionsFlags
        if (requested != null) {
            for (i in requested.indices) {
                val pName = requested[i] ?: continue
                val granted = flags != null && i < flags.size &&
                    (flags[i] and android.content.pm.PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0
                permsArr.put(JSONObject().put("name", pName).put("granted", granted))
            }
        }

        return JSONObject()
            .put("packageName", pkg.packageName)
            .put("label", label)
            .put("versionName", pkg.versionName ?: "1.0")
            .put("versionCode", versionCode)
            .put("isSystem", isSystem)
            .put("enabled", appInfo.enabled)
            .put("targetSdk", appInfo.targetSdkVersion)
            .put("minSdk", minSdk)
            .put("firstInstallTime", pkg.firstInstallTime)
            .put("lastUpdateTime", pkg.lastUpdateTime)
            .put("apkSizeBytes", apkSizeBytes)
            .put("sourceDir", appInfo.sourceDir.orEmpty())
            .put("dataDir", appInfo.dataDir.orEmpty())
            .put("permissions", permsArr)
    }

    fun openAppInfo(context: Context, packageName: String) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:$packageName")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun uninstall(context: Context, packageName: String) {
        val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun installApk(context: Context, rawPath: String): JSONObject {
        val file = File(rawPath.trim())
        if (!file.exists() || !file.isFile) {
            throw IllegalArgumentException("APK file not found: $rawPath")
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(permIntent)
            return JSONObject()
                .put("ok", false)
                .put("needsPermission", true)
                .put("message", "Enable 'Install unknown apps' for AirLink on the phone, then tap Install again.")
        }

        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(installIntent)
        return JSONObject()
            .put("ok", true)
            .put("path", file.absolutePath)
            .put("message", "Opened Android installer prompt for ${file.name}")
    }

    fun launch(context: Context, packageName: String) {
        val intent = context.packageManager.getLaunchIntentForPackage(packageName)
            ?: throw IllegalArgumentException("App cannot be launched: $packageName")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
    }
}

object CommsController {

    fun dialOrCall(context: Context, rawNumber: String, directCall: Boolean = true): JSONObject {
        val number = rawNumber.trim()
        if (number.isEmpty()) throw IllegalArgumentException("Phone number is required")
        val hasCallPerm = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CALL_PHONE
        ) == PackageManager.PERMISSION_GRANTED
        val useDirect = directCall && hasCallPerm
        val action = if (useDirect) Intent.ACTION_CALL else Intent.ACTION_DIAL
        val intent = Intent(action, Uri.parse("tel:${Uri.encode(number)}")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return JSONObject()
            .put("ok", true)
            .put("number", number)
            .put("mode", if (useDirect) "call" else "dialer")
            .put("message", if (useDirect) "Calling $number..." else "Opened dialer with $number")
    }

    fun sendSms(context: Context, rawNumber: String, message: String): JSONObject {
        val number = rawNumber.trim()
        val body = message.trim()
        if (number.isEmpty() || body.isEmpty()) {
            throw IllegalArgumentException("Phone number and message are required")
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            // Fallback to SMS composer UI if SEND_SMS is not granted
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${Uri.encode(number)}")).apply {
                putExtra("sms_body", body)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            return JSONObject()
                .put("sent", false)
                .put("openedComposer", true)
                .put("to", number)
                .put("message", "SEND_SMS permission not granted — opened Messages composer on phone")
        }

        val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        } ?: throw IllegalStateException("SMS service unavailable on this device")

        val parts = smsManager.divideMessage(body)
        if (parts.size > 1) {
            smsManager.sendMultipartTextMessage(number, null, parts, null, null)
        } else {
            smsManager.sendTextMessage(number, null, body, null, null)
        }
        return JSONObject()
            .put("sent", true)
            .put("to", number)
            .put("parts", parts.size)
            .put("message", "SMS sent to $number")
    }

    fun listSms(context: Context, limit: Int = 100): JSONObject {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return JSONObject()
                .put("granted", false)
                .put("messages", JSONArray())
                .put("note", "READ_SMS permission not granted in AirLink app.")
                .put("ts", System.currentTimeMillis())
        }

        val hasContacts = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED
        val contactCache = HashMap<String, String>()
        val safeLimit = limit.coerceIn(1, 300)
        val arr = JSONArray()
        val projection = arrayOf(
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE,
            Telephony.Sms.READ
        )

        context.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            projection,
            null,
            null,
            "${Telephony.Sms.DATE} DESC"
        )?.use { cursor ->
            val idxId = cursor.getColumnIndex(Telephony.Sms._ID)
            val idxAddr = cursor.getColumnIndex(Telephony.Sms.ADDRESS)
            val idxBody = cursor.getColumnIndex(Telephony.Sms.BODY)
            val idxDate = cursor.getColumnIndex(Telephony.Sms.DATE)
            val idxType = cursor.getColumnIndex(Telephony.Sms.TYPE)
            val idxRead = cursor.getColumnIndex(Telephony.Sms.READ)

            while (cursor.moveToNext() && arr.length() < safeLimit) {
                val id = if (idxId >= 0) cursor.getString(idxId).orEmpty() else ""
                val address = if (idxAddr >= 0) cursor.getString(idxAddr).orEmpty().trim() else ""
                val body = if (idxBody >= 0) cursor.getString(idxBody).orEmpty() else ""
                val date = if (idxDate >= 0) cursor.getLong(idxDate) else 0L
                val typeCode = if (idxType >= 0) cursor.getInt(idxType) else Telephony.Sms.MESSAGE_TYPE_INBOX
                val read = idxRead >= 0 && cursor.getInt(idxRead) == 1
                val direction = when (typeCode) {
                    Telephony.Sms.MESSAGE_TYPE_SENT,
                    Telephony.Sms.MESSAGE_TYPE_OUTBOX,
                    Telephony.Sms.MESSAGE_TYPE_QUEUED -> "sent"
                    else -> "inbox"
                }
                val contactName = if (hasContacts && address.isNotEmpty()) {
                    contactCache.getOrPut(address) {
                        try {
                            val uri = Uri.withAppendedPath(
                                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                                Uri.encode(address)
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
                } else ""

                arr.put(
                    JSONObject()
                        .put("id", id.ifBlank { "${date}-${arr.length()}" })
                        .put("address", address.ifBlank { "Unknown" })
                        .put("contactName", contactName)
                        .put("body", body)
                        .put("date", date)
                        .put("direction", direction)
                        .put("read", read)
                )
            }
        }

        return JSONObject()
            .put("granted", true)
            .put("messages", arr)
            .put("count", arr.length())
            .put("ts", System.currentTimeMillis())
    }
}

object ShellController {

    private const val MAX_OUTPUT_BYTES = 128 * 1024
    private val sessionLock = Any()
    @Volatile
    private var activeProcess: java.lang.Process? = null
    @Volatile
    private var activeWriter: java.io.OutputStream? = null

    fun openSession(context: Context, onOutput: (JSONObject) -> Unit): JSONObject {
        closeSession()
        val ext = Environment.getExternalStorageDirectory()
        val cwd = if (ext.exists() && ext.canRead()) ext else context.filesDir
        val pb = ProcessBuilder("/system/bin/sh", "-i")
            .directory(cwd)
            .redirectErrorStream(true)
        pb.environment()["HOME"] = context.filesDir.absolutePath
        pb.environment()["TMPDIR"] = context.cacheDir.absolutePath
        pb.environment()["TERM"] = "xterm-256color"

        val proc = pb.start()
        synchronized(sessionLock) {
            activeProcess = proc
            activeWriter = proc.outputStream
        }

        Thread({
            try {
                proc.inputStream.use { inp ->
                    val buf = ByteArray(4096)
                    while (true) {
                        val n = inp.read(buf)
                        if (n <= 0) break
                        val text = String(buf, 0, n, Charsets.UTF_8)
                        onOutput(
                            JSONObject()
                                .put("data", text)
                                .put("ts", System.currentTimeMillis())
                        )
                    }
                }
            } catch (_: Throwable) {
            } finally {
                val exit = try {
                    proc.waitFor()
                } catch (_: Throwable) {
                    -1
                }
                synchronized(sessionLock) {
                    if (activeProcess === proc) {
                        activeProcess = null
                        activeWriter = null
                    }
                }
                onOutput(
                    JSONObject()
                        .put("data", "\n[shell exited with code $exit]\n")
                        .put("closed", true)
                        .put("exitCode", exit)
                        .put("ts", System.currentTimeMillis())
                )
            }
        }, "AirLinkShellSession").start()

        return JSONObject()
            .put("opened", true)
            .put("cwd", cwd.absolutePath)
            .put("ts", System.currentTimeMillis())
    }

    fun writeInput(data: String): JSONObject {
        val writer = synchronized(sessionLock) { activeWriter }
            ?: throw IllegalStateException("No active interactive shell session. Click 'Start Session' first.")
        writer.write(data.toByteArray(Charsets.UTF_8))
        writer.flush()
        return JSONObject().put("sent", true)
    }

    fun closeSession(): JSONObject {
        synchronized(sessionLock) {
            try {
                activeWriter?.close()
            } catch (_: Throwable) {
            }
            activeWriter = null
            try {
                activeProcess?.destroyForcibly()
            } catch (_: Throwable) {
            }
            activeProcess = null
        }
        return JSONObject().put("closed", true)
    }

    fun sshStatus(context: Context, port: Int = 8022): JSONObject {
        val portsToCheck = listOf(port, 8022, 2222, 22).distinct()
        val openPorts = JSONArray()
        var targetOpen = false
        for (p in portsToCheck) {
            val isOpen = try {
                java.net.Socket().use { sock ->
                    sock.connect(java.net.InetSocketAddress("127.0.0.1", p), 350)
                    true
                }
            } catch (_: Throwable) {
                false
            }
            if (isOpen) {
                openPorts.put(p)
                if (p == port) targetOpen = true
            }
        }
        val termuxInstalled = try {
            context.packageManager.getPackageInfo("com.termux", 0)
            true
        } catch (_: Throwable) {
            false
        }
        return JSONObject()
            .put("listening", targetOpen || openPorts.length() > 0)
            .put("port", port)
            .put("openPorts", openPorts)
            .put("termuxInstalled", termuxInstalled)
            .put("ts", System.currentTimeMillis())
    }

    fun launchTermux(context: Context): JSONObject {
        val intent = context.packageManager.getLaunchIntentForPackage("com.termux")
            ?: throw IllegalStateException("Termux (com.termux) is not installed on this phone")
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        return JSONObject().put("launched", true)
    }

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

object SettingsController {
    @Volatile
    private var torchState = false

    private fun streamJson(am: AudioManager, stream: Int): JSONObject {
        val max = am.getStreamMaxVolume(stream).coerceAtLeast(1)
        val cur = am.getStreamVolume(stream).coerceIn(0, max)
        val pct = Math.round((cur.toDouble() / max.toDouble()) * 100.0).toInt()
        return JSONObject()
            .put("current", cur)
            .put("max", max)
            .put("percent", pct)
    }

    fun get(context: Context): JSONObject {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val canWrite = Settings.System.canWrite(context)
        val hasDndPolicy = nm.isNotificationPolicyAccessGranted

        val ringerModeStr = when (am.ringerMode) {
            AudioManager.RINGER_MODE_SILENT -> "silent"
            AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
            else -> "normal"
        }

        val brightness = try {
            Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
        } catch (_: Throwable) {
            128
        }.coerceIn(0, 255)
        val autoBrightness = try {
            Settings.System.getInt(
                context.contentResolver,
                Settings.System.SCREEN_BRIGHTNESS_MODE,
                Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL
            ) == Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC
        } catch (_: Throwable) {
            false
        }
        val screenTimeoutMs = try {
            Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_OFF_TIMEOUT, 60_000)
        } catch (_: Throwable) {
            60_000
        }
        val autoRotate = try {
            Settings.System.getInt(context.contentResolver, Settings.System.ACCELEROMETER_ROTATION, 0) == 1
        } catch (_: Throwable) {
            false
        }

        val volumes = JSONObject()
            .put("ring", streamJson(am, AudioManager.STREAM_RING))
            .put("media", streamJson(am, AudioManager.STREAM_MUSIC))
            .put("notification", streamJson(am, AudioManager.STREAM_NOTIFICATION))
            .put("alarm", streamJson(am, AudioManager.STREAM_ALARM))
            .put("call", streamJson(am, AudioManager.STREAM_VOICE_CALL))

        return JSONObject().apply {
            put("canWriteSettings", canWrite)
            put("hasDndPolicy", hasDndPolicy)
            put("ringerMode", ringerModeStr)
            put("volumes", volumes)
            put("brightness", brightness)
            put("brightnessPercent", Math.round((brightness / 255.0) * 100.0).toInt())
            put("autoBrightness", autoBrightness)
            put("screenTimeoutMs", screenTimeoutMs)
            put("autoRotate", autoRotate)
            put("torchOn", torchState)
            put("ts", System.currentTimeMillis())
        }
    }

    fun set(context: Context, params: JSONObject): JSONObject {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        if (params.has("ringerMode")) {
            val mode = when (params.optString("ringerMode").lowercase()) {
                "silent" -> AudioManager.RINGER_MODE_SILENT
                "vibrate" -> AudioManager.RINGER_MODE_VIBRATE
                else -> AudioManager.RINGER_MODE_NORMAL
            }
            if (mode == AudioManager.RINGER_MODE_SILENT && !nm.isNotificationPolicyAccessGranted) {
                throw SecurityException("Do Not Disturb policy access required on phone for Silent mode (use 'Open Sound / DND Settings' below or use Vibrate)")
            }
            am.ringerMode = mode
        }

        val volumes = params.optJSONObject("volumes")
        if (volumes != null) {
            val map = listOf(
                "ring" to AudioManager.STREAM_RING,
                "media" to AudioManager.STREAM_MUSIC,
                "notification" to AudioManager.STREAM_NOTIFICATION,
                "alarm" to AudioManager.STREAM_ALARM,
                "call" to AudioManager.STREAM_VOICE_CALL
            )
            for ((key, stream) in map) {
                if (volumes.has(key)) {
                    val pct = volumes.optInt(key, -1)
                    if (pct >= 0) {
                        val max = am.getStreamMaxVolume(stream).coerceAtLeast(1)
                        val target = Math.round((pct.coerceIn(0, 100) / 100.0) * max).toInt()
                        am.setStreamVolume(stream, target, 0)
                    }
                }
            }
        }

        val needsSystemWrite = params.has("brightnessPercent") ||
            params.has("brightness") ||
            params.has("autoBrightness") ||
            params.has("screenTimeoutMs") ||
            params.has("autoRotate")

        if (needsSystemWrite) {
            if (!Settings.System.canWrite(context)) {
                throw SecurityException("Modify System Settings permission not granted on phone. Click 'Grant System Write' below to open the toggle on your phone.")
            }
            val cr = context.contentResolver
            if (params.has("autoBrightness")) {
                val auto = params.optBoolean("autoBrightness", false)
                Settings.System.putInt(
                    cr,
                    Settings.System.SCREEN_BRIGHTNESS_MODE,
                    if (auto) Settings.System.SCREEN_BRIGHTNESS_MODE_AUTOMATIC
                    else Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL
                )
            }
            if (params.has("brightnessPercent")) {
                val pct = params.optInt("brightnessPercent", 50).coerceIn(1, 100)
                val val255 = Math.round((pct / 100.0) * 255.0).toInt().coerceIn(1, 255)
                Settings.System.putInt(
                    cr,
                    Settings.System.SCREEN_BRIGHTNESS_MODE,
                    Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL
                )
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, val255)
            } else if (params.has("brightness")) {
                val val255 = params.optInt("brightness", 128).coerceIn(1, 255)
                Settings.System.putInt(cr, Settings.System.SCREEN_BRIGHTNESS, val255)
            }
            if (params.has("screenTimeoutMs")) {
                val ms = params.optInt("screenTimeoutMs", 60_000).coerceIn(15_000, 1_800_000)
                Settings.System.putInt(cr, Settings.System.SCREEN_OFF_TIMEOUT, ms)
            }
            if (params.has("autoRotate")) {
                val rot = if (params.optBoolean("autoRotate", false)) 1 else 0
                Settings.System.putInt(cr, Settings.System.ACCELEROMETER_ROTATION, rot)
            }
        }

        return get(context)
    }

    fun torch(context: Context, enabled: Boolean): JSONObject {
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        var targetId: String? = null
        for (id in cm.cameraIdList) {
            val chars = cm.getCameraCharacteristics(id)
            val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            val lens = chars.get(CameraCharacteristics.LENS_FACING)
            if (hasFlash && lens == CameraCharacteristics.LENS_FACING_BACK) {
                targetId = id
                break
            }
            if (hasFlash && targetId == null) {
                targetId = id
            }
        }
        val camId = targetId ?: throw IllegalStateException("No camera flashlight found on device")
        cm.setTorchMode(camId, enabled)
        torchState = enabled
        return JSONObject().put("torchOn", enabled)
    }

    fun buzz(context: Context, durationMs: Long): JSONObject {
        val safeMs = durationMs.coerceIn(100L, 5000L)
        val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
            vm.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vib.vibrate(VibrationEffect.createOneShot(safeMs, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(safeMs)
        }
        return JSONObject().put("buzzed", true).put("durationMs", safeMs)
    }

    fun openSystemSettings(context: Context, target: String): JSONObject {
        val action = when (target.lowercase()) {
            "wifi" -> Settings.ACTION_WIFI_SETTINGS
            "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
            "location" -> Settings.ACTION_LOCATION_SOURCE_SETTINGS
            "sound" -> Settings.ACTION_SOUND_SETTINGS
            "display" -> Settings.ACTION_DISPLAY_SETTINGS
            "battery" -> Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
            "network", "wireless" -> Settings.ACTION_WIRELESS_SETTINGS
            "write_settings" -> Settings.ACTION_MANAGE_WRITE_SETTINGS
            "dnd" -> Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS
            "accessibility" -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            "app_details" -> Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            else -> Settings.ACTION_SETTINGS
        }
        val intent = Intent(action).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (action == Settings.ACTION_MANAGE_WRITE_SETTINGS ||
                action == Settings.ACTION_APPLICATION_DETAILS_SETTINGS
            ) {
                data = Uri.parse("package:${context.packageName}")
            }
        }
        context.startActivity(intent)
        return JSONObject().put("opened", true).put("target", target)
    }
}

object RadioSensorsController {

    private fun freqToChannel(freqMhz: Int): Int {
        return when {
            freqMhz == 2484 -> 14
            freqMhz in 2412..2472 -> (freqMhz - 2407) / 5
            freqMhz in 5170..5825 -> (freqMhz - 5000) / 5
            freqMhz in 5955..7115 -> (freqMhz - 5950) / 5
            else -> 0
        }
    }

    private fun parseSecurity(caps: String): String {
        val c = caps.uppercase()
        return when {
            c.contains("WPA3") || c.contains("SAE") -> "WPA3"
            c.contains("WPA2") -> "WPA2"
            c.contains("WPA") -> "WPA"
            c.contains("WEP") -> "WEP"
            else -> "OPEN"
        }
    }

    @Suppress("DEPRECATION")
    fun scanWifi(context: Context): JSONObject {
        val appCtx = context.applicationContext
        val wm = appCtx.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lm = appCtx.getSystemService(Context.LOCATION_SERVICE) as android.location.LocationManager
        val hasFineLoc = ContextCompat.checkSelfPermission(appCtx, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val hasCoarseLoc = ContextCompat.checkSelfPermission(appCtx, Manifest.permission.ACCESS_COARSE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val hasLocPerm = hasFineLoc || hasCoarseLoc
        val locationEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try { lm.isLocationEnabled } catch (_: Throwable) { true }
        } else {
            try {
                lm.isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) ||
                    lm.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)
            } catch (_: Throwable) {
                true
            }
        }
        val wifiEnabled = try { wm.isWifiEnabled } catch (_: Throwable) { true }

        var currentObj: JSONObject? = null
        try {
            val info = wm.connectionInfo
            if (info != null && info.networkId != -1) {
                val rawSsid = info.ssid?.removePrefix("\"")?.removeSuffix("\"").orEmpty()
                currentObj = JSONObject()
                    .put("ssid", if (rawSsid == "<unknown ssid>" || rawSsid.isBlank()) "Hidden / Restricted" else rawSsid)
                    .put("bssid", info.bssid ?: "—")
                    .put("rssi", info.rssi)
                    .put("frequencyMhz", info.frequency)
                    .put("linkSpeedMbps", info.linkSpeed)
            }
        } catch (_: Throwable) {
        }

        val networks = JSONArray()
        var note: String? = null

        if (!wifiEnabled) {
            note = "Wi-Fi is turned OFF on the phone. Enable Wi-Fi to scan nearby networks."
        } else if (!hasLocPerm) {
            note = "Grant Precise Location permission in the AirLink app to scan nearby Wi-Fi networks."
        } else if (!locationEnabled) {
            note = "Turn ON the system Location (GPS) toggle on the phone — Android requires Location Services for Wi-Fi scan results."
        } else {
            var scanTriggered = false
            try {
                val latch = CountDownLatch(1)
                val receiver = object : android.content.BroadcastReceiver() {
                    override fun onReceive(c: Context?, intent: Intent?) {
                        latch.countDown()
                    }
                }
                val filter = IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    appCtx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    @Suppress("UnspecifiedRegisterReceiverFlag")
                    appCtx.registerReceiver(receiver, filter)
                }
                try {
                    scanTriggered = wm.startScan()
                    if (scanTriggered) {
                        latch.await(3200L, TimeUnit.MILLISECONDS)
                    }
                } finally {
                    try { appCtx.unregisterReceiver(receiver) } catch (_: Throwable) {}
                }
            } catch (_: Throwable) {
                scanTriggered = false
            }

            try {
                val results = wm.scanResults
                    .orEmpty()
                    .distinctBy { "${it.BSSID}:${it.frequency}" }
                    .sortedByDescending { it.level }
                    .take(60)
                for (r in results) {
                    val ssid = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        r.wifiSsid?.toString()?.removePrefix("\"")?.removeSuffix("\"").orEmpty()
                    } else {
                        r.SSID.orEmpty()
                    }.ifBlank { "(Hidden SSID)" }
                    val caps = r.capabilities.orEmpty()
                    networks.put(
                        JSONObject()
                            .put("ssid", ssid)
                            .put("bssid", r.BSSID.orEmpty())
                            .put("rssi", r.level)
                            .put("frequencyMhz", r.frequency)
                            .put("channel", freqToChannel(r.frequency))
                            .put("capabilities", caps)
                            .put("security", parseSecurity(caps))
                    )
                }
                if (networks.length() == 0) {
                    note = "No nearby Wi-Fi networks returned yet. Keep Wi-Fi & Location ON and try scanning again (Android throttles background scans to 1 per 30m or 4 per 2m in foreground)."
                } else if (!scanTriggered) {
                    note = "Showing cached Wi-Fi results (Android throttled an active rescan; try again in ~30s)."
                }
            } catch (t: Throwable) {
                note = t.message ?: "Unable to read Wi-Fi scan results"
            }
        }

        return JSONObject().apply {
            put("granted", hasLocPerm && locationEnabled)
            put("wifiEnabled", wifiEnabled)
            put("locationEnabled", locationEnabled)
            if (note != null) put("note", note)
            if (currentObj != null) put("current", currentObj)
            put("networks", networks)
            put("ts", System.currentTimeMillis())
        }
    }

    @Suppress("DEPRECATION")
    fun connectWifi(context: Context, ssid: String, password: String, security: String): JSONObject {
        val cleanSsid = ssid.trim()
        if (cleanSsid.isEmpty()) throw IllegalArgumentException("SSID is required")
        val appCtx = context.applicationContext
        val wm = appCtx.getSystemService(Context.WIFI_SERVICE) as WifiManager

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val builder = android.net.wifi.WifiNetworkSuggestion.Builder()
                .setSsid(cleanSsid)
            if (password.isNotEmpty()) {
                if (security.equals("WPA3", ignoreCase = true)) {
                    builder.setWpa3Passphrase(password)
                } else {
                    builder.setWpa2Passphrase(password)
                }
            }
            val suggestion = builder.build()
            wm.removeNetworkSuggestions(listOf(suggestion))
            val status = wm.addNetworkSuggestions(listOf(suggestion))
            val ok = status == WifiManager.STATUS_NETWORK_SUGGESTIONS_SUCCESS
            val message = when (status) {
                WifiManager.STATUS_NETWORK_SUGGESTIONS_SUCCESS ->
                    "Added Wi-Fi network suggestion for \"$cleanSsid\". Android will connect when available."
                WifiManager.STATUS_NETWORK_SUGGESTIONS_ERROR_APP_DISALLOWED ->
                    "Android disallowed Wi-Fi suggestions for this app. Opening Wi-Fi Panel instead."
                else ->
                    "Wi-Fi suggestion returned code $status."
            }
            if (!ok) {
                openWifiPanel(appCtx)
            }
            return JSONObject()
                .put("ok", ok)
                .put("method", "suggestion")
                .put("ssid", cleanSsid)
                .put("message", message)
        } else {
            val conf = android.net.wifi.WifiConfiguration().apply {
                SSID = "\"$cleanSsid\""
                if (password.isEmpty()) {
                    allowedKeyManagement.set(android.net.wifi.WifiConfiguration.KeyMgmt.NONE)
                } else {
                    preSharedKey = "\"$password\""
                }
            }
            val netId = wm.addNetwork(conf)
            if (netId == -1) {
                throw IllegalStateException("Unable to add Wi-Fi configuration for $cleanSsid")
            }
            wm.disconnect()
            val enabled = wm.enableNetwork(netId, true)
            wm.reconnect()
            return JSONObject()
                .put("ok", enabled)
                .put("method", "legacy")
                .put("ssid", cleanSsid)
                .put("message", if (enabled) "Connecting to \"$cleanSsid\"" else "Failed to enable network")
        }
    }

    fun openWifiPanel(context: Context): JSONObject {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            Intent(Settings.Panel.ACTION_WIFI)
        } else {
            Intent(Settings.ACTION_WIFI_SETTINGS)
        }.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return JSONObject().put("opened", true)
    }

    fun openBluetoothSettings(context: Context): JSONObject {
        val intent = Intent(Settings.ACTION_BLUETOOTH_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return JSONObject().put("opened", true)
    }

    private fun btTypeName(type: Int): String {
        return when (type) {
            BluetoothDevice.DEVICE_TYPE_CLASSIC -> "Classic"
            BluetoothDevice.DEVICE_TYPE_LE -> "BLE"
            BluetoothDevice.DEVICE_TYPE_DUAL -> "Dual"
            else -> "Unknown"
        }
    }

    private fun btBondLabel(bondState: Int): String {
        return when (bondState) {
            BluetoothDevice.BOND_BONDED -> "paired"
            BluetoothDevice.BOND_BONDING -> "pairing"
            else -> "none"
        }
    }

    @SuppressLint("MissingPermission")
    fun scanBluetooth(context: Context): JSONObject {
        val appCtx = context.applicationContext
        val bm = appCtx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter = bm?.adapter
        if (adapter == null) {
            return JSONObject()
                .put("supported", false)
                .put("enabled", false)
                .put("granted", false)
                .put("note", "Bluetooth hardware not available on this device.")
                .put("pairedDevices", JSONArray())
                .put("nearbyDevices", JSONArray())
                .put("ts", System.currentTimeMillis())
        }

        val hasScanPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(appCtx, Manifest.permission.BLUETOOTH_SCAN) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(appCtx, Manifest.permission.ACCESS_FINE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
        }
        val hasConnectPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(appCtx, Manifest.permission.BLUETOOTH_CONNECT) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val granted = hasScanPerm && hasConnectPerm
        val enabled = try { adapter.isEnabled } catch (_: Throwable) { false }
        val adapterName = if (hasConnectPerm) {
            try { adapter.name ?: "Android Bluetooth" } catch (_: Throwable) { "Android Bluetooth" }
        } else {
            "Permission required"
        }

        val pairedArr = JSONArray()
        val nearbyArr = JSONArray()
        var note: String? = null

        if (!granted) {
            note = "Grant Nearby Devices (Bluetooth) permission in the AirLink app to scan and list devices."
        } else if (!enabled) {
            note = "Bluetooth is turned OFF on the phone. Enable Bluetooth and scan again."
        } else {
            try {
                for (dev in adapter.bondedDevices.orEmpty()) {
                    pairedArr.put(
                        JSONObject()
                            .put("name", (dev.name ?: "").ifBlank { "Unnamed Device" })
                            .put("address", dev.address.orEmpty())
                            .put("type", btTypeName(dev.type))
                            .put("bondState", btBondLabel(dev.bondState))
                    )
                }
            } catch (_: Throwable) {
            }

            val discovered = LinkedHashMap<String, JSONObject>()
            val latch = CountDownLatch(1)
            val receiver = object : android.content.BroadcastReceiver() {
                override fun onReceive(c: Context?, intent: Intent?) {
                    when (intent?.action) {
                        BluetoothDevice.ACTION_FOUND -> {
                            val dev = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                            } else {
                                @Suppress("DEPRECATION")
                                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                            } ?: return
                            val addr = dev.address.orEmpty()
                            if (addr.isEmpty()) return
                            val rssi = intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE).toInt()
                            val devName = try {
                                (dev.name ?: intent.getStringExtra(BluetoothDevice.EXTRA_NAME) ?: "").ifBlank { "Unnamed Device" }
                            } catch (_: Throwable) {
                                "Unnamed Device"
                            }
                            discovered[addr] = JSONObject()
                                .put("name", devName)
                                .put("address", addr)
                                .put("rssi", if (rssi == Short.MIN_VALUE.toInt()) JSONObject.NULL else rssi)
                                .put("type", btTypeName(dev.type))
                                .put("bondState", btBondLabel(dev.bondState))
                        }
                        BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> latch.countDown()
                    }
                }
            }

            val filter = IntentFilter().apply {
                addAction(BluetoothDevice.ACTION_FOUND)
                addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appCtx.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                appCtx.registerReceiver(receiver, filter)
            }

            try {
                try {
                    if (adapter.isDiscovering) adapter.cancelDiscovery()
                    val started = adapter.startDiscovery()
                    if (started) {
                        latch.await(4200L, TimeUnit.MILLISECONDS)
                    } else {
                        note = "Bluetooth discovery could not start (ensure Location is enabled on phone)."
                    }
                } finally {
                    try { adapter.cancelDiscovery() } catch (_: Throwable) {}
                }
            } catch (t: Throwable) {
                note = t.message ?: "Bluetooth scan failed"
            } finally {
                try { appCtx.unregisterReceiver(receiver) } catch (_: Throwable) {}
            }

            discovered.values
                .sortedByDescending { it.optInt("rssi", -999) }
                .forEach { nearbyArr.put(it) }
        }

        return JSONObject().apply {
            put("supported", true)
            put("enabled", enabled)
            put("granted", granted)
            put("adapterName", adapterName)
            if (note != null) put("note", note)
            put("pairedDevices", pairedArr)
            put("nearbyDevices", nearbyArr)
            put("ts", System.currentTimeMillis())
        }
    }

    fun readSensors(context: Context): JSONObject {
        val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val specs = listOf(
            Triple(Sensor.TYPE_ACCELEROMETER, "accelerometer", "m/s²"),
            Triple(Sensor.TYPE_GYROSCOPE, "gyroscope", "rad/s"),
            Triple(Sensor.TYPE_MAGNETIC_FIELD, "magnetometer", "µT"),
            Triple(Sensor.TYPE_LIGHT, "light", "lx"),
            Triple(Sensor.TYPE_PROXIMITY, "proximity", "cm"),
            Triple(Sensor.TYPE_PRESSURE, "pressure", "hPa"),
            Triple(Sensor.TYPE_AMBIENT_TEMPERATURE, "temperature", "°C"),
            Triple(Sensor.TYPE_RELATIVE_HUMIDITY, "humidity", "%")
        )

        val readings = java.util.concurrent.ConcurrentHashMap<Int, JSONObject>()
        val available = specs.mapNotNull { (type, key, unit) ->
            sm.getDefaultSensor(type)?.let { sensor -> Triple(sensor, key, unit) }
        }

        if (available.isNotEmpty()) {
            val latch = CountDownLatch(available.size)
            val completed = java.util.Collections.synchronizedSet(HashSet<Int>())
            val mainHandler = Handler(Looper.getMainLooper())
            val listener = object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent) {
                    val type = event.sensor.type
                    val spec = available.firstOrNull { it.first.type == type } ?: return
                    val arr = JSONArray()
                    for (v in event.values.take(3)) {
                        arr.put(Math.round(v.toDouble() * 100.0) / 100.0)
                    }
                    readings[type] = JSONObject()
                        .put("type", type)
                        .put("key", spec.second)
                        .put("name", event.sensor.name)
                        .put("vendor", event.sensor.vendor)
                        .put("values", arr)
                        .put("unit", spec.third)
                    if (completed.add(type)) {
                        latch.countDown()
                    }
                }

                override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
            }

            try {
                for ((sensor) in available) {
                    sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_UI, mainHandler)
                }
                latch.await(1200L, TimeUnit.MILLISECONDS)
            } finally {
                try {
                    sm.unregisterListener(listener)
                } catch (_: Throwable) {
                }
            }
        }

        val out = JSONArray()
        for ((sensor, key, unit) in available) {
            val obj = readings[sensor.type]
            if (obj != null) {
                out.put(obj)
            } else {
                out.put(
                    JSONObject()
                        .put("type", sensor.type)
                        .put("key", key)
                        .put("name", sensor.name)
                        .put("vendor", sensor.vendor)
                        .put("values", JSONArray())
                        .put("unit", unit)
                )
            }
        }

        return JSONObject()
            .put("sensors", out)
            .put("ts", System.currentTimeMillis())
    }
}

object MediaSessionController {

    private fun listenerComponent(context: Context): ComponentName =
        ComponentName(context, AirLinkNotificationListener::class.java)

    private fun stateLabel(state: Int?): String = when (state) {
        PlaybackState.STATE_PLAYING -> "playing"
        PlaybackState.STATE_PAUSED -> "paused"
        PlaybackState.STATE_BUFFERING, PlaybackState.STATE_CONNECTING -> "buffering"
        PlaybackState.STATE_STOPPED -> "stopped"
        PlaybackState.STATE_FAST_FORWARDING, PlaybackState.STATE_REWINDING -> "playing"
        else -> "none"
    }

    private fun encodeArtworkBase64(bmp: Bitmap?): String? {
        if (bmp == null) return null
        return try {
            val maxDim = 160
            val w = bmp.width.coerceAtLeast(1)
            val h = bmp.height.coerceAtLeast(1)
            val scale = minOf(1f, maxDim.toFloat() / maxOf(w, h))
            val scaled = if (scale < 1f) {
                Bitmap.createScaledBitmap(bmp, (w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1), true)
            } else {
                bmp
            }
            val baos = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 76, baos)
            if (scaled !== bmp) scaled.recycle()
            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        } catch (_: Throwable) {
            null
        }
    }

    private fun computePositionMs(ps: PlaybackState?): Long {
        if (ps == null || ps.position < 0L) return 0L
        var pos = ps.position
        if (ps.state == PlaybackState.STATE_PLAYING && ps.lastPositionUpdateTime > 0L) {
            val elapsed = SystemClock.elapsedRealtime() - ps.lastPositionUpdateTime
            if (elapsed > 0L) {
                pos += (elapsed * ps.playbackSpeed).toLong()
            }
        }
        return pos.coerceAtLeast(0L)
    }

    private fun pickSortedControllers(context: Context): List<MediaController> {
        val msm = context.getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
        val list = msm.getActiveSessions(listenerComponent(context))
        return list.sortedByDescending { c ->
            when (c.playbackState?.state) {
                PlaybackState.STATE_PLAYING -> 3
                PlaybackState.STATE_BUFFERING, PlaybackState.STATE_CONNECTING -> 2
                PlaybackState.STATE_PAUSED -> 1
                else -> 0
            }
        }
    }

    fun getState(context: Context): JSONObject {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val mediaVol = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        val mediaMax = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)

        if (!AirLinkNotificationListener.isEnabled(context)) {
            return JSONObject()
                .put("supported", true)
                .put("enabled", false)
                .put("reason", "Enable Notification Mirroring in AirLink app to read Now Playing media sessions.")
                .put("mediaVolume", mediaVol)
                .put("mediaMaxVolume", mediaMax)
                .put("active", JSONObject.NULL)
                .put("sessions", JSONArray())
                .put("ts", System.currentTimeMillis())
        }

        val controllers = try {
            pickSortedControllers(context)
        } catch (t: Throwable) {
            return JSONObject()
                .put("supported", true)
                .put("enabled", false)
                .put("reason", t.message ?: "Unable to query MediaSessionManager")
                .put("mediaVolume", mediaVol)
                .put("mediaMaxVolume", mediaMax)
                .put("active", JSONObject.NULL)
                .put("sessions", JSONArray())
                .put("ts", System.currentTimeMillis())
        }

        val pm = context.packageManager
        val sessionsArr = JSONArray()
        var activeObj: JSONObject? = null

        controllers.forEachIndexed { idx, ctrl ->
            val pkg = ctrl.packageName.orEmpty()
            val appName = try {
                val ai = pm.getApplicationInfo(pkg, 0)
                pm.getApplicationLabel(ai).toString()
            } catch (_: Throwable) {
                pkg
            }
            val md = ctrl.metadata
            val ps = ctrl.playbackState
            val title = md?.getString(MediaMetadata.METADATA_KEY_TITLE)
                ?: md?.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
                ?: ""
            val artist = md?.getString(MediaMetadata.METADATA_KEY_ARTIST)
                ?: md?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: md?.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE)
                ?: ""
            val album = md?.getString(MediaMetadata.METADATA_KEY_ALBUM).orEmpty()
            val durationMs = (md?.getLong(MediaMetadata.METADATA_KEY_DURATION) ?: 0L).coerceAtLeast(0L)
            val positionMs = computePositionMs(ps).let { if (durationMs > 0L) it.coerceAtMost(durationMs) else it }
            val actions = ps?.actions ?: 0L

            val item = JSONObject()
                .put("packageName", pkg)
                .put("appName", appName)
                .put("state", stateLabel(ps?.state))
                .put("title", title)
                .put("artist", artist)
                .put("album", album)
                .put("durationMs", durationMs)
                .put("positionMs", positionMs)
                .put("canPlay", (actions and PlaybackState.ACTION_PLAY) != 0L || (actions and PlaybackState.ACTION_PLAY_PAUSE) != 0L)
                .put("canPause", (actions and PlaybackState.ACTION_PAUSE) != 0L || (actions and PlaybackState.ACTION_PLAY_PAUSE) != 0L)
                .put("canNext", (actions and PlaybackState.ACTION_SKIP_TO_NEXT) != 0L)
                .put("canPrevious", (actions and PlaybackState.ACTION_SKIP_TO_PREVIOUS) != 0L)
                .put("canSeek", (actions and PlaybackState.ACTION_SEEK_TO) != 0L)

            if (idx == 0) {
                val artBmp = md?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
                    ?: md?.getBitmap(MediaMetadata.METADATA_KEY_ART)
                    ?: md?.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON)
                encodeArtworkBase64(artBmp)?.let { item.put("artworkBase64", it) }
                activeObj = item
            }
            sessionsArr.put(item)
        }

        return JSONObject()
            .put("supported", true)
            .put("enabled", true)
            .put("mediaVolume", mediaVol)
            .put("mediaMaxVolume", mediaMax)
            .put("active", activeObj ?: JSONObject.NULL)
            .put("sessions", sessionsArr)
            .put("ts", System.currentTimeMillis())
    }

    fun control(
        context: Context,
        action: String,
        packageName: String?,
        positionMs: Long?,
        volume: Int?
    ): JSONObject {
        if (action == "volume" && volume != null) {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
            am.setStreamVolume(AudioManager.STREAM_MUSIC, volume.coerceIn(0, max), 0)
            return getState(context)
        }

        if (!AirLinkNotificationListener.isEnabled(context)) {
            throw IllegalStateException("Enable Notification Mirroring in AirLink app to control phone media playback.")
        }

        val controllers = pickSortedControllers(context)
        val target = if (!packageName.isNullOrBlank()) {
            controllers.firstOrNull { it.packageName == packageName } ?: controllers.firstOrNull()
        } else {
            controllers.firstOrNull()
        } ?: throw IllegalStateException("No active media session found on phone")

        val tc = target.transportControls
        when (action.lowercase()) {
            "play" -> tc.play()
            "pause" -> tc.pause()
            "toggle" -> {
                if (target.playbackState?.state == PlaybackState.STATE_PLAYING) tc.pause() else tc.play()
            }
            "next" -> tc.skipToNext()
            "previous", "prev" -> tc.skipToPrevious()
            "stop" -> tc.stop()
            "seek" -> tc.seekTo((positionMs ?: 0L).coerceAtLeast(0L))
            else -> throw IllegalArgumentException("Unsupported media control action: $action")
        }

        try {
            Thread.sleep(90L)
        } catch (_: InterruptedException) {
        }
        return getState(context)
    }
}

object GalleryController {

    fun list(
        context: Context,
        category: String = "all",
        album: String? = null,
        query: String? = null,
        offset: Int = 0,
        limit: Int = 60
    ): JSONObject {
        val safeLimit = limit.coerceIn(1, 150)
        val safeOffset = offset.coerceAtLeast(0)
        val cleanQuery = query?.trim()?.lowercase().orEmpty()
        val cleanAlbum = album?.trim().orEmpty()

        val uri = MediaStore.Files.getContentUri("external")
        val projection = mutableListOf(
            MediaStore.Files.FileColumns._ID,
            MediaStore.Files.FileColumns.DISPLAY_NAME,
            MediaStore.Files.FileColumns.DATA,
            MediaStore.Files.FileColumns.MIME_TYPE,
            MediaStore.Files.FileColumns.SIZE,
            MediaStore.Files.FileColumns.DATE_MODIFIED,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            MediaStore.Files.FileColumns.WIDTH,
            MediaStore.Files.FileColumns.HEIGHT,
            MediaStore.Video.VideoColumns.DURATION,
            MediaStore.MediaColumns.BUCKET_DISPLAY_NAME
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projection.add(MediaStore.MediaColumns.RELATIVE_PATH)
        }

        val selection = "${MediaStore.Files.FileColumns.MEDIA_TYPE}=? OR ${MediaStore.Files.FileColumns.MEDIA_TYPE}=?"
        val selectionArgs = arrayOf(
            MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
            MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString()
        )
        val sortOrder = "${MediaStore.Files.FileColumns.DATE_MODIFIED} DESC"

        val albumCounts = LinkedHashMap<String, Int>()
        val matched = ArrayList<JSONObject>()

        context.contentResolver.query(uri, projection.toTypedArray(), selection, selectionArgs, sortOrder)?.use { cursor ->
            val idIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns._ID)
            val nameIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.DISPLAY_NAME)
            val dataIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.DATA)
            val mimeIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.MIME_TYPE)
            val sizeIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.SIZE)
            val modIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.DATE_MODIFIED)
            val typeIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.MEDIA_TYPE)
            val widthIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.WIDTH)
            val heightIdx = cursor.getColumnIndex(MediaStore.Files.FileColumns.HEIGHT)
            val durIdx = cursor.getColumnIndex(MediaStore.Video.VideoColumns.DURATION)
            val bucketIdx = cursor.getColumnIndex(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
            val relIdx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
            } else -1

            while (cursor.moveToNext()) {
                val mediaId = if (idIdx >= 0) cursor.getLong(idIdx) else continue
                val path = if (dataIdx >= 0) cursor.getString(dataIdx).orEmpty() else ""
                val name = if (nameIdx >= 0) cursor.getString(nameIdx).orEmpty() else File(path).name
                if (path.isBlank() || name.isBlank()) continue
                val mediaType = if (typeIdx >= 0) cursor.getInt(typeIdx) else 0
                val isVideo = mediaType == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
                val mime = if (mimeIdx >= 0) cursor.getString(mimeIdx).orEmpty() else ""
                val size = if (sizeIdx >= 0) cursor.getLong(sizeIdx) else 0L
                val modifiedSec = if (modIdx >= 0) cursor.getLong(modIdx) else 0L
                val width = if (widthIdx >= 0) cursor.getInt(widthIdx) else 0
                val height = if (heightIdx >= 0) cursor.getInt(heightIdx) else 0
                val durationMs = if (durIdx >= 0 && isVideo) cursor.getLong(durIdx) else 0L
                val bucketName = (if (bucketIdx >= 0) cursor.getString(bucketIdx).orEmpty() else "").ifBlank { "Other" }
                val relPath = if (relIdx >= 0) cursor.getString(relIdx).orEmpty() else ""

                albumCounts[bucketName] = (albumCounts[bucketName] ?: 0) + 1

                val lowerPath = path.lowercase()
                val lowerRel = relPath.lowercase()
                val lowerBucket = bucketName.lowercase()

                val catOk = when (category.lowercase()) {
                    "camera" -> lowerRel.contains("dcim/camera") || lowerPath.contains("/dcim/camera") || lowerBucket == "camera"
                    "screenshots" -> lowerRel.contains("screenshots") || lowerPath.contains("/screenshots") || lowerBucket == "screenshots"
                    "videos" -> isVideo
                    "downloads" -> lowerRel.contains("download") || lowerPath.contains("/download/") || lowerBucket == "download" || lowerBucket == "downloads"
                    else -> true
                }
                if (!catOk) continue
                if (cleanAlbum.isNotEmpty() && !bucketName.equals(cleanAlbum, ignoreCase = true)) continue
                if (cleanQuery.isNotEmpty() &&
                    !name.lowercase().contains(cleanQuery) &&
                    !lowerBucket.contains(cleanQuery) &&
                    !lowerPath.contains(cleanQuery)
                ) {
                    continue
                }

                matched.add(
                    JSONObject()
                        .put("id", mediaId)
                        .put("name", name)
                        .put("path", path)
                        .put("mime", mime.ifBlank { if (isVideo) "video/mp4" else "image/jpeg" })
                        .put("isVideo", isVideo)
                        .put("size", size)
                        .put("modifiedAt", modifiedSec * 1000L)
                        .put("width", width)
                        .put("height", height)
                        .put("durationMs", durationMs)
                        .put("album", bucketName)
                )
            }
        }

        val total = matched.size
        val endIdx = (safeOffset + safeLimit).coerceAtMost(total)
        val pageArr = JSONArray()
        if (safeOffset < total) {
            for (i in safeOffset until endIdx) {
                pageArr.put(matched[i])
            }
        }

        val albumsArr = JSONArray()
        albumCounts.entries
            .sortedByDescending { it.value }
            .take(40)
            .forEach { (albumName, count) ->
                albumsArr.put(JSONObject().put("name", albumName).put("count", count))
            }

        return JSONObject()
            .put("entries", pageArr)
            .put("albums", albumsArr)
            .put("totalCount", total)
            .put("offset", safeOffset)
            .put("hasMore", endIdx < total)
            .put("ts", System.currentTimeMillis())
    }

    fun delete(context: Context, paths: JSONArray?, ids: JSONArray?): JSONObject {
        var deleted = 0
        val extUri = MediaStore.Files.getContentUri("external")

        if (paths != null) {
            for (i in 0 until paths.length()) {
                val p = paths.optString(i, "").trim()
                if (p.isEmpty()) continue
                var ok = false
                try {
                    val f = File(p)
                    if (f.exists() && f.isFile && f.delete()) ok = true
                } catch (_: Throwable) {
                }
                try {
                    val rows = context.contentResolver.delete(
                        extUri,
                        "${MediaStore.MediaColumns.DATA}=?",
                        arrayOf(p)
                    )
                    if (rows > 0) ok = true
                } catch (_: Throwable) {
                }
                if (ok) deleted++
            }
        } else if (ids != null) {
            for (i in 0 until ids.length()) {
                val id = ids.optLong(i, -1L)
                if (id <= 0L) continue
                try {
                    val itemUri = ContentUris.withAppendedId(extUri, id)
                    if (context.contentResolver.delete(itemUri, null, null) > 0) {
                        deleted++
                    }
                } catch (_: Throwable) {
                }
            }
        }

        return JSONObject().put("deleted", deleted)
    }
}
