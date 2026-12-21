package com.android.airlink

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Short-lived foreground service used strictly while Camera, Screen Mirror,
 * or Microphone streaming/recording is actively running (required by Android 14+).
 * Normal background bridge operation never starts this service as foreground, so no
 * mobile notification or active-app alert is shown.
 */
class AirLinkService : Service() {

    private var lastFgsType = -1
    private var foregroundStarted = false

    override fun onCreate() {
        super.onCreate()
        clearExistingNotifications(deleteSilentChannel = false)
        AirLinkBridgeEngine.ensureInitialized(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            if (AirLinkBridgeEngine.canAutoConnect(this)) {
                AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(this)
            }
            stopForegroundAndSelf()
            return START_NOT_STICKY
        }

        when (intent.action) {
            ACTION_DEMOTE_SILENT -> {
                stopForegroundAndSelf()
                clearExistingNotifications(deleteSilentChannel = true)
                return START_NOT_STICKY
            }
            ACTION_PROMOTE_MEDIA -> {
                val includeCamera = intent.getBooleanExtra(EXTRA_MEDIA_CAMERA, false)
                val includeProj = intent.getBooleanExtra(EXTRA_MEDIA_PROJECTION, false)
                val includeMic = intent.getBooleanExtra(EXTRA_MEDIA_MIC, false)
                val includeLocation = intent.getBooleanExtra(EXTRA_MEDIA_LOCATION, false)
                promoteForeground(
                    includeCamera = includeCamera,
                    includeProjection = includeProj,
                    includeMic = includeMic,
                    includeLocation = includeLocation
                )
                AirLinkBridgeEngine.mediaPromoteLatch?.countDown()
                return START_NOT_STICKY
            }
            ACTION_CONNECT -> {
                val url = intent.getStringExtra(EXTRA_RELAY_URL).orEmpty()
                val pin = intent.getStringExtra(EXTRA_PIN).orEmpty()
                val token = intent.getStringExtra(EXTRA_TOKEN).orEmpty()
                AirLinkBridgeEngine.startPairing(this, url, pin, token)
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_CONNECT_SAVED -> {
                val url = intent.getStringExtra(EXTRA_RELAY_URL).orEmpty()
                AirLinkBridgeEngine.startSaved(this, url)
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_FORGET_SAVED -> {
                AirLinkBridgeEngine.forgetSaved(this)
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_DISCONNECT -> {
                AirLinkBridgeEngine.disconnect(this, "Disconnected by operator")
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_PUSH_CLIPBOARD -> {
                AirLinkBridgeEngine.pushClipboard(this)
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
            ACTION_PUSH_LOCATION -> {
                AirLinkBridgeEngine.pushLocationNow(this, "phone_push")
                stopForegroundAndSelf()
                return START_NOT_STICKY
            }
        }
        stopForegroundAndSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        foregroundStarted = false
        lastFgsType = -1
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
        }
        clearExistingNotifications(deleteSilentChannel = true)
        super.onDestroy()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (AirLinkBridgeEngine.canAutoConnect(this)) {
            AirLinkKeepaliveReceiver.scheduleNext(this, delayMs = 5_000L)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun stopForegroundAndSelf() {
        foregroundStarted = false
        lastFgsType = -1
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
        }
        stopSelf()
    }

    private fun clearExistingNotifications(deleteSilentChannel: Boolean) {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.cancel(NOTIF_ID)
            nm.cancelAll()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    nm.deleteNotificationChannel("airlink_bridge")
                } catch (_: Throwable) {
                }
                if (deleteSilentChannel) {
                    try {
                        nm.deleteNotificationChannel(CHANNEL_ID)
                    } catch (_: Throwable) {
                    }
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "System Sync",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = ""
                setShowBadge(false)
                setSound(null, null)
                enableLights(false)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_SECRET
            }
            val nm = getSystemService(NotificationManager::class.java)
            try {
                nm.deleteNotificationChannel("airlink_bridge")
            } catch (_: Throwable) {
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun promoteForeground(
        includeCamera: Boolean,
        includeProjection: Boolean,
        includeMic: Boolean = false,
        includeLocation: Boolean = false
    ) {
        createNotificationChannel()
        var fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        } else {
            0
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && includeCamera) {
            fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && includeProjection && AirLinkState.projectionResultData != null) {
            fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && includeMic) {
            fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && includeLocation && LocationController.hasAnyLocation(this)) {
            fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        }

        if (foregroundStarted && fgsType == lastFgsType && !includeCamera && !includeProjection && !includeMic && !includeLocation) {
            return
        }
        lastFgsType = fgsType
        foregroundStarted = true

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("")
            .setContentText("")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(false)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setLocalOnly(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
            .build()

        try {
            ServiceCompat.startForeground(this, NOTIF_ID, notification, fgsType)
        } catch (t: Throwable) {
            if (includeCamera || includeProjection || includeMic) {
                val label = when {
                    includeCamera -> "Camera"
                    includeMic -> "Microphone"
                    else -> "Screen"
                }
                AirLinkBridgeEngine.mediaPromoteError =
                    "Background $label blocked by Android — enable 'Background Camera & Screen (Overlay)' in Find My Device app. (${t.message})"
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceCompat.startForeground(
                        this,
                        NOTIF_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    )
                } else {
                    startForeground(NOTIF_ID, notification)
                }
            } catch (_: Throwable) {
            }
        }
    }

    companion object {
        const val PREFS_NAME = "airlink_prefs"
        const val PREF_WS_URL = "ws_url"
        const val PREF_PIN = "pin"
        const val PREF_DEVICE_ID = "device_id"
        const val PREF_DEVICE_SECRET = "device_secret"
        const val PREF_AUTO_CONNECT = "auto_connect"
        const val PREF_LOC_AUTO_BEACON = "loc_auto_beacon"
        const val PREF_LOC_LOST_MODE = "loc_lost_mode"
        const val PREF_LOC_INTERVAL_SEC = "loc_interval_sec"

        const val CHANNEL_ID = "airlink_bridge_silent"
        const val NOTIF_ID = 4101
        const val ACTION_CONNECT = "com.android.airlink.CONNECT"
        const val ACTION_CONNECT_SAVED = "com.android.airlink.CONNECT_SAVED"
        const val ACTION_FORGET_SAVED = "com.android.airlink.FORGET_SAVED"
        const val ACTION_DISCONNECT = "com.android.airlink.DISCONNECT"
        const val ACTION_PUSH_CLIPBOARD = "com.android.airlink.PUSH_CLIPBOARD"
        const val ACTION_PUSH_LOCATION = "com.android.airlink.PUSH_LOCATION"
        const val ACTION_PROMOTE_MEDIA = "com.android.airlink.PROMOTE_MEDIA"
        const val ACTION_DEMOTE_SILENT = "com.android.airlink.DEMOTE_SILENT"
        const val EXTRA_RELAY_URL = "relay_url"
        const val EXTRA_PIN = "pin"
        const val EXTRA_TOKEN = "token"
        const val EXTRA_MEDIA_CAMERA = "media_camera"
        const val EXTRA_MEDIA_PROJECTION = "media_projection"
        const val EXTRA_MEDIA_MIC = "media_mic"
        const val EXTRA_MEDIA_LOCATION = "media_location"
        const val EXTRA_MEDIA_TEXT = "media_text"
    }
}
