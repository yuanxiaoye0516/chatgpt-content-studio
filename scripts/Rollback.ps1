param(
  [switch]$RestoreDispatcher
)
$ErrorActionPreference = 'Stop'
$studioRoot = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $studioRoot "config\studio.config.json"

if (Test-Path $cfgPath) {
  $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
  $cfg.sync.paused = $true
  $cfg.poller.enabled = $false
  $cfg | ConvertTo-Json -Depth 8 | Set-Content $cfgPath -Encoding UTF8
  Write-Host "Disabled sync and poller probe in $cfgPath"
}

if ($RestoreDispatcher) {
  $bk = "<agent-bridge-dir>\backup\2026-12-01-content-probe\gemini\bin\dispatch-task.mjs"
  $dst = "<agent-bridge-dir>\gemini\bin\dispatch-task.mjs"
  if (Test-Path $bk) {
    Copy-Item $bk $dst -Force
    Write-Host "Restored dispatch-task.mjs from backup: $bk"
  }
}
Write-Host "Rollback complete. Extension can also be removed from chrome://extensions or edge://extensions."
