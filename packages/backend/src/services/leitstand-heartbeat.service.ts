/**
 * Leitstand-Heartbeat — meldet den technischen Zustand dieser Box regelmäßig an die zentrale
 * Übersicht (Leitstand). Reiner PUSH, ausgehend per HTTPS: die Box nimmt keine Verbindung an.
 *
 * Konfiguration (Umgebung, vom Installer in die .env geschrieben):
 *   LEITSTAND_URL                  https://…/api/v1/heartbeat
 *   LEITSTAND_TOKEN                Bearer-Token dieser Box (Geheimnis — wird nirgends angezeigt/geloggt)
 *   LEITSTAND_INTERVALL_SEKUNDEN   optional, Standard 60, 30–300
 *   LEITSTAND_INSECURE_HTTP=true   NUR für lokale Tests (erlaubt http://); im Compose nicht durchgereicht
 * Ohne URL UND Token ist der Dienst AUS: kein Timer, kein Netzverkehr (Standard jeder Bestandskasse).
 *
 * Der Dienst darf den Kassenbetrieb nie beeinträchtigen:
 *   - eigener Timer (setTimeout-Kette, nie zwei Läufe gleichzeitig, `unref`), kein Start-Blocker
 *   - Zeitlimit 10 s je Meldung (AbortController), Antwort höchstens 64 KB, keine Weiterleitung
 *   - jeder Fehler wird abgefangen; geloggt wird knapp (dieselbe Meldung höchstens einmal je Minute,
 *     nie das Token, von der Adresse nur der Hostname)
 *   - bei Fehlschlägen exponentielles Backoff bis 5 Minuten, bei Erfolg zurück zum Intervall
 *   - Zertifikate werden nie abgeschaltet; nur https:// (außer mit dem ausdrücklichen Test-Schalter)
 * Der Leitstand darf das Intervall in der Antwort vorgeben (30–300 s).
 */

