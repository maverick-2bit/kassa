/**
 * Integrationstest: Passwort vergessen, Erstpasswort mit Änderungspflicht, eigenes Passwort ändern, Admin-Reset.
 *
 * Was hier nicht kaputtgehen darf:
 *   - „Passwort vergessen" verrät nicht, ob es eine Adresse gibt (immer dieselbe Antwort, Mail nur an echte Konten)
 *   - der Link gilt einmal und kurz, und er führt auf die Adresse aus der Konfiguration — nie auf den Host der Anfrage
 *   - ein Erstpasswort lässt bis zur Änderung nichts anderes zu (403 + Code), eine PIN-Anmeldung kennt keine Pflicht
 *   - nach jeder Änderung enden die bisherigen Anmeldungen des Kontos
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FinanzOnlineClient } from '@kassa/rksv'
import { PASSWORT_AENDERN_CODE } from '@kassa/shared'
import { buildTestServer, type TestServer } from '../helpers/testServer.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'
import { passwortLinks, users } from '../../src/db/schema.js'

const { gesendet } = vi.hoisted(() => ({ gesendet: [] as Array<Record<string, unknown>> }))
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: async (mail: Record<string, unknown>) => { gesendet.push(mail); return { messageId: 'test' } },
    }),
  },
}))

const SMTP = { SMTP_HOST: 'smtp.test', SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_FROM: 'kassa@test.at' }
// Viele Anmeldungen von derselben „IP" — das Limit je IP ist nicht Gegenstand dieses Tests
const VIELE = { LOGIN_RATE_LIMIT_MAX: 1000 }

function mockFoClient(): FinanzOnlineClient {
  return {
    kasseInBetriebNehmen:     vi.fn().mockResolvedValue({ erfolgreich: true }),
    startbelegPruefen:        vi.fn().mockResolvedValue({ erfolgreich: true, pruefwert: 'PW-PW' }),
    kasseAusserBetriebNehmen: vi.fn(),
  } as unknown as FinanzOnlineClient
}

const warte = (ms: number) => new Promise(r => setTimeout(r, ms))

describe('Passwort vergessen / Erstpasswort (Integration)', () => {
  let idb: IntegrationsDb
  let srv: TestServer
  let srvOhneMail: TestServer
  let adminToken = ''
  let adminId = ''

  const auth = (token: string) => ({ authorization: `Bearer ${token}` })

  const login = (email: string, passwort: string) =>
    srv.fastify.inject({ method: 'POST', url: '/api/auth/login', payload: { email, passwort } })

  /** Mails gehen ohne Warten hinaus — kurz warten, bis die erwartete Zahl da ist */
  async function mails(anzahl: number): Promise<Array<{ to: string; html: string; text: string }>> {
    for (let i = 0; i < 80 && gesendet.length < anzahl; i++) await warte(25)
    await warte(50)  // keine weiteren?
    expect(gesendet).toHaveLength(anzahl)
    return gesendet.map(m => ({ to: String(m['to']), html: String(m['html']), text: String(m['text']) }))
  }

  function schluesselAus(text: string): string {
    const m = /passwort-neu\?schluessel=([A-Za-z0-9_-]+)/.exec(text)
    expect(m).not.toBeNull()
    return m![1]!
  }

  async function legeBenutzerAn(email: string, extra: Record<string, unknown> = {}) {
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/users', headers: auth(adminToken),
      payload: { name: `Person ${email}`, email, rolle: 'kellner', berechtigungen: [], kassenIds: [], ...extra },
    })
    expect(res.statusCode, res.body).toBe(201)
    return res.json() as { id: string; passwortAendern: boolean; zugang?: { erstPasswort: string; perMail: boolean; mailFehler?: string } }
  }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    srv = await buildTestServer(idb.db, {
      finanzOnlineClient: mockFoClient(),
      config: { ...SMTP, ...VIELE, CORS_ORIGIN: 'https://kasse.example.com' },
    })
    srvOhneMail = await buildTestServer(idb.db, {
      finanzOnlineClient: mockFoClient(),
      config: { ...VIELE, CORS_ORIGIN: 'https://kasse.example.com' },
    })
    const setup = await srv.fastify.inject({
      method: 'POST', url: '/api/setup',
      payload: {
        firmenname: 'Passwort GmbH', uid: 'ATU55555502', kassenId: 'PW-001', umgebung: 'test',
        finanzOnline: { teilnehmerId: 'TID-PW', benutzerkennung: 'BID-PW', pin: 'PIN-PW' },
        admin: { name: 'PW Admin', email: 'admin@passwort.at', passwort: 'admin-passwort-1' },
      },
    })
    if (setup.statusCode !== 201) throw new Error(`Setup: ${setup.statusCode} ${setup.body}`)
    const res = (await login('admin@passwort.at', 'admin-passwort-1')).json()
    adminToken = res.token
    adminId = res.user.id
  })

  afterAll(async () => {
    await srvOhneMail?.close()
    await srv?.close()
    await idb?.zerstoeren()
  })

  beforeEach(() => { gesendet.length = 0 })

  // ── Erstpasswort ──────────────────────────────────────────────────────────

  it('neues Konto ohne Passwort: die Kassa erzeugt eines, das bei der ersten Anmeldung geändert werden muss', async () => {
    const angelegt = await legeBenutzerAn('erst@passwort.at')
    expect(angelegt.passwortAendern).toBe(true)
    expect(angelegt.zugang?.perMail).toBe(false)
    const erst = angelegt.zugang!.erstPasswort
    expect(erst).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/)

    const anmeldung = await login('erst@passwort.at', erst)
    expect(anmeldung.statusCode).toBe(200)
    const { token, user } = anmeldung.json()
    expect(user.passwortAendern).toBe(true)

    // Bis zur Änderung: nur „wer bin ich" und „Passwort ändern"
    const gesperrt = await srv.fastify.inject({ method: 'GET', url: '/api/drucker', headers: auth(token) })
    expect(gesperrt.statusCode).toBe(403)
    expect(gesperrt.json().code).toBe(PASSWORT_AENDERN_CODE)
    const me = await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: auth(token) })
    expect(me.statusCode).toBe(200)
    expect(me.json().user.passwortAendern).toBe(true)

    // Dasselbe Passwort noch einmal gilt nicht als „eigenes"
    const gleich = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-aendern', headers: auth(token), payload: { neuesPasswort: erst },
    })
    expect(gleich.statusCode).toBe(400)

    // Die Pflicht-Änderung braucht das bisherige Passwort nicht — es wurde eben bei der Anmeldung geprüft
    const geaendert = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-aendern', headers: auth(token), payload: { neuesPasswort: 'mein-eigenes-1' },
    })
    expect(geaendert.statusCode, geaendert.body).toBe(200)
    const neu = geaendert.json()
    expect(neu.user.passwortAendern).toBe(false)

    const frei = await srv.fastify.inject({ method: 'GET', url: '/api/drucker', headers: auth(neu.token) })
    expect(frei.statusCode).toBe(200)

    // Erstpasswort gilt nicht mehr, das eigene schon — und ohne Pflicht
    expect((await login('erst@passwort.at', erst)).statusCode).toBe(401)
    const wieder = await login('erst@passwort.at', 'mein-eigenes-1')
    expect(wieder.statusCode).toBe(200)
    expect(wieder.json().user.passwortAendern).toBe(false)
  })

  it('Zugangsdaten per Mail — ohne Mailversand bleibt das Passwort trotzdem gesetzt und wird angezeigt', async () => {
    const mitMail = await legeBenutzerAn('mail@passwort.at', { zugangPerMail: true })
    expect(mitMail.zugang?.perMail).toBe(true)
    const [mail] = await mails(1)
    expect(mail!.to).toBe('mail@passwort.at')
    expect(mail!.text).toContain(mitMail.zugang!.erstPasswort)
    expect(mail!.html).toContain('href="https://kasse.example.com/login"')

    gesendet.length = 0
    const res = await srvOhneMail.fastify.inject({
      method: 'POST', url: '/api/users', headers: auth(adminToken),
      payload: { name: 'Ohne Mail', email: 'ohnemail@passwort.at', rolle: 'kellner', berechtigungen: [], kassenIds: [], zugangPerMail: true },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().zugang.perMail).toBe(false)
    expect(res.json().zugang.mailFehler).toBeTruthy()
    expect(res.json().zugang.erstPasswort).toBeTruthy()
    await mails(0)
  })

  it('selbst gewähltes Passwort beim Anlegen: keine Pflicht, kein Erstpasswort in der Antwort', async () => {
    const angelegt = await legeBenutzerAn('selbst@passwort.at', { passwort: 'vom-admin-gewaehlt' })
    expect(angelegt.zugang).toBeUndefined()
    expect(angelegt.passwortAendern).toBe(false)
  })

  // ── Admin: Passwort zurücksetzen ──────────────────────────────────────────

  it('Admin setzt zurück: neues vorläufiges Passwort, alte Anmeldungen enden', async () => {
    const angelegt = await legeBenutzerAn('reset@passwort.at', { passwort: 'alt-passwort-1' })
    const alt = (await login('reset@passwort.at', 'alt-passwort-1')).json().token as string
    await warte(1100)  // Tokens werden sekundengenau verglichen (iat)

    const res = await srv.fastify.inject({
      method: 'POST', url: `/api/users/${angelegt.id}/passwort-zuruecksetzen`, headers: auth(adminToken),
      payload: { perMail: true },
    })
    expect(res.statusCode, res.body).toBe(200)
    const zugang = res.json()
    expect(zugang.perMail).toBe(true)
    const [mail] = await mails(1)
    expect(mail!.text).toContain(zugang.erstPasswort)

    const abgelaufen = await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: auth(alt) })
    expect(abgelaufen.statusCode).toBe(401)
    expect((await login('reset@passwort.at', 'alt-passwort-1')).statusCode).toBe(401)
    const neu = await login('reset@passwort.at', zugang.erstPasswort)
    expect(neu.statusCode).toBe(200)
    expect(neu.json().user.passwortAendern).toBe(true)
  })

  it('Admin setzt per Bearbeiten ein Passwort für ein anderes Konto: gilt als vorläufig', async () => {
    const angelegt = await legeBenutzerAn('bearbeitet@passwort.at', { passwort: 'alt-passwort-2' })
    const res = await srv.fastify.inject({
      method: 'PUT', url: `/api/users/${angelegt.id}`, headers: auth(adminToken), payload: { passwort: 'vom-admin-neu-2' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().passwortAendern).toBe(true)
    expect((await login('bearbeitet@passwort.at', 'vom-admin-neu-2')).json().user.passwortAendern).toBe(true)
  })

  it('das eigene Konto setzt man nicht zurück, ein PIN-Konto hat kein Passwort', async () => {
    const selbst = await srv.fastify.inject({
      method: 'POST', url: `/api/users/${adminId}/passwort-zuruecksetzen`, headers: auth(adminToken), payload: {},
    })
    expect(selbst.statusCode).toBe(400)

    const pin = await srv.fastify.inject({
      method: 'POST', url: '/api/users', headers: auth(adminToken),
      payload: { name: 'Aushilfe', rolle: 'kellner', berechtigungen: [], kassenIds: [], pin: '4826' },
    })
    expect(pin.statusCode, pin.body).toBe(201)
    expect(pin.json().zugang).toBeUndefined()
    const pinReset = await srv.fastify.inject({
      method: 'POST', url: `/api/users/${pin.json().id}/passwort-zuruecksetzen`, headers: auth(adminToken), payload: {},
    })
    expect(pinReset.statusCode).toBe(400)
  })

  it('nur Admins setzen Passwörter zurück', async () => {
    const angelegt = await legeBenutzerAn('kellner-x@passwort.at', { passwort: 'kellner-passwort-x' })
    const token = (await login('kellner-x@passwort.at', 'kellner-passwort-x')).json().token as string
    const res = await srv.fastify.inject({
      method: 'POST', url: `/api/users/${adminId}/passwort-zuruecksetzen`, headers: auth(token), payload: {},
    })
    expect(res.statusCode).toBe(403)
    expect(angelegt.id).toBeTruthy()
  })

  // ── Eigenes Passwort ändern ───────────────────────────────────────────────

  it('eigenes Passwort ändern braucht das bisherige; danach enden die anderen Anmeldungen', async () => {
    await legeBenutzerAn('aendern@passwort.at', { passwort: 'bisher-passwort' })
    const zweitesGeraet = (await login('aendern@passwort.at', 'bisher-passwort')).json().token as string
    const token = (await login('aendern@passwort.at', 'bisher-passwort')).json().token as string
    await warte(1100)

    const ohneAlt = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-aendern', headers: auth(token), payload: { neuesPasswort: 'ganz-neu-123' },
    })
    expect(ohneAlt.statusCode).toBe(400)
    const falschAlt = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-aendern', headers: auth(token),
      payload: { altesPasswort: 'falsch-falsch', neuesPasswort: 'ganz-neu-123' },
    })
    expect(falschAlt.statusCode).toBe(400)

    const ok = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-aendern', headers: auth(token),
      payload: { altesPasswort: 'bisher-passwort', neuesPasswort: 'ganz-neu-123' },
    })
    expect(ok.statusCode, ok.body).toBe(200)
    expect((await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: auth(ok.json().token) })).statusCode).toBe(200)
    expect((await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: auth(zweitesGeraet) })).statusCode).toBe(401)
    expect((await login('aendern@passwort.at', 'ganz-neu-123')).statusCode).toBe(200)
  })

  // ── Passwort vergessen ────────────────────────────────────────────────────

  it('Link per Mail: setzt das Passwort genau einmal, auf der Adresse aus der Konfiguration', async () => {
    await legeBenutzerAn('vergessen@passwort.at', { passwort: 'vergessenes-pw' })
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-vergessen',
      headers: { host: 'phishing.example', 'x-forwarded-host': 'phishing.example' },
      payload: { email: 'Vergessen@Passwort.at' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ mailAktiv: true })

    const [mail] = await mails(1)
    expect(mail!.to).toBe('vergessen@passwort.at')
    expect(mail!.html).toContain('href="https://kasse.example.com/passwort-neu?schluessel=')
    expect(mail!.html).not.toContain('phishing.example')
    const schluessel = schluesselAus(mail!.text)

    // Der Schlüssel liegt nur als Hash in der Datenbank
    const gespeichert = await idb.db.select().from(passwortLinks)
    expect(gespeichert.some(l => l.schluesselHash === schluessel)).toBe(false)

    const neu = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-neu', payload: { schluessel, passwort: 'nach-link-gesetzt' },
    })
    expect(neu.statusCode, neu.body).toBe(200)
    const nochmal = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-neu', payload: { schluessel, passwort: 'zweiter-versuch-1' },
    })
    expect(nochmal.statusCode).toBe(400)

    expect((await login('vergessen@passwort.at', 'vergessenes-pw')).statusCode).toBe(401)
    const anmeldung = await login('vergessen@passwort.at', 'nach-link-gesetzt')
    expect(anmeldung.statusCode).toBe(200)
    expect(anmeldung.json().user.passwortAendern).toBe(false)
  })

  it('abgelaufener Link gilt nicht', async () => {
    await legeBenutzerAn('ablauf@passwort.at', { passwort: 'ablauf-passwort' })
    await srv.fastify.inject({ method: 'POST', url: '/api/auth/passwort-vergessen', payload: { email: 'ablauf@passwort.at' } })
    const [mail] = await mails(1)
    const schluessel = schluesselAus(mail!.text)

    const [u] = await idb.db.select({ id: users.id }).from(users).where(eq(users.email, 'ablauf@passwort.at'))
    await idb.db.update(passwortLinks).set({ gueltigBis: new Date(Date.now() - 1000) }).where(eq(passwortLinks.userId, u!.id))

    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-neu', payload: { schluessel, passwort: 'zu-spaet-gesetzt' },
    })
    expect(res.statusCode).toBe(400)
    expect((await login('ablauf@passwort.at', 'ablauf-passwort')).statusCode).toBe(200)
  })

  it('unbekannte Adresse: dieselbe Antwort, keine Mail', async () => {
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-vergessen', payload: { email: 'niemand@passwort.at' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ mailAktiv: true })
    await mails(0)
  })

  it('kein Link für PIN-Konten und deaktivierte Konten', async () => {
    const angelegt = await legeBenutzerAn('weg@passwort.at', { passwort: 'weg-passwort-1' })
    await srv.fastify.inject({ method: 'DELETE', url: `/api/users/${angelegt.id}`, headers: auth(adminToken) })
    await srv.fastify.inject({ method: 'POST', url: '/api/auth/passwort-vergessen', payload: { email: 'weg@passwort.at' } })
    await mails(0)
  })

  it('höchstens drei Mails je Adresse im Zeitfenster', async () => {
    await legeBenutzerAn('oft@passwort.at', { passwort: 'oft-passwort-1' })
    for (let i = 0; i < 5; i++) {
      const res = await srv.fastify.inject({ method: 'POST', url: '/api/auth/passwort-vergessen', payload: { email: 'oft@passwort.at' } })
      expect(res.json()).toEqual({ mailAktiv: true })
    }
    await mails(3)
  })

  it('ohne Mailversand: Hinweis auf den Administrator, kein Link', async () => {
    const res = await srvOhneMail.fastify.inject({
      method: 'POST', url: '/api/auth/passwort-vergessen', payload: { email: 'admin@passwort.at' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ mailAktiv: false })
    await mails(0)
  })

  it('PIN-Anmeldung kennt keine Änderungspflicht', async () => {
    const angelegt = await legeBenutzerAn('pinpflicht@passwort.at', { pin: '7391' })
    expect(angelegt.passwortAendern).toBe(true)
    const [kasse] = (await srv.fastify.inject({ method: 'GET', url: '/api/auth/me', headers: auth(adminToken) })).json().kassen
    const res = await srv.fastify.inject({
      method: 'POST', url: '/api/auth/pin-login', payload: { kasseId: kasse.id, pin: '7391' },
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().user.passwortAendern).toBe(false)
    const drucker = await srv.fastify.inject({ method: 'GET', url: '/api/drucker', headers: auth(res.json().token) })
    expect(drucker.statusCode).toBe(200)
  })
})
