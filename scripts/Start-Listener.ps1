param(
  [switch]$Background
)
$root = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $root "server\studio_cli.mjs"
if ($Background) {
  Start-Process -FilePath "node" -ArgumentList "`"$cli`" serve" -WorkingDirectory $root -WindowStyle Hidden
  Write-Host "Started ChatGPT Content Studio listener in background (127.0.0.1:18791)."
} else {
  Set-Location $root
  node $cli serve
}
