#requires -Version 5.1
<#
.SYNOPSIS
    Downloads the FFmpeg 9.0.2 "essentials" Windows build used by FeatherCut
    and places ffmpeg.exe / ffprobe.exe in src-tauri/binaries/.

.DESCRIPTION
    The archive is fetched from Gyan Doshi's codexffmpeg GitHub release
    (the same build published on gyan.dev) and verified with SHA-256.
#>
[CmdletBinding()]
param(
    [string]$Destination = (Join-Path $PSScriptRoot '..\src-tauri\binaries')
)

$ErrorActionPreference = 'Stop'

$Version = '9.0.2'
$ArchiveName = "ffmpeg-$Version-essentials_build.zip"
$Url = "https://github.com/GyanD/codexffmpeg/releases/download/$Version/$ArchiveName"
$Sha256 = '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba'

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("feathercut-ffmpeg-" + [guid]::NewGuid().ToString('N'))
$zipPath = Join-Path $work $ArchiveName
$extractPath = Join-Path $work 'extracted'

try {
    New-Item -ItemType Directory -Force -Path $work | Out-Null
    Write-Host "Downloading FFmpeg $Version essentials build..."
    Write-Host "  $Url"
    Invoke-WebRequest -Uri $Url -OutFile $zipPath -UseBasicParsing

    $actual = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $Sha256) {
        throw "SHA-256 mismatch for $ArchiveName. Expected $Sha256, got $actual."
    }
    Write-Host 'SHA-256 verified.'

    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
    $binDir = Get-ChildItem -LiteralPath $extractPath -Directory | Select-Object -First 1 | ForEach-Object { Join-Path $_.FullName 'bin' }
    if (-not $binDir -or -not (Test-Path (Join-Path $binDir 'ffmpeg.exe'))) {
        throw 'Could not find bin/ffmpeg.exe in the downloaded archive.'
    }

    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $targets = @{
        'ffmpeg.exe'  = 'ffmpeg-x86_64-pc-windows-msvc.exe'
        'ffprobe.exe' = 'ffprobe-x86_64-pc-windows-msvc.exe'
    }
    foreach ($source in $targets.Keys) {
        $from = Join-Path $binDir $source
        $to = Join-Path $Destination $targets[$source]
        if (-not (Test-Path -LiteralPath $from)) {
            throw "Missing $source in the downloaded archive."
        }
        Copy-Item -LiteralPath $from -Destination $to -Force
        Write-Host "Installed $($targets[$source])"
    }

    Write-Host ''
    & (Join-Path $Destination 'ffmpeg-x86_64-pc-windows-msvc.exe') -version | Select-Object -First 1
    Write-Host 'Done. FFmpeg is licensed under GPL-3.0; see THIRD_PARTY_NOTICES.md.'
}
finally {
    if (Test-Path -LiteralPath $work) {
        Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}
