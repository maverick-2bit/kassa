/**
 * Beleg-Service: RKSV-konforme Erstellung aller Belegtypen.
 *
 * Architektur:
 *   - `signiereImTx()` ist der gemeinsame Inner-Loop:
 *     Kasse FOR UPDATE → SEE entschlüsseln → signieren → persistieren → Kasse updaten
 *   - Pro Belegtyp gibt es eine Public-API-Funktion, die die Positionen aufbaut
 *     und dann signiereImTx() innerhalb einer Transaktion aufruft.
 */

import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import { Buffer } from 'node:buffer'
import {
  ATrustHsmEinheit,
  Umsatzzaehler,
  signiereBeleg,
  gesamtBetragCent,
  generiereAesSchluessel,
  qrCodeZuJwsCompact,
  erstelleDEP7Export,
  erstelleDEP131Export,
  dep7ZuJson,
  dep131ZuJson,
  FinanzOnlineClient,
  klassifiziereSeeFehler,
  formatBelegDatumUhrzeit,
  ATrustHsmError,
  KartenError,
  SignaturkartenEinheit,
  type ApduTransport,
  type FinanzOnlineCredentials,
  type BelegPosition,
  type BelegTyp,
  type DEP131BelegInput,
  type MwStSatz,
  type RawBeleg,
  type SEEConfig,
  type SignedBeleg,
  type SignierungsKontext,
} from '@kassa/rksv'
import type {
  BarzahlungsbelegInput,
  BelegListeEintrag,
  BelegResponse,
  BelegSeite,
  JahresbelegInput,
  KundeSnapshot,
  MonatsbelegInput,
  NullbelegInput,
  StornobelegInput,
  StornoLagerPosition,
} from '@kassa/shared'
import { ArtikelPositionSchema, wienerZeitpunkt } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, belege, bonierLagerabzuege, kassen, kategorien, mandanten, modifikatoren, seriennummern } from '../db/schema.js'
import { bestandNachVerkauf } from './lagerbuchung.service.js'
import { erstelleKunde, ladeKundeSnapshot } from './kunde.service.js'
import { pruefeRabattFreigabe, type FreigabeKontext } from './freigabe.service.js'
import { logAudit } from './audit.service.js'
import { bestimmeBelegZeit } from './beleg-zeit.js'
import { dekrementiereBestandteile, ladeRezepte } from './bestandteil.service.js'
import { bewerteStornoLager, bucheStornoLagerZurueck } from './storno-lager.service.js'
import { decryptPrivateKey, encryptPrivateKey } from '../crypto/master-key.js'
import { istKarteGesperrt, istPinAblehnung, pinHinweis, schreibeKartenSperre, sperreKarteSofort } from './karten-sperre.js'

export interface BelegServiceDeps {
  db:               Db
  masterPassphrase: string
  /**
   * Optionaler FinanzOnline-Client (Stub im Dev/E2E via FO_STUB). Fehlt er,
   * wird für reale Meldungen ein Client passend zur Kassen-Umgebung erzeugt.
   */
  finanzOnlineClient?: FinanzOnlineClient
  /**
   * Hersteller-ID für den FinanzOnline-Login (Einstellung FON_HERSTELLER_ID): UID des Softwareherstellers.
   * Fehlt sie, verwendet der echte Client einen Platzhalter.
   */
  fonHerstellerId?: string
  /**
   * Weg zur Signaturkarte (see_typ 'atrust_chip'): die Kartenbrücke am Kassen-PC, in Tests der Simulator.
   * Fehlt er, kann keine Kasse mit der Signaturkarte signieren (die Fehlermeldung nennt den Grund).
   */
  kartenTransport?: ApduTransport
}

/**
 * FinanzOnline-Client einer Kasse: der eingespritzte (Stub in Dev/E2E, Mock im Test) — sonst ein echter für die
 * Umgebung der Kasse, mit der Hersteller-ID dieser Installation.
 */
export function erzeugeFinanzOnlineClient(
  deps:     Pick<BelegServiceDeps, 'finanzOnlineClient' | 'fonHerstellerId'>,
  umgebung: string,
): FinanzOnlineClient {
  return deps.finanzOnlineClient
    ?? new FinanzOnlineClient(umgebung === 'test' ? 'test' : 'produktion', { herstellerId: deps.fonHerstellerId })
}

export class BelegError extends Error {
  constructor(
    public readonly httpStatus: number,
    message: string,
    /** Maschinenlesbarer Grund, den die Oberfläche und die Hintergrundsonde auswerten können */
    public readonly code?: string,
  ) {
    super(message)
  }
}

/**
 * Ein Verkauf mit diesem Idempotenz-Schlüssel ist an dieser Kasse schon gebucht (die Kassa schickt
 * ihn ein zweites Mal: Antwort im WLAN verloren, Nachsenden aus der Offline-Warteschlange). Kein
 * Fehler für die Kassa — die Route antwortet mit dem vorhandenen Beleg, ohne Druck und Bonierung.
 */
export class BelegSchonGebucht extends Error {
  constructor(public readonly belegId: string) {
    super('Dieser Verkauf ist bereits gebucht')
  }
}

/** Idempotency-Key der Kassa samt Fingerabdruck des Verkaufs (SHA-256, ohne Freigabe-PIN) */
export interface Idempotenz {
  schluessel: string
  hash:       string
}

/**
 * Ist an dieser Kasse schon ein Verkauf mit diesem Schlüssel gebucht? Ja und derselbe Verkauf →
 * BelegSchonGebucht (Antwort: der vorhandene Beleg). Ja, aber mit anderem Inhalt → 422 — mit dem
 * alten Beleg als „Erfolg" zu antworten, könnte einen neuen Verkauf still verschlucken. Praktisch
 * heißt das fast immer: Die Antwort ging verloren und der Kassier hat danach z. B. die Zahlungsart
 * geändert. Die Meldung nennt darum den gebuchten Beleg und warnt vor dem Neu-Kassieren (sonst
 * entstünde ein zweiter Beleg für denselben Verkauf).
 */
async function pruefeIdempotenz(db: Db | Tx, kasseId: string, idem: Idempotenz): Promise<void> {
  const [row] = await db
    .select({ id: belege.id, hash: belege.idempotenzHash, belegNummer: belege.belegNummer })
    .from(belege)
    .where(and(eq(belege.kasseId, kasseId), eq(belege.idempotenzSchluessel, idem.schluessel)))
    .limit(1)
  if (!row) return
  if (row.hash !== idem.hash) {
    throw new BelegError(
      422,
      `Dieser Verkauf ist schon gebucht (Beleg Nr. ${row.belegNummer}), allerdings mit anderem Inhalt oder anderer Zahlung. ` +
        'Bitte NICHT neu kassieren — erst den Beleg in der Belegliste prüfen und ihn bei Bedarf dort stornieren.',
      'idempotenz-konflikt',
    )
  }
  throw new BelegSchonGebucht(row.id)
}

/** BelegError.code: Die Signatureinheit/das Schlüsselmaterial weist uns ab — Warten hilft nicht. */
export const SEE_ABGELEHNT = 'see-abgelehnt'

interface ZahlungAufteilung {
  barCent:      number
  karteCent:    number
  sonstigeCent: number
}

const NULL_ZAHLUNG: ZahlungAufteilung = { barCent: 0, karteCent: 0, sonstigeCent: 0 }

// ---------------------------------------------------------------------------
// Gemeinsamer Inner-Loop: Signierung + Persistierung in einer Transaktion
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

interface BelegDaten {
  positionen: BelegPosition[]
  zahlung:    ZahlungAufteilung
}

interface SigniereInput {
  kasseId:  string
  belegTyp: BelegTyp
  /**
   * Statisch (für Spezialbelege ohne Daten-Lookup) oder Callback (für Storno/Barzahlung).
   * mandantId = Mandant der gesperrten Kasse — Stammdaten-Lookups (Artikel,
   * Warengruppen, Seriennummern, Rezepte) MÜSSEN darauf eingeschränkt sein.
   */
  belegDaten: BelegDaten | ((tx: Tx, mandantId: string) => Promise<BelegDaten>)
  /** Wenn true: validiert Zahlungssumme == Belegtotal (Pflicht bei Barzahlung & Storno) */
  validatePayment: boolean
  /** Verweis auf Original-Beleg (nur für Stornobeleg) */
  verweisBelegId?: string
  /** Kunden-Zuordnung (optional, nur bei Barzahlungsbeleg) */
  kundeId?:       string | undefined
  kundeSnapshot?: KundeSnapshot | undefined
  /**
   * SEE-Wiederinbetriebnahme: erzwingt echte Signierung (ignoriert ein
   * gesetztes seeAusgefallenSeit) und setzt das Ausfall-Flag bei Erfolg zurück.
   * Schlägt die Signierung fehl, rollt die Transaktion zurück → Ausfall bleibt.
   */
  wiederherstellung?: boolean
  /**
   * Außerbetriebnahme: setzt in derselben Transaktion status='ausser_betrieb'
   * + ausserBetriebAm — der signierte Beleg (Schlussbeleg) ist damit garantiert
   * der letzte Beleg der Kasse (kein Zustand „Schlussbeleg da, aber noch aktiv").
   */
  ausserBetrieb?: boolean
  /** Läuft NACH dem Beleg-Insert in derselben Tx (z. B. Seriennummern als verkauft markieren). */
  nachPersist?: (tx: Tx, belegId: string, mandantId: string) => Promise<void>
  /**
   * Idempotenz des Verkaufs: Ist an der Kasse schon ein Beleg mit diesem Schlüssel gebucht, wirft
   * die Tx BelegSchonGebucht (bzw. 422 bei anderem Warenkorb), bevor Lager, Seriennummern oder
   * Signatur berührt werden.
   */
  idempotenz?: Idempotenz | undefined
}

/** mandanten.status nach der Übergabe an eine andere Kassa: keine neuen Belege mehr */
export const MANDANT_UEBERTRAGEN = 'uebertragen'

/**
 * Ein Fehler beim Signieren als Antwort an die Kassa. Fachfehler (HTTP 409) mit einer
 * Meldung für die Bedienung — nicht der Wortlaut der Gegenstelle (Antworttext von
 * A-Trust, Schlüssel-Fehlermeldungen), der steht im Audit-Log bzw. im Server-Log.
 * Bewusst KEIN 401: Die Oberfläche meldet bei 401 ab, A-Trusts 401 betrifft aber nur
 * ihre Zugangsdaten.
 */
