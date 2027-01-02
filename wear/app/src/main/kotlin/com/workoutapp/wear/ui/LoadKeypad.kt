package com.workoutapp.wear.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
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
import androidx.compose.ui.graphics.Color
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
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette
import kotlin.math.sqrt

/**
 * Standard Wear OS 3-column × 4-row numeric keypad for typing a weight outright:
 * `[value] [⌫]` at the top (long-press `⌫` to clear), `1 2 3` / `4 5 6` / `7 8 9` / `. 0 ✓` below.
 * Keeping 3 columns gives wider tap targets on round faces and puts `0` at bottom-center.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun LoadKeypad(title: String, load: Double?, unit: String, onDone: (Double?) -> Unit, onBack: () -> Unit) {
    var text by rememberSaveable(load, unit) { mutableStateOf(LoadEntry.of(load).text) }
    var untouched by rememberSaveable(load, unit) { mutableStateOf(true) }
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
    val width = config.screenWidthDp.dp
    val round = config.isScreenRound
    // Delete is pressed as often as a digit, so its row and key grow with the face as the digits do.
    val headerHeight = (face * HEADER_SHARE).coerceIn(32.dp, 40.dp)
    // On a round face every dp of it is taken from the weight being typed.
    val deleteWidth = if (round) (width * DELETE_SHARE).coerceIn(36.dp, 40.dp) else 48.dp
    // A round face narrows to nothing at the top and bottom; a square one keeps its full width to the edge.
    val headerTop = if (round) 12.dp else SQUARE_MARGIN
    val rowHeight = (face - headerTop - headerHeight - (if (round) 18.dp else SQUARE_MARGIN)) / ROWS
    val headerInset = rowInset(round, width, headerTop, headerHeight)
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
            Column(Modifier.fillMaxWidth().padding(top = headerTop), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(headerHeight)
                        .padding(horizontal = headerInset),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    // One line that steps down in size: on a small round face "102.25 kg" is wider than the
                    // arc leaves it, and a cut number is a different weight.
                    val style = MaterialTheme.typography.numeralSmall.copy(fontSize = fixedSp(20f), lineHeight = fixedSp(22f))
                    BasicText(
                        buildAnnotatedString {
                            append(entry.text.ifEmpty { "—" })
                            withStyle(MaterialTheme.typography.labelSmall.toSpanStyle().copy(fontSize = 0.55.em, color = Palette.Muted)) { append(" $unit") }
                        },
                        Modifier
                            .weight(1f)
                            .semantics {
                                liveRegion = LiveRegionMode.Polite
                                contentDescription = when {
                                    entry.text.isEmpty() -> "$title, not recorded"
                                    accepted -> "$title ${entry.text} $unit"
                                    else -> "$title ${entry.text} $unit, too heavy"
                                }
                            },
                        style = style.merge(
                            // Until a key is pressed this is still the old weight, which the first digit replaces.
                            color = when { !accepted -> Palette.Red; untouched -> Palette.Muted; else -> Palette.Text },
                            textAlign = TextAlign.Center
                        ),
                        softWrap = false,
                        maxLines = 1,
                        // The smallest step ignores the text size: the longest weight only just fits beside Delete.
                        autoSize = TextAutoSize.StepBased(minFontSize = (11f / LocalDensity.current.fontScale).sp, maxFontSize = style.fontSize, stepSize = 0.5.sp)
                    )
                    Box(
                        Modifier
                            .width(deleteWidth)
                            .fillMaxHeight()
                            .combinedClickable(
                                role = Role.Button,
                                onClick = { press(entry.backspace()) },
                                onLongClickLabel = "Clear",
                                onLongClick = { press(LoadEntry("", untouched = false)) }
                            )
                            .semantics { contentDescription = "Delete" }
                            .padding(KEY_GAP / 2)
                            .clip(RoundedCornerShape(10.dp))
                            .background(Palette.SurfaceRaised),
                        contentAlignment = Alignment.Center
                    ) {
                        WearIcon(R.drawable.ic_backspace, null, Modifier.size(16.dp), tint = Palette.Text)
                    }
                }
                repeat(3) { row ->
                    val top = headerTop + headerHeight + rowHeight * row
                    KeyRow(rowHeight, rowInset(round, width, top, rowHeight)) {
                        repeat(3) { column ->
                            val digit = row * 3 + column + 1
                            Key("$digit") { press(entry.digit(digit)) }
                        }
                    }
                }
                val bottomTop = headerTop + headerHeight + rowHeight * 3
                KeyRow(rowHeight, rowInset(round, width, bottomTop, rowHeight)) {
                    Key(".", "Decimal point", background = Palette.SurfaceRaised) { press(entry.point()) }
                    Key("0") { press(entry.digit(0)) }
                    IconKey(
                        icon = R.drawable.ic_check,
                        description = "Use this weight",
                        enabled = accepted,
                        background = if (accepted) Palette.Accent else Palette.SurfaceRaised,
                        tint = if (accepted) Palette.OnAccent else Palette.Muted
                    ) {
                        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                        onDone(if (untouched) load else entry.value)
                    }
                }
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
private fun RowScope.Key(
    label: String,
    description: String = label,
    background: Color = Palette.SurfaceHover,
    onClick: () -> Unit
) {
    Box(
        Modifier
            .weight(1f)
            .fillMaxHeight()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description }
            .padding(KEY_GAP / 2)
            .clip(RoundedCornerShape(10.dp))
            .background(background),
        contentAlignment = Alignment.Center
    ) {
        Text(
            label,
            style = MaterialTheme.typography.labelLarge.copy(
                fontSize = fixedSp(if (label == ".") 24f else 18f),
                lineHeight = fixedSp(20f)
            ),
            color = Palette.Text
        )
    }
}

@Composable
private fun RowScope.IconKey(
    icon: Int,
    description: String,
    enabled: Boolean,
    background: Color,
    tint: Color,
    onClick: () -> Unit
) {
    Box(
        Modifier
            .weight(1f)
            .fillMaxHeight()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description }
            .padding(KEY_GAP / 2)
            .clip(RoundedCornerShape(10.dp))
            .background(background),
        contentAlignment = Alignment.Center
    ) {
        WearIcon(icon, null, Modifier.size(18.dp), tint = tint)
    }
}

/** How far a row starts from the edge so its corner keys stay inside a round face. */
private fun rowInset(round: Boolean, width: Dp, top: Dp, height: Dp): Dp {
    if (!round) return SQUARE_MARGIN
    val radius = width.value / 2
    val reach = maxOf(kotlin.math.abs(radius - top.value), kotlin.math.abs(top.value + height.value - radius))
    val halfChord = sqrt((radius * radius - reach * reach).coerceAtLeast(0f))
    return (radius - halfChord + 2f).dp
}

/** Keypad glyphs are already large, and their cells cannot grow, so they grow only a little with the text size. */
@Composable
private fun fixedSp(size: Float) = LocalDensity.current.fontScale.let { scale -> (size * scale.coerceAtMost(1.1f) / scale).sp }

private const val ROWS = 4
private val SQUARE_MARGIN = 6.dp
private const val HEADER_SHARE = 0.165f
private const val DELETE_SHARE = 0.18f
private val KEY_GAP = 3.dp
