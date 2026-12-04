/**
 * Kassen-Informationen (Status, Zertifikats-Ablauf, Jahresbeleg-Fälligkeit).
 */

import type { FastifyPluginAsync } from 'fastify'
import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import { belege, kassen, mandanten } from '../db/schema.js'
import { z } from 'zod'
import { FinanzOnlineCredentialsSchema, KasseBezeichnungUpdateSchema, SeeConfigUpdateSchema, WeitereKasseInputSchema, istErlaubteAtrustBasisUrl, type KasseListeItem, type WeitereKasseResponse } from '@kassa/shared'
import { ATrustHsmEinheit, ATrustHsmError, erneuereSoftwareZertifikat } from '@kassa/rksv'
import { gibKarteFrei } from '../services/karten-sperre.js'
import { pruefeKartenbruecke, pruefeSignaturkarte as pruefeSignaturkarteService, type KartenPruefung } from '../services/signatur-einrichtung.service.js'
import { X509Certificate } from 'node:crypto'
import { decryptPrivateKey, encryptPrivateKey } from '../crypto/master-key.js'
import { legeWeitereKasseAn } from '../services/kasse.service.js'
import type { SetupServiceDeps } from '../services/setup.service.js'
import { BelegError, fiskalisierungsProblem, nimmKasseAusserBetrieb, type BelegServiceDeps } from '../services/beleg.service.js'
import { uuidParam } from './uuid-param.js'

export interface KasseRouteOptions { db: Db; setupDeps: SetupServiceDeps; belegDeps: BelegServiceDeps; config: Pick<Config, 'NODE_ENV'> }

const MS_PRO_TAG = 1000 * 60 * 60 * 24

