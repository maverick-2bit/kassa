# =============================================================================
# Kassa Serviceportal – Backend  (Multi-Stage Build)
# Build-Kontext: Repo-Wurzel  (docker build -f packages/portal/Dockerfile .)
# Betrieb: ops/portal/docker-compose.yml
# =============================================================================

# ── Basis-Image ───────────────────────────────────────────────────────────────
FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

# ── Abhängigkeiten installieren ───────────────────────────────────────────────
FROM base AS deps
WORKDIR /app

# Nur package.json-Dateien zuerst kopieren → besseres Layer-Caching
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json  ./packages/shared/
COPY packages/portal/package.json  ./packages/portal/

RUN pnpm install --frozen-lockfile

# ── Bauen ─────────────────────────────────────────────────────────────────────
FROM deps AS builder
WORKDIR /app

COPY tsconfig.base.json ./
COPY packages/shared    ./packages/shared
COPY packages/portal    ./packages/portal

RUN pnpm --filter @kassa/shared build && \
    pnpm --filter @kassa/portal build

# Flaches Verzeichnis mit allen Produktions-Abhängigkeiten (keine Workspace-Symlinks)
RUN pnpm --filter @kassa/portal deploy --prod /standalone

# ── Runtime ───────────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

# Wiener Ortszeit für Zeitangaben in Alarm-Mails und im Log
ENV TZ=Europe/Vienna
ENV NODE_ENV=production
RUN apk add --no-cache tzdata

COPY --from=builder /standalone/node_modules     ./node_modules
COPY --from=builder /app/packages/portal/dist    ./dist
# Migrationen: werden beim Start eingespielt (dist/db/migrate.js → ../../drizzle = /app/drizzle)
COPY --from=builder /app/packages/portal/drizzle ./drizzle
COPY --from=builder /app/packages/portal/package.json ./package.json

# Kurze Befehle für die Verwaltung im Container:
#   docker compose exec portal benutzer anlegen --email chef@firma.at
#   docker compose run --rm --no-deps portal auftrag-schluessel
RUN printf '#!/bin/sh\nexec node /app/dist/cli/benutzer.js "$@"\n'          > /usr/local/bin/benutzer && \
    printf '#!/bin/sh\nexec node /app/dist/cli/auftrag-schluessel.js "$@"\n' > /usr/local/bin/auftrag-schluessel && \
    chmod 755 /usr/local/bin/benutzer /usr/local/bin/auftrag-schluessel

# Nicht als root laufen
USER node

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3100/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Kein --env-file: Umgebungsvariablen kommen von docker compose
CMD ["node", "dist/index.js"]
