/**
 * Leitstand — Verwaltung/Diagnose in der Kassa (Einstellungen → System → Leitstand), nur Admin.
 *
 *  GET  /system/leitstand       Zustand der Status-Meldung dieser Box: aktiv?, Hostname des
 *                               Leitstands (NIE die ganze Adresse, NIE das Token), Intervall,
 *                               letzte erfolgreiche Meldung, letzter Fehler, nächster Versuch.
 *  POST /system/leitstand/test  sendet SOFORT eine Meldung und liefert das Ergebnis (HTTP-Status
 *                               des Leitstands, Dauer, Hinweise des Servers). 409, wenn der
 *                               Dienst nicht eingerichtet ist.
 *
 * Es geht um den PC, auf dem diese Kassa läuft — nicht um einen Mandanten; die Routen
 * schreiben nichts und konfigurieren nichts (Einrichtung: .env der Box, siehe ops/DEPLOYMENT.md).
 */

import type { FastifyPluginAsync } from 'fastify'
import type { LeitstandHeartbeat } from '../services/leitstand-heartbeat.service.js'

export interface LeitstandRouteOptions { leitstand: LeitstandHeartbeat }

export const leitstandRoute: FastifyPluginAsync<LeitstandRouteOptions> = async (fastify, opts) => {
  const adminOnly = { onRequest: [fastify.requireRolle('admin')] }

  fastify.get('/system/leitstand', adminOnly, async () => opts.leitstand.status())

  fastify.post('/system/leitstand/test', adminOnly, async (_request, reply) => {
    const ergebnis = await opts.leitstand.sendeTest()
    if (!ergebnis) {
      return reply.status(409).send({
        fehler: 'Der Leitstand ist auf dieser Kassa nicht eingerichtet (LEITSTAND_URL und LEITSTAND_TOKEN) — siehe ops/DEPLOYMENT.md',
      })
    }
    return reply.send(ergebnis)
  })
}