import { createRequire } from 'node:module'
import {
  LEITSTAND_INTERVALL_MAX,
  LEITSTAND_INTERVALL_MIN,
  LEITSTAND_INTERVALL_STANDARD,
  LEITSTAND_MAX_ANTWORT_BYTES,
  LeitstandAntwortSchema,
  LeitstandPayloadSchema,
  type LeitstandPayload,
  type LeitstandStatus,
  type LeitstandTestErgebnis,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { leseBegrenzt } from './http-begrenzt.js'
import { baueHeartbeat, leererVerlauf } from './leitstand-heartbeat.payload.js'
import { mitZeitlimit, sammleRohdaten, type QuellenOptionen } from './leitstand-heartbeat.quellen.js'
import type { StatfsFn } from './monitoring.service.js'

// ---------------------------------------------------------------------------
// Konfiguration
// ---------------------------------------------------------------------------

export interface LeitstandUmgebung {
  LEITSTAND_URL?:                string | undefined
  LEITSTAND_TOKEN?:              string | undefined
  LEITSTAND_INTERVALL_SEKUNDEN?: string | undefined
  LEITSTAND_INSECURE_HTTP?:      string | undefined
}

export interface LeitstandKonfig {
  /** Vollständige Adresse (enthält u. U. einen Pfad — wird nie angezeigt oder geloggt) */
  url:               string
  /** Nur der Hostname (für Anzeige und Log) */
  urlHost:           string
  token:             string
  intervallSekunden: number
  insecureHttp:      boolean
}

export type LeitstandKonfigErgebnis =
  | { zustand: 'aus' }
  | { zustand: 'ungueltig'; grund: string; urlHost: string | null }
  | { zustand: 'aktiv'; konfig: LeitstandKonfig }

function hostnameVon(url: string): string | null {
  try { return new URL(url).hostname || null } catch { return null }
}

/**
 * Liest die Konfiguration aus der Umgebung. Wirft nie: eine fehlerhafte Angabe schaltet den
 * Dienst aus (mit Grund für die Anzeige), sie verhindert nie den Start der Kassa.
 */
export function leseLeitstandKonfig(env: LeitstandUmgebung): LeitstandKonfigErgebnis {
  const url   = (env.LEITSTAND_URL ?? '').trim()
  const token = (env.LEITSTAND_TOKEN ?? '').trim()
  if (!url && !token) return { zustand: 'aus' }
  if (!url)   return { zustand: 'ungueltig', grund: 'LEITSTAND_URL fehlt', urlHost: null }
  if (!token) return { zustand: 'ungueltig', grund: 'LEITSTAND_TOKEN fehlt', urlHost: hostnameVon(url) }

  let u: URL
  try { u = new URL(url) } catch {
    return { zustand: 'ungueltig', grund: 'LEITSTAND_URL ist keine gültige Adresse', urlHost: null }
  }
  const unsicherErlaubt = ['true', '1'].includes((env.LEITSTAND_INSECURE_HTTP ?? '').trim().toLowerCase())
  if (u.protocol !== 'https:' && !(unsicherErlaubt && u.protocol === 'http:')) {
    return { zustand: 'ungueltig', grund: 'LEITSTAND_URL muss mit https:// beginnen', urlHost: u.hostname || null }
  }
  if (u.username || u.password) {
    return { zustand: 'ungueltig', grund: 'LEITSTAND_URL darf keine Zugangsdaten enthalten', urlHost: u.hostname || null }
  }
  // Das Token geht unverändert in einen HTTP-Kopf: nur sichtbare ASCII-Zeichen, keine Leerzeichen
  if (!/^[\x21-\x7E]{8,512}$/.test(token)) {
    return { zustand: 'ungueltig', grund: 'LEITSTAND_TOKEN hat ein unerwartetes Format', urlHost: u.hostname || null }
  }

  const gewuenscht = Number.parseInt((env.LEITSTAND_INTERVALL_SEKUNDEN ?? '').trim(), 10)
  const intervallSekunden = Number.isFinite(gewuenscht)
    ? Math.min(LEITSTAND_INTERVALL_MAX, Math.max(LEITSTAND_INTERVALL_MIN, gewuenscht))
    : LEITSTAND_INTERVALL_STANDARD

  return {
    zustand: 'aktiv',
    konfig: { url: u.toString(), urlHost: u.hostname, token, intervallSekunden, insecureHttp: u.protocol === 'http:' },
  }
}

// ---------------------------------------------------------------------------
// Sender (Timer, Anfrage, Zustand) — unabhängig davon, woher die Meldung kommt
// ---------------------------------------------------------------------------

export interface LeitstandLogger {
  info:  (msg: string) => void
  warn:  (msg: string) => void
  error: (msg: string) => void
}

export interface LeitstandHeartbeat {
  /** Startet den Timer (nur wenn konfiguriert; sonst passiert nichts) */
  start(): void
  /** Stoppt den Timer und bricht eine laufende Anfrage ab */
  stop(): void
  status(): LeitstandStatus
  /** Sendet SOFORT eine Meldung; `null`, wenn der Dienst nicht eingerichtet ist */
  sendeTest(): Promise<LeitstandTestErgebnis | null>
}

export interface LeitstandSenderOptionen {
  konfig:        LeitstandKonfigErgebnis
  /** Liefert die Meldung. Darf werfen (dann gilt die Meldung als nicht erstellbar). */
  baueNachricht: () => Promise<LeitstandPayload>
  log:           LeitstandLogger
  /** Kennung im User-Agent (z. B. die Version der Kassa) */
  version?:      string | undefined
  /** Nur für Tests */
  fetchFn?:      typeof fetch | undefined
  jetzt?:        (() => number) | undefined
  zufall?:       (() => number) | undefined
  zeitlimitMs?:  number | undefined
  /** Wartezeit bis zur ersten Meldung nach dem Start (Standard: 5–15 s) */
  ersteVerzoegerungMs?: number | undefined
}

/** Zeitlimit je Meldung */
export const LEITSTAND_ZEITLIMIT_MS = 10_000
/** Zeitlimit für das Zusammenstellen der Meldung (die Datenbank-Abfragen haben je 5 s) */
export const LEITSTAND_NACHRICHT_ZEITLIMIT_MS = 20_000
/** Obergrenze des Backoffs bei Fehlschlägen */
export const LEITSTAND_BACKOFF_MAX_SEKUNDEN = 300

interface SendeErgebnis {
  ok:        boolean
  status:    number | null
  dauerMs:   number
  hinweise:  string[]
  fehler:    string | null
  /** Vorgabe des Servers (Retry-After) in Sekunden */
  wartenSek: number | null
  /** Durch stop() abgebrochen: zählt weder als Erfolg noch als Fehler */
  abgebrochen?: boolean
}

/** Steuerzeichen, Zeilen-/Absatztrenner und unsichtbare Formatzeichen */
const STEUERZEICHEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_UNTRUSTED', 'HOSTNAME_MISMATCH',
])

