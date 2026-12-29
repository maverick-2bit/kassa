/**
 * Lagerbuchungen und Wareneingänge (Recht „artikel.verwalten", siehe auth/route-rechte.ts).
 *   GET   /api/lagerbuchungen?von=&bis=&artikelId=   Buchungen eines Zeitraums
 *   POST  /api/lagerbuchungen/abgang                 Schwund, Bruch, Eigenverbrauch
 *   POST  /api/lagerbuchungen/korrektur              Einzelinventur
 *   POST  /api/lagerbuchungen/anfangsbestand         Übernahme aus der bisherigen Warenwirtschaft
 *   POST  /api/lagerbuchungen/:id/stornieren
 *   GET   /api/wareneingaenge
 *   POST  /api/wareneingaenge
 *   PATCH /api/wareneingaenge/:id                    Rechnungsdaten und Zahlung
 *   POST  /api/wareneingaenge/:id/stornieren
 */

import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  LagerAbgangInputSchema, LagerAnfangsbestandInputSchema, LagerKorrekturInputSchema, WareneingangInputSchema, WareneingangUpdateSchema,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import {
  bucheAbgang, korrigiereBestand, LagerError, listeLagerbuchungen, storniereLagerbuchung, uebernehmeAnfangsbestand,
} from '../services/lagerbuchung.service.js'
import { aktualisiereWareneingang, erfasseWareneingang, listeWareneingaenge, storniereWareneingang } from '../services/wareneingang.service.js'

const IdParam = z.object({ id: z.string().guid() })
const Tag     = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const Filter  = z.object({ von: Tag.optional(), bis: Tag.optional(), artikelId: z.string().guid().optional() })

export const lagerRoute: FastifyPluginAsync<{ db: Db }> = async (fastify, { db }) => {
  const auth = { onRequest: [fastify.authenticate] }

  /** Eingabe prüfen, ausführen, Fachfehler als Antwort */
  async function antworte<T>(reply: FastifyReply, schema: z.ZodType<T>, roh: unknown, status: number, tun: (d: T) => Promise<unknown>) {
    const p = schema.safeParse(roh)
    if (!p.success) return reply.status(400).send({ fehler: p.error.issues })
    try {
      return await reply.status(status).send(await tun(p.data))
    } catch (err) {
      if (err instanceof LagerError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  }

  fastify.get('/lagerbuchungen', auth, (req, reply) =>
    antworte(reply, Filter, req.query, 200, d => listeLagerbuchungen(db, req.user.mandantId, d)))
  fastify.post('/lagerbuchungen/abgang', auth, (req, reply) =>
    antworte(reply, LagerAbgangInputSchema, req.body, 201, d => bucheAbgang(db, req.user.mandantId, req.user.name, d)))
  fastify.post('/lagerbuchungen/korrektur', auth, (req, reply) =>
    antworte(reply, LagerKorrekturInputSchema, req.body, 201, d => korrigiereBestand(db, req.user.mandantId, req.user.name, d)))
  fastify.post('/lagerbuchungen/anfangsbestand', auth, (req, reply) =>
    antworte(reply, LagerAnfangsbestandInputSchema, req.body, 200, d => uebernehmeAnfangsbestand(db, req.user.mandantId, req.user.name, d)))
  fastify.post('/lagerbuchungen/:id/stornieren', auth, (req, reply) =>
    antworte(reply, IdParam, req.params, 200, d => storniereLagerbuchung(db, req.user.mandantId, d.id)))

  fastify.get('/wareneingaenge', auth, async (req) => listeWareneingaenge(db, req.user.mandantId))
  fastify.post('/wareneingaenge', auth, (req, reply) =>
    antworte(reply, WareneingangInputSchema, req.body, 201, d => erfasseWareneingang(db, req.user.mandantId, req.user.name, d)))
  fastify.patch('/wareneingaenge/:id', auth, async (req, reply) => {
    const id = IdParam.safeParse(req.params)
    if (!id.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    return antworte(reply, WareneingangUpdateSchema, req.body, 200, d => aktualisiereWareneingang(db, req.user.mandantId, id.data.id, d))
  })
  fastify.post('/wareneingaenge/:id/stornieren', auth, (req, reply) =>
    antworte(reply, IdParam, req.params, 200, d => storniereWareneingang(db, req.user.mandantId, d.id)))
}
