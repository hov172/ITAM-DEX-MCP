#!/usr/bin/env bash
# One-command Fly.io setup for itam-dex-mcp (remote HTTP mode).
#
# Run from the repository root:
#   scripts/fly-setup.sh --app my-itam-dex-mcp
#   ITAMDEX_TOKEN=... scripts/fly-setup.sh --app my-itam-dex-mcp --org personal --region iad --yes
#
# What it does: checks flyctl and login, validates your ITAM/DEX login, creates the Fly app,
# generates a bearer token and an admin token, stores them with the login as Fly secrets (via stdin,
# never on a command line), deploys, verifies /healthz and the token, saves both tokens to
# reports/fly-<app>-token.txt and reports/fly-<app>-admin-token.txt (gitignored, owner-only) and prints
# how to connect each client. It never prints a token, a password or the ITAM/DEX login.
#
# Options:  --app NAME   globally unique Fly app name (lowercase letters, digits, dashes)
#           --org SLUG   Fly organization slug (default: personal)
#           --region RC  primary region code, e.g. iad, lhr, syd (default: iad)
#           --yes        skip the confirmation prompt
# Environment: ITAMDEX_TOKEN, or ITAMDEX_USERNAME + ITAMDEX_PASSWORD (else prompted; use a read-only
#              account), ITAMDEX_BASE_URL (REQUIRED: your own ITAM/DEX API address, prompted if unset), FLY_BIN,
#              FLY_APP_URL (the last exists for testing; leave it unset).
set -euo pipefail

FLY="${FLY_BIN:-fly}"
ITAM_URL="${ITAMDEX_BASE_URL:-}"
APP="${FLY_APP:-}"
ORG="${FLY_ORG:-personal}"
REGION="${FLY_REGION:-iad}"
YES=0
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-18}"
HEALTH_DELAY="${HEALTH_DELAY:-5}"
NAME_PATTERN='^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'
REGION_PATTERN='^[a-z]{3}$'

usage() { sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-2}"; }
die() { echo "Error: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="${2:-}"; shift 2 ;;
    --org) ORG="${2:-}"; shift 2 ;;
    --region) REGION="${2:-}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

[[ -f fly.toml && -f Dockerfile ]] || die "run this from the repository root (fly.toml and Dockerfile not found)."

step "Checking flyctl"
if ! command -v "$FLY" >/dev/null 2>&1; then
  echo "flyctl is not installed. Install it, then run this script again:" >&2
  echo "  macOS:  brew install flyctl     Linux: see https://fly.io/docs/flyctl/install/" >&2
  echo "  Windows:      use scripts/fly-setup.ps1 in PowerShell" >&2
  exit 1
fi

step "Checking Fly login"
if ! "$FLY" auth whoami >/dev/null 2>&1; then
  if [[ -t 0 ]]; then
    echo "Not logged in. Opening Fly login (approve it in your browser)..."
    "$FLY" auth login
  else
    die "not logged in to Fly. Run 'fly auth login' first."
  fi
fi

if [[ -z "$APP" && -t 0 ]]; then read -r -p "Fly app name (globally unique, e.g. yourname-itam-dex-mcp): " APP; fi
[[ "$APP" =~ $NAME_PATTERN ]] || die "app name must be 3-30 chars: lowercase letters, digits and dashes, not starting or ending with a dash."
[[ "$REGION" =~ $REGION_PATTERN ]] || die "region must be a 3-letter code such as iad, lhr or syd (see 'fly platform regions')."
[[ -n "$ORG" ]] || die "organization slug is empty."

if [[ -z "$ITAM_URL" && -t 0 ]]; then read -r -p "ITAM/DEX API address (e.g. https://itam.example.edu/api/v2): " ITAM_URL; fi
[[ -n "$ITAM_URL" ]] || die "set ITAMDEX_BASE_URL to your own ITAM/DEX API address, e.g. https://itam.example.edu/api/v2 (or run interactively to be prompted)."

