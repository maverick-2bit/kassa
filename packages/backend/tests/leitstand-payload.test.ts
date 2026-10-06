/**
 * Leitstand-Heartbeat — Payload-Bauer (reine Funktion, ohne Datenbank).
 *
 * Geprüft wird: die Meldung entspricht dem Vertrag `schema: 1`; was die Quellen nicht wissen,
 * FEHLT (statt zu raten); die Störungen (Drucker > 5 min offline, Datenbank, veraltete Sicherung,
 * Bonierungen, Kartenterminal, SEE, Speicher) werden aus den Rohdaten richtig abgeleitet; der
 * Verlauf („seit wann") bleibt über mehrere Meldungen stabil; und — der Datenschutz-Grundsatz —
 * keine IP-Adresse, kein Gerätename mit Adresse, keine Beträge schaffen es in die Meldung.
 */

import { describe, it, expect } from 'vitest'
import { LEITSTAND_MAX_EINTRAEGE, LeitstandPayloadSchema, type LeitstandPayload } from '@kassa/shared'
import {
  DRUCKER_BEOBACHTUNG_MAX_ALTER_MS,
  DRUCKER_OFFLINE_NACH_MS,
  aktualisiereDruckerVerlauf,
  baueHeartbeat,
  bereinige,
  leererVerlauf,
  type RohDaten,
  type RohDrucker,
  type RohKasse,
  type Verlauf,
} from '../src/services/leitstand-heartbeat.payload.js'

const JETZT = new Date('2026-10-06T12:00:00.000Z')
const vorMin = (n: number, bezug: Date = JETZT) => new Date(bezug.getTime() - n * 60_000)
const vorStd = (n: number, bezug: Date = JETZT) => new Date(bezug.getTime() - n * 3_600_000)
const inTagen = (n: number, bezug: Date = JETZT) => new Date(bezug.getTime() + n * 86_400_000)

const M1 = '10000000-0000-0000-0000-000000000001'
const M2 = '10000000-0000-0000-0000-000000000002'

const kasse = (z: Partial<RohKasse> = {}): RohKasse => ({
  mandantId: M1, firmenname: 'Gasthof Mayr', kassenId: 'KASSE-01', bezeichnung: 'Bar',
  letzterBelegAm: vorMin(2),
  seeAusgefallenSeit: null, seeGueltigBis: inTagen(400), foRegistriert: true,
  zvtKonfiguriert: false, zvtVerbindung: null,
  ...z,
})

const drucker = (z: Partial<RohDrucker> = {}): RohDrucker => ({
  mandantId: M1, firmenname: 'Gasthof Mayr', name: 'Bar-Bondrucker', schluessel: '192.168.1.50:9100',
  ok: true, geprueftAm: vorMin(1),
  ...z,
})

/** Vollständige, gesunde Rohdaten (alle Quellen vorhanden) */
const gesund = (z: Partial<RohDaten> = {}): RohDaten => ({
  jetzt: JETZT,
  box: { version: '0.8.54', hostname: 'KASSA-PC', os: 'windows', laufzeitSekunden: 12345.7 },
  db: { ok: true, latenzMs: 4.2 },
  kassen: [kasse()],
  mandantenAnzahl: 1,
  sicherungen: {
    db:  { zustand: 'ok', alterStunden: 3.14, letzteAm: vorStd(3.14), maxStunden: 26 },
    dep: { zustand: 'ok', alterStunden: 3.14, letzteAm: vorStd(3.14), maxStunden: 26 },
    offsite: { aktiv: true, alterStunden: 5, letzteAm: vorStd(5) },
  },
  drucker: [drucker()],
  bonierfehler: null,
  update: { verfuegbareVersion: '0.8.55', updaterLaeuft: true },
  fernwartung: { anbieter: 'teamviewer', id: '123456789' },
  speicher: { ramFreiMb: 1200.4, plattenFreiProzent: 55.04, plattenZustand: 'ok' },
  ...z,
})

const bau = (roh: RohDaten, vorher?: Verlauf) => baueHeartbeat(roh, vorher)
const nurPayload = (roh: RohDaten, vorher?: Verlauf): LeitstandPayload => bau(roh, vorher).payload
const fehlerCodes = (p: LeitstandPayload) => (p.fehler ?? []).map((f) => f.code)

