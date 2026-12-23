<#
.SYNOPSIS
  Exports local AUTERRA guest-portal leads to CSV on a USB flash drive.

.DESCRIPTION
  The lead database stays on the computer's internal disk. This script creates
  a new timestamped CSV file in the root of the selected USB drive and never
  overwrites existing files. All messages are ASCII for compatibility with
  Windows PowerShell 5.1 and cmd.exe.

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\export-to-usb.ps1 -List

.EXAMPLE
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\export-to-usb.ps1 -Drive E:
#>
[CmdletBinding()]
param(
  [string]$Drive,
  [switch]$List,
  [string]$Database,
  # Optional folder for tests/non-standard media instead of -Drive.
  [string]$OutDir
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot

function Get-RemovableDrives {
  @([System.IO.DriveInfo]::GetDrives() | Where-Object {
    $_.DriveType -eq [System.IO.DriveType]::Removable -and $_.IsReady
  })
}

if ($List) {
  $drives = Get-RemovableDrives
  if ($drives.Count -eq 0) {
    Write-Output 'No removable USB drives found.'
    exit 0
  }
  $drives | Select-Object Name, VolumeLabel | Format-Table -AutoSize
  exit 0
}

if ($Database -and -not (Test-Path -LiteralPath $Database)) {
  Write-Output "ERROR: test database not found: $Database"
  exit 1
}

if ($OutDir) {
  if (-not (Test-Path -LiteralPath $OutDir -PathType Container)) {
    Write-Output "ERROR: export folder not found: $OutDir"
    exit 1
  }
  $root = (Resolve-Path -LiteralPath $OutDir).Path
  if (-not $root.EndsWith('\')) { $root += '\' }
} elseif ($Drive) {
  $raw = $Drive.Trim()
  if ($raw -notmatch '^[A-Za-z]:\\?$') {
    Write-Output 'ERROR: specify a drive letter, for example: -Drive E:'
    exit 2
  }
  $root = $raw.Substring(0, 2).ToUpper() + '\'
  try {
    $info = [System.IO.DriveInfo]::new($root)
    if (-not $info.IsReady) { throw 'drive is not ready' }
  } catch {
    Write-Output "ERROR: drive $root is not available: $($_.Exception.Message)"
    exit 1
  }
  if ($info.DriveType -ne [System.IO.DriveType]::Removable) {
    Write-Output "WARNING: $root is not reported as removable. Export continues because you selected it explicitly."
  }
} else {
  $drives = Get-RemovableDrives
  if ($drives.Count -eq 0) {
    Write-Output 'ERROR: no removable USB drive found. Insert a flash drive, wait until it appears in Explorer, then retry. Use -Drive E: if needed.'
    exit 1
  }
  if ($drives.Count -gt 1) {
    Write-Output 'Several removable drives found:'
    $drives | Select-Object Name, VolumeLabel | Format-Table -AutoSize
    Write-Output 'ERROR: choose one explicitly, for example: -Drive E:'
    exit 2
  }
  $root = $drives[0].RootDirectory.FullName
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
  $node = Get-Command node -ErrorAction SilentlyContinue
}
if (-not $node) {
  Write-Output 'ERROR: Node.js was not found in PATH. Run the portal on this PC or install Node.js 24+.'
  exit 1
}

$stamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
$outPath = Join-Path $root ("auterra-guest-leads-{0}.csv" -f $stamp)

if (Test-Path -LiteralPath $outPath) {
  Write-Output "ERROR: file already exists: $outPath"
  exit 1
}

if ($Database) { $env:GUEST_PORTAL_DB = $Database }

Write-Output "Exporting guest leads to $root ..."
& $node.Source (Join-Path $PSScriptRoot 'export-leads.mjs') --out $outPath
if ($LASTEXITCODE -ne 0) {
  if (Test-Path -LiteralPath $outPath) { Remove-Item -LiteralPath $outPath -Force -ErrorAction SilentlyContinue }
  Write-Output "ERROR: export failed ($LASTEXITCODE). Nothing was written to the USB drive."
  exit $LASTEXITCODE
}

if (-not (Test-Path -LiteralPath $outPath)) {
  Write-Output 'ERROR: export reported success but the file was not found.'
  exit 1
}

$exported = Get-Item -LiteralPath $outPath
Write-Output ("DONE: {0}" -f $exported.FullName)
Write-Output ("SIZE: {0} bytes" -f $exported.Length)
Write-Output 'The CSV contains personal data. Share it only with authorized staff.'
Write-Output 'Use Safe Remove Hardware before unplugging the USB drive.'
exit 0
