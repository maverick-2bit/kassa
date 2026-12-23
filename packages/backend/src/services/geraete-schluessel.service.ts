/**
 * Geräte-Schlüssel (WebAuthn/Passkey) — Ergänzung zur Gerätefreigabe (geraete-freigabe.service.ts).
 *
 * Das Geräte-Merkmal liegt im Browserspeicher, und den räumen Aufräumprogramme (CCleaner …) leer. Dagegen kann die
 * Seite nichts tun. Der Schlüssel dagegen liegt beim Betriebssystem (Windows Hello, Face ID, Fingerabdruck): Ist der
 * Speicher leer, weist sich das Gerät damit aus und bekommt das Merkmal DESSELBEN freigegebenen Geräts zurück.
 *
 *   - Einrichten darf nur ein Admin, angemeldet am freigegebenen Gerät. Je Gerät gilt ein Schlüssel.
 *   - Er ersetzt KEINE Anmeldung: E-Mail/Passwort oder PIN braucht es danach wie nach einem Einrichtungs-Code.
 *   - Sperrt der Admin das Gerät, ist auch der Schlüssel wertlos.
 *
 * Aufgaben (Challenges) werden signiert statt gespeichert: Die öffentliche Route kann so den Speicher nicht füllen.
 * Verbrauchte merkt sich der Prozess bis zum Ablauf — es läuft genau ein Backend (wie bei services/pin-bremse.ts).
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { Db } from '../db/client.js'
import { appGeraete, geraeteSchluessel, mandanten } from '../db/schema.js'

export const AUFGABE_GUELTIG_MS = 5 * 60_000

const ZUFALL_BYTES = 16
const ZEIT_BYTES   = 8
const MAC_BYTES    = 32

export type SchluesselErgebnis =
  | { ok: true; geraetId: string; mandantId: string }
  /** 'unbekannt' = am Server gibt es den Schlüssel nicht (mehr) oder das Gerät ist gesperrt */
  | { ok: false; grund: 'unbekannt' | 'ungueltig' }

export interface GeraeteSchluesselOptionen {
  db:        Db
  jwtSecret: string
  /** Adresse der Kassa (services/basis-url.ts) — der Schlüssel gilt nur für sie */
  basisUrl:  string | null
  /** Nur Tests stellen die Uhr */
  jetzt?:    () => number
}

/** Browser erlauben Schlüssel nur über https (oder localhost) und nie für eine IP-Adresse. */
export function schluesselHost(basisUrl: string | null): string | null {
  if (!basisUrl) return null
  const { protocol, hostname } = new URL(basisUrl)
  if (hostname === 'localhost') return hostname
  if (protocol !== 'https:' || /^[\d.]+$/.test(hostname) || hostname.includes(':')) return null
  return hostname
}

export class GeraeteSchluesselDienst {
  /** Host der Kassa; null = hier nicht möglich (kein https, IP-Adresse) */
  private readonly host: string | null
  private readonly origin: string
  private readonly db: Db
  private readonly schluessel: Buffer
  private readonly jetzt: () => number
  /** Verbrauchte Aufgaben → Ablauf */
  private readonly verbraucht = new Map<string, number>()

  constructor(opts: GeraeteSchluesselOptionen) {
    this.db         = opts.db
    this.host       = schluesselHost(opts.basisUrl)
    this.origin     = opts.basisUrl ?? ''
    this.jetzt      = opts.jetzt ?? Date.now
    this.schluessel = createHmac('sha256', opts.jwtSecret).update('kassa/geraete-schluessel/v1').digest()
  }

  get moeglich(): boolean { return this.host !== null }

  private mac(rumpf: Buffer, zweck: string): Buffer {
    return createHmac('sha256', this.schluessel).update(rumpf).update(zweck).digest()
  }

  private neueAufgabe(zweck: string): Uint8Array<ArrayBuffer> {
    const zeit = Buffer.alloc(ZEIT_BYTES)
    zeit.writeBigUInt64BE(BigInt(this.jetzt() + AUFGABE_GUELTIG_MS))
    const rumpf = Buffer.concat([randomBytes(ZUFALL_BYTES), zeit])
    return new Uint8Array(Buffer.concat([rumpf, this.mac(rumpf, zweck)]))
  }

  /** Selbst ausgestellt, für diesen Zweck, nicht abgelaufen, noch nicht benutzt? Verbraucht sie dabei. */
  private aufgabeGilt(aufgabe: string, zweck: string): boolean {
    const roh = Buffer.from(aufgabe, 'base64url')
    if (roh.length !== ZUFALL_BYTES + ZEIT_BYTES + MAC_BYTES) return false
    const rumpf = roh.subarray(0, ZUFALL_BYTES + ZEIT_BYTES)
    if (!timingSafeEqual(roh.subarray(ZUFALL_BYTES + ZEIT_BYTES), this.mac(rumpf, zweck))) return false
    const jetzt  = this.jetzt()
    const ablauf = Number(rumpf.readBigUInt64BE(ZUFALL_BYTES))
    // Schlüssel aus den Bytes, nicht aus dem Text: base64url hat mehrere Schreibweisen für dasselbe
    const merker = rumpf.toString('hex')
    if (ablauf <= jetzt || this.verbraucht.has(merker)) return false
    for (const [k, bis] of this.verbraucht) if (bis <= jetzt) this.verbraucht.delete(k)
    this.verbraucht.set(merker, ablauf)
    return true
  }

