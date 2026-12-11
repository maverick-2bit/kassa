/**
 * KDS-Routen für das Browser-basierte Küchen-Display.
 *
 *   GET  /api/kds/events?station=kueche&token=<jwt>   SSE-Stream
 *   GET  /api/kds/bons?station=kueche                 Aktive Bons laden
 *   GET  /api/kds/kassen                              Kassen-Liste (für Chat-Targeting)
 *   POST /api/kds/bon/:id/erledigt                    Bon abschließen
 *   POST /api/kds/bon/:id/teilbon                     Teilbon
 *   POST /api/kds/nachricht                           Nachricht an Kellner
 */

import type { FastifyPluginAsync } from 'fastify'
import type { JwtPayload } from '../auth/jwt.js'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import { onKdsEvent, emitKdsEvent } from '../sse/kds-event-bus.js'
import { emitKasseEvent } from '../sse/event-bus.js'
import { StationSchema } from '@kassa/shared'
import { bonierFallbackDrucker, bonierdrucker, kassen, kdsBons, kdsStationDrucker, mandanten, sbBestellungen } from '../db/schema.js'
import { holeBeleg } from '../services/beleg.service.js'
import {
  kdsOffeneBons,
  kdsUebersicht,
  kdsBonErledigt,
  kdsBonTeilbon,
  kdsPositionHaken,
  kdsArchivBons,
  kdsBonNachdrucken,
} from '../services/kds/kds-store.service.js'
import { sbAutoBereitNachBonErledigt } from '../services/sb-bestellung.service.js'
import { druckeErledigtBon } from '../services/bonierdrucker.service.js'

export interface KdsRouteOptions { db: Db }

const IdParam          = z.object({ id: z.string().guid() })
const StationQuery     = z.object({ station: z.string().min(1) })
const ArchivQuery      = z.object({
  station: z.string().optional(),
  limit:   z.coerce.number().int().min(1).max(200).default(50),
  offset:  z.coerce.number().int().min(0).default(0),
})
const TeilbonBody      = z.object({
  positionsMengen: z.array(z.object({
    id:    z.string().guid(),
    menge: z.number().int().positive().max(999),
  })).min(1).refine(
    arr => new Set(arr.map(p => p.id)).size === arr.length,
    { message: 'Doppelte positionId' },
  ),
})
const NachrichtBody    = z.object({
  text:     z.string().min(1).max(500),
  station:  z.string().min(1),
  /** Leer = Broadcast an alle Kassen des Mandanten */
  kasseIds: z.array(z.string().guid()).default([]),
})
const AntwortBody      = z.object({
  text:    z.string().min(1).max(500),
  /** Station, an die geantwortet wird (aus dem Original-Event) */
  station: z.string().min(1),
})

// ---------------------------------------------------------------------------
// Einrichtungs-Codes (PC-Pairing wie beim Fernseher): kurzlebig, einmalig,
// in-memory — ein Backend-Neustart macht offene Codes einfach ungültig.
// ---------------------------------------------------------------------------

const CODE_TTL_MS = 10 * 60_000
const einrichtungsCodes = new Map<string, { mandantId: string; gueltigBis: number }>()

// Brute-Force-Bremse für das öffentliche Einlösen: nach zu vielen
// Fehlversuchen pausiert das Einlösen bis zum Ablauf des Fensters.
let codeFehlversuche = 0
let codeFensterStart = 0
const MAX_FEHLVERSUCHE = 30

function pruneCodes(): void {
  const jetzt = Date.now()
  for (const [code, e] of einrichtungsCodes) {
    if (e.gueltigBis < jetzt) einrichtungsCodes.delete(code)
  }
}

const EinloesenBody = z.object({ code: z.string().trim().regex(/^\d{6}$/) })

