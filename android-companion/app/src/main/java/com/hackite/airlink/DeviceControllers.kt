package com.hackite.airlink

import android.Manifest
import android.app.ActivityManager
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
import android.os.StatFs
import android.os.SystemClock
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.Settings
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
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

    private fun rootDir(context: Context): File {
        val ext = Environment.getExternalStorageDirectory()
        return if (ext.exists() && ext.canRead()) ext else (context.getExternalFilesDir(null) ?: context.filesDir)
    }

    private fun resolveSafe(context: Context, requestedPath: String?): File {
        val root = rootDir(context)
        if (requestedPath.isNullOrBlank()) return root
        val candidate = File(requestedPath)
        return if (candidate.isAbsolute) candidate else File(root, requestedPath)
    }

    fun list(context: Context, requestedPath: String?): JSONObject {
        val root = rootDir(context)
        val dir = resolveSafe(context, requestedPath)
        if (!dir.exists() || !dir.isDirectory) {
            throw IllegalArgumentException("Directory does not exist or is inaccessible: ${dir.absolutePath}")
        }
        val children = dir.listFiles()?.toList().orEmpty()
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

    fun mkdir(path: String): JSONObject {
        val dir = File(path)
        if (!dir.exists() && !dir.mkdirs()) {
            throw IllegalStateException("Unable to create folder: $path")
        }
        return JSONObject().put("created", true).put("path", dir.absolutePath)
    }

    fun delete(path: String): JSONObject {
        val target = File(path)
        if (!target.exists()) throw IllegalArgumentException("Path does not exist: $path")
        val ok = target.deleteRecursively()
        if (!ok) throw IllegalStateException("Failed to delete: $path")
        return JSONObject().put("deleted", true).put("path", path)
    }

    fun readChunk(path: String, offset: Long, length: Int): JSONObject {
        val file = File(path)
        if (!file.exists() || !file.isFile) {
            throw IllegalArgumentException("File not found: $path")
        }
        val total = file.length()
        val safeLen = length.coerceIn(1, 512 * 1024)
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

    fun writeChunk(
        path: String,
        offset: Long,
        dataBase64: String,
        truncate: Boolean,
        finish: Boolean,
    ): JSONObject {
        val file = File(path)
        file.parentFile?.mkdirs()
        val bytes = if (dataBase64.isEmpty()) ByteArray(0) else Base64.decode(dataBase64, Base64.DEFAULT)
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
