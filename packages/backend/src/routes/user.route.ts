import type { FastifyPluginAsync } from 'fastify'
import { eq } from 'drizzle-orm'
import {
  PasswortZuruecksetzenInputSchema,
  UserCreateInputSchema,
  UserUpdateInputSchema,
  type ErstPasswort,
  type User,
  type UserAngelegt,
} from '@kassa/shared'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { mandanten } from '../db/schema.js'
import { logAudit, getClientIp } from '../services/audit.service.js'
import { oeffentlicheBasisUrl } from '../services/basis-url.js'
import { EmailVersandError, isEmailAktiv, sendeZugangEmail } from '../services/email.service.js'
import { PasswortError } from '../services/passwort.service.js'
import {
  listUsers,
  createUser,
  updateUser,
  deactivateUser,
  setzePasswortZurueck,
  UserError,
} from '../services/user.service.js'
import { uuidParam } from './uuid-param.js'

export interface UserRouteOptions {
  db: Db
  /** Für den Versand der Zugangsdaten — ohne: kein Versand */
  config?: Config
}

export const userRoute: FastifyPluginAsync<UserRouteOptions> = async (fastify, opts) => {
  const adminOnly = { onRequest: [fastify.requireRolle('admin')] }

  /**
   * Zugangsdaten mit dem Erstpasswort per Mail. Scheitert der Versand, bleibt das Passwort trotzdem gesetzt —
   * die Oberfläche zeigt es an, der Admin gibt es dann selbst weiter.
   */
  async function zugangMitteilen(
    user: User, passwort: string, perMail: boolean, mandantId: string,
  ): Promise<ErstPasswort> {
    if (!perMail) return { erstPasswort: passwort, perMail: false }
    if (!opts.config || !isEmailAktiv(opts.config)) {
      return { erstPasswort: passwort, perMail: false, mailFehler: 'Der Mailversand ist in dieser Kassa nicht eingerichtet.' }
    }
    const [m] = await opts.db.select({ firmenname: mandanten.firmenname }).from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)
    const basis = oeffentlicheBasisUrl(opts.config)
    try {
      await sendeZugangEmail(user.email, {
        firmenname: m?.firmenname ?? 'Kassa',
        name:       user.name,
        email:      user.email,
        passwort,
        anmeldung:  basis ? `${basis}/login` : null,
      }, opts.config)
      return { erstPasswort: passwort, perMail: true }
    } catch (err) {
      if (err instanceof EmailVersandError) {
        return { erstPasswort: passwort, perMail: false, mailFehler: `Der Mailserver hat abgelehnt: ${err.message}` }
      }
      throw err
    }
  }

  fastify.get('/users', adminOnly, async (request, reply) => {
    const users = await listUsers(request.user.mandantId, { db: opts.db })
    return reply.send(users)
  })

  fastify.post('/users', adminOnly, async (request, reply) => {
    const parsed = UserCreateInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const { user, erstPasswort } = await createUser(parsed.data, request.user.mandantId, { db: opts.db })
      const antwort: UserAngelegt = erstPasswort
        ? { ...user, zugang: await zugangMitteilen(user, erstPasswort, parsed.data.zugangPerMail === true, request.user.mandantId) }
        : user
      return reply.status(201).send(antwort)
    } catch (err) {
      if (err instanceof UserError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.put('/users/:id', adminOnly, async (request, reply) => {
    const id = uuidParam(request.params)
    const parsed = UserUpdateInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const user = await updateUser(id, parsed.data, request.user.mandantId, { db: opts.db }, request.user.sub)
      return reply.send(user)
    } catch (err) {
      if (err instanceof UserError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // Neues Erstpasswort: der Benutzer muss es bei der nächsten Anmeldung ändern, seine laufenden Anmeldungen enden
  fastify.post('/users/:id/passwort-zuruecksetzen', adminOnly, async (request, reply) => {
    const id = uuidParam(request.params)
    const parsed = PasswortZuruecksetzenInputSchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const { user, passwort } = await setzePasswortZurueck(id, request.user.mandantId, request.user.sub, { db: opts.db })
      await logAudit(opts.db, {
        mandantId: request.user.mandantId, userId: request.user.sub, aktion: 'passwort.zurueckgesetzt',
        details:   { zielUserId: id, perMail: parsed.data.perMail },
        ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
        userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
      }, fastify.log)
      return reply.send(await zugangMitteilen(user, passwort, parsed.data.perMail, request.user.mandantId))
    } catch (err) {
      if (err instanceof UserError || err instanceof PasswortError) {
        return reply.status(err.httpStatus).send({ fehler: err.message })
      }
      throw err
    }
  })

  fastify.delete('/users/:id', adminOnly, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      const user = await deactivateUser(id, request.user.mandantId, request.user.sub, { db: opts.db })
      return reply.send(user)
    } catch (err) {
      if (err instanceof UserError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })
}
