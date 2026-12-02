/**
 * Alarm-Logik (rein: keine Datenbank, keine Uhr, kein Versand).
 *
 * Aus den aktuellen Problemen aller Boxen (Bewertung) und den bisher offenen Alarmen wird eine Liste von Aktionen. Ein
 * Alarm ist ein ZUSTAND mit Lebenslauf, kein Ereignis — so löst dasselbe Problem nicht bei jeder Meldung neu aus:
 *
 *   erkannt ──(Verzögerung)──► ausgelöst ──(Erinnerung nach Stunden, nur kritisch, nur unquittiert)──► ausgelöst
 *      │                          │
 *      └──── verschwindet ────────┴──► (nach kurzer Schonfrist) behoben  [mit Entwarnung, wenn ausgelöst]
 *
 * Verzögerung („Entprellung"): kritische Probleme lösen sofort aus, Warnungen erst, wenn sie eine Weile bestehen — ein
 * kurzes Flackern soll nicht gleich ein Telefon klingeln lassen. Schonfrist: kommt ein Problem innerhalb weniger Minuten
 * wieder, ist es derselbe Alarm (kein neuer, keine zweite Entwarnung).
 *
 * Identität eines Alarms: Box + Code + Ziel (z. B. Box · 'drucker' · Druckername). Fällt ein ZWEITER Drucker aus, ist das
 * ein neuer Alarm.
 */

import type { AlarmStufe } from '@kassa/shared'
import type { Bewertung } from './bewertung.js'

export interface Regeln {
  /** Eine Warnung löst erst aus, wenn sie so lange besteht */
  warnungNachMinuten:    number
  /** Ein kritischer, unquittierter Alarm erinnert alle so viele Stunden (0 = nie) */
  erinnerungNachStunden: number
  /** Ein Alarm gilt erst als behoben, wenn das Problem so lange nicht mehr gesehen wurde */
  behobenNachSekunden:   number
}

export const STANDARD_REGELN: Regeln = { warnungNachMinuten: 30, erinnerungNachStunden: 4, behobenNachSekunden: 120 }

export interface AktivesProblem {
  boxId:      string
  schluessel: string
  code:       string
  ziel:       string | null
  stufe:      AlarmStufe
  text:       string
}

/** Ein noch nicht behobener Alarm, wie er in der Datenbank steht. */
export interface OffenerAlarm {
  id:                      string
  boxId:                   string
  schluessel:              string
  stufe:                   AlarmStufe
  erkanntAm:               Date
  zuletztGesehenAm:        Date
  ausgeloestAm:            Date | null
  letzteBenachrichtigungAm: Date | null
  quittiertAm:             Date | null
}

export type Aktion =
  | { art: 'neu';           problem: AktivesProblem; sofortAusloesen: boolean }
  | { art: 'aktualisieren'; id: string; text: string; stufe: AlarmStufe; zuletztGesehenAm: Date; quittierungAufheben: boolean }
  | { art: 'ausloesen';     id: string; anlass: 'neu' | 'verschlechtert' }
  | { art: 'erinnern';      id: string }
  | { art: 'beheben';       id: string; entwarnung: boolean }

export function alarmSchluessel(code: string, ziel: string | null | undefined): string {
  return `${code}|${ziel ?? ''}`
}

const SCHWERE: Record<AlarmStufe, number> = { warnung: 0, kritisch: 1 }

/** Probleme einer Box aus ihrer Bewertung: nur Warnungen und Kritisches (Infos alarmieren nie), je Schlüssel einmal (das Schlimmste). */
export function problemeAusBewertung(boxId: string, bewertung: Bewertung): AktivesProblem[] {
  const jeSchluessel = new Map<string, AktivesProblem>()
  for (const g of bewertung.gruende) {
    if (g.stufe === 'info') continue
    const schluessel = alarmSchluessel(g.code, g.ziel)
    const vorhanden = jeSchluessel.get(schluessel)
    if (vorhanden && SCHWERE[vorhanden.stufe] >= SCHWERE[g.stufe]) continue
    jeSchluessel.set(schluessel, { boxId, schluessel, code: g.code, ziel: g.ziel ?? null, stufe: g.stufe, text: g.text })
  }
  return [...jeSchluessel.values()]
}

