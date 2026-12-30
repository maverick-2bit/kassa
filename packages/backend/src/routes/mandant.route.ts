/**
 * Mandanten-Einstellungen
 *
 *  GET  /api/mandanten/module
 *  PATCH /api/mandanten/module
 *
 *  GET  /api/mandanten/stammdaten
 *    → Firmenname, UID, Belegfußtext
 *
 *  PATCH /api/mandanten/stammdaten
 *    → Belegfußtext ändern (erfordert Berechtigung "einstellungen")
 *
 *  GET   /api/mandanten/pin-laenge   (Admin) → Länge + PINs je Länge
 *  PATCH /api/mandanten/pin-laenge   (Admin) → 4 oder 6 Ziffern
 *
 *  GET    /api/mandanten/tagesbeginn      → Geschäftstag: Historie + aktueller Geschäftstag
 *  POST   /api/mandanten/tagesbeginn      (Admin) → neuer Tagesbeginn ab Stichtag
 *  DELETE /api/mandanten/tagesbeginn/:id  (Admin) → geplanten Wechsel zurücknehmen
 */

import type { FastifyPluginAsync } from 'fastify'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import type { Config } from '../config.js'
import { mandanten, users } from '../db/schema.js'
import {
  MandantFreigabenUpdateSchema,
  MandantModuleUpdateSchema,
  MandantPinLaengeUpdateSchema,
  MandantStammdatenUpdateSchema,
  normalisiereIban,
  TagesbeginnInputSchema,
  type MandantPinLaenge,
} from '@kassa/shared'
import { encryptPrivateKey } from '../crypto/master-key.js'
import { globaleStripeKonfig, ladeStripeKonfig, testeStripeVerbindung } from '../services/stripe.service.js'
import { getClientIp, logAudit } from '../services/audit.service.js'
import { ladeNummernkreise } from '../services/nummernkreise.service.js'
import { alsPinLaenge } from '../services/pin-laenge.js'
import {
  GeschaeftstagError,
  holeTagesbeginnStand,
  legeTagesbeginnAn,
  loescheTagesbeginn,
} from '../services/geschaeftstag.service.js'

export interface MandantRouteOptions { db: Db; config: Config }

/** Stripe-Keys pro Mandant: nur setzen/löschen (write-only), nie zurückgeben.
 *  Feld fehlt = unverändert; null/leer = löschen; sonst grobe Präfix-Prüfung. */
const stripeKeyFeld = (prefix: RegExp, msg: string) =>
  z.preprocess(
    v => (v === '' ? null : v),
    z.string().trim().regex(prefix, msg).max(200).nullable().optional(),
  )
const MandantStripeUpdateSchema = z.object({
  secretKey:     stripeKeyFeld(/^sk_/, 'Secret Key beginnt mit sk_'),
  webhookSecret: stripeKeyFeld(/^whsec_/, 'Webhook Secret beginnt mit whsec_'),
})

/** PIN-Länge des Mandanten + aktive Benutzer mit PIN je Länge. */
async function pinLaengeStand(db: Db, mandantId: string): Promise<MandantPinLaenge | null> {
  const [m] = await db
    .select({ pinLaenge: mandanten.pinLaenge })
    .from(mandanten)
    .where(eq(mandanten.id, mandantId))
    .limit(1)
  if (!m) return null
  const zeilen = await db
    .select({ laenge: users.pinLaenge, anzahl: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.mandantId, mandantId), eq(users.aktiv, true), isNotNull(users.pinHash)))
    .groupBy(users.pinLaenge)
  const anzahl = (laenge: number) => zeilen.find(z => z.laenge === laenge)?.anzahl ?? 0
  return { pinLaenge: alsPinLaenge(m.pinLaenge), pinsMit4: anzahl(4), pinsMit6: anzahl(6) }
}

/** Status-DTO (keine Klartext-Secrets) für die Stripe-Einstellungen. */
function stripeStatusDto(row: { sec: string | null; wh: string | null }, mandantId: string, config: Config) {
  const secretKeyGesetzt     = !!row.sec
  const webhookSecretGesetzt = !!row.wh
  return {
    secretKeyGesetzt,
    webhookSecretGesetzt,
    eigenesKontoAktiv:     secretKeyGesetzt && webhookSecretGesetzt,
    globalerFallbackAktiv: globaleStripeKonfig(config) !== null,
    webhookPfad:           `/api/stripe/webhook/${mandantId}`,
  }
}

