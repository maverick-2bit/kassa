/**
 * Archiv je Kasse in der Oberfläche — nur mit Sitzung (Passwort + Authenticator).
 *
 *   GET /api/archiv?boxId=…&mandantId=…&kassenId=…   Sonderbelege und DEP-Exporte (ohne Inhalt)
 *   GET /api/archiv/:id/datei                        PDF bzw. gepackter DEP-Export zum Herunterladen
 */

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import { ladeArchivDatei, listeArchiv } from '../services/archiv.service.js'

export interface ArchivRouteOptions {
  db:    Db
  jetzt: () => Date
}

const FilterSchema = z.object({
  boxId:     z.string().guid(),
  mandantId: z.string().guid().optional(),
  kassenId:  z.string().trim().min(1).max(40).optional(),
  limit:     z.coerce.number().int().min(1).max(500).optional(),
})

export const archivRoute: FastifyPluginAsync<ArchivRouteOptions> = async (fastify, opts) => {
  const { db, jetzt } = opts
  const auth = { onRequest: [fastify.authentifiziere] }

  fastify.get('/archiv', auth, async (request, reply) => {
    const f = FilterSchema.safeParse(request.query)
    if (!f.success) return reply.status(400).send({ fehler: 'Ungültiger Filter' })
    const { boxId, mandantId, kassenId, limit } = f.data
    return reply.send(await listeArchiv(db, {
      boxId, ...(mandantId ? { mandantId } : {}), ...(kassenId ? { kassenId } : {}), ...(limit ? { limit } : {}),
    }, jetzt()))
  })

  fastify.get('/archiv/:id/datei', auth, async (request, reply) => {
    const p = z.object({ id: z.string().guid() }).safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    const d = await ladeArchivDatei(db, p.data.id)
    return reply
      .header('content-type', d.mime)
      .header('content-disposition', `attachment; filename="${d.dateiname}"`)
      .header('cache-control', 'no-store')
      .send(d.inhalt)
  })
}
