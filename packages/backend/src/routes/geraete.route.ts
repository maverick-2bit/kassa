/**
 * Gerätefreigabe (nur mit GERAETE_FREIGABE=true, siehe services/geraete-freigabe.service.ts)
 *   GET  /api/geraete              Liste der Geräte (Admin); ausgeschaltet: { aktiv: false, geraete: [] }
 *   POST /api/geraete/code         Einrichtungs-Code für ein neues Gerät erzeugen (Admin)
 *   POST /api/geraete/:id/sperren  Gerät sperren (Admin)
 *   POST /api/geraete/einloesen    Code am neuen Gerät einlösen (öffentlich — das Gerät hat noch keine Anmeldung)
 */

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import {
  GeraeteCodeEinloesenSchema, GeraeteCodeInputSchema,
  type GeraeteCodeAntwort, type GeraeteEinloesenAntwort, type GeraeteListe,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { ipSchluessel } from '../auth/rate-limit.js'
import { getClientIp, logAudit } from '../services/audit.service.js'

export interface GeraeteRouteOptions { db: Db }

const IdParam = z.object({ id: z.string().guid() })
const AUS     = { fehler: 'Die Gerätefreigabe ist auf dieser Kassa nicht eingeschaltet.' }

export const geraeteRoute: FastifyPluginAsync<GeraeteRouteOptions> = async (fastify, opts) => {
  const admin    = { onRequest: [fastify.requireRolle('admin')] }
  const freigabe = fastify.geraeteFreigabe

  fastify.get('/geraete', admin, async (request, reply) => {
    const antwort: GeraeteListe = {
      aktiv:   freigabe.aktiv,
      geraete: freigabe.aktiv ? await freigabe.liste(request.user.mandantId, request.user.geraetId) : [],
    }
    return reply.send(antwort)
  })

  fastify.post('/geraete/code', admin, async (request, reply) => {
    if (!freigabe.aktiv) return reply.status(409).send(AUS)
    const b = GeraeteCodeInputSchema.safeParse(request.body)
    if (!b.success) return reply.status(400).send({ fehler: 'Bitte einen Namen für das Gerät angeben (höchstens 60 Zeichen)' })

    const { code, gueltigBis } = await freigabe.codeErzeugen(request.user.mandantId, b.data.name, b.data.art)
    await logAudit(opts.db, {
      mandantId: request.user.mandantId,
      userId:    request.user.sub,
      aktion:    'geraet.code_erzeugt',
      details:   { name: b.data.name, art: b.data.art },
      ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
    }, fastify.log)
    const antwort: GeraeteCodeAntwort = { code, gueltigBis: gueltigBis.toISOString() }
    return reply.send(antwort)
  })

  fastify.post('/geraete/:id/sperren', admin, async (request, reply) => {
    if (!freigabe.aktiv) return reply.status(409).send(AUS)
    const p = IdParam.safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    if (p.data.id === request.user.geraetId) {
      return reply.status(409).send({ fehler: 'Das eigene Gerät kannst du nicht sperren — nimm dafür ein anderes.' })
    }
    const g = await freigabe.sperren(request.user.mandantId, p.data.id)
    if (!g) return reply.status(404).send({ fehler: 'Gerät nicht gefunden oder schon gesperrt' })
    await logAudit(opts.db, {
      mandantId: request.user.mandantId,
      userId:    request.user.sub,
      aktion:    'geraet.gesperrt',
      details:   { geraetId: p.data.id, name: g.name },
      ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
    }, fastify.log)
    return reply.send({ erfolgreich: true })
  })

  const rateLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: ipSchluessel } } }

  fastify.post('/geraete/einloesen', rateLimit, async (request, reply) => {
    if (!freigabe.aktiv) return reply.status(409).send(AUS)
    const b = GeraeteCodeEinloesenSchema.safeParse(request.body)
    if (!b.success) return reply.status(400).send({ fehler: 'Der Code hat 6 Ziffern' })

    const e = await freigabe.einloesen(b.data.code, 'app')
    if (!e.ok) {
      return e.grund === 'zu_viele'
        ? reply.status(429).send({ fehler: 'Zu viele Fehlversuche — bitte in 10 Minuten mit einem neuen Code probieren' })
        : reply.status(404).send({ fehler: 'Code unbekannt oder abgelaufen — bitte einen neuen erzeugen' })
    }
    await logAudit(opts.db, {
      mandantId: e.mandantId,
      aktion:    'geraet.freigegeben',
      details:   { geraetId: e.geraetId },
      ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
      userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
    }, fastify.log)
    const antwort: GeraeteEinloesenAntwort = { geraetToken: fastify.geraetVertrauen.ausstellen(e.mandantId, e.geraetId) }
    return reply.send(antwort)
  })
}