/** Kurzer, deutscher Text zu einem Netzwerkfehler — nie die Rohmeldung (die könnte Adressen enthalten). */
function beschreibeNetzfehler(err: unknown, zeitlimit: string, durchZeitlimit: boolean): string {
  if (durchZeitlimit) return `Zeitüberschreitung (${zeitlimit})`
  const e = err as { name?: unknown; message?: unknown; code?: unknown; cause?: { code?: unknown; message?: unknown } } | null
  const code = typeof e?.cause?.code === 'string' ? e.cause.code : typeof e?.code === 'string' ? e.code : ''
  const meldung = `${typeof e?.message === 'string' ? e.message : ''} ${typeof e?.cause?.message === 'string' ? e.cause.message : ''}`
  if (e?.name === 'AbortError') return 'Anfrage abgebrochen'
  if (/redirect/i.test(meldung)) return 'Server verlangt eine Umleitung (wird nicht befolgt)'
  if (TLS_CODES.has(code)) return 'TLS-Zertifikat des Servers ist ungültig'
  switch (code) {
    case 'ENOTFOUND': case 'EAI_AGAIN': return 'Server nicht gefunden (DNS)'
    case 'ECONNREFUSED':                return 'Verbindung abgelehnt'
    case 'ECONNRESET': case 'UND_ERR_SOCKET': return 'Verbindung unterbrochen'
    case 'ETIMEDOUT': case 'UND_ERR_CONNECT_TIMEOUT': return 'Verbindungs-Zeitüberschreitung'
    case 'EHOSTUNREACH': case 'ENETUNREACH': return 'Server nicht erreichbar (Netzwerk)'
  }
  return /^[A-Z0-9_]{3,40}$/.test(code) ? `Netzwerkfehler (${code})` : 'Netzwerkfehler'
}

