# =============================================================================
# Kassa Serviceportal – Oberfläche + Eingang  (Multi-Stage Build → Caddy)
# Build-Kontext: Repo-Wurzel  (docker build -f packages/portal-ui/Dockerfile .)
#
# Caddy liefert die gebaute Oberfläche aus, leitet /api an das Portal-Backend
# weiter (dieselbe Adresse, kein CORS) und holt sich das HTTPS-Zertifikat selbst.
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

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/shared/package.json     ./packages/shared/
COPY packages/portal-ui/package.json  ./packages/portal-ui/

RUN pnpm install --frozen-lockfile

# ── Bauen ─────────────────────────────────────────────────────────────────────
FROM deps AS builder
WORKDIR /app

COPY tsconfig.base.json   ./
COPY packages/shared      ./packages/shared
COPY packages/portal-ui   ./packages/portal-ui

RUN pnpm --filter @kassa/shared    build && \
    pnpm --filter @kassa/portal-ui build

# ── Runtime: Caddy ────────────────────────────────────────────────────────────
FROM caddy:2.8-alpine AS runtime

COPY --from=builder /app/packages/portal-ui/dist /srv
# Caddyfile im Image statt eingebunden (eine Datei-Einbindung bricht, sobald der Pfad auf dem Host fehlt)
COPY ops/portal/Caddyfile /etc/caddy/Caddyfile
