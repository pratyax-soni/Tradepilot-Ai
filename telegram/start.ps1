# Starts Claude with the Telegram channel and keeps the PC from idle-sleeping while it runs.
param([switch]$Check)

$workspace = Split-Path -Parent $PSScriptRoot
$prefix = (& npm prefix -g).Trim()
$claude = Join-Path $prefix "claude.cmd"
$bun = Join-Path $prefix "bun.cmd"
$tokenFile = Join-Path $env:USERPROFILE ".claude\channels\telegram\.env"
$problems = @()

if (-not (Test-Path $claude)) { $problems += "Claude CLI is not installed." }
if (-not (Test-Path $bun)) { $problems += "Bun is not installed." }
if (Test-Path $claude) {
    $auth = (& $claude auth status) -join "`n"
    try { $loggedIn = ($auth | ConvertFrom-Json).loggedIn } catch { $loggedIn = $false }
    if (-not $loggedIn) { $problems += "Claude CLI is not signed in. Run: claude auth login" }
}
if (-not (Test-Path $tokenFile)) { $problems += "Bot token is not saved. Run telegram\set-token.ps1" }

if ($problems.Count -gt 0) {
    Write-Host "Not ready:" -ForegroundColor Yellow
    $problems | ForEach-Object { Write-Host " - $_" }
    exit 1
}
Write-Host "Ready." -ForegroundColor Green
if ($Check) { exit 0 }

Add-Type -Namespace Native -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
[void][Native.Power]::SetThreadExecutionState([uint32]"0x80000001")
try {
    Set-Location $workspace
    Write-Host "Keep this window open. Closing it stops the Telegram bot."
    & $claude --channels plugin:telegram@claude-plugins-official
} finally {
    [void][Native.Power]::SetThreadExecutionState([uint32]"0x80000000")
}
