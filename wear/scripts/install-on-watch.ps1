[CmdletBinding()]
param(
    [string]$Address,
    [string]$PairAddress,
    [string]$PairCode,
    [string]$Serial,
    [ValidateSet("release", "debug")]
    [string]$BuildType = "release",
    [string]$WorkoutApiOrigin,
    [switch]$BuildOnly
)

$ErrorActionPreference = "Stop"

function Resolve-AndroidSdk {
    foreach ($candidate in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, (Join-Path $env:LOCALAPPDATA "Android\Sdk"))) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { return $candidate }
    }
    throw "Android SDK not found. Install Android SDK or set ANDROID_HOME."
}

function Resolve-JavaHome {
    if ($env:JAVA_HOME -and (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
        return $env:JAVA_HOME
    }
    $roots = @(
        "C:\Program Files\Eclipse Adoptium",
        "C:\Program Files\Java",
        (Join-Path $env:USERPROFILE ".jdks")
    )
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root)) { continue }
        $match = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
            Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName "bin\java.exe") } |
            Sort-Object Name -Descending |
            Select-Object -First 1
        if ($match) { return $match.FullName }
    }
    throw "JDK 17 or 21 not found. Set JAVA_HOME to a valid JDK installation."
}

function Ensure-LocalReleaseKeystore {
    param([string]$JavaHome, [string]$WearRoot)

    $hasEnv = $env:ANDROID_KEYSTORE_PATH -and $env:ANDROID_KEYSTORE_PASSWORD -and $env:ANDROID_KEY_ALIAS -and $env:ANDROID_KEY_PASSWORD
    $propsFile = Join-Path $WearRoot "keystore.properties"
    if ($hasEnv -or (Test-Path -LiteralPath $propsFile)) {
        return $null
    }

    $androidDir = Join-Path $env:USERPROFILE ".android"
    if (-not (Test-Path -LiteralPath $androidDir)) {
        New-Item -ItemType Directory -Path $androidDir | Out-Null
    }
    $keystorePath = Join-Path $androidDir "workout-wear-sideload.jks"
    $alias = "workout-wear-sideload"
    $pass = "workout-wear-local"

    if (-not (Test-Path -LiteralPath $keystorePath)) {
        $keytool = Join-Path $JavaHome "bin\keytool.exe"
        Write-Host "Generating persistent local sideload signing key at $keystorePath..."
        & $keytool -genkeypair -v `
            -keystore $keystorePath `
            -storetype PKCS12 `
            -storepass $pass `
            -keypass $pass `
            -alias $alias `
            -keyalg RSA `
            -keysize 2048 `
            -validity 10000 `
            -dname "CN=WorkoutApp Wear Sideload, O=WorkoutApp, L=Local, C=US" | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to create local sideload keystore with keytool."
        }
    }

    return @{
        ANDROID_KEYSTORE_PATH     = $keystorePath
        ANDROID_KEYSTORE_PASSWORD = $pass
        ANDROID_KEY_ALIAS         = $alias
        ANDROID_KEY_PASSWORD      = $pass
        ANDROID_KEYSTORE_TYPE     = "PKCS12"
    }
}

function Find-ApkSigner {
    param([string]$AndroidSdk)
    $buildToolsDir = Join-Path $AndroidSdk "build-tools"
    if (-not (Test-Path -LiteralPath $buildToolsDir)) { return $null }
    $latest = Get-ChildItem -LiteralPath $buildToolsDir -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) { return $null }
    $jar = Join-Path $latest.FullName "lib\apksigner.jar"
    if (Test-Path -LiteralPath $jar) { return $jar }
    return $null
}

$androidSdk = Resolve-AndroidSdk
$javaHome = Resolve-JavaHome
$env:ANDROID_HOME = $androidSdk
$env:JAVA_HOME = $javaHome

if ($WorkoutApiOrigin) {
    $apiUri = $null
    if (-not [Uri]::TryCreate($WorkoutApiOrigin, [UriKind]::Absolute, [ref]$apiUri) -or
        $apiUri.Scheme -notin @("http", "https")) {
        throw "WorkoutApiOrigin must be an absolute HTTP or HTTPS URL."
    }
    if ($BuildType -eq "release" -and $apiUri.Scheme -ne "https") {
        throw "Release APKs require an HTTPS WorkoutApiOrigin. Use -BuildType debug for local HTTP testing."
    }
}

$wearRoot = Split-Path -Parent $PSScriptRoot
$gradle = Join-Path $wearRoot "gradlew.bat"
$tempEnv = $null
if ($BuildType -eq "release") {
    $tempEnv = Ensure-LocalReleaseKeystore -JavaHome $javaHome -WearRoot $wearRoot
}

$gradleTask = if ($BuildType -eq "release") { ":app:assembleRelease" } else { ":app:assembleDebug" }
$gradleArgs = @("--no-daemon", $gradleTask)
if ($WorkoutApiOrigin) {
    $gradleArgs += "-PworkoutApiOrigin=$WorkoutApiOrigin"
}

$previousEnv = @{}
Push-Location $wearRoot
try {
    if ($tempEnv) {
        foreach ($key in $tempEnv.Keys) {
            $previousEnv[$key] = [Environment]::GetEnvironmentVariable($key, "Process")
            [Environment]::SetEnvironmentVariable($key, $tempEnv[$key], "Process")
        }
    }
    Write-Host "Building Wear OS $BuildType APK..."
    & $gradle @gradleArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Wear OS $BuildType build failed with exit code $LASTEXITCODE."
    }
} finally {
    foreach ($key in $previousEnv.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previousEnv[$key], "Process")
    }
    Pop-Location
}

$builtApk = if ($BuildType -eq "release") {
    Join-Path $wearRoot "app\build\outputs\apk\release\app-release.apk"
} else {
    Join-Path $wearRoot "app\build\outputs\apk\debug\app-debug.apk"
}

if (-not (Test-Path -LiteralPath $builtApk)) {
    throw "Signed APK not found at $builtApk. Check signing configuration if an unsigned APK was generated."
}

$distDir = Join-Path $wearRoot "dist"
if (-not (Test-Path -LiteralPath $distDir)) {
    New-Item -ItemType Directory -Path $distDir | Out-Null
}
$outputName = "workout-wear-$BuildType.apk"
$distApk = Join-Path $distDir $outputName
Copy-Item -LiteralPath $builtApk -Destination $distApk -Force

$apkSigner = Find-ApkSigner -AndroidSdk $androidSdk
$certDigest = $null
if ($apkSigner) {
    $javaExe = Join-Path $javaHome "bin\java.exe"
    $verifyOut = & $javaExe -jar $apkSigner verify --verbose --print-certs $distApk 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "APK signature verification failed:`n$($verifyOut -join "`n")"
    }
    $digestLine = $verifyOut | Where-Object { $_ -match "SHA-256 digest:" } | Select-Object -First 1
    if ($digestLine) { $certDigest = ($digestLine -split "SHA-256 digest:\s*", 2)[1].Trim() }
}

