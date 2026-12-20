# Downloads 5-minute candles from Angel One SmartAPI (read-only) for the Phase 1 backtest.
#
#   powershell -ExecutionPolicy Bypass -File tools\angel-fetch.ps1 [-Symbols RELIANCE,HDFCBANK] [-Months 26] [-Reset]
#
# First run asks for your SmartAPI API key (hidden) and client code and saves them in .angel.local,
# encrypted for your Windows account only (never committed). Every run asks for your PIN and the
# current 6-digit TOTP; those are never saved and go only to this download.
param(
    [string]$Symbols = 'RELIANCE,HDFCBANK,ICICIBANK',
    [int]$Months = 26,
    [switch]$Reset
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$store = Join-Path $root '.angel.local'

function Read-Hidden([string]$prompt) {
    $secure = Read-Host -Prompt $prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

if ($Reset -and (Test-Path $store)) { Remove-Item $store }
if (-not (Test-Path $store)) {
    Write-Host 'SmartAPI app details (smartapi.angelbroking.com > My Apps). Saved encrypted for this Windows user.'
    $key = Read-Host -Prompt 'API key (hidden)' -AsSecureString
    $client = (Read-Host -Prompt 'Client code (your Angel One login ID)').Trim().ToUpper()
    if ($client -notmatch '^[A-Z0-9]{4,20}$') { throw 'That does not look like an Angel One client code.' }
    $doc = [ordered]@{ client = $client; key = (ConvertFrom-SecureString $key) }
    [IO.File]::WriteAllText($store, ($doc | ConvertTo-Json), (New-Object System.Text.UTF8Encoding $false))
    icacls $store /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
}
$saved = Get-Content $store -Raw | ConvertFrom-Json
$keySecure = ConvertTo-SecureString $saved.key
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($keySecure)
try { $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }

$pin = Read-Hidden 'Angel One PIN (hidden, not saved)'
$totp = (Read-Hidden 'Current 6-digit TOTP from your authenticator (hidden, not saved)').Trim()

$names = 'ANGEL_API_KEY', 'ANGEL_CLIENT_CODE', 'ANGEL_PIN', 'ANGEL_TOTP'
try {
    $env:ANGEL_API_KEY = $apiKey
    $env:ANGEL_CLIENT_CODE = $saved.client
    $env:ANGEL_PIN = $pin
    $env:ANGEL_TOTP = $totp
    Push-Location $root
    npx.cmd tsx packages/core/src/cli/angel-fetch.ts --symbols $Symbols --months $Months --out data
    $code = $LASTEXITCODE
} finally {
    Pop-Location
    foreach ($n in $names) { Remove-Item "Env:$n" -ErrorAction SilentlyContinue }
    $apiKey = $null; $pin = $null; $totp = $null
}
if ($code -eq 0) {
    Write-Host ''
    Write-Host 'Done. Run the backtest, for example:'
    Write-Host "  npm run backtest -- --mode B --symbol $(($Symbols -split ',')[0].Trim().ToUpper()) --csv data/$(($Symbols -split ',')[0].Trim().ToUpper())_5m.csv --tick 5 --bars 75 --train 6 --test 1"
}
exit $code
