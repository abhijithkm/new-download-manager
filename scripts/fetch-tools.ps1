# Downloads aria2 for Windows, checks its SHA-256 against scripts/tools.lock.json,
# and extracts only aria2c.exe and its licence text into resources/bin.
#
# Run: pwsh scripts/fetch-tools.ps1
#
# If tools.lock.json has an empty sha256, the script prints the hash of what it
# downloaded and stops with exit code 1. Compare that hash with the digest shown
# on the aria2 release page, write it into tools.lock.json, and run again.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$lock = Get-Content -Raw (Join-Path $PSScriptRoot 'tools.lock.json') | ConvertFrom-Json
$tool = $lock.aria2

# A new, empty folder for the untrusted download.
$work = Join-Path ([IO.Path]::GetTempPath()) ('dm-tools-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null

$exitCode = 0
try {
  $zip = Join-Path $work 'aria2.zip'
  Write-Host "Downloading aria2 $($tool.version) from $($tool.url)"
  Invoke-WebRequest -Uri $tool.url -OutFile $zip

  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()

  if ([string]::IsNullOrWhiteSpace($tool.sha256)) {
    Write-Host "SHA-256 of the download: $hash"
    Write-Host 'tools.lock.json has no sha256 yet. Check this hash against the release page, write it into tools.lock.json, then run again.'
    $exitCode = 1
  }
  elseif ($hash -ne $tool.sha256.ToLowerInvariant()) {
    Write-Host "SHA-256 mismatch. Expected $($tool.sha256), got $hash. The download was deleted."
    $exitCode = 1
  }
  else {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
      $entry = $archive.Entries | Where-Object { $_.Name -eq 'aria2c.exe' } | Select-Object -First 1
      if (-not $entry) { throw 'aria2c.exe was not found in the archive.' }
      # aria2 is under the GPL: its licence text ships with every copy of the program.
      $licence = $archive.Entries | Where-Object { $_.Name -eq 'COPYING' } | Select-Object -First 1
      if (-not $licence) { throw 'COPYING (the aria2 licence) was not found in the archive.' }
      $bin = Join-Path $root 'resources\bin'
      New-Item -ItemType Directory -Force -Path $bin | Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $bin 'aria2c.exe'), $true)
      [IO.Compression.ZipFileExtensions]::ExtractToFile($licence, (Join-Path $bin 'aria2-COPYING.txt'), $true)
    }
    finally {
      $archive.Dispose()
    }
    Write-Host "aria2c.exe $($tool.version) is in resources\bin (SHA-256 of the zip matched)."
  }
}
finally {
  Remove-Item -Recurse -Force -LiteralPath $work -ErrorAction SilentlyContinue
}

exit $exitCode