$sizeMb = [Math]::Round((Get-Item -LiteralPath $distApk).Length / 1MB, 2)
Write-Host ""
Write-Host "Ready to sideload: $distApk ($sizeMb MB)"
if ($certDigest) {
    Write-Host "Signing cert SHA-256: $certDigest"
}

if ($BuildOnly) {
    Write-Host ""
    Write-Host "Transfer $outputName to your phone and install it on your watch with Wear Installer 2 or Bugjaeger,"
    Write-Host "or run: .\wear\scripts\install-on-watch.cmd -Address <watch-ip:port>"
    exit 0
}

$adb = Join-Path $androidSdk "platform-tools\adb.exe"
if (-not (Test-Path -LiteralPath $adb)) {
    throw "Android platform-tools were not found at $adb."
}

if ($PairAddress) {
    if (-not $PairCode) {
        throw "Pass -PairCode alongside -PairAddress (both are shown under Watch Settings > Developer options > Wireless debugging > Pair new device)."
    }
    Write-Host "Pairing with watch at $PairAddress..."
    & $adb pair $PairAddress $PairCode
    if ($LASTEXITCODE -ne 0) {
        throw "adb pair failed. Confirm the watch and PC are on the same Wi-Fi network and the pairing dialog is still open."
    }
}

if ($Address) {
    Write-Host "Connecting to watch at $Address..."
    & $adb connect $Address
    if ($LASTEXITCODE -ne 0) {
        throw "adb connect $Address failed. Confirm Wireless debugging is enabled on the watch."
    }
    if (-not $Serial) { $Serial = $Address }
}

if (-not $Serial) {
    $connected = @(& $adb devices | Where-Object { $_ -match '^\S+\s+device$' } |
        ForEach-Object { ($_ -split '\s+')[0] })
    $watches = @()
    foreach ($dev in $connected) {
        $chars = (& $adb -s $dev shell getprop ro.build.characteristics 2>$null) -join ""
        if ($chars -match "watch") { $watches += $dev }
    }
    if ($watches.Count -eq 0) {
        throw "No Wear OS watch detected via ADB. Enable Developer options > Wireless debugging on your watch, then run:`n  .\wear\scripts\install-on-watch.cmd -PairAddress <ip:pair-port> -PairCode <code> -Address <ip:connect-port>`nOr use -BuildOnly to produce $distApk for phone-to-watch sideloading."
    }
    if ($watches.Count -gt 1) {
        throw "Multiple Wear OS devices connected ($($watches -join ', ')). Pass -Serial to select one."
    }
    $Serial = $watches[0]
}

Write-Host "Installing $outputName onto $Serial..."
& $adb -s $Serial install -r $distApk
if ($LASTEXITCODE -ne 0) {
    throw "adb install failed on $Serial. If upgrading from an APK signed with a different key, uninstall the previous Workout watch app once, then re-run this script."
}

& $adb -s $Serial shell am start -n "com.workoutapp.wear/.MainActivity" | Out-Null
Write-Host "Installed and launched Workout ($BuildType) on $Serial."