function seeFehlerAlsBelegError(err: unknown, klasse: 'ausfall' | 'konfiguration', wiederherstellung: boolean): BelegError {
  if (klasse === 'ausfall') {
    // Nur beim Wiederherstellen erreichbar (beim Verkauf wird daraus ein Ausfall): Die Einheit liefert eine
    // Signatur, die nicht zum gespeicherten Zertifikat passt — Warten hilft nicht, Einheit und Zertifikat gehören nicht zusammen.
    return new BelegError(
      409,
      'Die Signaturerstellungseinheit liefert keine gültige Signatur (die Prüfung gegen das gespeicherte Zertifikat ' +
      'schlägt fehl): Einheit und Zertifikat der Kasse passen nicht zusammen. Die Kasse bleibt im Ausfallmodus.',
      SEE_ABGELEHNT,
    )
  }
  const ende = wiederherstellung ? 'Die Kasse bleibt im Ausfallmodus.' : 'Es wurde kein Beleg erstellt.'
  if (err instanceof KartenError) {
    const wo = '(Einstellungen → Kassen & Drucker → Signatureinheit)'
    const text: Record<string, string> = {
      pin_falsch:        `${err.message}. Die Kassa versucht es NICHT von selbst erneut — bitte die richtige PIN eintragen ${wo}.`,
      pin_gesperrt:      `${err.message}. Bitte A-Trust verständigen (neue Signaturkarte) und bis dahin den Ausfall melden.`,
      pin_fehlt:         `Für die Signaturkarte ist keine gültige PIN hinterlegt ${wo}.`,
      pin_unklar:        `${err.message}. Die Kassa versucht es NICHT von selbst erneut — bitte die PIN neu eintragen ${wo}.`,
      pin_bereits_abgelehnt: `Die Signaturkarte hat diese PIN schon abgelehnt — die Kassa versucht es nicht erneut. Bitte die richtige PIN eintragen ${wo}.`,
      bruecke_fehler:    `${err.message} — die Adresse der Kartenbrücke (KARTENBRUECKE_URL) prüfen.`,
      falsche_karte:     `${err.message}. Bitte die richtige Karte stecken.`,
      zugang_abgewiesen: `Die Kartenbrücke am Kassen-PC weist die Kassa ab (Schlüssel passt nicht) — die Brücke neu installieren.`,
    }
    return new BelegError(409, `${text[err.art] ?? err.message} ${ende}`, SEE_ABGELEHNT)
  }
  if (err instanceof ATrustHsmError && err.status !== undefined) {
    return new BelegError(
      409,
      `Die Signatureinheit (A-Trust) hat die Anfrage abgelehnt (HTTP ${err.status}): Benutzer, Passwort und Adresse ` +
      `prüfen (Einstellungen → Kassen & Drucker → Signatureinheit). ${ende}`,
      SEE_ABGELEHNT,
    )
  }
  return new BelegError(
    409,
    `Die Signaturerstellung ist nicht möglich — Schlüssel oder Zertifikat der Kasse sind unbrauchbar. ${ende} ` +
    'Bitte den Support verständigen.',
    SEE_ABGELEHNT,
  )
}

/**
 * Signiert und speichert einen Beleg in EINER Transaktion (`signiereImTxKern`). Audit-Einträge
 * zu Besonderheiten (SEE-Ausfall erkannt, Signatur abgelehnt, Uhr angeglichen) schreibt erst
 * dieser Mantel, NACH der Transaktion: Innerhalb der Transaktion hielte eine zweite Verbindung
 * aus dem Pool die Kasse gesperrt, während andere Aufrufer ihre Verbindungen schon im Warten auf
 * die Kassensperre belegen — bei vollem Pool ein Deadlock, ausgerechnet im Ausfall.
 */
async function signiereImTx(
  input: SigniereInput,
  deps:  BelegServiceDeps,
): Promise<{ signed: SignedBeleg; persisted: typeof belege.$inferSelect }> {
  const nachlauf: Array<() => Promise<void>> = []
  try {
    return await signiereImTxKern(input, deps, nachlauf)
  } finally {
    for (const schreibe of nachlauf) await schreibe()
  }
}

