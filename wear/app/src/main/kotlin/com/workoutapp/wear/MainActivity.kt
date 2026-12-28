package com.workoutapp.wear

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.mutableStateOf
import androidx.core.app.NotificationManagerCompat
import androidx.wear.ambient.AmbientLifecycleObserver
import com.workoutapp.wear.ui.WearWorkoutApp

class MainActivity : ComponentActivity() {
    private lateinit var notificationPermissionLauncher: ActivityResultLauncher<String>
    // Re-read on every resume and after the prompt, so a grant (here or in system settings) clears the prompt at once.
    private val notificationsAllowed = mutableStateOf(true)

    private var settingsIfRefused = false
    /** Set while the watch is dimmed; the count moves on each of the system's once-a-minute redraws. */
    private val ambientTick = mutableStateOf<Int?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settingsIfRefused = savedInstanceState?.getBoolean(SETTINGS_IF_REFUSED) == true
        notificationsAllowed.value = hasNotificationPermission()
        notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            notificationsAllowed.value = hasNotificationPermission()
            // Android stops showing its prompt after two refusals; the button must still lead somewhere.
            if (!notificationsAllowed.value && settingsIfRefused &&
                !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) openNotificationSettings()
        }
        // Supporting the dimmed always-on screen is what keeps the workout in front: without it the
        // system puts the watch face back once the screen times out.
        lifecycle.addObserver(AmbientLifecycleObserver(this, object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) { ambientTick.value = 0 }
            override fun onUpdateAmbient() { ambientTick.value = (ambientTick.value ?: 0) + 1 }
            override fun onExitAmbient() { ambientTick.value = null }
        }))
        setContent {
            WearWorkoutApp(
                notificationsAllowed = notificationsAllowed.value,
                ambientTick = ambientTick.value,
                onAskNotifications = { askForNotifications(openSettings = false) },
                onEnableNotifications = { askForNotifications(openSettings = true) }
            )
        }
    }

    /** The answer to Android's prompt can reach a new activity, as when the text size changes behind it. */
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(SETTINGS_IF_REFUSED, settingsIfRefused)
    }

    override fun onResume() {
        super.onResume()
        notificationsAllowed.value = hasNotificationPermission()
    }

    private fun askForNotifications(openSettings: Boolean) {
        settingsIfRefused = openSettings
        if (Build.VERSION.SDK_INT >= 33) notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        else if (openSettings) openNotificationSettings()
    }

    private fun openNotificationSettings() {
        val page = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        runCatching { startActivity(page) }.recoverCatching {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        }
    }

    private fun hasNotificationPermission(): Boolean = NotificationManagerCompat.from(this).areNotificationsEnabled()

    private companion object {
        const val SETTINGS_IF_REFUSED = "settings-if-refused"
    }
}
