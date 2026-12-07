package com.hackite.airlink

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

object LocationController {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val liveLock = Any()
    private val liveActive = AtomicBoolean(false)

    @Volatile
    private var liveListener: LocationListener? = null

    @Volatile
    private var lastCapturedJson: JSONObject? = null

    fun hasFineLocation(context: Context): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun hasCoarseLocation(context: Context): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun hasAnyLocation(context: Context): Boolean {
        return hasFineLocation(context) || hasCoarseLocation(context)
    }

    fun hasBackgroundLocation(context: Context): Boolean {
        if (!hasAnyLocation(context)) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun isLocationServicesEnabled(context: Context): Boolean {
        return try {
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
            LocationManagerCompat.isLocationEnabled(lm)
        } catch (_: Throwable) {
            false
        }
    }

    fun isLiveTrackingActive(): Boolean = liveActive.get()

    fun getLastCaptured(): JSONObject? = lastCapturedJson

    fun getStatusJson(
        context: Context,
        lostMode: Boolean,
        autoBeaconEnabled: Boolean,
        intervalSec: Int
    ): JSONObject {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val gpsEnabled = try {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
        } catch (_: Throwable) {
            false
        }
        val netEnabled = try {
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        } catch (_: Throwable) {
            false
        }
        return JSONObject().apply {
            put("liveTracking", liveActive.get())
            put("lostMode", lostMode)
            put("autoBeaconEnabled", autoBeaconEnabled)
            put("intervalSec", intervalSec)
            put("hasLocationPermission", hasAnyLocation(context))
            put("hasFineLocation", hasFineLocation(context))
            put("hasBackgroundLocation", hasBackgroundLocation(context))
            put("locationServicesEnabled", isLocationServicesEnabled(context))
            put("gpsEnabled", gpsEnabled)
            put("networkEnabled", netEnabled)
        }
    }

    @SuppressLint("MissingPermission")
    fun captureCurrent(
        context: Context,
        highAccuracy: Boolean = true,
        timeoutSec: Int = 10,
        source: String = "manual"
    ): JSONObject {
        if (!hasAnyLocation(context)) {
            throw SecurityException("Location permission (ACCESS_FINE_LOCATION) not granted in AirLink app")
        }

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = buildProviderList(lm, highAccuracy)
        val lastKnownBest = findBestLastKnown(lm)

        if (providers.isEmpty()) {
            if (lastKnownBest != null) {
                val json = toJson(context, lastKnownBest, isFresh = false, source = source)
                lastCapturedJson = json
                return json
            }
            throw IllegalStateException("Location services (GPS/Network) are disabled on the phone")
        }

        val safeTimeoutMs = timeoutSec.coerceIn(3, 25) * 1000L
        val doneLatch = CountDownLatch(1)
        val bestFresh = AtomicReference<Location?>(null)
        val refineScheduled = AtomicBoolean(false)

        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                val current = bestFresh.get()
                if (current == null || isBetterLocation(location, current)) {
                    bestFresh.set(location)
                }
                val acc = if (location.hasAccuracy()) location.accuracy else 999f
                // High-accuracy GPS/Fused fix arrived -> return immediately
                if (acc <= 25f || !highAccuracy) {
                    doneLatch.countDown()
                } else if (refineScheduled.compareAndSet(false, true)) {
                    // Wait briefly for GPS to refine a coarse network fix
                    mainHandler.postDelayed({ doneLatch.countDown() }, 3000L)
                }
            }

            @Deprecated("Deprecated in Android API 29")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        mainHandler.post {
            for (p in providers) {
                try {
                    lm.requestLocationUpdates(p, 500L, 0f, listener, Looper.getMainLooper())
                } catch (_: Throwable) {
                }
            }
        }

        try {
            doneLatch.await(safeTimeoutMs, TimeUnit.MILLISECONDS)
        } finally {
            mainHandler.post {
                try {
                    lm.removeUpdates(listener)
                } catch (_: Throwable) {
                }
            }
        }

        val fresh = bestFresh.get()
        if (fresh != null) {
            val json = toJson(context, fresh, isFresh = true, source = source)
            lastCapturedJson = json
            return json
        }

        if (lastKnownBest != null) {
            val json = toJson(context, lastKnownBest, isFresh = false, source = source)
            lastCapturedJson = json
            return json
        }

        if (!isLocationServicesEnabled(context)) {
            throw IllegalStateException("Location services (GPS) are turned off on the phone")
        }
        throw IllegalStateException("Unable to acquire GPS or Network location fix before timeout")
    }

