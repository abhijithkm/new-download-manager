# Downloads aria2, yt-dlp, Deno and FFmpeg for Windows, checks the SHA-256 of every
# download against scripts/tools.lock.json, and puts only the program files and their
# licence texts into resources/bin. resources/bin/tools.json records the versions that
# are there.
#
# Run: pwsh scripts/fetch-tools.ps1          (skips a program that is already there)
#      pwsh scripts/fetch-tools.ps1 -Force   (fetches everything again)
#
# If tools.lock.json has an empty sha256, or the hash does not match, the script prints
# the hash of what it downloaded and stops with exit code 1. A download is never
# unpacked or copied before its hash has matched.

param([switch]$Force)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
$lock = Get-Content -Raw (Join-Path $PSScriptRoot 'tools.lock.json') | ConvertFrom-Json
$bin = Join-Path $root 'resources\bin'
$versionsFile = Join-Path $bin 'tools.json'

Add-Type -AssemblyName System.IO.Compression.FileSystem

# The files each program leaves in resources\bin.
$programs = [ordered]@{
  aria2  = @('aria2c.exe', 'aria2-COPYING.txt')
  ytdlp  = @('yt-dlp.exe', 'yt-dlp-LICENSE.txt', 'yt-dlp-THIRD_PARTY_LICENSES.txt')
  deno   = @('deno.exe', 'deno-LICENSE.md')
  ffmpeg = @('ffmpeg.exe', 'ffprobe.exe', 'ffmpeg-LICENSE.txt', 'ffmpeg-README.txt')
}

# Stops the run when a download is not the one the lock names.
class HashStop : Exception {
  HashStop([string]$message) : base($message) {}
}

# The versions in tools.json, as a hashtable (empty when the file is not there).
function Read-Versions {
  $versions = [ordered]@{}
  if (Test-Path -LiteralPath $versionsFile) {
    $saved = Get-Content -Raw -LiteralPath $versionsFile | ConvertFrom-Json
    foreach ($property in $saved.PSObject.Properties) { $versions[$property.Name] = $property.Value }
  }
  return $versions
}

# Downloads one file into the work folder and checks its SHA-256 against the lock.
function Get-Checked([string]$url, [string]$sha256, [string]$to) {
  Write-Host "Downloading $url"
  Invoke-WebRequest -Uri $url -OutFile $to
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $to).Hash.ToLowerInvariant()
  if ([string]::IsNullOrWhiteSpace($sha256)) {
    Write-Host "SHA-256 of the download: $hash"
    throw [HashStop]::new('tools.lock.json has no sha256 yet. Check this hash against the release page, write it into tools.lock.json, then run again.')
  }
  if ($hash -ne $sha256.ToLowerInvariant()) {
    throw [HashStop]::new("SHA-256 mismatch. Expected $sha256, got $hash. The download was deleted.")
  }
}

# Copies one entry of a zip archive to a file in resources\bin.
function Save-Entry($archive, [string]$entryName, [string]$as) {
  $entry = $archive.GetEntry($entryName)
  if (-not $entry) { throw "$entryName was not found in the archive." }
  [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $bin $as), $true)
}

# One new, empty folder for every untrusted download.
$work = Join-Path ([IO.Path]::GetTempPath()) ('dm-tools-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null

$exitCode = 0
try {
  New-Item -ItemType Directory -Force -Path $bin | Out-Null

  foreach ($key in $programs.Keys) {
    $tool = $lock.$key
    $versions = Read-Versions
    $present = ($programs[$key] | Where-Object { -not (Test-Path -LiteralPath (Join-Path $bin $_)) }).Count -eq 0
    if (-not $Force -and $present -and $versions[$key] -eq $tool.version) {
      Write-Host "$key $($tool.version) is already there."
      continue
    }

    switch ($key) {
      'aria2' {
        $zip = Join-Path $work 'aria2.zip'
        Get-Checked $tool.url $tool.sha256 $zip
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
          # aria2 is under the GPL: its licence text ships with every copy of the program.
          $exe = $archive.Entries | Where-Object { $_.Name -eq 'aria2c.exe' } | Select-Object -First 1
          if (-not $exe) { throw 'aria2c.exe was not found in the archive.' }
          $licence = $archive.Entries | Where-Object { $_.Name -eq 'COPYING' } | Select-Object -First 1
          if (-not $licence) { throw 'COPYING (the aria2 licence) was not found in the archive.' }
          [IO.Compression.ZipFileExtensions]::ExtractToFile($exe, (Join-Path $bin 'aria2c.exe'), $true)
          [IO.Compression.ZipFileExtensions]::ExtractToFile($licence, (Join-Path $bin 'aria2-COPYING.txt'), $true)
        }
        finally { $archive.Dispose() }
      }
      'ytdlp' {
        # Check every download first, then copy.
        $exe = Join-Path $work 'yt-dlp.exe'
        Get-Checked $tool.url $tool.sha256 $exe
        $texts = @()
        foreach ($text in $tool.texts) {
          $file = Join-Path $work $text.as
          Get-Checked $text.url $text.sha256 $file
          $texts += , @($file, $text.as)
        }
        Copy-Item -LiteralPath $exe -Destination (Join-Path $bin 'yt-dlp.exe') -Force
        foreach ($text in $texts) { Copy-Item -LiteralPath $text[0] -Destination (Join-Path $bin $text[1]) -Force }
      }
      'deno' {
        $zip = Join-Path $work 'deno.zip'
        Get-Checked $tool.url $tool.sha256 $zip
        $texts = @()
        foreach ($text in $tool.texts) {
          $file = Join-Path $work $text.as
          Get-Checked $text.url $text.sha256 $file
          $texts += , @($file, $text.as)
        }
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try { Save-Entry $archive 'deno.exe' 'deno.exe' }
        finally { $archive.Dispose() }
        foreach ($text in $texts) { Copy-Item -LiteralPath $text[0] -Destination (Join-Path $bin $text[1]) -Force }
      }
      'ffmpeg' {
        $zip = Join-Path $work 'ffmpeg.zip'
        Get-Checked $tool.url $tool.sha256 $zip
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        try {
          $first = $archive.Entries | Where-Object { $_.FullName -match '^[^/]+/bin/ffmpeg\.exe$' } | Select-Object -First 1
          if (-not $first) { throw '<top folder>/bin/ffmpeg.exe was not found in the archive.' }
          $top = $first.FullName.Split('/')[0]
          Save-Entry $archive "$top/bin/ffmpeg.exe" 'ffmpeg.exe'
          Save-Entry $archive "$top/bin/ffprobe.exe" 'ffprobe.exe'
          Save-Entry $archive "$top/LICENSE" 'ffmpeg-LICENSE.txt'
          Save-Entry $archive "$top/README.txt" 'ffmpeg-README.txt'
        }
        finally { $archive.Dispose() }
      }
    }

    $versions = Read-Versions
    $versions[$key] = $tool.version
    $versions | ConvertTo-Json | Set-Content -LiteralPath $versionsFile -Encoding utf8
    Write-Host "$key $($tool.version) is in resources\bin (SHA-256 of every download matched)."
  }
}
catch [HashStop] {
  Write-Host $_.Exception.Message
  $exitCode = 1
}
finally {
  Remove-Item -Recurse -Force -LiteralPath $work -ErrorAction SilentlyContinue
}

exit $exitCode
