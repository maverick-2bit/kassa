/**
 * Leitstand-Heartbeat — Payload-Bauer (REINE Funktion, kein I/O).
 *
 * Aus den Rohdaten, die `leitstand-heartbeat.quellen.ts` gesammelt hat, entsteht die Meldung
 * nach dem Vertrag `schema: 1` (@kassa/shared → schemas/leitstand.ts). Was die Quellen nicht
 * verlässlich wissen (`null`/fehlend), fehlt in der Meldung — es wird nie geraten.
 *
 * Datenschutz (Grundsatz des Vertrags): die Rohdaten enthalten ohnehin nur technische Zustände,
 * Zeitstempel und die Bezeichnungen aus der Kassa; IP-Adressen der Geräte kommen nur als
 * Schlüssel vor (Verlauf je Drucker) und werden nie ausgegeben. Jeder Text, der von einem
 * Menschen vergeben wurde (Firma, Kasse, Drucker, Rechnername), läuft durch `bereinige`: das
 * entfernt IP-/MAC-Adressen, Steuerzeichen und kürzt auf 200 Zeichen. Das Ergebnis prüft der
 * Dienst außerdem gegen die Allowlist (`LeitstandPayloadSchema`, jedes Objekt `.strict()`),
 * bevor etwas gesendet wird.
 *
 * Zustand zwischen zwei Meldungen (seit wann ist ein Drucker offline, seit wann besteht eine
 * Störung) steckt im `Verlauf`; die Funktion verändert ihn nicht, sondern liefert den neuen.
 */

import {
  LEITSTAND_MAX_EINTRAEGE,
  LEITSTAND_MAX_TEXT,
  LEITSTAND_SCHEMA_VERSION,
  istNeuereVersion,
  type LeitstandFehler,
  type LeitstandOs,
  type LeitstandPayload,
  type LeitstandSchwere,
} from '@kassa/shared'

// ---------------------------------------------------------------------------
// Schwellen
// ---------------------------------------------------------------------------

/** Ein Drucker gilt erst nach so langer Unerreichbarkeit als Störung (kurze Aussetzer sind normal). */
export const DRUCKER_OFFLINE_NACH_MS = 5 * 60_000
/** Eine Keep-Alive-Beobachtung, die älter ist, gilt als unbekannt (Cron steht, Keep-Alive aus …). */
export const DRUCKER_BEOBACHTUNG_MAX_ALTER_MS = 20 * 60_000
/** Zeitfenster für „fehlgeschlagene Bonierungen". */
export const BONIERFEHLER_FENSTER_MS = 15 * 60_000
/** So lange gilt der letzte Verbindungsversuch zum Kartenterminal als Aussage über seinen Zustand. */
export const ZAHLTERMINAL_GEDAECHTNIS_MS = 24 * 3_600_000
/** Ab so vielen Tagen vor dem Ablauf warnt die Meldung vor dem SEE-Zertifikat. */
export const ZERTIFIKAT_WARNUNG_TAGE = 30
/** Off-Site-Sicherung: gleiche Grenze wie der Healthcheck des Backup-Containers (BACKUP_MAX_AGE_STUNDEN). */
export const OFFSITE_MAX_STUNDEN = 26

const TAG_MS = 24 * 3_600_000

// ---------------------------------------------------------------------------
// Rohdaten (Eingabe) — `null` = nicht verlässlich ermittelbar
// ---------------------------------------------------------------------------

export interface RohKasse {
  mandantId:   string
  firmenname:  string
  /** RKSV-Kassen-ID, z. B. „KASSE-01" */
  kassenId:    string
  bezeichnung: string | null
  /** null = noch kein Beleg; undefined = nicht ermittelbar (Feld fehlt in der Meldung) */
  letzterBelegAm?: Date | null | undefined
  seeAusgefallenSeit: Date | null
  seeGueltigBis:      Date
  foRegistriert:      boolean
  /** Terminal eingerichtet und aktiv (nur der Zustand — die Adresse des Geräts gehört nicht hierher) */
  zvtKonfiguriert:    boolean
  /** Ergebnis des letzten Verbindungsversuchs zum Terminal (bei einer Kartenzahlung); null = noch keiner */
  zvtVerbindung:      { ok: boolean; am: Date } | null
}