export function erstelleLeitstandSender(o: LeitstandSenderOptionen): LeitstandHeartbeat {
  const jetzt        = o.jetzt ?? Date.now
  const zufall       = o.zufall ?? Math.random
  const fetchFn      = o.fetchFn ?? fetch
  const zeitlimitMs  = o.zeitlimitMs ?? LEITSTAND_ZEITLIMIT_MS
  const konfig       = o.konfig.zustand === 'aktiv' ? o.konfig.konfig : null
  const kennung      = o.version ? `kassa-box/${o.version}` : 'kassa-box'

  // Logging ist hier „best effort": ein Logger, der wirft, darf weder die Meldekette beenden noch
  // einen Unhandled-Rejection-Absturz der Kassa auslösen.
  const log: LeitstandLogger = {
    info:  (m) => { try { o.log.info(m) } catch { /* ignorieren */ } },
    warn:  (m) => { try { o.log.warn(m) } catch { /* ignorieren */ } },
    error: (m) => { try { o.log.error(m) } catch { /* ignorieren */ } },
  }

  let intervallSek   = konfig?.intervallSekunden ?? LEITSTAND_INTERVALL_STANDARD
  let fehlschlaege   = 0
  let letzteErfolg: number | null = null
  let letzterFehler: string | null = null
  let naechster: number | null = null
  let gestartet      = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const anfragen     = new Set<AbortController>()
  let laufenderTest: Promise<LeitstandTestErgebnis> | null = null
  const letzteLogs   = new Map<string, number>()

  /** Alles, was in Text/Log landet, verliert das Token (Sicherheitsnetz — es steht dort ohnehin nie). */
  const sauber = (text: string): string => {
    let t = text.replace(STEUERZEICHEN, ' ')
    if (konfig && konfig.token.length >= 4) t = t.split(konfig.token).join('***')
    return t.trim()
  }

  /** Höchstens einmal je Minute dieselbe Meldung */
  const darfLoggen = (schluessel: string, pauseMs = 60_000): boolean => {
    const t = jetzt()
    const zuletzt = letzteLogs.get(schluessel)
    if (zuletzt !== undefined && t - zuletzt < pauseMs) return false
    if (letzteLogs.size >= 100) letzteLogs.clear()
    letzteLogs.set(schluessel, t)
    return true
  }

  async function sende(): Promise<SendeErgebnis> {
    const t0 = jetzt()
    const ergebnis = (teil: Partial<SendeErgebnis> & { ok: boolean }): SendeErgebnis => ({
      status: null, hinweise: [], fehler: null, wartenSek: null, ...teil, dauerMs: Math.max(0, jetzt() - t0),
    })
    if (!konfig) return ergebnis({ ok: false, fehler: 'Leitstand nicht eingerichtet' })

    // 1. Meldung erstellen und gegen den Vertrag prüfen (nichts verlässt die Box, was nicht darin steht)
    let koerper: string
    try {
      // (Zeitlimit auch hier: ein hängender Sammler darf die Meldungen nicht für immer anhalten)
      const geprueft = LeitstandPayloadSchema.safeParse(await mitZeitlimit(o.baueNachricht(), LEITSTAND_NACHRICHT_ZEITLIMIT_MS))
      if (!geprueft.success) {
        // Nur die Stellen nennen, nie die Werte
        const stellen = [...new Set(geprueft.error.issues.map((i) => i.path.join('.') || '(Wurzel)'))].slice(0, 5).join(', ')
        if (darfLoggen('vertrag')) log.error(`Leitstand: Meldung verletzt den Vertrag und wird nicht gesendet (${sauber(stellen)})`)
        return ergebnis({ ok: false, fehler: 'Meldung verletzt den Vertrag (Programmfehler)' })
      }
      koerper = JSON.stringify(geprueft.data)
    } catch {
      if (darfLoggen('erstellen')) log.error('Leitstand: Meldung konnte nicht erstellt werden')
      return ergebnis({ ok: false, fehler: 'Meldung konnte nicht erstellt werden' })
    }

    // 2. Senden
    const ac = new AbortController()
    anfragen.add(ac)
    let durchZeitlimit = false
    const timeout = setTimeout(() => { durchZeitlimit = true; ac.abort() }, zeitlimitMs)
    try {
      const res = await fetchFn(konfig.url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${konfig.token}`,
          'Content-Type':  'application/json',
          'Accept':        'application/json',
          'User-Agent':    kennung,
        },
        body:     koerper,
        signal:   ac.signal,
        // Eine Weiterleitung auf einen anderen Host würde das Token mitnehmen — nie folgen
        redirect: 'error',
      })

      if (res.status === 200) {
        const antwort = await leseBegrenzt(res, LEITSTAND_MAX_ANTWORT_BYTES)
        if (antwort.art !== 'ok') return ergebnis({ ok: false, status: 200, fehler: 'Antwort des Leitstands ist zu groß' })
        let json: unknown
        try { json = JSON.parse(antwort.text) } catch { json = null }
        const a = LeitstandAntwortSchema.safeParse(json)
        // Eine Antwort, die kein Leitstand-JSON ist (Anmeldeseite eines WLANs, Proxy), ist kein Erfolg
        if (!a.success) return ergebnis({ ok: false, status: 200, fehler: 'Antwort des Leitstands nicht lesbar' })
        const hinweise = (a.data.hinweise ?? []).slice(0, 20).map((h) => sauber(h).slice(0, 300)).filter(Boolean)
        if (!a.data.ok) return ergebnis({ ok: false, status: 200, hinweise, fehler: 'Leitstand hat die Meldung nicht angenommen (ok=false)' })
        if (typeof a.data.intervallSekunden === 'number' && Number.isFinite(a.data.intervallSekunden)) {
          intervallSek = Math.min(LEITSTAND_INTERVALL_MAX, Math.max(LEITSTAND_INTERVALL_MIN, Math.round(a.data.intervallSekunden)))
        }
        return ergebnis({ ok: true, status: 200, hinweise })
      }

      // Alles andere ist ein Fehlschlag. Den Rest der Antwort verwerfen — nur bei 400 lohnt der Grund.
      let grund = ''
      if (res.status === 400) {
        const antwort = await leseBegrenzt(res, LEITSTAND_MAX_ANTWORT_BYTES).catch(() => null)
        if (antwort && antwort.art === 'ok') {
          try {
            const j = JSON.parse(antwort.text) as { fehler?: unknown; message?: unknown; error?: unknown }
            const t = [j.fehler, j.message, j.error].find((x): x is string => typeof x === 'string')
            if (t) grund = sauber(t).slice(0, 120)
          } catch { /* kein JSON: kein Grund */ }
        }
      } else {
        await res.body?.cancel().catch(() => undefined)
      }
      let wartenSek: number | null = null
      const retry = Number(res.headers.get('retry-after'))
      if (Number.isFinite(retry) && retry > 0) wartenSek = Math.min(LEITSTAND_BACKOFF_MAX_SEKUNDEN, Math.ceil(retry))

      const text =
        res.status === 401 ? 'Anmeldung abgelehnt (401) — Token falsch oder Box im Leitstand deaktiviert'
        : res.status === 400 ? `Leitstand lehnt die Meldung ab (400)${grund ? `: ${grund}` : ''}`
        : res.status === 429 ? 'Zu viele Meldungen (429) — der Leitstand bremst diese Box'
        : res.status >= 500  ? `Fehler beim Leitstand (HTTP ${res.status})`
        : `Unerwartete Antwort des Leitstands (HTTP ${res.status})`
      return ergebnis({ ok: false, status: res.status, fehler: text, wartenSek })
    } catch (err) {
      if (!durchZeitlimit && ac.signal.aborted) return ergebnis({ ok: false, fehler: 'Abgebrochen', abgebrochen: true })
      const grenze = zeitlimitMs >= 1000 ? `${Math.round(zeitlimitMs / 1000)} s` : `${zeitlimitMs} ms`
      return ergebnis({ ok: false, fehler: beschreibeNetzfehler(err, grenze, durchZeitlimit) })
    } finally {
      clearTimeout(timeout)
      anfragen.delete(ac)
    }
  }

  /** Führt eine Meldung aus und führt den Zustand fort. Wirft nie. */
  async function meldeUndMerke(): Promise<SendeErgebnis> {
    let erg: SendeErgebnis
    try {
      erg = await sende()
    } catch {
      erg = { ok: false, status: null, dauerMs: 0, hinweise: [], fehler: 'Unerwarteter Fehler beim Senden', wartenSek: null }
    }
    if (erg.abgebrochen) return erg          // stop(): nichts fortführen, nichts loggen
    const warFehler = fehlschlaege > 0
    if (erg.ok) {
      fehlschlaege = 0
      letzteErfolg = jetzt()
      letzterFehler = null
      if (warFehler && darfLoggen('wieder-ok')) log.info('Leitstand-Meldung wieder erfolgreich')
      for (const h of erg.hinweise) {
        if (darfLoggen(`hinweis|${h}`, 3_600_000)) log.info(`Leitstand-Hinweis: ${h}`)
      }
    } else {
      fehlschlaege = Math.min(fehlschlaege + 1, 20)
      letzterFehler = sauber(erg.fehler ?? 'Unbekannter Fehler')
      if (darfLoggen(`fehler|${letzterFehler}`)) log.warn(`Leitstand-Meldung fehlgeschlagen: ${letzterFehler}`)
    }
    return erg
  }

  /** Wartezeit bis zum nächsten Versuch: Intervall, bei Fehlschlägen exponentiell bis 5 Minuten */
  function naechsteWartezeitMs(wartenSek: number | null): number {
    const jitter = 1 + 0.1 * zufall()          // nie schneller als eingestellt, höchstens 10 % später
    if (fehlschlaege === 0) return Math.round(intervallSek * 1000 * jitter)
    let sek = Math.min(LEITSTAND_BACKOFF_MAX_SEKUNDEN, intervallSek * 2 ** fehlschlaege)
    if (wartenSek !== null) sek = Math.max(sek, wartenSek)
    return Math.min(LEITSTAND_BACKOFF_MAX_SEKUNDEN * 1000, Math.round(sek * 1000 * jitter))
  }

  function plane(ms: number): void {
    if (!gestartet) return
    naechster = jetzt() + ms
    // (lauf() wirft nie — das .catch ist nur das Netz unter dem Netz: nie ein Unhandled Rejection)
    timer = setTimeout(() => { lauf().catch(() => undefined) }, ms)
    timer.unref?.()
  }

  async function lauf(): Promise<void> {
    timer = null
    naechster = null
    if (!gestartet) return
    let wartenSek: number | null = null
    try {
      wartenSek = (await meldeUndMerke()).wartenSek
    } catch {
      // meldeUndMerke() fängt schon alles ab; kommt dennoch etwas durch, reißt die Kette nicht ab
    }
    plane(naechsteWartezeitMs(wartenSek))
  }

  return {
    start() {
      if (o.konfig.zustand === 'ungueltig') {
        if (darfLoggen('konfig')) log.warn(`Leitstand-Heartbeat ist AUS: ${o.konfig.grund}`)
        return
      }
      if (!konfig || gestartet) return
      gestartet = true
      if (konfig.insecureHttp) log.warn('Leitstand-Heartbeat: LEITSTAND_INSECURE_HTTP ist aktiv — unverschlüsselt, NUR für lokale Tests')
      log.info(`Leitstand-Heartbeat aktiv: ${konfig.urlHost}, alle ${intervallSek} s`)
      plane(o.ersteVerzoegerungMs ?? Math.round(5_000 + zufall() * 10_000))
    },

    stop() {
      gestartet = false
      naechster = null
      if (timer) { clearTimeout(timer); timer = null }
      for (const ac of anfragen) ac.abort()
    },

    status() {
      const ungueltig = o.konfig.zustand === 'ungueltig' ? o.konfig : null
      return {
        aktiv:                       konfig !== null,
        urlHost:                     konfig ? konfig.urlHost : (ungueltig ? ungueltig.urlHost : null),
        intervallSekunden:           konfig ? intervallSek : null,
        letzteErfolgreicheMeldungAm: letzteErfolg !== null ? new Date(letzteErfolg).toISOString() : null,
        letzterFehler:               konfig ? letzterFehler : (ungueltig ? ungueltig.grund : null),
        naechsterVersuchAm:          naechster !== null ? new Date(naechster).toISOString() : null,
      }
    },

    sendeTest() {
      if (!konfig) return Promise.resolve(null)
      // Ein zweiter Klick während der laufenden Testmeldung bekommt dasselbe Ergebnis
      laufenderTest ??= meldeUndMerke()
        .then((e): LeitstandTestErgebnis => ({ ok: e.ok, status: e.status, dauerMs: e.dauerMs, hinweise: e.hinweise, fehler: e.fehler }))
        .finally(() => { laufenderTest = null })
      return laufenderTest
    },
  }
}

// ---------------------------------------------------------------------------
// Verdrahtung mit der Kassa (Datenbank, Quellen, Payload-Bauer)
// ---------------------------------------------------------------------------

const require_ = createRequire(import.meta.url)
const { version: KASSA_VERSION } = require_('../../package.json') as { version: string }

export interface LeitstandHeartbeatAbhaengigkeiten {
  config: LeitstandUmgebung & {
    LEITSTAND_HOSTNAME?:        string | undefined
    LEITSTAND_OS?:              string | undefined
    DB_BACKUP_MAX_AGE_STUNDEN:  number
    DEP_BACKUP_MAX_AGE_STUNDEN: number
  }
  db:          Db
  dbBackupDir: string
  log:         LeitstandLogger
  statfsFn?:   StatfsFn | undefined
  /** Neueste bekannte Version (Standard: keine Angabe) */
  holeVerfuegbareVersion?: (() => string | null) | undefined
  /** Nur für Tests: Sender-Einstellungen und Quellen überschreiben */
  test?: Partial<Pick<LeitstandSenderOptionen, 'fetchFn' | 'jetzt' | 'zufall' | 'zeitlimitMs' | 'ersteVerzoegerungMs'>>
    & { quellen?: Partial<QuellenOptionen> | undefined }
}

export function erstelleLeitstandHeartbeat(d: LeitstandHeartbeatAbhaengigkeiten): LeitstandHeartbeat {
  // Verlauf (seit wann ist ein Drucker offline, seit wann besteht eine Störung): bleibt im Speicher
  let verlauf = leererVerlauf()

  const baueNachricht = async (): Promise<LeitstandPayload> => {
    const roh = await sammleRohdaten({
      db:                  d.db,
      version:             KASSA_VERSION,
      dbBackupDir:         d.dbBackupDir,
      dbBackupMaxStunden:  d.config.DB_BACKUP_MAX_AGE_STUNDEN,
      depBackupMaxStunden: d.config.DEP_BACKUP_MAX_AGE_STUNDEN,
      hostname:            d.config.LEITSTAND_HOSTNAME,
      os:                  d.config.LEITSTAND_OS,
      statfsFn:            d.statfsFn,
      holeVerfuegbareVersion: d.holeVerfuegbareVersion,
      ...d.test?.quellen,
    })
    const ergebnis = baueHeartbeat(roh, verlauf)
    verlauf = ergebnis.verlauf
    return ergebnis.payload
  }

  return erstelleLeitstandSender({
    konfig:  leseLeitstandKonfig(d.config),
    baueNachricht,
    log:     d.log,
    version: KASSA_VERSION,
    ...(d.test?.fetchFn !== undefined && { fetchFn: d.test.fetchFn }),
    ...(d.test?.jetzt !== undefined && { jetzt: d.test.jetzt }),
    ...(d.test?.zufall !== undefined && { zufall: d.test.zufall }),
    ...(d.test?.zeitlimitMs !== undefined && { zeitlimitMs: d.test.zeitlimitMs }),
    ...(d.test?.ersteVerzoegerungMs !== undefined && { ersteVerzoegerungMs: d.test.ersteVerzoegerungMs }),
  })
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Status-Meldung dieser Box an den Leitstand (aus, solange nichts konfiguriert ist) */
    leitstand: LeitstandHeartbeat
  }
}
