<#
.SYNOPSIS
  One-command Fly.io setup for itam-dex-mcp (remote HTTP mode), for Windows PowerShell 5.1+ and PowerShell 7.

.DESCRIPTION
  Run from the repository root:
    .\scripts\fly-setup.ps1 -App my-itam-dex-mcp
    $env:ITAMDEX_TOKEN = '...'; .\scripts\fly-setup.ps1 -App my-itam-dex-mcp -Org personal -Region iad -Yes

  Checks flyctl and login, validates your ITAM/DEX login, creates the Fly app, generates a bearer
  token and an admin token, stores them with the login as Fly secrets (via stdin, never on a command
  line), deploys, verifies /healthz and the token, saves both tokens to reports\fly-<app>-token.txt and
  reports\fly-<app>-admin-token.txt (gitignored) and prints how to connect each client. It never prints
  a token, a password or the ITAM/DEX login.

  If scripts are blocked, run once in this window: Set-ExecutionPolicy -Scope Process Bypass

  Environment: ITAMDEX_TOKEN, or ITAMDEX_USERNAME + ITAMDEX_PASSWORD (else prompted; use a read-only
  account), ITAMDEX_BASE_URL (REQUIRED: your own ITAM/DEX API address, prompted if unset).
  Testing only; leave unset: FLY_BIN, FLY_APP_URL, HEALTH_ATTEMPTS, HEALTH_DELAY.
#>
[CmdletBinding()]
param(
  [string]$App = $env:FLY_APP,
  [string]$Org = $(if ($env:FLY_ORG) { $env:FLY_ORG } else { 'personal' }),
  [string]$Region = $(if ($env:FLY_REGION) { $env:FLY_REGION } else { 'iad' }),
  [switch]$Yes
)

$ErrorActionPreference = 'Stop'
$Fly = if ($env:FLY_BIN) { $env:FLY_BIN } else { 'fly' }
$ItamUrl = $(if ($env:ITAMDEX_BASE_URL) { $env:ITAMDEX_BASE_URL } else { '' }).TrimEnd('/')
$HealthAttempts = if ($env:HEALTH_ATTEMPTS) { [int]$env:HEALTH_ATTEMPTS } else { 18 }
$HealthDelay = if ($env:HEALTH_DELAY) { [int]$env:HEALTH_DELAY } else { 5 }
$Interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected

function Fail([string]$Message) { Write-Host "Error: $Message" -ForegroundColor Red; exit 1 }
function Step([string]$Message) { Write-Host ''; Write-Host "==> $Message" }

function Get-HttpStatus([string]$Uri, [string]$Method = 'GET', [hashtable]$Headers = @{}, [string]$Body = $null, [switch]$NoRedirect) {
  try {
    $params = @{ Uri = $Uri; Method = $Method; Headers = $Headers; UseBasicParsing = $true; TimeoutSec = 60 }
    if ($NoRedirect) { $params.MaximumRedirection = 0 }
    if ($Body) { $params.Body = $Body; $params.ContentType = 'application/json' }
    return [int](Invoke-WebRequest @params).StatusCode
  } catch {
    if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
    return 0
  }
}

if (-not ((Test-Path 'fly.toml') -and (Test-Path 'Dockerfile'))) {
  Fail 'run this from the repository root (fly.toml and Dockerfile not found).'
}

Step 'Checking flyctl'
if (-not (Get-Command $Fly -ErrorAction SilentlyContinue)) {
  Write-Host 'flyctl is not installed. Install it, open a NEW PowerShell window, then run this script again:' -ForegroundColor Yellow
  Write-Host '  iwr https://fly.io/install.ps1 -useb | iex'
  exit 1
}

Step 'Checking Fly login'
& $Fly auth whoami *> $null
if ($LASTEXITCODE -ne 0) {
  if ($Interactive) {
    Write-Host 'Not logged in. Opening Fly login (approve it in your browser)...'
    & $Fly auth login
    if ($LASTEXITCODE -ne 0) { Fail 'Fly login failed.' }
  } else {
    Fail "not logged in to Fly. Run 'fly auth login' first."
  }
}

if (-not $App -and $Interactive) { $App = Read-Host 'Fly app name (globally unique, e.g. yourname-itam-dex-mcp)' }
if ($App -notmatch '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$') { Fail 'app name must be 3-30 chars: lowercase letters, digits and dashes, not starting or ending with a dash.' }
if ($Region -notmatch '^[a-z]{3}$') { Fail "region must be a 3-letter code such as iad, lhr or syd (see 'fly platform regions')." }
if (-not $Org) { Fail 'organization slug is empty.' }

if (-not $ItamUrl -and $Interactive) { $ItamUrl = (Read-Host 'ITAM/DEX API address (e.g. https://itam.example.edu/api/v2)').Trim().TrimEnd('/') }
if (-not $ItamUrl) { Fail 'set $env:ITAMDEX_BASE_URL to your own ITAM/DEX API address, e.g. https://itam.example.edu/api/v2 (or run interactively to be prompted).' }

