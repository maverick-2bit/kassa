/**
 * Auth-Routen
 *   POST /api/auth/login       E-Mail + Passwort → JWT
 *   POST /api/auth/pin-login   PIN → JWT (unter der PIN-Bremse, siehe services/pin-bremse.ts)
 *   GET  /api/auth/pin-info    PIN-Länge des Betriebs (öffentlich, vor dem Login)
 *   GET  /api/auth/me          Aktueller User (für Frontend-Refresh)
 *   POST /api/auth/passwort-vergessen   Link zum Zurücksetzen per Mail (öffentlich, immer dieselbe Antwort)
 *   POST /api/auth/passwort-neu         Passwort über den Link setzen (öffentlich)
 *   POST /api/auth/passwort-aendern     Eigenes Passwort ändern (auch die Pflicht nach einem Erstpasswort)
 */

import type { FastifyPluginAsync } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import {
  LoginInputSchema,
  PASSWORT_LINK_MINUTEN,
  PasswortAendernInputSchema,
  PasswortNeuInputSchema,
  PasswortVergessenInputSchema,
  PinLoginInputSchema,
  type PasswortAendernAntwort,
  type PasswortVergessenAntwort,
} from '@kassa/shared'
import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import { kassen, mandanten, users } from '../db/schema.js'
import { AuthError, login, loginWithPin, userZuDto, type LoginDeps } from '../services/auth.service.js'
import { oeffentlicheBasisUrl } from '../services/basis-url.js'
import { isEmailAktiv, sendePasswortLinkEmail } from '../services/email.service.js'
import { aendereEigenesPasswort, legeLinksAn, PasswortError, setzePasswortMitLink } from '../services/passwort.service.js'
import { logAudit, getClientIp } from '../services/audit.service.js'
import { GeraetNichtFreigegebenError, sendeGeraetNichtFreigegeben } from '../services/geraete-freigabe.service.js'
import { PinGesperrtError, sendePinGesperrt } from '../services/pin-bremse.js'
import { alsPinLaenge, PinLaengeError, sendePinLaengeFehler } from '../services/pin-laenge.js'
import { ladeTagesRegel } from '../services/geschaeftstag.service.js'
import { ipSchluessel } from '../auth/rate-limit.js'

export interface AuthRouteOptions {
  db: Db
  /** Für „Passwort vergessen" (Mailversand, Adresse im Link) — ohne: kein Versand, Hinweis auf den Administrator */
  config?: Pick<Config, 'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM' | 'CORS_ORIGIN'>
  /** Anmeldungen je Minute und Client-IP; Standard 10 (nur der E2E-Lauf stellt das hoch, siehe config.ts) */
  loginRateLimitMax?: number
}

// ---------------------------------------------------------------------------
// Account-Lockout (in-memory, pro E-Mail)
// Ergänzt das IP-basierte Rate-Limit um einen nutzerbasierten Schutz.
// ---------------------------------------------------------------------------

interface LockoutEntry { count: number; lockedUntil: number | null }

const LOCKOUT_MAP   = new Map<string, LockoutEntry>()
const MAX_VERSUCHE  = 5
const SPERRE_MS     = 15 * 60 * 1000  // 15 Minuten gesperrt

function istGesperrt(email: string): boolean {
  const e = LOCKOUT_MAP.get(email)
  if (!e?.lockedUntil) return false
  if (Date.now() < e.lockedUntil) return true
  // Sperre abgelaufen → Eintrag löschen
  LOCKOUT_MAP.delete(email)
  return false
}

function fehlschlagRegistrieren(email: string): void {
  const e = LOCKOUT_MAP.get(email) ?? { count: 0, lockedUntil: null }
  e.count++
  if (e.count >= MAX_VERSUCHE) e.lockedUntil = Date.now() + SPERRE_MS
  LOCKOUT_MAP.set(email, e)
}

function lockoutLoeschen(email: string): void {
  LOCKOUT_MAP.delete(email)
}

// ---------------------------------------------------------------------------
// „Passwort vergessen": höchstens LINKS_JE_EMAIL Mails je Adresse im Zeitfenster — sonst ließe sich ein Postfach
// über die öffentliche Route zuschütten. Darüber hinaus: dieselbe Antwort, aber keine Mail.
// ---------------------------------------------------------------------------

