/**
 * Leitstand-Heartbeat — Konfiguration und Sender.
 *
 * Gegen eine Attrappe des Leitstands (echter HTTP-Server auf 127.0.0.1): Erfolg, 401, 400, 429,
 * 500, Zeitüberschreitung, Weiterleitung (wird NICHT befolgt), zu große und unlesbare Antworten,
 * Intervallübernahme, Verbindungsfehler und — mit selbstsigniertem Zertifikat — dass die
 * Zertifikatsprüfung eingeschaltet bleibt. Zeitliches (Backoff, kein Überlappen, Stoppen,
 * Log-Drosselung) mit Fake-Timern und einem Ersatz für `fetch`. Und: das Token steht in keiner
 * Ausgabe, in keinem Log.
 */

import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeitstandPayloadSchema, type LeitstandPayload } from '@kassa/shared'
import {
  LEITSTAND_BACKOFF_MAX_SEKUNDEN,
  erstelleLeitstandSender,
  leseLeitstandKonfig,
  type LeitstandHeartbeat,
  type LeitstandLogger,
} from '../src/services/leitstand-heartbeat.service.js'

const TOKEN = 'tok_Geheim-0123456789abcdefXYZ'

const NACHRICHT: LeitstandPayload = {
  schema: 1, gesendetAm: '2026-10-06T12:00:00.000Z', box: { version: '0.8.54' }, db: { ok: true },
}

function fangLog() {
  const zeilen: string[] = []
  const log: LeitstandLogger = {
    info:  (m) => { zeilen.push(`info: ${m}`) },
    warn:  (m) => { zeilen.push(`warn: ${m}`) },
    error: (m) => { zeilen.push(`error: ${m}`) },
  }
  return { log, zeilen }
}

// ---------------------------------------------------------------------------
// Konfiguration
// ---------------------------------------------------------------------------

