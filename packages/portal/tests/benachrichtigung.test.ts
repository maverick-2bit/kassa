import { describe, it, expect, vi } from 'vitest'
import { loadConfig } from '../src/config.js'
import { baueNachricht, baueTestNachricht, type AlarmEreignis, type BoxEreignisse } from '../src/services/nachricht.js'
import { baueKanaele, emailEingerichtet, erstelleEmailKanal, erstelleNtfyKanal, pushEingerichtet } from '../src/services/kanaele.js'

const ereignis = (art: AlarmEreignis['art'], stufe: AlarmEreignis['stufe'], code: string, text: string): AlarmEreignis => ({ art, stufe, code, text })
const box = (ereignisse: AlarmEreignis[]): BoxEreignisse => ({ boxId: 'b0000000-0000-4000-8000-000000000001', boxName: 'Hauptkassa', betriebName: 'Gasthaus Zur Post', boxHinweis: 'd4Qo', ereignisse })
const OPT = { portalUrl: 'https://portal.example.at', pushMitNamen: false }

describe('Nachrichten', () => {
  const kritisch = ereignis('neu', 'kritisch', 'db', 'Die Datenbank der Box ist nicht erreichbar.')
  const druckerText = 'Bonierdrucker „Küche" nicht erreichbar: Zeitüberschreitung (Gasthaus Zur Post).'

  it('Betreff nennt Stufe, Box, Betrieb und Anzahl', () => {
    expect(baueNachricht(box([kritisch]), OPT).betreff).toBe('[KRITISCH] Hauptkassa (Gasthaus Zur Post): 1 neuer Alarm')
    expect(baueNachricht(box([ereignis('neu', 'warnung', 'speicher', 'a'), ereignis('neu', 'warnung', 'drucker', 'b')]), OPT).betreff)
      .toBe('[Warnung] Hauptkassa (Gasthaus Zur Post): 2 neue Alarme')
    // ein kritisches Ereignis macht die ganze Nachricht kritisch
    expect(baueNachricht(box([ereignis('neu', 'warnung', 'speicher', 'a'), kritisch]), OPT).betreff).toMatch(/^\[KRITISCH\].*2 neue Alarme$/)
    expect(baueNachricht(box([ereignis('entwarnung', 'kritisch', 'db', 'x')]), OPT).betreff).toBe('[Behoben] Hauptkassa (Gasthaus Zur Post): Problem behoben')
    expect(baueNachricht(box([ereignis('entwarnung', 'warnung', 'a', 'x'), ereignis('entwarnung', 'warnung', 'b', 'y')]), OPT).betreff).toContain('2 Probleme behoben')
    expect(baueNachricht(box([ereignis('erinnerung', 'kritisch', 'db', 'x')]), OPT).betreff).toBe('[Erinnerung] Hauptkassa (Gasthaus Zur Post): 1 Problem besteht weiter')
  })

  it('Mail: Namen, Wortlaut, gruppiert nach Art (verschlechtert, neu, besteht weiter, behoben) und mit Link', () => {
    const n = baueNachricht(box([
      ereignis('entwarnung', 'warnung', 'speicher', 'Speicherplatz wird knapp (frei: 5,0 GB).'),
      ereignis('neu', 'warnung', 'drucker', druckerText),
      kritisch,
      ereignis('verschlechtert', 'kritisch', 'speicher', 'Speicherplatz fast voll.'),
    ]), OPT)
    expect(n.text).toBe([
      'Kassa Serviceportal', '', 'Box „Hauptkassa" · Gasthaus Zur Post',
      '', 'VERSCHLECHTERT – kritisch', '• Speicherplatz fast voll.',
      '', 'NEU – kritisch', '• Die Datenbank der Box ist nicht erreichbar.',
      'NEU – Warnung', `• ${druckerText}`,
      '', 'BEHOBEN', '• Speicherplatz wird knapp (frei: 5,0 GB).',
      '', 'Details: https://portal.example.at/boxen/b0000000-0000-4000-8000-000000000001',
    ].join('\n'))
  })

  it('ohne Portal-Adresse kein Link', () => {
    const n = baueNachricht(box([kritisch]), { portalUrl: null, pushMitNamen: false })
    expect(n.text).not.toContain('Details:')
    expect(n.push.link).toBeNull()
  })

  it('Push enthält standardmäßig KEINE Namen und keinen Freitext — nur feste Kurzbeschreibungen und die Box-Kennung', () => {
    const n = baueNachricht(box([ereignis('neu', 'warnung', 'drucker', druckerText), kritisch]), OPT)
    expect(n.push.text).toBe('Box …d4Qo — Drucker nicht erreichbar\nBox …d4Qo — Datenbank nicht erreichbar')
    for (const verboten of ['Hauptkassa', 'Gasthaus', 'Küche', 'Zeitüberschreitung', 'Post']) {
      expect(n.push.text).not.toContain(verboten)
      expect(n.push.titel).not.toContain(verboten)
    }
  })

  it('Push mit Namen (bewusst eingeschaltet) enthält Box, Betrieb und Wortlaut', () => {
    const n = baueNachricht(box([kritisch]), { ...OPT, pushMitNamen: true })
    expect(n.push.text).toBe('Hauptkassa (Gasthaus Zur Post): Die Datenbank der Box ist nicht erreichbar.')
  })

  it('unbekannte Problemart → „Problem" statt Freitext', () => {
    expect(baueNachricht(box([ereignis('neu', 'warnung', 'neue-art', 'Irgendein Wortlaut mit Gasthaus')]), OPT).push.text).toBe('Box …d4Qo — Problem')
  })

  it('Push: Titel, Priorität und Symbol je nach Lage', () => {
    const push = (e: AlarmEreignis[]) => baueNachricht(box(e), OPT).push
    expect(push([kritisch])).toMatchObject({ titel: 'Kassa-Alarm: kritisch', prioritaet: 5, tags: ['rotating_light'] })
    expect(push([ereignis('neu', 'warnung', 'speicher', 'x')])).toMatchObject({ titel: 'Kassa: Warnung', prioritaet: 3, tags: ['warning'] })
    expect(push([ereignis('erinnerung', 'kritisch', 'db', 'x')])).toMatchObject({ titel: 'Kassa: besteht weiter', prioritaet: 4, tags: ['rotating_light'] })
    expect(push([ereignis('entwarnung', 'kritisch', 'db', 'x')])).toMatchObject({ titel: 'Kassa: behoben', prioritaet: 2, tags: ['white_check_mark'] })
    expect(push([kritisch]).link).toBe('https://portal.example.at/boxen/b0000000-0000-4000-8000-000000000001')
  })

  it('Testnachricht', () => {
    const t = baueTestNachricht('https://portal.example.at')
    expect(t.betreff).toBe('[Test] Kassa Serviceportal')
    expect(t.text).toContain('Testnachricht')
    expect(t.push.link).toBe('https://portal.example.at')
    expect(baueTestNachricht(null).push.link).toBeNull()
  })
})

