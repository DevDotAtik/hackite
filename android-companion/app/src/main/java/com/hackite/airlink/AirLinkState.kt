package com.hackite.airlink

import android.content.Intent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

enum class ConnectionState {
    DISCONNECTED,
    CONNECTING,
    STANDBY,
    PAIRED,
    ERROR,
}

data class AirLinkUiState(
    val connectionState: ConnectionState = ConnectionState.DISCONNECTED,
    val relayUrl: String = "",
    val pin: String = "",
    val statusMessage: String = "Ready to pair with Cyber Bench AirLink",
    val screenProjectionGranted: Boolean = false,
    val offlineQueueCount: Int = 0,
    val logs: List<String> = emptyList(),
)

object AirLinkState {
    private val _ui = MutableStateFlow(AirLinkUiState())
    val ui: StateFlow<AirLinkUiState> = _ui.asStateFlow()

    @Volatile
    var projectionResultCode: Int = 0

    @Volatile
    var projectionResultData: Intent? = null

    @Volatile
    var onProjectionResultCallback: ((Boolean) -> Unit)? = null

    @Volatile
    var notificationEventSink: ((String, JSONObject) -> Unit)? = null

    @Volatile
    var notificationServiceRef: AirLinkNotificationListener? = null

    @Volatile
    var hasAppFocus: Boolean = false

    val recentNotifications = ConcurrentHashMap<String, JSONObject>()

    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    fun updateConnection(state: ConnectionState, message: String) {
        _ui.value = _ui.value.copy(connectionState = state, statusMessage = message)
        addLog("[${state.name}] $message")
    }

    fun setEndpoint(relayUrl: String, pin: String) {
        _ui.value = _ui.value.copy(relayUrl = relayUrl, pin = pin)
    }

    fun updateOfflineQueueCount(count: Int) {
        _ui.value = _ui.value.copy(offlineQueueCount = count)
    }

    fun setProjectionGrant(resultCode: Int, data: Intent?) {
        projectionResultCode = resultCode
        projectionResultData = data
        val granted = data != null
        _ui.value = _ui.value.copy(screenProjectionGranted = granted)
        if (granted) {
            addLog("Screen capture permission granted")
        }
        onProjectionResultCallback?.invoke(granted)
        onProjectionResultCallback = null
    }

    fun addLog(entry: String) {
        val stamp = timeFmt.format(Date())
        val updated = (listOf("$stamp $entry") + _ui.value.logs).take(40)
        _ui.value = _ui.value.copy(logs = updated)
    }

    fun clearProjectionGrant() {
        projectionResultCode = 0
        projectionResultData = null
        _ui.value = _ui.value.copy(screenProjectionGranted = false)
    }
}