describe('Vertrag', () => {
  it('gesunde Box: vollständige Meldung nach schema 1, ohne Störungen', () => {
    const p = nurPayload(gesund())
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
    expect(p).toEqual({
      schema: 1,
      gesendetAm: '2026-10-06T12:00:00.000Z',
      box: { hostname: 'KASSA-PC', os: 'windows', version: '0.8.54', laufzeitSekunden: 12345 },
      kassen: [{
        kassenId: 'KASSE-01', bezeichnung: 'Bar', firmenname: 'Gasthof Mayr',
        letzterBelegAm: '2026-10-06T11:58:00.000Z',
        signatur: { seeOk: true, finanzOnlineRegistriert: true },
      }],
      db: { ok: true, latenzMs: 4 },
      sicherungen: { dbAlterStunden: 3.1, depAlterStunden: 3.1, offsiteAktiv: true, offsiteAlterStunden: 5 },
      drucker: [{ name: 'Bar-Bondrucker', ok: true, zuletztOkAm: '2026-10-06T11:59:00.000Z' }],
      zahlterminal: { konfiguriert: false },
      update: { verfuegbareVersion: '0.8.55', updaterLaeuft: true },
      fernwartung: { anbieter: 'teamviewer', id: '123456789' },
      speicher: { ramFreiMb: 1200, plattenFreiProzent: 55 },
    })
    expect(p.fehler).toBeUndefined()
  })

  it('Pflicht sind nur schema, gesendetAm und box.version — sonst nichts erfunden', () => {
    const p = nurPayload({
      jetzt: JETZT,
      box: { version: '0.8.54', hostname: null, os: null, laufzeitSekunden: null },
      db: { ok: true, latenzMs: null },
      kassen: null, mandantenAnzahl: null,
      sicherungen: { db: null, dep: null, offsite: null },
      drucker: null, bonierfehler: null,
      update: { verfuegbareVersion: null, updaterLaeuft: null },
      fernwartung: null,
      speicher: { ramFreiMb: null, plattenFreiProzent: null, plattenZustand: null },
    })
    expect(p).toEqual({ schema: 1, gesendetAm: '2026-10-06T12:00:00.000Z', box: { version: '0.8.54' }, db: { ok: true } })
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
  })

  it('fehlende Quellen lassen genau ihre Felder weg', () => {
    const roh = gesund()
    const ohneKassen = nurPayload({ ...roh, kassen: null })
    expect(ohneKassen.kassen).toBeUndefined()
    expect(ohneKassen.zahlterminal).toBeUndefined()      // ohne Kassen ist auch der Terminal-Zustand unbekannt
    expect(ohneKassen.drucker).toBeDefined()

    const ohneSicherung = nurPayload({ ...roh, sicherungen: { db: null, dep: null, offsite: null } })
    expect(ohneSicherung.sicherungen).toBeUndefined()

    const nurDb = nurPayload({ ...roh, sicherungen: { ...roh.sicherungen, dep: null, offsite: null } })
    expect(nurDb.sicherungen).toEqual({ dbAlterStunden: 3.1 })

    expect(nurPayload({ ...roh, drucker: null }).drucker).toBeUndefined()
    expect(nurPayload({ ...roh, fernwartung: null }).fernwartung).toBeUndefined()
    expect(nurPayload({ ...roh, update: { verfuegbareVersion: null, updaterLaeuft: null } }).update).toBeUndefined()
    expect(nurPayload({ ...roh, speicher: { ramFreiMb: null, plattenFreiProzent: null, plattenZustand: null } }).speicher).toBeUndefined()
    expect(nurPayload({ ...roh, box: { ...roh.box, hostname: null, os: null, laufzeitSekunden: null } }).box).toEqual({ version: '0.8.54' })
  })

  it('verändert weder die Rohdaten noch den bisherigen Verlauf', () => {
    const roh = gesund({ drucker: [drucker({ ok: false, geprueftAm: vorMin(1) })], db: { ok: false, latenzMs: null } })
    const vorher = leererVerlauf()
    vorher.stoerungen.set('x', vorMin(10))
    vorher.drucker.set('a', { zuletztOkAm: vorMin(20), offlineSeit: vorMin(9) })
    const rohKopie = structuredClone(roh)
    const verlaufKopie = { drucker: new Map(vorher.drucker), stoerungen: new Map(vorher.stoerungen) }
    const erg = bau(roh, vorher)
    expect(roh).toEqual(rohKopie)
    expect([...vorher.drucker]).toEqual([...verlaufKopie.drucker])
    expect([...vorher.stoerungen]).toEqual([...verlaufKopie.stoerungen])
    expect(erg.verlauf).not.toBe(vorher)
  })
})

