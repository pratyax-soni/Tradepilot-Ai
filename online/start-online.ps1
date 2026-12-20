# Puts this PC's dashboard online at the fixed TradePilot address.
#   1. starts the dashboard server (read-only remote route enabled with the key from online\.env.local);
#   2. opens a fresh Cloudflare quick tunnel to it and waits for its address;
#   3. tells the Worker where the tunnel is now (KV key "url").
# Keep this PC on and awake. Run again after a restart; it replaces the old tunnel.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here
$port = 8765
$log = Join-Path $here 'tunnel.log'
$pids = Join-Path $here '.pids'

$envFile = Join-Path $here '.env.local'
if (-not (Test-Path $envFile)) { throw 'Run online\setup-secrets.ps1 first.' }
$edge = ((Get-Content $envFile) | Where-Object { $_ -like 'NPT_EDGE_KEY=*' }) -replace '^NPT_EDGE_KEY=', ''
if ($edge.Length -lt 32) { throw 'NPT_EDGE_KEY in online\.env.local is missing. Run online\setup-secrets.ps1.' }

$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cloudflared) {
    $cloudflared = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Cloudflare.cloudflared*" -Recurse -Filter cloudflared.exe -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $cloudflared) { throw 'cloudflared is not installed: winget install --id Cloudflare.cloudflared' }

# Stop what an earlier run of this script started (only those).
if (Test-Path $pids) {
    foreach ($id in (Get-Content $pids)) { try { Stop-Process -Id ([int]$id) -Force -ErrorAction Stop } catch {} }
    Remove-Item $pids
}

function Test-Remote {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 -Uri "http://127.0.0.1:$port/api/remote-state" -Headers @{ 'X-NPT-Edge-Key' = $edge }
        return $r.StatusCode -eq 200
    } catch { return $false }
}

$started = @()
if (-not (Test-Remote)) {
    $busy = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if ($busy) { throw "Port $port is used by another dashboard window started without the online key. Close it (Ctrl+C) and run this again." }
    $env:NPT_EDGE_KEY = $edge
    # The py launcher picks the installed Python, not a tool's private one that happens to be first on PATH.
    $py = Get-Command py -ErrorAction SilentlyContinue
    $python = if ($py) { $py.Source } else { (Get-Command python).Source }
    $pyArgs = if ($py) { @('-3', 'dashboard\server.py', '--port', "$port") } else { @('dashboard\server.py', '--port', "$port") }
    $server = Start-Process -FilePath $python -ArgumentList $pyArgs -WorkingDirectory $root -WindowStyle Hidden -PassThru
    Remove-Item Env:NPT_EDGE_KEY
    $started += $server.Id
    $deadline = (Get-Date).AddSeconds(40)
    while (-not (Test-Remote)) {
        if ((Get-Date) -gt $deadline) { throw 'The dashboard server did not start.' }
        Start-Sleep -Seconds 2
    }
}

if (Test-Path $log) { Remove-Item $log }
$tunnel = Start-Process -FilePath $cloudflared -ArgumentList @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$port", '--logfile', "`"$log`"") -WindowStyle Hidden -PassThru
$started += $tunnel.Id
Set-Content -Path $pids -Value $started -Encoding ascii

$url = $null
$deadline = (Get-Date).AddMinutes(2)
while (-not $url) {
    if ((Get-Date) -gt $deadline) { throw 'Cloudflare did not give a tunnel address within 2 minutes. Is the internet on?' }
    Start-Sleep -Seconds 2
    if (Test-Path $log) {
        $m = [regex]::Matches((Get-Content $log -Raw), 'https://[a-z0-9-]+\.trycloudflare\.com')
        if ($m.Count -gt 0) { $url = $m[$m.Count - 1].Value }
    }
}

Push-Location $here
try {
    $env:WRANGLER_HIDE_BANNER = 'true'
    npx.cmd wrangler kv key put url $url --binding ORIGIN --remote | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not tell the Worker the new tunnel address.' }
} finally { Pop-Location }
Write-Output 'Online. Open https://tradepilot.pk-solutions.workers.dev (it can take a minute to switch over).'
