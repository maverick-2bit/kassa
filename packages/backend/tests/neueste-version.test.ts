/**
 * Neueste bekannte Version der Kassa (GitHub) — für den Leitstand-Heartbeat.
 *
 * Wichtig: `aktuell()` darf NIE aufs Netz warten (die Meldung an den Leitstand hängt nicht an
 * GitHub), die Antwort wird als Version geprüft, und nach einem Fehlschlag wird nicht bei jeder
 * Meldung erneut gefragt.
 */

import { describe, expect, it, vi } from 'vitest'
import { NEUESTE_VERSION_CACHE_MS, erstelleVersionsAbfrage } from '../src/services/neueste-version.js'

const antwort = (version: unknown, status = 200) =>
  new Response(JSON.stringify({ name: 'kassa', version }), { status, headers: { 'Content-Type': 'application/json' } })

function bauen(skript: Array<() => Response | Promise<Response>>) {
  let jetzt = 1_000_000
  let i = 0
  const fetchFn = vi.fn(async () => skript[Math.min(i++, skript.length - 1)]!())
  const abfrage = erstelleVersionsAbfrage({ fetchFn: fetchFn as unknown as typeof fetch, jetzt: () => jetzt, url: 'https://example.invalid/package.json' })
  return { abfrage, fetchFn, vor: (ms: number) => { jetzt += ms } }
}

describe('erstelleVersionsAbfrage', () => {
  it('blockiert nie: der erste Aufruf liefert null und fragt im Hintergrund; danach steht der Wert bereit', async () => {
    const { abfrage, fetchFn } = bauen([() => antwort('0.8.55')])
    expect(abfrage.aktuell()).toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await abfrage.aktualisiere()
    expect(abfrage.aktuell()).toBe('0.8.55')
    expect(fetchFn).toHaveBeenCalledTimes(1)             // noch frisch → keine neue Anfrage
  })

  it('höchstens alle 10 Minuten, auch nach einem Fehlschlag', async () => {
    const { abfrage, fetchFn, vor } = bauen([() => new Response('x', { status: 503 }), () => antwort('0.8.56')])
    abfrage.aktuell(); await abfrage.aktualisiere()
    expect(abfrage.aktuell()).toBeNull()                 // 503 → unbekannt
    for (let i = 0; i < 20; i++) abfrage.aktuell()
    expect(fetchFn).toHaveBeenCalledTimes(1)             // nicht bei jedem Aufruf neu
    vor(NEUESTE_VERSION_CACHE_MS)
    abfrage.aktuell()
    await abfrage.aktualisiere()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(abfrage.aktuell()).toBe('0.8.56')
  })

  it('der letzte bekannte Wert bleibt, wenn die nächste Abfrage scheitert', async () => {
    const { abfrage, vor } = bauen([() => antwort('0.8.55'), () => { throw new TypeError('fetch failed') }])
    abfrage.aktuell(); await abfrage.aktualisiere()
    vor(NEUESTE_VERSION_CACHE_MS)
    abfrage.aktuell(); await abfrage.aktualisiere()
    expect(abfrage.aktuell()).toBe('0.8.55')
  })

  it('nur eine Anfrage zugleich', async () => {
    let frei: (r: Response) => void = () => undefined
    const { abfrage, fetchFn } = bauen([() => new Promise<Response>((r) => { frei = r })])
    const a = abfrage.aktualisiere()
    const b = abfrage.aktualisiere()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    frei(antwort('1.0.0'))
    await Promise.all([a, b])
    expect(abfrage.aktuell()).toBe('1.0.0')
  })

  it.each([
    ['Text statt Version', 'neueste'],
    ['Skript in der Version', '1.2.3<script>'],
    ['zu viele Teile', '1.2.3.4'],
    ['zu wenig Teile', '1.2'],
    ['Zahl', 123],
    ['leer', ''],
    ['null', null],
  ])('ungültige Angabe (%s) wird nie übernommen', async (_name, wert) => {
    const { abfrage } = bauen([() => antwort(wert)])
    abfrage.aktuell(); await abfrage.aktualisiere()
    expect(abfrage.aktuell()).toBeNull()
  })

  it('kein JSON oder zu große Antwort → unbekannt', async () => {
    const a = bauen([() => new Response('<html>', { status: 200 })])
    a.abfrage.aktuell(); await a.abfrage.aktualisiere()
    expect(a.abfrage.aktuell()).toBeNull()
    const gross = bauen([() => new Response('{"version":"1.0.0","x":"' + 'y'.repeat(200_000) + '"}', { status: 200 })])
    gross.abfrage.aktuell(); await gross.abfrage.aktualisiere()
    expect(gross.abfrage.aktuell()).toBeNull()
  })

  it('Zeitlimit: eine hängende Anfrage wird abgebrochen (aktualisiere() kehrt zurück)', async () => {
    vi.useFakeTimers()
    try {
      const haengt = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_ok, nein) => {
        (init?.signal as AbortSignal).addEventListener('abort', () => nein(new Error('abgebrochen')))
      }))
      const abfrage = erstelleVersionsAbfrage({ fetchFn: haengt as unknown as typeof fetch })
      const fertig = abfrage.aktualisiere()
      await vi.advanceTimersByTimeAsync(5_100)
      await fertig
      expect(abfrage.aktuell()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