describe('Kassen', () => {
  it('mehrere Mandanten/Kassen auf einer Box → kassen[], sortiert nach Firma und Kassen-ID', () => {
    const p = nurPayload(gesund({
      mandantenAnzahl: 2,
      kassen: [
        kasse({ mandantId: M2, firmenname: 'Pension Huber', kassenId: 'HUB-02', bezeichnung: null, letzterBelegAm: null }),
        kasse({ mandantId: M1, firmenname: 'Gasthof Mayr', kassenId: 'KASSE-02', bezeichnung: 'Terrasse' }),
        kasse({ mandantId: M1, firmenname: 'Gasthof Mayr', kassenId: 'KASSE-01' }),
      ],
    }))
    expect(p.kassen?.map((k) => `${k.firmenname}/${k.kassenId}`)).toEqual([
      'Gasthof Mayr/KASSE-01', 'Gasthof Mayr/KASSE-02', 'Pension Huber/HUB-02',
    ])
    const huber = p.kassen!.find((k) => k.kassenId === 'HUB-02')!
    expect(huber.bezeichnung).toBeUndefined()      // keine Bezeichnung → Feld fehlt
    expect(huber.letzterBelegAm).toBeNull()        // noch kein Beleg → null (bekannt, nicht „unbekannt")
  })

  it('letzterBelegAm: Datum → ISO, null → null, nicht ermittelbar → Feld fehlt', () => {
    const p = nurPayload(gesund({
      kassen: [
        kasse({ kassenId: 'A', letzterBelegAm: new Date('2026-10-06T10:15:30.123Z') }),
        kasse({ kassenId: 'B', letzterBelegAm: null }),
        kasse({ kassenId: 'C', letzterBelegAm: undefined }),
      ],
    }))
    const nach = (id: string) => p.kassen!.find((k) => k.kassenId === id)!
    expect(nach('A').letzterBelegAm).toBe('2026-10-06T10:15:30.123Z')
    expect(nach('B').letzterBelegAm).toBeNull()
    expect('letzterBelegAm' in nach('C')).toBe(false)
  })

  it(`höchstens ${LEITSTAND_MAX_EINTRAEGE} Kassen`, () => {
    const viele = Array.from({ length: 60 }, (_, i) => kasse({ kassenId: `K-${String(i).padStart(3, '0')}` }))
    const p = nurPayload(gesund({ kassen: viele }))
    expect(p.kassen).toHaveLength(LEITSTAND_MAX_EINTRAEGE)
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
  })

  it('keine Kassen (frische Installation vor dem Setup) ist bekannt: kassen = []', () => {
    const p = nurPayload(gesund({ kassen: [] }))
    expect(p.kassen).toEqual([])
    expect(p.zahlterminal).toEqual({ konfiguriert: false })
  })

  describe('Signatur (SEE) und FinanzOnline', () => {
    it('in Betrieb: seeOk, keine Störung', () => {
      const p = nurPayload(gesund({ kassen: [kasse({ foRegistriert: false })] }))
      expect(p.kassen![0]!.signatur).toEqual({ seeOk: true, finanzOnlineRegistriert: false })
      expect(fehlerCodes(p)).toEqual([])
    })

    it('ausgefallen: seeOk false + Störung „signatur.ausgefallen" seit Beginn des Ausfalls', () => {
      const seit = vorStd(5)
      const p = nurPayload(gesund({ kassen: [kasse({ seeAusgefallenSeit: seit })] }))
      expect(p.kassen![0]!.signatur?.seeOk).toBe(false)
      expect(p.fehler).toEqual([{ code: 'signatur.ausgefallen', schwere: 'fehler', text: 'Signatureinheit ausgefallen', seit: seit.toISOString() }])
    })

    it('Zertifikat abgelaufen: seeOk false + Störung', () => {
      const ablauf = inTagen(-3)
      const p = nurPayload(gesund({ kassen: [kasse({ seeGueltigBis: ablauf })] }))
      expect(p.kassen![0]!.signatur?.seeOk).toBe(false)
      expect(p.fehler).toEqual([{ code: 'signatur.zertifikat-abgelaufen', schwere: 'fehler', text: 'SEE-Zertifikat abgelaufen', seit: ablauf.toISOString() }])
    })

    it('Zertifikat läuft in 20 Tagen ab: Warnung, seeOk bleibt true', () => {
      const p = nurPayload(gesund({ kassen: [kasse({ seeGueltigBis: new Date('2026-10-26T12:00:00.000Z') })] }))
      expect(p.kassen![0]!.signatur?.seeOk).toBe(true)
      expect(p.fehler).toHaveLength(1)
      expect(p.fehler![0]).toMatchObject({ code: 'signatur.zertifikat-laeuft-ab', schwere: 'warnung' })
      expect(p.fehler![0]!.text).toContain('2026-10-26')
      expect(p.fehler![0]!.seit).toBe('2026-09-26T12:00:00.000Z')
    })

    it('Zertifikat noch 31 Tage gültig: keine Warnung', () => {
      expect(fehlerCodes(nurPayload(gesund({ kassen: [kasse({ seeGueltigBis: inTagen(31) })] })))).toEqual([])
    })

    it('mit mehreren Kassen nennt die Störung die Kasse', () => {
      const p = nurPayload(gesund({ kassen: [kasse({ kassenId: 'A' }), kasse({ kassenId: 'B', seeAusgefallenSeit: vorMin(30) })] }))
      expect(p.fehler![0]!.text).toBe('Signatureinheit ausgefallen (Kasse B)')
    })
  })
})

describe('Datenbank', () => {
  it('nicht erreichbar: db.ok false, Störung „db.nicht-erreichbar", alles andere aus der DB fehlt', () => {
    const p = nurPayload(gesund({ db: { ok: false, latenzMs: null }, kassen: null, mandantenAnzahl: null,
      sicherungen: { db: null, dep: null, offsite: null }, drucker: null }))
    expect(p.db).toEqual({ ok: false })
    expect(p.kassen).toBeUndefined()
    expect(p.sicherungen).toBeUndefined()
    expect(p.fehler).toEqual([{ code: 'db.nicht-erreichbar', schwere: 'fehler', text: 'Datenbank nicht erreichbar', seit: JETZT.toISOString() }])
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
  })

  it('„seit" bleibt über mehrere Meldungen derselbe Zeitpunkt (erste Beobachtung), danach verschwindet die Störung', () => {
    const kaputt = (jetzt: Date) => gesund({ jetzt, db: { ok: false, latenzMs: null }, kassen: null, drucker: null,
      sicherungen: { db: null, dep: null, offsite: null } })
    const erste = bau(kaputt(JETZT))
    const t2 = new Date(JETZT.getTime() + 60_000)
    const zweite = bau(kaputt(t2), erste.verlauf)
    expect(erste.payload.fehler![0]!.seit).toBe(JETZT.toISOString())
    expect(zweite.payload.fehler![0]!.seit).toBe(JETZT.toISOString())

    const t3 = new Date(JETZT.getTime() + 120_000)
    const dritte = bau(gesund({ jetzt: t3 }), zweite.verlauf)
    expect(dritte.payload.fehler).toBeUndefined()
    expect(dritte.verlauf.stoerungen.size).toBe(0)

    // erneute Störung: neuer Beginn
    const t4 = new Date(JETZT.getTime() + 180_000)
    const vierte = bau(kaputt(t4), dritte.verlauf)
    expect(vierte.payload.fehler![0]!.seit).toBe(t4.toISOString())
  })

  it('Latenz nur bei erreichbarer Datenbank, gerundet', () => {
    expect(nurPayload(gesund({ db: { ok: true, latenzMs: 7.6 } })).db).toEqual({ ok: true, latenzMs: 8 })
    expect(nurPayload(gesund({ db: { ok: true, latenzMs: null } })).db).toEqual({ ok: true })
  })
})

