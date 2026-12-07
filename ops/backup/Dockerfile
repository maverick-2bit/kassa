# Externes Backup (Dienst „backup") — restic mit eingebauten Skripten.
#
# Die Skripte stecken bewusst IM Image statt als Bind-Mount aus dem Installationsordner:
# Der In-App-Updater ruft „docker compose" aus seinem eigenen Container auf, dort heißt der
# Ordner /workspace. Ein relativer Bind-Mount (./ops/backup/…) würde zu /workspace/ops/backup/…
# auf dem Docker-Host — den Pfad gibt es dort nicht, Docker hängt einen leeren Ordner ein und
# der Dienst startet endlos neu (bis v0.8.102 nach jedem In-App-Update so).
# Wächter: packages/backend/tests/compose-ordner-mounts.test.ts
FROM restic/restic:0.17.3
COPY restic-backup.sh restic-healthcheck.sh /
