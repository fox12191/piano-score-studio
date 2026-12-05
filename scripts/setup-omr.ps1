$ErrorActionPreference = 'Stop'

function Get-Sha256($file) {
    $stream = [IO.File]::OpenRead($file)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
    } finally {
        $sha.Dispose()
        $stream.Dispose()
    }
}

$workspace = Split-Path -Parent $PSScriptRoot
$target = Join-Path $workspace '.tools\Audiveris'
$existing = Get-ChildItem -LiteralPath $target -Filter Audiveris.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if ($existing) {
    Write-Host "Audiveris ready: $($existing.FullName)"
    exit 0
}

if ($env:PROCESSOR_ARCHITECTURE -notin @('AMD64', 'ARM64')) {
    throw 'This setup requires 64-bit Windows.'
}

$version = '5.11.0'
$name = "Audiveris-$version-windowsConsole-x86_64.msi"
$digest = '5f1b4e96a12c53c7da426814b76e599363c4181e291855996e0a6878dda95f71'
$download = Join-Path $env:TEMP $name
if (!(Test-Path -LiteralPath $download) -or (Get-Sha256 $download) -ine $digest) {
    Write-Host "Downloading Audiveris $version from GitHub..."
    curl.exe --fail --location --retry 3 --retry-all-errors --connect-timeout 20 --silent --show-error "https://github.com/Audiveris/audiveris/releases/download/$version/$name" --output $download
    if ($LASTEXITCODE -ne 0 -or (Get-Sha256 $download) -ine $digest) {
        throw 'Audiveris download failed or did not match its published SHA-256.'
    }
}

New-Item -ItemType Directory -Path $target -Force | Out-Null
$arguments = '/a "{0}" /qn TARGETDIR="{1}"' -f $download, $target
$installer = Start-Process msiexec.exe -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
$installed = Get-ChildItem -LiteralPath $target -Filter Audiveris.exe -Recurse | Select-Object -First 1
if ($installer.ExitCode -ne 0 -or !$installed) {
    throw "Audiveris extraction failed (Windows Installer code $($installer.ExitCode))."
}
Write-Host "Audiveris ready: $($installed.FullName)"
