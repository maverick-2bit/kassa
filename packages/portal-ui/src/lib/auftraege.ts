/**
 * Darstellung und Eingabeprüfung für Vorlagen und Aufträge (rein).
 */

import { AUFTRAG_ART_NAME, layoutGroesse, LayoutImportSchema, type AuftragArt, type AuftragEintrag, type AuftragStatus, type AuftragZiel, type LayoutImport } from '@kassa/shared'
import { vorZeit } from './zeit'

export const STATUS_NAME: Record<AuftragStatus, string> = {
  offen:          'wartet auf die Box',
  abgeholt:       'von der Box abgeholt',
  angewendet:     'ausgeführt',
  fehlgeschlagen: 'fehlgeschlagen',
  abgelehnt:      'von der Box abgelehnt',
  abgelaufen:     'nicht ausgeführt',
}

/** Tailwind-Klassen der Plakette je Stand: grün = erledigt, rot = nicht gelungen, gelb = unterwegs, grau = tot. */
export const STATUS_PLAKETTE: Record<AuftragStatus, string> = {
  offen:          'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
  abgeholt:       'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
  angewendet:     'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-300',
  fehlgeschlagen: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-300',
  abgelehnt:      'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-300',
  abgelaufen:     'bg-panel-2 text-ink-muted',
}

export const artName = (art: AuftragArt): string => AUFTRAG_ART_NAME[art]

/** Noch nicht ausgeführt, nicht gescheitert — der Auftrag ist unterwegs. */
export const istUnterwegs = (s: AuftragStatus): boolean => s === 'offen' || s === 'abgeholt'

/** Solange keine Box ihn abgeholt hat, lässt sich ein Auftrag zurücknehmen. */
export const laesstSichZuruecknehmen = (a: AuftragEintrag): boolean => a.status === 'offen'

/** Ein Satz zum Stand: „wartet auf die Box seit vor 5 Minuten", „ausgeführt vor 1 Stunde". */
export function auftragStand(a: AuftragEintrag, jetzt: Date): string {
  switch (a.status) {
    case 'offen':     return `angelegt ${vorZeit(a.erstelltAm, jetzt)} · die Box holt ihn beim nächsten Abruf`
    case 'abgeholt':  return `abgeholt ${vorZeit(a.abgeholtAm, jetzt)} · Ergebnis steht noch aus`
    case 'abgelaufen': return `nicht mehr gültig (abgelaufen oder zurückgenommen) — die Box hat ihn nie ausgeführt`
    default:          return `${STATUS_NAME[a.status]} ${vorZeit(a.erledigtAm, jetzt)}`
  }
}

// ---------------------------------------------------------------------------
// Layout-Datei lesen
// ---------------------------------------------------------------------------

export type LayoutLesen = { ok: true; layout: LayoutImport; gruppen: number; artikel: number } | { ok: false; fehler: string }

/**
 * Liest eine Layout-Datei: entweder das Layout selbst oder die Antwort des Layout-Exports der Kassa (`{ layout, … }`).
 */
export function leseLayoutDatei(text: string): LayoutLesen {
  let roh: unknown
  try { roh = JSON.parse(text) } catch { return { ok: false, fehler: 'Das ist keine JSON-Datei.' } }
  const kandidat = roh && typeof roh === 'object' && 'layout' in roh ? (roh as { layout: unknown }).layout : roh
  const gelesen = LayoutImportSchema.safeParse(kandidat)
  if (!gelesen.success) {
    const i = gelesen.error.issues[0]
    return { ok: false, fehler: `Das ist keine Layout-Datei der Kassa (${i ? `${i.path.join('.') || 'Aufbau'}: ${i.message}` : 'ungültig'}).` }
  }
  const g = layoutGroesse(gelesen.data.gruppen)
  return { ok: true, layout: gelesen.data, gruppen: g.gruppen, artikel: g.artikel }
}

// ---------------------------------------------------------------------------
// Eingaben für Drucker und Kassen
// ---------------------------------------------------------------------------

export interface DruckerZeile { name: string; ip: string; port: string }

/** Leere Zeilen fallen weg; für den Rest gilt Name + Adresse + Port 1–65535 (leer = 9100). */
export function pruefeDrucker(zeilen: readonly DruckerZeile[]): { ok: true; drucker: { name: string; ip: string; port: number }[] } | { ok: false; fehler: string } {
  const belegt = zeilen.filter(z => z.name.trim() !== '' || z.ip.trim() !== '')
  if (belegt.length === 0) return { ok: false, fehler: 'Mindestens einen Drucker eintragen.' }
  const drucker: { name: string; ip: string; port: number }[] = []
  for (const z of belegt) {
    const name = z.name.trim(), ip = z.ip.trim()
    if (name === '' || ip === '') return { ok: false, fehler: 'Jeder Drucker braucht Name und Adresse.' }
    const port = z.port.trim() === '' ? 9100 : Number(z.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, fehler: `Ungültiger Port bei „${name}".` }
    drucker.push({ name, ip, port })
  }
  const namen = drucker.map(d => d.name.toLowerCase())
  if (new Set(namen).size !== namen.length) return { ok: false, fehler: 'Zwei Drucker haben denselben Namen.' }
  return { ok: true, drucker }
}

/** Nur geänderte, nicht leere Bezeichnungen werden zum Auftrag. */
export function geaenderteKassen(ziel: AuftragZiel, eingaben: Readonly<Record<string, string>>): { kassenId: string; bezeichnung: string }[] {
  return ziel.kassen
    .map(k => ({ kassenId: k.kassenId, bezeichnung: (eingaben[k.kassenId] ?? '').trim() }))
    .filter(k => k.bezeichnung !== '' && k.bezeichnung !== (ziel.kassen.find(x => x.kassenId === k.kassenId)?.bezeichnung ?? ''))
}

export const zielName = (z: AuftragZiel): string => `${z.mandantName} — ${z.boxName} (${z.betriebName})`
