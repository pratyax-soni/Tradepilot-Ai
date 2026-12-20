# Publishes the online dashboard (the Cloudflare Worker "tradepilot").
# Needs Node and a Cloudflare login (`npx wrangler login` once).
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$public = Join-Path $here 'public'
# Only the three page files go online; server.py and the scripts stay on this PC.
if (Test-Path $public) { Remove-Item -Recurse -Force $public }
New-Item -ItemType Directory -Path $public | Out-Null
foreach ($name in 'index.html', 'app.js', 'app.css') { Copy-Item (Join-Path $here "..\dashboard\$name") $public }
Copy-Item (Join-Path $here 'static\login.css') $public
Push-Location $here
try {
    if (-not (Test-Path 'node_modules')) { npm install --no-fund --no-audit }
    $env:WRANGLER_HIDE_BANNER = 'true'
    npx.cmd wrangler deploy
    if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy failed.' }
} finally { Pop-Location }