export const mandantRoute: FastifyPluginAsync<MandantRouteOptions> = async (fastify, opts) => {
  const guard = { onRequest: [fastify.authenticate] }

  // ---- GET /mandanten/module ----
  fastify.get('/mandanten/module', guard, async (request, reply) => {
    const [row] = await opts.db
      .select({
        modulGastroAktiv:         mandanten.modulGastroAktiv,
        modulAngeboteAktiv:       mandanten.modulAngeboteAktiv,
        modulMergeportAktiv:      mandanten.modulMergeportAktiv,
        modulReservierungenAktiv: mandanten.modulReservierungenAktiv,
        modulZeiterfassungAktiv:  mandanten.modulZeiterfassungAktiv,
        modulSbTerminalAktiv:     mandanten.modulSbTerminalAktiv,
        modulGaengeAktiv:         mandanten.modulGaengeAktiv,
        modulTicketsAktiv:        mandanten.modulTicketsAktiv,
        modulSpracheAktiv:        mandanten.modulSpracheAktiv,
        gaengeAnzahl:             mandanten.gaengeAnzahl,
        umruestMinuten:           mandanten.umruestMinuten,
      })
      .from(mandanten)
      .where(eq(mandanten.id, request.user.mandantId))
      .limit(1)

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- PATCH /mandanten/module ----
  fastify.patch('/mandanten/module', guard, async (request, reply) => {
    // Nur Admins oder User mit "einstellungen"-Berechtigung dürfen Module ändern
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const body = MandantModuleUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const updates: Partial<{
      modulGastroAktiv:         boolean
      modulAngeboteAktiv:       boolean
      modulMergeportAktiv:      boolean
      modulReservierungenAktiv: boolean
      modulZeiterfassungAktiv:  boolean
      modulSbTerminalAktiv:     boolean
      modulGaengeAktiv:         boolean
      modulTicketsAktiv:        boolean
      modulSpracheAktiv:        boolean
      gaengeAnzahl:             number
      umruestMinuten:           number
    }> = {}

    if (body.data.modulGastroAktiv         !== undefined) updates.modulGastroAktiv         = body.data.modulGastroAktiv
    if (body.data.modulAngeboteAktiv       !== undefined) updates.modulAngeboteAktiv       = body.data.modulAngeboteAktiv
    if (body.data.modulMergeportAktiv      !== undefined) updates.modulMergeportAktiv      = body.data.modulMergeportAktiv
    if (body.data.modulReservierungenAktiv !== undefined) updates.modulReservierungenAktiv = body.data.modulReservierungenAktiv
    if (body.data.modulZeiterfassungAktiv  !== undefined) updates.modulZeiterfassungAktiv  = body.data.modulZeiterfassungAktiv
    if (body.data.modulSbTerminalAktiv     !== undefined) updates.modulSbTerminalAktiv     = body.data.modulSbTerminalAktiv
    if (body.data.modulGaengeAktiv         !== undefined) updates.modulGaengeAktiv         = body.data.modulGaengeAktiv
    if (body.data.modulTicketsAktiv        !== undefined) updates.modulTicketsAktiv        = body.data.modulTicketsAktiv
    if (body.data.modulSpracheAktiv        !== undefined) updates.modulSpracheAktiv        = body.data.modulSpracheAktiv
    if (body.data.gaengeAnzahl             !== undefined) updates.gaengeAnzahl             = body.data.gaengeAnzahl
    if (body.data.umruestMinuten           !== undefined) updates.umruestMinuten           = body.data.umruestMinuten

    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({ fehler: 'Keine Änderungen angegeben' })
    }

    const [row] = await opts.db
      .update(mandanten)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(mandanten.id, request.user.mandantId))
      .returning({
        modulGastroAktiv:         mandanten.modulGastroAktiv,
        modulAngeboteAktiv:       mandanten.modulAngeboteAktiv,
        modulMergeportAktiv:      mandanten.modulMergeportAktiv,
        modulReservierungenAktiv: mandanten.modulReservierungenAktiv,
        modulZeiterfassungAktiv:  mandanten.modulZeiterfassungAktiv,
        modulSbTerminalAktiv:     mandanten.modulSbTerminalAktiv,
        modulGaengeAktiv:         mandanten.modulGaengeAktiv,
        modulTicketsAktiv:        mandanten.modulTicketsAktiv,
        modulSpracheAktiv:        mandanten.modulSpracheAktiv,
        gaengeAnzahl:             mandanten.gaengeAnzahl,
        umruestMinuten:           mandanten.umruestMinuten,
      })

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- GET /mandanten/freigaben ----
  const FREIGABEN_FELDER = {
    stornoFreigabeAbCent:    mandanten.stornoFreigabeAbCent,
    rabattFreigabeAbProzent: mandanten.rabattFreigabeAbProzent,
    rabattFreigabeAbCent:    mandanten.rabattFreigabeAbCent,
  }

  fastify.get('/mandanten/freigaben', guard, async (request, reply) => {
    const [row] = await opts.db
      .select(FREIGABEN_FELDER)
      .from(mandanten)
      .where(eq(mandanten.id, request.user.mandantId))
      .limit(1)

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- PATCH /mandanten/freigaben ----
  // Wer die Schwelle setzen darf, muss mehr können als stornieren — sonst hebt
  // sich die Kontrolle selbst auf.
  fastify.patch('/mandanten/freigaben', guard, async (request, reply) => {
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const body = MandantFreigabenUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })
    const updates = {
      ...(body.data.stornoFreigabeAbCent    !== undefined && { stornoFreigabeAbCent:    body.data.stornoFreigabeAbCent }),
      ...(body.data.rabattFreigabeAbProzent !== undefined && { rabattFreigabeAbProzent: body.data.rabattFreigabeAbProzent }),
      ...(body.data.rabattFreigabeAbCent    !== undefined && { rabattFreigabeAbCent:    body.data.rabattFreigabeAbCent }),
    }
    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({ fehler: 'Keine Änderungen angegeben' })
    }

    const [row] = await opts.db
      .update(mandanten)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(mandanten.id, request.user.mandantId))
      .returning(FREIGABEN_FELDER)

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- GET /mandanten/pin-laenge ----
  // Admin wie die Benutzerverwaltung: nach einer Umstellung müssen dort die
  // PINs neu vergeben werden.
  const adminOnly = { onRequest: [fastify.requireRolle('admin')] }

  fastify.get('/mandanten/pin-laenge', adminOnly, async (request, reply) => {
    const stand = await pinLaengeStand(opts.db, request.user.mandantId)
    if (!stand) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(stand)
  })

  // ---- PATCH /mandanten/pin-laenge ----
  // Nach dem Wechsel zählen PINs der anderen Länge nicht mehr (siehe
  // services/pin-laenge.ts). Admins kommen per E-Mail + Passwort weiter hinein.
  fastify.patch('/mandanten/pin-laenge', adminOnly, async (request, reply) => {
    const body = MandantPinLaengeUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const vorher = await pinLaengeStand(opts.db, request.user.mandantId)
    if (!vorher) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    if (vorher.pinLaenge === body.data.pinLaenge) return reply.send(vorher)

    await opts.db
      .update(mandanten)
      .set({ pinLaenge: body.data.pinLaenge, updatedAt: new Date() })
      .where(eq(mandanten.id, request.user.mandantId))

    await logAudit(opts.db, {
      mandantId: request.user.mandantId,
      userId:    request.user.sub,
      aktion:    'einstellungen.geaendert',
      details:   {
        bereich:        'pin_laenge',
        vorher:         vorher.pinLaenge,
        nachher:        body.data.pinLaenge,
        ungueltigePins: body.data.pinLaenge === 6 ? vorher.pinsMit4 : vorher.pinsMit6,
      },
      ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
      userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
    }, request.log)

    return reply.send(await pinLaengeStand(opts.db, request.user.mandantId))
  })

  // ---- Geschäftstag: Tagesbeginn je Mandant (gültig ab Stichtag) ----
  // Lesen darf jeder Angemeldete (das Frontend rechnet „heute" damit), ändern nur
  // der Admin — der Tagesbeginn verschiebt Tagesabschluss, Berichte und Zeiterfassung.

  fastify.get('/mandanten/tagesbeginn', guard, async (request, reply) => {
    return reply.send(await holeTagesbeginnStand(opts.db, request.user.mandantId))
  })

  fastify.post('/mandanten/tagesbeginn', adminOnly, async (request, reply) => {
    const body = TagesbeginnInputSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    try {
      const { stand, vorher } = await legeTagesbeginnAn(opts.db, request.user.mandantId, body.data)
      await logAudit(opts.db, {
        mandantId: request.user.mandantId,
        userId:    request.user.sub,
        aktion:    'einstellungen.geaendert',
        details:   { bereich: 'tagesbeginn', gueltigAb: body.data.gueltigAb, vorher, nachher: body.data.beginn },
        ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
        userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
      }, request.log)
      return reply.status(201).send(stand)
    } catch (err) {
      if (err instanceof GeschaeftstagError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.delete('/mandanten/tagesbeginn/:id', adminOnly, async (request, reply) => {
    const p = z.object({ id: z.string().guid() }).safeParse(request.params)
    if (!p.success) return reply.status(400).send({ fehler: 'Ungültige ID' })

    try {
      const { stand, geloescht } = await loescheTagesbeginn(opts.db, request.user.mandantId, p.data.id)
      await logAudit(opts.db, {
        mandantId: request.user.mandantId,
        userId:    request.user.sub,
        aktion:    'einstellungen.geaendert',
        details:   { bereich: 'tagesbeginn', zurueckgenommen: geloescht },
        ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
        userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
      }, request.log)
      return reply.send(stand)
    } catch (err) {
      if (err instanceof GeschaeftstagError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  // ---- GET /mandanten/stammdaten ----
  fastify.get('/mandanten/stammdaten', guard, async (request, reply) => {
    const [row] = await opts.db
      .select({
        firmenname:               mandanten.firmenname,
        uid:                      mandanten.uid,
        belegFusstext:            mandanten.belegFusstext,
        belegKopftext:            mandanten.belegKopftext,
        belegZeigeSteuertabelle:  mandanten.belegZeigeSteuertabelle,
        belegZeigeQr:             mandanten.belegZeigeQr,
        rechnungIban:             mandanten.rechnungIban,
        rechnungBic:              mandanten.rechnungBic,
        rechnungZahlungszielTage: mandanten.rechnungZahlungszielTage,
        auftragNettoPreise:       mandanten.auftragNettoPreise,
        belegnummernFormat:       mandanten.belegnummernFormat,
        rechnungLogo:             mandanten.rechnungLogo,
        rechnungSiegel:           mandanten.rechnungSiegel,
        rechnungBankname:         mandanten.rechnungBankname,
        rechnungBriefkopfname:    mandanten.rechnungBriefkopfname,
        rechnungEinleitung:       mandanten.rechnungEinleitung,
        rechnungSchlusstext:      mandanten.rechnungSchlusstext,
        rechnungFusszeile:        mandanten.rechnungFusszeile,
      })
      .from(mandanten)
      .where(eq(mandanten.id, request.user.mandantId))
      .limit(1)

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- GET /mandanten/nummernkreise (nächste Nummer je Belegart) ----
  fastify.get('/mandanten/nummernkreise', guard, async (request) => ladeNummernkreise(opts.db, request.user.mandantId))

  // ---- PATCH /mandanten/stammdaten ----
  fastify.patch('/mandanten/stammdaten', guard, async (request, reply) => {
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const body = MandantStammdatenUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const [row] = await opts.db
      .update(mandanten)
      .set({
        ...(body.data.belegFusstext           !== undefined && { belegFusstext:           body.data.belegFusstext ?? null }),
        ...(body.data.belegKopftext           !== undefined && { belegKopftext:           body.data.belegKopftext ?? null }),
        ...(body.data.belegZeigeSteuertabelle !== undefined && { belegZeigeSteuertabelle: body.data.belegZeigeSteuertabelle }),
        ...(body.data.belegZeigeQr            !== undefined && { belegZeigeQr:            body.data.belegZeigeQr }),
        ...(body.data.rechnungIban            !== undefined && { rechnungIban:            body.data.rechnungIban ? normalisiereIban(body.data.rechnungIban) : null }),
        ...(body.data.rechnungBic             !== undefined && { rechnungBic:             body.data.rechnungBic || null }),
        ...(body.data.rechnungZahlungszielTage !== undefined && { rechnungZahlungszielTage: body.data.rechnungZahlungszielTage }),
        ...(body.data.auftragNettoPreise      !== undefined && { auftragNettoPreise:      body.data.auftragNettoPreise }),
        ...(body.data.belegnummernFormat      !== undefined && { belegnummernFormat:      body.data.belegnummernFormat }),
        ...(body.data.rechnungLogo            !== undefined && { rechnungLogo:            body.data.rechnungLogo }),
        ...(body.data.rechnungSiegel          !== undefined && { rechnungSiegel:          body.data.rechnungSiegel }),
        ...(body.data.kundennummerNaechste    !== undefined && { kundennummerNaechste:    body.data.kundennummerNaechste }),
        ...(body.data.rechnungBankname        !== undefined && { rechnungBankname:        body.data.rechnungBankname || null }),
        ...(body.data.rechnungBriefkopfname   !== undefined && { rechnungBriefkopfname:   body.data.rechnungBriefkopfname || null }),
        ...(body.data.rechnungEinleitung      !== undefined && { rechnungEinleitung:      body.data.rechnungEinleitung || null }),
        ...(body.data.rechnungSchlusstext     !== undefined && { rechnungSchlusstext:     body.data.rechnungSchlusstext || null }),
        ...(body.data.rechnungFusszeile       !== undefined && { rechnungFusszeile:       body.data.rechnungFusszeile || null }),
        updatedAt: new Date(),
      })
      .where(eq(mandanten.id, request.user.mandantId))
      .returning({
        firmenname:               mandanten.firmenname,
        uid:                      mandanten.uid,
        belegFusstext:            mandanten.belegFusstext,
        belegKopftext:            mandanten.belegKopftext,
        belegZeigeSteuertabelle:  mandanten.belegZeigeSteuertabelle,
        belegZeigeQr:             mandanten.belegZeigeQr,
        rechnungIban:             mandanten.rechnungIban,
        rechnungBic:              mandanten.rechnungBic,
        rechnungZahlungszielTage: mandanten.rechnungZahlungszielTage,
        auftragNettoPreise:       mandanten.auftragNettoPreise,
        belegnummernFormat:       mandanten.belegnummernFormat,
        rechnungLogo:             mandanten.rechnungLogo,
        rechnungSiegel:           mandanten.rechnungSiegel,
        rechnungBankname:         mandanten.rechnungBankname,
        rechnungBriefkopfname:    mandanten.rechnungBriefkopfname,
        rechnungEinleitung:       mandanten.rechnungEinleitung,
        rechnungSchlusstext:      mandanten.rechnungSchlusstext,
        rechnungFusszeile:        mandanten.rechnungFusszeile,
      })

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(row)
  })

  // ---- GET /mandanten/stripe (Status, keine Klartext-Secrets) ----
  fastify.get('/mandanten/stripe', guard, async (request, reply) => {
    const [row] = await opts.db
      .select({ sec: mandanten.stripeSecretKeyEnc, wh: mandanten.stripeWebhookSecretEnc })
      .from(mandanten)
      .where(eq(mandanten.id, request.user.mandantId))
      .limit(1)
    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(stripeStatusDto(row, request.user.mandantId, opts.config))
  })

  // ---- PATCH /mandanten/stripe (Keys setzen/löschen, write-only) ----
  fastify.patch('/mandanten/stripe', guard, async (request, reply) => {
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }

    const body = MandantStripeUpdateSchema.safeParse(request.body)
    if (!body.success) return reply.status(400).send({ fehler: body.error.issues })

    const pass = opts.config.MASTER_PASSPHRASE
    const updates: Partial<{ stripeSecretKeyEnc: string | null; stripeWebhookSecretEnc: string | null }> = {}
    if (body.data.secretKey !== undefined) {
      updates.stripeSecretKeyEnc = body.data.secretKey === null
        ? null
        : encryptPrivateKey(Buffer.from(body.data.secretKey, 'utf8'), pass)
    }
    if (body.data.webhookSecret !== undefined) {
      updates.stripeWebhookSecretEnc = body.data.webhookSecret === null
        ? null
        : encryptPrivateKey(Buffer.from(body.data.webhookSecret, 'utf8'), pass)
    }
    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({ fehler: 'Keine Änderungen angegeben' })
    }

    const [row] = await opts.db
      .update(mandanten)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(mandanten.id, request.user.mandantId))
      .returning({ sec: mandanten.stripeSecretKeyEnc, wh: mandanten.stripeWebhookSecretEnc })

    if (!row) return reply.status(404).send({ fehler: 'Mandant nicht gefunden' })
    return reply.send(stripeStatusDto(row, request.user.mandantId, opts.config))
  })

  // ---- POST /mandanten/stripe/test (Verbindung gegen Stripe prüfen) ----
  fastify.post('/mandanten/stripe/test', guard, async (request, reply) => {
    if (
      request.user.rolle !== 'admin' &&
      !request.user.berechtigungen.includes('einstellungen')
    ) {
      return reply.status(403).send({ fehler: 'Keine Berechtigung' })
    }
    // Wirksame Konfig (eigene Keys > Env-Fallback). HTTP bleibt 200 — das Testergebnis
    // steht im Body, damit das Frontend nicht auf Status-Codes verzweigen muss.
    const konfig = await ladeStripeKonfig(opts.db, request.user.mandantId, opts.config)
    if (!konfig) return reply.send({ ok: false, grund: 'nicht_konfiguriert' })
    try {
      const info = await testeStripeVerbindung(konfig)
      return reply.send({ ok: true, eigene: konfig.eigene, ...info })
    } catch (err) {
      request.log.warn({ err }, 'Stripe-Verbindungstest fehlgeschlagen')
      return reply.send({ ok: false, grund: 'stripe_fehler', fehler: err instanceof Error ? err.message : 'Unbekannter Fehler' })
    }
  })
}
