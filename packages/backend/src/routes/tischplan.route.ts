import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import {
  TischplanBereichErstellenSchema,
  TischplanBereichAktualisierenSchema,
  TischplanElementErstellenSchema,
  TischplanElementAktualisierenSchema,
  TischplanUebernahmeSchema,
  TischplanLogoSchema,
} from '@kassa/shared'
import {
  listeBereiche,
  erstelleBereich,
  aktualisiereBereich,
  loescheBereich,
  erstelleElement,
  aktualisiereElement,
  loescheElement,
  uebernehmeVorlage,
  ladeLogo,
  speichereLogo,
  loescheLogo,
  TischplanError,
  type TischplanServiceDeps,
} from '../services/tischplan.service.js'
import { uuidParam } from './uuid-param.js'

export interface TischplanRouteOptions {
  deps: TischplanServiceDeps
}

export const tischplanRoute: FastifyPluginAsync<TischplanRouteOptions> = async (fastify, opts) => {
  const auth    = { onRequest: [fastify.authenticate] }
  const adminOk = { onRequest: [fastify.requireRolle('admin')] }

  // GET /api/tischplan/bereiche?kasseId=...
  fastify.get('/tischplan/bereiche', auth, async (request, reply) => {
    // Ungeprüft lief „kein-uuid" bis in Postgres (22P02 → 500)
    const q = z.object({ kasseId: z.string().guid() }).safeParse(request.query)
    if (!q.success) return reply.status(400).send({ fehler: 'kasseId fehlt oder ist ungültig' })
    const bereiche = await listeBereiche(q.data.kasseId, request.user.mandantId, opts.deps)
    return reply.send(bereiche)
  })

  // POST /api/tischplan/bereiche — nur Admin
  fastify.post('/tischplan/bereiche', adminOk, async (request, reply) => {
    const parsed = TischplanBereichErstellenSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const bereich = await erstelleBereich(parsed.data, request.user.mandantId, opts.deps)
      return reply.status(201).send(bereich)
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // PATCH /api/tischplan/bereiche/:id — nur Admin
  fastify.patch('/tischplan/bereiche/:id', adminOk, async (request, reply) => {
    const id = uuidParam(request.params)
    const parsed = TischplanBereichAktualisierenSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      await aktualisiereBereich(id, request.user.mandantId, parsed.data, opts.deps)
      return reply.status(204).send()
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // DELETE /api/tischplan/bereiche/:id — nur Admin
  fastify.delete('/tischplan/bereiche/:id', adminOk, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      await loescheBereich(id, request.user.mandantId, opts.deps)
      return reply.status(204).send()
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // GET /api/tischplan/logo — Logo für den gedruckten Tischplan ({ logo: null } = keins)
  fastify.get('/tischplan/logo', auth, async (request, reply) => {
    return reply.send({ logo: await ladeLogo(request.user.mandantId, opts.deps) })
  })

  // PUT /api/tischplan/logo — nur Admin
  fastify.put('/tischplan/logo', adminOk, async (request, reply) => {
    const parsed = TischplanLogoSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues[0]?.message ?? 'Ungültiges Logo' })
    await speichereLogo(request.user.mandantId, parsed.data, opts.deps)
    return reply.status(204).send()
  })

  // DELETE /api/tischplan/logo — nur Admin
  fastify.delete('/tischplan/logo', adminOk, async (request, reply) => {
    await loescheLogo(request.user.mandantId, opts.deps)
    return reply.status(204).send()
  })

  // POST /api/tischplan/uebernahme — nur Admin: ganzer Bereich aus dem Tischplan-Assistenten
  fastify.post('/tischplan/uebernahme', adminOk, async (request, reply) => {
    const parsed = TischplanUebernahmeSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const bereich = await uebernehmeVorlage(parsed.data, request.user.mandantId, opts.deps)
      return reply.status(201).send(bereich)
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // POST /api/tischplan/elemente — nur Admin
  fastify.post('/tischplan/elemente', adminOk, async (request, reply) => {
    const parsed = TischplanElementErstellenSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const el = await erstelleElement(parsed.data, request.user.mandantId, opts.deps)
      return reply.status(201).send(el)
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // PATCH /api/tischplan/elemente/:id — nur Admin
  fastify.patch('/tischplan/elemente/:id', adminOk, async (request, reply) => {
    const id = uuidParam(request.params)
    const parsed = TischplanElementAktualisierenSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      await aktualisiereElement(id, request.user.mandantId, parsed.data, opts.deps)
      return reply.status(204).send()
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // DELETE /api/tischplan/elemente/:id — nur Admin
  fastify.delete('/tischplan/elemente/:id', adminOk, async (request, reply) => {
    const id = uuidParam(request.params)
    try {
      await loescheElement(id, request.user.mandantId, opts.deps)
      return reply.status(204).send()
    } catch (err) {
      if (err instanceof TischplanError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })
}
