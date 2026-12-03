$procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'chatgpt-content-studio\\server\\studio_cli\.mjs.*serve' }
if (-not $procs) {
  Write-Host "No running ChatGPT Content Studio listener process found."
  exit 0
}
foreach ($p in $procs) {
  Stop-Process -Id $p.ProcessId -Force
  Write-Host "Stopped listener PID $($p.ProcessId)"
}
