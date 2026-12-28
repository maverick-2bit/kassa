import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { AuftragInputSchema, AuftragUpdateSchema, KundenauftragStatusSchema } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { aktualisiereAuftrag, AuftragError, erstelleAuftrag, holeAuftrag, listeAuftraege } from '../services/auftrag.service.js'
import { sucheAuftragsbelege, sucheSeriennummern } from '../services/belegsuche.service.js'
import { uuidParam, uuidQuery } from './uuid-param.js'

/** Kundenaufträge und die Suche über alle Auftragsbelege */
export const auftragRoute: FastifyPluginAsync<{ db: Db }> = async (fastify, opts) => {
  const auth = { onRequest: [fastify.authenticate] }

  const antworte = async (reply: FastifyReply, arbeit: () => Promise<unknown>, status = 200) => {
    try {
      return reply.status(status).send(await arbeit())
    } catch (err) {
      if (err instanceof AuftragError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  }

  fastify.get('/kundenauftraege', auth, async (request, reply) => {
    const q       = request.query as Record<string, string>
    const kundeId = uuidQuery(q, 'kundeId')
    // Mehrere Status mit Komma: ?status=offen,teilgeliefert
    const status  = (q['status'] ?? '').split(',').flatMap(s => { const p = KundenauftragStatusSchema.safeParse(s); return p.success ? [p.data] : [] })
    return antworte(reply, () => listeAuftraege(opts.db, request.user.mandantId, {
      ...(status.length ? { status } : {}),
      ...(kundeId ? { kundeId } : {}),
      limit: Math.min(500, Math.max(1, parseInt(q['limit'] ?? '200', 10) || 200)),
    }))
  })

  fastify.get('/kundenauftraege/:id', auth, async (request, reply) => {
    const id = uuidParam(request.params)
    return antworte(reply, () => holeAuftrag(opts.db, id, request.user.mandantId))
  })

  fastify.post('/kundenauftraege', auth, async (request, reply) => {
    const parsed = AuftragInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    return antworte(reply, () => erstelleAuftrag(opts.db, request.user.mandantId, parsed.data), 201)
  })

  fastify.patch('/kundenauftraege/:id', auth, async (request, reply) => {
    const id     = uuidParam(request.params)
    const parsed = AuftragUpdateSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    return antworte(reply, () => aktualisiereAuftrag(opts.db, id, request.user.mandantId, parsed.data))
  })

  /** Suche über Angebote, Aufträge, Lieferscheine und Rechnungen: Nummer, Kunde, Artikel, Seriennummer */
  fastify.get('/auftragsbelege/suche', auth, async (request, reply) => {
    const q = ((request.query as Record<string, string>)['q'] ?? '').trim().slice(0, 100)
    if (q.length < 2) return reply.send([])
    return reply.send(await sucheAuftragsbelege(opts.db, request.user.mandantId, q))
  })

  fastify.get('/seriennummern/suche', auth, async (request, reply) => {
    const q = ((request.query as Record<string, string>)['q'] ?? '').trim().slice(0, 100)
    if (q.length < 2) return reply.send([])
    return reply.send(await sucheSeriennummern(opts.db, request.user.mandantId, q))
  })
}
