package com.hackite.airlink

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Ephemeral 1x1-style translucent bridge Activity used only when Android 14/15
 * requires an active foreground window to grant FOREGROUND_SERVICE_TYPE_CAMERA
 * and Camera2 access from the background (unlocked via SYSTEM_ALERT_WINDOW BAL exemption).
 */
class CameraBridgeActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
        }
        window.addFlags(
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        )
        window.setLayout(1, 1)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overridePendingTransition(0, 0)
        } else {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        }
        activeRef = WeakReference(this)
    }

    override fun onResume() {
        super.onResume()
        activeRef = WeakReference(this)
        readyLatch?.countDown()
    }

    override fun onDestroy() {
        if (activeRef?.get() === this) {
            activeRef = null
        }
        readyLatch?.countDown()
        super.onDestroy()
    }

    companion object {
        @Volatile
        private var activeRef: WeakReference<CameraBridgeActivity>? = null

        @Volatile
        var readyLatch: CountDownLatch? = null

        fun awaitReady(timeoutMs: Long = 2500L): Boolean {
            if (activeRef?.get() != null) return true
            return try {
                readyLatch?.await(timeoutMs, TimeUnit.MILLISECONDS) == true && activeRef?.get() != null
            } catch (_: InterruptedException) {
                false
            }
        }

        fun dismiss() {
            val act = activeRef?.get() ?: return
            act.runOnUiThread {
                try {
                    act.finish()
                } catch (_: Throwable) {
                }
            }
        }
    }
}
