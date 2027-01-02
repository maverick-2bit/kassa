import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import {
  LiferscheinInputSchema,
  LiferscheinUpdateSchema,
  SammelrechnungInputSchema,
  RechnungsdatumAendernSchema,
  DATUM_WARNUNG_CODE,
  SammelrechnungKorrekturSchema,
  SammelrechnungStornoSchema,
  type LiferscheinStatus,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import { druckLog, mandanten } from '../db/schema.js'
import {
  listeLiferscheine,
  holeLiferschein,
  erstelleLiferschein,
  aktualisiereLiferschein,
  storniereLiferschein,
  erstelleSammelrechnung,
  storniereSammelrechnung,
  aendereRechnungsdatum,
  korrigiereSammelrechnung,
  listeSammelrechnungen,
  holeSammelrechnung,
  LiferscheinError,
} from '../services/lieferschein.service.js'
import { getClientIp, logAudit, type AuditAktion } from '../services/audit.service.js'
import { wienJetzt } from '../services/auto-abschluss.service.js'
import { RechnungsdatumWarnung } from '../services/rechnungsdatum.service.js'
import { uuidParam, uuidQuery } from './uuid-param.js'
import { resolveZielDrucker, sendBytes, DruckerError, type DruckerConfig } from '../services/drucker.service.js'
import { baueLieferscheinBon, baueRechnungBon } from '../services/escpos/layout.js'
import { EmailVersandError, isEmailAktiv, sendeBelegzweigEmail } from '../services/email.service.js'
import { ladeZahlungsangaben } from '../services/zahlungsangaben.js'
import { versendeStornoMail } from '../services/wartungsvertrag.service.js'

export interface LiferscheinRouteOptions { db: Db; config: Config }

const AusgabeBody = z.object({
  kasseId:   z.string().guid(),
  druckerId: z.string().guid().optional(),
})
const EmailBody = z.object({ empfaenger: z.string().trim().email() })

export const lieferscheinRoute: FastifyPluginAsync<LiferscheinRouteOptions> = async (fastify, opts) => {
  const auth = { onRequest: [fastify.authenticate] }

  /** Firmenstammdaten für Bon-/Mail-Kopf */
  const firma = async (mandantId: string): Promise<{ firmenname?: string; uid?: string }> => {
    const [m] = await opts.db
      .select({ firmenname: mandanten.firmenname, uid: mandanten.uid })
      .from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)
    return {
      ...(m?.firmenname ? { firmenname: m.firmenname } : {}),
      ...(m?.uid        ? { uid:        m.uid }        : {}),
    }
  }

  /** Ausgabe protokollieren + einheitliche Fehlerbehandlung */
  const druckeUndLogge = async (
    bytes:      Buffer,
    config:     DruckerConfig,
    mandantId:  string,
    kasseId:    string,
    druckerTyp: 'lieferschein' | 'rechnung',
  ): Promise<void> => {
    try {
      await sendBytes(bytes, config)
      await opts.db.insert(druckLog).values({
        mandantId, kasseId, druckerIp: config.ip, druckerTyp, erfolg: true,
      })
    } catch (err) {
      // Nur der Drucker selbst ist ein Druckfehler — ein DB-Fehler beim Protokoll nicht
      if (!(err instanceof DruckerError)) throw err
      await opts.db.insert(druckLog).values({
        mandantId, kasseId, druckerIp: config.ip, druckerTyp, erfolg: false, fehlerText: err.message,
      })
      throw new DruckerError(502, `Druck fehlgeschlagen: ${err.message}`)
    }
  }

  // ---------------------------------------------------------------------------
  // Lieferscheine
  // ---------------------------------------------------------------------------

  fastify.get('/lieferscheine', auth, async (request, reply) => {
    const q         = request.query as Record<string, string>
    const kundeId   = uuidQuery(q, 'kundeId')
    const angebotId = uuidQuery(q, 'angebotId')
    const status    = q['status']    as LiferscheinStatus | undefined
    const liste     = await listeLiferscheine(opts.db, request.user.mandantId, {
      ...(kundeId   ? { kundeId }   : {}),
      ...(angebotId ? { angebotId } : {}),
      ...(status    ? { status }    : {}),
      limit: q['limit'] ? parseInt(q['limit'], 10) : 200,
    })
    return reply.send(liste)
  })

  fastify.get('/lieferscheine/:id', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      return reply.send(await holeLiferschein(opts.db, id, request.user.mandantId))
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.post('/lieferscheine', auth, async (request, reply) => {
    const parsed = LiferscheinInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const ls = await erstelleLiferschein(opts.db, request.user.mandantId, parsed.data)
      return reply.status(201).send(ls)
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.patch('/lieferscheine/:id', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    const parsed = LiferscheinUpdateSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      return reply.send(await aktualisiereLiferschein(opts.db, id, request.user.mandantId, parsed.data))
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  /** Storno eines offenen Lieferscheins: Seriennummern wieder frei, Ware zurück im Lager, Auftrag wieder offen */
  fastify.post('/lieferscheine/:id/stornieren', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      return reply.send(await storniereLiferschein(opts.db, request.user.mandantId, id))
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // ---------------------------------------------------------------------------
  // Sammelrechnung
  // ---------------------------------------------------------------------------

  const protokolliere = (request: FastifyRequest, aktion: AuditAktion, details: Record<string, unknown>) => logAudit(opts.db, {
    mandantId: request.user.mandantId, userId: request.user.sub, aktion, details,
    ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]), userAgent: request.headers['user-agent'] ?? null,
  }, fastify.log)

  fastify.post('/sammelrechnungen', auth, async (request, reply) => {
    const parsed = SammelrechnungInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const sr = await erstelleSammelrechnung(opts.db, request.user.mandantId, parsed.data)
      if (parsed.data.datum && parsed.data.datum !== wienJetzt(new Date()).datum) {
        await protokolliere(request, 'rechnung.datum_abweichend', { nummer: sr.nummer, datum: parsed.data.datum, bestaetigt: parsed.data.trotzdem ?? false })
      }
      return reply.status(201).send(sr)
    } catch (err) {
      if (err instanceof RechnungsdatumWarnung) return reply.status(409).send({ fehler: err.message, code: DATUM_WARNUNG_CODE })
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  /** Archiv: alle Sammelrechnungen (neueste zuerst) */
  fastify.get('/sammelrechnungen', auth, async (request, reply) => {
    const q       = request.query as Record<string, string>
    const kundeId = uuidQuery(q, 'kundeId')
    return reply.send(await listeSammelrechnungen(opts.db, request.user.mandantId, {
      ...(kundeId    ? { kundeId } : {}),
      ...(q['limit'] ? { limit: parseInt(q['limit'], 10) } : {}),
    }))
  })

  fastify.get('/sammelrechnungen/:id', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      return reply.send(await holeSammelrechnung(opts.db, id, request.user.mandantId))
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  /** Storno: Rechnung bleibt als storniert bestehen, ihre Lieferscheine sind wieder offen und verrechenbar */
  fastify.post('/sammelrechnungen/:id/stornieren', auth, async (request, reply) => {
    const id     = uuidParam(request.params)
    const parsed = SammelrechnungStornoSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const sr = await storniereSammelrechnung(opts.db, request.user.mandantId, id, parsed.data.grund, parsed.data.lieferscheineStornieren)
      // Ging die Rechnung per Mail raus, bekommt der Kunde automatisch die Stornorechnung (Fehler wird vermerkt + wiederholt)
      if (sr.emailVersandtAm) {
        await versendeStornoMail(opts.db, opts.config, request.user.mandantId, id, request.log)
        return reply.send(await holeSammelrechnung(opts.db, id, request.user.mandantId))
      }
      return reply.send(sr)
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  /** Rechnungsdatum ändern; Auffälligkeiten (Reihenfolge, Monat, schon versendet) bestätigt der Benutzer mit `trotzdem` */
  fastify.post('/sammelrechnungen/:id/datum', auth, async (request, reply) => {
    const id     = uuidParam(request.params)
    const parsed = RechnungsdatumAendernSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const { sr, alt } = await aendereRechnungsdatum(opts.db, request.user.mandantId, id, parsed.data, request.user.name)
      if (alt) await protokolliere(request, 'rechnung.datum_geaendert', { nummer: sr.nummer, alt, neu: parsed.data.datum, bestaetigt: parsed.data.trotzdem ?? false })
      return reply.send(sr)
    } catch (err) {
      if (err instanceof RechnungsdatumWarnung) return reply.status(409).send({ fehler: err.message, code: DATUM_WARNUNG_CODE })
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  /** Korrektur: alte Rechnung stornieren, Lieferscheine ändern, neu verrechnen — in einem Zug */
  fastify.post('/sammelrechnungen/:id/korrigieren', auth, async (request, reply) => {
    const id     = uuidParam(request.params)
    const parsed = SammelrechnungKorrekturSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const { alt, neu } = await korrigiereSammelrechnung(opts.db, request.user.mandantId, id, parsed.data)
      // Wie beim Storno: Ging die alte Rechnung per Mail raus, bekommt der Kunde die Stornorechnung
      if (alt.emailVersandtAm) await versendeStornoMail(opts.db, opts.config, request.user.mandantId, id, request.log)
      return reply.status(201).send(neu)
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // ---------------------------------------------------------------------------
  // Ausgabe: Bondruck + E-Mail (einheitlicher Ausgabe-Dialog)
  // ---------------------------------------------------------------------------

  fastify.post('/lieferscheine/:id/drucken', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    const body = AusgabeBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    try {
      const ls     = await holeLiferschein(opts.db, id, request.user.mandantId)
      const config = await resolveZielDrucker(opts.db, request.user.mandantId, body.data.kasseId, body.data.druckerId)
      const bytes  = baueLieferscheinBon({
        breite: config.breite,
        ...(await firma(request.user.mandantId)),
        nummer: ls.nummer,
        datum:  ls.datum,
        angebotNummer: ls.angebotNummer,
        auftragNummer: ls.auftragNummer,
        ...(ls.kunde ? { kunde: ls.kunde } : {}),
        positionen: ls.positionen,
        ...(ls.notiz ? { notiz: ls.notiz } : {}),
      })
      await druckeUndLogge(bytes, config, request.user.mandantId, body.data.kasseId, 'lieferschein')
      return reply.send({ erfolgreich: true })
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      if (err instanceof DruckerError)     return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.post('/lieferscheine/:id/email', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    const body = EmailBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    if (!isEmailAktiv(opts.config)) {
      return reply.status(409).send({ fehler: 'E-Mail-Versand ist nicht konfiguriert (SMTP-Einstellungen fehlen)' })
    }
    try {
      const ls = await holeLiferschein(opts.db, id, request.user.mandantId)
      const f  = await firma(request.user.mandantId)
      await sendeBelegzweigEmail(body.data.empfaenger, {
        art:        'lieferschein',
        firmenname: f.firmenname ?? '',
        nummer:     ls.nummer,
        datum:      ls.datum,
        ...(ls.kunde?.bezeichnung ? { kundeName: ls.kunde.bezeichnung } : {}),
        positionen: ls.positionen,
      }, opts.config)
      return reply.send({ erfolgreich: true })
    } catch (err) {
      if (err instanceof LiferscheinError)  return reply.status(err.httpStatus).send({ fehler: err.message })
      if (err instanceof EmailVersandError) return reply.status(err.httpStatus).send({ fehler: `E-Mail fehlgeschlagen: ${err.message}` })
      throw err
    }
  })

  fastify.post('/sammelrechnungen/:id/drucken', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    const body = AusgabeBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    try {
      const sr     = await holeSammelrechnung(opts.db, id, request.user.mandantId)
      if (sr.storniertAm) return reply.status(409).send({ fehler: 'Diese Rechnung ist storniert' })
      const config = await resolveZielDrucker(opts.db, request.user.mandantId, body.data.kasseId, body.data.druckerId)
      const bytes  = baueRechnungBon({
        breite: config.breite,
        ...(await firma(request.user.mandantId)),
        nummer: sr.nummer,
        datum:  sr.datum,
        ...(sr.kunde ? { kunde: sr.kunde } : {}),
        positionen: sr.lieferscheine.flatMap(ls => ls.positionen),
        lieferscheinNummern: sr.lieferscheine.map(ls => ls.nummer),
        gesamtbetragCent:    sr.gesamtbetragCent,
      })
      await druckeUndLogge(bytes, config, request.user.mandantId, body.data.kasseId, 'rechnung')
      return reply.send({ erfolgreich: true })
    } catch (err) {
      if (err instanceof LiferscheinError) return reply.status(err.httpStatus).send({ fehler: err.message })
      if (err instanceof DruckerError)     return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.post('/sammelrechnungen/:id/email', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    const body = EmailBody.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    if (!isEmailAktiv(opts.config)) {
      return reply.status(409).send({ fehler: 'E-Mail-Versand ist nicht konfiguriert (SMTP-Einstellungen fehlen)' })
    }
    try {
      const sr = await holeSammelrechnung(opts.db, id, request.user.mandantId)
      if (sr.storniertAm) return reply.status(409).send({ fehler: 'Diese Rechnung ist storniert' })
      const f  = await firma(request.user.mandantId)
      await sendeBelegzweigEmail(body.data.empfaenger, {
        art:        'rechnung',
        firmenname: f.firmenname ?? '',
        nummer:     sr.nummer,
        datum:      sr.datum,
        ...(sr.kunde?.bezeichnung ? { kundeName: sr.kunde.bezeichnung } : {}),
        positionen: sr.lieferscheine.flatMap(ls => ls.positionen),
        gesamtbetragCent: sr.gesamtbetragCent,
        ...(sr.rechnungshinweis ? { hinweis: sr.rechnungshinweis } : {}),
        zahlung: await ladeZahlungsangaben(opts.db, request.user.mandantId, sr.datum, sr.zahlungszielTage),
      }, opts.config)
      return reply.send({ erfolgreich: true })
    } catch (err) {
      if (err instanceof LiferscheinError)  return reply.status(err.httpStatus).send({ fehler: err.message })
      if (err instanceof EmailVersandError) return reply.status(err.httpStatus).send({ fehler: `E-Mail fehlgeschlagen: ${err.message}` })
      throw err
    }
  })
}
