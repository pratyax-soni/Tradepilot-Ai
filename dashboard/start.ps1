# Opens the local dashboard. Keep this window open while you use it.
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
python dashboard\server.py --open
