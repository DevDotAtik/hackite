import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val airlinkProps = Properties().apply {
    val propFile = rootProject.file("airlink-build.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

fun airlinkConfigValue(key: String, defaultValue: String = ""): String {
    val fromGradle = (project.findProperty(key) as? String)?.trim()
    val fromProps = airlinkProps.getProperty(key)?.trim()
    val resolved = (fromGradle?.ifEmpty { null } ?: fromProps ?: defaultValue)
    return resolved.replace("\\", "\\\\").replace("\"", "\\\"")
}

android {
    namespace = "com.hackite.airlink"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.hackite.airlink"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "AIRLINK_WS_URL", "\"${airlinkConfigValue("airlinkWsUrl")}\"")
        buildConfigField("String", "AIRLINK_FALLBACK_URLS", "\"${airlinkConfigValue("airlinkFallbackUrls")}\"")
        buildConfigField("String", "AIRLINK_BOOTSTRAP_URL", "\"${airlinkConfigValue("airlinkBootstrapUrl")}\"")
        buildConfigField("String", "AIRLINK_ENROLL_KEY", "\"${airlinkConfigValue("airlinkEnrollKey")}\"")
        buildConfigField(
            "boolean",
            "AIRLINK_AUTO_CONNECT",
            airlinkConfigValue("airlinkAutoConnect", "true").equals("false", ignoreCase = true).not().toString()
        )
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.8.2")
    implementation(platform("androidx.compose:compose-bom:2026.02.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")

    // WebSocket & QR scanner
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