export const kasseRoute: FastifyPluginAsync<KasseRouteOptions> = async (fastify, opts) => {
  const auth = { onRequest: [fastify.authenticate] }

  /** Nur Admins oder Benutzer mit „einstellungen"-Berechtigung dürfen Kassen verwalten. */
  const darfVerwalten = (u: { rolle: string; berechtigungen: string[] }) =>
    u.rolle === 'admin' || u.berechtigungen.includes('einstellungen')

  /**
   * GET /kassen/auswahl?mandantId= — ÖFFENTLICH.
   *
   * Bootstrap für die Kellner-App: Ein frisches Handy hat noch kein Token,
   * muss aber vor dem allerersten PIN-Login seine Kasse wählen können (der
   * PIN-Login selbst verlangt eine kasseId). Der bisherige Weg über das
   * auth-geschützte GET /kassen war für neue Geräte eine Sackgasse: 401 →
   * leere Liste → totes PIN-Feld.
   *
   * Bewusst minimal: nur id + Anzeigename aktiver Kassen, erreichbar nur mit
   * der (nicht erratbaren) mandantId aus dem Einrichtungs-QR — dieselbe
   * Vertraulichkeitsstufe wie die kasseId in den öffentlichen Terminal-/
   * Abholmonitor-URLs.
   */
  fastify.get('/kassen/auswahl', async (request, reply) => {
    const q = z.object({ mandantId: z.string().guid() }).safeParse(request.query)
    if (!q.success) return reply.status(400).send({ fehler: 'mandantId fehlt oder ungültig' })

    const rows = await opts.db
      .select({ id: kassen.id, bezeichnung: kassen.bezeichnung, kassenId: kassen.kassenId })
      .from(kassen)
      .where(and(eq(kassen.mandantId, q.data.mandantId), eq(kassen.status, 'aktiv')))
      .orderBy(asc(kassen.kassenId))

    return reply.send(rows.map(r => ({ id: r.id, bezeichnung: r.bezeichnung || r.kassenId })))
  })

  /**
   * GET /kassen
   * Alle Kassen des Mandanten — für Verwaltung und Kassen-Umschalter.
   */
  fastify.get('/kassen', auth, async (request, reply) => {
    const rows = await opts.db
      .select({
        id:               kassen.id,
        kassenId:         kassen.kassenId,
        bezeichnung:      kassen.bezeichnung,
        status:           kassen.status,
        umgebung:         kassen.umgebung,
        seeGueltigBis:    kassen.seeGueltigBis,
        beiFoRegistriert: kassen.bei_fo_registriert,
        ausserBetriebAm:  kassen.ausserBetriebAm,
      })
      .from(kassen)
      .where(eq(kassen.mandantId, request.user.mandantId))
      .orderBy(asc(kassen.createdAt))

    const liste: KasseListeItem[] = rows.map(r => ({
      id:               r.id,
      kassenId:         r.kassenId,
      bezeichnung:      r.bezeichnung,
      status:           r.status,
      umgebung:         r.umgebung,
      seeGueltigBis:    r.seeGueltigBis.toISOString(),
      beiFoRegistriert: r.beiFoRegistriert,
      ausserBetriebAm:  r.ausserBetriebAm ? r.ausserBetriebAm.toISOString() : null,
    }))
    return reply.send(liste)
  })

  /**
   * POST /kassen/:id/ausser-betrieb
   * RKSV-konforme Stilllegung: Schlussbeleg + status='ausser_betrieb',
   * optional FinanzOnline-Abmeldung (Zugangsdaten pro Aufruf, nie gespeichert).
   */
  fastify.post('/kassen/:id/ausser-betrieb', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const id = uuidParam(request.params)
    const body = z.object({
      credentials: FinanzOnlineCredentialsSchema.optional(),
    }).safeParse(request.body ?? {})
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    // Ownership-Check
    const [check] = await opts.db
      .select({ id: kassen.id })
      .from(kassen)
      .where(and(eq(kassen.id, id), eq(kassen.mandantId, request.user.mandantId)))
      .limit(1)
    if (!check) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    try {
      const ergebnis = await nimmKasseAusserBetrieb(id, body.data.credentials, opts.belegDeps)
      return reply.send(ergebnis)
    } catch (err) {
      if (err instanceof BelegError) {
        return reply.status(err.httpStatus).send({ fehler: err.message })
      }
      throw err
    }
  })

  /**
   * POST /kassen
   * Weitere Registrierkasse für den Mandanten anlegen (eigene SEE + Startbeleg).
   */
  fastify.post('/kassen', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const parsed = WeitereKasseInputSchema.safeParse(request.body)
    if (!parsed.success) {
      const meldung = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')
      const response: WeitereKasseResponse = {
        erfolgreich: false,
        schritte: [{ schritt: 'eingabe-validierung', status: 'fehler', meldung, zeitstempel: new Date().toISOString() }],
        fehler: meldung,
      }
      return reply.status(400).send(response)
    }

    try {
      const result = await legeWeitereKasseAn(request.user.mandantId, parsed.data, opts.setupDeps)
      return reply.status(result.erfolgreich ? 201 : 400).send(result)
    } catch (err) {
      // Erwartbare Fehler kommen als erfolgreich=false mit Schritten — das hier ist
      // DB/Krypto: Einzelheiten (SQL, Parameter) nur ins Log
      fastify.log.error({ err }, 'Kasse anlegen unerwartet fehlgeschlagen')
      const meldung = 'Interner Serverfehler'
      const response: WeitereKasseResponse = {
        erfolgreich: false,
        schritte: [{ schritt: 'eingabe-validierung', status: 'fehler', meldung, zeitstempel: new Date().toISOString() }],
        fehler: meldung,
      }
      return reply.status(500).send(response)
    }
  })

  /**
   * GET /kassen/:id/status
   * Ablauf-Datum des SEE-Zertifikats — Frontend kann rechtzeitig warnen.
   */
  fastify.get('/kassen/:id/status', auth, async (request, reply) => {
    const id          = uuidParam(request.params)
    const mandantId   = request.user.mandantId

    const [kasse] = await opts.db
      .select({
        id:              kassen.id,
        kassenId:        kassen.kassenId,
        bezeichnung:     kassen.bezeichnung,
        seeGueltigBis:   kassen.seeGueltigBis,
        beiFoRegistriert: kassen.bei_fo_registriert,
        status:          kassen.status,
      })
      .from(kassen)
      .where(and(eq(kassen.id, id), eq(kassen.mandantId, mandantId)))
      .limit(1)

    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    const now          = new Date()
    const restMs       = kasse.seeGueltigBis.getTime() - now.getTime()
    const restTage     = Math.floor(restMs / MS_PRO_TAG)
    const abgelaufen   = restMs <= 0

    return reply.send({
      kasseId:         kasse.kassenId,
      bezeichnung:     kasse.bezeichnung,
      status:          kasse.status,
      seeGueltigBis:   kasse.seeGueltigBis.toISOString(),
      seeRestTage:     Math.max(0, restTage),
      seeAbgelaufen:   abgelaufen,
    })
  })

  /**
   * GET /kassen/:kasseId/jahresbeleg-status
   *
   * Prüft, ob für die Kasse bereits ein Jahresbeleg im aktuellen Kalenderjahr
   * (Wiener Ortszeit) erstellt wurde.  Wird vom Frontend für den
   * Jahresbeleg-Fälligkeits-Banner verwendet.
   */
  fastify.get('/kassen/:kasseId/jahresbeleg-status', auth, async (request, reply) => {
    const kasseId     = uuidParam(request.params, 'kasseId')
    const mandantId   = request.user.mandantId

    // Ownership-Check + Jahre in Wiener Ortszeit (konsistent zur Beleg-Abfrage)
    const [kasse] = await opts.db
      .select({
        id:            kassen.id,
        erstelltJahr:  sql<number>`EXTRACT(YEAR FROM (${kassen.createdAt} AT TIME ZONE 'Europe/Vienna'))::int`,
        aktuellesJahr: sql<number>`EXTRACT(YEAR FROM (now() AT TIME ZONE 'Europe/Vienna'))::int`,
      })
      .from(kassen)
      .where(and(eq(kassen.id, kasseId), eq(kassen.mandantId, mandantId)))
      .limit(1)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    // Der Jahresbeleg (letzter Monatsbeleg des Kalenderjahres) wird erst NACH
    // Ablauf eines Kalenderjahres fällig — Prüf-/Erstellungsfrist reicht in die
    // ersten Tage des Folgejahres. Er ist also für das VORJAHR fällig, und nur
    // wenn die Kasse in diesem Vorjahr bereits bestand. Eine im laufenden Jahr
    // angelegte Kasse braucht noch keinen Jahresbeleg (kein Fehlalarm).
    const vorjahr = kasse.aktuellesJahr - 1

    if (kasse.erstelltJahr > vorjahr) {
      return reply.send({ jahr: vorjahr, jahresbelegFaellig: false, jahresbelegErstelltAm: null })
    }

    const rows = await opts.db
      .select({ id: belege.id, belegDatum: belege.belegDatum })
      .from(belege)
      .where(and(
        eq(belege.kasseId, kasseId),
        eq(belege.belegTyp, 'Jahresbeleg'),
        sql`EXTRACT(YEAR FROM (${belege.belegDatum} AT TIME ZONE 'Europe/Vienna')) = ${vorjahr}`,
      ))
      .orderBy(desc(belege.belegDatum))
      .limit(1)

    const letzter = rows[0] ?? null

    return reply.send({
      jahr:                   vorjahr,
      jahresbelegFaellig:     letzter === null,
      jahresbelegErstelltAm:  letzter?.belegDatum.toISOString() ?? null,
    })
  })

  /**
   * PATCH /kassen/:id/bezeichnung
   * Kassenbezeichnung (Anzeigename) aktualisieren.
   */
  fastify.patch('/kassen/:id/bezeichnung', auth, async (request, reply) => {
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const id = uuidParam(request.params)

    const body = KasseBezeichnungUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    // Ownership-Check
    const [check] = await opts.db
      .select({ id: kassen.id })
      .from(kassen)
      .where(and(eq(kassen.id, id), eq(kassen.mandantId, request.user.mandantId)))
      .limit(1)
    if (!check) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    const [updated] = await opts.db
      .update(kassen)
      .set({ bezeichnung: body.data.bezeichnung })
      .where(eq(kassen.id, id))
      .returning({ id: kassen.id, bezeichnung: kassen.bezeichnung })

    return reply.send(updated)
  })

  // ---------------------------------------------------------------------------
  // Signaturerstellungseinheit (SEE): Software (Dev) oder A-Trust a.sign RK HSM
  // ---------------------------------------------------------------------------

  const ladeKasse = async (id: string, mandantId: string) => {
    const [kasse] = await opts.db
      .select()
      .from(kassen)
      .where(and(eq(kassen.id, id), eq(kassen.mandantId, mandantId)))
      .limit(1)
    return kasse
  }

  /** Dieselbe Adresse (Schreibweise egal: Groß/Klein, Schrägstrich am Ende)? */
  const gleicheAdresse = (a: string, b: string | null): boolean => {
    const norm = (s: string) => { try { return new URL(s).href.replace(/[/]+$/, '') } catch { return s.trim() } }
    return b !== null && norm(a) === norm(b)
  }

  /**
   * A-Trust-Zugang aus Update-Body + gespeicherten Werten aufloesen.
   *
   * Benutzer UND Passwort gehen an die Basis-URL — darum
   *  - nur A-Trust-Server als Ziel (in Entwicklung/Tests zusaetzlich der eigene Rechner fuer Mock-Server);
   *    geprueft wird die WIRKSAME Adresse, auch eine bereits gespeicherte
   *  - wer die Adresse aendert, gibt das Passwort NEU ein: das gespeicherte Passwort wird nie an eine
   *    neue Adresse geschickt (sonst reichte "nur die URL aendern", um es abzugreifen)
   */
  const atrustZugang = (
    kasse: typeof kassen.$inferSelect,
    body: { atrustBasisUrl?: string | undefined; atrustBenutzer?: string | undefined; atrustPasswort?: string | undefined },
  ): { basisUrl: string; benutzer: string; passwort: string } | { fehler: string } => {
    const basisUrl = body.atrustBasisUrl ?? kasse.atrustBasisUrl ?? ''
    const benutzer = body.atrustBenutzer ?? kasse.atrustBenutzer ?? ''

    if (basisUrl && !istErlaubteAtrustBasisUrl(basisUrl, { lokalErlaubt: opts.config.NODE_ENV !== 'production' })) {
      return { fehler: 'Die Basis-URL muss ein A-Trust-Server sein (https://hs.a-trust.at oder https://hs-abnahme.a-trust.at).' }
    }
    const adresseGeaendert = body.atrustBasisUrl !== undefined && !gleicheAdresse(body.atrustBasisUrl, kasse.atrustBasisUrl)
    if (adresseGeaendert && body.atrustPasswort === undefined) {
      return { fehler: 'Die Basis-URL wurde geaendert — bitte das A-Trust-Passwort erneut eingeben (das gespeicherte wird nicht an eine neue Adresse geschickt).' }
    }

    const passwort = body.atrustPasswort ?? (kasse.atrustPasswortEnc
      ? decryptPrivateKey(kasse.atrustPasswortEnc, opts.belegDeps.masterPassphrase).toString('utf8')
      : '')
    if (!basisUrl || !benutzer || !passwort) {
      return { fehler: 'A-Trust-Zugang unvollstaendig (Basis-URL, Benutzer und Passwort erforderlich)' }
    }
    return { basisUrl, benutzer, passwort }
  }

  /**
   * Signaturkarte prüfen: Karte steckt, ist auf die UID des Mandanten ausgestellt, Zertifikat gültig —
   * und, wenn eine PIN mitkommt, EINE Probesignatur (kein Beleg). Eine falsche PIN kostet dabei genau einen
   * Fehlversuch der Karte; die Meldung nennt die Restversuche.
   */
  const pruefeSignaturkarte = async (kasse: typeof kassen.$inferSelect, pin: string | undefined): Promise<KartenPruefung> => {
    const [m] = await opts.db.select({ uid: mandanten.uid }).from(mandanten).where(eq(mandanten.id, kasse.mandantId)).limit(1)
    return pruefeSignaturkarteService(opts.belegDeps.kartenTransport, { uid: m?.uid ?? null, pin, probeKennung: kasse.kassenId })
  }

  /** GET /kassen/:id/see — aktuelle SEE-Konfiguration (ohne Geheimnisse) */
  fastify.get('/kassen/:id/see', auth, async (request, reply) => {
    const id    = uuidParam(request.params)
    const kasse = await ladeKasse(id, request.user.mandantId)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    return reply.send({
      seeTyp:                kasse.seeTyp,
      seeZdaId:              kasse.seeZdaId,
      atrustBasisUrl:        kasse.atrustBasisUrl,
      atrustBenutzer:        kasse.atrustBenutzer,
      atrustPasswortGesetzt: kasse.atrustPasswortEnc != null,
      kartePinGesetzt:       kasse.kartePinEnc != null,
      kartePinGesperrt:      kasse.kartePinGesperrt,
      kartePinHinweis:       kasse.kartePinHinweis,
      zertifikatSn:          kasse.seeZertifikatSn,
      zertifikatGueltigBis:  kasse.seeGueltigBis.toISOString(),
    })
  })

  /** GET /kassen/:id/see/kartenbruecke — läuft die Kartenbrücke am PC, und ist sie aktuell? (ohne Karte, ohne PIN) */
  fastify.get('/kassen/:id/see/kartenbruecke', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    const kasse = await ladeKasse(uuidParam(request.params), request.user.mandantId)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })
    return reply.send(await pruefeKartenbruecke(opts.belegDeps.kartenTransport))
  })

  /** POST /kassen/:id/see/test — Verbindung zur A-Trust-Einheit pruefen (ohne zu speichern) */
  fastify.post('/kassen/:id/see/test', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    const id   = uuidParam(request.params)
    const body = SeeConfigUpdateSchema.safeParse(request.body ?? {})
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const kasse = await ladeKasse(id, request.user.mandantId)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    if (body.data.seeTyp === 'atrust_chip') {
      const k = await pruefeSignaturkarte(kasse, body.data.kartePin)
      if (!k.ok) return reply.send({ erfolgreich: false, fehler: k.fehler })
      return reply.send({
        erfolgreich: true, zdaId: 'AT1', zertifikatSn: k.seriennummer, karte: k.karte,
        ...(k.hinweis && { hinweis: k.hinweis }),
      })
    }

    const zugang = atrustZugang(kasse, body.data)
    if ('fehler' in zugang) return reply.status(400).send({ erfolgreich: false, fehler: zugang.fehler })

    try {
      const einheit = new ATrustHsmEinheit(zugang)
      const [zda, zert] = await Promise.all([einheit.zdaId(), einheit.zertifikat()])
      return reply.send({ erfolgreich: true, zdaId: zda, zertifikatSn: zert.seriennummerHex })
    } catch (err) {
      // A-Trust nicht erreichbar / Zugang abgelehnt: das Testergebnis für den Admin
      if (!(err instanceof ATrustHsmError)) throw err
      return reply.send({ erfolgreich: false, fehler: err.message })
    }
  })

  /**
   * GET /kassen/:id/fiskalisierung/vorpruefung — VOR der Meldung an FinanzOnline: Womit signiert diese Kasse, und
   * steht der Fiskalisierung etwas im Weg? Prüft ohne PIN (kein Fehlversuch der Karte): Stick gesteckt und es ist die
   * Karte dieser Kasse, bzw. A-Trust online erreichbar und der Zugang gilt.
   */
  fastify.get('/kassen/:id/fiskalisierung/vorpruefung', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    const kasse = await ladeKasse(uuidParam(request.params), request.user.mandantId)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    const [sb] = await opts.db.select({ code: belege.maschinenlesbareCode }).from(belege)
      .where(and(eq(belege.kasseId, kasse.id), eq(belege.belegTyp, 'Startbeleg'))).limit(1)
    const probleme: string[] = []
    const hinweise: string[] = []
    const grundsaetzlich = fiskalisierungsProblem({ seeTyp: kasse.seeTyp, umgebung: kasse.umgebung, startbelegCode: sb?.code ?? null })
    if (grundsaetzlich) probleme.push(grundsaetzlich)

    if (kasse.seeTyp === 'software') {
      hinweise.push('Diese Kasse signiert mit Test/Demo (ZDA AT0). FinanzOnline nimmt sie nicht an.')
    } else if (kasse.seeTyp === 'atrust_chip') {
      const k = await pruefeSignaturkarte(kasse, undefined)
      if (!k.ok) probleme.push(k.fehler)
      else if (k.zertifikatDer.toString('base64') !== kasse.seeZertifikatDer) {
        probleme.push('Im Stick steckt nicht die Signaturkarte, mit der diese Kasse eingerichtet wurde.')
      }
    } else {
      const zugang = atrustZugang(kasse, {})
      if ('fehler' in zugang) probleme.push(zugang.fehler)
      else {
        try { await new ATrustHsmEinheit(zugang).zdaId() }
        catch (err) {
          if (!(err instanceof ATrustHsmError)) throw err
          probleme.push(`A-Trust online nicht erreichbar: ${err.message}`)
        }
      }
    }

    return reply.send({
      seeTyp: kasse.seeTyp, umgebung: kasse.umgebung, registriert: kasse.bei_fo_registriert,
      zertifikatSn: kasse.seeZertifikatSn, probleme, hinweise,
    })
  })

  /**
   * PATCH /kassen/:id/see — SEE-Konfiguration speichern.
   * Bei atrust_hsm wird die Verbindung geprueft und Zertifikat + ZDA der Kasse
   * uebernommen. Achtung Zertifikatswechsel: aeltere Belege verifizieren nur
   * noch gegen das fruehere Zertifikat — fuer den Echtbetrieb die SEE nur bei
   * Kassen-Neuanlage wechseln.
   */
  fastify.patch('/kassen/:id/see', auth, async (request, reply) => {
    if (!darfVerwalten(request.user)) return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    const id   = uuidParam(request.params)
    const body = SeeConfigUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const kasse = await ladeKasse(id, request.user.mandantId)
    if (!kasse) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })

    if (body.data.seeTyp === 'software') {
      // Eine Produktionskasse oder eine bei FinanzOnline gemeldete Kasse bleibt bei A-Trust: zurück auf Test/Demo
      // würde ihre Belege nach AT0 wechseln lassen und die Kette brechen.
      if (kasse.umgebung === 'produktion' || kasse.bei_fo_registriert) {
        return reply.status(409).send({ erfolgreich: false, fehler: 'Diese Kasse ist für den Echtbetrieb bestimmt oder bei FinanzOnline gemeldet — sie darf nicht auf Test/Demo zurückgestellt werden.' })
      }
      // Zurück von A-Trust/Signaturkarte: deren Zertifikat steht noch in der Kasse — ohne ein Zertifikat zum
      // Software-Schlüssel schlüge die Gegenprobe jeder Signatur fehl (die Kasse liefe still im Ausfall).
      let zert: { der: string; sn: string; bis: Date } | null = null
      if (kasse.seeTyp !== 'software') {
        const [m] = await opts.db.select({ uid: mandanten.uid, firmenname: mandanten.firmenname })
          .from(mandanten).where(eq(mandanten.id, kasse.mandantId)).limit(1)
        const der = erneuereSoftwareZertifikat(
          decryptPrivateKey(kasse.seePrivateKeyEnc, opts.belegDeps.masterPassphrase),
          { kassenId: kasse.kassenId, uid: m?.uid ?? '', firmenname: m?.firmenname ?? '' },
        )
        const x = new X509Certificate(der)
        zert = { der: der.toString('base64'), sn: x.serialNumber, bis: new Date(x.validTo) }
      }
      await opts.db
        .update(kassen)
        .set({
          seeTyp: 'software', seeZdaId: 'AT0', updatedAt: new Date(),
          ...(zert && { seeZertifikatDer: zert.der, seeZertifikatSn: zert.sn, seeGueltigBis: zert.bis }),
        })
        .where(eq(kassen.id, kasse.id))
      return reply.send({ erfolgreich: true, zdaId: 'AT0', zertifikatSn: zert?.sn ?? kasse.seeZertifikatSn })
    }

    if (body.data.seeTyp === 'atrust_chip') {
      // Die gespeicherte PIN darf bleiben, solange es dieselbe Karte ist und die Karte sie nicht abgelehnt hat.
      // Sonst muss eine PIN mitkommen — sie wird mit einer Probesignatur geprüft, BEVOR sie gespeichert wird.
      const pin = body.data.kartePin
      const k = await pruefeSignaturkarte(kasse, pin)
      if (!k.ok) return reply.status(k.status).send({ erfolgreich: false, fehler: k.fehler })
      const gleicheKarte = kasse.seeTyp === 'atrust_chip' && kasse.seeZertifikatDer === k.zertifikatDer.toString('base64')
      const altePinGilt = gleicheKarte && kasse.kartePinEnc != null && !kasse.kartePinGesperrt
      if (pin === undefined && !altePinGilt) {
        return reply.status(400).send({ erfolgreich: false, fehler: 'Bitte die PIN der Signaturkarte eingeben.' })
      }
      await opts.db
        .update(kassen)
        .set({
          seeTyp:            'atrust_chip',
          seeZdaId:          'AT1',
          seeZertifikatDer:  k.zertifikatDer.toString('base64'),
          seeZertifikatSn:   k.seriennummer,
          seeGueltigBis:     k.gueltigBis,
          ...(pin !== undefined && {
            kartePinEnc:      encryptPrivateKey(Buffer.from(pin, 'utf8'), opts.belegDeps.masterPassphrase),
            kartePinGesperrt: false,
            kartePinHinweis:  null,
          }),
          updatedAt:         new Date(),
        })
        .where(eq(kassen.id, kasse.id))
      if (pin !== undefined) {
        // Die PIN gehört zur KARTE: alle Kassen, die mit dieser Karte signieren, bekommen die geprüfte PIN —
        // und die Sperre nach einer früheren Ablehnung fällt für alle.
        const zertBase64 = k.zertifikatDer.toString('base64')
        await opts.db.update(kassen)
          .set({
            kartePinEnc:      encryptPrivateKey(Buffer.from(pin, 'utf8'), opts.belegDeps.masterPassphrase),
            kartePinGesperrt: false,
            kartePinHinweis:  null,
            updatedAt:        new Date(),
          })
          .where(and(eq(kassen.seeZertifikatDer, zertBase64), eq(kassen.seeTyp, 'atrust_chip')))
        gibKarteFrei(zertBase64)
      }
      return reply.send({
        erfolgreich: true, zdaId: 'AT1', zertifikatSn: k.seriennummer, karte: k.karte,
        ...(k.hinweis && { hinweis: k.hinweis }),
      })
    }

    // atrust_hsm: Verbindung pruefen, dann Zugang + Zertifikat uebernehmen
    const zugang = atrustZugang(kasse, body.data)
    if ('fehler' in zugang) return reply.status(400).send({ erfolgreich: false, fehler: zugang.fehler })

    try {
      const einheit = new ATrustHsmEinheit(zugang)
      const [zda, zert] = await Promise.all([einheit.zdaId(), einheit.zertifikat()])
      const zertifikat = new X509Certificate(Buffer.from(zert.derBase64, 'base64'))

      await opts.db
        .update(kassen)
        .set({
          seeTyp:            'atrust_hsm',
          seeZdaId:          zda,
          atrustBasisUrl:    zugang.basisUrl,
          atrustBenutzer:    zugang.benutzer,
          atrustPasswortEnc: encryptPrivateKey(Buffer.from(zugang.passwort, 'utf8'), opts.belegDeps.masterPassphrase),
          seeZertifikatDer:  zert.derBase64,
          seeZertifikatSn:   zert.seriennummerHex,
          seeGueltigBis:     new Date(zertifikat.validTo),
          updatedAt:         new Date(),
        })
        .where(eq(kassen.id, kasse.id))

      return reply.send({ erfolgreich: true, zdaId: zda, zertifikatSn: zert.seriennummerHex })
    } catch (err) {
      if (!(err instanceof ATrustHsmError)) throw err
      return reply.status(502).send({ erfolgreich: false, fehler: err.message })
    }
  })
}
