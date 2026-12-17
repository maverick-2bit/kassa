/**
 * Empfang der Meldungen der Boxen.
 *
 *   POST /api/box/meldung     Authorization: Bearer <Token der Box>, Body = PortalMeldung (Schema 1)
 *   GET  /api/box/auftraege   Aufträge für diese Box abholen (signiert; die Box prüft die Signatur)
 *   POST /api/box/auftraege/:id/ergebnis   Ergebnis eines Auftrags melden (nur Zahlen und Hinweise)
 *   POST /api/box/archiv/beleg  Sonderbeleg ins Archiv der Kasse (PDF + QR-Inhalt, keine Personendaten)
 *   POST /api/box/archiv/dep    DEP-Export (gzip) zu einem DEP-Auftrag dieser Box
 *
 * Kein Benutzer-Login: die Box ist über ihr Token ausgewiesen (gespeichert ist nur der Hash). Die Meldung wird gegen das
 * Schema geprüft; was nicht darin steht, nimmt das Portal nicht an.
 */

import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ArchivBelegSchema, ArchivDepKopfSchema, AuftragErgebnisSchema, MAX_ARCHIV_PDF_BASE64, MAX_DEP_EXPORT_BYTES, PortalMeldungSchema } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { tokenAusAuthorization } from '../auth/box-token.js'
import { findeBoxPerToken, verarbeiteMeldung, type BoxKontext } from '../services/meldung.service.js'
import { holeAuftraegeFuerBox, nimmErgebnisAn } from '../services/auftrag.service.js'
import { nimmBelegAn, nimmDepAn } from '../services/archiv.service.js'

export interface BoxRouteOptions {
  db:    Db
  jetzt: () => Date
  /** Meldungen je Minute und Token (eine Box meldet im Minutentakt oder seltener) */
  meldungsLimit: number
}

export const boxRoute: FastifyPluginAsync<BoxRouteOptions> = async (fastify, opts) => {
  const { db, jetzt } = opts
  const limit = {
    rateLimit: {
      max: opts.meldungsLimit,
      timeWindow: '1 minute',
      keyGenerator: (request: FastifyRequest) => request.headers.authorization ?? request.ip,
    },
  }
  /** Token → Box; 401 mit immer derselben Antwort, wenn es nicht passt. */
  async function boxZu(authorization: string | undefined): Promise<BoxKontext | null> {
    const token = tokenAusAuthorization(authorization)
    return token ? findeBoxPerToken(db, token) : null
  }

  fastify.post('/box/meldung', {
    config: {
      rateLimit: {
        max: opts.meldungsLimit,
        timeWindow: '1 minute',
        // Je Token begrenzen (nicht je Adresse: mehrere Boxen können hinter einem Anschluss stehen)
        keyGenerator: (request) => request.headers.authorization ?? request.ip,
      },
    },
  }, async (request, reply) => {
    const token = tokenAusAuthorization(request.headers.authorization)
    const box = token ? await findeBoxPerToken(db, token) : null
    // Immer dieselbe Antwort — ob das Token falsch geformt, unbekannt oder gesperrt ist, soll man nicht erfahren
    if (!box) return reply.status(401).send({ fehler: 'Token ungültig' })

    const meldung = PortalMeldungSchema.safeParse(request.body)
    if (!meldung.success) {
      return reply.status(400).send({ fehler: 'Meldung ungültig', details: meldung.error.issues.slice(0, 5).map(i => `${i.path.join('.')}: ${i.message}`) })
    }

    await verarbeiteMeldung(db, box, meldung.data, jetzt())
    return reply.send({ ok: true })
  })

  fastify.get('/box/auftraege', { config: limit }, async (request, reply) => {
    const box = await boxZu(request.headers.authorization)
    if (!box) return reply.status(401).send({ fehler: 'Token ungültig' })
    return reply.send(await holeAuftraegeFuerBox(db, box, jetzt()))
  })

  fastify.post('/box/auftraege/:id/ergebnis', { config: limit }, async (request, reply) => {
    const box = await boxZu(request.headers.authorization)
    if (!box) return reply.status(401).send({ fehler: 'Token ungültig' })
    const p = z.object({ id: z.string().guid() }).safeParse(request.params)
    const ergebnis = AuftragErgebnisSchema.safeParse(request.body)
    if (!p.success || !ergebnis.success) return reply.status(400).send({ fehler: 'Ergebnis ungültig' })
    await nimmErgebnisAn(db, box, p.data.id, ergebnis.data, jetzt())
    return reply.status(204).send()
  })

  fastify.post('/box/archiv/beleg', { config: limit, bodyLimit: MAX_ARCHIV_PDF_BASE64 + 64 * 1024 }, async (request, reply) => {
    const box = await boxZu(request.headers.authorization)
    if (!box) return reply.status(401).send({ fehler: 'Token ungültig' })
    const beleg = ArchivBelegSchema.safeParse(request.body)
    if (!beleg.success) return reply.status(400).send({ fehler: 'Beleg ungültig' })
    await nimmBelegAn(db, box, beleg.data)
    return reply.status(204).send()
  })

  // Gepackter DEP-Export: roh (gzip), Angaben in den Kopfzeilen
  fastify.addContentTypeParser('application/gzip', { parseAs: 'buffer', bodyLimit: MAX_DEP_EXPORT_BYTES }, (_request, body, done) => done(null, body))
  fastify.post('/box/archiv/dep', { config: limit, bodyLimit: MAX_DEP_EXPORT_BYTES }, async (request, reply) => {
    const box = await boxZu(request.headers.authorization)
    if (!box) return reply.status(401).send({ fehler: 'Token ungültig' })
    const h = request.headers
    const kopf = ArchivDepKopfSchema.safeParse({
      mandantId: h['x-mandant-id'], kassenId: typeof h['x-kassen-id'] === 'string' ? decodeURIComponent(h['x-kassen-id']) : undefined,
      auftragId: h['x-auftrag-id'], dateiname: h['x-dateiname'], anzahlBelege: h['x-anzahl-belege'], sha256: h['x-sha256'],
    })
    if (!kopf.success || !Buffer.isBuffer(request.body)) return reply.status(400).send({ fehler: 'DEP-Export ungültig' })
    const id = await nimmDepAn(db, box, kopf.data, request.body, jetzt())
    return reply.status(201).send({ id })
  })
}