describe('Kanäle', () => {
  const nachricht = baueNachricht(box([ereignis('neu', 'kritisch', 'db', 'Datenbank weg – Küche')]), OPT)

  it('E-Mail: Absender, Empfänger (mehrere), Betreff und Text', async () => {
    const sendMail = vi.fn().mockResolvedValue({})
    const kanal = erstelleEmailKanal({ an: ['chef@kassa.at', 'vertretung@kassa.at'], von: 'Kassa Serviceportal <portal@kassa.at>' }, { sendMail })
    expect(kanal.name).toBe('email')
    await kanal.sende(nachricht)
    expect(sendMail).toHaveBeenCalledWith({ from: 'Kassa Serviceportal <portal@kassa.at>', to: 'chef@kassa.at, vertretung@kassa.at', subject: nachricht.betreff, text: nachricht.text })
  })

  it('E-Mail: ein Fehler des Mailservers kommt beim Aufrufer an', async () => {
    const kanal = erstelleEmailKanal({ an: ['a@b.at'], von: 'x' }, { sendMail: vi.fn().mockRejectedValue(new Error('535 Anmeldung abgelehnt')) })
    await expect(kanal.sende(nachricht)).rejects.toThrow('535')
  })

  it('ntfy: JSON-Veröffentlichung mit Titel, Text, Priorität, Tags, Link; Umlaute bleiben erhalten', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    const kanal = erstelleNtfyKanal({ url: 'https://ntfy.example.at', topic: 'kassa-alarme-x7' }, fetchFn as unknown as typeof fetch)
    expect(kanal.name).toBe('push')
    await kanal.sende(nachricht)
    const [url, init] = fetchFn.mock.calls[0]!
    expect(url).toBe('https://ntfy.example.at')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'content-type': 'application/json' }) // kein Token → keine Anmeldung
    expect(JSON.parse(init.body)).toEqual({
      topic: 'kassa-alarme-x7', title: 'Kassa-Alarm: kritisch', message: 'Box …d4Qo — Datenbank nicht erreichbar', priority: 5, tags: ['rotating_light'],
      click: 'https://portal.example.at/boxen/b0000000-0000-4000-8000-000000000001',
    })
  })

  it('ntfy: mit Token wird er als Bearer mitgeschickt', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    await erstelleNtfyKanal({ url: 'https://ntfy.example.at', topic: 't', token: 'tk_geheim' }, fetchFn as unknown as typeof fetch).sende(nachricht)
    expect(fetchFn.mock.calls[0]![1].headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer tk_geheim' })
  })

  it('ntfy: HTTP-Fehler und Netzfehler kommen beim Aufrufer an', async () => {
    const kaputt = erstelleNtfyKanal({ url: 'https://ntfy.example.at', topic: 't' }, vi.fn().mockResolvedValue(new Response('nein', { status: 403 })) as unknown as typeof fetch)
    await expect(kaputt.sende(nachricht)).rejects.toThrow('HTTP 403')
    const offline = erstelleNtfyKanal({ url: 'https://ntfy.example.at', topic: 't' }, vi.fn().mockRejectedValue(new TypeError('fetch failed')) as unknown as typeof fetch)
    await expect(offline.sende(nachricht)).rejects.toThrow('fetch failed')
  })
})