async function signiereImTxKern(
  input:   SigniereInput,
  deps:    BelegServiceDeps,
  nachlauf: Array<() => Promise<void>>,
): Promise<{ signed: SignedBeleg; persisted: typeof belege.$inferSelect }> {
  return deps.db.transaction(async (tx) => {
    // Kasse FOR UPDATE laden + validieren
    const kasseRows = await tx
      .select()
      .from(kassen)
      .where(eq(kassen.id, input.kasseId))
      .for('update')

    const kasse = kasseRows[0]
    if (!kasse)                    throw new BelegError(404, 'Kasse nicht gefunden')
    if (kasse.status !== 'aktiv')  throw new BelegError(409, `Kasse ist ${kasse.status}, keine neuen Belege möglich`)
    // Mandant wurde auf eine andere Kassa übertragen (Mandanten-Übergabe): hier darf die Signaturkette nicht weiterlaufen
    const [mandantStatus] = await tx.select({ status: mandanten.status }).from(mandanten).where(eq(mandanten.id, kasse.mandantId))
    if (mandantStatus?.status === MANDANT_UEBERTRAGEN) {
      throw new BelegError(409, 'Dieser Mandant wurde auf eine andere Kassa übertragen — hier sind keine Belege mehr möglich. (Einstellungen → System → Mandant übertragen → Sperre aufheben)')
    }
    // Derselbe Verkauf ein zweites Mal? Erst HIER (unter der Kassen-Sperre) ist die Prüfung
    // verlässlich: Eine gleichzeitige Zweitanfrage wartet auf die Sperre und sieht danach den
    // gebuchten Beleg. Die Vorab-Prüfung in erstelleBarzahlungsbeleg spart nur Arbeit.
    if (input.idempotenz) await pruefeIdempotenz(tx, kasse.id, input.idempotenz)
    // Hinweis: Eine NICHT bei FinanzOnline registrierte Kasse darf provisorisch
    // Belege ausstellen (Event-Einrichtung ohne FON-Daten). Die Belege werden
    // regulär signiert; die FON-Registrierung ist zeitnah nachzutragen. Das UI
    // weist per Warnbanner darauf hin (siehe fo-Status/„FON nachtragen").

    // Zertifikats-Ablauf prüfen
    if (kasse.seeGueltigBis <= new Date()) {
      const ablaufDatum = kasse.seeGueltigBis.toISOString().slice(0, 10)
      throw new BelegError(
        409,
        `SEE-Zertifikat ist abgelaufen (${ablaufDatum}). Die Kasse kann keine Belege mehr ausstellen. Bitte Kasse neu einrichten.`,
      )
    }

    // BelegDaten ggf. erst jetzt aufbauen (Artikel- oder Verweis-Lookup)
    const { positionen, zahlung } = typeof input.belegDaten === 'function'
      ? await input.belegDaten(tx, kasse.mandantId)
      : input.belegDaten

    // SEE wiederherstellen
    const privateKeyDER = decryptPrivateKey(kasse.seePrivateKeyEnc, deps.masterPassphrase)

    // Umsatzzähler-AES-Schlüssel: entschlüsseln — für Alt-Kassen (vor Migration
    // 0025) einmalig erzeugen und in derselben Tx persistieren.
    let aesSchluessel: Buffer
    if (kasse.aesSchluesselEnc) {
      aesSchluessel = decryptPrivateKey(kasse.aesSchluesselEnc, deps.masterPassphrase)
    } else {
      aesSchluessel = generiereAesSchluessel()
      await tx
        .update(kassen)
        .set({ aesSchluesselEnc: encryptPrivateKey(aesSchluessel, deps.masterPassphrase) })
        .where(eq(kassen.id, kasse.id))
    }

    const see: SEEConfig = {
      kassenId:      kasse.kassenId,
      zertifikatDER: Buffer.from(kasse.seeZertifikatDer, 'base64'),
      privateKeyDER,
      aesSchluessel,
      zdaId:         kasse.seeZdaId,
    }

    // Externe Signatureinheit (A-Trust HSM) — ist sie nicht erreichbar (Netz, Timeout,
    // HTTP 5xx), greift unten automatisch der SEE-Ausfallmodus; weist sie uns ab
    // (HTTP 4xx) oder ist die Konfiguration kaputt, bricht der Beleg mit einem Fehler ab.
    const einheit = kasse.seeTyp === 'atrust_hsm' && kasse.atrustBasisUrl && kasse.atrustBenutzer && kasse.atrustPasswortEnc
      ? new ATrustHsmEinheit({
          basisUrl: kasse.atrustBasisUrl,
          benutzer: kasse.atrustBenutzer,
          passwort: decryptPrivateKey(kasse.atrustPasswortEnc, deps.masterPassphrase).toString('utf8'),
        })
      : kasse.seeTyp === 'atrust_chip' && deps.kartenTransport && kasse.kartePinEnc && !kasse.kartePinGesperrt
          && !istKarteGesperrt(kasse.seeZertifikatDer)
        // Signaturkarte im Kartenleser (über die Kartenbrücke am PC): Karte gezogen, Leser oder Brücke weg →
        // Ausfallmodus; PIN falsch, andere Karte → Fehler, kein Beleg (und die PIN wird gesperrt, siehe unten).
        ? new SignaturkartenEinheit({
            transport:            deps.kartenTransport,
            pin:                  decryptPrivateKey(kasse.kartePinEnc, deps.masterPassphrase).toString('utf8'),
            erwartetesZertifikat: see.zertifikatDER,
          })
        : undefined

    // Signierungs-Kontext aus letztem DB-Zustand
    const umsatzzaehler = new Umsatzzaehler(kasse.umsatzzaehlerCent)
    const kontext: SignierungsKontext = {
      see,
      umsatzzaehler,
      ...(kasse.letzterBelegCode && { letzterBelegCode: kasse.letzterBelegCode }),
      ...(einheit && { einheit }),
    }

    // Zeitstempel: nie vor dem Vorbeleg (die Systemuhr kann springen)
    const vorbeleg = kasse.letzteBelegNummer > 0
      ? (await tx.select({ belegDatum: belege.belegDatum }).from(belege)
          .where(and(eq(belege.kasseId, kasse.id), eq(belege.belegNummer, kasse.letzteBelegNummer)))
          .limit(1))[0]
      : undefined
    const belegZeit = bestimmeBelegZeit(new Date(), vorbeleg?.belegDatum)
    if (!belegZeit.ok) {
      const minuten = Math.max(1, Math.round(belegZeit.rueckstandMs / 60_000))
      throw new BelegError(
        409,
        `Die Systemuhr der Kassa geht nach: Sie liegt ${minuten} Minute${minuten === 1 ? '' : 'n'} VOR dem letzten Beleg ` +
        `(${formatBelegDatumUhrzeit(belegZeit.letzterBelegDatum).replace('T', ' ')}). Belege dürfen nicht rückdatiert ` +
        `werden — es wurde kein Beleg erstellt. Bitte die Uhr des Kassen-PCs prüfen (Zeitsynchronisation).`,
      )
    }

    // Signieren
    const raw: RawBeleg = {
      kassenId:     kasse.kassenId,
      belegNummer:  kasse.letzteBelegNummer + 1,
      datumUhrzeit: belegZeit.zeit,
      belegTyp:     input.belegTyp,
      positionen,
    }
    // Signieren — mit SEE-Ausfallbehandlung:
    //  - Ausfall aktiv (Flag gesetzt): Beleg trägt den Ausfallmarker statt Signatur.
    //  - Wiederherstellung: erzwingt echte Signierung; scheitert sie, propagiert
    //    der Fehler und rollt die Transaktion zurück (Ausfall bleibt bestehen).
    //  - Normalfall: ist die Einheit nicht erreichbar oder liefert sie Unbrauchbares
    //    (siehe klassifiziereSeeFehler), wird automatisch in den Ausfallmodus gewechselt
    //    (Beleg mit Marker, Zähler zurückgesetzt). Weist sie uns ab (HTTP 4xx) oder ist
    //    die Konfiguration kaputt, bricht der Beleg ab — nichts wird gespeichert.
    const ausfallAktiv = kasse.seeAusgefallenSeit != null && !input.wiederherstellung
    let signed: SignedBeleg
    let ausfallNeuErkannt = false
    let ausfallGrund = ''

    if (ausfallAktiv) {
      signed = await signiereBeleg(raw, kontext, { ausfallModus: true })
    } else {
      if (kasse.seeTyp === 'atrust_hsm' && !einheit) {
        throw new BelegError(
          409,
          'Die Signatureinheit (A-Trust) ist nicht vollständig eingerichtet: Adresse, Benutzer oder Passwort fehlen. ' +
          'Es wurde kein Beleg erstellt. (Einstellungen → Kassen & Drucker → Signatureinheit)',
          SEE_ABGELEHNT,
        )
      }
      if (kasse.seeTyp === 'atrust_chip' && !einheit) {
        throw new BelegError(
          409,
          !deps.kartenTransport
            ? 'Die Signaturkarte ist an diesem Kassa-Server nicht verfügbar: Die Kartenbrücke ist nicht eingerichtet ' +
              '(KARTENBRUECKE_SCHLUESSEL fehlt). Es wurde kein Beleg erstellt.'
            : kasse.kartePinGesperrt || istKarteGesperrt(kasse.seeZertifikatDer)
              ? `Die Signaturkarte hat die PIN abgelehnt${kasse.kartePinHinweis ? ` (${kasse.kartePinHinweis})` : ''}. Die Kassa ` +
                'versucht es nicht von selbst erneut — bitte die richtige PIN eintragen (Einstellungen → Kassen & Drucker → ' +
                'Signatureinheit). Es wurde kein Beleg erstellt.'
              : 'Für die Signaturkarte ist keine PIN hinterlegt (Einstellungen → Kassen & Drucker → Signatureinheit). ' +
                'Es wurde kein Beleg erstellt.',
          SEE_ABGELEHNT,
        )
      }
      try {
        signed = await signiereBeleg(raw, kontext)
      } catch (signErr) {
        const klasse = klassifiziereSeeFehler(signErr)
        // Der Wortlaut der Gegenstelle geht nicht an die Bedienung — aber er soll später nachlesbar sein
        const grund = signErr instanceof Error ? signErr.message.slice(0, 300) : String(signErr)
        // Wiederherstellen, A-Trust antwortet nicht/lehnt ab: Vorbestand — die Route antwortet mit 502 und dem
        // Wortlaut (Kassier braucht den Grund), der Ausfall bleibt bestehen.
        if (input.wiederherstellung && signErr instanceof ATrustHsmError) throw signErr
        if (input.wiederherstellung && signErr instanceof KartenError && signErr.vorlaeufig) throw signErr
        // Die Karte hat die PIN abgelehnt: sonst kostete jeder weitere Verkauf und jeder Lauf der SEE-Sonde einen
        // der wenigen Fehlversuche der Karte. SOFORT im Prozess sperren (noch vor dem Rollback — eine gleichzeitige
        // Anfrage, die auf die Kasse wartet, sieht es schon), dann für alle Kassen mit dieser Karte in der Datenbank.
        if (istPinAblehnung(signErr)) {
          const zert = kasse.seeZertifikatDer
          const hinweis = pinHinweis(signErr)
          sperreKarteSofort(zert)
          nachlauf.push(async () => {
            // Ein Fehler hier darf die Meldung an die Bedienung nicht verdecken — die Sperre im Prozess hält
            try { await schreibeKartenSperre(deps.db, zert, hinweis) } catch { /* bleibt im Prozess gesperrt */ }
          })
        }
        if (klasse === 'konfiguration') {
          nachlauf.push(() => logAudit(deps.db, {
            mandantId: kasse.mandantId, aktion: 'see.signatur_abgelehnt',
            details: { kasseId: kasse.id, belegNummer: raw.belegNummer, wiederherstellung: !!input.wiederherstellung, grund },
          }))
        }
        if (input.wiederherstellung || klasse === 'konfiguration') {
          throw seeFehlerAlsBelegError(signErr, klasse, !!input.wiederherstellung)
        }
        umsatzzaehler.setze(kasse.umsatzzaehlerCent)
        signed = await signiereBeleg(raw, kontext, { ausfallModus: true })
        ausfallNeuErkannt = true
        ausfallGrund = grund
      }
    }

    // Optional: Zahlungssumme prüfen
    if (input.validatePayment) {
      const total = gesamtBetragCent(signed.betraege)
      const zSum  = BigInt(zahlung.barCent + zahlung.karteCent + zahlung.sonstigeCent)
      // Retoure/Rückgabe (Summe < 0): alle Anteile ≤ 0 (Bargeld zurück); sonst alle ≥ 0
      const anteile = [zahlung.barCent, zahlung.karteCent, zahlung.sonstigeCent]
      if (total < 0n ? anteile.some(a => a > 0) : anteile.some(a => a < 0)) {
        throw new BelegError(400, 'Zahlungsanteile passen nicht zum Vorzeichen des Belegs')
      }
      if (total !== zSum) {
        throw new BelegError(
          400,
          `Zahlungssumme passt nicht zum Beleg: Beleg=${total} Cent, Zahlung=${zSum} Cent`,
        )
      }
    }

    // Persistieren
    const [persisted] = await tx.insert(belege).values({
      mandantId:                   kasse.mandantId,
      kasseId:                     kasse.id,
      belegNummer:                 signed.belegNummer,
      belegDatum:                  signed.datumUhrzeit,
      belegTyp:                    signed.belegTyp,
      betragNormalCent:            signed.betraege.normal,
      betragErmaessigt1Cent:       signed.betraege.ermaessigt1,
      betragErmaessigt2Cent:       signed.betraege.ermaessigt2,
      betragErmaessigt3Cent:       signed.betraege.ermaessigt3,
      betragNullCent:              signed.betraege.null,
      betragBesondersCent:         signed.betraege.besonders,
      summeBarCent:                zahlung.barCent,
      summeKarteCent:              zahlung.karteCent,
      summeSonstigeCent:           zahlung.sonstigeCent,
      umsatzzaehlerVerschluesselt: signed.umsatzzaehlerVerschluesselt,
      zertifikatSn:                signed.zertifikatSN,
      sigVorbeleg:                 signed.sigVorbeleg,
      signaturwert:                signed.signaturwert,
      maschinenlesbareCode:        signed.maschinenlesbareCode,
      positionen,
      ...(input.verweisBelegId && { verweisBelegId: input.verweisBelegId }),
      ...(input.kundeId        && { kundeId:        input.kundeId }),
      ...(input.kundeSnapshot  && { kundeSnapshot:  input.kundeSnapshot }),
      ...(input.idempotenz && {
        idempotenzSchluessel: input.idempotenz.schluessel,
        idempotenzHash:       input.idempotenz.hash,
      }),
    }).returning()
    if (!persisted) throw new BelegError(500, 'Beleg konnte nicht gespeichert werden')

    // Kasse aktualisieren
    const kasseUpdate: Partial<typeof kassen.$inferInsert> = {
      umsatzzaehlerCent:   umsatzzaehler.aktuell,
      letzteBelegNummer:   signed.belegNummer,
      letzterBelegCode:    signed.maschinenlesbareCode,
      updatedAt:           new Date(),
    }
    if (input.wiederherstellung) {
      kasseUpdate.seeAusgefallenSeit = null            // SEE wieder in Betrieb
    } else if (ausfallNeuErkannt && kasse.seeAusgefallenSeit == null) {
      kasseUpdate.seeAusgefallenSeit = new Date()       // Ausfall erstmals erkannt
    }
    if (input.ausserBetrieb) {
      kasseUpdate.status          = 'ausser_betrieb'   // Schlussbeleg = letzter Beleg
      kasseUpdate.ausserBetriebAm = new Date()
    }
    await tx.update(kassen).set(kasseUpdate).where(eq(kassen.id, kasse.id))

    if (input.nachPersist) await input.nachPersist(tx, persisted.id, kasse.mandantId)

    // Besonderheiten für das Audit-Log — erst nach der Transaktion geschrieben (siehe signiereImTx)
    if (ausfallNeuErkannt) {
      nachlauf.push(() => logAudit(deps.db, {
        mandantId: kasse.mandantId, aktion: 'see.ausfall_erkannt',
        details: { kasseId: kasse.id, belegNummer: signed.belegNummer, grund: ausfallGrund },
      }))
    }
    if (belegZeit.angeglichenUmMs > 0) {
      nachlauf.push(() => logAudit(deps.db, {
        mandantId: kasse.mandantId, aktion: 'beleg.zeit_angeglichen',
        details: { kasseId: kasse.id, belegNummer: signed.belegNummer, rueckstandMs: belegZeit.angeglichenUmMs },
      }))
    }

    return { signed, persisted }
  })
}

// ---------------------------------------------------------------------------
// Barzahlungsbeleg
// ---------------------------------------------------------------------------

