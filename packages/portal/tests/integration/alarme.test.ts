/**
 * Integrationstest der Alarme gegen echtes PostgreSQL: Lebenslauf (erkannt → ausgelöst → behoben), Entprellung,
 * Erinnerung, Quittieren, Zustellung mit ausfallenden Kanälen, gebündelte Nachrichten, Routen.
 *
 * Die Uhr ist steuerbar; die Kanäle sind Aufzeichner, die auch ausfallen können.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { AlarmeAntwort, AlarmTestErgebnis, PortalMeldung } from '@kassa/shared'
import { loadConfig } from '../../src/config.js'
import { buildServer } from '../../src/server.js'
import { portalAlarme, portalBetriebe, portalBoxen } from '../../src/db/schema.js'
import { legeBenutzerAn } from '../../src/services/benutzer.service.js'
import { legeBetriebAn, legeBoxAn } from '../../src/services/verwaltung.service.js'
import { findeBoxPerToken, verarbeiteMeldung } from '../../src/services/meldung.service.js'
import { pruefeAlarme, type AlarmEinstellungen } from '../../src/services/alarm.service.js'
import { STANDARD_REGELN } from '../../src/services/alarm-logik.js'
import type { Kanal } from '../../src/services/kanaele.js'
import type { Nachricht } from '../../src/services/nachricht.js'
import { erstelleIntegrationsDb, type IntegrationsDb } from './helpers/integrationsDb.js'

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let uhr = new Date('2026-12-02T08:00:00.000Z')
const jetzt = () => uhr
const vorruecken = (minuten: number) => { uhr = new Date(uhr.getTime() + minuten * 60_000) }

const config = loadConfig({
  DATABASE_URL: 'postgresql://unbenutzt:unbenutzt@localhost:5432/unbenutzt',
  PORTAL_JWT_SECRET: 'j'.repeat(40), PORTAL_MASTER_KEY: 'm'.repeat(40), NODE_ENV: 'test',
})

/** Aufzeichner; `ausfall` lässt ihn Fehler werfen. */
function aufzeichner(name: string): Kanal & { nachrichten: Nachricht[]; ausfall: boolean } {
  const k = {
    name, nachrichten: [] as Nachricht[], ausfall: false,
    sende: async (n: Nachricht) => { if (k.ausfall) throw new Error(`${name} nicht erreichbar`); k.nachrichten.push(n) },
  }
  return k
}

function meldung(o: Partial<PortalMeldung> = {}, druckerAus: string[] = []): PortalMeldung {
  return {
    schema: 1, gesendetAm: uhr.toISOString(), version: '0.8.101', uptimeSek: 3600,
    db: { ok: true, latenzMs: 3 },
    backups: { dbBackup: { letzteSicherung: uhr.toISOString(), alterStunden: 2, zustand: 'ok' }, depBackup: { letzteSicherung: uhr.toISOString(), alterStunden: 2, zustand: 'ok' } },
    speicher: { zustand: 'ok', gesamtGb: 100, freiGb: 60, freiProzent: 60 },
    betriebe: [{
      id: G(1), firmenname: 'Gasthaus Zur Post', status: 'aktiv',
      kassen: [{ id: G(2), kassenId: 'K-001', bezeichnung: null, status: 'aktiv', umgebung: 'produktion', seeTyp: 'software', seeAusgefallenSeit: null, seeGueltigBis: new Date(uhr.getTime() + 400 * 86_400_000).toISOString(), offeneBonProbleme: 0 }],
      drucker: ['Küche', 'Bar'].map(name => ({ quelle: 'bonier' as const, name, erreichbar: !druckerAus.includes(name), geprueftAm: uhr.toISOString(), fehler: druckerAus.includes(name) ? 'Zeitüberschreitung' : null })),
    }],
    fehler: [], ...o,
  }
}
const dbWeg = () => meldung({ db: { ok: false, latenzMs: null } })

