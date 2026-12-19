package com.android.airlink

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.WindowManager
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Ephemeral 1x1 translucent Activity that briefly acquires window focus so
 * Android 10+ allows reading ClipboardManager.primaryClip, then closes instantly.
 */
class ClipboardBridgeActivity : Activity() {

    private var captured = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
        }
        window.addFlags(
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
        )
        window.setGravity(Gravity.TOP or Gravity.START)
        window.setLayout(1, 1)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overridePendingTransition(0, 0)
        } else {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !captured) {
            captured = true
            try {
                pendingResult = ClipboardController.readStatus(this)
            } catch (_: Throwable) {
            } finally {
                resultLatch?.countDown()
                finish()
                @Suppress("DEPRECATION")
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    overridePendingTransition(0, 0)
                }
            }
        }
    }

    override fun onDestroy() {
        resultLatch?.countDown()
        super.onDestroy()
    }

    companion object {
        @Volatile
        private var pendingResult: JSONObject? = null

        @Volatile
        private var resultLatch: CountDownLatch? = null

        fun captureWithInstantFocus(context: Context, timeoutMs: Long = 1800L): JSONObject {
            val latch = CountDownLatch(1)
            pendingResult = null
            resultLatch = latch

            try {
                val intent = Intent(context.applicationContext, ClipboardBridgeActivity::class.java).apply {
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_NO_ANIMATION or
                            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                    )
                }
                context.applicationContext.startActivity(intent)
                latch.await(timeoutMs, TimeUnit.MILLISECONDS)
            } catch (_: Throwable) {
            } finally {
                resultLatch = null
            }

            return pendingResult ?: ClipboardController.readStatus(context)
        }
    }
}