    @SuppressLint("MissingPermission")
    fun startLiveTracking(
        context: Context,
        intervalSec: Int = 10,
        source: String = "live",
        onLocation: (JSONObject) -> Unit,
        onError: (String) -> Unit
    ) {
        if (!hasAnyLocation(context)) {
            throw SecurityException("Location permission not granted in AirLink app")
        }
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val providers = buildProviderList(lm, highAccuracy = true)
        if (providers.isEmpty()) {
            throw IllegalStateException("Location services (GPS/Network) are turned off on the phone")
        }

        stopLiveTracking(context)

        val intervalMs = (intervalSec.coerceIn(3, 300)) * 1000L
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                val json = toJson(context, location, isFresh = true, source = source)
                lastCapturedJson = json
                onLocation(json)
            }

            @Deprecated("Deprecated in Android API 29")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        synchronized(liveLock) {
            liveListener = listener
            liveActive.set(true)
        }

        val registerLatch = CountDownLatch(1)
        var registeredCount = 0
        mainHandler.post {
            try {
                for (p in providers) {
                    try {
                        lm.requestLocationUpdates(p, intervalMs, 0f, listener, Looper.getMainLooper())
                        registeredCount++
                    } catch (_: Throwable) {
                    }
                }
            } finally {
                registerLatch.countDown()
            }
        }
        registerLatch.await(2, TimeUnit.SECONDS)

        if (registeredCount == 0) {
            stopLiveTracking(context)
            val err = "Unable to register any active location provider"
            onError(err)
            throw IllegalStateException(err)
        }

