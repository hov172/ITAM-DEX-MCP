# syntax=docker/dockerfile:1.7
# The base image is pinned by digest so a rebuild gets the same bytes. A pin does not receive
# security updates by itself: refresh it now and then with
#   docker buildx imagetools inspect node:26-alpine     (copy the top-level Digest)
# and rebuild with --build-arg NODE_IMAGE=node:26-alpine@sha256:<digest>, or edit the line below.
ARG NODE_IMAGE=node:26-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e

FROM ${NODE_IMAGE} AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
RUN npm prune --omit=dev

FROM ${NODE_IMAGE}

# Override at build time. Recommended: derive from package.json so the example never goes stale:
#   V=$(node -p "require('./package.json').version")
#   docker build --build-arg VERSION=$V -t itam-dex-mcp:$V .
ARG VERSION=dev

LABEL org.opencontainers.image.title="itam-dex-mcp" \
      org.opencontainers.image.description="MCP server for TeamDynamix ITAM/DEX." \
      org.opencontainers.image.source="https://github.com/hov172/itam-dex-mcp" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"

WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# scripts/reveal-usernames.mjs turns hidden-username codes back into names and runs on demand,
#   docker run --rm -e MCP_HIDE_USERNAMES_KEY -v "$PWD/reports:/app/reports" -v "$PWD:/work" itam-dex-mcp \
#     node scripts/reveal-usernames.mjs --in /work/notes.txt
# so Docker users need no Node install. It finds ../dist and ./reports (the mounted folder) from here.
# It is the only script in the image: the setup and admin scripts stay out of it.
COPY --chown=node:node scripts/reveal-usernames.mjs ./scripts/reveal-usernames.mjs

# The report tools turn their output into Word and PDF with pandoc and WeasyPrint (the MCP server itself needs none of it).
RUN apk add --no-cache pandoc-cli weasyprint font-dejavu fontconfig su-exec

# Report output and the write audit log. /app itself is root-owned, so pre-create both for the node user, or
# audit writes silently degrade to stderr warnings. Mount them (-v "$PWD/reports:/app/reports",
# -v "$PWD/audit_log:/app/audit_log") to keep them after the container exits.
RUN mkdir -p /app/reports /app/audit_log && chown node:node /app/reports /app/audit_log

# Starts as root only so the entrypoint can make a mounted Fly volume writable, then runs as node.
COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]

# Only used when MCP_TRANSPORT=http; the default stdio mode opens no port.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "if(process.env.MCP_TRANSPORT!=='http')process.exit(0);fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.js"]
