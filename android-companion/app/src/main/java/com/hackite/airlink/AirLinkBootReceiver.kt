package com.hackite.airlink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class AirLinkBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }
        if (!AirLinkBridgeEngine.canAutoConnect(context)) return

        if (AirLinkBridgeEngine.isSilentModeReady(context)) {
            AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(context.applicationContext)
        } else {
            val svcIntent = Intent(context, AirLinkService::class.java).apply {
                this.action = AirLinkService.ACTION_CONNECT_SAVED
            }
            try {
                ContextCompat.startForegroundService(context, svcIntent)
            } catch (_: Throwable) {
            }
        }
    }
}
