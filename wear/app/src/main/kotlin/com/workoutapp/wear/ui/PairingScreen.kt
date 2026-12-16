package com.workoutapp.wear.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.LinearProgressIndicator
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette

@Composable
fun PairingScreen(
    code: String?,
    expiresAt: String?,
    nowEpochMs: Long,
    busy: Boolean,
    message: String?,
    error: String?,
    onStartPairing: () -> Unit
) {
    if (code == null) {
        PairingStart(busy, message, error, onStartPairing)
    } else {
        PairingCode(code, pairingSecondsLeft(expiresAt, nowEpochMs), error)
    }
}

@Composable
private fun PairingStart(busy: Boolean, message: String?, error: String?, onStartPairing: () -> Unit) {
    val failed = !error.isNullOrBlank()
    // After a failure the same action is a retry, and its label says so; at large text "Try again" is cut off.
    CenteredStatus(
        title = "Pair watch",
        body = error?.takeIf { failed } ?: message,
        bodyColor = if (failed) Palette.Red else Palette.Muted,
        icon = if (failed) null else R.drawable.ic_watch,
        action = when { busy -> "Wait…"; failed -> if (largeText()) "Retry" else "Try again"; else -> "Pair" },
        actionEnabled = !busy,
        actionDescription = if (failed) "Try pairing this watch again" else "Pair this watch with WorkoutApp",
        onAction = onStartPairing
    )
}

@Composable
private fun PairingCode(code: String, secondsLeft: Long?, error: String?) {
    // The API only sends an expiry, so the first reading for this code is the ring's full length.
    val baseline = remember(code) { secondsLeft?.coerceAtLeast(1) }
    val target = if (secondsLeft != null && baseline != null) secondsLeft.toFloat() / baseline else 1f
    val progress by animateFloatAsState(target.coerceIn(0f, 1f), tween(1_000, easing = LinearEasing), label = "pairing-expiry")
    // The expiry ring follows a round bezel; a square face would cut its text across the inscribed
    // circle, so it shows the same countdown as a bar under the expiry line instead.
    val round = LocalConfiguration.current.isScreenRound
    val ringGap = if (round && !largeText()) 5.dp else 0.dp
    Box(Modifier.fillMaxSize()) {
        if (round) {
            CircularProgressIndicator(
                progress = { progress },
                modifier = Modifier.fillMaxSize().padding(2.dp),
                strokeWidth = 4.dp,
                colors = ProgressIndicatorDefaults.colors(indicatorColor = Palette.Accent, trackColor = Palette.SurfaceRaised)
            )
        }
        CenteredScreen {
            // At large text the path to approval needs this line; the code speaks for itself.
            if (!largeText()) Text("Pairing code", style = MaterialTheme.typography.labelSmall, color = Palette.Muted)
            PairingCodeText(code)
            Text(
                secondsLeft?.let { "Expires in ${formatClock(it)}" } ?: "Waiting for approval",
                style = MaterialTheme.typography.labelSmall,
                color = if (secondsLeft != null && secondsLeft < 60) Palette.Amber else Palette.Muted
            )
            if (!round) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                    colors = ProgressIndicatorDefaults.colors(indicatorColor = Palette.Accent, trackColor = Palette.SurfaceRaised)
                )
            }
            // Only a failure adds a line: the routine checks every few seconds would shift the code.
            BodyText(PAIRING_INSTRUCTION, Modifier.padding(start = ringGap, end = ringGap, top = 4.dp), color = Palette.Text)
            if (!error.isNullOrBlank()) Feedback(null, error)
        }
    }
}