export async function erstelleBarzahlungsbeleg(
  input: BarzahlungsbelegInput,
  deps:  BelegServiceDeps,
  opts:  {
    skipLagerstand?: boolean
    /**
     * Nachlass, der VOR diesem Aufruf schon in die Positionspreise eingerechnet
     * wurde (Tisch: positionRabatte werden zu Preis-Overrides) — zählt zur
     * Rabatt-Freigabeschwelle dazu, ist hier aber nicht mehr sichtbar.
     */
    zusatzNachlassCent?: number
    /** Wer anfragt — für die PIN-Bremse, falls ein Freigabe-PIN mitkommt */
    freigabeKontext?: FreigabeKontext
    /**
     * Verbindung für Rabatt-Freigabe und deren Audit, wenn `deps.db` eine
     * Transaktion des Aufrufers ist (Tisch: Beleg und Tab-Abschluss atomar).
     * Beides muss außerhalb laufen: Die PIN-Bremse protokolliert eine
     * ausgelöste Sperre und wirft DANN — ein Rollback nähme den Eintrag mit.
     * Und logAudit schluckt Fehler, ein gescheiterter Insert bräche die
     * Transaktion aber trotzdem ab.
     */
    freigabeDb?: Db
    /**
     * Idempotency-Key der Kassa samt Fingerabdruck: Ist der Verkauf schon gebucht, wirft der Aufruf
     * BelegSchonGebucht (die Route antwortet mit dem vorhandenen Beleg) — ohne neuen Kunden, Lager,
     * Signatur; derselbe Schlüssel mit anderem Warenkorb → BelegError 422.
     */
    idempotenz?: Idempotenz
  } = {},
): Promise<BelegResponse> {
  // Wiederholter Verkauf: früh abbrechen, bevor unten ein „neuer Kunde" ein zweites Mal entsteht.
  // Verlässlich ist erst die Prüfung unter der Kassen-Sperre in signiereImTxKern.
  if (opts.idempotenz) await pruefeIdempotenz(deps.db, input.kasseId, opts.idempotenz)

  // Kunden-Snapshot vor der Transaktion auflösen (neuer Kunde wird hier angelegt)
  let kundeId:       string | undefined
  let kundeSnapshot: KundeSnapshot | undefined

  if (input.neuerKunde || input.kundeId) {
    const kasseRows = await deps.db
      .select({ mandantId: kassen.mandantId })
      .from(kassen)
      .where(eq(kassen.id, input.kasseId))
      .limit(1)
    const mandantId = kasseRows[0]?.mandantId
    if (mandantId) {
      if (input.neuerKunde) {
        const neuer = await erstelleKunde(deps.db, mandantId, input.neuerKunde)
        kundeId       = neuer.id
        kundeSnapshot = {
          id: neuer.id, nummer: neuer.nummer, bezeichnung: neuer.bezeichnung,
          firma: neuer.firma, vorname: neuer.vorname, nachname: neuer.nachname,
          email: neuer.email, telefon: neuer.telefon, strasse: neuer.strasse,
          plz: neuer.plz, ort: neuer.ort, land: neuer.land, uid: neuer.uid,
        }
      } else if (input.kundeId) {
        kundeSnapshot = await ladeKundeSnapshot(deps.db, input.kundeId, mandantId)
        kundeId       = input.kundeId
      }
    }
  }

  // Serialisierte Positionen: Zuweisungen werden in belegDaten validiert und hier gesammelt,
  // nach dem Beleg-Insert (nachPersist) als verkauft markiert.
  const serialMarks: { artikelId: string; serials: string[] }[] = []

  const { signed, persisted } = await signiereImTx({
    kasseId:         input.kasseId,
    belegTyp:        'Barzahlungsbeleg',
    validatePayment: true,
    kundeId,
    kundeSnapshot,
    idempotenz:      opts.idempotenz,
    belegDaten: async (tx, mandantId) => {
      // Artikel-Positionen (mit artikelId) vs. freie Positionen trennen
      const artikelPositionen = input.positionen.filter(p => ArtikelPositionSchema.safeParse(p).success)
      const freiePositionen   = input.positionen.filter(p => !ArtikelPositionSchema.safeParse(p).success)

      // Nur Artikel des Kassen-Mandanten: Ein fremder Artikel verhält sich wie ein
      // unbekannter (404, bevor signiert wird). Sonst stünden Bezeichnung, Preis und
      // MwSt-Satz eines anderen Mandanten auf dem signierten Beleg — Artikel-IDs sind
      // nicht geheim (die öffentliche Gast-Speisekarte liefert sie aus).
      const artikelIds  = [...new Set(artikelPositionen.map(p => (p as { artikelId: string }).artikelId))]
      const artikelRows = artikelIds.length > 0
        ? await tx.select().from(artikel).where(and(
            inArray(artikel.id, artikelIds),
            eq(artikel.mandantId, mandantId),
            eq(artikel.aktiv, true),
          ))
        : []
      if (artikelRows.length !== artikelIds.length) {
        throw new BelegError(404, 'Mindestens ein Artikel ist nicht (mehr) verfügbar')
      }
      const artikelById = new Map(artikelRows.map(a => [a.id, a]))

      // Kategorie-Namen laden (Warengruppen-Reporting). Eine fremde Warengruppe am eigenen Artikel (ungeprüfte
      // Stammdaten) zählt wie keine.
      const katergorieIds = [...new Set(
        artikelRows.map(a => a.kategorieId).filter((id): id is string => id !== null),
      )]
      const katNameMap = new Map<string, string>()
      if (katergorieIds.length > 0) {
        const katRows = await tx
          .select({ id: kategorien.id, name: kategorien.name })
          .from(kategorien)
          .where(and(inArray(kategorien.id, katergorieIds), eq(kategorien.mandantId, mandantId)))
        for (const k of katRows) katNameMap.set(k.id, k.name)
      }

      // Positionen aufbauen — extra Felder (kategorieId, kategorieName, artikelName) werden im JSONB
      // mitgespeichert, berühren aber nicht die RKSV-Signatur (nur menge/preis/mwst relevant).
      // artikelName = Name des Hauptartikels OHNE Optionen („Spritzer", nicht „Spritzer (süß)"): die
      // Artikelberichte zählen danach, egal ob mit Pommes oder Kartoffelsalat.
      // ean = EAN des Artikels zum Verkaufszeitpunkt (Aufdruck auf dem Bon; spätere Änderungen am Artikel
      // ändern den Beleg nicht).
      // artikelId = der Artikel selbst: Der Bestellvorschlag zählt den Verbrauch danach, auch wenn der Artikel
      // später umbenannt wird.
      const positionen: (BelegPosition & { artikelId?: string | undefined; kategorieId?: string | undefined; kategorieName?: string | undefined; artikelName?: string | undefined; ean?: string | undefined })[] =
        input.positionen.map((p) => {
          // Freie Position: direkt übernehmen, kein Artikel-Lookup
          if (!('artikelId' in p)) {
            return {
              bezeichnung:        p.bezeichnung,
              menge:              p.menge,
              einzelpreisBreutto: p.preisBruttoCent,
              mwstSatz:           p.mwstSatz,
            }
          }
          const a = artikelById.get(p.artikelId)
          if (!a) throw new BelegError(404, `Artikel ${p.artikelId} nicht gefunden`)
          const preis = p.einzelpreisBreuttoCent ?? a.preisBruttoCent
          const bezeichnung = p.bezeichnungZusatz
            ? `${a.bezeichnung} (${p.bezeichnungZusatz})`
            : a.bezeichnung
          return {
            bezeichnung,
            artikelId:          a.id,
            artikelName:        a.bezeichnung,
            menge:              p.menge,
            einzelpreisBreutto: preis,
            mwstSatz:           a.mwstSatz as MwStSatz,
            ...(a.ean && { ean: a.ean }),
            ...(a.kategorieId && katNameMap.has(a.kategorieId) && {
              kategorieId:   a.kategorieId,
              kategorieName: katNameMap.get(a.kategorieId),
            }),
          }
        })

      // Seriennummern-Zuweisungen (serialisierte Artikel): validieren + auf Position setzen
      for (let i = 0; i < input.positionen.length; i++) {
        const p = input.positionen[i]
        if (!p || !('artikelId' in p) || !p.seriennummern || p.seriennummern.length === 0) continue
        const a = artikelById.get(p.artikelId)
        if (!a?.seriennummernAktiv) throw new BelegError(400, `Artikel „${a?.bezeichnung ?? ''}" führt keine Seriennummern`)
        const stueck = Math.round(p.menge)
        if (p.seriennummern.length > stueck || (p.seriennummern.length < stueck && !p.ohneSeriennummer)) {
          throw new BelegError(400, `Für „${a.bezeichnung}" müssen genau ${Math.round(p.menge)} Seriennummern gewählt werden`)
        }
        const frei = await tx
          .select({ sn: seriennummern.seriennummer })
          .from(seriennummern)
          .where(and(
            eq(seriennummern.mandantId, mandantId),
            eq(seriennummern.artikelId, p.artikelId),
            inArray(seriennummern.seriennummer, p.seriennummern),
            eq(seriennummern.status, 'verfuegbar'),
          ))
        if (frei.length !== new Set(p.seriennummern).size) {
          throw new BelegError(409, `Eine gewählte Seriennummer für „${a.bezeichnung}" ist nicht mehr verfügbar`)
        }
        const zielPos = positionen[i]
        if (zielPos) zielPos.seriennummern = p.seriennummern
        serialMarks.push({ artikelId: p.artikelId, serials: p.seriennummern })
      }

      // Rabatt-Positionen einfügen (nach Artikel-Lookup, vor Lagerstand-Update)
      let belegRabattCent = 0
      if (input.rabatt) {
        const rabattLabel = input.rabatt.bezeichnung
          ?? (input.rabatt.typ === 'prozent'
              ? `Rabatt (${input.rabatt.prozent}%)`
              : 'Rabatt')

        if (input.rabatt.typ === 'prozent') {
          // Anteilig auf alle MwSt-Sätze verteilen
          const satzSummen = new Map<MwStSatz, number>()
          for (const p of positionen) {
            satzSummen.set(p.mwstSatz, (satzSummen.get(p.mwstSatz) ?? 0) + p.einzelpreisBreutto * p.menge)
          }
          for (const [satz, summe] of satzSummen) {
            if (summe <= 0) continue
            const rabattCent = Math.round(summe * input.rabatt.prozent / 100)
            belegRabattCent += rabattCent
            positionen.push({ bezeichnung: rabattLabel, menge: 1, einzelpreisBreutto: -rabattCent, mwstSatz: satz })
          }
        } else {
          const satz = input.rabatt.mwstSatz ?? 'normal'
          // Auf die Belegsumme gedeckelt; bei Summe ≤ 0 (Retoure) gibt es keinen Rabatt
          const nettoCent = positionen.reduce((s, p) => s + p.einzelpreisBreutto * p.menge, 0)
          const betragCent = Math.min(input.rabatt.betragCent, nettoCent)
          if (betragCent > 0) {
            belegRabattCent = betragCent
            positionen.push({ bezeichnung: rabattLabel, menge: 1, einzelpreisBreutto: -betragCent, mwstSatz: satz })
          }
        }
      }

      // Rabatt-Freigabe: über der Schwelle (Prozent ODER Betrag) muss ein
      // Berechtigter per PIN freigeben — geprüft VOR dem Signieren, eine
      // Ablehnung erzeugt keinen Beleg. Ohne diese Prüfung wäre die
      // Storno-Freigabe per 100-%-Rabatt umgehbar. zusatzNachlassCent trägt
      // die vorab eingerechneten Positionsrabatte des Tisches bei.
      const gesamtNachlassCent = belegRabattCent + (opts.zusatzNachlassCent ?? 0)
      if (gesamtNachlassCent > 0) {
        // Basis = Belegsumme VOR allen Nachlässen: positive Positionssummen
        // (ohne die eben eingefügten negativen Rabattzeilen) + Positionsrabatte.
        const basisCent = positionen.reduce(
          (s, p) => s + Math.max(0, p.einzelpreisBreutto * p.menge), 0,
        ) + (opts.zusatzNachlassCent ?? 0)
        const [kasseRow] = await tx
          .select({ mandantId: kassen.mandantId })
          .from(kassen)
          .where(eq(kassen.id, input.kasseId))
          .limit(1)
        if (kasseRow) {
          const freigabeDb = opts.freigabeDb ?? deps.db
          const freigeber = await pruefeRabattFreigabe(
            freigabeDb, kasseRow.mandantId, gesamtNachlassCent, basisCent, input.freigabePin,
            opts.freigabeKontext ? { ...opts.freigabeKontext, kasseId: input.kasseId } : null,
          )
          if (freigeber) {
            await logAudit(freigabeDb, {
              mandantId: kasseRow.mandantId,
              aktion:    'rabatt.freigegeben',
              details:   {
                nachlassCent: gesamtNachlassCent,
                basisCent,
                freigeberId:   freigeber.userId,
                freigeberName: freigeber.name,
              },
            })
          }
        }
      }

      // Lagerstand: Jede verkaufte Ware wird genau einmal abgebucht — hier im Beleg, unabhängig davon, ob ein Bon
      // gedruckt wird (eine Speisen-Bar ohne Bon bucht genauso ab).
      //  • Hat eine Bonierung an der Kasse für diesen Warenkorb schon abgezogen („Bonieren", dann kassieren), schickt
      //    die Kasse deren Bestell-ID mit (input.bonierungen): diese Mengen zieht der Beleg ab. Jede Bonierung wird
      //    nur einmal verrechnet (verrechnet_am), nur Bonierungen dieses Mandanten.
      //  • Bons NACH dem Beleg (Direktverkauf-Bon, SB, Gast) ziehen nichts ab (ohneLagerabzug).
      //  • skipLagerstand: Tisch-Zahlungen — dort läuft der Lagerstand über die Positionsänderungen.
      // Rezepte werden auch dann abgebucht, wenn der zusammengesetzte Artikel selbst keinen Lagerstand führt.
      const direktBestandteilPositionen: { artikelId: string; menge: number }[] = []
      if (!opts.skipLagerstand) {
        const zuBuchen = new Map<string, number>()
        for (const p of input.positionen) {
          if (!('artikelId' in p) || !artikelById.has(p.artikelId)) continue  // freie Position: kein Lagerstand
          zuBuchen.set(p.artikelId, (zuBuchen.get(p.artikelId) ?? 0) + p.menge)
        }
        if (input.bonierungen?.length && zuBuchen.size > 0) {
          const verrechnet = await tx.update(bonierLagerabzuege)
            .set({ verrechnetAm: new Date() })
            .where(and(
              inArray(bonierLagerabzuege.bestellId, input.bonierungen),
              eq(bonierLagerabzuege.mandantId, mandantId),
              isNull(bonierLagerabzuege.verrechnetAm),
            ))
            .returning({ positionen: bonierLagerabzuege.positionen })
          for (const r of verrechnet) {
            for (const b of r.positionen as { artikelId: string; menge: number }[]) {
              if (zuBuchen.has(b.artikelId)) zuBuchen.set(b.artikelId, zuBuchen.get(b.artikelId)! - b.menge)
            }
          }
        }
        for (const [artikelId, menge] of zuBuchen) {
          if (menge <= 0) continue   // schon beim Bonieren abgezogen (oder mehr boniert als verkauft)
          const a = artikelById.get(artikelId)!
          if (a.lagerstandAktiv) {
            await tx
              .update(artikel)
              .set({
                lagerstandMenge: bestandNachVerkauf(menge),
                updatedAt:       new Date(),
              })
              .where(and(eq(artikel.id, a.id), eq(artikel.mandantId, mandantId)))
          }
          direktBestandteilPositionen.push({ artikelId, menge })
        }
      }
      // Rezept-Bestandteile der direkt kassierten Positionen abbuchen
      if (direktBestandteilPositionen.length > 0) {
        const rezepte = await ladeRezepte(tx, mandantId, [...new Set(direktBestandteilPositionen.map(p => p.artikelId))])
        await dekrementiereBestandteile(tx, mandantId, direktBestandteilPositionen, rezepte)
      }
      // (Modifikator-Lagerstand: nie automatisch, bleibt manuell per Wareneingang/Inventur)

      return { positionen, zahlung: input.zahlung }
    },
    nachPersist: async (tx, belegId, mandantId) => {
      // Verkaufte Seriennummern aus dem Pool nehmen und dem Beleg zuordnen
      for (const mark of serialMarks) {
        await tx
          .update(seriennummern)
          .set({ status: 'verkauft', belegId, verkauftAm: new Date() })
          .where(and(
            eq(seriennummern.mandantId, mandantId),
            eq(seriennummern.artikelId, mark.artikelId),
            inArray(seriennummern.seriennummer, mark.serials),
          ))
      }
    },
  }, deps)

  return toDto(persisted, signed.positionen)
}