describe('Drucker', () => {
  it('Verlauf: erreichbar → zuletztOkAm = Zeitpunkt der Prüfung', () => {
    const p = nurPayload(gesund({ drucker: [drucker({ geprueftAm: vorMin(2) })] }))
    expect(p.drucker).toEqual([{ name: 'Bar-Bondrucker', ok: true, zuletztOkAm: vorMin(2).toISOString() }])
  })

  it('weniger als 5 Minuten offline: ok false, aber noch keine Störung', () => {
    const t0 = JETZT
    const e1 = bau(gesund({ jetzt: t0, drucker: [drucker({ ok: true, geprueftAm: vorMin(1, t0) })] }))
    const t1 = new Date(t0.getTime() + 60_000)
    const e2 = bau(gesund({ jetzt: t1, drucker: [drucker({ ok: false, geprueftAm: vorMin(0.5, t1) })] }), e1.verlauf)
    expect(e2.payload.drucker).toEqual([{ name: 'Bar-Bondrucker', ok: false, zuletztOkAm: vorMin(1, t0).toISOString() }])
    expect(e2.payload.fehler).toBeUndefined()
  })

  it(`ab ${DRUCKER_OFFLINE_NACH_MS / 60_000} Minuten offline: „drucker.offline" seit der ersten fehlgeschlagenen Prüfung — in jeder Meldung dieselbe Zeit`, () => {
    let verlauf: Verlauf = leererVerlauf()
    const erstesOffline = new Date('2026-10-06T12:00:30.000Z')
    let letzte: LeitstandPayload | null = null
    for (let minute = 0; minute <= 6; minute++) {
      const jetzt = new Date(JETZT.getTime() + minute * 60_000)
      const geprueft = minute === 0 ? erstesOffline : new Date(jetzt.getTime() - 20_000)
      const erg = bau(gesund({ jetzt, drucker: [drucker({ ok: false, geprueftAm: geprueft })] }), verlauf)
      verlauf = erg.verlauf
      letzte = erg.payload
      if (minute < 5) expect(erg.payload.fehler, `Minute ${minute}`).toBeUndefined()
    }
    // Minute 6: seit 12:00:30 offline = 5:30 min bis 12:06:00
    expect(letzte!.fehler).toEqual([{
      code: 'drucker.offline', schwere: 'warnung', text: 'Bar-Bondrucker nicht erreichbar', seit: erstesOffline.toISOString(),
    }])
    expect(letzte!.drucker![0]).toEqual({ name: 'Bar-Bondrucker', ok: false, zuletztOkAm: null })
  })

  it('erreicht wieder: Störung weg, zuletztOkAm neu', () => {
    let verlauf: Verlauf = leererVerlauf()
    verlauf = bau(gesund({ jetzt: JETZT, drucker: [drucker({ ok: false, geprueftAm: vorMin(10) })] }), verlauf).verlauf
    const t1 = new Date(JETZT.getTime() + 60_000)
    const aus = bau(gesund({ jetzt: t1, drucker: [drucker({ ok: false, geprueftAm: vorMin(0.2, t1) })] }), verlauf)
    expect(fehlerCodes(aus.payload)).toEqual(['drucker.offline'])
    const t2 = new Date(JETZT.getTime() + 120_000)
    const wieder = bau(gesund({ jetzt: t2, drucker: [drucker({ ok: true, geprueftAm: vorMin(0.2, t2) })] }), aus.verlauf)
    expect(wieder.payload.fehler).toBeUndefined()
    expect(wieder.payload.drucker![0]).toEqual({ name: 'Bar-Bondrucker', ok: true, zuletztOkAm: vorMin(0.2, t2).toISOString() })
  })

  it('zuletztOkAm bleibt während des Ausfalls erhalten', () => {
    const t0 = new Date('2026-10-06T11:00:00.000Z')
    const e1 = bau(gesund({ jetzt: t0, drucker: [drucker({ ok: true, geprueftAm: vorMin(0.5, t0) })] }))
    const t1 = new Date('2026-10-06T11:30:00.000Z')
    const e2 = bau(gesund({ jetzt: t1, drucker: [drucker({ ok: false, geprueftAm: vorMin(0.5, t1) })] }), e1.verlauf)
    expect(e2.payload.drucker![0]!.zuletztOkAm).toBe(vorMin(0.5, t0).toISOString())
  })

  it(`zu alte Beobachtung (> ${DRUCKER_BEOBACHTUNG_MAX_ALTER_MS / 60_000} min, z. B. Keep-Alive steht): Drucker unbekannt, nicht „offline"`, () => {
    const p = nurPayload(gesund({ drucker: [drucker({ ok: false, geprueftAm: vorMin(30) })] }))
    expect(p.drucker).toBeUndefined()
    expect(p.fehler).toBeUndefined()
  })

  it('die Adresse des Druckers (ip:port) taucht in der Meldung nirgends auf', () => {
    const p = nurPayload(gesund({ drucker: [drucker({ schluessel: '10.20.30.40:9100', ok: false, geprueftAm: vorMin(2) })] }))
    const text = JSON.stringify(p)
    expect(text).not.toContain('10.20.30.40')
    expect(text).not.toContain('9100')
  })

  it('zwei Drucker mit gleichem Namen aus verschiedenen Mandanten: bei mehreren Mandanten mit Firma unterscheidbar', () => {
    const roh = gesund({
      mandantenAnzahl: 2,
      drucker: [
        drucker({ mandantId: M1, firmenname: 'Gasthof Mayr', name: 'Bon', schluessel: '1.1.1.1:9100' }),
        drucker({ mandantId: M2, firmenname: 'Pension Huber', name: 'Bon', schluessel: '1.1.1.2:9100' }),
      ],
    })
    expect(nurPayload(roh).drucker!.map((d) => d.name)).toEqual(['Bon (Gasthof Mayr)', 'Bon (Pension Huber)'])
    // mit nur einem Mandanten bleibt der Name, wie er in der Kassa steht
    expect(nurPayload({ ...roh, mandantenAnzahl: 1 }).drucker!.map((d) => d.name)).toEqual(['Bon', 'Bon'])
  })

  it('ein Druckername, der selbst eine IP-Adresse ist, wird nicht weitergegeben', () => {
    const p = nurPayload(gesund({ drucker: [drucker({ name: 'Drucker 192.168.0.77 (Küche)' })] }))
    expect(p.drucker![0]!.name).toBe('Drucker … (Küche)')
    const nurIp = nurPayload(gesund({ drucker: [drucker({ name: '192.168.0.77' })] }))
    expect(nurIp.drucker![0]!.name).toBe('Drucker')     // nichts Lesbares übrig → Ersatzname
  })

  it('aktualisiereDruckerVerlauf: Drucker, die nicht mehr beobachtet werden, fallen heraus', () => {
    const v1 = aktualisiereDruckerVerlauf(new Map(), [drucker({ schluessel: 'a:1' }), drucker({ schluessel: 'b:1' })], JETZT)
    expect([...v1.keys()].sort()).toEqual([`${M1}|a:1`, `${M1}|b:1`])
    const v2 = aktualisiereDruckerVerlauf(v1, [drucker({ schluessel: 'a:1' })], JETZT)
    expect([...v2.keys()]).toEqual([`${M1}|a:1`])
  })
})