ITAM_TOKEN_VALUE="${ITAMDEX_TOKEN:-}"
ITAM_USER_VALUE="${ITAMDEX_USERNAME:-}"
ITAM_PASS_VALUE="${ITAMDEX_PASSWORD:-}"
if [[ -z "$ITAM_TOKEN_VALUE" && ( -z "$ITAM_USER_VALUE" || -z "$ITAM_PASS_VALUE" ) && -t 0 ]]; then
  read -r -p "ITAM/DEX username (use a READ-ONLY account; leave empty to paste an access token instead): " ITAM_USER_VALUE
  if [[ -n "$ITAM_USER_VALUE" ]]; then
    read -r -s -p "ITAM/DEX password (input hidden): " ITAM_PASS_VALUE; echo
  else
    read -r -s -p "ITAM/DEX access token (input hidden): " ITAM_TOKEN_VALUE; echo
  fi
fi
if [[ -n "$ITAM_TOKEN_VALUE" ]]; then
  ITAM_AUTH="Authorization: Bearer $ITAM_TOKEN_VALUE"
elif [[ -n "$ITAM_USER_VALUE" && -n "$ITAM_PASS_VALUE" ]]; then
  [[ "$ITAM_USER_VALUE" != *:* ]] || die "the ITAM/DEX username must not contain a colon."
  ITAM_AUTH="Authorization: Basic $(printf '%s:%s' "$ITAM_USER_VALUE" "$ITAM_PASS_VALUE" | base64 | tr -d '\n')"
else
  die "set ITAMDEX_TOKEN, or ITAMDEX_USERNAME and ITAMDEX_PASSWORD (or run interactively to be prompted)."
fi
[[ "$ITAM_URL" != *$'\n'* && "$ITAM_URL" != *$'\r'* ]] || die "ITAMDEX_BASE_URL must be a single line."
[[ "$ITAM_URL" == https://* || "$ITAM_URL" =~ ^http://(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)([:/]|$) ]] || die "ITAMDEX_BASE_URL must be https:// (or localhost) before a login is sent to it."

step "Validating the ITAM/DEX login"
# The header goes to curl over stdin, never on a command line; the answer body goes to a private temp file.
BODY="$(umask 077; mktemp)"; trap 'rm -f "$BODY"' EXIT
STATUS="$(printf 'header = "%s"\n' "$ITAM_AUTH" | curl -s -o "$BODY" -w '%{http_code}' -K - -H 'accept: application/json' "${ITAM_URL%/}/report/items" || true)"
case "$STATUS" in
  200) ;;
  419) die "ITAM/DEX rejected the login or is throttling requests (HTTP 419). Check it, or wait a moment and try again." ;;
  401) die "ITAM/DEX rejected the login (HTTP $STATUS). Check it and try again." ;;
  403) die "ITAM/DEX (or a gateway in front of it) denied the report check (HTTP 403). Use an account that can read reports." ;;
  *) die "ITAM/DEX answered HTTP ${STATUS:-none}. Check ITAMDEX_BASE_URL and try again." ;;
esac
COMPACT="$(tr -d ' \t\r\n' < "$BODY")" # a list starts with [ and ends with ]: a cut-off answer or a page does not
[[ "$COMPACT" == \[*\] ]] || die "the answer did not look like ITAM/DEX's (is a proxy in the way, or an error?)."
echo "Login accepted."

echo
echo "About to create Fly app '$APP' in org '$ORG', region '$REGION', and deploy it."
echo "Fly may bill for the machine (about \$3-4/month always-on; it stops when idle)."
if [[ "$YES" -ne 1 ]]; then
  [[ -t 0 ]] || die "not interactive: pass --yes to confirm."
  read -r -p "Continue? [y/N] " ANSWER
  [[ "$ANSWER" =~ ^[Yy]$ ]] || die "cancelled."
fi

if "$FLY" status -a "$APP" >/dev/null 2>&1; then
  die "Fly app '$APP' already exists. Pick another name, or deploy to it manually (docs/fly-deploy.md)."
fi

step "Creating the Fly app"
"$FLY" apps create "$APP" --org "$ORG"

step "Generating the bearer token and setting secrets"
if command -v openssl >/dev/null 2>&1; then
  TOKEN="$(openssl rand -hex 32)"
else
  TOKEN="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi
# A second, separate secret lets you add and revoke people on the server later (the admin page).
if command -v openssl >/dev/null 2>&1; then
  ADMIN_TOKEN="$(openssl rand -hex 32)"
else
  ADMIN_TOKEN="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi
