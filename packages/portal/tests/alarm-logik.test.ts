import { describe, it, expect } from 'vitest'
import type { AlarmStufe } from '@kassa/shared'
import {
  alarmSchluessel, planeAlarme, problemeAusBewertung, STANDARD_REGELN,
  type Aktion, type AktivesProblem, type OffenerAlarm, type Regeln,
} from '../src/services/alarm-logik.js'

const T0 = new Date('2026-12-02T08:00:00.000Z')
const nach = (minuten: number) => new Date(T0.getTime() + minuten * 60_000)
const B1 = 'box-1', B2 = 'box-2'

const problem = (boxId: string, code: string, stufe: AlarmStufe, ziel: string | null = null, text = `${code} ${stufe}`): AktivesProblem =>
  ({ boxId, schluessel: alarmSchluessel(code, ziel), code, ziel, stufe, text })

/**
 * Minimaler Nachbau dessen, was der Dienst mit den Aktionen tut — damit sich der ganze Lebenslauf eines Alarms über viele
 * Durchläufe prüfen lässt. `protokoll` hält fest, was als Nachricht hinausginge.
 */
class Welt {
  zeilen: OffenerAlarm[] = []
  protokoll: string[] = []
  private zaehler = 0
  constructor(private regeln: Regeln = STANDARD_REGELN) {}

  durchlauf(probleme: AktivesProblem[], jetzt: Date, boxen: string[] = [B1, B2]): Aktion[] {
    const aktionen = planeAlarme(probleme, this.zeilen, new Set(boxen), this.regeln, jetzt)
    const text = new Map(probleme.map(p => [`${p.boxId}|${p.schluessel}`, p.code]))
    for (const a of aktionen) {
      if (a.art === 'neu') {
        const id = `alarm-${++this.zaehler}`
        this.zeilen.push({
          id, boxId: a.problem.boxId, schluessel: a.problem.schluessel, stufe: a.problem.stufe, erkanntAm: jetzt, zuletztGesehenAm: jetzt,
          ausgeloestAm: a.sofortAusloesen ? jetzt : null, letzteBenachrichtigungAm: a.sofortAusloesen ? jetzt : null, quittiertAm: null,
        })
        if (a.sofortAusloesen) this.protokoll.push(`${id}:ausgeloest`)
      } else {
        const z = this.zeilen.find(x => x.id === a.id)!
        if (a.art === 'aktualisieren') {
          z.stufe = a.stufe; z.zuletztGesehenAm = a.zuletztGesehenAm
          if (a.quittierungAufheben) z.quittiertAm = null
        } else if (a.art === 'ausloesen') {
          z.ausgeloestAm ??= jetzt; z.letzteBenachrichtigungAm = jetzt
          this.protokoll.push(`${a.id}:${a.anlass === 'neu' ? 'ausgeloest' : 'verschlechtert'}`)
        } else if (a.art === 'erinnern') {
          z.letzteBenachrichtigungAm = jetzt
          this.protokoll.push(`${a.id}:erinnerung`)
        } else {
          this.zeilen = this.zeilen.filter(x => x.id !== a.id)
          this.protokoll.push(`${a.id}:${a.entwarnung ? 'entwarnung' : 'still-beendet'}`)
        }
      }
    }
    void text
    return aktionen
  }

  quittiere(id: string, jetzt: Date) { this.zeilen.find(z => z.id === id)!.quittiertAm = jetzt }
}

describe('Probleme aus der Bewertung', () => {
  it('nur Warnungen und Kritisches; Infos alarmieren nie', () => {
    const p = problemeAusBewertung(B1, { status: 'warnung', gruende: [
      { stufe: 'warnung', code: 'speicher', text: 'knapp' }, { stufe: 'info', code: 'fehler', text: '5 Fehler' },
    ] })
    expect(p.map(x => x.code)).toEqual(['speicher'])
    expect(problemeAusBewertung(B1, { status: 'ok', gruende: [] })).toEqual([])
  })

  it('Schlüssel aus Code und Ziel; gleicher Schlüssel nur einmal, das Schlimmste gewinnt', () => {
    const p = problemeAusBewertung(B1, { status: 'kritisch', gruende: [
      { stufe: 'warnung', code: 'drucker', text: 'a', ziel: 'Küche' },
      { stufe: 'kritisch', code: 'drucker', text: 'b', ziel: 'Küche' },
      { stufe: 'warnung', code: 'drucker', text: 'c', ziel: 'Bar' },
    ] })
    expect(p.map(x => [x.schluessel, x.stufe, x.text])).toEqual([['drucker|Küche', 'kritisch', 'b'], ['drucker|Bar', 'warnung', 'c']])
    expect(alarmSchluessel('db', undefined)).toBe('db|')
    expect(alarmSchluessel('db', null)).toBe('db|')
  })
})

