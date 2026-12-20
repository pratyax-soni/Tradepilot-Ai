# One time (or to change the passcode): makes new random secrets, gives them to the Worker and keeps
# the ones this PC needs in online\.env.local (never committed). Old sign-ins stop working.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
function New-Secret([int]$bytes) {
    $b = New-Object byte[] $bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    return ([Convert]::ToBase64String($b) -replace '[+/=]', '')
}
$edge = New-Secret 36
$session = New-Secret 36
# Readable passcode: 4 groups of 5 from an alphabet without look-alike characters.
$alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'.ToCharArray()
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$b = New-Object byte[] 20; $rng.GetBytes($b)
$chars = $b | ForEach-Object { $alphabet[$_ % $alphabet.Length] }
$pass = (0..3 | ForEach-Object { -join $chars[($_ * 5)..($_ * 5 + 4)] }) -join '-'

Push-Location $here
try {
    $env:WRANGLER_HIDE_BANNER = 'true'
    foreach ($pair in @(@('EDGE_KEY', $edge), @('SESSION_KEY', $session), @('PASSCODE', $pass))) {
        $pair[1] | npx.cmd wrangler secret put $pair[0]
        if ($LASTEXITCODE -ne 0) { throw "Could not save $($pair[0])." }
    }
} finally { Pop-Location }
$file = Join-Path $here '.env.local'
[IO.File]::WriteAllText($file, "NPT_EDGE_KEY=$edge`nPASSCODE=$pass`n", (New-Object System.Text.UTF8Encoding $false))
icacls $file /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
Write-Output "Secrets saved. Your passcode is in $file"
