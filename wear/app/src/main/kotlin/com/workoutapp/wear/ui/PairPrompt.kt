package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette

// A path, not a sentence: the watch has room for where to go, and the phone says what to do there.
const val PAIRING_INSTRUCTION = "WorkoutApp › Settings › Wear\u00A0OS"

fun pairingPromptVisible(pairingRequired: Boolean, pairingCode: String?): Boolean = pairingRequired || pairingCode != null

/** Re-pairing inside a workout, so saved changes can still reach WorkoutApp after the watch session lapsed. */
@Composable
fun PairPrompt(
    pairingRequired: Boolean,
    pairingCode: String?,
    checking: Boolean,
    busy: Boolean,
    onStartPairing: () -> Unit,
    modifier: Modifier = Modifier
) {
    if (!pairingPromptVisible(pairingRequired, pairingCode)) return
    Column(
        modifier = modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        if (pairingCode == null) {
            Button(
                onClick = onStartPairing,
                enabled = !busy,
                // Sized to its label and centred, like the other single actions in a list.
                icon = { WearIcon(R.drawable.ic_watch, null, Modifier.size(ButtonDefaults.IconSize)) },
                label = { Text("Pair again") }
            )
        } else {
            Text("Pairing code", style = MaterialTheme.typography.labelSmall, color = Palette.Muted)
            PairingCodeText(pairingCode)
            BodyText(if (checking) "Checking…" else PAIRING_INSTRUCTION)
        }
    }
}

@Composable
fun PairingCodeText(code: String, modifier: Modifier = Modifier) {
    val formatted = formatPairingCode(code)
    val compact = LocalConfiguration.current.screenWidthDp < 200
    // The code must stay on one line to be compared character by character, and it is already large,
    // so its growth with the system font size is capped where a small face would cut its ends off.
    val fontScale = LocalDensity.current.fontScale
    val baseSize = if (compact) 20f else 24f
    Text(
        formatted,
        modifier = modifier.semantics { contentDescription = "Pairing code ${formatted.toCharArray().joinToString(" ")}" },
        style = MaterialTheme.typography.numeralExtraSmall,
        fontSize = (baseSize * fontScale.coerceAtMost(MAX_CODE_SCALE) / fontScale).sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 1.sp,
        color = Palette.Text,
        textAlign = TextAlign.Center,
        maxLines = 1
    )
}

private const val MAX_CODE_SCALE = 1.1f
