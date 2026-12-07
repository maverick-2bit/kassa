/**
 * Wächter: Kein Dienst, den der In-App-Updater startet, hängt Dateien aus dem Installationsordner ein.
 *
 * Der Updater (ops/updater/updater.sh) ruft „docker compose" aus seinem EIGENEN Container auf; dort
 * heißt der Installationsordner /workspace. Aus einem relativen Bind-Mount wie ./ops/caddy/Caddyfile.lan
 * wird dann /workspace/ops/caddy/Caddyfile.lan — und diesen Pfad sucht der Docker-Daemon auf SEINEM
 * Rechner (Docker Desktop: in der Linux-VM). Dort gibt es ihn nicht; Docker legt einen leeren Ordner an:
 *  - Caddy (lan-https) scheitert beim Start („not a directory"), das ganze Update gilt als gescheitert,
 *    und auch der Rückweg scheitert daran (so auf dem Kassen-PC beim Update auf v0.8.101)
 *  - restic (backup) bekommt statt des Skripts einen leeren Ordner und startet endlos neu
 * Build-Kontexte dagegen schickt docker compose selbst an den Daemon — Dateien gehören deshalb ins Image.
 *
 * Ausgenommen ist nur der Updater selbst: Er startet sich nie selbst neu (nur Kassa-Setup auf dem Host).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const WURZEL = fileURLToPath(new URL('../../../', import.meta.url))
const lies = (pfad: string) => readFileSync(join(WURZEL, pfad), 'utf8').replace(/\r\n/g, '\n')

const compose = lies('docker-compose.yml')

/** Dienste-Blöcke (Einrückung 2 unter „services:") ohne Kommentarzeilen */
function dienste(): Map<string, string> {
  const abschnitt = compose.slice(compose.indexOf('\nservices:\n'), compose.indexOf('\nvolumes:\n'))
  const bloecke = new Map<string, string>()
  let name: string | null = null
  let zeilen: string[] = []
  for (const zeile of abschnitt.split('\n')) {
    if (zeile.trim().startsWith('#')) continue
    const kopf = zeile.match(/^ {2}([a-z][\w-]*):\s*$/)
    if (kopf) {
      if (name) bloecke.set(name, zeilen.join('\n'))
      name = kopf[1]!
      zeilen = []
    } else if (name) {
      zeilen.push(zeile)
    }
  }
  if (name) bloecke.set(name, zeilen.join('\n'))
  return bloecke
}

describe('docker-compose.yml: keine Bind-Mounts aus dem Installationsordner', () => {
  const alle = dienste()

  it('findet die Dienste (Selbsttest des Zerlegers)', () => {
    for (const d of ['postgres', 'backend', 'frontend', 'backup', 'updater', 'caddy', 'lan-https']) {
      expect(alle.has(d), d).toBe(true)
    }
  })

  it('kein Dienst außer dem Updater hängt einen relativen Pfad ein', () => {
    const treffer: string[] = []
    for (const [name, block] of alle) {
      if (name === 'updater') continue
      for (const zeile of block.split('\n')) {
        // Kurzform „- ./x:/y" / „- ../x:/y" / „- .:/y" und Langform „source: ./x"
        if (/^\s+-\s+["']?\.{1,2}[/:]/.test(zeile) || /^\s+source:\s+["']?\.{1,2}(\/|$)/.test(zeile)) {
          treffer.push(`${name}: ${zeile.trim()}`)
        }
      }
    }
    expect(treffer).toEqual([])
  })

  it('backup, caddy und lan-https bauen ihr Image mit eingebauten Dateien', () => {
    const erwartet: Record<string, { context: string; dockerfile: string }> = {
      backup:      { context: './ops/backup', dockerfile: 'Dockerfile' },
      caddy:       { context: './ops/caddy',  dockerfile: 'Dockerfile' },
      'lan-https': { context: './ops/caddy',  dockerfile: 'Dockerfile.lan' },
    }
    for (const [name, { context, dockerfile }] of Object.entries(erwartet)) {
      const block = alle.get(name)!
      expect(block, name).toMatch(new RegExp(`(^|\\n)    build:\\n      context: +${context.replace(/\./g, '\\.')}\\n      dockerfile: +${dockerfile.replace(/\./g, '\\.')}\\n`))
      expect(block, `${name}: kein festes image mehr`).not.toMatch(/^    image:/m)
    }
  })

  it('die Dockerfiles kopieren genau das, was die Dienste erwarten', () => {
    const backup = lies('ops/backup/Dockerfile')
    expect(backup).toMatch(/^FROM restic\/restic:\d+\.\d+\.\d+$/m)
    expect(backup).toMatch(/^COPY restic-backup\.sh restic-healthcheck\.sh \/$/m)
    // Einstieg und Gesundheitsprüfung zeigen auf die kopierten Skripte
    expect(alle.get('backup')).toContain('entrypoint: ["/bin/sh", "/restic-backup.sh"]')
    expect(alle.get('backup')).toContain('test:         ["CMD", "/bin/sh", "/restic-healthcheck.sh"]')

    const lan = lies('ops/caddy/Dockerfile.lan')
    expect(lan).toMatch(/^FROM caddy:2\.\d+-alpine$/m)
    expect(lan).toMatch(/^COPY Caddyfile\.lan \/etc\/caddy\/Caddyfile$/m)
    expect(lan).toMatch(/^COPY lan\/ \/srv\/kassa-lan\/$/m)

    const proxy = lies('ops/caddy/Dockerfile')
    expect(proxy).toMatch(/^FROM caddy:2\.\d+-alpine$/m)
    expect(proxy).toMatch(/^COPY Caddyfile \/etc\/caddy\/Caddyfile$/m)
  })

  it('der Updater startet sich nie selbst (sonst gälte die Ausnahme oben nicht)', () => {
    const updater = lies('ops/updater/updater.sh')
    expect(updater).toMatch(/compose config --services 2>\/dev\/null \| grep -v '\^updater\$'/)
  })

  it('das Offline-Paket baut auch das lan-https-Image (Installation läuft mit --no-build)', () => {
    expect(lies('ops/erstelle-offline-paket.ps1')).toMatch(/^\s+docker compose --profile lan-https build$/m)
    expect(lies('ops/install-offline.ps1')).toMatch(/docker compose up -d --no-build/)
  })
})