export const kdsRoute: FastifyPluginAsync<KdsRouteOptions> = async (fastify, opts) => {

  const freigabe = fastify.geraeteFreigabe

  /** Langlebiger Geräte-Token — gemeinsame Quelle für QR und Einrichtungs-Code. */
  const signGeraeteToken = (mandantId: string, geraetId?: string): string =>
    fastify.jwt.sign(
      {
        sub:            'kds-geraet',
        mandantId,
        rolle:          'kellner',
        name:           'KDS-Bildschirm',
        berechtigungen: [],
        typ:            'kds_geraet',
        ...(geraetId ? { geraetId } : {}),
      },
      // Fest verbaute Bildschirme, Event-Betrieb: bewusst sehr lange gültig.
      { expiresIn: '3650d' },
    )

  // ── Einrichtungs-Code fürs PC-Pairing ──────────────────────────────────────
  // Am PC lässt sich kein QR scannen und niemand tippt einen JWT ab (User-
  // Befund: „muss extra mit AnyDesk den Token holen"). Die Geräte-Seite zeigt
  // einen 6-stelligen Code, das KDS tauscht ihn gegen den Geräte-Token.
  fastify.post('/kds/einrichtungscode', { onRequest: [fastify.requireRolle('admin')] }, async (request, reply) => {
    // Kassa im Internet: der Code liegt bei der Gerätefreigabe, der Bildschirm ist damit einzeln sperrbar
    if (freigabe.aktiv) {
      const neu = await freigabe.codeErzeugen(request.user.mandantId, 'Küchenbildschirm', 'kds')
      return reply.send({ code: neu.code, gueltigBis: neu.gueltigBis.toISOString() })
    }
    pruneCodes()
    const { randomInt } = await import('node:crypto')
    let code: string
    do { code = String(randomInt(0, 1_000_000)).padStart(6, '0') } while (einrichtungsCodes.has(code))
    const gueltigBis = Date.now() + CODE_TTL_MS
    einrichtungsCodes.set(code, { mandantId: request.user.mandantId, gueltigBis })
    return reply.send({ code, gueltigBis: new Date(gueltigBis).toISOString() })
  })

  // Öffentlich — das frische KDS-Gerät hat noch keinerlei Anmeldung.
  fastify.post('/kds/einrichtungscode/einloesen', async (request, reply) => {
    const b = EinloesenBody.safeParse(request.body)
    if (!b.success) return reply.status(400).send({ fehler: 'Code muss 6 Ziffern haben' })

    if (freigabe.aktiv) {
      const e = await freigabe.einloesen(b.data.code, 'kds')
      if (e.ok) return reply.send({ token: signGeraeteToken(e.mandantId, e.geraetId) })
      return e.grund === 'zu_viele'
        ? reply.status(429).send({ fehler: 'Zu viele Fehlversuche — bitte einige Minuten warten und neuen Code erzeugen' })
        : reply.status(404).send({ fehler: 'Code unbekannt oder abgelaufen — an der Kassa einen neuen erzeugen' })
    }

    const jetzt = Date.now()
    if (jetzt - codeFensterStart > CODE_TTL_MS) { codeFensterStart = jetzt; codeFehlversuche = 0 }
    if (codeFehlversuche >= MAX_FEHLVERSUCHE) {
      return reply.status(429).send({ fehler: 'Zu viele Fehlversuche — bitte einige Minuten warten und neuen Code erzeugen' })
    }

    const eintrag = einrichtungsCodes.get(b.data.code)
    if (!eintrag || eintrag.gueltigBis < jetzt) {
      codeFehlversuche++
      return reply.status(404).send({ fehler: 'Code unbekannt oder abgelaufen — an der Kassa einen neuen erzeugen' })
    }

    einrichtungsCodes.delete(b.data.code)   // einmal verwendbar
    return reply.send({ token: signGeraeteToken(eintrag.mandantId) })
  })

  // ── Geräte-Token für den KDS-Bildschirm ────────────────────────────────────
  // Küchen-Displays haben keinen Login: die Geräte-Seite holt hier einen
  // langlebigen Token und packt ihn in den KDS-QR. Der Token trägt typ
  // 'kds_geraet' und wird von authenticate außerhalb von /api/kds abgelehnt —
  // ein abfotografierter QR gibt also nur Küchen-Bons frei, nie die Kassa.
  fastify.post('/kds/geraete-token', { onRequest: [fastify.requireRolle('admin')] }, async (request, reply) => {
    // Im Internet kein Zehn-Jahres-Zugang im QR-Code, den niemand einzeln sperren kann — dort nur per Code
    if (freigabe.aktiv) return reply.status(409).send({ fehler: 'Küchenbildschirme werden hier mit dem Einrichtungs-Code verbunden.' })
    return reply.send({ token: signGeraeteToken(request.user.mandantId) })
  })

  /**
   * SB-Auto-„bereit": Bon gehört zu einer Terminal-Bestellung und ALLE ihre
   * Bons sind erledigt → Bestellung springt am Abholmonitor auf „bereit".
   */
  const pruefeSbBereit = async (bonId: string, mandantId: string): Promise<void> => {
    const [bon] = await opts.db
      .select({ sbBestellungId: kdsBons.sbBestellungId })
      .from(kdsBons)
      .where(eq(kdsBons.id, bonId))
      .limit(1)
    if (bon?.sbBestellungId) {
      await sbAutoBereitNachBonErledigt(opts.db, bon.sbBestellungId, mandantId)
    }
  }

  // ── SSE-Stream ──────────────────────────────────────────────────────────────
  fastify.get<{ Querystring: { station?: string; token?: string } }>(
    '/kds/events',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            station: { type: 'string' },
            token:   { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { token, station } = request.query

      if (!token)   return reply.status(401).send({ fehler: 'Token fehlt' })
      if (!station) return reply.status(400).send({ fehler: 'Station fehlt' })

      let payload: JwtPayload
      try {
        payload = fastify.jwt.verify<JwtPayload>(token)
      } catch {
        return reply.status(401).send({ fehler: 'Token ungültig' })
      }
      if (!await freigabe.erlaubt(payload)) return reply.status(401).send({ fehler: 'Gerät nicht freigegeben' })

      const { mandantId } = payload

      const raw = reply.raw
      raw.writeHead(200, {
        'Content-Type':     'text/event-stream; charset=utf-8',
        'Cache-Control':    'no-cache, no-transform',
        'Connection':       'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      raw.flushHeaders()

      // Snapshot: alle aktuell offenen Bons dieser Station senden
      const bons = await kdsOffeneBons(opts.db, mandantId, station)
      raw.write(`data: ${JSON.stringify({ typ: 'snapshot', bons })}\n\n`)

      // Heartbeat
      const heartbeat = setInterval(() => raw.write(': heartbeat\n\n'), 25_000)

      // KDS-Events dieser Station abonnieren
      const unsubscribe = onKdsEvent(mandantId, station, (event) => {
        raw.write(`data: ${JSON.stringify(event)}\n\n`)
      })

      // Gerät gesperrt → Strom sofort schließen
      const abmelden = freigabe.beobachte(payload.geraetId, () => raw.destroy())

      const cleanup = () => {
        clearInterval(heartbeat)
        unsubscribe()
        abmelden()
      }
      request.raw.on('close', cleanup)
      request.raw.on('error', cleanup)

      await new Promise<void>(resolve => {
        request.raw.on('close', resolve)
        request.raw.on('error', resolve)
      })
    },
  )

  // ── Dashboard-Übersicht ────────────────────────────────────────────────────
  fastify.get(
    '/kds/uebersicht',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const data = await kdsUebersicht(opts.db, request.user.mandantId)
      return reply.send(data)
    },
  )

  // ── Aktive Bons laden ───────────────────────────────────────────────────────
  fastify.get(
    '/kds/bons',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const q = StationQuery.safeParse(request.query)
      if (!q.success) return reply.status(400).send({ fehler: 'Station fehlt oder ungültig' })

      const bons = await kdsOffeneBons(opts.db, request.user.mandantId, q.data.station)
      return reply.send(bons)
    },
  )

  // ── Bon erledigt ────────────────────────────────────────────────────────────
  fastify.post(
    '/kds/bon/:id/erledigt',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const p = IdParam.safeParse(request.params)
      if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })

      // Vor dem Erledigen lesen: was ist jetzt noch offen? Genau das kommt auf
      // den Runner-Beleg — bereits per Teilbon gebuchte (und gedruckte) Teile
      // nicht erneut.
      const [vorher] = await opts.db
        .select()
        .from(kdsBons)
        .where(and(eq(kdsBons.id, p.data.id), eq(kdsBons.mandantId, request.user.mandantId)))
        .limit(1)

      const ok = await kdsBonErledigt(opts.db, p.data.id, request.user.mandantId)
      if (!ok) return reply.status(404).send({ fehler: 'Bon nicht gefunden oder bereits erledigt' })

      await pruefeSbBereit(p.data.id, request.user.mandantId)

      // Runner-Beleg (fire-and-forget): die noch offenen Positionen als
      // „BESTELLUNG KOMPLETT". War alles schon per Teilbon gedruckt → kein Druck.
      if (vorher) {
        const offen = vorher.positionen
          .filter(pos => !pos.erledigt && pos.menge - (pos.erledigtMenge ?? 0) > 0)
          .map(pos => ({ menge: pos.menge - (pos.erledigtMenge ?? 0), bezeichnung: pos.bezeichnung, preisLabel: '' }))
        if (offen.length > 0) {
          void druckeErledigtBon(opts.db, request.user.mandantId, {
            tischNummer: vorher.tisch,
            kellner:     vorher.kellner,
            fertig:      offen,
            rest:        [],
          }, vorher.station).catch(err => fastify.log.error({ err }, 'Erledigt-Bon-Druck fehlgeschlagen'))
        }
      }

      return reply.send({ erfolgreich: true })
    },
  )

  // ── Antwort vom Kellner ans KDS ────────────────────────────────────────────
  fastify.post(
    '/kds/antwort',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const b = AntwortBody.safeParse(request.body)
      if (!b.success) return reply.status(400).send({ fehler: b.error.issues })

      // Kassen-Bezeichnung für die Anzeige im KDS ermitteln
      const identity = await opts.db
        .select({ kassenId: kassen.kassenId, bezeichnung: kassen.bezeichnung })
        .from(kassen)
        .where(eq(kassen.mandantId, request.user.mandantId))
        .limit(1)
      const kasseBezeichnung = identity[0]?.bezeichnung ?? identity[0]?.kassenId ?? 'Kasse'

      emitKdsEvent(request.user.mandantId, b.data.station, {
        typ:              'kellner_antwort',
        text:             b.data.text,
        kasseBezeichnung,
        zeit:             new Date().toISOString(),
      })

      return reply.send({ erfolgreich: true })
    },
  )

  // ── Kassen-Liste für Chat-Targeting ────────────────────────────────────────
  fastify.get(
    '/kds/kassen',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const rows = await opts.db
        .select({ id: kassen.id, kassenId: kassen.kassenId, bezeichnung: kassen.bezeichnung })
        .from(kassen)
        .where(eq(kassen.mandantId, request.user.mandantId))
        .orderBy(kassen.kassenId)
      return reply.send(rows)
    },
  )

  // ── Nachricht an Kellner senden ────────────────────────────────────────────
  fastify.post(
    '/kds/nachricht',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const b = NachrichtBody.safeParse(request.body)
      if (!b.success) return reply.status(400).send({ fehler: b.error.issues })

      emitKasseEvent(request.user.mandantId, {
        typ:      'kds_nachricht',
        text:     b.data.text,
        station:  b.data.station,
        zeit:     new Date().toISOString(),
        kasseIds: b.data.kasseIds,
      })

      return reply.send({ erfolgreich: true })
    },
  )

  // ── Archiv ──────────────────────────────────────────────────────────────────
  fastify.get(
    '/kds/archiv',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const q = ArchivQuery.safeParse(request.query)
      if (!q.success) return reply.status(400).send({ fehler: q.error.issues })

      const bons = await kdsArchivBons(
        opts.db,
        request.user.mandantId,
        q.data.station ?? null,
        q.data.limit,
        q.data.offset,
      )
      return reply.send(bons)
    },
  )

  // ── Drucker je Station (KDS-Zuordnung): welcher Bonierdrucker druckt die KDS-Bons ──
  fastify.get('/kds/station-drucker', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    const rows = await opts.db
      .select({ station: kdsStationDrucker.station, bonierdruckerId: kdsStationDrucker.bonierdruckerId })
      .from(kdsStationDrucker)
      .where(eq(kdsStationDrucker.mandantId, request.user.mandantId))
    return reply.send({ eintraege: rows })
  })

  fastify.put('/kds/station-drucker', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    const body = z.object({
      station:         StationSchema,
      /** null = Zuordnung aufheben (wie früher: alle aktiven Bonierdrucker) */
      bonierdruckerId: z.string().guid().nullable(),
    }).safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    const mandantId = request.user.mandantId
    const { station, bonierdruckerId } = body.data

    if (bonierdruckerId === null) {
      await opts.db.delete(kdsStationDrucker)
        .where(and(eq(kdsStationDrucker.mandantId, mandantId), eq(kdsStationDrucker.station, station)))
      return reply.status(204).send()
    }

    const [drucker] = await opts.db
      .select({ id: bonierdrucker.id, istBackup: bonierdrucker.istBackup })
      .from(bonierdrucker)
      .where(and(eq(bonierdrucker.id, bonierdruckerId), eq(bonierdrucker.mandantId, mandantId)))
      .limit(1)
    if (!drucker) return reply.status(404).send({ fehler: 'Bonierdrucker nicht gefunden' })
    if (drucker.istBackup) return reply.status(400).send({ fehler: 'Ein Zweitdrucker kann keiner Station zugeordnet werden — er bekommt ohnehin eine Kopie jedes Bons' })

    await opts.db
      .insert(kdsStationDrucker)
      .values({ mandantId, station, bonierdruckerId })
      .onConflictDoUpdate({
        target: [kdsStationDrucker.mandantId, kdsStationDrucker.station],
        set:    { bonierdruckerId, updatedAt: new Date() },
      })
    return reply.status(204).send()
  })

  // ── Fester Fallback-Drucker: übernimmt, wenn ein Bonierdruck scheitert (kein Bon geht verloren) ──
  fastify.get('/kds/fallback-drucker', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    const [zeile] = await opts.db
      .select({ bonierdruckerId: bonierFallbackDrucker.bonierdruckerId })
      .from(bonierFallbackDrucker)
      .where(eq(bonierFallbackDrucker.mandantId, request.user.mandantId))
      .limit(1)
    return reply.send({ bonierdruckerId: zeile?.bonierdruckerId ?? null })
  })

  fastify.put('/kds/fallback-drucker', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    const body = z.object({ bonierdruckerId: z.string().guid().nullable() }).safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    const mandantId = request.user.mandantId
    const { bonierdruckerId } = body.data

    if (bonierdruckerId === null) {
      await opts.db.delete(bonierFallbackDrucker).where(eq(bonierFallbackDrucker.mandantId, mandantId))
      return reply.status(204).send()
    }
    const [drucker] = await opts.db
      .select({ id: bonierdrucker.id })
      .from(bonierdrucker)
      .where(and(eq(bonierdrucker.id, bonierdruckerId), eq(bonierdrucker.mandantId, mandantId)))
      .limit(1)
    if (!drucker) return reply.status(404).send({ fehler: 'Bonierdrucker nicht gefunden' })

    await opts.db
      .insert(bonierFallbackDrucker)
      .values({ mandantId, bonierdruckerId })
      .onConflictDoUpdate({ target: bonierFallbackDrucker.mandantId, set: { bonierdruckerId, updatedAt: new Date() } })
    return reply.status(204).send()
  })

  // ── Nachdrucken ─────────────────────────────────────────────────────────────
  fastify.post(
    '/kds/bon/:id/nachdrucken',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const p = IdParam.safeParse(request.params)
      if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })

      const ergebnis = await kdsBonNachdrucken(opts.db, p.data.id, request.user.mandantId)
      return reply.send(ergebnis)
    },
  )

  // ── Häkchen: 1 Stück als fertig markieren (nur Anzeige, KEIN Druck) ────────
  fastify.post(
    '/kds/bon/:id/haken',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const p = IdParam.safeParse(request.params)
      if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })
      const b = z.object({ positionId: z.string().guid() }).safeParse(request.body)
      if (!b.success) return reply.status(400).send({ fehler: 'positionId fehlt oder ungültig' })

      const result = await kdsPositionHaken(opts.db, p.data.id, request.user.mandantId, b.data.positionId)
      if (!result) return reply.status(404).send({ fehler: 'Bon/Position nicht gefunden oder bereits erledigt' })
      return reply.send(result)
    },
  )

  // ── Teilbon ─────────────────────────────────────────────────────────────────
  fastify.post(
    '/kds/bon/:id/teilbon',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const p = IdParam.safeParse(request.params)
      if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })

      const b = TeilbonBody.safeParse(request.body)
      if (!b.success) return reply.status(400).send({ fehler: b.error.issues })

      const result = await kdsBonTeilbon(
        opts.db,
        p.data.id,
        request.user.mandantId,
        b.data.positionsMengen,
      )
      if (!result) return reply.status(404).send({ fehler: 'Bon nicht gefunden oder bereits erledigt' })

      // Teilbon kann den Bon vervollständigen → SB-Auto-„bereit" prüfen
      await pruefeSbBereit(p.data.id, request.user.mandantId)

      // Runner-Beleg (fire-and-forget): die gerade gebuchten Teile groß,
      // darunter klein was noch fehlt — der Runner kann dem Gast sagen,
      // was nachgeliefert wird. Kein Rest mehr → „BESTELLUNG KOMPLETT".
      const bonNachher = result.bon
      const posById    = new Map(bonNachher.positionen.map(pos => [pos.id, pos]))
      const fertig = b.data.positionsMengen
        .map(pm => {
          const pos = posById.get(pm.id)
          return pos ? { menge: pm.menge, bezeichnung: pos.bezeichnung, preisLabel: '' } : null
        })
        .filter((z): z is { menge: number; bezeichnung: string; preisLabel: string } => z !== null)
      const rest = bonNachher.positionen
        .filter(pos => !pos.erledigt && pos.menge - (pos.erledigtMenge ?? 0) > 0)
        .map(pos => ({ menge: pos.menge - (pos.erledigtMenge ?? 0), bezeichnung: pos.bezeichnung, preisLabel: '' }))
      if (fertig.length > 0) {
        void druckeErledigtBon(opts.db, request.user.mandantId, {
          tischNummer: bonNachher.tisch,
          kellner:     bonNachher.kellner,
          fertig,
          rest,
        }, bonNachher.station).catch(err => fastify.log.error({ err }, 'Teilbon-Druck fehlgeschlagen'))
      }

      return reply.send({ erfolgreich: true })
    },
  )

  // ── SB-Bestellung: Beleg + Mandant für den Rechnungsdruck am KDS ────────────
  fastify.get(
    '/kds/sb/:id/rechnung',
    { onRequest: [fastify.authenticate] },
    async (request, reply) => {
      const p = IdParam.safeParse(request.params)
      if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })

      const [sb] = await opts.db
        .select()
        .from(sbBestellungen)
        .where(and(eq(sbBestellungen.id, p.data.id), eq(sbBestellungen.mandantId, request.user.mandantId)))
        .limit(1)
      if (!sb?.belegId) return reply.status(404).send({ fehler: 'Bestellung oder Beleg nicht gefunden' })

      const beleg = await holeBeleg(opts.db, sb.belegId, request.user.mandantId)
      if (!beleg) return reply.status(404).send({ fehler: 'Beleg nicht gefunden' })

      const [mandant] = await opts.db
        .select({ firmenname: mandanten.firmenname, uid: mandanten.uid })
        .from(mandanten)
        .where(eq(mandanten.id, request.user.mandantId))
        .limit(1)

      return reply.send({ beleg, mandant, bestellNummer: sb.bestellNummer })
    },
  )
}
