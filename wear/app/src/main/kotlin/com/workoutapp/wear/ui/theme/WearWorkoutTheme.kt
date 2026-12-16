package com.workoutapp.wear.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Typography

/**
 * Obsidian, the phone and web app's dark theme, adapted onto a true-black OLED canvas so the watch
 * reads as the same product. Surfaces, hairlines, iris accent, and effort tiers match `web/src/index.css`.
 *
 * Iris is reserved for the primary action, the current or selected item, running timers, and real
 * progress. Text on iris is always [OnAccent], never white. Completion and "synced" read teal so
 * they never pass for the next action.
 */
object Palette {
    val Background = Color(0xFF000000)
    val Surface = Color(0xFF121217)
    val SurfaceRaised = Color(0xFF1B1B22)
    val SurfaceHover = Color(0xFF25252E)
    val Border = Color(0xFF23232C)
    val BorderHover = Color(0xFF4A4A58)
    val Text = Color(0xFFEEEEF2)
    val Muted = Color(0xFFA3A3B0)
    val Faint = Color(0xFF8C8C9A)
    val Accent = Color(0xFFA999FF)
    val AccentDim = Color(0xFF8C7AE6)
    val AccentContainer = Color(0xFF1A1730)
    val OnAccent = Color(0xFF0F0A2B)
    val Green = Color(0xFF5FD68F)
    val Teal = Color(0xFF5ED8C3)
    val TealContainer = Color(0xFF0D211E)
    val Amber = Color(0xFFF6BD48)
    val AmberContainer = Color(0xFF261D0B)
    val Red = Color(0xFFFF6B6B)
    val RedContainer = Color(0xFF261012)
    /** A destructive button's fill: [RedContainer] is too close to the black canvas to read as a button. */
    val RedButton = Color(0xFF3B191C)
    val Blue = Color(0xFF62A9FF)
    val BlueContainer = Color(0xFF0F1B2B)

    // The RIR effort scale shared with the web selector (--effort-max/-hard/-moderate/-easy).
    val EffortMax = Red
    val EffortHard = Color(0xFFFF9A4D)
    val EffortModerate = Amber
    val EffortEasy = Green
}

private val WorkoutColorScheme = ColorScheme(
    primary = Palette.Accent,
    primaryDim = Palette.AccentDim,
    primaryContainer = Palette.AccentContainer,
    onPrimary = Palette.OnAccent,
    onPrimaryContainer = Palette.Accent,
    secondary = Palette.Blue,
    secondaryDim = Palette.Blue,
    secondaryContainer = Palette.BlueContainer,
    onSecondary = Palette.Background,
    onSecondaryContainer = Palette.Blue,
    tertiary = Palette.Teal,
    tertiaryDim = Palette.Teal,
    tertiaryContainer = Palette.TealContainer,
    onTertiary = Palette.OnAccent,
    onTertiaryContainer = Palette.Teal,
    surfaceContainerLow = Palette.Surface,
    surfaceContainer = Palette.SurfaceRaised,
    surfaceContainerHigh = Palette.SurfaceHover,
    onSurface = Palette.Text,
    onSurfaceVariant = Palette.Muted,
    outline = Palette.BorderHover,
    outlineVariant = Palette.Border,
    background = Palette.Background,
    onBackground = Palette.Text,
    error = Palette.Red,
    errorDim = Palette.Red,
    errorContainer = Palette.RedContainer,
    onError = Palette.Background,
    onErrorContainer = Palette.Red
)

// Counters, timers and loads change in place: tabular figures stop them jittering sideways, and the
// bold, tightly tracked cut matches the web's display numbers.
private fun TextStyle.figures(): TextStyle = copy(fontFeatureSettings = "tnum", fontWeight = FontWeight.Bold, letterSpacing = (-0.02).em)

private fun TextStyle.tabular(): TextStyle = copy(fontFeatureSettings = "tnum")

private fun TextStyle.heading(): TextStyle = copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em)

private val WorkoutTypography = Typography().let { base ->
    base.copy(
        displayLarge = base.displayLarge.figures(),
        displayMedium = base.displayMedium.figures(),
        displaySmall = base.displaySmall.figures(),
        numeralExtraLarge = base.numeralExtraLarge.figures(),
        numeralLarge = base.numeralLarge.figures(),
        numeralMedium = base.numeralMedium.figures(),
        numeralSmall = base.numeralSmall.figures(),
        numeralExtraSmall = base.numeralExtraSmall.figures(),
        titleLarge = base.titleLarge.heading(),
        titleMedium = base.titleMedium.heading(),
        titleSmall = base.titleSmall.heading(),
        labelSmall = base.labelSmall.tabular(),
        labelMedium = base.labelMedium.tabular()
    )
}

/**
 * Text sized to the face, so a small watch shows the same proportions as a large one instead of the
 * same letters crowded into less room. It never drops below a legible size, and the system font
 * size still applies on top.
 */
private fun Typography.scaledTo(scale: Float): Typography {
    fun TextStyle.scaled(): TextStyle {
        val size = fontSize.value
        val fitted = (size * scale).coerceAtLeast(minOf(size, MIN_TEXT_SP))
        return copy(fontSize = fitted.sp, lineHeight = (lineHeight.value * fitted / size).sp)
    }
    return copy(
        displayLarge = displayLarge.scaled(), displayMedium = displayMedium.scaled(), displaySmall = displaySmall.scaled(),
        titleLarge = titleLarge.scaled(), titleMedium = titleMedium.scaled(), titleSmall = titleSmall.scaled(),
        labelLarge = labelLarge.scaled(), labelMedium = labelMedium.scaled(), labelSmall = labelSmall.scaled(),
        bodyLarge = bodyLarge.scaled(), bodyMedium = bodyMedium.scaled(), bodySmall = bodySmall.scaled(), bodyExtraSmall = bodyExtraSmall.scaled(),
        numeralExtraLarge = numeralExtraLarge.scaled(), numeralLarge = numeralLarge.scaled(), numeralMedium = numeralMedium.scaled(),
        numeralSmall = numeralSmall.scaled(), numeralExtraSmall = numeralExtraSmall.scaled()
    )
}

/** The face the type scale is drawn for; smaller faces shrink from here and larger ones keep it. */
private const val REFERENCE_FACE_DP = 225f
private const val MIN_FACE_SCALE = 0.84f
private const val MIN_TEXT_SP = 11f

@Composable
fun WearWorkoutTheme(content: @Composable () -> Unit) {
    val face = LocalConfiguration.current.screenWidthDp
    val typography = remember(face) { WorkoutTypography.scaledTo((face / REFERENCE_FACE_DP).coerceIn(MIN_FACE_SCALE, 1f)) }
    MaterialTheme(colorScheme = WorkoutColorScheme, typography = typography, content = content)
}

/** Effort tiers shared with the web RIR selector: 0 max, 1 hard, 2 moderate, 3+ easy. */
fun rirColor(rir: String?): Color = when (rir) {
    "0" -> Palette.EffortMax
    "1" -> Palette.EffortHard
    "2" -> Palette.EffortModerate
    null -> Palette.Muted
    else -> Palette.EffortEasy
}