// ---------------------------------------------------------------------------
// Stornobeleg — Komplett-Storno eines Vorgängers
// ---------------------------------------------------------------------------

/** Storno-Dialog: welche Positionen eines Belegs zurück ins Lager können und was vorgeschlagen ist */
export async function holeStornoLagerVorschau(
  db: Db, belegId: string, kasseId: string, mandantId: string,
): Promise<StornoLagerPosition[] | null> {
  const [b] = await db.select({ positionen: belege.positionen }).from(belege)
    .where(and(eq(belege.id, belegId), eq(belege.kasseId, kasseId), eq(belege.mandantId, mandantId))).limit(1)
  if (!b) return null
  return bewerteStornoLager(db, mandantId, b.positionen as { bezeichnung: string; menge: number; artikelId?: string; artikelName?: string }[])
}

export async function erstelleStornobeleg(
  input: StornobelegInput,
  deps:  BelegServiceDeps,
): Promise<BelegResponse> {
  const { signed, persisted } = await signiereImTx({
    kasseId:         input.kasseId,
    belegTyp:        'Stornobeleg',
    validatePayment: true,
    verweisBelegId:  input.verweisBelegId,
    belegDaten: async (tx) => {
      const [verweisBeleg] = await tx
        .select()
        .from(belege)
        .where(and(eq(belege.id, input.verweisBelegId), eq(belege.kasseId, input.kasseId)))
        .limit(1)
      if (!verweisBeleg) {
        throw new BelegError(404, 'Zu stornierender Beleg nicht gefunden')
      }
      if (verweisBeleg.belegTyp === 'Stornobeleg') {
        throw new BelegError(400, 'Ein Stornobeleg kann nicht selbst storniert werden')
      }
      if (verweisBeleg.belegTyp !== 'Barzahlungsbeleg') {
        throw new BelegError(400, `Belegtyp ${verweisBeleg.belegTyp} kann nicht storniert werden`)
      }

      // Prüfen ob Beleg bereits storniert wurde
      const [bereitsStorniert] = await tx
        .select({ id: belege.id })
        .from(belege)
        .where(eq(belege.verweisBelegId, input.verweisBelegId))
        .limit(1)
      if (bereitsStorniert) {
        throw new BelegError(409, 'Dieser Beleg wurde bereits storniert')
      }

      // Lager: gewählte Positionen zurückbuchen (Vorgabe am Artikel, im Dialog je Position änderbar) —
      // in derselben Transaktion wie der Stornobeleg
      const originalPositionen = verweisBeleg.positionen as (BelegPosition & { artikelId?: string; artikelName?: string; ean?: string })[]
      const lagerBewertung = await bewerteStornoLager(tx, verweisBeleg.mandantId, originalPositionen)
      const lagerGewaehlt = input.lagerZurueck !== undefined
        ? new Set(input.lagerZurueck)
        : new Set(lagerBewertung.filter(b => b.vorschlag).map(b => b.index))
      const zurueckGebucht = await bucheStornoLagerZurueck(tx, verweisBeleg.mandantId, lagerBewertung, lagerGewaehlt)

      // Positionen mit negiertem Einzelpreis
      const positionen: (BelegPosition & { artikelId?: string | undefined; artikelName?: string | undefined; ean?: string | undefined; lagerZurueck?: boolean })[] = originalPositionen.map((p, i) => ({
        bezeichnung:        `Storno: ${p.bezeichnung}`,
        ...(p.artikelId && { artikelId: p.artikelId }),
        // „Storno: Spritzer" statt je Option eine eigene Storno-Zeile in den Artikelberichten
        ...(p.artikelName && { artikelName: `Storno: ${p.artikelName}` }),
        menge:              p.menge,
        einzelpreisBreutto: -p.einzelpreisBreutto,
        mwstSatz:           p.mwstSatz,
        ...(p.ean && { ean: p.ean }),
        // Nachvollziehbar: diese Position ging zurück ins Lager (nicht signaturrelevant)
        ...(zurueckGebucht.has(i) && { lagerZurueck: true }),
      }))

      // Zahlungsaufteilung 1:1 negieren
      const zahlung: ZahlungAufteilung = {
        barCent:      -verweisBeleg.summeBarCent,
        karteCent:    -verweisBeleg.summeKarteCent,
        sonstigeCent: -verweisBeleg.summeSonstigeCent,
      }

      return { positionen, zahlung }
    },
  }, deps)

  return toDto(persisted, signed.positionen)
}

// ---------------------------------------------------------------------------
// Nullbeleg / Monatsbeleg / Jahresbeleg — strukturell identisch (kein Umsatz)
// ---------------------------------------------------------------------------

async function erstelleNullartigenBeleg(
  belegTyp: 'Nullbeleg' | 'Monatsbeleg' | 'Jahresbeleg',
  kasseId:  string,
  deps:     BelegServiceDeps,
): Promise<BelegResponse> {
  const { signed, persisted } = await signiereImTx({
    kasseId,
    belegTyp,
    belegDaten:      { positionen: [], zahlung: NULL_ZAHLUNG },
    validatePayment: false,
  }, deps)
  return toDto(persisted, signed.positionen)
}

