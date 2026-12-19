package com.android.airlink

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.ImageReader
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.DisplayMetrics
import android.util.Size
import android.view.Surface
import android.view.WindowManager
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class CameraStreamer(private val context: Context) {
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var mediaRecorder: MediaRecorder? = null
    private var mp4File: File? = null
    private var mp4StartedAt: Long = 0L
    private var mp4HasAudio: Boolean = false
    private val running = AtomicBoolean(false)
    private val lastFrameAt = AtomicLong(0L)
    @Volatile
    private var latestFrame: JSONObject? = null
    @Volatile
    private var activeFacing: String = "back"

    @SuppressLint("MissingPermission")
    fun start(
        facing: String,
        fps: Int,
        quality: Int,
        maxDimension: Int = 720,
        skipInitialFrames: Int = 0,
        recordMp4: Boolean = false,
        withAudio: Boolean = false,
        onError: ((String) -> Unit)? = null,
        onFrame: (JSONObject) -> Unit
    ) {
        stop()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Camera permission not granted in AirLink Companion app")
        }

        val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val cameraId = selectCameraId(cm, facing)
            ?: throw IllegalStateException("No $facing camera available")
        val targetSize = chooseJpegSize(cm, cameraId, maxDimension)
        val jpegOrientation = resolveJpegOrientation(cm, cameraId)
        val intervalMs = (1000L / fps.coerceIn(1, 15)).coerceAtLeast(66L)
        val jpegQuality = quality.coerceIn(20, 95).toByte()

        val ht = HandlerThread("AirLinkCamera").apply { start() }
        val h = Handler(ht.looper)
        thread = ht
        handler = h
        activeFacing = facing
        latestFrame = null
        running.set(true)

        var seenFrames = 0
        val reader = ImageReader.newInstance(targetSize.width, targetSize.height, ImageFormat.JPEG, 2)
        imageReader = reader

        var recorderSurface: Surface? = null
        if (recordMp4) {
            try {
                val moviesRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
                val outDir = if (moviesRoot != null && (moviesRoot.exists() || moviesRoot.mkdirs()) && moviesRoot.canWrite()) {
                    File(moviesRoot, "AirLink")
                } else {
                    File(context.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: context.filesDir, "AirLink")
                }
                outDir.mkdirs()
                val outFile = File(outDir, "airlink_cam_${System.currentTimeMillis()}.mp4")
                val hasMicPerm = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                    PackageManager.PERMISSION_GRANTED
                val recordAudio = withAudio && hasMicPerm
                val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    MediaRecorder(context)
                } else {
                    @Suppress("DEPRECATION")
                    MediaRecorder()
                }
                if (recordAudio) {
                    mr.setAudioSource(MediaRecorder.AudioSource.MIC)
                }
                mr.setVideoSource(MediaRecorder.VideoSource.SURFACE)
                mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                val recW = (targetSize.width / 16) * 16
                val recH = (targetSize.height / 16) * 16
                mr.setVideoSize(recW.coerceAtLeast(320), recH.coerceAtLeast(240))
                mr.setVideoFrameRate(24)
                mr.setVideoEncodingBitRate(2_200_000)
                mr.setVideoEncoder(MediaRecorder.VideoEncoder.H264)
                if (recordAudio) {
                    mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                    mr.setAudioSamplingRate(44100)
                    mr.setAudioEncodingBitRate(96000)
                    mr.setAudioChannels(1)
                }
                mr.setOrientationHint(jpegOrientation)
                mr.setOutputFile(outFile.absolutePath)
                mr.prepare()
                mediaRecorder = mr
                mp4File = outFile
                mp4HasAudio = recordAudio
                mp4StartedAt = System.currentTimeMillis()
                recorderSurface = mr.surface
            } catch (_: Throwable) {
                try {
                    mediaRecorder?.reset()
                    mediaRecorder?.release()
                } catch (_: Throwable) {
                }
                mediaRecorder = null
                mp4File?.delete()
                mp4File = null
                recorderSurface = null
            }
        }
        reader.setOnImageAvailableListener({ r ->
            val img = try {
                r.acquireLatestImage()
            } catch (_: Throwable) {
                null
            } ?: return@setOnImageAvailableListener

            try {
                if (!running.get()) return@setOnImageAvailableListener
                seenFrames += 1
                if (seenFrames <= skipInitialFrames) return@setOnImageAvailableListener
                val now = System.currentTimeMillis()
                if (now - lastFrameAt.get() < intervalMs) return@setOnImageAvailableListener
                lastFrameAt.set(now)

                val buf = img.planes[0].buffer
                val bytes = ByteArray(buf.remaining())
                buf.get(bytes)
                val payload = JSONObject()
                    .put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    .put("width", img.width)
                    .put("height", img.height)
                    .put("facing", facing)
                    .put("ts", now)
                latestFrame = payload
                onFrame(payload)
            } finally {
                img.close()
            }
        }, h)

        cm.openCamera(cameraId, object : CameraDevice.StateCallback() {
            override fun onOpened(camera: CameraDevice) {
                if (!running.get()) {
                    camera.close()
                    return
                }
                cameraDevice = camera
                try {
                    val surface = reader.surface
                    val targets = mutableListOf(surface)
                    recorderSurface?.let { targets.add(it) }
                    val sessionCallback = object : CameraCaptureSession.StateCallback() {
                        override fun onConfigured(session: CameraCaptureSession) {
                            if (!running.get()) {
                                session.close()
                                return
                            }
                            captureSession = session
                            try {
                                val template = if (recorderSurface != null) {
                                    CameraDevice.TEMPLATE_RECORD
                                } else {
                                    CameraDevice.TEMPLATE_PREVIEW
                                }
                                val req = camera.createCaptureRequest(template).apply {
                                    for (t in targets) addTarget(t)
                                    set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                                    set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                                    set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO)
                                    set(CaptureRequest.JPEG_ORIENTATION, jpegOrientation)
                                    set(CaptureRequest.JPEG_QUALITY, jpegQuality)
                                }.build()
                                session.setRepeatingRequest(req, null, h)
                                if (recorderSurface != null) {
                                    try {
                                        mediaRecorder?.start()
                                        mp4StartedAt = System.currentTimeMillis()
                                    } catch (_: Throwable) {
                                    }
                                }
                            } catch (t: Throwable) {
                                onError?.invoke(t.message ?: "Failed to start camera preview")
                                stop()
                            }
                        }

                        override fun onConfigureFailed(session: CameraCaptureSession) {
                            onError?.invoke("Camera capture session configuration failed")
                            stop()
                        }
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        val config = SessionConfiguration(
                            SessionConfiguration.SESSION_REGULAR,
                            targets.map { OutputConfiguration(it) },
                            { runnable -> h.post(runnable) },
                            sessionCallback
                        )
                        camera.createCaptureSession(config)
                    } else {
                        @Suppress("DEPRECATION")
                        camera.createCaptureSession(targets, sessionCallback, h)
                    }
                } catch (t: Throwable) {
                    onError?.invoke(t.message ?: "Camera session setup failed")
                    stop()
                }
            }

            override fun onDisconnected(camera: CameraDevice) {
                camera.close()
                onError?.invoke("Camera disconnected")
                stop()
            }

            override fun onError(camera: CameraDevice, error: Int) {
                camera.close()
                val msg = when (error) {
                    CameraDevice.StateCallback.ERROR_CAMERA_IN_USE -> "Camera is currently in use by another app"
                    CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE -> "Maximum cameras already open"
                    CameraDevice.StateCallback.ERROR_CAMERA_DISABLED ->
                        "Camera disabled by policy or background restriction (enable 'Background Camera & Screen (Overlay)' in AirLink app)"
                    CameraDevice.StateCallback.ERROR_CAMERA_DEVICE -> "Camera device error"
                    CameraDevice.StateCallback.ERROR_CAMERA_SERVICE -> "Android camera service error"
                    else -> "Camera open failed (code $error)"
                }
                onError?.invoke(msg)
                stop()
            }
        }, h)
    }

    fun captureSnapshot(facing: String, quality: Int): JSONObject {
        if (running.get() && activeFacing == facing) {
            latestFrame?.let { return JSONObject(it.toString()) }
            val deadline = System.currentTimeMillis() + 2500L
            while (running.get() && System.currentTimeMillis() < deadline) {
                latestFrame?.let { return JSONObject(it.toString()) }
                try {
                    Thread.sleep(60L)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }

        val latch = CountDownLatch(1)
        var captured: JSONObject? = null
        var errMsg: String? = null

        try {
            start(
                facing = facing,
                fps = 15,
                quality = quality,
                maxDimension = 1280,
                skipInitialFrames = 2,
                onError = { err ->
                    if (errMsg == null) errMsg = err
                    latch.countDown()
                }
            ) { frame ->
                if (captured == null) {
                    captured = frame
                    latch.countDown()
                }
            }
            latch.await(8, TimeUnit.SECONDS)
        } catch (t: Throwable) {
            errMsg = t.message
        } finally {
            stop()
        }

        return captured ?: throw IllegalStateException(errMsg ?: "Timed out capturing camera frame")
    }

    fun stop(): JSONObject? {
        running.set(false)
        latestFrame = null
        try {
            captureSession?.close()
        } catch (_: Throwable) {
        }
        captureSession = null
        try {
            cameraDevice?.close()
        } catch (_: Throwable) {
        }
        cameraDevice = null
        try {
            imageReader?.close()
        } catch (_: Throwable) {
        }
        imageReader = null

        var recordedMeta: JSONObject? = null
        val mr = mediaRecorder
        val file = mp4File
        val started = mp4StartedAt
        val hasAud = mp4HasAudio
        mediaRecorder = null
        mp4File = null
        mp4StartedAt = 0L
        mp4HasAudio = false
        if (mr != null) {
            try {
                mr.stop()
            } catch (_: Throwable) {
            }
            try {
                mr.reset()
            } catch (_: Throwable) {
            }
            try {
                mr.release()
            } catch (_: Throwable) {
            }
            if (file != null && file.exists() && file.length() > 1024L) {
                val now = System.currentTimeMillis()
                recordedMeta = JSONObject()
                    .put("id", "$now-mp4")
                    .put("path", file.absolutePath)
                    .put("fileName", file.name)
                    .put("sizeBytes", file.length())
                    .put("durationMs", (now - started).coerceAtLeast(500L))
                    .put("hasAudio", hasAud)
                    .put("ts", now)
            } else {
                file?.delete()
            }
        }

        try {
            thread?.quitSafely()
        } catch (_: Throwable) {
        }
        thread = null
        handler = null
        return recordedMeta
    }

    private fun selectCameraId(cm: CameraManager, facing: String): String? {
        val desired = if (facing == "front") {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }
        for (id in cm.cameraIdList) {
            val chars = cm.getCameraCharacteristics(id)
            if (chars.get(CameraCharacteristics.LENS_FACING) == desired) return id
        }
        return cm.cameraIdList.firstOrNull()
    }

    private fun resolveJpegOrientation(cm: CameraManager, cameraId: String): Int {
        return try {
            val chars = cm.getCameraCharacteristics(cameraId)
            val sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
            val lensFacing = chars.get(CameraCharacteristics.LENS_FACING) ?: CameraCharacteristics.LENS_FACING_BACK
            @Suppress("DEPRECATION")
            val rotation = (context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)
                ?.defaultDisplay?.rotation ?: Surface.ROTATION_0
            val deviceDegrees = when (rotation) {
                Surface.ROTATION_0 -> 0
                Surface.ROTATION_90 -> 90
                Surface.ROTATION_180 -> 180
                Surface.ROTATION_270 -> 270
                else -> 0
            }
            if (lensFacing == CameraCharacteristics.LENS_FACING_FRONT) {
                (sensorOrientation + deviceDegrees) % 360
            } else {
                (sensorOrientation - deviceDegrees + 360) % 360
            }
        } catch (_: Throwable) {
            0
        }
    }

    private fun chooseJpegSize(cm: CameraManager, cameraId: String, maxWidth: Int): Size {
        val chars = cm.getCameraCharacteristics(cameraId)
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        val sizes = map?.getOutputSizes(ImageFormat.JPEG) ?: return Size(640, 480)
        return sizes
            .filter { it.width <= maxWidth && it.height <= maxWidth }
            .maxByOrNull { it.width * it.height }
            ?: sizes.minByOrNull { it.width * it.height }
            ?: Size(640, 480)
    }
}

class ScreenMirrorStreamer(private val context: Context) {
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var projection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private val running = AtomicBoolean(false)
    private val lastFrameAt = AtomicLong(0L)
    @Volatile
    private var latestFrame: JSONObject? = null
    @Volatile
    private var activeFacing: String = "back"
    @Volatile
    private var lastFramePayload: JSONObject? = null

    fun lastFrame(): JSONObject? = lastFramePayload

    fun captureScreenshot(
        resultCode: Int,
        resultData: Intent,
        quality: Int = 82,
        maxWidth: Int = 1080
    ): JSONObject {
        val latch = CountDownLatch(1)
        var captured: JSONObject? = null
        var stoppedUnexpectedly = false

        try {
            start(
                resultCode = resultCode,
                resultData = resultData,
                fps = 8,
                quality = quality,
                maxWidth = maxWidth,
                onFrame = { frame ->
                    if (captured == null) {
                        captured = frame
                        latch.countDown()
                    }
                },
                onStopped = {
                    stoppedUnexpectedly = true
                    latch.countDown()
                }
            )
            latch.await(6, TimeUnit.SECONDS)
        } finally {
            stop()
        }

        return captured ?: throw IllegalStateException(
            if (stoppedUnexpectedly) "Screen capture session ended before a frame was captured"
            else "Timed out capturing screenshot (wake the screen and retry)"
        )
    }

    fun start(
        resultCode: Int,
        resultData: Intent,
        fps: Int,
        quality: Int,
        maxWidth: Int,
        onFrame: (JSONObject) -> Unit,
        onStopped: () -> Unit
    ) {
        stop()

        val mpm = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val mp = mpm.getMediaProjection(resultCode, resultData)
            ?: throw IllegalStateException("Failed to obtain MediaProjection session")
        projection = mp

        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        val rawW = metrics.widthPixels.coerceAtLeast(360)
        val rawH = metrics.heightPixels.coerceAtLeast(640)
        val scale = if (rawW > maxWidth) maxWidth.toFloat() / rawW.toFloat() else 1f
        val width = ((rawW * scale).toInt() / 2) * 2
        val height = ((rawH * scale).toInt() / 2) * 2
        val density = metrics.densityDpi.coerceAtLeast(120)

        val intervalMs = (1000L / fps.coerceIn(1, 12)).coerceAtLeast(80L)
        val jpegQuality = quality.coerceIn(20, 90)

        val ht = HandlerThread("AirLinkScreen").apply { start() }
        val h = Handler(ht.looper)
        thread = ht
        handler = h
        running.set(true)

        mp.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stop()
                onStopped()
            }
        }, h)

        val reader = ImageReader.newInstance(width, height, android.graphics.PixelFormat.RGBA_8888, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            val img = try {
                r.acquireLatestImage()
            } catch (_: Throwable) {
                null
            } ?: return@setOnImageAvailableListener

            try {
                if (!running.get()) return@setOnImageAvailableListener
                val now = System.currentTimeMillis()
                if (now - lastFrameAt.get() < intervalMs) return@setOnImageAvailableListener
                lastFrameAt.set(now)

                val plane = img.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * img.width
                val bitmapWidth = img.width + rowPadding / pixelStride

                val rawBitmap = Bitmap.createBitmap(bitmapWidth, img.height, Bitmap.Config.ARGB_8888)
                rawBitmap.copyPixelsFromBuffer(buffer)
                val cropped = if (bitmapWidth != img.width) {
                    Bitmap.createBitmap(rawBitmap, 0, 0, img.width, img.height).also {
                        rawBitmap.recycle()
                    }
                } else {
                    rawBitmap
                }

                val baos = ByteArrayOutputStream()
                cropped.compress(Bitmap.CompressFormat.JPEG, jpegQuality, baos)
                cropped.recycle()

                val payload = JSONObject()
                    .put("dataBase64", Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP))
                    .put("width", img.width)
                    .put("height", img.height)
                    .put("ts", now)
                lastFramePayload = payload
                onFrame(payload)
            } catch (_: Throwable) {
            } finally {
                img.close()
            }
        }, h)

        virtualDisplay = mp.createVirtualDisplay(
            "AirLinkScreenMirror",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            h
        )
    }

    fun stop() {
        running.set(false)
        try {
            virtualDisplay?.release()
        } catch (_: Throwable) {
        }
        virtualDisplay = null
        try {
            imageReader?.close()
        } catch (_: Throwable) {
        }
        imageReader = null
        try {
            projection?.stop()
        } catch (_: Throwable) {
        }
        projection = null
        try {
            thread?.quitSafely()
        } catch (_: Throwable) {
        }
        thread = null
        handler = null
    }
}