describe('leseLeitstandKonfig', () => {
  const ok = { LEITSTAND_URL: 'https://leitstand.example.at/api/v1/heartbeat', LEITSTAND_TOKEN: TOKEN }

  it('ohne URL und Token: aus (Standard jeder Bestandsinstallation)', () => {
    expect(leseLeitstandKonfig({})).toEqual({ zustand: 'aus' })
    expect(leseLeitstandKonfig({ LEITSTAND_URL: '', LEITSTAND_TOKEN: '' })).toEqual({ zustand: 'aus' })
    expect(leseLeitstandKonfig({ LEITSTAND_URL: '  ', LEITSTAND_TOKEN: ' ' })).toEqual({ zustand: 'aus' })
    // die übrigen Variablen allein schalten nichts ein
    expect(leseLeitstandKonfig({ LEITSTAND_INTERVALL_SEKUNDEN: '30', LEITSTAND_INSECURE_HTTP: 'true' })).toEqual({ zustand: 'aus' })
  })

  it('URL und Token: aktiv, Standardintervall 60 s, nur der Hostname wird ausgewiesen', () => {
    const k = leseLeitstandKonfig(ok)
    expect(k.zustand).toBe('aktiv')
    if (k.zustand !== 'aktiv') return
    expect(k.konfig).toMatchObject({ url: 'https://leitstand.example.at/api/v1/heartbeat', urlHost: 'leitstand.example.at', token: TOKEN, intervallSekunden: 60, insecureHttp: false })
  })

  it('nur eine der beiden Angaben: AUS mit Grund (kein Absturz)', () => {
    expect(leseLeitstandKonfig({ LEITSTAND_URL: ok.LEITSTAND_URL })).toEqual({ zustand: 'ungueltig', grund: 'LEITSTAND_TOKEN fehlt', urlHost: 'leitstand.example.at' })
    expect(leseLeitstandKonfig({ LEITSTAND_TOKEN: TOKEN })).toEqual({ zustand: 'ungueltig', grund: 'LEITSTAND_URL fehlt', urlHost: null })
  })

  it.each([
    ['nur https:// ist erlaubt (http)', 'http://leitstand.example.at/hb'],
    ['nur https:// ist erlaubt (ftp)', 'ftp://leitstand.example.at/hb'],
    ['nur https:// ist erlaubt (ohne Schema)', 'leitstand.example.at/hb'],
    ['keine gültige Adresse', 'https://'],
  ])('%s → aus mit Grund', (_name, url) => {
    const k = leseLeitstandKonfig({ LEITSTAND_URL: url, LEITSTAND_TOKEN: TOKEN })
    expect(k.zustand).toBe('ungueltig')
  })

  it('http:// nur mit dem ausdrücklichen Test-Schalter (true oder 1)', () => {
    const http = { LEITSTAND_URL: 'http://127.0.0.1:8787/hb', LEITSTAND_TOKEN: TOKEN }
    expect(leseLeitstandKonfig(http).zustand).toBe('ungueltig')
    expect(leseLeitstandKonfig({ ...http, LEITSTAND_INSECURE_HTTP: 'false' }).zustand).toBe('ungueltig')
    expect(leseLeitstandKonfig({ ...http, LEITSTAND_INSECURE_HTTP: 'ja' }).zustand).toBe('ungueltig')
    for (const an of ['true', 'TRUE', '1']) {
      const k = leseLeitstandKonfig({ ...http, LEITSTAND_INSECURE_HTTP: an })
      expect(k.zustand, an).toBe('aktiv')
      if (k.zustand === 'aktiv') expect(k.konfig.insecureHttp).toBe(true)
    }
    // andere Schemas bleiben auch mit dem Schalter verboten
    expect(leseLeitstandKonfig({ LEITSTAND_URL: 'ftp://x.at/hb', LEITSTAND_TOKEN: TOKEN, LEITSTAND_INSECURE_HTTP: 'true' }).zustand).toBe('ungueltig')
  })

  it('Zugangsdaten in der URL werden abgelehnt', () => {
    const k = leseLeitstandKonfig({ LEITSTAND_URL: 'https://benutzer:passwort@leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN })
    expect(k).toEqual({ zustand: 'ungueltig', grund: 'LEITSTAND_URL darf keine Zugangsdaten enthalten', urlHost: 'leitstand.example.at' })
    expect(JSON.stringify(k)).not.toContain('passwort')
  })

  it('Token: nur sichtbare ASCII-Zeichen, 8–512 Stück (geht unverändert in einen HTTP-Kopf)', () => {
    for (const schlecht of ['kurz', 'mit leerzeichen 12345', 'umlaut-äöü-1234567', 'x'.repeat(513), 'zeile\nzwei-12345']) {
      expect(leseLeitstandKonfig({ ...ok, LEITSTAND_TOKEN: schlecht }).zustand, schlecht).toBe('ungueltig')
    }
    expect(leseLeitstandKonfig({ ...ok, LEITSTAND_TOKEN: 'x'.repeat(512) }).zustand).toBe('aktiv')
  })

  it('Grund und Hostname verraten das Token nie', () => {
    const k = leseLeitstandKonfig({ LEITSTAND_URL: 'http://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN })
    expect(JSON.stringify(k)).not.toContain(TOKEN)
  })

  it('Intervall: Standard 60, Untergrenze 30, Obergrenze 300, Unsinn → Standard', () => {
    const mit = (v: string | undefined) => {
      const k = leseLeitstandKonfig({ ...ok, ...(v !== undefined && { LEITSTAND_INTERVALL_SEKUNDEN: v }) })
      return k.zustand === 'aktiv' ? k.konfig.intervallSekunden : null
    }
    expect(mit(undefined)).toBe(60)
    expect(mit('')).toBe(60)
    expect(mit('120')).toBe(120)
    expect(mit('30')).toBe(30)
    expect(mit('5')).toBe(30)
    expect(mit('0')).toBe(30)
    expect(mit('-10')).toBe(30)
    expect(mit('9999')).toBe(300)
    expect(mit('abc')).toBe(60)
    expect(mit('45.9')).toBe(45)
  })
})

// ---------------------------------------------------------------------------
// Sender gegen eine Attrappe des Leitstands (echte Sockets)
// ---------------------------------------------------------------------------

interface Anfrage { method: string; url: string; headers: IncomingHttpHeaders; body: string }
type Handler = (anfrage: Anfrage, antwort: ServerResponse) => void

async function starteAttrappe(handler: Handler): Promise<{ url: string; anfragen: Anfrage[]; schliessen: () => Promise<void> }> {
  const anfragen: Anfrage[] = []
  const sockets = new Set<import('node:net').Socket>()
  const server: Server = createServer((req, res) => {
    const teile: Buffer[] = []
    req.on('data', (c: Buffer) => teile.push(c))
    req.on('end', () => {
      const a: Anfrage = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(teile).toString('utf8') }
      anfragen.push(a)
      handler(a, res)
    })
  })
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return {
    url: `http://127.0.0.1:${port}/api/v1/heartbeat`,
    anfragen,
    schliessen: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); server.close(() => r()) }),
  }
}

const json = (res: ServerResponse, status: number, koerper: unknown, kopf: Record<string, string> = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...kopf })
  res.end(JSON.stringify(koerper))
}