describe('Sicherungen', () => {
  it('veraltete DB-Sicherung: Störung „sicherung.veraltet", seit = letzte Sicherung + Grenze (stabil)', () => {
    const letzte = vorStd(40)
    const p = nurPayload(gesund({ sicherungen: {
      db: { zustand: 'veraltet', alterStunden: 40, letzteAm: letzte, maxStunden: 26 },
      dep: { zustand: 'ok', alterStunden: 3, letzteAm: vorStd(3), maxStunden: 26 },
      offsite: null,
    } }))
    expect(p.sicherungen).toEqual({ dbAlterStunden: 40, depAlterStunden: 3 })
    expect(p.fehler).toEqual([{
      code: 'sicherung.veraltet', schwere: 'fehler', text: 'DB-Sicherung ist veraltet',
      seit: new Date(letzte.getTime() + 26 * 3_600_000).toISOString(),
    }])
  })

  it('DB und DEP veraltet: zwei Einträge mit demselben Code, unterscheidbar am Text', () => {
    const veraltet = (std: number) => ({ zustand: 'veraltet' as const, alterStunden: std, letzteAm: vorStd(std), maxStunden: 26 })
    const p = nurPayload(gesund({ sicherungen: { db: veraltet(30), dep: veraltet(50), offsite: null } }))
    expect(p.fehler!.map((f) => f.text).sort()).toEqual(['DB-Sicherung ist veraltet', 'DEP-Archiv ist veraltet'])
    expect(new Set(p.fehler!.map((f) => f.code))).toEqual(new Set(['sicherung.veraltet']))
  })

  it('der Text einer Störung ändert sich nicht von Meldung zu Meldung (kein Stundenzähler im Text)', () => {
    const roh = (alter: number) => gesund({ sicherungen: {
      db: { zustand: 'veraltet', alterStunden: alter, letzteAm: vorStd(alter), maxStunden: 26 }, dep: null, offsite: null } })
    const a = nurPayload(roh(30)).fehler![0]!
    const b = nurPayload(roh(31)).fehler![0]!
    expect(b.text).toBe(a.text)
  })

  it('noch keine Sicherung („fehlt", z. B. frische Installation): keine Störung, Alter fehlt', () => {
    const p = nurPayload(gesund({ sicherungen: {
      db: { zustand: 'fehlt', alterStunden: null, letzteAm: null, maxStunden: 26 },
      dep: { zustand: 'fehlt', alterStunden: null, letzteAm: null, maxStunden: 26 },
      offsite: null,
    } }))
    expect(p.sicherungen).toBeUndefined()
    expect(p.fehler).toBeUndefined()
  })

  it('Off-Site: aktiv und frisch → ok; älter als 26 h → Warnung; bewusst aus → offsiteAktiv false ohne Störung', () => {
    const mit = (offsite: RohDaten['sicherungen']['offsite']) => nurPayload(gesund({ sicherungen: { db: null, dep: null, offsite } }))
    expect(mit({ aktiv: true, alterStunden: 5, letzteAm: vorStd(5) })).toMatchObject({ sicherungen: { offsiteAktiv: true, offsiteAlterStunden: 5 } })
    expect(mit({ aktiv: true, alterStunden: 5, letzteAm: vorStd(5) }).fehler).toBeUndefined()

    const alt = mit({ aktiv: true, alterStunden: 30, letzteAm: vorStd(30) })
    expect(alt.fehler).toEqual([{
      code: 'sicherung.veraltet', schwere: 'warnung', text: 'Off-Site-Sicherung ist veraltet',
      seit: new Date(vorStd(30).getTime() + 26 * 3_600_000).toISOString(),
    }])

    const aus = mit({ aktiv: false, alterStunden: null, letzteAm: null })
    expect(aus.sicherungen).toEqual({ offsiteAktiv: false })
    expect(aus.fehler).toBeUndefined()
  })
})

