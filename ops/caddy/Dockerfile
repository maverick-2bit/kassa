# =============================================================================
# Kassa – Reverse-Proxy mit Domain (Dienst „caddy", Profil proxy)
# Build-Kontext: ops/caddy  (docker-compose.yml)
# Caddyfile im Image statt eingebunden — Grund: siehe Dockerfile.lan.
# =============================================================================
FROM caddy:2.8-alpine
COPY Caddyfile /etc/caddy/Caddyfile