class AudioRecorderController(private val context: Context) {
    private val lock = Any()
    private val recording = AtomicBoolean(false)
    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null
    private var startedAtMs: Long = 0L

    fun isRecording(): Boolean = recording.get()

    fun startRecording(
        maxDurationSec: Int = 180,
        onAutoComplete: ((JSONObject) -> Unit)? = null,
        onError: ((String) -> Unit)? = null
    ): Long {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            throw SecurityException("Microphone permission (RECORD_AUDIO) not granted in AirLink app")
        }

        synchronized(lock) {
            stopInternalLocked(discard = true)
            val safeSec = maxDurationSec.coerceIn(2, 300)
            val out = File(context.cacheDir, "airlink_voice_${System.currentTimeMillis()}.m4a")
            val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }

            try {
                mr.setAudioSource(MediaRecorder.AudioSource.MIC)
                mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                mr.setAudioSamplingRate(44100)
                mr.setAudioEncodingBitRate(64000)
                mr.setAudioChannels(1)
                mr.setMaxDuration(safeSec * 1000)
                mr.setOutputFile(out.absolutePath)
                mr.setOnInfoListener { _, what, _ ->
                    if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED && recording.get()) {
                        try {
                            val res = stopRecording()
                            onAutoComplete?.invoke(res)
                        } catch (t: Throwable) {
                            onError?.invoke(t.message ?: "Failed to finalize timed recording")
                        }
                    }
                }
                mr.setOnErrorListener { _, what, extra ->
                    synchronized(lock) {
                        stopInternalLocked(discard = true)
                    }
                    onError?.invoke("MediaRecorder error (what=$what, extra=$extra)")
                }
                mr.prepare()
                mr.start()
                recorder = mr
                outputFile = out
                startedAtMs = System.currentTimeMillis()
                recording.set(true)
                return startedAtMs
            } catch (t: Throwable) {
                try {
                    mr.reset()
                    mr.release()
                } catch (_: Throwable) {
                }
                out.delete()
                recording.set(false)
                throw IllegalStateException("Unable to start microphone recording: ${t.message}", t)
            }
        }
    }

    fun stopRecording(): JSONObject {
        synchronized(lock) {
            if (!recording.get() || recorder == null || outputFile == null) {
                throw IllegalStateException("No active microphone recording")
            }
            recording.set(false)
            val started = startedAtMs
            val mr = recorder
            val file = outputFile
            recorder = null
            outputFile = null
            startedAtMs = 0L

            try {
                mr?.stop()
            } catch (_: Throwable) {
            }
            try {
                mr?.reset()
            } catch (_: Throwable) {
            }
            try {
                mr?.release()
            } catch (_: Throwable) {
            }

            if (file == null || !file.exists() || file.length() <= 0L) {
                file?.delete()
                throw IllegalStateException("Voice recording produced empty audio file")
            }

            val bytes = try {
                file.readBytes()
            } finally {
                file.delete()
            }

            val now = System.currentTimeMillis()
            val durationMs = (now - started).coerceAtLeast(300L)
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)

            return JSONObject()
                .put("id", "$now-aud")
                .put("dataBase64", b64)
                .put("mimeType", "audio/mp4")
                .put("durationMs", durationMs)
                .put("sizeBytes", bytes.size)
                .put("sampleRate", 44100)
                .put("source", "mic")
                .put("ts", now)
        }
    }

    fun recordClip(durationSec: Int): JSONObject {
        val safeSec = durationSec.coerceIn(2, 120)
        val latch = CountDownLatch(1)
        var captured: JSONObject? = null
        var errMsg: String? = null

        startRecording(
            maxDurationSec = safeSec,
            onAutoComplete = { res ->
                captured = res
                latch.countDown()
            },
            onError = { err ->
                errMsg = err
                latch.countDown()
            }
        )

        val finished = latch.await((safeSec + 8).toLong(), TimeUnit.SECONDS)
        if (!finished && recording.get()) {
            try {
                captured = stopRecording()
            } catch (t: Throwable) {
                errMsg = t.message
            }
        }
        return captured ?: throw IllegalStateException(errMsg ?: "Timed out capturing voice clip")
    }

    fun abort() {
        synchronized(lock) {
            stopInternalLocked(discard = true)
        }
    }

    private fun stopInternalLocked(discard: Boolean) {
        recording.set(false)
        val mr = recorder
        val file = outputFile
        recorder = null
        outputFile = null
        startedAtMs = 0L
        try {
            mr?.stop()
        } catch (_: Throwable) {
        }
        try {
            mr?.reset()
        } catch (_: Throwable) {
        }
        try {
            mr?.release()
        } catch (_: Throwable) {
        }
        if (discard) {
            file?.delete()
        }
    }
}