export async function erstelleNullbeleg(input: NullbelegInput, deps: BelegServiceDeps): Promise<BelegResponse> {
  return erstelleNullartigenBeleg('Nullbeleg', input.kasseId, deps)
}

export async function erstelleMonatsbeleg(input: MonatsbelegInput, deps: BelegServiceDeps): Promise<BelegResponse> {
  return erstelleNullartigenBeleg('Monatsbeleg', input.kasseId, deps)
}

export async function erstelleJahresbeleg(input: JahresbelegInput, deps: BelegServiceDeps): Promise<BelegResponse> {
  // Hinweis: Die FinanzOnline SOAP-API stellt KEINE Methode zur automatisierten
  // Jahresbeleg-Prüfung bereit. Die Prüfung erfolgt manuell durch den Unternehmer
  // via BMF FinanzOnline App (Belegcheck, QR-Code scannen) — gesetzlich vorgeschrieben
  // gemäß RKSV § 8 Abs. 3. Das Frontend zeigt nach der Erstellung einen Prüfhinweis.
  return erstelleNullartigenBeleg('Jahresbeleg', input.kasseId, deps)
}

// ---------------------------------------------------------------------------
// SEE-Ausfall / Wiederinbetriebnahme
// ---------------------------------------------------------------------------

/** RKSV: Ein Ausfall ab dieser Dauer ist FinanzOnline zu melden (48 Stunden). */
export const FON_MELDE_SCHWELLE_MIN = 48 * 60

/** Ergebnis einer optionalen FinanzOnline-Meldung (nur wenn Zugangsdaten übergeben). */
export interface FonMeldungErgebnis {
  /** true, wenn eine FON-Meldung überhaupt versucht wurde (Zugangsdaten vorhanden). */
  versucht:     boolean
  erfolgreich:  boolean
  fehler?:      string
}

export interface SeeStatus {
  ausgefallen:      boolean
  /** ISO-Zeitstempel des Ausfallbeginns, null wenn in Betrieb */
  seit:             string | null
  dauerMinuten:     number | null
  /** true, wenn die Ausfalldauer die FinanzOnline-Meldeschwelle (48h) erreicht */
  fonMeldungNoetig: boolean
  /**
   * true, wenn die Kassa die Einheit selbst im Minutentakt prüft und die Signatur von allein
   * wiederherstellt (A-Trust-Anbindung, Ausfall unter 48 h — siehe see-sonde.service.ts)
   */
  automatischePruefung: boolean
  /** Ergebnis der FinanzOnline-Meldung, falls bei diesem Aufruf eine gesendet wurde. */
  fonMeldung?:      FonMeldungErgebnis
}

/**
 * Sendet — nur wenn Zugangsdaten übergeben wurden — die SEE-Statusmeldung an
 * FinanzOnline. Läuft NACH der DB-Transaktion (kein Lock während des SOAP-Calls)
 * und ist nicht-fatal: schlägt sie fehl, bleibt der lokale Zustand erhalten und
 * das Ergebnis wird zurückgemeldet (Meldung kann wiederholt werden).
 */
async function sendeFonSeeMeldung(
  deps:        BelegServiceDeps,
  kasse:       { kassenId: string; seeZertifikatSn: string; umgebung: string },
  operation:   'ausfall' | 'wiederinbetriebnahme',
  credentials?: FinanzOnlineCredentials,
  /** Beginn des laufenden Ausfalls — wird als `beginn_ausfall` gemeldet (nicht der Zeitpunkt der Meldung) */
  ausfallSeit?: Date | null,
): Promise<FonMeldungErgebnis | undefined> {
  if (!credentials) return undefined
  const client = erzeugeFinanzOnlineClient(deps, kasse.umgebung)
  try {
    const res = operation === 'ausfall'
      ? await client.seeAusfallMelden(kasse.kassenId, kasse.seeZertifikatSn, credentials, ausfallSeit ? { beginn: ausfallSeit } : {})
      : await client.seeWiederinbetriebnahmeMelden(kasse.kassenId, kasse.seeZertifikatSn, credentials)
    return { versucht: true, erfolgreich: res.erfolgreich, ...(res.fehler && { fehler: res.fehler }) }
  } catch (err) {
    return { versucht: true, erfolgreich: false, fehler: err instanceof Error ? err.message : String(err) }
  }
}

function baueSeeStatus(seit: Date | null, seeTyp: string, bezug: Date = new Date()): SeeStatus {
  if (!seit) return { ausgefallen: false, seit: null, dauerMinuten: null, fonMeldungNoetig: false, automatischePruefung: false }
  const dauerMinuten = Math.max(0, Math.floor((bezug.getTime() - seit.getTime()) / 60_000))
  return {
    ausgefallen:      true,
    seit:             seit.toISOString(),
    dauerMinuten,
    fonMeldungNoetig: dauerMinuten >= FON_MELDE_SCHWELLE_MIN,
    automatischePruefung: (seeTyp === 'atrust_hsm' || seeTyp === 'atrust_chip') && dauerMinuten < FON_MELDE_SCHWELLE_MIN,
  }
}

/** Aktuellen SEE-Status einer Kasse abfragen. */
export async function holeSeeStatus(kasseId: string, deps: BelegServiceDeps): Promise<SeeStatus> {
  const rows = await deps.db
    .select({ seit: kassen.seeAusgefallenSeit, seeTyp: kassen.seeTyp })
    .from(kassen).where(eq(kassen.id, kasseId)).limit(1)
  if (!rows[0]) throw new BelegError(404, 'Kasse nicht gefunden')
  return baueSeeStatus(rows[0].seit, rows[0].seeTyp)
}

/**
 * SEE-Ausfall melden: ab sofort tragen neue Belege den Ausfallmarker statt einer
 * Signatur. Idempotent — ein bereits laufender Ausfall behält seinen Beginn.
 */
export async function meldeSeeAusfall(
  kasseId:      string,
  deps:         BelegServiceDeps,
  credentials?: FinanzOnlineCredentials,
): Promise<SeeStatus> {
  const kasse = await deps.db.transaction(async (tx) => {
    const rows = await tx.select().from(kassen).where(eq(kassen.id, kasseId)).for('update')
    const k = rows[0]
    if (!k) throw new BelegError(404, 'Kasse nicht gefunden')
    if (k.seeAusgefallenSeit == null) {
      const jetzt = new Date()
      await tx.update(kassen).set({ seeAusgefallenSeit: jetzt, updatedAt: jetzt }).where(eq(kassen.id, kasseId))
      return { ...k, seeAusgefallenSeit: jetzt }
    }
    return k
  })

  const status = baueSeeStatus(kasse.seeAusgefallenSeit, kasse.seeTyp)
  const fon = await sendeFonSeeMeldung(deps, kasse, 'ausfall', credentials, kasse.seeAusgefallenSeit)
  return { ...status, ...(fon && { fonMeldung: fon }) }
}

export interface WiederherstellungErgebnis {
  /** Status vor der Wiederherstellung (Dauer des Ausfalls). */
  behobenerAusfall: SeeStatus
  /** Signierter Nullbeleg als Nachweis der Wiederinbetriebnahme. */
  sammelbeleg:      BelegResponse
  /** Ergebnis der FinanzOnline-Meldung, falls Zugangsdaten übergeben wurden. */
  fonMeldung?:      FonMeldungErgebnis
}

/**
 * SEE-Wiederinbetriebnahme: erstellt einen signierten Nullbeleg (Sammelbeleg)
 * als Nachweis und setzt das Ausfall-Flag zurück — beides atomar. Gelingt die
 * Signierung nicht (SEE weiterhin gestört), bleibt der Ausfall bestehen.
 */
export async function meldeSeeWiederherstellung(
  kasseId:      string,
  deps:         BelegServiceDeps,
  credentials?: FinanzOnlineCredentials,
): Promise<WiederherstellungErgebnis> {
  const vorher = await deps.db
    .select({
      seit:            kassen.seeAusgefallenSeit,
      seeTyp:          kassen.seeTyp,
      kassenId:        kassen.kassenId,
      seeZertifikatSn: kassen.seeZertifikatSn,
      umgebung:        kassen.umgebung,
    })
    .from(kassen).where(eq(kassen.id, kasseId)).limit(1)
  if (!vorher[0]) throw new BelegError(404, 'Kasse nicht gefunden')
  if (vorher[0].seit == null) throw new BelegError(409, 'Kein SEE-Ausfall aktiv')

  const behobenerAusfall = baueSeeStatus(vorher[0].seit, vorher[0].seeTyp)

  const { signed, persisted } = await signiereImTx({
    kasseId,
    belegTyp:          'Nullbeleg',
    belegDaten:        { positionen: [], zahlung: NULL_ZAHLUNG },
    validatePayment:   false,
    wiederherstellung: true,
  }, deps)

  const fon = await sendeFonSeeMeldung(deps, vorher[0], 'wiederinbetriebnahme', credentials)

  return {
    behobenerAusfall,
    sammelbeleg: toDto(persisted, signed.positionen),
    ...(fon && { fonMeldung: fon }),
  }
}

// ---------------------------------------------------------------------------
// FinanzOnline-Registrierung (Status + Nachtrag bei provisorischer Einrichtung)
// ---------------------------------------------------------------------------

export interface FoRegistrierungStatus {
  registriert:    boolean
  registriertAm:  string | null
}

/**
 * Steht der Fiskalisierung (Meldung an FinanzOnline) etwas Grundsätzliches im Weg? Rein, ohne Datenbank und ohne
 * Karte. Der Server prüft das vor jeder Registrierung; die Vorprüfung in der Oberfläche zeigt dasselbe vorher an.
 *  - Test/Demo-Signatur (Software, AT0) in der Produktion
 *  - Startbeleg mit der Test/Demo-Signatur (AT0), obwohl die Kasse inzwischen mit A-Trust signiert
 */
export function fiskalisierungsProblem(k: { seeTyp: string; umgebung: string; startbelegCode: string | null }): string | null {
  if (k.seeTyp === 'software' && k.umgebung === 'produktion') {
    return 'Diese Kasse signiert mit Test/Demo (Software) — das lässt sich nicht bei FinanzOnline fiskalisieren. ' +
      'Für den Echtbetrieb bitte eine NEUE Kasse mit Signaturkarte im Stick oder A-Trust online einrichten.'
  }
  if (k.seeTyp !== 'software' && k.startbelegCode !== null && /^_R\d+-AT0_/.test(k.startbelegCode)) {
    return 'Der Startbeleg dieser Kasse wurde mit der Test/Demo-Signatur (AT0) erstellt, obwohl sie jetzt mit A-Trust signiert. ' +
      'Er ließe sich nicht mehr ändern und FinanzOnline würde die Kette ablehnen. Bitte eine NEUE Kasse mit A-Trust einrichten.'
  }
  return null
}