describe('Alarme (Integration, echtes PostgreSQL)', () => {
  let idb: IntegrationsDb
  let server: FastifyInstance
  let sitzung = ''
  let push: ReturnType<typeof aufzeichner>
  let mail: ReturnType<typeof aufzeichner>
  const einstellungen: AlarmEinstellungen = { regeln: STANDARD_REGELN, offlineNachSekunden: 600, portalUrl: 'https://portal.example.at', pushMitNamen: false }
  let boxZaehler = 0
  const boxen: Record<string, { id: string; token: string }> = {}

  const pruefe = () => pruefeAlarme({ db: idb.db, einstellungen, kanaele: [mail, push], jetzt })
  const melde = async (name: string, m: PortalMeldung) => {
    const box = await findeBoxPerToken(idb.db, boxen[name]!.token)
    await verarbeiteMeldung(idb.db, box!, m, uhr)
  }
  const alarme = async () => (await server.inject({ method: 'GET', url: '/api/alarme', headers: { authorization: `Bearer ${sitzung}` } })).json() as AlarmeAntwort
  const neueBox = async (name: string) => {
    const betrieb = await legeBetriebAn(idb.db, { name: `Betrieb ${++boxZaehler}` })
    const b = await legeBoxAn(idb.db, betrieb.id, name, { jetzt: uhr, offlineNachSekunden: 600 })
    boxen[name] = { id: b.box.id, token: b.token }
    await melde(name, meldung()) // gesund angemeldet
    return b.box.id
  }
  const inaktiv = new Set<string>()
  /** Alle anderen Boxen melden gesund weiter — sonst gelten sie nach 10 Minuten Stille zu Recht als offline. */
  const halteGesund = async (ausser: string[] = []) => {
    for (const name of Object.keys(boxen)) if (!ausser.includes(name) && !inaktiv.has(name)) await melde(name, meldung())
  }
  /** Ein Zeitschritt: Zeit vor, diese Box meldet `m`, alle anderen gesund, dann Alarmprüfung. */
  const schritt = async (minuten: number, name: string, m: PortalMeldung) => {
    vorruecken(minuten); await melde(name, m); await halteGesund([name]); return pruefe()
  }
  const leere = () => { push.nachrichten.length = 0; mail.nachrichten.length = 0; push.ausfall = false; mail.ausfall = false }

  beforeAll(async () => {
    idb = await erstelleIntegrationsDb()
    push = aufzeichner('push'); mail = aufzeichner('email')
    server = await buildServer({ config, db: idb.db, jetzt, kanaele: [mail, push] })
    await server.ready()
    const benutzer = await legeBenutzerAn(idb.db, 'chef@kassa.at', 'ein-sehr-gutes-passwort-42')
    sitzung = server.jwt.sign({ sub: benutzer.id, email: benutzer.email, scope: 'portal' })
  })
  afterAll(async () => { await server?.close(); await idb?.zerstoeren() })

  it('gesunde Box: keine Alarme, keine Nachricht', async () => {
    await neueBox('Gesund')
    const e = await pruefe()
    expect(e).toMatchObject({ probleme: 0, ausgeloest: 0, zustellFehler: 0 })
    expect(push.nachrichten).toHaveLength(0)
    const a = await alarme()
    expect(a).toEqual({ offen: [], behoben: [], kanaele: { email: true, push: true } })
  })

  it('Kritisch (Datenbank weg): sofort ausgelöst, ein Mal an beide Kanäle; Push ohne Namen; im nächsten Durchlauf nicht noch einmal', async () => {
    await neueBox('Kritisch')
    vorruecken(1); await melde('Kritisch', dbWeg())
    const e = await pruefe()
    expect(e).toMatchObject({ ausgeloest: 1, zustellFehler: 0 })

    expect(mail.nachrichten).toHaveLength(1)
    expect(mail.nachrichten[0]!.betreff).toBe('[KRITISCH] Kritisch (Betrieb 2): 1 neuer Alarm')
    expect(mail.nachrichten[0]!.text).toContain('Die Datenbank der Box ist nicht erreichbar.')
    expect(mail.nachrichten[0]!.text).toContain(`https://portal.example.at/boxen/${boxen['Kritisch']!.id}`)
    // Push: weder Box- noch Betriebsname
    expect(push.nachrichten[0]!.push.text).toMatch(/^Box …[\w-]{4} — Datenbank nicht erreichbar$/)
    expect(JSON.stringify(push.nachrichten[0]!.push)).not.toMatch(/Kritisch|Betrieb 2|Gasthaus/)

    vorruecken(1); await melde('Kritisch', dbWeg())
    expect((await pruefe()).ausgeloest).toBe(0)
    expect(mail.nachrichten).toHaveLength(1) // keine Wiederholung bei jedem Durchlauf

    const a = await alarme()
    expect(a.offen).toHaveLength(1)
    expect(a.offen[0]).toMatchObject({ boxName: 'Kritisch', stufe: 'kritisch', code: 'db', ausgeloestAm: expect.any(String), quittiertAm: null, behobenAm: null })
  })

  it('Entwarnung erst nach der Schonfrist; der Alarm wandert in „behoben"', async () => {
    leere()
    vorruecken(1); await melde('Kritisch', meldung())
    await pruefe()                          // Problem gerade verschwunden: Schonfrist
    expect(mail.nachrichten).toHaveLength(0)
    vorruecken(3); await melde('Kritisch', meldung())
    const e = await pruefe()
    expect(e).toMatchObject({ entwarnt: 1, geschlossen: 1 })
    expect(mail.nachrichten[0]!.betreff).toBe('[Behoben] Kritisch (Betrieb 2): Problem behoben')
    expect(push.nachrichten[0]!.push.titel).toBe('Kassa: behoben')

    const a = await alarme()
    expect(a.offen).toEqual([])
    expect(a.behoben).toHaveLength(1)
    expect(a.behoben[0]).toMatchObject({ boxName: 'Kritisch', behobenAm: expect.any(String) })
  })

  it('Warnung (Drucker weg): erst nach 30 Minuten, genau einmal — vorher sichtbar, aber „in Beobachtung"', async () => {
    leere()
    await neueBox('Warnung')
    vorruecken(1); await melde('Warnung', meldung({}, ['Küche']))
    await pruefe()
    let a = await alarme()
    expect(a.offen.find(x => x.boxName === 'Warnung')).toMatchObject({ stufe: 'warnung', code: 'drucker', ausgeloestAm: null })
    // Erkannt bei Minute 1; die Verzögerung von 30 Minuten läuft also bis Minute 31
    for (let m = 1; m <= 29; m++) await schritt(1, 'Warnung', meldung({}, ['Küche']))
    expect(mail.nachrichten).toHaveLength(0)                       // 29 Minuten nach der Erkennung: noch nichts
    await schritt(1, 'Warnung', meldung({}, ['Küche']))
    expect(mail.nachrichten).toHaveLength(1)                       // 30 Minuten: ausgelöst
    expect(mail.nachrichten[0]!.betreff).toBe('[Warnung] Warnung (Betrieb 3): 1 neuer Alarm')
    expect(mail.nachrichten[0]!.text).toContain('Küche')           // Mail mit Namen
    expect(push.nachrichten[0]!.push.text).toBe(`Box …${boxen['Warnung']!.token.slice(-4)} — Drucker nicht erreichbar`) // Push ohne

    for (let m = 1; m <= 120; m += 10) await schritt(10, 'Warnung', meldung({}, ['Küche']))
    expect(mail.nachrichten).toHaveLength(1)                       // Warnungen erinnern nicht
    a = await alarme()
    expect(a.offen.find(x => x.boxName === 'Warnung')!.ausgeloestAm).not.toBeNull()
  })

  it('ein zweiter ausgefallener Drucker ist ein neuer Alarm (nach der Verzögerung), der erste bleibt unberührt', async () => {
    leere()
    for (let m = 0; m < 31; m++) await schritt(1, 'Warnung', meldung({}, ['Küche', 'Bar']))
    expect(mail.nachrichten).toHaveLength(1)
    expect(mail.nachrichten[0]!.text).toContain('Bar')
    expect(mail.nachrichten[0]!.text).not.toContain('Küche')       // nur das NEUE Problem
    expect((await alarme()).offen.filter(x => x.boxName === 'Warnung')).toHaveLength(2)
  })

  it('mehrere Probleme einer Box im selben Durchlauf: eine gebündelte Nachricht', async () => {
    leere()
    await neueBox('Bündel')
    vorruecken(1)
    await melde('Bündel', meldung({ db: { ok: false, latenzMs: null }, speicher: { zustand: 'kritisch', gesamtGb: 100, freiGb: 1, freiProzent: 1 } }))
    const e = await pruefe()
    expect(e.ausgeloest).toBe(2)
    expect(mail.nachrichten).toHaveLength(1)
    expect(mail.nachrichten[0]!.betreff).toContain('2 neue Alarme')
    expect(mail.nachrichten[0]!.text).toContain('Datenbank')
    expect(mail.nachrichten[0]!.text).toContain('Speicherplatz fast voll')
  })

  it('Erinnerung nach 4 Stunden für kritische, unquittierte Alarme — quittierte schweigen', async () => {
    leere()
    // „Bündel" hat 2 offene kritische Alarme; einen quittieren
    const vorher = await alarme()
    const speicherAlarm = vorher.offen.find(a => a.boxName === 'Bündel' && a.code === 'speicher')!
    const q = await server.inject({ method: 'POST', url: `/api/alarme/${speicherAlarm.id}/quittieren`, headers: { authorization: `Bearer ${sitzung}` } })
    expect(q.statusCode).toBe(204)
    const [zeile] = await idb.db.select().from(portalAlarme).where(eq(portalAlarme.id, speicherAlarm.id))
    expect(zeile).toMatchObject({ quittiertVon: 'chef@kassa.at' })
    expect(zeile!.quittiertAm).not.toBeNull()

    const schwer = meldung({ db: { ok: false, latenzMs: null }, speicher: { zustand: 'kritisch', gesamtGb: 100, freiGb: 1, freiProzent: 1 } })
    const erinnerungenBisher = () => mail.nachrichten.filter(n => n.betreff.startsWith('[Erinnerung]'))
    for (let m = 0; m < 23; m++) await schritt(10, 'Bündel', schwer)   // 3 Stunden 50 Minuten nach der Auslösung
    expect(erinnerungenBisher()).toHaveLength(0)
    for (let m = 0; m < 4; m++) await schritt(5, 'Bündel', schwer)     // über die 4 Stunden hinaus
    const erinnerungen = erinnerungenBisher()
    expect(erinnerungen).toHaveLength(1)
    expect(erinnerungen[0]!.betreff).toBe('[Erinnerung] Bündel (Betrieb 4): 1 Problem besteht weiter') // nur der unquittierte (Datenbank)
  })

  it('Offline: nach 10 Minuten Stille kritischer Alarm; meldet sich die Box wieder, kommt die Entwarnung', async () => {
    leere()
    await neueBox('Stumm')
    vorruecken(11)
    await halteGesund(['Stumm'])      // alle melden — nur „Stumm" schweigt seit 11 Minuten
    await pruefe()
    const a = await alarme()
    const offline = a.offen.find(x => x.boxName === 'Stumm' && x.code === 'offline')
    expect(offline).toMatchObject({ stufe: 'kritisch', ausgeloestAm: expect.any(String) })
    expect(mail.nachrichten.some(n => n.betreff.startsWith('[KRITISCH] Stumm'))).toBe(true)

    leere()
    await schritt(1, 'Stumm', meldung())
    await schritt(3, 'Stumm', meldung())
    expect(mail.nachrichten.some(n => n.betreff.startsWith('[Behoben] Stumm'))).toBe(true)
  })

  it('Zustellung scheitert an ALLEN Kanälen: der Alarm bleibt unmarkiert und wird im nächsten Durchlauf erneut versucht', async () => {
    leere()
    await neueBox('Zustellung')
    mail.ausfall = true; push.ausfall = true
    vorruecken(1); await melde('Zustellung', dbWeg())
    const e1 = await pruefe()
    expect(e1).toMatchObject({ ausgeloest: 0, zustellFehler: 1 })
    expect((await alarme()).offen.find(x => x.boxName === 'Zustellung')!.ausgeloestAm).toBeNull()

    mail.ausfall = false; push.ausfall = false
    vorruecken(1); await melde('Zustellung', dbWeg())
    const e2 = await pruefe()
    expect(e2).toMatchObject({ ausgeloest: 1, zustellFehler: 0 })
    expect(mail.nachrichten.filter(n => n.betreff.includes('Zustellung'))).toHaveLength(1)
    expect((await alarme()).offen.find(x => x.boxName === 'Zustellung')!.ausgeloestAm).not.toBeNull()
  })

  it('ein Kanal fällt aus, der andere erreicht: gilt als zugestellt (und wird nicht ständig wiederholt)', async () => {
    leere()
    await neueBox('Teilausfall')
    push.ausfall = true
    vorruecken(1); await melde('Teilausfall', dbWeg())
    expect(await pruefe()).toMatchObject({ ausgeloest: 1, zustellFehler: 0 })
    expect(mail.nachrichten.filter(n => n.betreff.includes('Teilausfall'))).toHaveLength(1)
    push.ausfall = false
  })

  it('Box deaktivieren: ihre Alarme enden still — keine Entwarnung für etwas, das nicht mehr überwacht wird', async () => {
    leere()
    await idb.db.update(portalBoxen).set({ aktiv: false }).where(eq(portalBoxen.id, boxen['Teilausfall']!.id))
    inaktiv.add('Teilausfall')
    vorruecken(1)
    await halteGesund()
    const e = await pruefe()
    expect(e.geschlossen).toBeGreaterThan(0)
    expect(mail.nachrichten.some(n => n.betreff.includes('Teilausfall'))).toBe(false)
    expect((await alarme()).offen.some(x => x.boxName === 'Teilausfall')).toBe(false)
  })

  it('Betrieb deaktivieren wirkt genauso', async () => {
    leere()
    const id = boxen['Zustellung']!.id
    const [b] = await idb.db.select({ betriebId: portalBoxen.betriebId }).from(portalBoxen).where(eq(portalBoxen.id, id))
    await idb.db.update(portalBetriebe).set({ aktiv: false }).where(eq(portalBetriebe.id, b!.betriebId))
    inaktiv.add('Zustellung')
    vorruecken(1)
    await halteGesund()
    await pruefe()
    expect(mail.nachrichten.some(n => n.betreff.includes('Zustellung'))).toBe(false)
    expect((await alarme()).offen.some(x => x.boxName === 'Zustellung')).toBe(false)
  })

  describe('Routen', () => {
    const anfrage = (method: 'GET' | 'POST', url: string, token: string | undefined = sitzung) =>
      server.inject({ method, url, ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) })

    it('ohne Sitzung 401', async () => {
      for (const [m, u] of [['GET', '/api/alarme'], ['POST', `/api/alarme/${G(5)}/quittieren`], ['POST', '/api/alarme/testnachricht']] as const) {
        expect((await anfrage(m, u, '')).statusCode).toBe(401)
      }
    })

    it('Quittieren: ungültige ID 400, unbekannte oder behobene 404, mehrfach ist in Ordnung', async () => {
      await neueBox('Route')
      await schritt(1, 'Route', dbWeg())
      expect((await anfrage('POST', '/api/alarme/keine-id/quittieren')).statusCode).toBe(400)
      expect((await anfrage('POST', `/api/alarme/${G(77)}/quittieren`)).statusCode).toBe(404)
      const behoben = (await alarme()).behoben[0]!
      expect((await anfrage('POST', `/api/alarme/${behoben.id}/quittieren`)).statusCode).toBe(404)
      const offen = (await alarme()).offen[0]!
      expect((await anfrage('POST', `/api/alarme/${offen.id}/quittieren`)).statusCode).toBe(204)
      expect((await anfrage('POST', `/api/alarme/${offen.id}/quittieren`)).statusCode).toBe(204)
      const [z] = await idb.db.select().from(portalAlarme).where(eq(portalAlarme.id, offen.id))
      const erstes = z!.quittiertAm
      vorruecken(5)
      await anfrage('POST', `/api/alarme/${offen.id}/quittieren`)
      const [z2] = await idb.db.select().from(portalAlarme).where(eq(portalAlarme.id, offen.id))
      expect(z2!.quittiertAm!.getTime()).toBe(erstes!.getTime()) // die erste Quittierung bleibt
    })

    it('Liste: Kritisches zuerst; „behoben" nur der letzten 7 Tage', async () => {
      const a = await alarme()
      const stufen = a.offen.map(x => x.stufe)
      expect(stufen).toEqual([...stufen].sort((x, y) => (x === y ? 0 : x === 'kritisch' ? -1 : 1)))
      expect(a.kanaele).toEqual({ email: true, push: true })
      vorruecken(8 * 24 * 60)
      expect((await alarme()).behoben).toEqual([])
    })

    it('Testnachricht: Ergebnis je Kanal, auch bei Ausfall', async () => {
      leere()
      mail.ausfall = true
      const r = (await anfrage('POST', '/api/alarme/testnachricht')).json() as AlarmTestErgebnis
      expect(r.kanaele).toEqual([{ kanal: 'email', ok: false, fehler: 'email nicht erreichbar' }, { kanal: 'push', ok: true, fehler: null }])
      expect(push.nachrichten[0]!.betreff).toBe('[Test] Kassa Serviceportal')
      mail.ausfall = false
    })
  })
})