class AudioLiveStreamer(private val context: Context) {
    private val running = AtomicBoolean(false)
    private var workerThread: Thread? = null
    private var audioRecord: AudioRecord? = null

    @SuppressLint("MissingPermission")
    fun start(onChunk: (JSONObject) -> Unit): Boolean {
        stop()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        val sampleRate = 16000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(sampleRate / 2)
        val chunkBytes = (sampleRate * 2) / 5 // ~200ms PCM16 chunk (6400 bytes)
        val rec = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                minBuf.coerceAtLeast(chunkBytes * 2)
            )
        } catch (_: Throwable) {
            return false
        }
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            try { rec.release() } catch (_: Throwable) {}
            return false
        }

        audioRecord = rec
        running.set(true)
        try {
            rec.startRecording()
        } catch (_: Throwable) {
            stop()
            return false
        }

        workerThread = Thread({
            val buf = ByteArray(chunkBytes)
            while (running.get()) {
                val read = try {
                    rec.read(buf, 0, buf.size)
                } catch (_: Throwable) {
                    -1
                }
                if (read > 0 && running.get()) {
                    val slice = if (read == buf.size) buf else buf.copyOf(read)
                    val payload = JSONObject()
                        .put("dataBase64", Base64.encodeToString(slice, Base64.NO_WRAP))
                        .put("sampleRate", sampleRate)
                        .put("channels", 1)
                        .put("ts", System.currentTimeMillis())
                    onChunk(payload)
                } else if (read < 0) {
                    break
                }
            }
        }, "AirLinkLiveAudio").apply { start() }
        return true
    }

    fun stop() {
        running.set(false)
        val rec = audioRecord
        audioRecord = null
        try {
            rec?.stop()
        } catch (_: Throwable) {
        }
        try {
            rec?.release()
        } catch (_: Throwable) {
        }
        try {
            workerThread?.interrupt()
        } catch (_: Throwable) {
        }
        workerThread = null
    }
}