/** FON-Registrierungsstatus einer Kasse (für den „ausstehend"-Warnbanner). */
export async function holeFoRegistrierungStatus(kasseId: string, deps: BelegServiceDeps): Promise<FoRegistrierungStatus> {
  const rows = await deps.db
    .select({ reg: kassen.bei_fo_registriert, am: kassen.registriert_am })
    .from(kassen).where(eq(kassen.id, kasseId)).limit(1)
  if (!rows[0]) throw new BelegError(404, 'Kasse nicht gefunden')
  return { registriert: rows[0].reg, registriertAm: rows[0].am ? rows[0].am.toISOString() : null }
}

/**
 * Trägt die FinanzOnline-Registrierung einer provisorisch eingerichteten Kasse
 * nach: registriert SEE + Kasse bei FON und lässt den bestehenden Startbeleg
 * prüfen. Erst bei Erfolg wird die Kasse als registriert markiert.
 */
export async function registriereKasseBeiFinanzOnline(
  kasseId:     string,
  credentials: FinanzOnlineCredentials,
  deps:        BelegServiceDeps,
): Promise<FoRegistrierungStatus> {
  const rows = await deps.db
    .select({
      kassenId:          kassen.kassenId,
      umgebung:          kassen.umgebung,
      seeZertifikatDer:  kassen.seeZertifikatDer,
      seeZdaId:          kassen.seeZdaId,
      seeTyp:            kassen.seeTyp,
      aesSchluesselEnc:  kassen.aesSchluesselEnc,
      registriert:       kassen.bei_fo_registriert,
      uid:               mandanten.uid,
    })
    .from(kassen)
    .innerJoin(mandanten, eq(kassen.mandantId, mandanten.id))
    .where(eq(kassen.id, kasseId)).limit(1)
  const k = rows[0]
  if (!k) throw new BelegError(404, 'Kasse nicht gefunden')
  if (k.registriert) throw new BelegError(409, 'Kasse ist bereits bei FinanzOnline registriert')
  if (!k.aesSchluesselEnc) throw new BelegError(409, 'Kasse hat noch keinen Umsatzzähler-Schlüssel — bitte zuerst einen Beleg erstellen')

  // Vor jeder Meldung an FinanzOnline: Womit wurde diese Kasse eingerichtet? Eine Echtkasse mit Test/Demo-Signatur
  // (ZDA AT0) lässt sich nicht fiskalisieren, und ein AT0-Startbeleg bleibt in der Kette, auch wenn später eine
  // Signaturkarte eingestellt wurde — beides ist nur mit einer NEUEN Kasse behebbar.
  const [startbeleg] = await deps.db
    .select({ code: belege.maschinenlesbareCode })
    .from(belege)
    .where(and(eq(belege.kasseId, kasseId), eq(belege.belegTyp, 'Startbeleg'))).limit(1)
  const problem = fiskalisierungsProblem({ seeTyp: k.seeTyp, umgebung: k.umgebung, startbelegCode: startbeleg?.code ?? null })
  if (problem) throw new BelegError(409, problem)

  const client = erzeugeFinanzOnlineClient(deps, k.umgebung)
  const zertifikatDER = Buffer.from(k.seeZertifikatDer, 'base64')
  const aesSchluessel = decryptPrivateKey(k.aesSchluesselEnc, deps.masterPassphrase)

  // 1. SEE + Kasse bei FinanzOnline registrieren (benutzerschluessel = AES-Schlüssel base64)
  const reg = await client.kasseInBetriebNehmen({
    kassenId:      k.kassenId,
    uid:           k.uid,
    zertifikatDER,
    credentials,
    benutzerschluesselBase64: aesSchluessel.toString('base64'),
    vdaId:         k.seeZdaId,
    artSe:         k.seeTyp === 'atrust_hsm' ? 'HSM_DIENSTLEISTER' : k.seeTyp === 'atrust_chip' ? 'SIGNATURKARTE' : 'EIGENES_HSM',
  })
  if (!reg.erfolgreich) throw new BelegError(502, reg.fehler ?? 'FinanzOnline-Registrierung fehlgeschlagen')

  // 2. Kassen-Status abfragen (Startbeleg selbst wird mit der BMF-BelegCheck-App geprüft)
  const sb = startbeleg ? { code: startbeleg.code } : undefined
  let pruefwert: string | undefined
  if (sb) {
    const pruef = await client.startbelegPruefen({ maschinenlesbareCode: sb.code } as unknown as SignedBeleg, credentials, k.kassenId)
    if (!pruef.erfolgreich) throw new BelegError(502, pruef.fehler ?? 'Kassen-Statusabfrage fehlgeschlagen')
    pruefwert = pruef.pruefwert
  }

  // 3. Kasse als registriert markieren
  const jetzt = new Date()
  await deps.db.update(kassen).set({
    bei_fo_registriert: true,
    registriert_am:     jetzt,
    ...(pruefwert && { fo_pruefwert: pruefwert }),
    updatedAt:          jetzt,
  }).where(eq(kassen.id, kasseId))

  return { registriert: true, registriertAm: jetzt.toISOString() }
}

// ---------------------------------------------------------------------------
// Kasse außer Betrieb nehmen (RKSV-konforme Stilllegung)
// ---------------------------------------------------------------------------

export interface KasseAusserBetriebErgebnis {
  schlussbeleg: BelegResponse
  /** Nur gesetzt, wenn FON-Zugangsdaten übergeben wurden und die Kasse registriert war. */
  fonMeldung?:  FonMeldungErgebnis
}

/**
 * Nimmt eine Registrierkasse RKSV-konform außer Betrieb:
 *  1. Schlussbeleg (Betrag 0) signieren + status='ausser_betrieb' atomar in
 *     einer Transaktion — der Schlussbeleg ist garantiert der letzte Beleg
 *     (die bestehende Sperre in signiereImTx blockiert danach alles Weitere).
 *  2. Optional FinanzOnline-Abmeldung (Zugangsdaten pro Aufruf, nie
 *     gespeichert; nicht-fatal — der lokale Zustand bleibt auch bei
 *     FON-Fehler außer Betrieb, die Abmeldung ist dann manuell nachzuholen).
 *
 * Endgültig: keine Reaktivierung (RKSV bräuchte einen neuen Startbeleg —
 * dafür eine neue Kasse anlegen). DEP/Belege bleiben aufbewahrt und exportierbar.
 */
export async function nimmKasseAusserBetrieb(
  kasseId:     string,
  credentials: FinanzOnlineCredentials | undefined,
  deps:        BelegServiceDeps,
): Promise<KasseAusserBetriebErgebnis> {
  const rows = await deps.db
    .select({
      kassenId:    kassen.kassenId,
      mandantId:   kassen.mandantId,
      status:      kassen.status,
      umgebung:    kassen.umgebung,
      registriert: kassen.bei_fo_registriert,
    })
    .from(kassen)
    .where(eq(kassen.id, kasseId))
    .limit(1)
  const k = rows[0]
  if (!k) throw new BelegError(404, 'Kasse nicht gefunden')
  if (k.status !== 'aktiv') throw new BelegError(409, 'Kasse ist bereits außer Betrieb')

  // Letzte aktive Kasse des Mandanten darf nicht stillgelegt werden — sonst
  // bleibt keine bedienbare Kasse übrig (Login-Kassenliste wäre leer).
  //
  // Hinweis: Diese Prüfung ist NICHT streng nebenläufigkeitssicher — zwei exakt
  // gleichzeitige Stilllegungen der letzten beiden Kassen könnten beide passieren
  // (→ 0 aktive). Bewusst in Kauf genommen: Der Fall ist extrem selten (bewusste
  // Bestätigungs-Aktion), rein UX-relevant (keine fiskalische Integrität berührt —
  // Schlussbelege + Belegkette bleiben je Kasse korrekt) und reversibel (eine neue
  // Kasse lässt sich jederzeit anlegen, unabhängig von der Aktiv-Zahl). Für strenge
  // Garantie: Mandanten-Zeile per FOR UPDATE serialisieren.
  const [aktive] = await deps.db
    .select({ anzahl: sql<number>`count(*)::int` })
    .from(kassen)
    .where(and(eq(kassen.mandantId, k.mandantId), eq(kassen.status, 'aktiv')))
  if ((aktive?.anzahl ?? 0) <= 1) {
    throw new BelegError(409, 'Die letzte aktive Kasse kann nicht außer Betrieb genommen werden — es muss mindestens eine aktive Kasse bestehen bleiben')
  }

  // 1. Schlussbeleg + Statuswechsel atomar
  const { signed, persisted } = await signiereImTx({
    kasseId,
    belegTyp:        'Schlussbeleg',
    belegDaten:      { positionen: [], zahlung: NULL_ZAHLUNG },
    validatePayment: false,
    ausserBetrieb:   true,
  }, deps)

  const ergebnis: KasseAusserBetriebErgebnis = {
    schlussbeleg: toDto(persisted, signed.positionen),
  }

  // 2. Optionale FON-Abmeldung — NACH der Transaktion, nicht-fatal
  if (credentials && k.registriert) {
    const client = erzeugeFinanzOnlineClient(deps, k.umgebung)
    try {
      const res = await client.kasseAusserBetriebNehmen(k.kassenId, credentials)
      ergebnis.fonMeldung = {
        versucht:    true,
        erfolgreich: res.erfolgreich,
        ...(res.fehler && { fehler: res.fehler }),
      }
    } catch (err) {
      ergebnis.fonMeldung = {
        versucht:    true,
        erfolgreich: false,
        fehler:      err instanceof Error ? err.message : String(err),
      }
    }
  }

  return ergebnis
}

// ---------------------------------------------------------------------------
// Belege auflisten
// ---------------------------------------------------------------------------

export async function listeBelege(
  db: Db,
  kasseId: string,
  opts: { limit?: number; kundeId?: string } = {},
): Promise<BelegResponse[]> {
  const conditions = [eq(belege.kasseId, kasseId)]
  if (opts.kundeId) {
    conditions.push(eq(belege.kundeId, opts.kundeId))
  }
  const rows = await db
    .select()
    .from(belege)
    .where(and(...conditions))
    .orderBy(desc(belege.belegNummer))
    .limit(opts.limit ?? 50)

  return rows.map(r => toDto(r, r.positionen as BelegPosition[]))
}