$ItamToken = $env:ITAMDEX_TOKEN
$ItamUser = $env:ITAMDEX_USERNAME
$ItamPass = $env:ITAMDEX_PASSWORD
if (-not $ItamToken -and (-not $ItamUser -or -not $ItamPass) -and $Interactive) {
  $ItamUser = Read-Host 'ITAM/DEX username (use a READ-ONLY account; leave empty to paste an access token instead)'
  if ($ItamUser) {
    $secure = Read-Host 'ITAM/DEX password (input hidden)' -AsSecureString
    $ItamPass = [System.Net.NetworkCredential]::new('', $secure).Password
  } else {
    $secure = Read-Host 'ITAM/DEX access token (input hidden)' -AsSecureString
    $ItamToken = [System.Net.NetworkCredential]::new('', $secure).Password
  }
}
if ($ItamToken) { $ItamAuth = "Bearer $ItamToken" }
elseif ($ItamUser -and $ItamPass) {
  if ($ItamUser.Contains(':')) { Fail 'the ITAM/DEX username must not contain a colon.' }
  $ItamAuth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${ItamUser}:${ItamPass}"))
} else { Fail 'set $env:ITAMDEX_TOKEN, or $env:ITAMDEX_USERNAME and $env:ITAMDEX_PASSWORD (or run interactively to be prompted).' }
if ($ItamUrl -match '[\r\n]') { Fail 'ITAMDEX_BASE_URL must be a single line.' }
if ($ItamUrl -notmatch '^https://' -and $ItamUrl -notmatch '^http://(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)([:/]|$)') { Fail 'ITAMDEX_BASE_URL must be https:// (or localhost) before a login is sent to it.' }

Step 'Validating the ITAM/DEX login'
$check = $null
try {
  $check = Invoke-WebRequest -Uri "$ItamUrl/report/items" -Headers @{ Authorization = $ItamAuth; Accept = 'application/json' } -UseBasicParsing -TimeoutSec 60 -MaximumRedirection 0
  $status = [int]$check.StatusCode
} catch {
  $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
}
if ($status -eq 419) { Fail "ITAM/DEX rejected the login or is throttling requests (HTTP 419). Check it, or wait a moment and try again." }
if ($status -eq 401) { Fail "ITAM/DEX rejected the login (HTTP $status). Check it and try again." }
if ($status -eq 403) { Fail 'ITAM/DEX (or a gateway in front of it) denied the report check (HTTP 403). Use an account that can read reports.' }
if ($status -ne 200) { Fail "ITAM/DEX answered HTTP $status. Check ITAMDEX_BASE_URL and try again." }
$listText = ([string]$check.Content).Trim()
$isList = $listText.StartsWith('[') -and $listText.EndsWith(']')
if ($isList) { try { $null = ConvertFrom-Json -InputObject $listText } catch { $isList = $false } }
if (-not $isList) { Fail "the answer did not look like ITAM/DEX's (is a proxy in the way, or an error?)." }
Write-Host 'Login accepted.'

Write-Host ''
Write-Host "About to create Fly app '$App' in org '$Org', region '$Region', and deploy it."
Write-Host 'Fly may bill for the machine (about $3-4/month always-on; it stops when idle).'
if (-not $Yes) {
  if (-not $Interactive) { Fail 'not interactive: pass -Yes to confirm.' }
  if ((Read-Host 'Continue? [y/N]') -notmatch '^[Yy]$') { Fail 'cancelled.' }
}

& $Fly status -a $App *> $null
if ($LASTEXITCODE -eq 0) { Fail "Fly app '$App' already exists. Pick another name, or deploy to it manually (docs/fly-deploy.md)." }

Step 'Creating the Fly app'
& $Fly apps create $App --org $Org
if ($LASTEXITCODE -ne 0) { Fail 'could not create the Fly app.' }

