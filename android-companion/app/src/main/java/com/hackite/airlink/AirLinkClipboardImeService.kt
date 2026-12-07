package com.hackite.airlink

import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.inputmethodservice.InputMethodService
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Optional InputMethodService ("AirLink Clipboard Keyboard").
 *
 * On Android 10+ (API 29+), the active Input Method is explicitly permitted by Android
 * to observe and read ClipboardManager in the background whenever the user copies text,
 * without requiring AirLink to be open in the foreground.
 */
class AirLinkClipboardImeService : InputMethodService() {

    private var clipboardManager: ClipboardManager? = null
    private var statusTextView: TextView? = null
    private var previewTextView: TextView? = null

    private val clipListener = ClipboardManager.OnPrimaryClipChangedListener {
        AirLinkBridgeEngine.pushClipboardIfChanged(this, "ime")
        refreshUi()
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        AirLinkBridgeEngine.ensureInitialized(applicationContext)
        AirLinkBridgeEngine.connectFromSavedPrefsIfEnabled(applicationContext)
        try {
            clipboardManager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            clipboardManager?.addPrimaryClipChangedListener(clipListener)
        } catch (_: Throwable) {
        }
        AirLinkBridgeEngine.pushClipboardIfChanged(this, "ime")
        AirLinkState.addLog("AirLink Clipboard Keyboard (IME) active")
    }

    override fun onDestroy() {
        try {
            clipboardManager?.removePrimaryClipChangedListener(clipListener)
        } catch (_: Throwable) {
        }
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)
        AirLinkBridgeEngine.pushClipboardIfChanged(this, "ime")
        refreshUi()
    }

    override fun onWindowShown() {
        super.onWindowShown()
        AirLinkBridgeEngine.pushClipboardIfChanged(this, "ime")
        refreshUi()
    }

    override fun onCreateInputView(): View {
        val density = resources.displayMetrics.density
        val padH = (12 * density).toInt()
        val padV = (10 * density).toInt()
        val gap = (8 * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#080A09"))
            setPadding(padH, padV, padH, padV)
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val statusView = TextView(this).apply {
            text = "AIRLINK AUTO CLIPBOARD"
            setTextColor(Color.parseColor("#A3FF6F"))
            textSize = 11f
            typeface = Typeface.MONOSPACE
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        statusTextView = statusView

        val switchBtn = makeChipButton("SWITCH KEYBOARD", "#45D6FF", "#0C100E") {
            try {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.showInputMethodPicker()
            } catch (_: Throwable) {
            }
        }

        headerRow.addView(statusView)
        headerRow.addView(switchBtn)

        val previewView = TextView(this).apply {
            setBackgroundColor(Color.parseColor("#030404"))
            setTextColor(Color.parseColor("#E6F0E8"))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setPadding(padH, (8 * density).toInt(), padH, (8 * density).toInt())
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            lp.topMargin = gap
            lp.bottomMargin = gap
            layoutParams = lp
        }
        previewTextView = previewView

        val actionsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val syncBtn = makeChipButton("SYNC NOW", "#A3FF6F", "#030404", weight = 1f) {
            AirLinkBridgeEngine.pushClipboard(this)
            refreshUi()
        }
        val pasteBtn = makeChipButton("PASTE", "#E6F0E8", "#0C100E", weight = 1f, leftMargin = gap) {
            val clip = ClipboardController.getText(this)
            if (clip.isNotEmpty()) {
                currentInputConnection?.commitText(clip, 1)
            }
        }
        val delBtn = makeChipButton("DEL", "#E6F0E8", "#0C100E", weight = 0.6f, leftMargin = gap) {
            currentInputConnection?.deleteSurroundingText(1, 0)
        }
        val enterBtn = makeChipButton("ENTER", "#E6F0E8", "#0C100E", weight = 0.7f, leftMargin = gap) {
            sendDownUpKeyEvents(KeyEvent.KEYCODE_ENTER)
        }

        actionsRow.addView(syncBtn)
        actionsRow.addView(pasteBtn)
        actionsRow.addView(delBtn)
        actionsRow.addView(enterBtn)

        root.addView(headerRow)
        root.addView(previewView)
        root.addView(actionsRow)

        refreshUi()
        return root
    }

    private fun makeChipButton(
        label: String,
        textColorHex: String,
        bgColorHex: String,
        weight: Float = 0f,
        leftMargin: Int = 0,
        onClick: () -> Unit
    ): Button {
        val density = resources.displayMetrics.density
        val shape = GradientDrawable().apply {
            setColor(Color.parseColor(bgColorHex))
            cornerRadius = 4 * density
            setStroke((1 * density).toInt(), Color.parseColor("#1F2A23"))
        }
        return Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(Color.parseColor(textColorHex))
            textSize = 11f
            typeface = Typeface.MONOSPACE
            background = shape
            minHeight = (36 * density).toInt()
            minimumHeight = (36 * density).toInt()
            setPadding((10 * density).toInt(), (4 * density).toInt(), (10 * density).toInt(), (4 * density).toInt())
            if (weight > 0f) {
                val lp = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight)
                lp.leftMargin = leftMargin
                layoutParams = lp
            }
            setOnClickListener { onClick() }
        }
    }

    private fun refreshUi() {
        val status = statusTextView
        val preview = previewTextView
        if (status == null && preview == null) return
        val conn = AirLinkState.ui.value.connectionState
        status?.text = when (conn) {
            ConnectionState.PAIRED, ConnectionState.STANDBY -> "AIRLINK AUTO CLIPBOARD · CONNECTED"
            ConnectionState.CONNECTING -> "AIRLINK AUTO CLIPBOARD · CONNECTING..."
            else -> "AIRLINK AUTO CLIPBOARD · OFFLINE"
        }
        val clip = ClipboardController.getText(this)
        preview?.text = if (clip.isNotBlank()) clip else "(Clipboard is empty)"
    }

    companion object {
        @Volatile
        var instance: AirLinkClipboardImeService? = null

        fun componentName(context: Context): ComponentName {
            return ComponentName(context, AirLinkClipboardImeService::class.java)
        }

        fun isEnabled(context: Context): Boolean {
            return try {
                val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                val targetPkg = context.packageName
                val targetCls = AirLinkClipboardImeService::class.java.name
                imm.enabledInputMethodList.any {
                    it.packageName == targetPkg && it.serviceName == targetCls
                }
            } catch (_: Throwable) {
                false
            }
        }

        fun isSelected(context: Context): Boolean {
            if (instance != null) return true
            return try {
                val selected = Settings.Secure.getString(
                    context.contentResolver,
                    Settings.Secure.DEFAULT_INPUT_METHOD
                ).orEmpty()
                val full = componentName(context).flattenToString()
                val short = componentName(context).flattenToShortString()
                selected.equals(full, ignoreCase = true) || selected.equals(short, ignoreCase = true)
            } catch (_: Throwable) {
                false
            }
        }
    }
}
