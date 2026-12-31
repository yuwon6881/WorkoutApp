import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val rawWorkoutApiOrigin = providers.gradleProperty("workoutApiOrigin")
    .orElse("https://workout-api-i47taxhzba-as.a.run.app")
    .get()
val workoutApiOrigin = rawWorkoutApiOrigin
    .replace("\\", "\\\\")
    .replace("\"", "\\\"")
val allowCleartextWorkoutApi = rawWorkoutApiOrigin.startsWith("http://", ignoreCase = true)

val localKeystoreProps = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.isFile) file.inputStream().use(::load)
}

fun signingProp(envName: String, propName: String): String? =
    System.getenv(envName)?.takeIf { it.isNotBlank() }
        ?: localKeystoreProps.getProperty(propName)?.takeIf { it.isNotBlank() }

val releaseStoreFile = signingProp("ANDROID_KEYSTORE_PATH", "storeFile")
val releaseStorePassword = signingProp("ANDROID_KEYSTORE_PASSWORD", "storePassword")
val releaseKeyAlias = signingProp("ANDROID_KEY_ALIAS", "keyAlias")
val releaseKeyPassword = signingProp("ANDROID_KEY_PASSWORD", "keyPassword")
val releaseStoreType = signingProp("ANDROID_KEYSTORE_TYPE", "storeType")
val hasReleaseSigning = releaseStoreFile != null && releaseStorePassword != null &&
    releaseKeyAlias != null && releaseKeyPassword != null

val debugStoreFile = System.getenv("ANDROID_DEBUG_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }
val debugStorePassword = System.getenv("ANDROID_DEBUG_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() }
val debugKeyAlias = System.getenv("ANDROID_DEBUG_KEY_ALIAS")?.takeIf { it.isNotBlank() }
val debugKeyPassword = System.getenv("ANDROID_DEBUG_KEY_PASSWORD")?.takeIf { it.isNotBlank() }
val hasStableDebugSigning = debugStoreFile != null && debugStorePassword != null &&
    debugKeyAlias != null && debugKeyPassword != null

val resolvedVersionCode = System.getenv("WEAR_VERSION_CODE")?.toIntOrNull()
    ?: System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull()
    ?: System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull()?.let { 1000 + it }
    ?: 2

android {
    namespace = "com.workoutapp.wear"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.workoutapp.wear"
        minSdk = 30
        targetSdk = 36
        versionCode = resolvedVersionCode
        versionName = "1.0.1"
        buildConfigField("String", "API_BASE_URL", "\"$workoutApiOrigin\"")
    }

    signingConfigs {
        if (hasStableDebugSigning) {
            create("deviceTestDebug") {
                storeFile = file(debugStoreFile!!)
                storeType = "PKCS12"
                storePassword = debugStorePassword
                keyAlias = debugKeyAlias
                keyPassword = debugKeyPassword
            }
        }
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseStoreFile!!)
                if (releaseStoreType != null) storeType = releaseStoreType
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        getByName("debug") {
            buildConfigField("String", "DISTRIBUTION_CHANNEL", "\"device-test\"")
            manifestPlaceholders["allowCleartextTraffic"] = allowCleartextWorkoutApi.toString()
            manifestPlaceholders["distributionChannel"] = "device-test"
            if (hasStableDebugSigning) {
                signingConfig = signingConfigs.getByName("deviceTestDebug")
            }
        }
        getByName("release") {
            buildConfigField("String", "DISTRIBUTION_CHANNEL", "\"release\"")
            manifestPlaceholders["allowCleartextTraffic"] = "false"
            manifestPlaceholders["distributionChannel"] = "release"
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        // CI logs are often all there is to read, so a failure prints its message and cause.
        unitTests.all { test ->
            val allWatches = providers.gradleProperty("allWatches").isPresent || providers.environmentVariable("CI").isPresent
            test.systemProperty("wear.allWatches", allWatches)
            test.testLogging {
                events("failed", "standardOut")
                exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
            }
        }
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.06.00"))
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.wear.compose:compose-material3:1.6.2")
    implementation("androidx.wear:wear:1.4.0")
    constraints {
        // androidx.wear brings a Fragment too old for the permission prompt's result callback.
        implementation("androidx.fragment:fragment:1.8.9")
    }
    implementation("androidx.wear:wear-ongoing:1.1.0")
    implementation("androidx.core:core-ktx:1.18.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.code.gson:gson:2.13.2")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
    testImplementation(platform("androidx.compose:compose-bom:2026.06.00"))
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