const LINK_ANFRAGEN = new Map<string, number[]>()
const LINKS_JE_EMAIL = 3
const LINK_FENSTER_MS = 15 * 60 * 1000

function linkErlaubt(email: string, jetzt = Date.now()): boolean {
  const zeiten = (LINK_ANFRAGEN.get(email) ?? []).filter(t => jetzt - t < LINK_FENSTER_MS)
  if (zeiten.length >= LINKS_JE_EMAIL) { LINK_ANFRAGEN.set(email, zeiten); return false }
  if (LINK_ANFRAGEN.size >= 10_000) LINK_ANFRAGEN.clear()
  LINK_ANFRAGEN.set(email, [...zeiten, jetzt])
  return true
}

// ---------------------------------------------------------------------------

export const authRoute: FastifyPluginAsync<AuthRouteOptions> = async (fastify, opts) => {
  /**
   * Strenges Rate-Limit für Login-Endpunkte (Brute-Force-Schutz via IP).
   * Bewusst NIE je Token wie das globale Limit: wer schon einen Token hat, darf
   * damit keinen eigenen Rate-Topf fürs PIN-Raten bekommen.
   */
  const loginRateLimit = {
    config: { rateLimit: { max: opts.loginRateLimitMax ?? 10, timeWindow: '1 minute', keyGenerator: ipSchluessel } },
  }

  const loginDeps: LoginDeps = {
    db:              opts.db,
    signToken:       (payload) => fastify.jwt.sign(payload),
    geraetVertrauen: fastify.geraetVertrauen,
    geraeteFreigabe: fastify.geraeteFreigabe,
  }

  fastify.post('/auth/login', loginRateLimit, async (request, reply) => {
    const parsed = LoginInputSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.status(400).send({ fehler: parsed.error.issues })
    }

    const email = parsed.data.email.toLowerCase()
    const ip    = getClientIp(request as Parameters<typeof getClientIp>[0])
    const ua    = (request.headers['user-agent'] as string | undefined) ?? null

    // Lockout-Prüfung (nach IP-Rate-Limit als zweite Verteidigungslinie)
    if (istGesperrt(email)) {
      await logAudit(opts.db, {
        aktion:    'login.gesperrt',
        details:   { email },
        ipAdresse: ip,
        userAgent: ua,
      }, fastify.log)
      return reply.status(429).send({
        fehler: `Zu viele Fehlversuche. Bitte in ${Math.ceil(SPERRE_MS / 60_000)} Minuten erneut versuchen.`,
      })
    }

    try {
      const result = await login(parsed.data, loginDeps)

      lockoutLoeschen(email)
      await logAudit(opts.db, {
        mandantId: result.user.mandantId,
        userId:    result.user.id,
        aktion:    'login.erfolg',
        details:   { email },
        ipAdresse: ip,
        userAgent: ua,
      }, fastify.log)

      return reply.send(result)
    } catch (err) {
      // Das Passwort stimmte, nur das Gerät fehlt noch — kein Fehlversuch
      if (err instanceof GeraetNichtFreigegebenError) {
        await logAudit(opts.db, { aktion: 'login.geraet_unbekannt', details: { email }, ipAdresse: ip, userAgent: ua }, fastify.log)
        return sendeGeraetNichtFreigegeben(reply, err)
      }
      if (err instanceof AuthError) {
        // Die Betriebs-Auswahl ist kein Fehlversuch: das Passwort stimmte
        if (err.zusatz?.['mandantAuswahl']) {
          return reply.status(err.httpStatus).send({ fehler: err.message, ...err.zusatz })
        }
        fehlschlagRegistrieren(email)
        await logAudit(opts.db, {
          aktion:    'login.fehlschlag',
          details:   { email, grund: err.message },
          ipAdresse: ip,
          userAgent: ua,
        }, fastify.log)
        return reply.status(err.httpStatus).send({ fehler: err.message, ...(err.zusatz ?? {}) })
      }
      fastify.log.error({ err }, 'Login fehlgeschlagen')
      return reply.status(500).send({ fehler: 'Login fehlgeschlagen' })
    }
  })

  fastify.post('/auth/pin-login', loginRateLimit, async (request, reply) => {
    const parsed = PinLoginInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })

    const ip = getClientIp(request as Parameters<typeof getClientIp>[0])
    const ua = (request.headers['user-agent'] as string | undefined) ?? null

    try {
      const result = await loginWithPin(parsed.data, loginDeps, { ipAdresse: ip, userAgent: ua, log: request.log })

      await logAudit(opts.db, {
        mandantId: result.user.mandantId,
        userId:    result.user.id,
        aktion:    'pin_login.erfolg',
        ipAdresse: ip,
        userAgent: ua,
      }, fastify.log)

      return reply.send(result)
    } catch (err) {
      // Zu viele Fehlversuche: keine PIN geprüft (bzw. dieser Fehlversuch hat
      // gesperrt — der pin.gesperrt-Eintrag steht dann schon im Audit)
      if (err instanceof PinGesperrtError) return sendePinGesperrt(reply, err)
      if (err instanceof PinLaengeError) return sendePinLaengeFehler(reply, err)
      if (err instanceof GeraetNichtFreigegebenError) return sendeGeraetNichtFreigegeben(reply, err)
      if (err instanceof AuthError) {
        await logAudit(opts.db, {
          aktion:    'pin_login.fehlschlag',
          details:   { kasseId: (parsed.data as { kasseId?: string }).kasseId },
          ipAdresse: ip,
          userAgent: ua,
        }, fastify.log)
        return reply.status(err.httpStatus).send({ fehler: err.message })
      }
      fastify.log.error({ err }, 'PIN-Login fehlgeschlagen')
      return reply.status(500).send({ fehler: 'Login fehlgeschlagen' })
    }
  })

  // Öffentlich: wie viele Ziffern das PIN-Feld braucht (4 oder 6). Verrät nur
  // die Einstellung des Betriebs, nichts über einzelne PINs.
  fastify.get('/auth/pin-info', async (request, reply) => {
    const q = z.object({ kasseId: z.string().guid() }).safeParse(request.query)
    if (!q.success) return reply.status(400).send({ fehler: 'kasseId fehlt oder ist ungültig' })
    const [row] = await opts.db
      .select({ pinLaenge: mandanten.pinLaenge })
      .from(kassen)
      .innerJoin(mandanten, eq(kassen.mandantId, mandanten.id))
      .where(eq(kassen.id, q.data.kasseId))
      .limit(1)
    if (!row) return reply.status(404).send({ fehler: 'Kasse nicht gefunden' })
    return reply.send({ pinLaenge: alsPinLaenge(row.pinLaenge) })
  })

  // Geschützte Route — liefert aktuelle User-/Mandant-/Kassen-Daten
  fastify.get('/auth/me', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    const [user] = await opts.db.select().from(users).where(eq(users.id, request.user.sub)).limit(1)
    if (!user) return reply.status(404).send({ fehler: 'Benutzer nicht gefunden' })

    const [mandant] = await opts.db
      .select({
        id:                       mandanten.id,
        firmenname:               mandanten.firmenname,
        uid:                      mandanten.uid,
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
        pinLaenge:                mandanten.pinLaenge,
      })
      .from(mandanten)
      .where(eq(mandanten.id, user.mandantId))
      .limit(1)

    // Nur aktive Kassen — wie beim Login (ladeKassenFuerUser)
    const kassenListe = await opts.db
      .select({ id: kassen.id, kassenId: kassen.kassenId, umgebung: kassen.umgebung })
      .from(kassen)
      .where(and(eq(kassen.mandantId, user.mandantId), eq(kassen.status, 'aktiv')))

    // Tagesbeginn-Historie (Geschäftstag) — wie beim Login, als letzte Abfrage
    // Die Änderungspflicht hängt an DIESER Anmeldung (E-Mail + Passwort), nicht am Konto
    const dto = await userZuDto(user, opts.db, request.user.pwPflicht === true)
    const tagesRegel = await ladeTagesRegel(opts.db, user.mandantId)

    return reply.send({
      user:    dto,
      mandant: mandant ? { ...mandant, pinLaenge: alsPinLaenge(mandant.pinLaenge), tagesRegel } : mandant,
      kassen:  kassenListe,
    })
  })

  // ---------------------------------------------------------------------------
  // Passwort vergessen / ändern
  // ---------------------------------------------------------------------------

  /** Öffentlich: eigenes, knappes Limit je IP (Mailversand) — nur Testläufe mit hochgestelltem Login-Limit lockern es */
  const linkRateLimitMax = (opts.loginRateLimitMax ?? 0) > 10 ? opts.loginRateLimitMax! : 5
  const linkRateLimit = {
    config: { rateLimit: { max: linkRateLimitMax, timeWindow: '1 minute', keyGenerator: ipSchluessel } },
  }

  fastify.post('/auth/passwort-vergessen', linkRateLimit, async (request, reply) => {
    const parsed = PasswortVergessenInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })

    // Ohne Mailversand oder ohne bekannte Adresse der Kassa gibt es keinen Link — dann hilft nur der Administrator.
    // Das verrät nichts über Konten: es ist eine Einstellung der ganzen Installation.
    const basis = opts.config ? oeffentlicheBasisUrl(opts.config) : null
    if (!opts.config || !isEmailAktiv(opts.config as Config) || !basis) {
      return reply.send({ mailAktiv: false } satisfies PasswortVergessenAntwort)
    }

    const email = parsed.data.email.toLowerCase()
    const ip    = getClientIp(request as Parameters<typeof getClientIp>[0])
    const ua    = (request.headers['user-agent'] as string | undefined) ?? null
    const config = opts.config as Config

    if (linkErlaubt(email)) {
      const links = await legeLinksAn(opts.db, email)
      for (const { user, schluessel } of links) {
        const [m] = await opts.db.select({ firmenname: mandanten.firmenname })
          .from(mandanten).where(eq(mandanten.id, user.mandantId)).limit(1)
        await logAudit(opts.db, {
          mandantId: user.mandantId, userId: user.id, aktion: 'passwort.link_angefordert', ipAdresse: ip, userAgent: ua,
        }, fastify.log)
        // Ohne Warten: die Antwort soll nicht verraten, ob eine Mail hinausging
        void sendePasswortLinkEmail(user.email, {
          firmenname: m?.firmenname ?? 'Kassa',
          name:       user.name,
          link:       `${basis}/passwort-neu?schluessel=${encodeURIComponent(schluessel)}`,
          minuten:    PASSWORT_LINK_MINUTEN,
        }, config).catch((err: unknown) => fastify.log.warn({ err, userId: user.id }, 'Mail „Passwort vergessen" nicht versendet'))
      }
    }
    return reply.send({ mailAktiv: true } satisfies PasswortVergessenAntwort)
  })

  fastify.post('/auth/passwort-neu', loginRateLimit, async (request, reply) => {
    const parsed = PasswortNeuInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const user = await setzePasswortMitLink(opts.db, parsed.data.schluessel, parsed.data.passwort)
      lockoutLoeschen(user.email)
      await logAudit(opts.db, {
        mandantId: user.mandantId, userId: user.id, aktion: 'passwort.per_link_gesetzt',
        ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
        userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
      }, fastify.log)
      return reply.send({ ok: true })
    } catch (err) {
      if (err instanceof PasswortError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })

  fastify.post('/auth/passwort-aendern', { onRequest: [fastify.authenticate] }, async (request, reply) => {
    // Geräte-Tokens (KDS, Einlass) haben kein Passwort — sie kommen hier gar nicht erst durch authenticate
    const parsed = PasswortAendernInputSchema.safeParse(request.body)
    if (!parsed.success) return reply.status(400).send({ fehler: parsed.error.issues })
    try {
      const row = await aendereEigenesPasswort(
        opts.db, request.user.sub, request.user.mandantId, parsed.data, request.user.pwPflicht === true,
      )
      lockoutLoeschen(row.email)
      await logAudit(opts.db, {
        mandantId: row.mandantId, userId: row.id, aktion: 'passwort.geaendert',
        ipAdresse: getClientIp(request as Parameters<typeof getClientIp>[0]),
        userAgent: (request.headers['user-agent'] as string | undefined) ?? null,
      }, fastify.log)
      // Die bisherigen Anmeldungen gelten nicht mehr — diese bekommt einen frischen Token, ohne Änderungspflicht
      const { iat: _iat, exp: _exp, pwPflicht: _pflicht, ...payload } = request.user as typeof request.user & { exp?: number }
      const antwort: PasswortAendernAntwort = {
        token: fastify.jwt.sign(payload),
        user:  await userZuDto(row, opts.db, false),
      }
      return reply.send(antwort)
    } catch (err) {
      if (err instanceof PasswortError) return reply.status(err.httpStatus).send({ fehler: err.message })
      throw err
    }
  })
}
