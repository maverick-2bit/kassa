/**
 * Netzscan in den Kassa-Einstellungen (nur Administratoren, siehe auth/route-rechte.ts).
 *   GET  /api/netzscan/vorschlag   Bereiche aus den bekannten Druckern des Betriebs (und der Adresse der Kassa)
 *   POST /api/netzscan             { bereiche: ["192.168.1.0/24"] } → gefundene Geräte, Drucker zuerst
 *
 * Grenzen wie beim Portal-Auftrag (shared/schemas/netzscan.ts): nur private Netze, höchstens /24 je Bereich, höchstens
 * vier Bereiche, ein Scan zugleich. Nur TCP-Verbindungsaufbau und SNMP-Abfrage — an die Drucker geht kein Druckauftrag.
 */

import type { FastifyPluginAsync } from 'fastify'
import { NetzScanAnfrageSchema } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { logAudit } from '../services/audit.service.js'
import { scanneNetz, vorschlagBereiche, type ScanOptionen } from '../services/netzscan/netzscan.service.js'

export interface NetzscanRouteOptions {
  db:    Db
  /** Für Tests: Werkzeuge des Scanners */
  scan?: ScanOptionen
}

export const netzscanRoute: FastifyPluginAsync<NetzscanRouteOptions> = async (fastify, opts) => {
  const auth = { onRequest: [fastify.authenticate] }

  fastify.get('/netzscan/vorschlag', auth, async (request) => ({
    bereiche: await vorschlagBereiche(opts.db, request.user.mandantId, opts.scan?.eigeneAdressen),
  }))

  fastify.post('/netzscan', auth, async (request, reply) => {
    const eingabe = NetzScanAnfrageSchema.safeParse(request.body)
    if (!eingabe.success) {
      const i = eingabe.error.issues[0]
      return reply.status(400).send({ fehler: i?.message ?? 'Ungültiger Bereich' })
    }
    const ergebnis = await scanneNetz(eingabe.data.bereiche, opts.scan)
    await logAudit(opts.db, {
      mandantId: request.user.mandantId, userId: request.user.sub, aktion: 'netzscan.lokal', ipAdresse: request.ip,
      details: { bereiche: ergebnis.bereiche, geraete: ergebnis.geraete.length, drucker: ergebnis.geraete.filter(g => g.drucker).length },
    })
    return reply.send(ergebnis)
  })
}