export interface RohSicherung {
  zustand:      'ok' | 'veraltet' | 'fehlt'
  alterStunden: number | null
  /** Zeitpunkt der letzten erfolgreichen Sicherung */
  letzteAm:     Date | null
  /** Grenze in Stunden, ab der die Sicherung als veraltet gilt */
  maxStunden:   number
}

export interface RohOffsite {
  aktiv:        boolean
  alterStunden: number | null
  letzteAm:     Date | null
}

/** Ergebnis des letzten Keep-Alive-Pings eines Druckers (aus dem Cache des Drucker-Keep-Alive). */
export interface RohDrucker {
  mandantId:  string
  firmenname: string
  name:       string
  /** `ip:port` — NUR als Schlüssel für den Verlauf, wird nie ausgegeben */
  schluessel: string
  ok:         boolean
  geprueftAm: Date
}

export interface RohBonierfehler {
  /** Bonierungen der letzten 15 Minuten, bei denen mindestens ein Ziel den Bon nicht bekam */
  anzahl:    number
  /** Beginn der ältesten dieser Fehlschläge */
  seit:      Date
  /** true: nur Zweitdrucker (Kopie) betroffen — weniger dringend */
  nurBackup: boolean
}

export interface RohSpeicher {
  ramFreiMb:          number | null
  /** null = im Container nicht sicher ermittelbar (z. B. Docker Desktop: virtuelle Platte) */
  plattenFreiProzent: number | null
  plattenZustand:     'ok' | 'knapp' | 'kritisch' | null
}

export interface RohDaten {
  jetzt: Date
  box: {
    version:          string
    hostname:         string | null
    os:               LeitstandOs | null
    laufzeitSekunden: number | null
  }
  db: { ok: boolean; latenzMs: number | null }
  /** null = nicht ermittelbar (z. B. Datenbank nicht erreichbar) */
  kassen:            RohKasse[] | null
  mandantenAnzahl:   number | null
  sicherungen: {
    db:      RohSicherung | null
    dep:     RohSicherung | null
    offsite: RohOffsite | null
  }
  /** null = keine Daten (Keep-Alive aus oder noch kein Lauf) */
  drucker:           RohDrucker[] | null
  bonierfehler:      RohBonierfehler | null
  update: { verfuegbareVersion: string | null; updaterLaeuft: boolean | null }
  fernwartung:       { anbieter: string; id: string } | null
  speicher:          RohSpeicher
}

// ---------------------------------------------------------------------------
// Verlauf (Zustand zwischen zwei Meldungen)
// ---------------------------------------------------------------------------

export interface DruckerVerlaufEintrag {
  /** Letzter Zeitpunkt, an dem der Drucker erreichbar war (null = seit Beobachtungsbeginn nie) */
  zuletztOkAm: Date | null
  /** Beginn der laufenden Unerreichbarkeit (null = derzeit erreichbar) */
  offlineSeit: Date | null
}

export interface Verlauf {
  /** Schlüssel: `${mandantId}|${ip:port}` */
  drucker:    Map<string, DruckerVerlaufEintrag>
  /** Störungen ohne bekannten Beginn: Schlüssel → erstmals gesehen */
  stoerungen: Map<string, Date>
}

export function leererVerlauf(): Verlauf {
  return { drucker: new Map(), stoerungen: new Map() }
}

// ---------------------------------------------------------------------------
// Texte bereinigen
// ---------------------------------------------------------------------------