const schluesselDerZeile = (a: { boxId: string; schluessel: string }) => `${a.boxId}\u0000${a.schluessel}`

/**
 * Die Aktionen dieses Durchlaufs.
 * @param bewerteteBoxen  Boxen, die jetzt bewertet wurden (aktiv). Offene Alarme anderer Boxen (deaktiviert/gelöscht)
 *                        werden still geschlossen — kein Alarm ohne überwachte Box, und keine Entwarnung dafür.
 */
export function planeAlarme(
  probleme: readonly AktivesProblem[],
  offene: readonly OffenerAlarm[],
  bewerteteBoxen: ReadonlySet<string>,
  regeln: Regeln,
  jetzt: Date,
): Aktion[] {
  const aktionen: Aktion[] = []
  const offeneJeSchluessel = new Map(offene.map(a => [schluesselDerZeile(a), a]))
  const aktiveSchluessel = new Set<string>()

  for (const p of probleme) {
    const schluessel = schluesselDerZeile(p)
    if (aktiveSchluessel.has(schluessel)) continue // doppelt geliefert: nur einmal behandeln
    aktiveSchluessel.add(schluessel)

    const alarm = offeneJeSchluessel.get(schluessel)
    if (!alarm) {
      // Kritisch: sofort. Warnung: erst nach der Verzögerung (im nächsten Durchlauf, wenn sie dann noch besteht).
      aktionen.push({ art: 'neu', problem: p, sofortAusloesen: p.stufe === 'kritisch' })
      continue
    }

    const schlimmer = SCHWERE[p.stufe] > SCHWERE[alarm.stufe]
    aktionen.push({
      art: 'aktualisieren', id: alarm.id, text: p.text, stufe: p.stufe, zuletztGesehenAm: jetzt,
      // Wird eine (vielleicht schon quittierte) Warnung kritisch, soll sie wieder auffallen
      quittierungAufheben: schlimmer,
    })

    if (alarm.ausgeloestAm === null) {
      const verzoegerungMs = p.stufe === 'kritisch' ? 0 : regeln.warnungNachMinuten * 60_000
      if (jetzt.getTime() - alarm.erkanntAm.getTime() >= verzoegerungMs) aktionen.push({ art: 'ausloesen', id: alarm.id, anlass: 'neu' })
    } else if (schlimmer) {
      aktionen.push({ art: 'ausloesen', id: alarm.id, anlass: 'verschlechtert' })
    } else if (
      p.stufe === 'kritisch' && alarm.quittiertAm === null && regeln.erinnerungNachStunden > 0 &&
      alarm.letzteBenachrichtigungAm !== null &&
      jetzt.getTime() - alarm.letzteBenachrichtigungAm.getTime() >= regeln.erinnerungNachStunden * 3_600_000
    ) {
      aktionen.push({ art: 'erinnern', id: alarm.id })
    }
  }

  for (const alarm of offene) {
    if (aktiveSchluessel.has(schluesselDerZeile(alarm))) continue
    if (!bewerteteBoxen.has(alarm.boxId)) {
      aktionen.push({ art: 'beheben', id: alarm.id, entwarnung: false })
      continue
    }
    // Schonfrist: kurz weg heißt noch nicht behoben (Flackern)
    if ((jetzt.getTime() - alarm.zuletztGesehenAm.getTime()) / 1000 >= regeln.behobenNachSekunden) {
      aktionen.push({ art: 'beheben', id: alarm.id, entwarnung: alarm.ausgeloestAm !== null })
    }
  }

  return aktionen
}
