# Saves the Telegram bot token locally. The token is hidden while you paste it.
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:USERPROFILE ".claude\channels\telegram"
$file = Join-Path $dir ".env"

$secure = Read-Host "Paste the BotFather token (it will stay hidden)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim()
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

if ($token -notmatch '^\d{6,}:[A-Za-z0-9_-]{30,}$') {
    Write-Host "That does not look like a BotFather token. Nothing was saved." -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force $dir | Out-Null
[IO.File]::WriteAllText($file, "TELEGRAM_BOT_TOKEN=$token`n", (New-Object Text.UTF8Encoding($false)))
$token = $null
& icacls $file /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Token saved, but its file permissions could not be restricted." -ForegroundColor Yellow
    exit 1
}
Write-Host "Token saved for your Windows user only." -ForegroundColor Green