describe('Sender gegen die Attrappe des Leitstands', () => {
  let attrappe: Awaited<ReturnType<typeof starteAttrappe>> | null = null
  afterEach(async () => { await attrappe?.schliessen(); attrappe = null })

  async function sender(handler: Handler, extra: Partial<Parameters<typeof erstelleLeitstandSender>[0]> = {}, env: Record<string, string> = {}) {
    attrappe = await starteAttrappe(handler)
    const { log, zeilen } = fangLog()
    const konfig = leseLeitstandKonfig({ LEITSTAND_URL: attrappe.url, LEITSTAND_TOKEN: TOKEN, LEITSTAND_INSECURE_HTTP: 'true', ...env })
    expect(konfig.zustand).toBe('aktiv')
    const s = erstelleLeitstandSender({ konfig, baueNachricht: async () => NACHRICHT, log, version: '0.8.54', ...extra })
    return { s, zeilen, anfragen: attrappe.anfragen }
  }

  it('Erfolg: POST mit Bearer-Token und JSON, Meldung gültig nach dem Vertrag; Hinweise und Status kommen zurück', async () => {
    const { s, anfragen, zeilen } = await sender((_a, res) => json(res, 200, { ok: true, intervallSekunden: 60, serverZeit: '2026-10-06T12:00:01.000Z', hinweise: ['Willkommen, Box 7'] }))
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: true, status: 200, hinweise: ['Willkommen, Box 7'], fehler: null })
    expect(e!.dauerMs).toBeGreaterThanOrEqual(0)

    expect(anfragen).toHaveLength(1)
    const a = anfragen[0]!
    expect(a.method).toBe('POST')
    expect(a.url).toBe('/api/v1/heartbeat')
    expect(a.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(a.headers['content-type']).toBe('application/json')
    expect(a.headers['user-agent']).toBe('kassa-box/0.8.54')
    expect(LeitstandPayloadSchema.safeParse(JSON.parse(a.body)).success).toBe(true)
    expect(JSON.parse(a.body)).toEqual(NACHRICHT)
    // Das Token steht NUR im Kopf — nicht im Inhalt der Meldung
    expect(a.body).not.toContain(TOKEN)

    const st = s.status()
    expect(st).toMatchObject({ aktiv: true, urlHost: '127.0.0.1', intervallSekunden: 60, letzterFehler: null })
    expect(st.letzteErfolgreicheMeldungAm).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(zeilen.join('\n')).not.toContain(TOKEN)
  })

  it('Intervall des Servers wird übernommen — begrenzt auf 30–300 s; Unsinn wird ignoriert', async () => {
    let antwort: unknown = { ok: true, intervallSekunden: 45 }
    const { s } = await sender((_a, res) => json(res, 200, antwort))
    await s.sendeTest()
    expect(s.status().intervallSekunden).toBe(45)
    antwort = { ok: true, intervallSekunden: 5 };      await s.sendeTest(); expect(s.status().intervallSekunden).toBe(30)
    antwort = { ok: true, intervallSekunden: 9999 };   await s.sendeTest(); expect(s.status().intervallSekunden).toBe(300)
    antwort = { ok: true, intervallSekunden: 120.4 };  await s.sendeTest(); expect(s.status().intervallSekunden).toBe(120)
    antwort = { ok: true, intervallSekunden: 'bald' }; await s.sendeTest(); expect(s.status().intervallSekunden).toBe(120)
    antwort = { ok: true };                            await s.sendeTest(); expect(s.status().intervallSekunden).toBe(120)
  })

  it('401: Fehlschlag mit klarem Text, Status 401, Token nirgends zu sehen', async () => {
    const { s, zeilen } = await sender((_a, res) => json(res, 401, { ok: false, fehler: `Token ${TOKEN} ungültig` }))
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: 401 })
    expect(e!.fehler).toContain('401')
    expect(e!.fehler).toContain('Token')
    expect(s.status().letzterFehler).toBe(e!.fehler)
    expect(s.status().letzteErfolgreicheMeldungAm).toBeNull()
    const alles = JSON.stringify([e, s.status(), zeilen])
    expect(alles).not.toContain(TOKEN)
    expect(zeilen.some((z) => z.startsWith('warn: Leitstand-Meldung fehlgeschlagen'))).toBe(true)
  })

  it('400: der Grund des Servers wird knapp angezeigt (ohne Steuerzeichen, gekürzt)', async () => {
    const { s } = await sender((_a, res) => json(res, 400, { ok: false, fehler: 'box.os: ungültig\n\u0007' + 'x'.repeat(500) }))
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: 400 })
    expect(e!.fehler).toContain('box.os: ungültig')
    expect(e!.fehler!.length).toBeLessThan(220)
    expect(e!.fehler).not.toMatch(/[\u0000-\u001f]/)
  })

  it('429 und 500: Fehlschlag mit Status', async () => {
    let status = 429
    const { s } = await sender((_a, res) => json(res, status, { ok: false }, status === 429 ? { 'Retry-After': '90' } : {}))
    expect(await s.sendeTest()).toMatchObject({ ok: false, status: 429, fehler: expect.stringContaining('429') })
    status = 500
    expect(await s.sendeTest()).toMatchObject({ ok: false, status: 500, fehler: expect.stringContaining('500') })
    status = 404
    expect(await s.sendeTest()).toMatchObject({ ok: false, status: 404 })
  })

  it('Zeitüberschreitung: ohne Antwort bricht die Meldung nach dem Zeitlimit ab', async () => {
    const { s } = await sender(() => { /* antwortet nie */ }, { zeitlimitMs: 200 })
    const t0 = Date.now()
    const e = await s.sendeTest()
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(e).toMatchObject({ ok: false, status: null, fehler: 'Zeitüberschreitung (200 ms)' })
  })

  it('Zeitlimit 10 s ist der Standard (Ausfall der Gegenstelle blockiert nichts länger)', async () => {
    vi.useFakeTimers()
    try {
      const { log } = fangLog()
      const konfig = leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN })
      let signal: AbortSignal | undefined
      const haengt = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_ok, nein) => {
        signal = init?.signal as AbortSignal
        signal.addEventListener('abort', () => nein(Object.assign(new Error('abgebrochen'), { name: 'AbortError' })))
      }))
      const s = erstelleLeitstandSender({ konfig, baueNachricht: async () => NACHRICHT, log, fetchFn: haengt as unknown as typeof fetch })
      const ergebnis = s.sendeTest()
      await vi.advanceTimersByTimeAsync(9_999)
      expect(signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(2)
      expect(signal?.aborted).toBe(true)
      expect(await ergebnis).toMatchObject({ ok: false, status: null, fehler: 'Zeitüberschreitung (10 s)' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('Weiterleitung wird NICHT befolgt (das Token ginge sonst an einen anderen Host)', async () => {
    const zweite = await starteAttrappe((_a, res) => json(res, 200, { ok: true }))
    try {
      const { s, anfragen } = await sender((_a, res) => { res.writeHead(302, { Location: zweite.url }); res.end() })
      const e = await s.sendeTest()
      expect(e).toMatchObject({ ok: false, status: null })
      expect(e!.fehler).toContain('Umleitung')
      expect(anfragen).toHaveLength(1)
      expect(zweite.anfragen).toHaveLength(0)           // der andere Host hat nichts bekommen
      expect(JSON.stringify(zweite.anfragen)).not.toContain(TOKEN)
    } finally {
      await zweite.schliessen()
    }
  })

  it('Antwort über 64 KB wird nicht gelesen: Fehlschlag, und das Lesen bricht ab', async () => {
    const { s } = await sender((_a, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.write('{"ok":true,"hinweise":["')
      res.end('x'.repeat(5 * 1024 * 1024))
    })
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: 200, fehler: 'Antwort des Leitstands ist zu groß' })
  })

  it('Antwort, die kein Leitstand-JSON ist (WLAN-Anmeldeseite, Proxy), ist kein Erfolg', async () => {
    const { s } = await sender((_a, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>Bitte anmelden</html>') })
    expect(await s.sendeTest()).toMatchObject({ ok: false, status: 200, fehler: 'Antwort des Leitstands nicht lesbar' })
    expect(s.status().letzteErfolgreicheMeldungAm).toBeNull()
  })

  it('200 mit ok=false ist kein Erfolg (Hinweise bleiben sichtbar)', async () => {
    const { s } = await sender((_a, res) => json(res, 200, { ok: false, hinweise: ['Box gesperrt'] }))
    expect(await s.sendeTest()).toMatchObject({ ok: false, status: 200, hinweise: ['Box gesperrt'] })
  })

  it('Hinweise: bereinigt, gekürzt und begrenzt', async () => {
    const viele = Array.from({ length: 50 }, (_, i) => `Hinweis ${i}`)
    const { s } = await sender((_a, res) => json(res, 200, { ok: true, hinweise: ['Zeile\neins\u0007', 'y'.repeat(900), ...viele] }))
    const e = await s.sendeTest()
    expect(e!.hinweise[0]).toBe('Zeile eins')
    expect(e!.hinweise[1]!.length).toBe(300)
    expect(e!.hinweise.length).toBeLessThanOrEqual(20)
  })

  it('Verbindung abgelehnt: Fehlschlag mit knappem Text (keine Rohmeldung mit Adressen)', async () => {
    const hilfe = await starteAttrappe((_a, res) => json(res, 200, { ok: true }))
    const url = hilfe.url
    await hilfe.schliessen()                          // Port ist jetzt zu
    const { log } = fangLog()
    const konfig = leseLeitstandKonfig({ LEITSTAND_URL: url, LEITSTAND_TOKEN: TOKEN, LEITSTAND_INSECURE_HTTP: 'true' })
    const s = erstelleLeitstandSender({ konfig, baueNachricht: async () => NACHRICHT, log })
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: null, fehler: 'Verbindung abgelehnt' })
    expect(JSON.stringify(e)).not.toContain('127.0.0.1')
  })

  it('gleichzeitige Testmeldungen teilen sich EINE Anfrage', async () => {
    const { s, anfragen } = await sender((_a, res) => setTimeout(() => json(res, 200, { ok: true }), 100))
    const [a, b] = await Promise.all([s.sendeTest(), s.sendeTest()])
    expect(anfragen).toHaveLength(1)
    expect(a).toEqual(b)
  })

  it('Meldung nicht erstellbar: nichts wird gesendet, Fehler benannt', async () => {
    const { s, anfragen, zeilen } = await sender(() => { throw new Error('darf nicht aufgerufen werden') }, {
      baueNachricht: async () => { throw new Error(`Datenbank kaputt, Zugang ${TOKEN}`) },
    })
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: null, fehler: 'Meldung konnte nicht erstellt werden' })
    expect(anfragen).toHaveLength(0)
    expect(JSON.stringify(zeilen)).not.toContain(TOKEN)
  })

  it('Meldung außerhalb des Vertrags wird NICHT gesendet', async () => {
    const boese = { ...NACHRICHT, umsatzCent: 123456 } as unknown as LeitstandPayload
    const { s, anfragen, zeilen } = await sender(() => { throw new Error('darf nicht aufgerufen werden') }, { baueNachricht: async () => boese })
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, status: null })
    expect(e!.fehler).toContain('Vertrag')
    expect(anfragen).toHaveLength(0)
    // nur die Stelle wird genannt, nie der Wert
    expect(zeilen.join('\n')).not.toContain('123456')
  })

  describe('Zertifikatsprüfung', () => {
    let verzeichnis = ''
    let schluessel = ''
    let zertifikat = ''
    let opensslDa = true
    let httpsServer: ReturnType<typeof createHttpsServer> | null = null

    beforeEach(() => {
      try {
        verzeichnis = mkdtempSync(join(tmpdir(), 'kassa-leitstand-tls-'))
        execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
          '-keyout', join(verzeichnis, 'k.pem'), '-out', join(verzeichnis, 'c.pem'),
          '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' })
        schluessel = readFileSync(join(verzeichnis, 'k.pem'), 'utf8')
        zertifikat = readFileSync(join(verzeichnis, 'c.pem'), 'utf8')
      } catch { opensslDa = false }
    })
    afterEach(async () => {
      await new Promise<void>((r) => httpsServer ? httpsServer.close(() => r()) : r())
      httpsServer = null
      if (verzeichnis) rmSync(verzeichnis, { recursive: true, force: true })
    })

    it('ein selbstsigniertes Zertifikat wird abgelehnt (die Prüfung ist nie abgeschaltet)', async (ctx) => {
      if (!opensslDa) return ctx.skip()
      let angekommen = 0
      httpsServer = createHttpsServer({ key: schluessel, cert: zertifikat }, (_req, res) => { angekommen++; json(res, 200, { ok: true }) })
      await new Promise<void>((r) => httpsServer!.listen(0, '127.0.0.1', r))
      const port = (httpsServer.address() as AddressInfo).port
      const { log } = fangLog()
      const konfig = leseLeitstandKonfig({ LEITSTAND_URL: `https://127.0.0.1:${port}/hb`, LEITSTAND_TOKEN: TOKEN })
      const s = erstelleLeitstandSender({ konfig, baueNachricht: async () => NACHRICHT, log })
      const e = await s.sendeTest()
      expect(e).toMatchObject({ ok: false, status: null, fehler: 'TLS-Zertifikat des Servers ist ungültig' })
      expect(angekommen).toBe(0)                       // keine Anfrage (und damit kein Token) ging durch
    })
  })

  it('der Quelltext schaltet Zertifikate nirgends ab und folgt keiner Weiterleitung', () => {
    const quelle = readFileSync(new URL('../src/services/leitstand-heartbeat.service.ts', import.meta.url), 'utf8')
    expect(quelle).not.toMatch(/rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|setGlobalDispatcher|new Agent\(/)
    expect(quelle).toContain("redirect: 'error'")
  })
})

