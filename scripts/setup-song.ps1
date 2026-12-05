$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$work = Join-Path $project '.tools\SongAnalysis'
$bundle = Join-Path $work 'bundle\SongAnalysis'
$runtime = Join-Path $bundle 'runtime'
$models = Join-Path $bundle 'models'
$dependencies = Join-Path $runtime 'Lib\site-packages'
$null = New-Item -ItemType Directory -Force -Path $models

function Get-Sha256($File) {
    $stream = [IO.File]::OpenRead($File)
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
    } finally {
        $sha.Dispose()
        $stream.Dispose()
    }
}

function Get-VerifiedFile($Url, $Destination, $Sha256) {
    if ((Test-Path -LiteralPath $Destination -PathType Leaf) -and
        (Get-Sha256 $Destination) -eq $Sha256) { return }
    $pending = "$Destination.download"
    curl.exe --silent --show-error --fail --location --retry 2 --output $pending $Url
    if ($LASTEXITCODE -ne 0 -or (Get-Sha256 $pending) -ne $Sha256) {
        throw "Download did not match the pinned checksum for $(Split-Path -Leaf $Destination)."
    }
    Move-Item -LiteralPath $pending -Destination $Destination -Force
}

$pythonArchive = Join-Path $work 'python-3.13.14-embeddable-amd64.zip'
Get-VerifiedFile 'https://www.python.org/ftp/python/3.13.14/python-3.13.14-embeddable-amd64.zip' $pythonArchive '2dcbfaca0c0742b6201209e5dbfc129ef5602e44544d6313b09eabc3931cdf65'
$null = New-Item -ItemType Directory -Force -Path $runtime
tar.exe -xf $pythonArchive -C $runtime
if ($LASTEXITCODE -ne 0) { throw 'Extracting the Python runtime failed.' }
@('python313.zip', '.', 'Lib\site-packages', 'import site') | Set-Content -LiteralPath (Join-Path $runtime 'python313._pth') -Encoding ascii
py -3.13 -m pip install --disable-pip-version-check --no-compile --upgrade --target $dependencies --requirement (Join-Path $PSScriptRoot 'song-requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Installing the song analysis packages failed. Use 64-bit Python 3.13 with pip.' }

$revision = '486643021f18a4d057d282fff1d11b89a30e9887'
$base = "https://huggingface.co/Best-Practice/spleeter-4stems-onnx/resolve/$revision"
$weights = [ordered]@{
    'vocals.onnx' = '341bd47da8a0ea590178e9d342cbd6ac168cf05f0bf8ce6a62d1ef18f8358701'
    'drums.onnx' = 'fe832ff1b9ea54b7d3fd8256fa464e21dbccb3cafa83d4f72d3ee2d5dc21f997'
    'bass.onnx' = 'be84af108ec6a5b538d35fd5643799393c4c0bbfa21f2ea1308ca1364a076d81'
    'other.onnx' = '9fa7fc4ecbe8d75f0b3c9fea65a0c8b7a32518a7c0ed55339036ad342fb8bedd'
}
foreach ($name in $weights.Keys) {
    Get-VerifiedFile "$base/${name}?download=true" (Join-Path $models $name) $weights[$name]
}

$licenseSource = 'https://raw.githubusercontent.com/madewith-bestpractice/spleeter-4stems-onnx/f59d8480fbf5e5bb20dece0cb1eab02adb725af2'
foreach ($file in @('LICENSE', 'NOTICE')) {
    curl.exe --silent --show-error --fail --location --retry 2 --output (Join-Path $models "$file.txt") "$licenseSource/$file"
    if ($LASTEXITCODE -ne 0) { throw "Cannot download the Spleeter ONNX $file." }
}

& (Join-Path $runtime 'python.exe') -X utf8 -c "import librosa, numpy, onnxruntime, scipy; from swift_f0 import SwiftF0; SwiftF0(); print('Local song analysis runtime is ready.')"
if ($LASTEXITCODE -ne 0) { throw 'The portable song analysis runtime did not start.' }
