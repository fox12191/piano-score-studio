$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'android\gradlew.bat'))) {
  throw 'Android 工程尚未生成。先运行 npm.cmd run android:add。'
}
if (-not (Test-Path -LiteralPath (Join-Path $sdkRoot 'platforms\android-36\android.jar'))) {
  throw '缺少 Android 36 SDK。先运行 scripts\setup-android.ps1 安装手机构建工具。'
}
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot
# Java's Windows Unix-domain socket fallback used by NIO selectors can fail in
# some TEMP directories. Keep Gradle's local coordination sockets in the
# standard writable Windows temp folder for reliable daemon connections.
$previousJavaToolOptions = $env:JAVA_TOOL_OPTIONS
$env:JAVA_TOOL_OPTIONS = (($previousJavaToolOptions + ' -Djdk.net.unixdomain.tmpdir=C:\Windows\Temp').Trim())
$androidRoot = Join-Path $projectRoot 'android'
Push-Location $androidRoot
try {
  & (Join-Path $androidRoot 'gradlew.bat') --no-daemon assembleDebug
  if ($LASTEXITCODE -ne 0) { throw "Android APK 构建失败，Gradle 退出码：$LASTEXITCODE" }
} finally {
  Pop-Location
  $env:JAVA_TOOL_OPTIONS = $previousJavaToolOptions
}
$apk = Join-Path $androidRoot 'app\build\outputs\apk\debug\app-debug.apk'
if (-not (Test-Path -LiteralPath $apk)) { throw 'Gradle 未生成 Android APK。' }
$release = Join-Path $projectRoot 'release\v0.8.0'
New-Item -ItemType Directory -Path $release -Force | Out-Null
$target = Join-Path $release '琴谱工作台-Android-v0.8.0.apk'
Copy-Item -LiteralPath $apk -Destination $target -Force
Write-Output "Android 安装包：$target"