export interface BelegSucheFilter {
  kasseId:  string
  /** Wiener Kalendertag (JJJJ-MM-TT), inklusive */
  von?:     string | undefined
  /** Wiener Kalendertag (JJJJ-MM-TT), inklusive */
  bis?:     string | undefined
  /** Belegnummer, Betrag („12,50") oder Kunde (Name, Kundennummer) */
  suche?:   string | undefined
  kundeId?: string | undefined
  typen?:   string[] | undefined
  limit:    number
  offset:   number
}

function naechsterKalendertag(datum: string): string {
  const d = new Date(`${datum}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Suchtext → Bedingung: Belegnummer, Betrag (auch als Storno negativ) oder Kunde. */
function suchBedingung(suche: string): SQL | undefined {
  const text = suche.trim().replace(/^#/, '')
  if (text === '') return undefined
  const gesamt = sql`(${belege.summeBarCent} + ${belege.summeKarteCent} + ${belege.summeSonstigeCent})`
  const teile: SQL[] = []

  if (/^\d{1,9}$/.test(text)) {
    const n = Number(text)
    teile.push(eq(belege.belegNummer, n))
    // „12" kann auch 12,00 € meinen
    if (n <= 9_999_999) teile.push(sql`abs(${gesamt}) = ${n * 100}`)
    teile.push(sql`${belege.kundeSnapshot}->>'nummer' = ${text}`)
  } else if (/^-?\d{1,7}[.,]\d{1,2}$/.test(text)) {
    const [ganz, rest = ''] = text.replace('-', '').split(/[.,]/)
    const cent = Number(ganz) * 100 + Number(rest.padEnd(2, '0'))
    teile.push(sql`abs(${gesamt}) = ${cent}`)
  }

  // Kundenname: LIKE-Platzhalter im Suchtext wörtlich nehmen
  const muster = `%${text.replace(/[\\%_]/g, m => `\\${m}`)}%`
  teile.push(sql`${belege.kundeSnapshot}->>'bezeichnung' ilike ${muster}`)
  teile.push(sql`${belege.kundeSnapshot}->>'firma' ilike ${muster}`)

  return or(...teile)
}

/**
 * Belege EINER Kasse des Mandanten — mit Zeitraum, Suche und Paging.
 *
 * Mandantentrennung doppelt: Die Route prüft, dass die Kasse zum Mandanten gehört, und die
 * Abfrage verlangt zusätzlich `mandant_id`. `storniertDurch` kommt aus der Datenbank, nicht
 * aus der geladenen Seite — der Stornobeleg kann auf einer anderen Seite stehen.
 */
export async function sucheBelege(db: Db, mandantId: string, filter: BelegSucheFilter): Promise<BelegSeite> {
  const bedingungen: SQL[] = [eq(belege.mandantId, mandantId), eq(belege.kasseId, filter.kasseId)]
  if (filter.von) bedingungen.push(gte(belege.belegDatum, wienerZeitpunkt(filter.von, '00:00')))
  if (filter.bis) bedingungen.push(lt(belege.belegDatum, wienerZeitpunkt(naechsterKalendertag(filter.bis), '00:00')))
  if (filter.kundeId) bedingungen.push(eq(belege.kundeId, filter.kundeId))
  if (filter.typen && filter.typen.length > 0) bedingungen.push(inArray(belege.belegTyp, filter.typen))
  const such = filter.suche ? suchBedingung(filter.suche) : undefined
  if (such) bedingungen.push(such)
  const wo = and(...bedingungen)

  const [rows, [zaehler]] = await Promise.all([
    db.select().from(belege).where(wo)
      .orderBy(desc(belege.belegNummer))
      .limit(filter.limit)
      .offset(filter.offset),
    db.select({ anzahl: count() }).from(belege).where(wo),
  ])

  const ids = rows.filter(r => r.belegTyp === 'Barzahlungsbeleg').map(r => r.id)
  const stornos = ids.length === 0 ? [] : await db
    .select({ id: belege.id, belegNummer: belege.belegNummer, verweisBelegId: belege.verweisBelegId })
    .from(belege)
    .where(and(
      eq(belege.mandantId, mandantId),
      eq(belege.belegTyp, 'Stornobeleg'),
      inArray(belege.verweisBelegId, ids),
    ))
  const stornoVon = new Map(stornos.map(s => [s.verweisBelegId, { id: s.id, belegNummer: s.belegNummer }]))

  const eintraege: BelegListeEintrag[] = rows.map(r => {
    const storno = stornoVon.get(r.id)
    return { ...toDto(r, r.positionen as BelegPosition[]), ...(storno && { storniertDurch: storno }) }
  })
  return { belege: eintraege, gesamt: zaehler?.anzahl ?? 0 }
}

/** Einzelnen Beleg laden (mandanten-scoped) — z. B. für den Rechnungsdruck am KDS. */
export async function holeBeleg(db: Db, belegId: string, mandantId: string): Promise<BelegResponse | null> {
  const [row] = await db
    .select()
    .from(belege)
    .where(and(eq(belege.id, belegId), eq(belege.mandantId, mandantId)))
    .limit(1)
  return row ? toDto(row, row.positionen as BelegPosition[]) : null
}

// ---------------------------------------------------------------------------
// DEP-Export (DEP7 + DEP131)
// ---------------------------------------------------------------------------

export interface DepExportFilter {
  kasseId:   string
  vonDatum?: string | undefined  // YYYY-MM-DD
  bisDatum?: string | undefined  // YYYY-MM-DD
}

export async function erstelleDep7Json(
  db:     Db,
  filter: DepExportFilter,
): Promise<{ json: string; kassenId: string; anzahl: number }> {
  const { rows, kassenId, zertBase64 } = await ladeDepDaten(db, filter)

  // Belege-kompakt = JWS-Compact — aus dem gespeicherten QR-Code umgerechnet
  const dep7 = erstelleDEP7Export(
    rows.map(r => ({ jwsCompact: qrCodeZuJwsCompact(r.maschinenlesbareCode) } as SignedBeleg)),
    { zertifikatDER: Buffer.from(zertBase64, 'base64') },
  )

  return { json: dep7ZuJson(dep7), kassenId, anzahl: rows.length }
}

export async function erstelleDep131Json(
  db:     Db,
  filter: DepExportFilter,
): Promise<{ json: string; kassenId: string; anzahl: number }> {
  const { rows, kassenId } = await ladeDepDaten(db, filter)

  const belegInputs: DEP131BelegInput[] = rows.map(r => ({
    belegNummer:                 r.belegNummer,
    datumUhrzeit:                r.belegDatum,
    belegTyp:                    r.belegTyp as BelegTyp,
    positionen:                  r.positionen as BelegPosition[],
    betraege: {
      normal:      r.betragNormalCent,
      ermaessigt1: r.betragErmaessigt1Cent,
      ermaessigt2: r.betragErmaessigt2Cent,
      ermaessigt3: r.betragErmaessigt3Cent,
      null:        r.betragNullCent,
      besonders:   r.betragBesondersCent,
    },
    zahlung: {
      barCent:      r.summeBarCent,
      karteCent:    r.summeKarteCent,
      sonstigeCent: r.summeSonstigeCent,
    },
    maschinenlesbareCode:        r.maschinenlesbareCode,
    signaturwert:                r.signaturwert,
    umsatzzaehlerVerschluesselt: r.umsatzzaehlerVerschluesselt,
    zertifikatSN:                r.zertifikatSn,
    sigVorbeleg:                 r.sigVorbeleg,
  }))

  const dep131 = erstelleDEP131Export(belegInputs, kassenId)
  return { json: dep131ZuJson(dep131), kassenId, anzahl: rows.length }
}

async function ladeDepDaten(
  db:     Db,
  filter: DepExportFilter,
): Promise<{ rows: typeof belege.$inferSelect[]; kassenId: string; zertBase64: string }> {
  const kasseRows = await db.select().from(kassen).where(eq(kassen.id, filter.kasseId)).limit(1)
  const kasse = kasseRows[0]
  if (!kasse) throw new BelegError(404, 'Kasse nicht gefunden')

  const conditions = [eq(belege.kasseId, filter.kasseId)]
  if (filter.vonDatum) {
    conditions.push(gte(belege.belegDatum, new Date(filter.vonDatum + 'T00:00:00.000Z')))
  }
  if (filter.bisDatum) {
    // Bis einschließlich des angegebenen Tages (00:00 des Folgetags). UTC-Getter:
    // `setDate` rechnet in der Zeitzone des Prozesses — mit TZ=Europe/Vienna wäre
    // der Folgetag an den beiden Umstelltagen um eine Stunde verschoben.
    const bis = new Date(filter.bisDatum + 'T00:00:00.000Z')
    bis.setUTCDate(bis.getUTCDate() + 1)
    conditions.push(lt(belege.belegDatum, bis))
  }

  const rows = await db
    .select()
    .from(belege)
    .where(and(...conditions))
    .orderBy(asc(belege.belegNummer))

  return { rows, kassenId: kasse.kassenId, zertBase64: kasse.seeZertifikatDer }
}

// ---------------------------------------------------------------------------
// DB-Row → DTO
// ---------------------------------------------------------------------------

function toDto(
  row:        typeof belege.$inferSelect,
  positionen: BelegPosition[],
): BelegResponse {
  const betraege = {
    normal:      row.betragNormalCent,
    ermaessigt1: row.betragErmaessigt1Cent,
    ermaessigt2: row.betragErmaessigt2Cent,
    ermaessigt3: row.betragErmaessigt3Cent,
    null:        row.betragNullCent,
    besonders:   row.betragBesondersCent,
  }
  const gesamtbetragCent =
    betraege.normal + betraege.ermaessigt1 + betraege.ermaessigt2 + betraege.ermaessigt3 + betraege.null + betraege.besonders

  return {
    id:                          row.id,
    belegNummer:                 row.belegNummer,
    belegDatum:                  row.belegDatum.toISOString(),
    belegTyp:                    row.belegTyp,
    betraege,
    summeBarCent:                row.summeBarCent,
    summeKarteCent:              row.summeKarteCent,
    summeSonstigeCent:           row.summeSonstigeCent,
    gesamtbetragCent,
    positionen,
    ...(row.verweisBelegId && { verweisBelegId: row.verweisBelegId }),
    ...(row.kundeSnapshot != null ? { kunde: row.kundeSnapshot as KundeSnapshot } : {}),
    zertifikatSn:                row.zertifikatSn,
    sigVorbeleg:                 row.sigVorbeleg,
    signaturwert:                row.signaturwert,
    umsatzzaehlerVerschluesselt: row.umsatzzaehlerVerschluesselt,
    maschinenlesbareCode:        row.maschinenlesbareCode,
    createdAt:                   row.createdAt.toISOString(),
  }
}