  /** Schritt 1 am angemeldeten, freigegebenen Gerät. null = Gerät gibt es nicht (mehr). */
  async einrichtenOptionen(mandantId: string, geraetId: string): Promise<PublicKeyCredentialCreationOptionsJSON | null> {
    if (!this.host) return null
    const [g] = await this.db.select({ name: appGeraete.name, firma: mandanten.firmenname })
      .from(appGeraete).innerJoin(mandanten, eq(mandanten.id, appGeraete.mandantId))
      .where(this.offenesGeraet(mandantId, geraetId)).limit(1)
    if (!g) return null
    return generateRegistrationOptions({
      rpName:          'Kassa',
      rpID:            this.host,
      userName:        `${g.firma} – ${g.name}`,
      userDisplayName: `${g.firma} – ${g.name}`,
      // Je Gerät eine Kennung: noch einmal einrichten überschreibt den alten Schlüssel, statt einen zweiten anzulegen
      userID:          new Uint8Array(Buffer.from(geraetId.replaceAll('-', ''), 'hex')),
      challenge:       this.neueAufgabe(`einrichten/${geraetId}`),
      attestationType: 'none',
      // Der Schlüssel soll in DIESEM Gerät liegen, nicht auf einem Stick oder Handy daneben
      preferredAuthenticatorType: 'localDevice',
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        // Auffindbar ohne Kennung: Nach dem Leeren weiß der Browser nicht mehr, welcher Schlüssel es war
        residentKey:             'required',
        userVerification:        'required',
      },
    })
  }

  /** Schritt 2: Antwort des Geräts prüfen und den öffentlichen Schlüssel merken (ersetzt einen früheren). */
  async einrichten(mandantId: string, geraetId: string, antwort: RegistrationResponseJSON): Promise<boolean> {
    if (!this.host) return false
    const e = await verifyRegistrationResponse({
      response:                antwort,
      expectedChallenge:       (a) => this.aufgabeGilt(a, `einrichten/${geraetId}`),
      expectedOrigin:          this.origin,
      expectedRPID:            this.host,
      requireUserVerification: true,
    }).catch(() => null)
    if (!e?.verified) return false

    const { id, publicKey, counter } = e.registrationInfo.credential
    return this.db.transaction(async (tx) => {
      // Zeile sperren: zwei gleichzeitige Einrichtungen ergeben einen Schlüssel, und eine Sperre dazwischen zählt
      const [g] = await tx.select({ id: appGeraete.id }).from(appGeraete)
        .where(this.offenesGeraet(mandantId, geraetId)).for('update')
      if (!g) return false
      await tx.delete(geraeteSchluessel).where(eq(geraeteSchluessel.geraetId, geraetId))
      const neu = await tx.insert(geraeteSchluessel).values({
        geraetId, mandantId, credentialId: id, publicKey: Buffer.from(publicKey).toString('base64url'), zaehler: counter,
        erstelltAt: new Date(this.jetzt()),
      }).onConflictDoNothing().returning({ id: geraeteSchluessel.geraetId })
      if (neu.length === 0) tx.rollback()
      return true
    })
  }

  /** Öffentlich, Schritt 1 am Gerät mit leerem Speicher. Verrät nichts: Es stehen keine Schlüssel darin. */
  async ausweisenOptionen(): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
    if (!this.host) return null
    const optionen = await generateAuthenticationOptions({
      rpID: this.host, challenge: this.neueAufgabe('ausweisen'), userVerification: 'required',
    })
    return { ...optionen, hints: ['client-device'] }
  }

  /** Öffentlich, Schritt 2: Welches freigegebene Gerät weist sich hier aus? */
  async ausweisen(antwort: AuthenticationResponseJSON): Promise<SchluesselErgebnis> {
    if (!this.host) return { ok: false, grund: 'ungueltig' }
    const [s] = await this.db.select({
      geraetId: geraeteSchluessel.geraetId, mandantId: geraeteSchluessel.mandantId,
      publicKey: geraeteSchluessel.publicKey, zaehler: geraeteSchluessel.zaehler,
    }).from(geraeteSchluessel).innerJoin(appGeraete, eq(appGeraete.id, geraeteSchluessel.geraetId))
      .where(and(eq(geraeteSchluessel.credentialId, antwort.id), isNull(appGeraete.widerrufenAt))).limit(1)
    if (!s) return { ok: false, grund: 'unbekannt' }

    const e = await verifyAuthenticationResponse({
      response:                antwort,
      expectedChallenge:       (a) => this.aufgabeGilt(a, 'ausweisen'),
      expectedOrigin:          this.origin,
      expectedRPID:            this.host,
      requireUserVerification: true,
      credential: { id: antwort.id, publicKey: new Uint8Array(Buffer.from(s.publicKey, 'base64url')), counter: s.zaehler },
    }).catch(() => null)
    if (!e?.verified) return { ok: false, grund: 'ungueltig' }

    await this.db.update(geraeteSchluessel)
      .set({ zaehler: e.authenticationInfo.newCounter, zuletztBenutztAt: new Date(this.jetzt()) })
      .where(eq(geraeteSchluessel.geraetId, s.geraetId))
    return { ok: true, geraetId: s.geraetId, mandantId: s.mandantId }
  }

  private offenesGeraet(mandantId: string, geraetId: string) {
    return and(
      eq(appGeraete.id, geraetId), eq(appGeraete.mandantId, mandantId),
      eq(appGeraete.art, 'app'), isNull(appGeraete.widerrufenAt),
    )
  }
}