        // Immediately emit cached fix if recent, while waiting for fresh GPS fix
        val cached = findBestLastKnown(lm)
        if (cached != null) {
            val json = toJson(context, cached, isFresh = false, source = source)
            lastCapturedJson = json
            onLocation(json)
        }
    }

    fun stopLiveTracking(context: Context) {
        val existing: LocationListener?
        synchronized(liveLock) {
            existing = liveListener
            liveListener = null
            liveActive.set(false)
        }
        if (existing != null) {
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
            mainHandler.post {
                try {
                    lm.removeUpdates(existing)
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun buildProviderList(lm: LocationManager, highAccuracy: Boolean): List<String> {
        val list = mutableListOf<String>()
        if (highAccuracy && isProviderUsable(lm, LocationManager.GPS_PROVIDER)) {
            list.add(LocationManager.GPS_PROVIDER)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            isProviderUsable(lm, LocationManager.FUSED_PROVIDER)
        ) {
            list.add(LocationManager.FUSED_PROVIDER)
        }
        if (isProviderUsable(lm, LocationManager.NETWORK_PROVIDER)) {
            list.add(LocationManager.NETWORK_PROVIDER)
        }
        if (!highAccuracy && isProviderUsable(lm, LocationManager.GPS_PROVIDER)) {
            list.add(LocationManager.GPS_PROVIDER)
        }
        return list
    }

    private fun isProviderUsable(lm: LocationManager, provider: String): Boolean {
        return try {
            lm.allProviders.contains(provider) && lm.isProviderEnabled(provider)
        } catch (_: Throwable) {
            false
        }
    }

    @SuppressLint("MissingPermission")
    private fun findBestLastKnown(lm: LocationManager): Location? {
        val candidates = mutableListOf<Location>()
        val providers = buildList {
            add(LocationManager.GPS_PROVIDER)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(LocationManager.FUSED_PROVIDER)
            }
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.PASSIVE_PROVIDER)
        }
        for (p in providers) {
            try {
                lm.getLastKnownLocation(p)?.let { candidates.add(it) }
            } catch (_: Throwable) {
            }
        }
        if (candidates.isEmpty()) return null
        return candidates.reduce { best, next ->
            if (isBetterLocation(next, best)) next else best
        }
    }

    private fun isBetterLocation(candidate: Location, currentBest: Location): Boolean {
        val timeDelta = candidate.time - currentBest.time
        val significantlyNewer = timeDelta > 60_000L
        val significantlyOlder = timeDelta < -60_000L
        if (significantlyNewer) return true
        if (significantlyOlder) return false

        val accDelta = candidate.accuracy - currentBest.accuracy
        val isMoreAccurate = accDelta < 0f
        val isLessAccurate = accDelta > 0f
        val isMuchLessAccurate = accDelta > 150f
        val sameProvider = candidate.provider == currentBest.provider

        return when {
            isMoreAccurate -> true
            timeDelta > 0 && !isLessAccurate -> true
            timeDelta > 0 && !isMuchLessAccurate && sameProvider -> true
            else -> false
        }
    }

    private fun toJson(
        context: Context,
        loc: Location,
        isFresh: Boolean,
        source: String
    ): JSONObject {
        val now = System.currentTimeMillis()
        val telemetry = try {
            TelemetryController.collect(context)
        } catch (_: Throwable) {
            null
        }
        val address = reverseGeocode(context, loc.latitude, loc.longitude)

        return JSONObject().apply {
            put("id", "${now}-${loc.provider ?: "loc"}")
            put("latitude", loc.latitude)
            put("longitude", loc.longitude)
            put("accuracy", if (loc.hasAccuracy()) loc.accuracy.toDouble() else 0.0)
            if (loc.hasAltitude()) put("altitude", loc.altitude)
            if (loc.hasSpeed()) put("speed", loc.speed.toDouble())
            if (loc.hasBearing()) put("bearing", loc.bearing.toDouble())
            put("provider", loc.provider ?: "unknown")
            if (!address.isNullOrBlank()) put("address", address)
            if (telemetry != null) {
                put("batteryLevel", telemetry.optInt("batteryLevel", 0))
                put("isCharging", telemetry.optBoolean("isCharging", false))
                put("networkType", telemetry.optString("networkType", ""))
                put("wifiSsid", telemetry.optString("wifiSsid", ""))
                put("ipAddress", telemetry.optString("ipAddress", ""))
                put("screenOn", telemetry.optBoolean("screenOn", false))
            }
            put("isFresh", isFresh)
            put("source", source)
            put("fixTs", loc.time)
            put("ts", now)
        }
    }

    private fun reverseGeocode(context: Context, lat: Double, lon: Double): String? {
        if (!Geocoder.isPresent()) return null
        return try {
            val geocoder = Geocoder(context, Locale.getDefault())
            val addresses: List<Address>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                var resolved: List<Address>? = null
                val latch = CountDownLatch(1)
                geocoder.getFromLocation(lat, lon, 1, object : Geocoder.GeocodeListener {
                    override fun onGeocode(list: MutableList<Address>) {
                        resolved = list
                        latch.countDown()
                    }

                    override fun onError(errorMessage: String?) {
                        latch.countDown()
                    }
                })
                latch.await(2, TimeUnit.SECONDS)
                resolved
            } else {
                @Suppress("DEPRECATION")
                geocoder.getFromLocation(lat, lon, 1)
            }

            val addr = addresses?.firstOrNull() ?: return null
            val fullLine = addr.getAddressLine(0)?.trim()
            if (!fullLine.isNullOrBlank()) return fullLine
            listOfNotNull(
                addr.featureName,
                addr.thoroughfare,
                addr.subLocality,
                addr.locality,
                addr.adminArea,
                addr.countryName
            ).distinct().joinToString(", ").ifBlank { null }
        } catch (_: Throwable) {
            null
        }
    }
}
