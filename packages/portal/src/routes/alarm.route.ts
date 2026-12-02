/**
 * Alarme — alles nur mit Sitzung.
 *
 *   GET  /api/alarme                     offene und kürzlich behobene Alarme + welche Benachrichtigungswege eingerichtet sind
 *   POST /api/alarme/:id/quittieren      „ich kümmere mich" — keine Erinnerungen mehr (die Entwarnung kommt trotzdem)
 *   POST /api/alarme/testnachricht       schickt eine Testnachricht an jeden eingerichteten Weg (zum Einrichten)
 */

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import type { Kanal } from '../services/kanaele.js'
import { listeAlarme, quittiereAlarm, sendeTestnachricht } from '../services/alarm.service.js'

export interface AlarmRouteOptions {
  db:           Db
  kanaele:      readonly Kanal[]
  portalUrl:    string | null
  jetzt:        () => Date
  /** Testnachrichten je Minute (Tests heben das an) */
  testLimit:    number
}

const IdParam = z.object({ id: z.string().guid() })

export const alarmRoute: FastifyPluginAsync<AlarmRouteOptions> = async (fastify, opts) => {
  const { db, kanaele, portalUrl, jetzt } = opts
  const auth = { onRequest: [fastify.authentifiziere] }
  const eingerichtet = () => ({ email: kanaele.some(k => k.name === 'email'), push: kanaele.some(k => k.name === 'push') })

  fastify.get('/alarme', auth, async (_request, reply) => reply.send(await listeAlarme(db, eingerichtet(), jetzt())))

  fastify.post('/alarme/:id/quittieren', auth, async (request, reply) => {
    const p = IdParam.safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    await quittiereAlarm(db, p.data.id, request.user.email, jetzt())
    return reply.status(204).send()
  })

  fastify.post('/alarme/testnachricht', { ...auth, config: { rateLimit: { max: opts.testLimit, timeWindow: '1 minute' } } }, async (_request, reply) =>
    reply.send(await sendeTestnachricht(kanaele, portalUrl)))
}
