package com.android.airlink

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.content.ContextCompat

/**
 * Periodic Doze-resilient keepalive receiver that wakes AirLink after long idle
 * periods or OS process kills, rediscovers rotated tunnel URLs, and reconnects.
 */
class AirLinkKeepaliveReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        if (!AirLinkBridgeEngine.canAutoConnect(appCtx)) {
            cancel(appCtx)
            return
        }

        // Hold a brief WakeLock so Doze does not freeze the process before FGS / WebSocket reconnect completes
        val wl = try {
            val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AirLink:Keepalive")?.apply {
                setReferenceCounted(false)
                acquire(12_000L)
            }
        } catch (_: Throwable) {
            null
        }

        // Reschedule the next wakeup immediately so the chain continues even across Doze.
        scheduleNext(appCtx)

        val svcIntent = Intent(appCtx, AirLinkService::class.java).apply {
            action = AirLinkService.ACTION_CONNECT_SAVED
        }
        try {
            ContextCompat.startForegroundService(appCtx, svcIntent)
        } catch (_: Throwable) {
            AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(appCtx)
        } finally {
            try {
                if (wl?.isHeld == true) wl.release()
            } catch (_: Throwable) {
            }
        }
    }

    companion object {
        private const val REQUEST_CODE = 109
        private const val INTERVAL_MS = 5L * 60L * 1000L

        private fun pendingIntent(context: Context): PendingIntent {
            val intent = Intent(context.applicationContext, AirLinkKeepaliveReceiver::class.java)
            return PendingIntent.getBroadcast(
                context.applicationContext,
                REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        fun scheduleNext(context: Context, delayMs: Long = INTERVAL_MS) {
            val appCtx = context.applicationContext
            if (!AirLinkBridgeEngine.canAutoConnect(appCtx)) return
            try {
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                val triggerAt = SystemClock.elapsedRealtime() + delayMs
                val pi = pendingIntent(appCtx)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: Throwable) {
            }
        }

        fun cancel(context: Context) {
            try {
                val am = context.applicationContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                am.cancel(pendingIntent(context))
            } catch (_: Throwable) {
            }
        }
    }
}
