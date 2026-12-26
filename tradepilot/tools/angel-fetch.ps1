# Downloads 5-minute candles from Angel One SmartAPI (read-only) for the Phase 1 backtest.
#
#   powershell -ExecutionPolicy Bypass -File tools\angel-fetch.ps1 [-Symbols RELIANCE,HDFCBANK] [-Months 26] [-Reset]
#
# First run asks for your SmartAPI API key (hidden) and client code and saves them in .angel.local,
# encrypted for your Windows account only (never committed). Every run asks for your PIN and the
# current 6-digit TOTP; those are never saved and go only to this download.
#
# -FromDashboard is for the local dashboard (npt/desk.py), which sends what you typed as one JSON line on
# standard input instead of prompts: "save" takes key and client, "fetch" takes pin and totp.
# "save" may also take pin and seed (the TOTP setup key), typed in the dashboard or imported from the signal bot. Both are
# then stored encrypted like the key, and a "fetch" without a pin uses them.
param(
    [string]$Symbols = 'RELIANCE,HDFCBANK,ICICIBANK',
    [int]$Months = 26,
    [switch]$Reset,
    [ValidateSet('', 'save', 'fetch')][string]$FromDashboard = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$store = Join-Path $root '.angel.local'

function Read-Hidden([string]$prompt) {
    $secure = Read-Host -Prompt $prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Read-Saved([string]$text) {
    if (-not $text) { return '' }
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR((ConvertTo-SecureString $text))
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Save-Login([string]$client, [Security.SecureString]$key, [string]$pin = '', [string]$seed = '') {
    if ($client -notmatch '^[A-Z0-9]{4,20}$') { throw 'That does not look like an Angel One client code.' }
    $doc = [ordered]@{ client = $client; key = (ConvertFrom-SecureString $key) }
    if ($pin -and $seed) {
        $doc.pin = ConvertFrom-SecureString (ConvertTo-SecureString $pin -AsPlainText -Force)
        $doc.seed = ConvertFrom-SecureString (ConvertTo-SecureString $seed -AsPlainText -Force)
    }
    [IO.File]::WriteAllText($store, ($doc | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))
    icacls $store /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
    if ($LASTEXITCODE -ne 0) { Remove-Item $store; throw 'Could not restrict the saved key file.' }
}

$sent = $null
if ($FromDashboard) { $sent = [Console]::In.ReadToEnd() | ConvertFrom-Json }
if ($FromDashboard -eq 'save') {
    Save-Login $sent.client (ConvertTo-SecureString $sent.key -AsPlainText -Force) $sent.pin $sent.seed
    exit 0
}
if ($FromDashboard -eq 'fetch' -and -not (Test-Path $store)) { throw 'Save the API key first.' }

if ($Reset -and (Test-Path $store)) { Remove-Item $store }
if (-not (Test-Path $store)) {
    Write-Host 'SmartAPI app details (smartapi.angelbroking.com > My Apps). Saved encrypted for this Windows user.'
    $key = Read-Host -Prompt 'API key (hidden)' -AsSecureString
    $client = (Read-Host -Prompt 'Client code (your Angel One login ID)').Trim().ToUpper()
    Save-Login $client $key
}
$saved = Get-Content $store -Raw | ConvertFrom-Json
$apiKey = Read-Saved $saved.key
$seed = ''

if ($saved.pin -and $saved.seed -and -not ($sent -and $sent.pin)) {
    $pin = Read-Saved $saved.pin
    $seed = Read-Saved $saved.seed
    $totp = ''
    $sent = $null
} elseif ($sent) {
    $pin = $sent.pin
    $totp = $sent.totp
    $sent = $null
} else {
    $pin = Read-Hidden 'Angel One PIN (hidden, not saved)'
    $totp = (Read-Hidden 'Current 6-digit TOTP from your authenticator (hidden, not saved)').Trim()
}

$names = 'ANGEL_API_KEY', 'ANGEL_CLIENT_CODE', 'ANGEL_PIN', 'ANGEL_TOTP', 'ANGEL_TOTP_SEED'
try {
    $env:ANGEL_API_KEY = $apiKey
    $env:ANGEL_CLIENT_CODE = $saved.client
    $env:ANGEL_PIN = $pin
    $env:ANGEL_TOTP = $totp
    $env:ANGEL_TOTP_SEED = $seed
    Push-Location $root
    # node directly, not npx.cmd: a batch file would treat the & in a symbol such as M&M as a new command.
    node node_modules/tsx/dist/cli.mjs packages/core/src/cli/angel-fetch.ts --symbols $Symbols --months $Months --out data
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    foreach ($n in $names) { Remove-Item "Env:$n" -ErrorAction SilentlyContinue }
    $apiKey = $null; $pin = $null; $totp = $null; $seed = $null
}
if ($code -eq 0 -and -not $FromDashboard) {
    Write-Host ''
    Write-Host 'Done. Run the backtest, for example:'
    Write-Host "  npm run backtest -- --mode B --symbol $(($Symbols -split ',')[0].Trim().ToUpper()) --csv data/$(($Symbols -split ',')[0].Trim().ToUpper())_5m.csv --tick 5 --bars 75 --train 6 --test 1"
}
exit $code