describe('Bonierung', () => {
  it('Zähler-Text im Singular und Plural, Beginn = ältester Fehlschlag', () => {
    const eine = nurPayload(gesund({ bonierfehler: { anzahl: 1, seit: vorMin(4), nurBackup: false } }))
    expect(eine.fehler).toEqual([{ code: 'bonierung.fehlgeschlagen', schwere: 'fehler',
      text: '1 Bonierung in den letzten 15 Minuten fehlgeschlagen', seit: vorMin(4).toISOString() }])
    const drei = nurPayload(gesund({ bonierfehler: { anzahl: 3, seit: vorMin(12), nurBackup: false } }))
    expect(drei.fehler![0]!.text).toBe('3 Bonierungen in den letzten 15 Minuten fehlgeschlagen')
  })

  it('nur Zweitdrucker betroffen: Warnung statt Fehler', () => {
    const p = nurPayload(gesund({ bonierfehler: { anzahl: 2, seit: vorMin(3), nurBackup: true } }))
    expect(p.fehler![0]!.schwere).toBe('warnung')
  })

  it('keine Fehlschläge: keine Störung', () => {
    expect(nurPayload(gesund({ bonierfehler: null })).fehler).toBeUndefined()
    expect(nurPayload(gesund({ bonierfehler: { anzahl: 0, seit: vorMin(1), nurBackup: false } })).fehler).toBeUndefined()
  })
})

describe('Zahlterminal', () => {
  const mitTerminal = (z: Partial<RohKasse> = {}) => kasse({ zvtKonfiguriert: true, ...z })

  it('nicht eingerichtet: konfiguriert false, sonst nichts', () => {
    expect(nurPayload(gesund()).zahlterminal).toEqual({ konfiguriert: false })
  })

  it('eingerichtet, noch nie benutzt: konfiguriert true, „erreichbar" unbekannt → fehlt', () => {
    const p = nurPayload(gesund({ kassen: [mitTerminal()] }))
    expect(p.zahlterminal).toEqual({ konfiguriert: true })
    expect(p.fehler).toBeUndefined()
  })

  it('letzter Versuch ging durch: erreichbar true', () => {
    const p = nurPayload(gesund({ kassen: [mitTerminal({ zvtVerbindung: { ok: true, am: vorMin(30) } })] }))
    expect(p.zahlterminal).toEqual({ konfiguriert: true, erreichbar: true })
  })

  it('letzter Versuch scheiterte: erreichbar false + Störung seit diesem Versuch', () => {
    const am = vorMin(10)
    const p = nurPayload(gesund({ kassen: [mitTerminal({ zvtVerbindung: { ok: false, am } })] }))
    expect(p.zahlterminal).toEqual({ konfiguriert: true, erreichbar: false })
    expect(p.fehler).toEqual([{ code: 'zahlterminal.nicht-erreichbar', schwere: 'warnung', text: 'Zahlterminal nicht erreichbar', seit: am.toISOString() }])
  })

  it('älter als 24 Stunden sagt nichts mehr über den Zustand: erreichbar fehlt, keine Störung', () => {
    const p = nurPayload(gesund({ kassen: [mitTerminal({ zvtVerbindung: { ok: false, am: vorStd(25) } })] }))
    expect(p.zahlterminal).toEqual({ konfiguriert: true })
    expect(p.fehler).toBeUndefined()
  })

  it('zwei Kassen: ein Terminal geht, eines nicht → false, Störung nennt die Kasse', () => {
    const p = nurPayload(gesund({ kassen: [
      mitTerminal({ kassenId: 'A', zvtVerbindung: { ok: true, am: vorMin(5) } }),
      mitTerminal({ kassenId: 'B', zvtVerbindung: { ok: false, am: vorMin(4) } }),
    ] }))
    expect(p.zahlterminal).toEqual({ konfiguriert: true, erreichbar: false })
    expect(p.fehler![0]!.text).toBe('Zahlterminal nicht erreichbar (Kasse B)')
  })
})

