#!/usr/bin/env bash
# Register itam-dex-mcp with Claude Code (read-only).
# Replace the ITAM/DEX address (required: your own instance), the credentials and the absolute path before running. Use a read-only ITAM/DEX account.

claude mcp add itam \
  -e ITAMDEX_BASE_URL=https://itam.example.edu/api/v2 \
  -e ITAMDEX_USERNAME=YOUR_USERNAME \
  -e ITAMDEX_PASSWORD=YOUR_PASSWORD \
  -- node /absolute/path/to/itam-dex-mcp/dist/index.js

# Or sign in with an access token instead of a username and password:
#   -e ITAMDEX_TOKEN=YOUR_TOKEN

# To enable write tools (create/modify/delete in ITAM/DEX), add:
#   -e ITAM_ALLOW_WRITES=true
#
# Writes are gated by the server: every write supports dry_run; high and critical tiers return a plan
# and a single-use confirm_token first (ITAM_CONFIRM_MODE=on by default).
# Your client may also prompt per call from the destructiveHint annotation (critical tier only).

# Verify the connection:
#   claude mcp list
