package com.workoutapp.wear.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.EdgeButtonSize
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette
import kotlin.math.sqrt

/**
 * Types a weight outright, for changes too large to step. Three rows of four keep every key near a
 * fingertip wide on the smallest face; the clock gives up its place to the number being typed.
 */
@Composable
fun LoadKeypad(title: String, load: Double?, unit: String, onDone: (Double?) -> Unit, onBack: () -> Unit) {
    var text by rememberSaveable { mutableStateOf(LoadEntry.of(load).text) }
    var untouched by rememberSaveable { mutableStateOf(true) }
    val entry = LoadEntry(text, untouched)
    val accepted = entry.accepted(unit)
    val haptics = LocalHapticFeedback.current
    fun press(next: LoadEntry) {
        haptics.performHapticFeedback(HapticFeedbackType.VirtualKey)
        text = next.text
        untouched = next.untouched
    }

    val config = LocalConfiguration.current
    val face = config.screenHeightDp.dp
    val valueHeight = face * VALUE_SHARE
    val rowHeight = (face - VALUE_TOP - valueHeight - EDGE_HEIGHT) / ROWS
    val focusRequester = remember { FocusRequester() }
    BackHandler(onBack = onBack)
    LaunchedEffect(Unit) { focusRequester.requestFocus() }
    ScreenScaffold(timeText = {}) {
        Box(
            Modifier
                .fillMaxSize()
                .background(Palette.Background)
                .onRotaryScrollEvent { true }
                .focusRequester(focusRequester)
                .focusable()
        ) {
            Column(Modifier.fillMaxWidth().padding(top = VALUE_TOP), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(
                    Modifier.height(valueHeight).semantics(mergeDescendants = true) {
                        liveRegion = LiveRegionMode.Polite
                        contentDescription = when {
                            entry.text.isEmpty() -> "$title, not recorded"
                            accepted -> "$title ${entry.text} $unit"
                            else -> "$title ${entry.text} $unit, too heavy"
                        }
                    },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        entry.text.ifEmpty { "—" },
                        style = MaterialTheme.typography.numeralSmall.copy(fontSize = fixedSp(24f), lineHeight = fixedSp(26f)),
                        // Until a key is pressed this is still the old weight, which the first digit replaces.
                        color = when { !accepted -> Palette.Red; untouched -> Palette.Muted; else -> Palette.Text },
                        maxLines = 1
                    )
                    Text(unit, style = MaterialTheme.typography.labelSmall.copy(fontSize = fixedSp(12f)), color = Palette.Muted, maxLines = 1)
                }
                repeat(ROWS) { row ->
                    val top = VALUE_TOP + valueHeight + rowHeight * row
                    KeyRow(rowHeight, rowInset(config.isScreenRound, config.screenWidthDp.dp, top, rowHeight)) {
                        repeat(3) { column ->
                            val digit = row * 3 + column + 1
                            Key("$digit") { press(entry.digit(digit)) }
                        }
                        when (row) {
                            0 -> Key(null, "Delete", quiet = true) { press(entry.backspace()) }
                            1 -> Key(".", "Decimal point", quiet = true) { press(entry.point()) }
                            else -> Key("0") { press(entry.digit(0)) }
                        }
                    }
                }
            }
            EdgeButton(
                onClick = { onDone(if (untouched) load else entry.value) },
                modifier = Modifier.align(Alignment.BottomCenter),
                enabled = accepted,
                buttonSize = EdgeButtonSize.ExtraSmall
            ) {
                WearIcon(R.drawable.ic_check, "Use this weight", Modifier.size(ButtonDefaults.SmallIconSize))
            }
        }
    }
}

@Composable
private fun KeyRow(height: Dp, inset: Dp, keys: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().height(height).padding(horizontal = inset), content = keys)
}

/** The whole cell takes the tap; the visible key is inset so neighbours stay apart. */
@Composable
private fun RowScope.Key(label: String?, description: String? = label, quiet: Boolean = false, onClick: () -> Unit) {
    Box(
        Modifier
            .weight(1f)
            .fillMaxHeight()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { if (description != null) contentDescription = description }
            .padding(KEY_GAP / 2)
            .clip(RoundedCornerShape(10.dp))
            .background(if (quiet) Palette.SurfaceRaised else Palette.SurfaceHover),
        contentAlignment = Alignment.Center
    ) {
        if (label == null) WearIcon(R.drawable.ic_backspace, null, Modifier.size(18.dp), tint = Palette.Text)
        else Text(label, style = MaterialTheme.typography.labelLarge.copy(fontSize = fixedSp(if (label == ".") 24f else 18f), lineHeight = fixedSp(20f)), color = Palette.Text)
    }
}

/** How far a row starts from the edge so its corner keys stay inside a round face. */
private fun rowInset(round: Boolean, width: Dp, top: Dp, height: Dp): Dp {
    if (!round) return 6.dp
    val radius = width.value / 2
    val reach = maxOf(kotlin.math.abs(radius - top.value), kotlin.math.abs(top.value + height.value - radius))
    val halfChord = sqrt((radius * radius - reach * reach).coerceAtLeast(0f))
    return (radius - halfChord + 2f).dp
}

/** Keypad glyphs are already large, and their cells cannot grow, so they grow only a little with the text size. */
@Composable
private fun fixedSp(size: Float) = LocalDensity.current.fontScale.let { scale -> (size * scale.coerceAtMost(1.1f) / scale).sp }

private const val ROWS = 3
private const val VALUE_SHARE = 0.15f
private val VALUE_TOP = 12.dp
private val EDGE_HEIGHT = 50.dp
private val KEY_GAP = 3.dp