// ---------------------------------------------------------------------------
// Zeitliches Verhalten (Fake-Timer, Ersatz für fetch)
// ---------------------------------------------------------------------------

describe('Zeitverhalten', () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-10-06T12:00:00.000Z') }) })
  afterEach(() => { vi.useRealTimers() })

  const antwort = (status: number, koerper: unknown = { ok: status === 200 }, kopf: Record<string, string> = {}) =>
    new Response(JSON.stringify(koerper), { status, headers: { 'Content-Type': 'application/json', ...kopf } })

  /** Sender mit skriptgesteuertem fetch; liefert die Zeitpunkte aller Anfragen */
  function bauen(skript: Array<() => Response | Promise<Response>>, konfig: Record<string, string> = {}, extra: Partial<Parameters<typeof erstelleLeitstandSender>[0]> = {}) {
    const zeiten: number[] = []
    let i = 0
    const fetchFn = vi.fn(async () => {
      zeiten.push(Date.now())
      const schritt = skript[Math.min(i++, skript.length - 1)]!
      return schritt()
    })
    const { log, zeilen } = fangLog()
    const s: LeitstandHeartbeat = erstelleLeitstandSender({
      konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN, ...konfig }),
      baueNachricht: async () => NACHRICHT, log, fetchFn: fetchFn as unknown as typeof fetch,
      zufall: () => 0, ersteVerzoegerungMs: 1_000, ...extra,
    })
    return { s, zeiten, zeilen, fetchFn }
  }
  const sek = (n: number) => n * 1000
  const abstaende = (zeiten: number[]) => zeiten.slice(1).map((t, i) => (t - zeiten[i]!) / 1000)

  it('aus: kein Timer, kein Netzverkehr — start() tut nichts', async () => {
    const { log } = fangLog()
    const fetchFn = vi.fn()
    const s = erstelleLeitstandSender({ konfig: { zustand: 'aus' }, baueNachricht: async () => NACHRICHT, log, fetchFn: fetchFn as unknown as typeof fetch })
    s.start()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(sek(3600))
    expect(fetchFn).not.toHaveBeenCalled()
    expect(s.status()).toEqual({ aktiv: false, urlHost: null, intervallSekunden: null, letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: null })
    expect(await s.sendeTest()).toBeNull()
  })

  it('ungültig konfiguriert: aus, der Grund steht im Status und (einmal) im Log', async () => {
    const { log, zeilen } = fangLog()
    const fetchFn = vi.fn()
    const s = erstelleLeitstandSender({
      konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'http://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN }),
      baueNachricht: async () => NACHRICHT, log, fetchFn: fetchFn as unknown as typeof fetch,
    })
    s.start(); s.start()
    expect(vi.getTimerCount()).toBe(0)
    expect(fetchFn).not.toHaveBeenCalled()
    expect(s.status()).toMatchObject({ aktiv: false, urlHost: 'leitstand.example.at', letzterFehler: 'LEITSTAND_URL muss mit https:// beginnen' })
    expect(zeilen).toEqual(['warn: Leitstand-Heartbeat ist AUS: LEITSTAND_URL muss mit https:// beginnen'])
    expect(await s.sendeTest()).toBeNull()
  })

  it('aktiv: erste Meldung kurz nach dem Start, danach im Intervall (60 s)', async () => {
    const { s, zeiten, zeilen } = bauen([() => antwort(200)])
    s.start()
    expect(s.status().naechsterVersuchAm).toBe('2026-10-06T12:00:01.000Z')
    await vi.advanceTimersByTimeAsync(sek(1) + sek(60) * 3 + 10)
    expect(zeiten).toHaveLength(4)
    expect(abstaende(zeiten)).toEqual([60, 60, 60])
    expect(zeilen[0]).toBe('info: Leitstand-Heartbeat aktiv: leitstand.example.at, alle 60 s')
    s.stop()
  })

  it('Standard der ersten Meldung: 5–15 s nach dem Start', async () => {
    const { log } = fangLog()
    for (const z of [0, 0.5, 0.999]) {
      const s = erstelleLeitstandSender({
        konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN }),
        baueNachricht: async () => NACHRICHT, log, fetchFn: vi.fn() as unknown as typeof fetch, zufall: () => z,
      })
      s.start()
      const bis = new Date(s.status().naechsterVersuchAm!).getTime() - Date.now()
      expect(bis).toBeGreaterThanOrEqual(5_000)
      expect(bis).toBeLessThan(15_000)
      s.stop()
    }
  })

  it('Jitter: nie schneller als eingestellt, höchstens 10 % später', async () => {
    const { s, zeiten } = bauen([() => antwort(200)], {}, { zufall: () => 1 })
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(70) * 3)
    for (const abstand of abstaende(zeiten)) expect(abstand).toBeCloseTo(66, 5)      // 60 s × 1,1
    s.stop()
  })

  it('Backoff bei Fehlschlägen: 2×, 4×, dann höchstens 5 Minuten; nach einem Erfolg wieder das Intervall', async () => {
    const { s, zeiten } = bauen([() => antwort(500), () => antwort(500), () => antwort(500), () => antwort(500), () => antwort(500), () => antwort(200)])
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(120) + sek(240) + sek(300) + sek(300) + sek(300) + sek(65))
    // fünf Fehlschläge: 2×60, 4×60, dann gedeckelt auf 300 s; Anfrage 6 gelingt → danach wieder 60 s
    expect(abstaende(zeiten)).toEqual([120, 240, 300, 300, 300, 60])
    expect(LEITSTAND_BACKOFF_MAX_SEKUNDEN).toBe(300)
    expect(zeiten).toHaveLength(7)
    expect(s.status().letzterFehler).toBeNull()
    s.stop()
  })

  it('Backoff bei 30 s Intervall: 60, 120, 240, 300', async () => {
    const { s, zeiten } = bauen([() => antwort(503)], { LEITSTAND_INTERVALL_SEKUNDEN: '30' })
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(60 + 120 + 240 + 300 + 300) + 100)
    expect(abstaende(zeiten)).toEqual([60, 120, 240, 300, 300])
    s.stop()
  })

  it('429 mit Retry-After: mindestens so lange warten (höchstens 5 Minuten)', async () => {
    const { s, zeiten } = bauen([() => antwort(429, { ok: false }, { 'Retry-After': '200' }), () => antwort(429, { ok: false }, { 'Retry-After': '4000' }), () => antwort(200)])
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(200) + sek(300) + 100)
    expect(abstaende(zeiten)).toEqual([200, 300])
    s.stop()
  })

  it('der Server darf das Intervall vorgeben (30–300 s); es gilt ab der nächsten Meldung', async () => {
    const { s, zeiten } = bauen([() => antwort(200, { ok: true, intervallSekunden: 100 })])
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(100) * 2 + 10)
    expect(abstaende(zeiten)).toEqual([100, 100])
    expect(s.status().intervallSekunden).toBe(100)
    s.stop()
  })

  it('läuft nie doppelt: solange eine Meldung hängt, startet keine zweite', async () => {
    let freigeben: (r: Response) => void = () => undefined
    const haengt = () => new Promise<Response>((r) => { freigeben = r }) as unknown as Response
    const { s, fetchFn } = bauen([haengt, () => antwort(200)])
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1))
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(sek(5))        // (Zeitlimit 10 s noch nicht erreicht)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    freigeben(antwort(200))
    await vi.advanceTimersByTimeAsync(sek(61))
    expect(fetchFn).toHaveBeenCalledTimes(2)
    s.stop()
  })

  it('hängt das Zusammenstellen der Meldung, wird nach 20 s aufgegeben — die nächste Meldung kommt trotzdem', async () => {
    let aufrufe = 0
    const { log } = fangLog()
    const fetchFn = vi.fn(async () => antwort(200))
    const s = erstelleLeitstandSender({
      konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN }),
      baueNachricht: () => { aufrufe++; return aufrufe === 1 ? new Promise<LeitstandPayload>(() => { /* hängt */ }) : Promise.resolve(NACHRICHT) },
      log, fetchFn: fetchFn as unknown as typeof fetch, zufall: () => 0, ersteVerzoegerungMs: 1_000,
    })
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(20) + 10)
    expect(s.status().letzterFehler).toBe('Meldung konnte nicht erstellt werden')
    expect(fetchFn).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(sek(120) + 100)          // Backoff 2 × 60 s
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(s.status().letzterFehler).toBeNull()
    s.stop()
  })

  it('stop(): Timer weg, laufende Anfrage abgebrochen, danach keine Meldung mehr', async () => {
    let signal: AbortSignal | undefined
    const haengt = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_ok, nein) => {
      signal = init?.signal as AbortSignal
      signal.addEventListener('abort', () => nein(Object.assign(new Error('x'), { name: 'AbortError' })))
    }))
    const { log } = fangLog()
    const s = erstelleLeitstandSender({
      konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN }),
      baueNachricht: async () => NACHRICHT, log, fetchFn: haengt as unknown as typeof fetch, zufall: () => 0, ersteVerzoegerungMs: 1_000,
    })
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1))
    expect(haengt).toHaveBeenCalledTimes(1)
    s.stop()
    expect(signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(sek(3600))
    expect(haengt).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(s.status().naechsterVersuchAm).toBeNull()
  })

  it('stop() ohne start() und doppelt ist harmlos; start() doppelt plant nur einmal', () => {
    const { s } = bauen([() => antwort(200)])
    s.stop(); s.stop()
    s.start(); s.start()
    expect(vi.getTimerCount()).toBe(1)
    s.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('der Timer hält den Prozess nicht am Leben (unref)', () => {
    const echt = globalThis.setTimeout
    const handles: Array<{ hasRef?: () => boolean }> = []
    globalThis.setTimeout = ((...a: Parameters<typeof setTimeout>) => {
      const h = echt(...a)
      handles.push(h as unknown as { hasRef?: () => boolean })
      return h
    }) as typeof setTimeout
    try {
      const { s } = bauen([() => antwort(200)])
      s.start()
      expect(handles).toHaveLength(1)
      expect(handles[0]!.hasRef?.()).toBe(false)
      s.stop()
    } finally {
      globalThis.setTimeout = echt
    }
  })

  it('Logs: Fehlschläge im Dauerbetrieb je Meldung eine Zeile, „wieder erfolgreich" genau einmal', async () => {
    const { s, zeilen } = bauen([() => antwort(500), () => antwort(500), () => antwort(200), () => antwort(200)])
    s.start()
    await vi.advanceTimersByTimeAsync(sek(1) + sek(120) + sek(240) + sek(60) + 100)
    expect(zeilen.filter((z) => z.startsWith('warn:'))).toHaveLength(2)
    expect(zeilen.filter((z) => z === 'info: Leitstand-Meldung wieder erfolgreich')).toHaveLength(1)
    s.stop()
  })

  it('Logs: viele schnelle Fehlschläge (Testknopf) erzeugen nur EINE Zeile', async () => {
    const { s, zeilen } = bauen([() => antwort(500)])
    for (let i = 0; i < 10; i++) await s.sendeTest()
    expect(zeilen.filter((z) => z.startsWith('warn:'))).toEqual(['warn: Leitstand-Meldung fehlgeschlagen: Fehler beim Leitstand (HTTP 500)'])
    await vi.advanceTimersByTimeAsync(sek(61))
    await s.sendeTest()
    expect(zeilen.filter((z) => z.startsWith('warn:'))).toHaveLength(2)
  })

  it('Logs und Status verraten das Token nie — auch wenn eine Fehlermeldung es enthält', async () => {
    const { s, zeilen } = bauen([() => { throw Object.assign(new TypeError(`fetch failed: Authorization Bearer ${TOKEN}`), { cause: { code: 'ECONNRESET', message: `reset ${TOKEN}` } }) }])
    const e = await s.sendeTest()
    expect(e).toMatchObject({ ok: false, fehler: 'Verbindung unterbrochen' })
    const alles = JSON.stringify([e, s.status(), zeilen])
    expect(alles).not.toContain(TOKEN)
    expect(alles).not.toContain('Bearer')
  })

  it('ein werfender Logger bringt die Meldekette nicht zu Fall und löst keinen Unhandled Rejection aus', async () => {
    const unbehandelt: unknown[] = []
    const merke = (grund: unknown) => { unbehandelt.push(grund) }
    process.on('unhandledRejection', merke)
    try {
      const werfen = () => { throw new Error('Logger kaputt') }
      const log: LeitstandLogger = { info: werfen, warn: werfen, error: werfen }
      const fetchFn = vi.fn(async () => antwort(500))
      const s = erstelleLeitstandSender({
        konfig: leseLeitstandKonfig({ LEITSTAND_URL: 'https://leitstand.example.at/hb', LEITSTAND_TOKEN: TOKEN }),
        baueNachricht: async () => NACHRICHT, log, fetchFn: fetchFn as unknown as typeof fetch, zufall: () => 0, ersteVerzoegerungMs: 1_000,
      })
      s.start()                                           // (schon der Start-Eintrag im Log wirft)
      await vi.advanceTimersByTimeAsync(sek(1) + sek(120) + 100)
      expect(fetchFn).toHaveBeenCalledTimes(2)            // die Kette läuft weiter: nach 1 s, dann Backoff 2 × 60 s
      expect(await s.sendeTest()).toMatchObject({ ok: false, status: 500 })
      s.stop()
      vi.useRealTimers()
      await new Promise((r) => setImmediate(r))
      await new Promise((r) => setImmediate(r))
      expect(unbehandelt).toEqual([])
    } finally {
      process.off('unhandledRejection', merke)
    }
  })

  it('Netzwerkfehler werden kurz und deutsch beschrieben', async () => {
    const fehler = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('x'), { code }) })
    const faelle: Array<[string, string]> = [
      ['ENOTFOUND', 'Server nicht gefunden (DNS)'], ['EAI_AGAIN', 'Server nicht gefunden (DNS)'],
      ['ECONNREFUSED', 'Verbindung abgelehnt'], ['ETIMEDOUT', 'Verbindungs-Zeitüberschreitung'],
      ['EHOSTUNREACH', 'Server nicht erreichbar (Netzwerk)'], ['CERT_HAS_EXPIRED', 'TLS-Zertifikat des Servers ist ungültig'],
      ['DEPTH_ZERO_SELF_SIGNED_CERT', 'TLS-Zertifikat des Servers ist ungültig'], ['EPROTO', 'Netzwerkfehler (EPROTO)'],
    ]
    for (const [code, text] of faelle) {
      const { s } = bauen([() => { throw fehler(code) }])
      expect(await s.sendeTest(), code).toMatchObject({ ok: false, fehler: text })
    }
    const { s: ohneCode } = bauen([() => { throw new Error('irgendwas mit 10.0.0.5') }])
    const e = await ohneCode.sendeTest()
    expect(e!.fehler).toBe('Netzwerkfehler')
    expect(e!.fehler).not.toContain('10.0.0.5')
  })

  it('der Status zeigt Hostname, Intervall und nächsten Versuch — nie URL-Pfad oder Token', async () => {
    const { s } = bauen([() => antwort(200)], { LEITSTAND_URL: 'https://leitstand.example.at:8443/api/v1/heartbeat?k=GEHEIM' })
    s.start()
    const st = s.status()
    expect(st).toEqual({ aktiv: true, urlHost: 'leitstand.example.at', intervallSekunden: 60,
      letzteErfolgreicheMeldungAm: null, letzterFehler: null, naechsterVersuchAm: '2026-10-06T12:00:01.000Z' })
    expect(JSON.stringify(st)).not.toMatch(/GEHEIM|8443|api\/v1|tok_/)
    s.stop()
  })

  it('der Testknopf verändert den Timer nicht, setzt aber den Zustand fort', async () => {
    const { s, zeiten } = bauen([() => antwort(500), () => antwort(200)])
    s.start()
    const geplant = s.status().naechsterVersuchAm
    await s.sendeTest()                               // Fehlschlag
    expect(s.status().letzterFehler).toContain('500')
    expect(s.status().naechsterVersuchAm).toBe(geplant)
    await s.sendeTest()                               // Erfolg
    expect(s.status().letzterFehler).toBeNull()
    expect(s.status().letzteErfolgreicheMeldungAm).toBe('2026-10-06T12:00:00.000Z')
    expect(zeiten).toHaveLength(2)
    s.stop()
  })
})