describe('Ein Durchlauf', () => {
  it('neues kritisches Problem löst sofort aus, neue Warnung erst nach der Verzögerung', () => {
    expect(planeAlarme([problem(B1, 'db', 'kritisch')], [], new Set([B1]), STANDARD_REGELN, T0))
      .toEqual([{ art: 'neu', problem: problem(B1, 'db', 'kritisch'), sofortAusloesen: true }])
    expect(planeAlarme([problem(B1, 'speicher', 'warnung')], [], new Set([B1]), STANDARD_REGELN, T0))
      .toEqual([{ art: 'neu', problem: problem(B1, 'speicher', 'warnung'), sofortAusloesen: false }])
  })

  it('keine Probleme, keine Alarme → nichts zu tun', () => {
    expect(planeAlarme([], [], new Set([B1]), STANDARD_REGELN, T0)).toEqual([])
  })

  it('dasselbe Problem zweimal geliefert wird nur einmal behandelt', () => {
    const p = problem(B1, 'db', 'kritisch')
    expect(planeAlarme([p, p], [], new Set([B1]), STANDARD_REGELN, T0)).toHaveLength(1)
  })
})

describe('Lebenslauf einer Warnung', () => {
  it('löst genau einmal aus — nach 30 Minuten, nicht früher, nicht öfter', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'speicher', 'warnung')]
    for (let m = 0; m <= 29; m++) w.durchlauf(warnung, nach(m))
    expect(w.protokoll).toEqual([])
    w.durchlauf(warnung, nach(30))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    for (let m = 31; m <= 600; m++) w.durchlauf(warnung, nach(m)) // Stunden später: keine Erinnerung für Warnungen
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
  })

  it('Entwarnung erst nach der Schonfrist, und nur wenn vorher ausgelöst', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'speicher', 'warnung')]
    for (let m = 0; m <= 31; m++) w.durchlauf(warnung, nach(m))   // zuletzt gesehen: Minute 31
    w.durchlauf([], nach(32))        // 1 min weg — noch Schonfrist
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    w.durchlauf([], nach(33))        // 2 min weg — behoben
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:entwarnung'])
    expect(w.zeilen).toEqual([])
  })

  it('eine Warnung, die vor der Verzögerung verschwindet, endet still (keine Nachricht, keine Entwarnung)', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'speicher', 'warnung')]
    for (let m = 0; m <= 10; m++) w.durchlauf(warnung, nach(m))
    for (let m = 11; m <= 15; m++) w.durchlauf([], nach(m))
    expect(w.protokoll).toEqual(['alarm-1:still-beendet'])
  })

  it('Flackern: kommt das Problem innerhalb der Schonfrist wieder, bleibt es derselbe Alarm', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'drucker', 'warnung', 'Küche')]
    for (let m = 0; m <= 30; m++) w.durchlauf(warnung, nach(m))     // ausgelöst
    w.durchlauf([], nach(31))
    w.durchlauf(warnung, nach(32))                                  // zurück nach 1 Minute
    for (let m = 33; m <= 120; m++) w.durchlauf(warnung, nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])             // weder Entwarnung noch zweiter Alarm
    expect(w.zeilen).toHaveLength(1)
  })

  it('kommt das Problem erst nach der Schonfrist wieder, ist es ein NEUER Alarm (mit Entwarnung dazwischen)', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'drucker', 'warnung', 'Küche')]
    for (let m = 0; m <= 30; m++) w.durchlauf(warnung, nach(m))
    for (let m = 31; m <= 35; m++) w.durchlauf([], nach(m))
    for (let m = 36; m <= 70; m++) w.durchlauf(warnung, nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:entwarnung', 'alarm-2:ausgeloest'])
  })
})

