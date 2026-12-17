Get-CimInstance Win32_Process -Filter "name='chrome.exe'" | ForEach-Object {
  $cl = [string]$_.CommandLine
  $head = if ($cl -match '--headless') { 'HEADLESS' } else { 'windowed' }
  "{0} {1} {2}MB" -f $_.ProcessId, $head, [math]::Round((Get-Process -Id $_.ProcessId).WS/1MB)
}
