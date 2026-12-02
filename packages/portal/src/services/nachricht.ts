/**
 * Benachrichtigungstexte für Alarme (rein).
 *
 * Je Box eine Nachricht, die alle Ereignisse des Durchlaufs bündelt — fällt in einem Betrieb mehr auf einmal aus,
 * klingelt das Telefon nicht fünfmal.
 *
 * Datenschutz: Die Mail enthält Betriebs- und Boxnamen (eigenes Postfach). Die Push-Nachricht enthält standardmäßig
 * KEINE Namen und keinen Freitext aus Meldungen, nur eine feste Kurzbeschreibung je Problemart und die letzten vier
 * Zeichen des Box-Tokens („Box …d4Qo") — ein Push-Server ist ein Dritter auf dem Weg zum Handy.
 */

import type { AlarmStufe } from '@kassa/shared'

export type EreignisArt = 'neu' | 'verschlechtert' | 'erinnerung' | 'entwarnung'

export interface AlarmEreignis {
  art:   EreignisArt
  stufe: AlarmStufe
  code:  string
  /** Wortlaut des Problems (mit Namen) — nur für die Mail */
  text:  string
}

export interface BoxEreignisse {
  boxId:       string
  boxName:     string
  betriebName: string
  /** Letzte vier Zeichen des Box-Tokens: Kennung ohne Namen */
  boxHinweis:  string
  ereignisse:  AlarmEreignis[]
}

export interface Nachricht {
  betreff: string
  text:    string
  push: {
    titel:      string
    text:       string
    /** ntfy: 1 (min) … 5 (dringend) */
    prioritaet: 1 | 2 | 3 | 4 | 5
    tags:       string[]
    link:       string | null
  }
}

export interface NachrichtOptionen {
  /** Öffentliche Adresse des Portals für „Details"-Links; null = keine Links */
  portalUrl:    string | null
  pushMitNamen: boolean
}

/** Feste Kurzbeschreibungen je Problemart — enthalten nie Namen. */
const KURZ: Record<string, string> = {
  'offline':      'Keine Meldung (offline)',
  'db':           'Datenbank nicht erreichbar',
  'db-langsam':   'Datenbank antwortet langsam',
  'backup-db':    'Datenbank-Sicherung',
  'backup-dep':   'DEP-Sicherung',
  'speicher':     'Speicherplatz',
  'see':          'Signatureinheit ausgefallen',
  'zertifikat':   'Signaturzertifikat',
  'bon-probleme': 'Bons nicht zugestellt',
  'drucker':      'Drucker nicht erreichbar',
}
const kurz = (code: string) => KURZ[code] ?? 'Problem'

const ART_TITEL: Record<EreignisArt, string> = {
  neu: 'NEU', verschlechtert: 'VERSCHLECHTERT', erinnerung: 'BESTEHT WEITER', entwarnung: 'BEHOBEN',
}
const STUFE_TEXT: Record<AlarmStufe, string> = { kritisch: 'kritisch', warnung: 'Warnung' }
const REIHENFOLGE: EreignisArt[] = ['verschlechtert', 'neu', 'erinnerung', 'entwarnung']

function mehrzahl(n: number, einzahl: string, mehr: string): string { return `${n} ${n === 1 ? einzahl : mehr}` }

export function baueNachricht(box: BoxEreignisse, opt: NachrichtOptionen): Nachricht {
  const e = box.ereignisse
  const akut = e.filter(x => x.art === 'neu' || x.art === 'verschlechtert')
  const kritischAkut = akut.some(x => x.stufe === 'kritisch')
  const nurEntwarnung = e.every(x => x.art === 'entwarnung')
  const nurErinnerung = e.every(x => x.art === 'erinnerung')

  // ---- Mail ----
  const wer = `${box.boxName} (${box.betriebName})`
  let betreff: string
  if (nurEntwarnung)      betreff = `[Behoben] ${wer}: ${e.length === 1 ? 'Problem behoben' : `${e.length} Probleme behoben`}`
  else if (nurErinnerung) betreff = `[Erinnerung] ${wer}: ${mehrzahl(e.length, 'Problem besteht', 'Probleme bestehen')} weiter`
  else                    betreff = `[${kritischAkut ? 'KRITISCH' : 'Warnung'}] ${wer}: ${mehrzahl(akut.length, 'neuer Alarm', 'neue Alarme')}`

  const link = opt.portalUrl ? `${opt.portalUrl}/boxen/${box.boxId}` : null
  const zeilen: string[] = ['Kassa Serviceportal', '', `Box „${box.boxName}" · ${box.betriebName}`]
  for (const art of REIHENFOLGE) {
    const gruppe = e.filter(x => x.art === art)
    if (gruppe.length === 0) continue
    zeilen.push('')
    for (const stufe of ['kritisch', 'warnung'] as const) {
      const teil = gruppe.filter(x => x.stufe === stufe)
      if (teil.length === 0) continue
      zeilen.push(art === 'entwarnung' ? ART_TITEL[art] : `${ART_TITEL[art]} – ${STUFE_TEXT[stufe]}`)
      for (const x of teil) zeilen.push(`• ${x.text}`)
    }
  }
  if (link) zeilen.push('', `Details: ${link}`)

  // ---- Push ----
  const pushZeile = (x: AlarmEreignis) => opt.pushMitNamen
    ? `${box.boxName} (${box.betriebName}): ${x.text}`
    : `Box …${box.boxHinweis} — ${kurz(x.code)}`
  const pushZeilen = e.map(pushZeile)

  const titel = nurEntwarnung ? 'Kassa: behoben'
    : nurErinnerung ? 'Kassa: besteht weiter'
    : kritischAkut ? 'Kassa-Alarm: kritisch' : 'Kassa: Warnung'
  const prioritaet: Nachricht['push']['prioritaet'] = nurEntwarnung ? 2 : nurErinnerung ? 4 : kritischAkut ? 5 : 3
  const tags = nurEntwarnung ? ['white_check_mark'] : kritischAkut || nurErinnerung ? ['rotating_light'] : ['warning']

  return { betreff, text: zeilen.join('\n'), push: { titel, text: pushZeilen.join('\n'), prioritaet, tags, link } }
}

/** Eine Testnachricht, um den Versandweg einzurichten — ohne echte Alarmdaten. */
export function baueTestNachricht(portalUrl: string | null): Nachricht {
  return {
    betreff: '[Test] Kassa Serviceportal',
    text: ['Kassa Serviceportal', '', 'Das ist eine Testnachricht. Wenn du sie liest, funktioniert der Versandweg für Alarme.', ...(portalUrl ? ['', `Portal: ${portalUrl}`] : [])].join('\n'),
    push: { titel: 'Kassa: Test', text: 'Testnachricht — der Versandweg funktioniert.', prioritaet: 3, tags: ['white_check_mark'], link: portalUrl },
  }
}
