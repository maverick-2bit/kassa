/**
 * Aufträge an die Boxen (Betrieb einrichten) — alles nur mit Sitzung.
 *
 *   GET    /api/vorlagen                    Vorlagen (Grundstruktur: Warengruppen, Artikel, Optionen)
 *   POST   /api/vorlagen                    Vorlage hochladen (Layout-Datei aus der Kassa)
 *   DELETE /api/vorlagen/:id
 *   GET    /api/auftrags-ziele              Betriebe auf den Boxen, an die sich Aufträge richten lassen
 *   GET    /api/auftraege                   Aufträge mit Stand und Ergebnis
 *   POST   /api/auftraege                   Auftrag anlegen (das Portal signiert ihn)
 *   POST   /api/auftraege/:id/zuruecknehmen nur solange noch keine Box ihn abgeholt hat
 */

import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { AuftragAnlegenSchema, VorlageAnlegenSchema } from '@kassa/shared'
import type { Db } from '../db/client.js'
import {
  legeAuftragAn, legeVorlageAn, listeAuftraege, listeVorlagen, listeZiele, loescheVorlage, storniereAuftrag,
  type AuftragEinstellungen,
} from '../services/auftrag.service.js'

export interface AuftragRouteOptions {
  db:            Db
  einstellungen: AuftragEinstellungen
  jetzt:         () => Date
}

const IdParam = z.object({ id: z.string().guid() })

/** Eine Vorlage kann tausende Artikel enthalten — deutlich mehr als eine Meldung (1 MB). */
const VORLAGE_MAX_BYTES = 8 * 1024 * 1024

function ersteMeldung(fehler: z.ZodError): string {
  const i = fehler.issues[0]
  return i ? `${i.path.join('.') || 'Eingabe'}: ${i.message}` : 'Ungültige Eingabe'
}

export const auftragRoute: FastifyPluginAsync<AuftragRouteOptions> = async (fastify, opts) => {
  const { db, einstellungen, jetzt } = opts
  const auth = { onRequest: [fastify.authentifiziere] }

  fastify.get('/vorlagen', auth, async (_request, reply) => reply.send(await listeVorlagen(db)))

  fastify.post('/vorlagen', { ...auth, bodyLimit: VORLAGE_MAX_BYTES }, async (request, reply) => {
    const eingabe = VorlageAnlegenSchema.safeParse(request.body)
    if (!eingabe.success) return reply.status(400).send({ fehler: ersteMeldung(eingabe.error) })
    return reply.status(201).send(await legeVorlageAn(db, eingabe.data))
  })

  fastify.delete('/vorlagen/:id', auth, async (request, reply) => {
    const p = IdParam.safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    await loescheVorlage(db, p.data.id)
    return reply.status(204).send()
  })

  fastify.get('/auftrags-ziele', auth, async (_request, reply) => reply.send(await listeZiele(db)))

  fastify.get('/auftraege', auth, async (_request, reply) =>
    reply.send(await listeAuftraege(db, einstellungen.schluessel !== '', jetzt())))

  fastify.post('/auftraege', auth, async (request, reply) => {
    const eingabe = AuftragAnlegenSchema.safeParse(request.body)
    if (!eingabe.success) return reply.status(400).send({ fehler: ersteMeldung(eingabe.error) })
    return reply.status(201).send(await legeAuftragAn(db, einstellungen, request.user.email, eingabe.data, jetzt()))
  })

  fastify.post('/auftraege/:id/zuruecknehmen', auth, async (request, reply) => {
    const p = IdParam.safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
    await storniereAuftrag(db, p.data.id, jetzt())
    return reply.status(204).send()
  })
}