describe('Update, Fernwartung, Speicher', () => {
  it('verfügbareVersion nur, wenn sie NEUER ist als die laufende', () => {
    const mit = (v: string | null) => nurPayload(gesund({ update: { verfuegbareVersion: v, updaterLaeuft: false } })).update
    expect(mit('0.8.55')).toEqual({ verfuegbareVersion: '0.8.55', updaterLaeuft: false })
    expect(mit('0.8.54')).toEqual({ updaterLaeuft: false })
    expect(mit('0.8.10')).toEqual({ updaterLaeuft: false })
    expect(mit('0.9.0')).toEqual({ verfuegbareVersion: '0.9.0', updaterLaeuft: false })
    expect(mit(null)).toEqual({ updaterLaeuft: false })
  })

  it('Fernwartung nur mit gültiger ID (Ziffern)', () => {
    expect(nurPayload(gesund({ fernwartung: { anbieter: 'teamviewer', id: '1234567890' } })).fernwartung).toEqual({ anbieter: 'teamviewer', id: '1234567890' })
    expect(nurPayload(gesund({ fernwartung: { anbieter: 'teamviewer', id: 'abc123456' } })).fernwartung).toBeUndefined()
  })

  it('Speicher: knapp → Warnung, kritisch → Fehler, ok → keine Störung; Werte gerundet', () => {
    const mit = (prozent: number, zustand: 'ok' | 'knapp' | 'kritisch') =>
      nurPayload(gesund({ speicher: { ramFreiMb: 800.6, plattenFreiProzent: prozent, plattenZustand: zustand } }))
    expect(mit(8.46, 'knapp').speicher).toEqual({ ramFreiMb: 801, plattenFreiProzent: 8.5 })
    expect(mit(8.46, 'knapp').fehler).toEqual([{ code: 'speicher.knapp', schwere: 'warnung', text: 'Freier Speicherplatz wird knapp', seit: JETZT.toISOString() }])
    expect(mit(3, 'kritisch').fehler).toEqual([{ code: 'speicher.kritisch', schwere: 'fehler', text: 'Freier Speicherplatz ist kritisch knapp', seit: JETZT.toISOString() }])
    expect(mit(50, 'ok').fehler).toBeUndefined()
  })

  it('Platte nicht sicher ermittelbar (null): weder Wert noch Störung — nur der Arbeitsspeicher bleibt', () => {
    const p = nurPayload(gesund({ speicher: { ramFreiMb: 900, plattenFreiProzent: null, plattenZustand: null } }))
    expect(p.speicher).toEqual({ ramFreiMb: 900 })
    expect(p.fehler).toBeUndefined()
  })
})

describe('Störungen insgesamt', () => {
  it('nach Schwere sortiert (Fehler vor Warnung), dann nach Code', () => {
    const p = nurPayload(gesund({
      drucker: [drucker({ ok: false, geprueftAm: vorMin(1) })],
      bonierfehler: { anzahl: 2, seit: vorMin(3), nurBackup: false },
      db: { ok: false, latenzMs: null },
      speicher: { ramFreiMb: 1, plattenFreiProzent: 8, plattenZustand: 'knapp' },
    }), aktualisiereAlsOffline())
    expect(p.fehler!.map((f) => `${f.schwere}:${f.code}`)).toEqual([
      'fehler:bonierung.fehlgeschlagen', 'fehler:db.nicht-erreichbar', 'warnung:drucker.offline', 'warnung:speicher.knapp',
    ])
  })

  it(`höchstens ${LEITSTAND_MAX_EINTRAEGE} Einträge — die schwersten bleiben`, () => {
    const viele = Array.from({ length: 70 }, (_, i) => drucker({ name: `Drucker ${i}`, schluessel: `h${i}:9100`, ok: false, geprueftAm: vorMin(1) }))
    const p = nurPayload(gesund({ drucker: viele, bonierfehler: { anzahl: 1, seit: vorMin(2), nurBackup: false } }), aktualisiereAlsOffline(viele))
    expect(p.fehler).toHaveLength(LEITSTAND_MAX_EINTRAEGE)
    expect(p.fehler![0]!.code).toBe('bonierung.fehlgeschlagen')
    expect(p.drucker).toHaveLength(LEITSTAND_MAX_EINTRAEGE)
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
  })

  /** Verlauf, in dem die Drucker schon vor 10 Minuten ausgefallen sind */
  function aktualisiereAlsOffline(liste: RohDrucker[] = [drucker({ ok: false, geprueftAm: vorMin(1) })]): Verlauf {
    const v = leererVerlauf()
    for (const d of liste) v.drucker.set(`${d.mandantId}|${d.schluessel}`, { zuletztOkAm: null, offlineSeit: vorMin(10) })
    return v
  }
})

