/**
 * Neueste bekannte Version der Kassa (GitHub: package.json des Zweigs, den der Updater installiert).
 *
 * Wie `holeNeuesteVersion` in routes/system.route.ts (die Anzeige „Update verfügbar" in der Kassa),
 * aber für den Leitstand-Heartbeat gebaut: `aktuell()` blockiert NIE auf das Netz — es liefert
 * sofort den letzten bekannten Wert (anfangs `null`) und frischt ihn im Hintergrund auf, höchstens
 * alle 10 Minuten (auch nach einem Fehlschlag), mit 5 s Zeitlimit und begrenzter Antwortgröße. Die
 * Antwort wird als Version geprüft (`1.2.3`), nie als Text weitergereicht.
 */

import { leseBegrenzt } from './http-begrenzt.js'

export const NEUESTE_VERSION_CACHE_MS = 10 * 60_000
const ZEITLIMIT_MS = 5_000
const MAX_BYTES    = 64 * 1024

export interface VersionsAbfrageOptionen {
  url?:     string
  fetchFn?: typeof fetch
  jetzt?:   () => number
}

export interface VersionsAbfrage {
  /** Letzter bekannter Wert; stößt bei Bedarf eine Auffrischung im Hintergrund an. */
  aktuell(): string | null
  /** Eine Auffrischung abwarten (für Tests). */
  aktualisiere(): Promise<void>
}

function standardUrl(): string {
  const zweig = process.env.KASSA_BRANCH
  const sicher = zweig && /^[A-Za-z0-9._/-]{1,100}$/.test(zweig) ? zweig : 'master'
  return `https://raw.githubusercontent.com/maverick-2bit/kassa/${sicher}/package.json`
}

export function erstelleVersionsAbfrage(opt: VersionsAbfrageOptionen = {}): VersionsAbfrage {
  const fetchFn = opt.fetchFn ?? fetch
  const jetzt   = opt.jetzt ?? Date.now
  let version: string | null = null
  let letzterVersuch = Number.NEGATIVE_INFINITY
  let laufend: Promise<void> | null = null

  async function holen(): Promise<void> {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), ZEITLIMIT_MS)
    try {
      const res = await fetchFn(opt.url ?? standardUrl(), { signal: ac.signal, redirect: 'follow' })
      if (!res.ok) { await res.body?.cancel().catch(() => undefined); return }
      const antwort = await leseBegrenzt(res, MAX_BYTES)
      if (antwort.art !== 'ok') return
      const v = (JSON.parse(antwort.text) as { version?: unknown }).version
      if (typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)) version = v
    } catch {
      /* offline o. Ä.: letzter bekannter Wert bleibt */
    } finally {
      clearTimeout(timer)
    }
  }

  function aufrischen(): Promise<void> {
    if (laufend) return laufend
    letzterVersuch = jetzt()
    laufend = holen().finally(() => { laufend = null })
    return laufend
  }

  return {
    aktuell() {
      if (jetzt() - letzterVersuch >= NEUESTE_VERSION_CACHE_MS) void aufrischen()
      return version
    },
    aktualisiere: aufrischen,
  }
}

/** Gemeinsame Abfrage des Backends (ein Zwischenspeicher für alle Aufrufer). */
export const neuesteVersion: VersionsAbfrage = erstelleVersionsAbfrage()
