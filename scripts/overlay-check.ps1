#Requires -Version 7.0
# Run from the repository root after npm run build. Prints Markdown locally.
[CmdletBinding()]
param(
  [ValidateSet('Windowed', 'Borderless', 'Fullscreen', 'Unknown')]
  [string]$GameMode = 'Unknown'
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Requires Windows' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $version = (Get-Content -Raw apps/desktop/package.json | ConvertFrom-Json).version
  $revision = git rev-parse --short HEAD
  $game = @(Get-Process -Name 'PathOfExile*' -ErrorAction SilentlyContinue |
    Where-Object { $_.MainWindowHandle -ne 0 })
  Add-Type -AssemblyName System.Windows.Forms
  $displays = [System.Windows.Forms.Screen]::AllScreens
  $smoke = 'Not built'
  if (Test-Path apps/desktop/out/main/index.js) {
    # Keep diagnostic output local. Do not include profiles, paths or logs in the report.
    $PSNativeCommandUseErrorActionPreference = $false
    $result = node scripts/smoke-test.mjs 2>&1
    $smoke = if ($LASTEXITCODE -eq 0) { 'Pass' } else { 'Fail' }
    if ($smoke -eq 'Fail') {
      $codes = [regex]::Matches(($result -join ' '), '0x[0-9a-fA-F]{8}') |
        ForEach-Object { $_.Value } | Select-Object -Unique
      $smoke = "Fail $codes"
    }
  }
  Write-Output "## Windows overlay verification"
  Write-Output ""
  Write-Output "- Desktop $version ($revision), Windows $([Environment]::OSVersion.Version)"
  Write-Output "- Electron smoke test $smoke"
  Write-Output "- Game mode $GameMode, candidate game windows $($game.Count)"
  Write-Output "- Displays $($displays.Count) (confirm actual resolution and scaling in Display Settings)"
  foreach ($display in $displays) {
    Write-Output "  - Reported bounds $($display.Bounds), primary $($display.Primary)"
  }
  Write-Output ""
  Write-Output "| Manual check | 100% | 125% | 150% |"
  Write-Output "| --- | --- | --- | --- |"
  foreach ($check in @(
    'Attach, change zones and switch foreground apps',
    'Interactive panel, Escape and click-through HUD',
    'Move between monitors, drag, resize and snap',
    'Restart, then disconnect secondary display and verify reachable bounds',
    'Copy an item, check price and verify trade results',
    'Vendor and stash highlights match the selected expression',
    'Grant a route, complete an objective and verify the next zone',
    'Disable plugin, quit and verify hotkey release'
  )) { Write-Output "| $check | Untested | Untested | Untested |" }
  Write-Output ""
  Write-Output "Record resolution, monitor order, steps, expected and actual behavior for each failure."
  if ($smoke -ne 'Pass' -or !$game.Count -or $displays.Count -lt 2 -or $GameMode -eq 'Unknown') {
    Write-Output "Preflight incomplete. Manual checks remain unverified."
    exit 1
  }
} finally {
  Pop-Location
}
