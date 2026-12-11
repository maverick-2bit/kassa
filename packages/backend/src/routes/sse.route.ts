/**
 * SSE-Route: GET /sse/events?token=<jwt>
 *
 * EventSource im Browser kann keine Authorization-Header senden,
 * daher JWT als Query-Parameter. Der Token wird serverseitig verifiziert.
 */

import type { FastifyPluginAsync } from 'fastify'
import type { JwtPayload } from '../auth/jwt.js'
import { onKasseEvent } from '../sse/event-bus.js'

export const sseRoute: FastifyPluginAsync = async (fastify) => {
  fastify.get<{ Querystring: { token?: string } }>(
    '/sse/events',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { token: { type: 'string' } },
        },
      },
    },
    async (request, reply) => {
      const token = request.query.token
      if (!token) {
        return reply.status(401).send({ fehler: 'Token fehlt' })
      }

      let payload: JwtPayload
      try {
        payload = fastify.jwt.verify<JwtPayload>(token)
      } catch {
        return reply.status(401).send({ fehler: 'Token ungültig' })
      }
      // Einlass-Scanner brauchen den Kassen-Ereignisstrom nicht — ein
      // abfotografierter Einrichtungs-QR darf keine Verkäufe mitlesen.
      // (Das KDS-Gerät bleibt zugelassen: es bekommt seine Bons über SSE.)
      if (payload.typ === 'einlass_geraet') {
        return reply.status(403).send({ fehler: 'Geräte-Token gilt nur für den Einlass' })
      }

      if (!await fastify.geraeteFreigabe.erlaubt(payload)) return reply.status(401).send({ fehler: 'Gerät nicht freigegeben' })

      const { mandantId } = payload

      // SSE-Header setzen — Fastify-reply nicht serialisieren
      const raw = reply.raw
      raw.writeHead(200, {
        'Content-Type':  'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection:      'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      raw.flushHeaders()

      // Heartbeat alle 25s um Proxies/Load-Balancer-Timeouts zu verhindern
      const heartbeat = setInterval(() => {
        raw.write(': heartbeat\n\n')
      }, 25_000)

      const unsubscribe = onKasseEvent(mandantId, (event) => {
        raw.write(`data: ${JSON.stringify(event)}\n\n`)
      })

      // Gerät gesperrt → Strom sofort schließen
      const abmelden = fastify.geraeteFreigabe.beobachte(payload.geraetId, () => raw.destroy())

      const cleanup = () => {
        clearInterval(heartbeat)
        unsubscribe()
        abmelden()
      }

      request.raw.on('close', cleanup)
      request.raw.on('error', cleanup)

      // Reply nie beenden — Verbindung bleibt offen bis Client disconnect
      await new Promise<void>((resolve) => {
        request.raw.on('close', resolve)
        request.raw.on('error', resolve)
      })
    },
  )
}
