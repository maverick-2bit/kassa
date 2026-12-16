/**
 * Fastify-Auth-Plugin: registriert @fastify/jwt und stellt die
 * authenticate + requireRolle Decorators bereit.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fastifyJwt from '@fastify/jwt'
import { GERAET_FREIGABE_CODE, PASSWORT_AENDERN_CODE, type Berechtigung, type Rolle } from '@kassa/shared'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { GeraeteFreigabe } from '../services/geraete-freigabe.service.js'
import { erstelleGeraetVertrauen } from './geraet-vertrauen.js'
import { sitzungGilt } from './sitzungs-grenze.js'
import { alsWaechter } from './waechter.js'
import './jwt.js'

/** Was eine Anmeldung mit Erstpasswort darf, bevor ein eigenes Passwort gesetzt ist */
const NUR_MIT_PFLICHT = new Set(['GET /api/auth/me', 'POST /api/auth/passwort-aendern'])

export async function registerAuth(fastify: FastifyInstance, config: Config, db: Db): Promise<void> {
  await fastify.register(fastifyJwt, {
    secret: config.JWT_SECRET,
    sign:   { expiresIn: config.JWT_EXPIRES_IN },
  })

  // Geräte-Merkmal für die PIN-Bremse — eigener Schlüssel, kein JWT (siehe geraet-vertrauen.ts)
  fastify.decorate('geraetVertrauen', erstelleGeraetVertrauen(config.JWT_SECRET))

  // Gerätefreigabe (Kassen im Internet, GERAETE_FREIGABE=true) — ausgeschaltet lässt sie alles durch
  const freigabe = new GeraeteFreigabe({ db, aktiv: config.GERAETE_FREIGABE, jwtSecret: config.JWT_SECRET })
  fastify.decorate('geraeteFreigabe', freigabe)

  /** JWT prüfen und (falls eingeschaltet) das Gerät dahinter. false = die Anfrage ist schon beantwortet. */
  const angemeldet = async (request: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    try {
      await request.jwtVerify()
    } catch {
      void reply.status(401).send({ fehler: 'Authentifizierung erforderlich' })
      return false
    }
    if (!await freigabe.erlaubt(request.user)) {
      // 401: die Oberfläche meldet ab und zeigt die Anmeldung — dort fragt sie nach dem Einrichtungs-Code
      void reply.status(401).send({ fehler: 'Dieses Gerät ist nicht (mehr) freigegeben', code: GERAET_FREIGABE_CODE })
      return false
    }
    // Passwort seither geändert → diese Anmeldung gilt nicht mehr (Geräte-Tokens haben kein Passwort)
    if (!request.user.typ && !sitzungGilt(request.user.sub, request.user.iat)) {
      void reply.status(401).send({ fehler: 'Das Passwort wurde geändert — bitte neu anmelden' })
      return false
    }
    // Erstpasswort: bis zur Änderung nur die Änderung selbst und das eigene Konto
    if (request.user.pwPflicht && !NUR_MIT_PFLICHT.has(`${request.method} ${request.url.split('?')[0]}`)) {
      void reply.status(403).send({ fehler: 'Bitte zuerst ein eigenes Passwort festlegen', code: PASSWORT_AENDERN_CODE })
      return false
    }
    return true
  }

  // Geräte-Token (langlebig, z. B. KDS-Bildschirm, Einlass-Scanner) dürfen NUR
  // ihre Geräte-Routen benutzen — überall sonst zählen sie als nicht angemeldet.
  const GERAETE_BEREICH = {
    kds_geraet:     { pfad: '/api/kds/',     fehler: 'Geräte-Token gilt nur für das KDS' },
    einlass_geraet: { pfad: '/api/einlass/', fehler: 'Geräte-Token gilt nur für den Einlass' },
  } as const
  const geraetBereich = (request: FastifyRequest) =>
    request.user.typ ? GERAETE_BEREICH[request.user.typ] : undefined

  // Jeder Wächter trägt ein Merkmal, WAS er prüft (auth/waechter.ts) — tests/route-schutz.test.ts liest daran ab,
  // welche Route wie geschützt ist.
  fastify.decorate('authenticate', alsWaechter(async (request: FastifyRequest, reply: FastifyReply) => {
    if (!await angemeldet(request, reply)) return reply
    const bereich = geraetBereich(request)
    if (bereich && !request.url.startsWith(bereich.pfad)) {
      return reply.status(403).send({ fehler: bereich.fehler })
    }
  }, { art: 'angemeldet' }))

  fastify.decorate('requireRolle', (...rollen: Rolle[]) =>
    alsWaechter(async (request: FastifyRequest, reply: FastifyReply) => {
      if (!await angemeldet(request, reply)) return reply
      // Geräte-Token haben keine Rollen/Berechtigungen — nie hier durchlassen
      const bereich = geraetBereich(request)
      if (bereich) {
        return reply.status(403).send({ fehler: bereich.fehler })
      }
      if (!rollen.includes(request.user.rolle)) {
        return reply.status(403).send({ fehler: `Erforderliche Rolle: ${rollen.join(' oder ')}` })
      }
    }, { art: 'rolle', rollen }),
  )

  // Berechtigungs-Decorator: Admin darf immer, Kellner nur wenn mindestens eine der genannten Berechtigungen im
  // Token steht (mehrere = „oder": ein Endpunkt, den zwei Seiten brauchen, z. B. Kasse UND Tischabrechnung).
  fastify.decorate('requireBerechtigung', (...berechtigungen: Berechtigung[]) =>
    alsWaechter(async (request: FastifyRequest, reply: FastifyReply) => {
      if (!await angemeldet(request, reply)) return reply
      // Geräte-Token haben keine Rollen/Berechtigungen — nie hier durchlassen
      const bereich = geraetBereich(request)
      if (bereich) {
        return reply.status(403).send({ fehler: bereich.fehler })
      }
      if (
        request.user.rolle !== 'admin' &&
        !berechtigungen.some(b => request.user.berechtigungen?.includes(b))
      ) {
        return reply.status(403).send({ fehler: 'Keine Berechtigung' })
      }
    }, { art: 'berechtigung', berechtigungen }),
  )
}