describe('Kanäle aus der Konfiguration', () => {
  const basis = { DATABASE_URL: 'postgresql://a:b@localhost/c', PORTAL_JWT_SECRET: 'j'.repeat(32), PORTAL_MASTER_KEY: 'm'.repeat(32) }
  const config = (extra: Record<string, string> = {}) => loadConfig({ ...basis, ...extra })

  it('ohne Konfiguration gibt es keine Kanäle', () => {
    const c = config()
    expect([emailEingerichtet(c), pushEingerichtet(c)]).toEqual([false, false])
    expect(baueKanaele(c)).toEqual([])
  })

  it('E-Mail braucht Server, Zugang UND Empfänger', () => {
    expect(emailEingerichtet(config({ SMTP_HOST: 'smtp.example.at', SMTP_USER: 'u', SMTP_PASS: 'p' }))).toBe(false) // kein Empfänger
    expect(emailEingerichtet(config({ SMTP_HOST: 'smtp.example.at', SMTP_USER: 'u', ALARM_EMAIL_AN: 'a@b.at' }))).toBe(false) // kein Passwort
    const c = config({ SMTP_HOST: 'smtp.example.at', SMTP_USER: 'u', SMTP_PASS: 'p', ALARM_EMAIL_AN: ' a@b.at , c@d.at ,' })
    expect(emailEingerichtet(c)).toBe(true)
    expect(c.ALARM_EMAIL_AN).toEqual(['a@b.at', 'c@d.at'])
  })

  it('Push braucht Server UND Thema', () => {
    expect(pushEingerichtet(config({ NTFY_URL: 'https://ntfy.example.at' }))).toBe(false)
    expect(pushEingerichtet(config({ NTFY_TOPIC: 'x' }))).toBe(false)
    expect(pushEingerichtet(config({ NTFY_URL: 'https://ntfy.example.at/', NTFY_TOPIC: 'x' }))).toBe(true)
  })

  it('baut genau die eingerichteten Kanäle', () => {
    const beide = baueKanaele(config({ SMTP_HOST: 'smtp.example.at', SMTP_USER: 'u', SMTP_PASS: 'p', ALARM_EMAIL_AN: 'a@b.at', NTFY_URL: 'https://ntfy.example.at', NTFY_TOPIC: 'x' }))
    expect(beide.map(k => k.name)).toEqual(['email', 'push'])
    expect(baueKanaele(config({ NTFY_URL: 'https://ntfy.example.at', NTFY_TOPIC: 'x' })).map(k => k.name)).toEqual(['push'])
  })

  it('Alarm-Einstellungen: Vorgaben und Grenzen', () => {
    const c = config()
    expect(c).toMatchObject({ ALARME_AKTIV: true, ALARM_PRUEFUNG_SEKUNDEN: 60, ALARM_WARNUNG_NACH_MINUTEN: 30, ALARM_ERINNERUNG_STUNDEN: 4, ALARM_BEHOBEN_NACH_SEKUNDEN: 120, ALARM_ANLAUF_SEKUNDEN: 180, ALARM_PUSH_MIT_NAMEN: false, PORTAL_OEFFENTLICHE_URL: '' })
    expect(config({ ALARME_AKTIV: 'false' }).ALARME_AKTIV).toBe(false)
    expect(config({ PORTAL_OEFFENTLICHE_URL: 'https://portal.example.at/' }).PORTAL_OEFFENTLICHE_URL).toBe('https://portal.example.at')
    expect(() => config({ ALARM_PRUEFUNG_SEKUNDEN: '1' })).toThrow(/ALARM_PRUEFUNG_SEKUNDEN/)
  })
})