describe('bereinige (Texte, die Menschen vergeben haben)', () => {
  it.each([
    ['Bar 192.168.1.50', 'Bar …'],
    ['10.0.0.1 Drucker', '… Drucker'],
    ['Küche (fe80::1)', 'Küche (…)'],
    ['2001:db8:85a3:0:0:8a2e:370:7334 Bon', '… Bon'],
    ['Bon ::1', 'Bon …'],
    ['Drucker aa:bb:cc:dd:ee:ff', 'Drucker …'],
    ['Zeile1\nZeile2\t\u0007x', 'Zeile1 Zeile2 x'],
    ['  viele   Leerzeichen  ', 'viele Leerzeichen'],
    ['Café Müller – Größe', 'Café Müller – Größe'],
    ['Bar 12:30:45 Uhr', 'Bar 12:30:45 Uhr'],               // Uhrzeit ist keine IPv6-Adresse
    ['Version 1.2.3', 'Version 1.2.3'],                      // dreiteilig ist keine IPv4
  ])('%j → %j', (roh, erwartet) => {
    expect(bereinige(roh)).toBe(erwartet)
  })

  it('nichts Lesbares übrig → undefined; null/undefined → undefined', () => {
    for (const x of ['', '   ', '192.168.0.1', '…', '\n\t', null, undefined]) expect(bereinige(x as string | null | undefined)).toBeUndefined()
  })

  it('kürzt auf die Obergrenze (mit „…") und gibt nie mehr als 200 Zeichen aus', () => {
    const lang = bereinige('x'.repeat(500))!
    expect(lang).toHaveLength(200)
    expect(lang.endsWith('…')).toBe(true)
    expect(bereinige('abcdefghij', 5)).toBe('abcd…')
  })

  it('entfernt unsichtbare Formatzeichen (Zero-Width, Bidi)', () => {
    expect(bereinige('Bar​‮Bon')).toBe('Bar Bon')
  })
})

describe('Datenschutz: nichts Verbotenes in der Meldung', () => {
  const IPV4  = /\b(?:\d{1,3}\.){3}\d{1,3}\b/
  const IPV6  = /(?:[0-9a-f]{0,4}:){2,}[0-9a-f]{0,4}(?<![0-9]:[0-9]{2})(?!\d)/i
  const MAC   = /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/i
  const MAIL  = /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i
  const BETRAG = /(?:€|\bEUR\b)\s?\d|\d[.,]\d{2}\s?(?:€|\bEUR\b)/i

  /** Rohdaten, in denen Menschen überall Unsinn eingetragen haben, was nicht hinausgehen darf */
  const boese = (): RohDaten => gesund({
    box: { version: '0.8.54', hostname: 'KASSA-PC 192.168.1.5', os: 'windows', laufzeitSekunden: 5 },
    kassen: [kasse({ firmenname: 'Gasthof 10.0.0.9', bezeichnung: 'Bar aa:bb:cc:dd:ee:ff', kassenId: 'K-1' })],
    drucker: [drucker({ name: 'Bon 172.16.0.4:9100', ok: false, geprueftAm: vorMin(1) }), drucker({ name: 'Küche fe80::1ff:fe23:4567:890a', schluessel: '172.16.0.5:9100' })],
  })

  it('IPv4-, IPv6- und MAC-Adressen, E-Mail-Adressen und Beträge kommen in keinem Feld vor', () => {
    const verlauf = leererVerlauf()
    verlauf.drucker.set(`${M1}|192.168.1.50:9100`, { zuletztOkAm: null, offlineSeit: vorMin(10) })
    const text = JSON.stringify(nurPayload(boese(), verlauf))
    expect(text).not.toMatch(IPV4)
    expect(text).not.toMatch(IPV6)
    expect(text).not.toMatch(MAC)
    expect(text).not.toMatch(MAIL)
    expect(text).not.toMatch(BETRAG)
  })

  it('auch die Meldung der gesunden Box ist sauber (Probe der Prüfmuster selbst)', () => {
    const text = JSON.stringify(nurPayload(gesund()))
    for (const muster of [IPV4, IPV6, MAC, MAIL, BETRAG]) expect(text).not.toMatch(muster)
    // …und die Muster erkennen tatsächlich, wonach sie suchen
    expect('10.0.0.1').toMatch(IPV4)
    expect('fe80::1').toMatch(IPV6)
    expect('aa:bb:cc:dd:ee:ff').toMatch(MAC)
    expect('a@b.at').toMatch(MAIL)
    expect('12,50 €').toMatch(BETRAG)
  })

  it('die Meldung enthält nur Felder der Allowlist (Schema .strict), auch wenn die Rohdaten Zusatzfelder tragen', () => {
    const roh = gesund() as RohDaten & Record<string, unknown>
    roh['umsatzCent'] = 7351842
    ;(roh.kassen![0] as unknown as Record<string, unknown>)['umsatzHeute'] = 6173
    ;(roh.drucker![0] as unknown as Record<string, unknown>)['ip'] = '192.168.1.50'
    const p = nurPayload(roh)
    expect(LeitstandPayloadSchema.safeParse(p).success).toBe(true)
    const text = JSON.stringify(p)
    expect(text).not.toContain('7351842')
    expect(text).not.toContain('6173')
    expect(text).not.toContain('umsatz')
    expect(text).not.toContain('192.168')
  })
})
