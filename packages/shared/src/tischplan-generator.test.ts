import { describe, it, expect } from 'vitest'
import {
  erzeugeTischplan,
  nummeriereTische,
  pruefeAssistentOptionen,
  pruefeTischnummern,
  TISCHPLAN_ASSISTENT_STANDARD,
  type TischplanAssistentOptionen,
} from './tischplan-generator.js'
import { TischplanUebernahmeSchema } from './schemas/tischplan.js'

const opt = (o: Partial<TischplanAssistentOptionen> = {}): TischplanAssistentOptionen =>
  ({ ...TISCHPLAN_ASSISTENT_STANDARD, ...o })

const nummern = (o: TischplanAssistentOptionen) => nummeriereTische(o).map((t) => t.nummer)

describe('nummeriereTische', () => {
  it('Saal-Skizze: 7/8/7 Tafeln à 3, horizontal mit Zehnersprung ab 11', () => {
    const n = nummern(opt())
    expect(n).toHaveLength(66)
    expect(n.slice(0, 7)).toEqual(['11', '12', '13', '14', '15', '16', '17'])
    expect(n.slice(7, 14)).toEqual(['21', '22', '23', '24', '25', '26', '27'])
    expect(n.slice(14, 21)).toEqual(['31', '32', '33', '34', '35', '36', '37'])
    expect(n.slice(21, 29)).toEqual(['41', '42', '43', '44', '45', '46', '47', '48'])
    expect(n.slice(37, 45)).toEqual(['61', '62', '63', '64', '65', '66', '67', '68'])
    expect(n.slice(45, 52)).toEqual(['71', '72', '73', '74', '75', '76', '77'])
    expect(n.at(-1)).toBe('97')
  })

  it('horizontal ohne Zehnersprung zählt durch', () => {
    const n = nummern(opt({ reihen: [{ tafeln: 3, tischeProTafel: 2 }], startnummer: 1, zehnerSprung: false }))
    expect(n).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('vertikal: entlang der Tafel, Zehnersprung je Tafel', () => {
    const o = opt({ reihen: [{ tafeln: 2, tischeProTafel: 3 }], startnummer: 1, nummerierung: 'vertikal' })
    expect(nummern({ ...o, zehnerSprung: false })).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(nummern({ ...o, zehnerSprung: true })).toEqual(['1', '2', '3', '11', '12', '13'])
  })

  it('Zeile mit mehr als 10 Tischen springt zum übernächsten Zehner', () => {
    const n = nummern(opt({ reihen: [{ tafeln: 12, tischeProTafel: 2 }], startnummer: 11 }))
    expect(n[11]).toBe('22')
    expect(n[12]).toBe('31')
  })

  it('Startnummer 10 → Zehner auf 0 (10 … / 20 …)', () => {
    const n = nummern(opt({ reihen: [{ tafeln: 3, tischeProTafel: 2 }], startnummer: 10 }))
    expect(n).toEqual(['10', '11', '12', '20', '21', '22'])
  })

  it('Präfix wird vorangestellt', () => {
    const n = nummern(opt({ reihen: [{ tafeln: 2, tischeProTafel: 1 }], startnummer: 1, praefix: 'T' }))
    expect(n).toEqual(['T1', 'T2'])
  })

  it('waagrechte Tafeln: Tafel für Tafel, horizontal springt je Reihe', () => {
    const o = opt({
      reihen: [{ tafeln: 2, tischeProTafel: 2 }, { tafeln: 1, tischeProTafel: 2 }],
      startnummer: 1, tafelAusrichtung: 'waagrecht',
    })
    expect(nummern(o)).toEqual(['1', '2', '3', '4', '11', '12'])
  })
})

describe('erzeugeTischplan', () => {
  it('Saal-Skizze: 66 gleich große Tische + Bühne oben + Bar unten, alles im Schema', () => {
    const plan = erzeugeTischplan(opt())
    const tische = plan.elemente.filter((e) => e.art === 'tisch')
    expect(tische).toHaveLength(66)
    expect(plan.warnung).toBeNull()
    expect(new Set(tische.map((t) => `${t.breite}x${t.hoehe}`)).size).toBe(1)

    const buehne = plan.elemente.find((e) => e.art === 'buehne')!
    const bar    = plan.elemente.find((e) => e.art === 'bar')!
    expect(buehne.y).toBeLessThan(Math.min(...tische.map((t) => t.y)))
    expect(bar.y).toBeGreaterThan(Math.max(...tische.map((t) => t.y + t.hoehe)))
    expect(buehne.farbe).not.toBe(tische[0]!.farbe)
    expect(bar.farbe).not.toBe(tische[0]!.farbe)

    // Alles innerhalb der Fläche
    for (const e of plan.elemente) {
      expect(e.x).toBeGreaterThanOrEqual(0)
      expect(e.y).toBeGreaterThanOrEqual(0)
      expect(e.x + e.breite).toBeLessThanOrEqual(100.01)
      expect(e.y + e.hoehe).toBeLessThanOrEqual(100.01)
    }

    // Übernahme-Schema akzeptiert den Plan
    const parsed = TischplanUebernahmeSchema.safeParse({
      kasseId: '00000000-0000-4000-8000-000000000001', name: 'Saal', elemente: plan.elemente,
    })
    expect(parsed.success).toBe(true)
  })

  it('Tafel = drei übereinander anliegende Tische derselben Spalte', () => {
    const plan = erzeugeTischplan(opt())
    const [t11, t21, t31] = ['11', '21', '31'].map((n) => plan.elemente.find((e) => e.bezeichnung === n)!)
    expect(t11!.x).toBe(t21!.x)
    expect(t21!.x).toBe(t31!.x)
    expect(t21!.y).toBeCloseTo(t11!.y + t11!.hoehe, 1)
  })

  it('manuelle Nummern überschreiben den Vorschlag', () => {
    const plan = erzeugeTischplan(opt(), { '0-0-0': 'VIP 1' })
    expect(plan.elemente.find((e) => e.schluessel === '0-0-0')!.bezeichnung).toBe('VIP 1')
  })

  it('ohne Bühne/Bar nur Tische', () => {
    const plan = erzeugeTischplan(opt({ buehne: 'keine', bar: 'keine' }))
    expect(plan.elemente.every((e) => e.art === 'tisch')).toBe(true)
  })

  it('Bühne und Bar auf derselben Seite liegen nebeneinander', () => {
    const plan = erzeugeTischplan(opt({ buehne: 'oben', bar: 'oben' }))
    const b = plan.elemente.find((e) => e.art === 'buehne')!
    const r = plan.elemente.find((e) => e.art === 'bar')!
    expect(b.y).toBe(r.y)
    expect(b.x + b.breite).toBeLessThan(r.x)
  })

  it('zu viele Tische → Warnung', () => {
    const plan = erzeugeTischplan(opt({ reihen: Array.from({ length: 10 }, () => ({ tafeln: 1, tischeProTafel: 12 })) }))
    expect(plan.warnung).not.toBeNull()
  })
})

describe('pruefeAssistentOptionen / pruefeTischnummern', () => {
  it('Grenzen', () => {
    expect(pruefeAssistentOptionen(opt())).toBeNull()
    expect(pruefeAssistentOptionen(opt({ reihen: [] }))).toMatch(/Reihe/)
    expect(pruefeAssistentOptionen(opt({ reihen: [{ tafeln: 0, tischeProTafel: 3 }] }))).toMatch(/Tafeln/)
    expect(pruefeAssistentOptionen(opt({ startnummer: -1 }))).toMatch(/Startnummer/)
  })

  it('findet leere und doppelte Nummern (ohne Groß/Klein)', () => {
    const r = pruefeTischnummern([
      { bezeichnung: 'A1', art: 'tisch', schluessel: 'x' },
      { bezeichnung: 'a1', art: 'tisch', schluessel: 'y' },
      { bezeichnung: ' ',  art: 'tisch', schluessel: 'z' },
      { bezeichnung: 'Bar', art: 'bar' },
    ])
    expect(r.leer).toEqual(['z'])
    expect([...r.doppelt]).toEqual(['a1'])
  })

  it('Übernahme-Schema lehnt doppelte Tischnummern ab', () => {
    const el = { bezeichnung: '1', x: 1, y: 1, breite: 5, hoehe: 5 }
    const r = TischplanUebernahmeSchema.safeParse({
      kasseId: '00000000-0000-4000-8000-000000000001', name: 'Saal', elemente: [el, el],
    })
    expect(r.success).toBe(false)
  })
})

describe('erzeugeNummernRaster', () => {
  it('66 Nummern als Raster, alle in der Fläche und schema-gültig', async () => {
    const { erzeugeNummernRaster } = await import('./tischplan-generator.js')
    const nr = nummeriereTische(opt()).map((t) => t.nummer)
    const el = erzeugeNummernRaster(nr, 4)
    expect(el.map((e) => e.bezeichnung)).toEqual(nr)
    for (const e of el) {
      expect(e.x + e.breite).toBeLessThanOrEqual(100)
      expect(e.y + e.hoehe).toBeLessThanOrEqual(100)
      expect(e.plaetze).toBe(4)
    }
    expect(TischplanUebernahmeSchema.safeParse({
      kasseId: '00000000-0000-4000-8000-000000000001', name: 'Saal', elemente: el,
    }).success).toBe(true)
  })
})

describe('Reihenfolge der Elemente', () => {
  it('Zonen zuerst, dann Tische in Nummern-Reihenfolge', () => {
    const el = erzeugeTischplan(opt()).elemente
    expect(el.slice(0, 2).map((e) => e.art)).toEqual(['buehne', 'bar'])
    expect(el.slice(2, 10).map((e) => e.bezeichnung)).toEqual(['11', '12', '13', '14', '15', '16', '17', '21'])
  })
})

describe('automatische Tischgröße', () => {
  const tisch = (o: Partial<TischplanAssistentOptionen>) =>
    erzeugeTischplan(opt(o)).elemente.find((e) => e.art === 'tisch')!
  // Seitenverhältnis in Flächen-Einheiten (Fläche 4:3)
  const sv = (t: { breite: number; hoehe: number }) => (t.hoehe * 3) / (t.breite * 4)

  it('weniger Tische → größere Tische', () => {
    const gross = tisch({ reihen: [{ tafeln: 4, tischeProTafel: 2 }] })
    const klein = tisch({})
    expect(gross.breite).toBeGreaterThan(klein.breite)
    expect(gross.hoehe).toBeGreaterThan(klein.hoehe)
  })

  it('Seitenverhältnis bleibt in vernünftigen Grenzen', () => {
    for (const o of [
      {}, { buehne: 'keine' as const, bar: 'keine' as const },
      { reihen: [{ tafeln: 20, tischeProTafel: 1 }] },
      { reihen: [{ tafeln: 1, tischeProTafel: 12 }] },
    ]) {
      const v = sv(tisch(o))
      expect(v).toBeGreaterThanOrEqual(0.54)
      expect(v).toBeLessThanOrEqual(1.01)
    }
  })

  it('Saal nutzt die Breite der Fläche (Rand ≤ 3 %)', () => {
    const el = erzeugeTischplan(opt()).elemente.filter((e) => e.art === 'tisch')
    expect(Math.min(...el.map((e) => e.x))).toBeLessThanOrEqual(3)
    expect(Math.max(...el.map((e) => e.x + e.breite))).toBeGreaterThanOrEqual(97)
  })
})