Step 'Generating the bearer token and setting secrets'
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$Token = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
# A second, separate secret lets you add and revoke people on the server later (the admin page).
$rng.GetBytes($bytes)
$AdminToken = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
$Secrets = "MCP_HTTP_TOKEN=`"$Token`"`nMCP_ADMIN_TOKEN=`"$AdminToken`""
# The ITAM/DEX login (read-only account). Passed over stdin so it never appears in the process list.
function Dq([string]$v) { $v.Replace('\', '\\').Replace('"', '\"') }   # escape \ and " for a double-quoted dotenv value
$Secrets += "`nITAMDEX_BASE_URL=`"$(Dq $ItamUrl)`""
if ($ItamToken) { $Secrets += "`nITAMDEX_TOKEN=`"$(Dq $ItamToken)`"" }
else { $Secrets += "`nITAMDEX_USERNAME=`"$(Dq $ItamUser)`"`nITAMDEX_PASSWORD=`"$(Dq $ItamPass)`"" }
$Secrets | & $Fly secrets import -a $App --stage
if ($LASTEXITCODE -ne 0) { Fail 'could not set the Fly secrets.' }

New-Item -ItemType Directory -Force -Path 'reports' | Out-Null
$TokenFile = Join-Path 'reports' "fly-$App-token.txt"
# Create the file empty and lock it down BEFORE the token is written, so it is never readable by others.
$TokenPath = Join-Path (Get-Location) $TokenFile
[IO.File]::WriteAllText($TokenPath, "")
if ($env:OS -eq 'Windows_NT') {
  & icacls $TokenPath /inheritance:r /grant:r "${env:USERNAME}:(R,W)" *> $null
  if ($LASTEXITCODE -ne 0) { Fail "Could not restrict $TokenFile to your account (icacls failed). Not writing the token." }
} else {
  & chmod 600 $TokenPath
}
[IO.File]::WriteAllText($TokenPath, "$Token`n")
Write-Host "Token saved to $TokenFile (gitignored, owner-only). Copy it into a password manager."
$AdminFile = Join-Path 'reports' "fly-$App-admin-token.txt"
$AdminPath = Join-Path (Get-Location) $AdminFile
[IO.File]::WriteAllText($AdminPath, "")
if ($env:OS -eq 'Windows_NT') {
  & icacls $AdminPath /inheritance:r /grant:r "${env:USERNAME}:(R,W)" *> $null
  if ($LASTEXITCODE -ne 0) { Fail "Could not restrict $AdminFile to your account (icacls failed). Not writing the admin token." }
} else {
  & chmod 600 $AdminPath
}
[IO.File]::WriteAllText($AdminPath, "$AdminToken`n")
Write-Host "Admin token saved to $AdminFile (gitignored, owner-only). It adds and revokes people; keep it in a password manager."

Step 'Deploying (first build takes a few minutes)'
& $Fly deploy -a $App --ha=false --primary-region $Region
if ($LASTEXITCODE -ne 0) { Fail "deploy failed. Check: fly logs -a $App" }

$Url = if ($env:FLY_APP_URL) { $env:FLY_APP_URL } else { "https://$App.fly.dev" }
Step "Verifying $Url"
$healthy = $false
for ($i = 1; $i -le $HealthAttempts; $i++) {
  if ((Get-HttpStatus -Uri "$Url/healthz") -eq 200) { $healthy = $true; break }
  Start-Sleep -Seconds $HealthDelay
}
if (-not $healthy) { Fail "$Url/healthz did not return 200. Check: fly logs -a $App" }

$init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"setup-check","version":"1"}}}'
$accept = @{ Accept = 'application/json, text/event-stream' }
if ((Get-HttpStatus -Uri "$Url/mcp" -Method POST -Headers $accept -Body $init) -ne 401) { Fail '/mcp did not reject a request without a token (expected 401).' }
$authed = @{ Accept = 'application/json, text/event-stream'; Authorization = "Bearer $Token" }
if ((Get-HttpStatus -Uri "$Url/mcp" -Method POST -Headers $authed -Body $init) -ne 200) { Fail "/mcp rejected the new token. Check: fly logs -a $App" }
Write-Host 'Health check OK. The token works. Requests without a token are refused.'

Write-Host @"

==> Done. Your server is live at $Url/mcp

Connect a client (the token is in $TokenFile; never paste it into chat or commit it):

  Claude Code (one line, PowerShell):
    claude mcp add --scope user --transport http itam-fly $Url/mcp --header "Authorization: Bearer `$(Get-Content $TokenFile)"

  Codex:
    `$env:ITAM_FLY_TOKEN = (Get-Content $TokenFile)
    codex mcp add itam-fly --url $Url/mcp --bearer-token-env-var ITAM_FLY_TOKEN

  Claude Desktop: Customize > Connectors > + Add > Add custom connector
    URL: $Url/mcp   Sign-in method: API key   Send as: Authorization: Bearer
    Token: run  Get-Content $TokenFile  and paste it

  Other clients: docs/fly-connect.md

Next steps:
  - Give each person their own token, then retire the shared one above:
      `$env:MCP_ADMIN_TOKEN = (Get-Content $AdminFile); `$env:FLY_APP = '$App'; node scripts\admin-ui.mjs
      fly secrets unset -a $App MCP_HTTP_TOKEN     (after everyone has their own; then delete the token file)
  - Watch usage and who is connected:   fly logs -a $App
  - Add a card in the Fly dashboard before any starter credit expires:
      https://fly.io/dashboard/$Org/billing
  - Rotate, redeploy, take offline:     docs/fly-deploy.md (Operations)
"@