describe('Lebenslauf eines kritischen Alarms', () => {
  const kritisch = [problem(B1, 'db', 'kritisch')]

  it('löst sofort aus und erinnert alle 4 Stunden, bis er behoben ist', () => {
    const w = new Welt()
    for (let m = 0; m <= 9 * 60; m++) w.durchlauf(kritisch, nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:erinnerung', 'alarm-1:erinnerung'])
    w.durchlauf([], nach(9 * 60 + 1)); w.durchlauf([], nach(9 * 60 + 4))
    expect(w.protokoll.at(-1)).toBe('alarm-1:entwarnung')
  })

  it('Erinnerungen genau im Abstand: nach 3:59 noch nicht, nach 4:00 ja', () => {
    const w = new Welt()
    w.durchlauf(kritisch, nach(0))
    w.durchlauf(kritisch, nach(4 * 60 - 1))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    w.durchlauf(kritisch, nach(4 * 60))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:erinnerung'])
  })

  it('ein quittierter Alarm erinnert nicht mehr — die Entwarnung kommt trotzdem', () => {
    const w = new Welt()
    w.durchlauf(kritisch, nach(0))
    w.quittiere('alarm-1', nach(5))
    for (let m = 1; m <= 12 * 60; m += 7) w.durchlauf(kritisch, nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    w.durchlauf([], nach(12 * 60 + 10)); w.durchlauf([], nach(12 * 60 + 13))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:entwarnung'])
  })

  it('Erinnerung abschaltbar (0 Stunden)', () => {
    const w = new Welt({ ...STANDARD_REGELN, erinnerungNachStunden: 0 })
    for (let m = 0; m <= 24 * 60; m += 5) w.durchlauf(kritisch, nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
  })
})

describe('Veränderungen des Problems', () => {
  it('Warnung wird kritisch: sofort neu ausgelöst („verschlechtert"), eine Quittierung entfällt', () => {
    const w = new Welt()
    const warnung = [problem(B1, 'speicher', 'warnung')]
    for (let m = 0; m <= 30; m++) w.durchlauf(warnung, nach(m))
    w.quittiere('alarm-1', nach(31))
    const aktionen = w.durchlauf([problem(B1, 'speicher', 'kritisch')], nach(32))
    expect(aktionen).toContainEqual(expect.objectContaining({ art: 'aktualisieren', stufe: 'kritisch', quittierungAufheben: true }))
    expect(aktionen).toContainEqual({ art: 'ausloesen', id: 'alarm-1', anlass: 'verschlechtert' })
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:verschlechtert'])
    expect(w.zeilen[0]!.quittiertAm).toBeNull()
  })

  it('Warnung wird kritisch, bevor sie je ausgelöst hat: löst sofort aus (kein Warten auf die 30 Minuten)', () => {
    const w = new Welt()
    w.durchlauf([problem(B1, 'speicher', 'warnung')], nach(0))
    w.durchlauf([problem(B1, 'speicher', 'kritisch')], nach(5))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
  })

  it('Kritisch wird zur Warnung: still, ohne neue Nachricht', () => {
    const w = new Welt()
    w.durchlauf([problem(B1, 'speicher', 'kritisch')], nach(0))
    w.durchlauf([problem(B1, 'speicher', 'warnung')], nach(10))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    expect(w.zeilen[0]!.stufe).toBe('warnung')
  })

  it('ein zweiter Drucker ist ein eigener Alarm; der erste läuft unabhängig weiter', () => {
    const w = new Welt()
    const kueche = problem(B1, 'drucker', 'warnung', 'Küche'), bar = problem(B1, 'drucker', 'warnung', 'Bar')
    for (let m = 0; m <= 30; m++) w.durchlauf([kueche], nach(m))
    for (let m = 31; m <= 70; m++) w.durchlauf([kueche, bar], nach(m))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-2:ausgeloest'])
    for (let m = 71; m <= 75; m++) w.durchlauf([bar], nach(m)) // Küche wieder da
    expect(w.protokoll.slice(2)).toEqual(['alarm-1:entwarnung'])
  })

  it('der Text wird aktualisiert, auch wenn sich sonst nichts ändert', () => {
    const w = new Welt()
    w.durchlauf([problem(B1, 'offline', 'kritisch', null, 'Keine Meldung seit 10 Minuten.')], nach(0))
    const aktionen = w.durchlauf([problem(B1, 'offline', 'kritisch', null, 'Keine Meldung seit 11 Minuten.')], nach(1))
    expect(aktionen).toContainEqual(expect.objectContaining({ art: 'aktualisieren', text: 'Keine Meldung seit 11 Minuten.' }))
  })
})

describe('Mehrere Boxen und deaktivierte Boxen', () => {
  it('Alarme verschiedener Boxen sind unabhängig, auch bei gleichem Problem', () => {
    const w = new Welt()
    w.durchlauf([problem(B1, 'db', 'kritisch'), problem(B2, 'db', 'kritisch')], nach(0))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-2:ausgeloest'])
    w.durchlauf([problem(B2, 'db', 'kritisch')], nach(1)); w.durchlauf([problem(B2, 'db', 'kritisch')], nach(4))
    expect(w.protokoll.slice(2)).toEqual(['alarm-1:entwarnung'])
    expect(w.zeilen.map(z => z.boxId)).toEqual([B2])
  })

  it('wird eine Box deaktiviert/gelöscht, endet ihr Alarm sofort und still — keine Entwarnung für etwas, das nicht mehr überwacht wird', () => {
    const w = new Welt()
    w.durchlauf([problem(B1, 'db', 'kritisch')], nach(0))
    w.durchlauf([], nach(1), [B2]) // B1 nicht mehr bewertet
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest', 'alarm-1:still-beendet'])
  })
})

describe('Einstellbare Regeln', () => {
  it('Warnung sofort (0 Minuten) und lange Schonfrist', () => {
    const w = new Welt({ warnungNachMinuten: 0, erinnerungNachStunden: 4, behobenNachSekunden: 600 })
    w.durchlauf([problem(B1, 'speicher', 'warnung')], nach(0))
    w.durchlauf([problem(B1, 'speicher', 'warnung')], nach(1))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest'])
    w.durchlauf([], nach(5)); w.durchlauf([], nach(9))
    expect(w.protokoll).toEqual(['alarm-1:ausgeloest']) // Schonfrist 10 Minuten
    w.durchlauf([], nach(12))
    expect(w.protokoll.at(-1)).toBe('alarm-1:entwarnung')
  })
})
