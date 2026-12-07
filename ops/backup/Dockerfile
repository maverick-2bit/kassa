# =============================================================================
# Kassa – Off-Site-Backup (Dienst „backup", restic)
# Build-Kontext: ops/backup  (docker-compose.yml)
# Skripte im Image statt eingebunden — Grund: siehe ops/caddy/Dockerfile.lan
# (eine Einbindung über den In-App-Updater bekäme statt des Skripts einen leeren
# Ordner, das Backup liefe dann still nicht mehr).
# =============================================================================
FROM restic/restic:0.17.3
COPY restic-backup.sh restic-healthcheck.sh /