const IPV4     = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const MAC      = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi
const IPV6_VOLL = /\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b/gi
const IPV6_KURZ = /(?<![0-9a-z:])(?:[0-9a-f]{1,4}:){0,6}(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?(?![0-9a-z:])/gi
/** Steuerzeichen, Zeilen-/Absatztrenner und unsichtbare Formatzeichen (Zero-Width, Bidi) */
const STEUERZEICHEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu

/**
 * Macht aus einem von Menschen vergebenen Text einen für die Meldung tauglichen:
 * Steuerzeichen und Zeilenumbrüche → Leerzeichen, IP-/MAC-Adressen entfernt (Platzhalter „…"),
 * Mehrfach-Leerzeichen zusammengezogen, auf `max` Zeichen gekürzt. Bleibt nichts Lesbares
 * übrig, kommt `undefined` zurück (Feld wird weggelassen).
 */
export function bereinige(roh: string | null | undefined, max: number = LEITSTAND_MAX_TEXT): string | undefined {
  if (roh === null || roh === undefined) return undefined
  let t = String(roh).normalize('NFC')
  t = t.replace(STEUERZEICHEN, ' ')
  t = t.replace(IPV4, '…').replace(MAC, '…').replace(IPV6_VOLL, '…').replace(IPV6_KURZ, '…')
  t = t.replace(/\s+/g, ' ').trim()
  if (t.length > max) t = t.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
  // Nichts Lesbares übrig (nur Platzhalter/Satzzeichen)?
  if (!/[\p{L}\p{N}]/u.test(t)) return undefined
  return t
}

/** Kurzform für Stellen, an denen ein Text sicher vorhanden sein muss. */
function sicher(roh: string | null | undefined, ersatz: string, max: number = LEITSTAND_MAX_TEXT): string {
  return bereinige(roh, max) ?? ersatz
}

// ---------------------------------------------------------------------------
// Kleine Helfer
// ---------------------------------------------------------------------------

const iso = (d: Date): string => d.toISOString()

const rundeEine = (n: number): number => Math.round(n * 10) / 10

/** Gültiges Date (NaN-Datum → null), damit toISOString nie wirft. */
function zeit(d: Date | null | undefined): Date | null {
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null
}

const SCHWERE_RANG: Record<LeitstandSchwere, number> = { fehler: 0, warnung: 1, info: 2 }

interface Stoerung {
  /** Eindeutiger Schlüssel (nur intern; für den Verlauf) */
  schluessel: string
  code:       string
  schwere:    LeitstandSchwere
  text:       string
  /** Beginn, wenn die Quelle ihn kennt; sonst null (dann: erstmals gesehen) */
  seit:       Date | null
}

// ---------------------------------------------------------------------------
// Drucker-Verlauf
// ---------------------------------------------------------------------------

/**
 * Führt den Verlauf der Drucker mit den neuen Beobachtungen fort.
 * Nur Beobachtungen, die frisch genug sind, zählen; Drucker, die nicht mehr beobachtet werden,
 * fallen aus dem Verlauf.
 */
export function aktualisiereDruckerVerlauf(
  vorher:        Map<string, DruckerVerlaufEintrag>,
  beobachtungen: readonly RohDrucker[],
  jetzt:         Date,
): Map<string, DruckerVerlaufEintrag> {
  const neu = new Map<string, DruckerVerlaufEintrag>()
  for (const b of beobachtungen) {
    const geprueft = zeit(b.geprueftAm)
    if (!geprueft || jetzt.getTime() - geprueft.getTime() > DRUCKER_BEOBACHTUNG_MAX_ALTER_MS) continue
    const schluessel = druckerSchluessel(b)
    const alt = vorher.get(schluessel)
    neu.set(schluessel, b.ok
      ? { zuletztOkAm: geprueft, offlineSeit: null }
      : { zuletztOkAm: alt?.zuletztOkAm ?? null, offlineSeit: alt?.offlineSeit ?? geprueft })
  }
  return neu
}

export function druckerSchluessel(b: Pick<RohDrucker, 'mandantId' | 'schluessel'>): string {
  return `${b.mandantId}|${b.schluessel}`
}

// ---------------------------------------------------------------------------
// Der Bauer
// ---------------------------------------------------------------------------

export interface HeartbeatErgebnis {
  payload: LeitstandPayload
  verlauf: Verlauf
}

/**
 * Baut die Meldung `schema: 1` aus den Rohdaten und führt den Verlauf fort.
 * Rein: verändert weder `roh` noch `vorher`.
 */
export function baueHeartbeat(roh: RohDaten, vorher: Verlauf = leererVerlauf()): HeartbeatErgebnis {
  const jetzt = roh.jetzt
  const stoerungen: Stoerung[] = []
  const merke = (s: Stoerung): void => { stoerungen.push(s) }

  // ── Box ────────────────────────────────────────────────────────────────────
  const box: LeitstandPayload['box'] = { version: sicher(roh.box.version, 'unbekannt', 40) }
  const hostname = bereinige(roh.box.hostname, 63)
  if (hostname) box.hostname = hostname
  if (roh.box.os) box.os = roh.box.os
  if (roh.box.laufzeitSekunden !== null && Number.isFinite(roh.box.laufzeitSekunden) && roh.box.laufzeitSekunden >= 0) {
    box.laufzeitSekunden = Math.floor(roh.box.laufzeitSekunden)
  }

  const payload: LeitstandPayload = {
    schema:     LEITSTAND_SCHEMA_VERSION,
    gesendetAm: iso(jetzt),
    box,
  }

  // ── Datenbank ──────────────────────────────────────────────────────────────
  payload.db = { ok: roh.db.ok }
  if (roh.db.ok && roh.db.latenzMs !== null && Number.isFinite(roh.db.latenzMs) && roh.db.latenzMs >= 0) {
    payload.db.latenzMs = Math.round(roh.db.latenzMs)
  }
  if (!roh.db.ok) {
    merke({ schluessel: 'db.nicht-erreichbar', code: 'db.nicht-erreichbar', schwere: 'fehler', text: 'Datenbank nicht erreichbar', seit: null })
  }

  // ── Kassen ─────────────────────────────────────────────────────────────────
  const kassenMitBezug = roh.kassen === null ? null : [...roh.kassen]
    .sort((a, b) => a.firmenname.localeCompare(b.firmenname, 'de') || a.kassenId.localeCompare(b.kassenId, 'de'))
    .slice(0, LEITSTAND_MAX_EINTRAEGE)

  if (kassenMitBezug) {
    payload.kassen = kassenMitBezug.map((k) => {
      const eintrag: NonNullable<LeitstandPayload['kassen']>[number] = {
        kassenId: sicher(k.kassenId, 'unbekannt', 40),
      }
      const bezeichnung = bereinige(k.bezeichnung)
      if (bezeichnung) eintrag.bezeichnung = bezeichnung
      const firmenname = bereinige(k.firmenname)
      if (firmenname) eintrag.firmenname = firmenname
      if (k.letzterBelegAm !== undefined) {
        const am = zeit(k.letzterBelegAm)
        eintrag.letzterBelegAm = am ? iso(am) : null
      }
      const gueltigBis = zeit(k.seeGueltigBis)
      const abgelaufen = gueltigBis !== null && gueltigBis.getTime() <= jetzt.getTime()
      eintrag.signatur = {
        seeOk:                   k.seeAusgefallenSeit === null && !abgelaufen,
        finanzOnlineRegistriert: k.foRegistriert,
      }
      return eintrag
    })

    const mehrereKassen = kassenMitBezug.length > 1
    for (const k of kassenMitBezug) {
      const wer = mehrereKassen ? ` (Kasse ${sicher(k.kassenId, '?', 40)})` : ''
      const ausgefallen = zeit(k.seeAusgefallenSeit)
      if (ausgefallen) {
        merke({ schluessel: `signatur.ausgefallen|${k.mandantId}|${k.kassenId}`, code: 'signatur.ausgefallen', schwere: 'fehler',
          text: `Signatureinheit ausgefallen${wer}`, seit: ausgefallen })
      }
      const gueltigBis = zeit(k.seeGueltigBis)
      if (gueltigBis) {
        if (gueltigBis.getTime() <= jetzt.getTime()) {
          merke({ schluessel: `signatur.zertifikat-abgelaufen|${k.mandantId}|${k.kassenId}`, code: 'signatur.zertifikat-abgelaufen', schwere: 'fehler',
            text: `SEE-Zertifikat abgelaufen${wer}`, seit: gueltigBis })
        } else if (gueltigBis.getTime() - jetzt.getTime() <= ZERTIFIKAT_WARNUNG_TAGE * TAG_MS) {
          merke({ schluessel: `signatur.zertifikat-laeuft-ab|${k.mandantId}|${k.kassenId}`, code: 'signatur.zertifikat-laeuft-ab', schwere: 'warnung',
            text: `SEE-Zertifikat läuft bald ab (gültig bis ${gueltigBis.toISOString().slice(0, 10)})${wer}`,
            seit: new Date(gueltigBis.getTime() - ZERTIFIKAT_WARNUNG_TAGE * TAG_MS) })
        }
      }
    }
  }

  // ── Sicherungen ────────────────────────────────────────────────────────────
  const sicherungen: NonNullable<LeitstandPayload['sicherungen']> = {}
  if (roh.sicherungen.db && roh.sicherungen.db.alterStunden !== null) sicherungen.dbAlterStunden = rundeEine(roh.sicherungen.db.alterStunden)
  if (roh.sicherungen.dep && roh.sicherungen.dep.alterStunden !== null) sicherungen.depAlterStunden = rundeEine(roh.sicherungen.dep.alterStunden)
  if (roh.sicherungen.offsite) {
    sicherungen.offsiteAktiv = roh.sicherungen.offsite.aktiv
    if (roh.sicherungen.offsite.aktiv && roh.sicherungen.offsite.alterStunden !== null) {
      sicherungen.offsiteAlterStunden = rundeEine(roh.sicherungen.offsite.alterStunden)
    }
  }
  if (Object.keys(sicherungen).length > 0) payload.sicherungen = sicherungen

  const veraltet = (s: RohSicherung | null, name: string, schwere: LeitstandSchwere, schluessel: string): void => {
    if (!s || s.zustand !== 'veraltet') return
    const letzte = zeit(s.letzteAm)
    merke({
      schluessel, code: 'sicherung.veraltet', schwere, text: `${name} ist veraltet`,
      // „veraltet seit" = Zeitpunkt der letzten Sicherung + Grenze (ändert sich von Meldung zu Meldung nicht)
      seit: letzte ? new Date(letzte.getTime() + s.maxStunden * 3_600_000) : null,
    })
  }
  veraltet(roh.sicherungen.db,  'DB-Sicherung', 'fehler', 'sicherung.veraltet|db')
  veraltet(roh.sicherungen.dep, 'DEP-Archiv',   'fehler', 'sicherung.veraltet|dep')
  const off = roh.sicherungen.offsite
  if (off && off.aktiv && off.alterStunden !== null && off.alterStunden > OFFSITE_MAX_STUNDEN) {
    const letzte = zeit(off.letzteAm)
    merke({ schluessel: 'sicherung.veraltet|offsite', code: 'sicherung.veraltet', schwere: 'warnung', text: 'Off-Site-Sicherung ist veraltet',
      seit: letzte ? new Date(letzte.getTime() + OFFSITE_MAX_STUNDEN * 3_600_000) : null })
  }

  // ── Drucker ────────────────────────────────────────────────────────────────
  const druckerVerlauf = aktualisiereDruckerVerlauf(vorher.drucker, roh.drucker ?? [], jetzt)
  if (roh.drucker !== null) {
    const frische = roh.drucker.filter((b) => druckerVerlauf.has(druckerSchluessel(b)))
    const mehrereMandanten = (roh.mandantenAnzahl ?? 1) > 1
    const benannt = frische.map((b) => {
      const basis = sicher(b.name, 'Drucker', mehrereMandanten ? 120 : LEITSTAND_MAX_TEXT)
      const name = mehrereMandanten ? `${basis} (${sicher(b.firmenname, '?', 70)})` : basis
      return { b, name: sicher(name, 'Drucker'), v: druckerVerlauf.get(druckerSchluessel(b))! }
    }).sort((x, y) => x.name.localeCompare(y.name, 'de')).slice(0, LEITSTAND_MAX_EINTRAEGE)

    if (benannt.length > 0) {
      payload.drucker = benannt.map(({ b, name, v }) => ({
        name,
        ok:          b.ok,
        zuletztOkAm: v.zuletztOkAm ? iso(v.zuletztOkAm) : null,
      }))
    }
    for (const { b, name, v } of benannt) {
      if (b.ok || !v.offlineSeit) continue
      if (jetzt.getTime() - v.offlineSeit.getTime() < DRUCKER_OFFLINE_NACH_MS) continue
      merke({ schluessel: `drucker.offline|${druckerSchluessel(b)}`, code: 'drucker.offline', schwere: 'warnung',
        text: sicher(`${name} nicht erreichbar`, 'Drucker nicht erreichbar'), seit: v.offlineSeit })
    }
  }

  // ── Zahlterminal ───────────────────────────────────────────────────────────
  if (roh.kassen !== null) {
    const mitTerminal = roh.kassen.filter((k) => k.zvtKonfiguriert)
    const terminal: NonNullable<LeitstandPayload['zahlterminal']> = { konfiguriert: mitTerminal.length > 0 }
    let gescheitert = false
    let geklappt    = false
    for (const k of mitTerminal) {
      const v = k.zvtVerbindung
      const am = v ? zeit(v.am) : null
      if (!v || !am || jetzt.getTime() - am.getTime() > ZAHLTERMINAL_GEDAECHTNIS_MS) continue
      if (v.ok) { geklappt = true; continue }
      gescheitert = true
      const wer = mitTerminal.length > 1 ? ` (Kasse ${sicher(k.kassenId, '?', 40)})` : ''
      merke({ schluessel: `zahlterminal.nicht-erreichbar|${k.mandantId}|${k.kassenId}`, code: 'zahlterminal.nicht-erreichbar', schwere: 'warnung',
        text: `Zahlterminal nicht erreichbar${wer}`, seit: am })
    }
    if (gescheitert) terminal.erreichbar = false
    else if (geklappt) terminal.erreichbar = true
    payload.zahlterminal = terminal
  }

  // ── Bonierung ──────────────────────────────────────────────────────────────
  if (roh.bonierfehler && roh.bonierfehler.anzahl > 0) {
    const n = Math.floor(roh.bonierfehler.anzahl)
    merke({
      schluessel: 'bonierung.fehlgeschlagen', code: 'bonierung.fehlgeschlagen',
      schwere: roh.bonierfehler.nurBackup ? 'warnung' : 'fehler',
      text: `${n} ${n === 1 ? 'Bonierung' : 'Bonierungen'} in den letzten 15 Minuten fehlgeschlagen`,
      seit: zeit(roh.bonierfehler.seit),
    })
  }

  // ── Update ─────────────────────────────────────────────────────────────────
  const update: NonNullable<LeitstandPayload['update']> = {}
  // Nur eine NEUERE Version zählt als „verfügbar" — gleich oder älter bleibt unerwähnt
  const verfuegbar = bereinige(roh.update.verfuegbareVersion, 40)
  if (verfuegbar && istNeuereVersion(verfuegbar, roh.box.version)) update.verfuegbareVersion = verfuegbar
  if (roh.update.updaterLaeuft !== null) update.updaterLaeuft = roh.update.updaterLaeuft
  if (Object.keys(update).length > 0) payload.update = update

  // ── Fernwartung ────────────────────────────────────────────────────────────
  if (roh.fernwartung && /^\d{6,12}$/.test(roh.fernwartung.id)) {
    payload.fernwartung = { anbieter: sicher(roh.fernwartung.anbieter, 'teamviewer', 40), id: roh.fernwartung.id }
  }

  // ── Speicher ───────────────────────────────────────────────────────────────
  const speicher: NonNullable<LeitstandPayload['speicher']> = {}
  if (roh.speicher.ramFreiMb !== null && Number.isFinite(roh.speicher.ramFreiMb) && roh.speicher.ramFreiMb >= 0) {
    speicher.ramFreiMb = Math.round(roh.speicher.ramFreiMb)
  }
  if (roh.speicher.plattenFreiProzent !== null && Number.isFinite(roh.speicher.plattenFreiProzent)) {
    speicher.plattenFreiProzent = rundeEine(Math.min(100, Math.max(0, roh.speicher.plattenFreiProzent)))
    if (roh.speicher.plattenZustand === 'kritisch') {
      merke({ schluessel: 'speicher.kritisch', code: 'speicher.kritisch', schwere: 'fehler', text: 'Freier Speicherplatz ist kritisch knapp', seit: null })
    } else if (roh.speicher.plattenZustand === 'knapp') {
      merke({ schluessel: 'speicher.knapp', code: 'speicher.knapp', schwere: 'warnung', text: 'Freier Speicherplatz wird knapp', seit: null })
    }
  }
  if (Object.keys(speicher).length > 0) payload.speicher = speicher

  // ── Störungen: Beginn ergänzen, sortieren, begrenzen ───────────────────────
  const neueStoerungen = new Map<string, Date>()
  const fehler: LeitstandFehler[] = stoerungen
    .map((s) => {
      let seit = s.seit
      if (!seit) {
        seit = vorher.stoerungen.get(s.schluessel) ?? jetzt
        neueStoerungen.set(s.schluessel, seit)
      }
      return { s, seit }
    })
    .sort((a, b) =>
      SCHWERE_RANG[a.s.schwere] - SCHWERE_RANG[b.s.schwere]
      || a.s.code.localeCompare(b.s.code)
      || a.s.text.localeCompare(b.s.text, 'de'))
    .slice(0, LEITSTAND_MAX_EINTRAEGE)
    .map(({ s, seit }) => ({ code: s.code, schwere: s.schwere, text: sicher(s.text, s.code), seit: iso(seit) }))
  if (fehler.length > 0) payload.fehler = fehler

  return { payload, verlauf: { drucker: druckerVerlauf, stoerungen: neueStoerungen } }
}
