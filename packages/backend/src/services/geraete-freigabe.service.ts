/**
 * Gerätefreigabe — für Kassen, die über das Internet erreichbar sind (GERAETE_FREIGABE=true, ops/zentral).
 *
 * Im Lokal schützt das WLAN die Anmeldung; im Internet könnte jeder PINs raten. Deshalb nimmt der Server dort nur
 * Anmeldungen von Geräten an, die ein Admin einmal freigegeben hat:
 *
 *   - Ein Admin erzeugt unter Einstellungen → Geräte einen 6-stelligen Code, das neue Gerät löst ihn ein und bekommt
 *     sein Geräte-Merkmal (auth/geraet-vertrauen.ts). Der Code ersetzt KEINE Anmeldung, er erlaubt sie nur.
 *   - Das ERSTE Gerät eines Betriebs gibt sich frei, sobald sich ein Admin mit E-Mail und Passwort anmeldet.
 *   - Jede Anmeldung (JWT) trägt die Geräte-ID. Sperrt der Admin das Gerät, gilt sie ab der nächsten Anfrage nicht
 *     mehr, und offene Ereignis-Ströme werden sofort geschlossen.
 *   - Küchenbildschirme zählen ebenso (art 'kds'): ihr Zugang läuft sonst zehn Jahre und wäre nicht widerrufbar.
 *
 * Ausgeschaltet (Standard, Kassen vor Ort) tut jede Funktion nichts und liest die Datenbank nicht.
 *
 * Der Zwischenspeicher liegt im Prozess — es läuft genau ein Backend (wie bei services/pin-bremse.ts). Er verfällt nach
 * einer Minute, damit auch eine Sperre direkt in der Datenbank greift.
 */

import { createHmac, randomInt } from 'node:crypto'
import { and, desc, eq, gt, isNull, lt, or } from 'drizzle-orm'
import type { FastifyReply } from 'fastify'
import { GERAET_FREIGABE_CODE, type AppGeraet, type GeraeteArt } from '@kassa/shared'
import type { GeraetVertrauen } from '../auth/geraet-vertrauen.js'
import type { JwtPayload } from '../auth/jwt.js'
import type { Db } from '../db/client.js'
import { appGeraete, geraeteCodes, geraeteSchluessel, mandanten } from '../db/schema.js'

export const CODE_GUELTIG_MS = 10 * 60_000
/** So viele falsche Codes nimmt die ganze Kassa je Zeitfenster an (Chance je Fenster und offenem Code: 1 zu 10 000). */
export const MAX_FEHLVERSUCHE = 100

const CACHE_MS         = 60_000
const AKTIV_MELDUNG_MS = 60_000

export class GeraetNichtFreigegebenError extends Error {
  constructor() {
    super('Dieses Gerät ist noch nicht freigegeben. Ein Administrator erzeugt den Code unter Einstellungen → Geräte.')
  }
}

export function sendeGeraetNichtFreigegeben(reply: FastifyReply, err: GeraetNichtFreigegebenError): FastifyReply {
  return reply.status(403).send({ fehler: err.message, code: GERAET_FREIGABE_CODE })
}

export type EinloeseErgebnis =
  | { ok: true; geraetId: string; mandantId: string }
  | { ok: false; grund: 'unbekannt' | 'zu_viele' }

export interface GeraeteFreigabeOptionen {
  db:        Db
  aktiv:     boolean
  jwtSecret: string
  /** Nur Tests stellen die Uhr */
  jetzt?:    () => number
}

export class GeraeteFreigabe {
  readonly aktiv: boolean
  private readonly db: Db
  private readonly schluessel: Buffer
  private readonly jetzt: () => number
  /** Freigegebene Geräte: `mandantId/geraetId` → gültig bis */
  private readonly cache = new Map<string, number>()
  /** In diesem Prozess gesperrt — schlägt den Zwischenspeicher, auch wenn gerade noch eine Prüfung lief */
  private readonly gesperrt = new Set<string>()
  private readonly beobachter = new Map<string, Set<() => void>>()
  private fehlversuche = 0
  private fensterStart = 0

  constructor(opts: GeraeteFreigabeOptionen) {
    this.db         = opts.db
    this.aktiv      = opts.aktiv
    this.jetzt      = opts.jetzt ?? Date.now
    this.schluessel = createHmac('sha256', opts.jwtSecret).update('kassa/geraete-code/v1').digest()
  }

  private hash(code: string): string {
    return createHmac('sha256', this.schluessel).update(code).digest('hex')
  }

