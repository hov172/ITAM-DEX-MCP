#!/usr/bin/env bash
# Build and run itam-dex-mcp in Docker, with the version baked into the
# org.opencontainers.image.version label so `docker inspect` shows what's installed.

set -euo pipefail

V=$(node -p "require('./package.json').version")

# Tag both the version and :latest. Pin the version tag in client configs, as in
# examples/claude-desktop-docker.json, so a stale :latest never silently serves an old build.
docker build --build-arg VERSION="$V" -t "itam-dex-mcp:$V" -t "itam-dex-mcp:latest" .

# Run with an .env file (recommended). The mounts keep report output and the
# write-safety audit trail on disk after the --rm container exits:
docker run --rm -i --env-file .env \
  -v "$PWD/reports:/app/reports" \
  -v "$PWD/audit_log:/app/audit_log" \
  "itam-dex-mcp:$V"

# Or pass env vars directly:
# docker run --rm -i \
#   -e ITAMDEX_BASE_URL=https://itam.example.edu/api/v2 \
#   -e ITAMDEX_TOKEN=your-token-here \
#   "itam-dex-mcp:$V"

# Optional: expose only a subset of tools (runtime setting, no rebuild needed),
# useful for local/small models that cannot ingest the full 186-tool catalog:
# docker run --rm -i --env-file .env \
#   -e ITAM_TOOL_ALLOWLIST=itam_check_permissions,itam_list_computers,itam_get_computer \
#   "itam-dex-mcp:$V"

# Inspect the version label of the built image:
# docker inspect "itam-dex-mcp:$V" --format '{{ index .Config.Labels "org.opencontainers.image.version" }}'
