$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$downloadRoot = Join-Path $projectRoot '.tools\android-sdk'
$archive = Join-Path $downloadRoot 'commandlinetools-win-15859902_latest.zip'
$extractRoot = Join-Path $sdkRoot '.temp\piano-commandline-tools'
$toolsHome = Join-Path $sdkRoot 'cmdline-tools\latest'
$url = 'https://dl.google.com/android/repository/commandlinetools-win-15859902_latest.zip'
$expectedSha256 = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'
New-Item -ItemType Directory -Path $downloadRoot, (Split-Path $toolsHome -Parent) -Force | Out-Null
if (-not (Test-Path -LiteralPath $archive)) {
  Invoke-WebRequest -Uri $url -OutFile $archive
}
$shaBuilder = [Security.Cryptography.SHA256]::Create()
$sha = [BitConverter]::ToString($shaBuilder.ComputeHash([IO.File]::ReadAllBytes($archive))).Replace('-', '').ToLowerInvariant()
$shaBuilder.Dispose()
if ($sha -ne $expectedSha256) { throw 'Android 命令行工具 SHA-256 校验失败，停止安装。' }
$managerExpected = Join-Path -Path $toolsHome -ChildPath 'bin\sdkmanager.bat'
if (-not (Test-Path -LiteralPath $managerExpected)) {
  if (Test-Path -LiteralPath $extractRoot) { Remove-Item -LiteralPath $extractRoot -Recurse -Force }
  New-Item -ItemType Directory -Path $extractRoot -Force | Out-Null
  Expand-Archive -LiteralPath $archive -DestinationPath $extractRoot -Force
  New-Item -ItemType Directory -Path $toolsHome -Force | Out-Null
  Copy-Item -Path (Join-Path $extractRoot 'cmdline-tools\*') -Destination $toolsHome -Recurse -Force
}
$sdkManager = Join-Path $toolsHome 'bin\sdkmanager.bat'
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot
$env:JAVA_HOME = (Split-Path (Split-Path (Get-Command java.exe).Source -Parent) -Parent)
$yes = 1..40 | ForEach-Object { 'y' }
$yes | & $sdkManager "--sdk_root=$sdkRoot" --licenses
if ($LASTEXITCODE -ne 0) { throw 'Android SDK 许可证初始化失败。' }
& $sdkManager "--sdk_root=$sdkRoot" 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0'
if ($LASTEXITCODE -ne 0) { throw 'Android 平台或构建工具安装失败。' }
Write-Output "Android SDK 已准备：$sdkRoot"