SECRETS="$(printf 'MCP_HTTP_TOKEN="%s"\nMCP_ADMIN_TOKEN="%s"' "$TOKEN" "$ADMIN_TOKEN")"
# The ITAM/DEX login (read-only account). Passed over stdin so it never appears in the process list.
dq() { local v="${1//\\/\\\\}"; printf '%s' "${v//\"/\\\"}"; }   # escape \ and " for a double-quoted dotenv value
SECRETS+="$(printf '\nITAMDEX_BASE_URL="%s"' "$(dq "$ITAM_URL")")"
if [[ -n "$ITAM_TOKEN_VALUE" ]]; then
  SECRETS+="$(printf '\nITAMDEX_TOKEN="%s"' "$(dq "$ITAM_TOKEN_VALUE")")"
else
  SECRETS+="$(printf '\nITAMDEX_USERNAME="%s"\nITAMDEX_PASSWORD="%s"' "$(dq "$ITAM_USER_VALUE")" "$(dq "$ITAM_PASS_VALUE")")"
fi
printf '%s\n' "$SECRETS" | "$FLY" secrets import -a "$APP" --stage

umask 077
mkdir -p reports
TOKEN_FILE="reports/fly-${APP}-token.txt"
printf '%s\n' "$TOKEN" > "$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"
echo "Token saved to $TOKEN_FILE (gitignored, owner-only). Copy it into a password manager."
ADMIN_FILE="reports/fly-${APP}-admin-token.txt"
printf '%s\n' "$ADMIN_TOKEN" > "$ADMIN_FILE"
chmod 600 "$ADMIN_FILE"
echo "Admin token saved to $ADMIN_FILE (gitignored, owner-only). It adds and revokes people; keep it in a password manager."

step "Deploying (first build takes a few minutes)"
"$FLY" deploy -a "$APP" --ha=false --primary-region "$REGION"

URL="${FLY_APP_URL:-https://${APP}.fly.dev}"
step "Verifying $URL"
HEALTHY=0
for ((i = 1; i <= HEALTH_ATTEMPTS; i++)); do
  if [[ "$(curl -s -o /dev/null -w '%{http_code}' "$URL/healthz" || true)" == "200" ]]; then HEALTHY=1; break; fi
  sleep "$HEALTH_DELAY"
done
[[ "$HEALTHY" -eq 1 ]] || die "$URL/healthz did not return 200. Check: fly logs -a $APP"

INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"setup-check","version":"1"}}}'
mcp_status() {
  local auth_header="${1:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X POST "$URL/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "$INIT")
  if [[ -n "$auth_header" ]]; then
    printf 'header = "%s"\n' "$auth_header" | curl -K - "${args[@]}" || true
  else
    curl "${args[@]}" || true
  fi
}
[[ "$(mcp_status)" == "401" ]] || die "/mcp did not reject a request without a token (expected 401)."
[[ "$(mcp_status "Authorization: Bearer $TOKEN")" == "200" ]] || die "/mcp rejected the new token. Check: fly logs -a $APP"
echo "Health check OK. The token works. Requests without a token are refused."

cat <<EOF

==> Done. Your server is live at $URL/mcp

Connect a client (the token is in $TOKEN_FILE; never paste it into chat or commit it):

  Claude Code:
    claude mcp add --scope user --transport http itam-fly $URL/mcp \\
      --header "Authorization: Bearer \$(cat $TOKEN_FILE)"

  Codex:
    export ITAM_FLY_TOKEN="\$(cat $TOKEN_FILE)"
    codex mcp add itam-fly --url $URL/mcp --bearer-token-env-var ITAM_FLY_TOKEN

  Claude Desktop: Customize > Connectors > + Add > Add custom connector
    URL: $URL/mcp   Sign-in method: API key   Send as: Authorization: Bearer
    Token: run  cat $TOKEN_FILE  and paste it

  Other clients and Windows details: docs/fly-connect.md

Next steps:
  - Give each person their own token, then retire the shared one above:
      read -rs MCP_ADMIN_TOKEN && export MCP_ADMIN_TOKEN     (paste from $ADMIN_FILE)
      FLY_APP=$APP node scripts/admin-ui.mjs                 (People card; a token is shown once)
      fly secrets unset -a $APP MCP_HTTP_TOKEN               (after everyone has their own;
                                                              then delete $TOKEN_FILE)
  - Watch usage and who is connected:   fly logs -a $APP
  - Add a card in the Fly dashboard before any starter credit expires:
      https://fly.io/dashboard/$ORG/billing
  - Rotate, redeploy, take offline:     docs/fly-deploy.md (Operations)
EOF