  /**
   * Darf sich auf diesem Gerät jemand anmelden? Liefert die Geräte-ID für Merkmal und JWT; wirft sonst
   * GeraetNichtFreigegebenError. Beim PIN VOR der PIN-Prüfung aufrufen, damit ein fremdes Gerät gar nicht raten kann.
   *
   * @param opts.erstesGeraet Admin, der sich gerade mit E-Mail und Passwort ausgewiesen hat: Hat der Betrieb noch gar
   *                          kein Gerät, wird seines freigegeben — sonst käme nach der Einrichtung niemand hinein.
   */
  async fuerAnmeldung(
    mandantId: string,
    vertrauen: GeraetVertrauen | null,
    opts: { erstesGeraet: boolean },
  ): Promise<string | undefined> {
    if (!this.aktiv) return vertrauen?.geraetId
    if (vertrauen && await this.gilt(vertrauen.geraetId, mandantId)) return vertrauen.geraetId
    if (opts.erstesGeraet) {
      const id = await this.erstesGeraetAnlegen(mandantId)
      if (id) return id
    }
    throw new GeraetNichtFreigegebenError()
  }

  private async erstesGeraetAnlegen(mandantId: string): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      // Mandanten-Zeile sperren: zwei gleichzeitige Anmeldungen ergeben nicht zwei „erste" Geräte
      await tx.select({ id: mandanten.id }).from(mandanten).where(eq(mandanten.id, mandantId)).for('update')
      // Auch gesperrte Geräte zählen: „alle gesperrt" darf nicht wieder jeden hereinlassen
      const [vorhanden] = await tx.select({ id: appGeraete.id }).from(appGeraete)
        .where(eq(appGeraete.mandantId, mandantId)).limit(1)
      if (vorhanden) return null
      const [neu] = await tx.insert(appGeraete).values({ mandantId, name: 'Erstes Gerät' }).returning({ id: appGeraete.id })
      return neu!.id
    })
  }

  /** Gehört die Anmeldung zu einem freigegebenen Gerät? (bei jeder Anfrage; Scanner am Einlass prüfen sich selbst) */
  async erlaubt(payload: Pick<JwtPayload, 'mandantId' | 'typ' | 'geraetId'>): Promise<boolean> {
    if (!this.aktiv || payload.typ === 'einlass_geraet') return true
    return !!payload.geraetId && this.gilt(payload.geraetId, payload.mandantId)
  }

  private async gilt(geraetId: string, mandantId: string): Promise<boolean> {
    if (this.gesperrt.has(geraetId)) return false
    const schluessel = `${mandantId}/${geraetId}`
    if ((this.cache.get(schluessel) ?? 0) > this.jetzt()) return true

    const zeit = this.jetzt()
    const [g] = await this.db.select({ id: appGeraete.id }).from(appGeraete).where(and(
      eq(appGeraete.id, geraetId), eq(appGeraete.mandantId, mandantId), isNull(appGeraete.widerrufenAt),
    )).limit(1)
    // „Gilt nicht" wird nie gemerkt: ein gerade freigegebenes Gerät muss sofort hineinkommen
    if (!g) return false

    await this.db.update(appGeraete).set({ zuletztAktivAt: new Date(zeit) }).where(and(
      eq(appGeraete.id, geraetId),
      or(isNull(appGeraete.zuletztAktivAt), lt(appGeraete.zuletztAktivAt, new Date(zeit - AKTIV_MELDUNG_MS))),
    ))
    // Während der Abfragen gesperrt?
    if (this.gesperrt.has(geraetId)) return false
    if (this.cache.size >= 5_000) this.cache.clear()
    this.cache.set(schluessel, zeit + CACHE_MS)
    return true
  }

  /** Ruft `beenden` auf, sobald das Gerät gesperrt wird (offene SSE-Ströme). Rückgabe: wieder abmelden. */
  beobachte(geraetId: string | undefined, beenden: () => void): () => void {
    if (!this.aktiv || !geraetId) return () => {}
    if (this.gesperrt.has(geraetId)) { beenden(); return () => {} }
    const menge = this.beobachter.get(geraetId) ?? new Set<() => void>()
    menge.add(beenden)
    this.beobachter.set(geraetId, menge)
    return () => {
      menge.delete(beenden)
      if (menge.size === 0) this.beobachter.delete(geraetId)
    }
  }

  async liste(mandantId: string, eigenes: string | undefined): Promise<AppGeraet[]> {
    const zeilen = await this.db.select({ g: appGeraete, schluessel: geraeteSchluessel.geraetId }).from(appGeraete)
      .leftJoin(geraeteSchluessel, eq(geraeteSchluessel.geraetId, appGeraete.id))
      .where(eq(appGeraete.mandantId, mandantId)).orderBy(desc(appGeraete.erstelltAt))
    return zeilen.map(({ g, schluessel }) => ({
      id:             g.id,
      name:           g.name,
      art:            g.art as GeraeteArt,
      erstelltAt:     g.erstelltAt.toISOString(),
      zuletztAktivAt: g.zuletztAktivAt?.toISOString() ?? null,
      gesperrtAt:     g.widerrufenAt?.toISOString() ?? null,
      hatSchluessel:  schluessel !== null,
      dieses:         g.id === eigenes,
    }))
  }

  async sperren(mandantId: string, geraetId: string): Promise<{ name: string } | null> {
    const [g] = await this.db.update(appGeraete).set({ widerrufenAt: new Date(this.jetzt()) }).where(and(
      eq(appGeraete.id, geraetId), eq(appGeraete.mandantId, mandantId), isNull(appGeraete.widerrufenAt),
    )).returning({ name: appGeraete.name })
    if (!g) return null
    this.gesperrt.add(geraetId)
    this.cache.delete(`${mandantId}/${geraetId}`)
    for (const beenden of [...(this.beobachter.get(geraetId) ?? [])]) beenden()
    return g
  }

  async codeErzeugen(mandantId: string, name: string, art: GeraeteArt): Promise<{ code: string; gueltigBis: Date }> {
    await this.db.delete(geraeteCodes).where(lt(geraeteCodes.gueltigBis, new Date(this.jetzt())))
    const gueltigBis = new Date(this.jetzt() + CODE_GUELTIG_MS)
    for (let versuch = 0; versuch < 10; versuch++) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
      const neu = await this.db.insert(geraeteCodes)
        .values({ mandantId, name, art, codeHash: this.hash(code), gueltigBis })
        .onConflictDoNothing().returning({ id: geraeteCodes.id })
      if (neu.length > 0) return { code, gueltigBis }
    }
    throw new Error('Kein freier Geräte-Code gefunden')
  }

  /**
   * Einen vom Serviceportal erzeugten Code hinterlegen (Portal-Auftrag „geraete-code"). Gilt wie ein hier erzeugter:
   * zehn Minuten ab jetzt, einmal. false = derselbe Code liegt schon offen (ein zweiter Auftrag mit demselben Code).
   */
  async codeHinterlegen(mandantId: string, code: string, name: string): Promise<{ ok: boolean; gueltigBis: Date }> {
    await this.db.delete(geraeteCodes).where(lt(geraeteCodes.gueltigBis, new Date(this.jetzt())))
    const gueltigBis = new Date(this.jetzt() + CODE_GUELTIG_MS)
    const neu = await this.db.insert(geraeteCodes)
      .values({ mandantId, name, art: 'app', codeHash: this.hash(code), gueltigBis })
      .onConflictDoNothing().returning({ id: geraeteCodes.id })
    return { ok: neu.length > 0, gueltigBis }
  }

  /** Code einlösen: verbraucht ihn und gibt das Gerät frei — beides oder keines. */
  async einloesen(code: string, art: GeraeteArt): Promise<EinloeseErgebnis> {
    const zeit = this.jetzt()
    if (zeit - this.fensterStart > CODE_GUELTIG_MS) { this.fensterStart = zeit; this.fehlversuche = 0 }
    if (this.fehlversuche >= MAX_FEHLVERSUCHE) return { ok: false, grund: 'zu_viele' }
    // Vorab zählen: ein Schwall gleichzeitiger Anfragen bekommt nicht mehr Versuche
    this.fehlversuche++

    const ergebnis = await this.db.transaction(async (tx) => {
      const [c] = await tx.delete(geraeteCodes).where(and(
        eq(geraeteCodes.codeHash, this.hash(code)), eq(geraeteCodes.art, art), gt(geraeteCodes.gueltigBis, new Date(zeit)),
      )).returning()
      if (!c) return null
      const [g] = await tx.insert(appGeraete)
        .values({ mandantId: c.mandantId, name: c.name, art: c.art }).returning({ id: appGeraete.id })
      return { geraetId: g!.id, mandantId: c.mandantId }
    })
    if (!ergebnis) return { ok: false, grund: 'unbekannt' }
    this.fehlversuche--
    return { ok: true, ...ergebnis }
  }
}
