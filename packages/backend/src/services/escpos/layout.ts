/**
 * Bon-Layout: Assembliert die ESC/POS-Bytes für einen vollständigen Bon
 * aus Beleg-Daten, Mandantendaten und Drucker-Konfiguration.
 *
 * Aufbau:
 *   ┌──────────────────────────┐
 *   │  FIRMENNAME (groß)       │
 *   │  UID                     │
 *   │  Kasse-ID                │
 *   │  ──────────────          │
 *   │  Belegtyp #Nr            │
 *   │  Datum  Uhrzeit          │
 *   │  ──────────────          │
 *   │  2x Espresso       7,00  │
 *   │  1x Apfelstrudel   4,50  │
 *   │  ──────────────          │
 *   │  GESAMT           11,50  │
 *   │  ──────────────          │
 *   │  Bar              15,00  │
 *   │  Rückgeld          3,50  │
 *   │  ──────────────          │
 *   │  USt-Aufteilung          │
 *   │  10%: 10,45 + 1,05 USt   │
 *   │  ──────────────          │
 *   │       [QR-CODE]          │
 *   │       _R1-AT_...         │
 *   │  ──────────────          │
 *   │  Vielen Dank!            │
 *   └──────────────────────────┘
 */

import { istSteuernummer, uidZeile } from '@kassa/shared'
import { Buffer } from 'node:buffer'
import {
  MWST_LABELS, MWST_PROZENT_SATZ, LIEFERBESTELLUNG_PROVIDER_LABELS, wienerZeit,
  berechneSteueraufteilungVonPositionen, einzelbetrag, einzelpreis, formatBelegnummer, formatRabatt,
} from '@kassa/shared'
import type { AngebotPosition, BelegResponse, KassenbuchResponse, LieferbestellungResponse, MwStSatz, Tagesabschluss } from '@kassa/shared'
import * as ep from './commands.js'

/** Steuersätze in Prozent gemäß österr. UStG (eine Tabelle für alle: @kassa/shared) */
const MWST_SAETZE: Record<MwStSatz, number> = MWST_PROZENT_SATZ

export interface DruckerKontext {
  /** Breite des Druckers in Zeichen (32 für 58mm, 42 oder 48 für 80mm) */
  breite: number
}

export interface MandantInfo {
  firmenname: string
  uid:        string
  kassenId:   string
}

// ---------------------------------------------------------------------------
// Hauptfunktion: Bon-Bytes erstellen
// ---------------------------------------------------------------------------

export function baueBon(
  beleg:    BelegResponse,
  mandant:  MandantInfo,
  kontext:  DruckerKontext,
): Buffer {
  const W = kontext.breite

  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  // Initialisierung
  add(ep.init())
  add(ep.selectCodepage(19))      // CP858 (Deutsch + €)
  add(ep.selectInternational(2))   // Deutsch

  // ----- Kopf: Firmenname & UID -----
  add(ep.align('center'))
  add(ep.font({ bold: true, doubleHeight: true, doubleWidth: true }))
  add(ep.textLine(truncate(mandant.firmenname.toUpperCase(), Math.floor(W / 2))))
  add(ep.font())
  if (!istSteuernummer(mandant.uid)) add(ep.textLine(mandant.uid))
  add(ep.textLine(`Kasse: ${mandant.kassenId}`))
  add(ep.newline())

  // ----- Belegtyp & Nummer -----
  add(ep.align('center'))
  add(ep.font({ bold: true }))
  add(ep.textLine(beleg.belegTyp))
  add(ep.font())
  add(ep.textLine(`Beleg-Nr. ${beleg.belegNummer}`))
  add(ep.textLine(formatDatum(beleg.belegDatum)))
  add(trennlinie(W))

  // ----- Positionen -----
  add(ep.align('left'))
  if (beleg.positionen.length === 0) {
    add(ep.textLine('(keine Positionen)'))
  } else {
    for (const p of beleg.positionen) {
      const mengeStr = `${formatMenge(p.menge)}x ${p.bezeichnung}`
      const preisStr = formatCent(p.einzelpreisBreutto * p.menge)
      add(ep.textLine(zweispaltig(mengeStr, preisStr, W)))
      if (p.ean) add(ep.textLine(truncate(`   EAN ${p.ean}`, W)))
    }
  }
  add(trennlinie(W))

  // ----- Gesamt -----
  // Nur doppelte Höhe (nicht doppelte Breite) → Zeichen bleiben 1 Spalte breit,
  // daher die volle Breite W nutzen, damit der Betrag rechtsbündig unter den
  // Positionsbeträgen steht (nicht W/2 = Zeilenmitte).
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(zweispaltig('GESAMT', formatCent(beleg.gesamtbetragCent), W)))
  add(ep.font())
  add(trennlinie(W))

  // ----- Zahlungsaufteilung -----
  const zahlungen: [string, number][] = []
  if (beleg.summeBarCent      !== 0) zahlungen.push(['Bar',      beleg.summeBarCent])
  if (beleg.summeKarteCent    !== 0) zahlungen.push(['Karte',    beleg.summeKarteCent])
  if (beleg.summeSonstigeCent !== 0) zahlungen.push(['Sonstige', beleg.summeSonstigeCent])
  if (zahlungen.length > 0) {
    for (const [label, cent] of zahlungen) {
      add(ep.textLine(zweispaltig(label, formatCent(cent), W)))
    }
    add(trennlinie(W))
  }

  // ----- USt-Aufteilung (nur wenn relevant) -----
  const ustEintraege = ustAufteilung(beleg)
  if (ustEintraege.length > 0) {
    add(ep.textLine('USt-Aufteilung:'))
    for (const e of ustEintraege) {
      add(ep.textLine(`  ${e.label}: Netto ${formatCent(e.netto)} USt ${formatCent(e.ust)}`))
    }
    add(trennlinie(W))
  }

  // ----- QR-Code (RKSV maschinenlesbarer Code) -----
  add(ep.align('center'))
  add(ep.qrCode(beleg.maschinenlesbareCode, qrSizeFuerBreite(W), 'L'))
  add(ep.newline())

  // ----- Footer -----
  add(ep.textLine('Vielen Dank!'))
  add(ep.newline(2))

  // ----- Schneiden -----
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Tischnummern-Etikett (optional mit Gast-Bestell-QR)
// ---------------------------------------------------------------------------

export interface TischEtikettOptionen {
  /** Breite des Druckers in Zeichen */
  breite:      number
  /** Firmenname als kleine Kopfzeile (optional) */
  firmenname?: string | undefined
  /** Gast-Bestell-URL; wenn gesetzt, wird ein QR-Code samt Hinweis gedruckt */
  qrUrl?:      string | undefined
}

/**
 * Ein Tischnummern-Etikett: große fette „Tisch <Nr>"-Zeile, optional darunter
 * ein QR-Code (native ESC/POS) auf die Gast-Bestell-URL. Endet mit Schnitt,
 * damit mehrere Etiketten hintereinander als einzelne Bons herauskommen.
 */
export function baueTischEtikett(tischNummer: string, opts: TischEtikettOptionen): Buffer {
  const W    = opts.breite
  const dots = W >= 42 ? 576 : 384            // Druckbreite in Punkten (80 mm / 58 mm @ 203 dpi)
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }
  const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

  add(ep.init())
  add(ep.selectCodepage(19))      // CP858 (Deutsch + €)
  add(ep.selectInternational(2))   // Deutsch

  add(ep.align('center'))
  if (opts.firmenname) {
    add(ep.textLine(truncate(opts.firmenname.toUpperCase(), W)))
    add(ep.newline())
  }

  const label = truncate(tischNummer, 20)
  void dots

  // „Tisch"-Überschrift — deutlich kleiner als die Nummer, aber gut lesbar (2×2)
  add(ep.align('center'))
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('Tisch'))

  // Tischnummer RIESIG, zentriert (Standard-Modus; Größe dynamisch nach Länge).
  // Bewusst KEIN Page Mode: das Nebeneinander-Layout (ESC L) wurde vom realen
  // TM-T20IV nicht ausgeführt — gestapelt läuft über denselben bewährten Pfad
  // wie der Beleg-QR und druckt zuverlässig.
  const wMul = clamp(Math.floor(W / Math.max(1, label.length)), 1, 6)
  const hMul = Math.min(wMul + 1, 8)
  add(ep.textSize(wMul, hMul))
  add(ep.textLine(label))
  add(ep.textSize(1, 1))
  add(ep.bold(false))

  // Optionaler Gast-Bestell-QR direkt darunter (zentriert)
  if (opts.qrUrl) {
    add(ep.newline())
    add(ep.align('center'))
    add(ep.qrCode(opts.qrUrl, qrSizeFuerBreite(W), 'M'))
    add(ep.textLine('Zum Bestellen scannen'))
  }

  // Branding-Fußzeile
  add(ep.newline())
  add(ep.align('center'))
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Gutschein-Bon
// ---------------------------------------------------------------------------

export interface GutscheinBonOptionen {
  breite:      number   // Zeichen pro Zeile (42 = 80 mm, 32 = 58 mm)
  firmenname?: string
  code:        string   // z. B. "GS-A3B7-X2Y9"
  nummer:      number
  /** ISO-Zeitpunkt der Ausstellung */
  datum:       string
  betragCent:  number
  /** aktueller Restwert; bei frischen Gutscheinen == betragCent */
  restCent:    number
  /** optionales Ablaufdatum (YYYY-MM-DD) */
  gueltigBis?: string | null
}

/**
 * Gutschein als ESC/POS-Bon: Wert riesig, Code fett + als QR (Inhalt = purer
 * Code — Scanner/Kamera tippen ihn direkt ins Einlöse-Feld). Gestapeltes
 * Standard-Modus-Layout (kein Page Mode — TM-T20IV-Merksatz).
 */
export function baueGutscheinBon(opts: GutscheinBonOptionen): Buffer {
  const W = opts.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }
  const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

  add(ep.init())
  add(ep.selectCodepage(19))      // CP858 (Deutsch + €)
  add(ep.selectInternational(2))  // Deutsch

  add(ep.align('center'))
  if (opts.firmenname) {
    add(ep.bold(true))
    add(ep.textLine(truncate(opts.firmenname, W)))
    add(ep.bold(false))
    add(ep.newline())
  }

  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('GUTSCHEIN'))
  add(ep.textSize(1, 1))
  add(ep.bold(false))
  add(ep.newline())

  // Wert RIESIG (dynamische Größe nach Textlänge, wie beim Tisch-Etikett)
  const wert = formatCent(opts.betragCent)
  const wMul = clamp(Math.floor(W / Math.max(1, wert.length)), 1, 4)
  add(ep.bold(true))
  add(ep.textSize(wMul, Math.min(wMul + 1, 6)))
  add(ep.textLine(wert))
  add(ep.textSize(1, 1))
  add(ep.bold(false))

  // Teileingelöst: Restwert deutlich ausweisen
  if (opts.restCent !== opts.betragCent) {
    add(ep.newline())
    add(ep.bold(true))
    add(ep.textLine(`Restwert: ${formatCent(opts.restCent)}`))
    add(ep.bold(false))
  }

  // Code fett + doppelt groß (sofern er in die Zeile passt)
  add(ep.newline())
  const code = truncate(opts.code, W)
  const cMul = clamp(Math.floor(W / Math.max(1, code.length)), 1, 2)
  add(ep.bold(true))
  add(ep.textSize(cMul, cMul))
  add(ep.textLine(code))
  add(ep.textSize(1, 1))
  add(ep.bold(false))

  // QR mit dem puren Code — an der Kasse abscannbar
  add(ep.newline())
  add(ep.qrCode(opts.code, qrSizeFuerBreite(W), 'M'))
  add(ep.textLine('Zum Einloesen scannen'))

  add(ep.newline())
  add(ep.textLine(`Nr. ${opts.nummer} · ${formatDatum(opts.datum)}`))
  if (opts.gueltigBis) {
    add(ep.textLine(`Gültig bis ${formatDatumNur(opts.gueltigBis)}`))
  }

  // Branding-Fußzeile
  add(ep.newline())
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Z-Bon (Tagesabschluss)
// ---------------------------------------------------------------------------

export interface ZBonOptionen {
  kassenbuch?:    KassenbuchResponse | null | undefined
  belegFusstext?: string | null | undefined
}

export function baueZBon(
  ta:      Tagesabschluss,
  mandant: MandantInfo,
  kontext: DruckerKontext,
  opts:    ZBonOptionen = {},
): Buffer {
  const W = kontext.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  // Kopf
  add(ep.align('center'))
  add(ep.font({ bold: true, doubleHeight: true, doubleWidth: true }))
  add(ep.textLine(truncate(mandant.firmenname.toUpperCase(), Math.floor(W / 2))))
  add(ep.font())
  if (!istSteuernummer(mandant.uid)) add(ep.textLine(mandant.uid))
  add(ep.textLine(`Kasse: ${mandant.kassenId}`))
  add(ep.newline())

  // Titel
  add(ep.font({ bold: true }))
  add(ep.textLine('TAGESABSCHLUSS (Z-BON)'))
  add(ep.font())
  add(ep.textLine(formatDatumNur(ta.datum)))
  // Verschobener Tagesbeginn: den Zeitraum ausschreiben (sonst bleibt der Bon wie er war)
  if (ta.zeitraum) {
    const grenze = (iso: string): string => {
      const w = wienerZeit(new Date(iso))
      return `${formatDatumNur(w.datum)} ${w.hm}`
    }
    add(ep.textLine('Geschäftstag:'))
    add(ep.textLine(`von ${grenze(ta.zeitraum.von)}`))
    add(ep.textLine(`bis ${grenze(ta.zeitraum.bis)}`))
  }
  add(trennlinie(W))

  // Abschnittsüberschrift: fett, linksbündig
  const abschnitt = (titel: string): void => {
    add(ep.align('left'))
    add(ep.font({ bold: true }))
    add(ep.textLine(titel))
    add(ep.font())
  }

  // Beleganzahl
  abschnitt('BELEGE')
  add(ep.textLine(zweispaltig('Barzahlungsbelege', String(ta.anzahlBarzahlungsbelege), W)))
  if (ta.anzahlStornobelege > 0) {
    add(ep.textLine(zweispaltig('Stornobelege', String(ta.anzahlStornobelege), W)))
  }
  add(trennlinie(W))

  // Netto-Umsatz (nur doppelte Höhe → volle Breite W, Betrag steht rechtsbündig)
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(zweispaltig('NETTO-UMSATZ', formatCent(ta.nettoUmsatzCent), W)))
  add(ep.font())
  add(trennlinie(W))

  // Zahlungsarten
  abschnitt('ZAHLUNGSARTEN')
  if (ta.barCent !== 0)      add(ep.textLine(zweispaltig('Bar',      formatCent(ta.barCent),      W)))
  if (ta.karteCent !== 0)    add(ep.textLine(zweispaltig('Karte',    formatCent(ta.karteCent),    W)))
  if (ta.sonstigCent !== 0)  add(ep.textLine(zweispaltig('Sonstige', formatCent(ta.sonstigCent),  W)))
  add(trennlinie(W))

  // MwSt-Aufteilung: pro Satz eine Überschrift, darunter Netto/USt/Brutto
  // untereinander — in einer Zeile wäre es breiter als der Bon und bräche um.
  if (ta.mwst.length > 0) {
    abschnitt('USt-AUFTEILUNG')
    for (const z of ta.mwst) {
      add(ep.textLine(truncate(z.label, W)))
      add(ep.textLine(zweispaltig('  Netto',  formatCent(z.nettoCent),  W)))
      add(ep.textLine(zweispaltig('  USt',    formatCent(z.ustCent),    W)))
      add(ep.textLine(zweispaltig('  Brutto', formatCent(z.bruttoCent), W)))
    }
    add(trennlinie(W))
  }

  // Kassenbuch (optional)
  const kb = opts.kassenbuch
  if (kb && kb.buchungen.length > 0) {
    add(ep.align('left'))
    add(ep.font({ bold: true }))
    add(ep.textLine('KASSENBUCH'))
    add(ep.font())
    add(ep.textLine(zweispaltig('Einlagen',  formatCent(kb.einlagenCent),  W)))
    add(ep.textLine(zweispaltig('Entnahmen', formatCent(kb.entnahmenCent), W)))
    add(ep.font({ bold: true }))
    add(ep.textLine(zweispaltig('Saldo', (kb.saldoCent >= 0 ? '+' : '') + formatCent(kb.saldoCent), W)))
    add(ep.font())
    add(trennlinie(W))
    for (const b of kb.buchungen) {
      const art = b.typ === 'einlage' ? 'Einl' : 'Entn'
      const betrag = (b.typ === 'einlage' ? '+' : '-') + formatCent(b.betragCent)
      const zeile = `${art} ${b.grund ? truncate(b.grund, W - betrag.length - 6) : ''}`
      add(ep.textLine(zweispaltig(zeile, betrag, W)))
    }
    add(trennlinie(W))
  }

  // Belegfußtext (optional)
  if (opts.belegFusstext?.trim()) {
    add(ep.align('center'))
    // Zeilenumbruch auf Druckerbreite
    const worte = opts.belegFusstext.trim().split(/\s+/)
    const zeilen: string[] = []
    let aktZeile = ''
    for (const wort of worte) {
      if (aktZeile.length === 0) {
        aktZeile = wort
      } else if (aktZeile.length + 1 + wort.length <= W) {
        aktZeile += ' ' + wort
      } else {
        zeilen.push(aktZeile)
        aktZeile = wort
      }
    }
    if (aktZeile) zeilen.push(aktZeile)
    for (const z of zeilen) add(ep.textLine(z))
    add(trennlinie(W))
  }

  // Druckzeitpunkt
  add(ep.align('center'))
  add(ep.textLine(`Gedruckt: ${formatDatum(new Date().toISOString())}`))
  add(ep.newline(2))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Bericht (generisch aus Tabellenzeilen)
// ---------------------------------------------------------------------------

/**
 * Druckt eine Berichts-Tabelle (erste Zeile = Überschriften). Bis 2 Spalten steht
 * jede Zeile links/rechts in einer Druckzeile; ab 3 Spalten bekommt jede Zeile
 * einen Block: Bezeichnung fett, darunter „Spalte … Wert“ untereinander
 * (eine breite Tabelle würde auf 32/42 Zeichen umbrechen).
 */
export function baueBerichtBon(
  bericht: { titel: string; zeitraum?: string | undefined; kassen?: string | undefined; zeilen: string[][] },
  mandant: { firmenname: string; kassenId: string },
  kontext: DruckerKontext,
): Buffer {
  const W = kontext.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }
  // Der Druckerzeichensatz kennt „€“ nicht sicher — wie überall ausschreiben
  const t = (s: string): string => s.replace(/€/g, 'EUR').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim()

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  add(ep.align('center'))
  add(ep.font({ bold: true }))
  add(ep.textLine(truncate(mandant.firmenname.toUpperCase(), W)))
  add(ep.font())
  // Die Kasse, an der gedruckt wird, ist nicht die des Berichts: umfasst er andere oder alle
  // Kassen, steht deren Name im Kopf (sonst bliebe nur die ID der Druck-Kasse stehen).
  if (bericht.kassen) {
    const woerter = `Kasse: ${t(bericht.kassen)}`.split(' ')
    let zeile = ''
    for (const w of woerter) {
      if (zeile && (zeile + ' ' + w).length > W) { add(ep.textLine(zeile)); zeile = w } else zeile = zeile ? `${zeile} ${w}` : w
    }
    if (zeile) add(ep.textLine(zeile))
  } else {
    add(ep.textLine(`Kasse: ${mandant.kassenId}`))
  }
  add(ep.newline())
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(truncate(t(bericht.titel).toUpperCase(), W)))
  add(ep.font())
  if (bericht.zeitraum) add(ep.textLine(truncate(t(bericht.zeitraum), W)))
  add(trennlinie(W))

  add(ep.align('left'))
  const [kopf = [], ...daten] = bericht.zeilen.map(z => z.map(t))
  if (daten.length === 0) {
    add(ep.align('center'))
    add(ep.textLine('Keine Daten'))
  } else if (kopf.length <= 2) {
    add(ep.font({ bold: true }))
    add(ep.textLine(zweispaltig(kopf[0] ?? '', kopf[1] ?? '', W)))
    add(ep.font())
    for (const z of daten) add(ep.textLine(zweispaltig(z[0] ?? '', z[1] ?? '', W)))
    add(trennlinie(W))
  } else {
    for (const z of daten) {
      // Bezeichnung = erste Zelle mit Buchstaben (Rang-/Leerspalten überspringen)
      const labelIdx = Math.max(0, z.findIndex(c => /\p{L}/u.test(c)))
      add(ep.font({ bold: true }))
      add(ep.textLine(truncate(z[labelIdx] ?? '', W)))
      add(ep.font())
      z.forEach((wert, i) => {
        // Rang-Spalte (Nummerierung) ist auf dem Bon überflüssig
        if (i === labelIdx || wert === '' || kopf[i] === 'Rang') return
        add(ep.textLine(zweispaltig(`  ${kopf[i] ?? ''}`, wert, W)))
      })
      add(trennlinie(W))
    }
  }

  add(ep.align('center'))
  add(ep.textLine(`Gedruckt: ${formatDatum(new Date().toISOString())}`))
  add(ep.newline(2))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Layout-Helfer
// ---------------------------------------------------------------------------

/** Voller Trennstrich aus '-' */
function trennlinie(breite: number): Buffer {
  return ep.textLine('-'.repeat(breite))
}

/** Links-Rechts: 'links            rechts' */
export function zweispaltig(links: string, rechts: string, breite: number): string {
  const verfuegbar = breite - rechts.length - 1
  if (verfuegbar < 1) return `${links} ${rechts}`
  const links_ = truncate(links, verfuegbar)
  const lueck  = ' '.repeat(Math.max(1, breite - links_.length - rechts.length))
  return `${links_}${lueck}${rechts}`
}

function truncate(s: string, maxLen: number): string {
  return s.length <= maxLen ? s : s.slice(0, Math.max(0, maxLen - 1)) + '…'
}

/**
 * `TT.MM.JJJJ hh:mm` in Wiener Ortszeit — NICHT in der Zeitzone des Prozesses:
 * ein Container ohne `TZ` läuft in UTC, und auf dem Bon stünde die Uhrzeit 1 bis
 * 2 Stunden daneben (um Mitternacht auch der falsche Tag).
 */
function formatDatum(iso: string): string {
  const w = wienerZeit(new Date(iso))
  const [j, m, t] = w.datum.split('-')
  return `${t}.${m}.${j} ${w.hm}`
}

function formatDatumNur(datum: string): string {
  // datum = YYYY-MM-DD
  const [y, m, d] = datum.split('-')
  return `${d}.${m}.${y}`
}

function formatMenge(m: number): string {
  return Number.isInteger(m) ? m.toString() : m.toFixed(2).replace('.', ',')
}

function formatCent(c: number): string {
  const sign = c < 0 ? '-' : ''
  const abs  = Math.abs(c)
  const euro = Math.floor(abs / 100)
  const rest = abs % 100
  return `${sign}${euro},${rest.toString().padStart(2, '0')} EUR`
}

/** QR-Code-Modulgröße abhängig von Papierbreite */
function qrSizeFuerBreite(breite: number): number {
  return breite >= 42 ? 6 : 4
}

// ---------------------------------------------------------------------------
// Belegzweig: Lieferschein- und Rechnungs-Bon
// ---------------------------------------------------------------------------

export type BelegzweigPosition = AngebotPosition

export interface KundeBlock {
  bezeichnung: string
  strasse?:    string | undefined
  plz?:        string | undefined
  ort?:        string | undefined
  uid?:        string | undefined
}

function kundeZeilen(add: (b: Buffer) => void, kunde: KundeBlock | undefined, W: number): void {
  if (!kunde) return
  add(ep.textLine(truncate(kunde.bezeichnung, W)))
  if (kunde.strasse) add(ep.textLine(truncate(kunde.strasse, W)))
  const ortZeile = [kunde.plz, kunde.ort].filter(Boolean).join(' ')
  if (ortZeile) add(ep.textLine(truncate(ortZeile, W)))
  if (kunde.uid) add(ep.textLine(`UID: ${truncate(kunde.uid, W - 5)}`))
}

/** Positionszeilen mit Menge, Bezeichnung, Zeilensumme + optionalen Seriennummern */
function positionsZeilen(
  add: (b: Buffer) => void,
  positionen: BelegzweigPosition[],
  W: number,
  mitPreisen: boolean,
): void {
  for (const p of positionen) {
    const menge = formatMenge(p.menge)
    if (mitPreisen) {
      add(ep.textLine(truncate(`${menge}x ${p.bezeichnung}`, W)))
      add(ep.textLine(zweispaltig(
        `   à ${formatCent(einzelpreis(p))}${p.rabattProzent ? ` -${formatRabatt(p.rabattProzent)}` : ''}`,
        formatCent(einzelbetrag(p)),
        W,
      )))
    } else {
      add(ep.textLine(zweispaltig(truncate(p.bezeichnung, W - 6), `${menge} ${p.einheit ? truncate(p.einheit, 4) : 'St'}`, W)))
    }
    for (const sn of p.seriennummern ?? []) {
      add(ep.textLine(truncate(`   SN: ${sn}`, W)))
    }
  }
}

export interface LieferscheinBonOptionen {
  breite:      number
  firmenname?: string
  uid?:        string
  nummer:      number
  /** ISO-Zeitpunkt */
  datum:       string
  angebotNummer?: number | undefined
  auftragNummer?: number | undefined
  kunde?:      KundeBlock | undefined
  positionen:  BelegzweigPosition[]
  notiz?:      string | undefined
}

/**
 * Lieferschein als Bon: Mengen + Seriennummern im Vordergrund, KEINE Preise
 * (Lieferschein ist ein Warenbegleitpapier — abgerechnet wird über die Rechnung).
 */
export function baueLieferscheinBon(opts: LieferscheinBonOptionen): Buffer {
  const W = opts.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  add(ep.align('center'))
  if (opts.firmenname) add(ep.textLine(truncate(opts.firmenname, W)))
  if (uidZeile(opts.uid)) add(ep.textLine(uidZeile(opts.uid)))
  add(ep.newline())
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('LIEFERSCHEIN'))
  add(ep.textSize(1, 1))
  add(ep.textLine(formatBelegnummer('lieferschein', opts.nummer)))
  add(ep.bold(false))
  add(ep.textLine(formatDatum(opts.datum)))
  if (opts.auftragNummer !== undefined) {
    add(ep.textLine(`zu Auftrag ${formatBelegnummer('auftrag', opts.auftragNummer)}`))
  } else if (opts.angebotNummer !== undefined) {
    add(ep.textLine(`zu Angebot ${formatBelegnummer('angebot', opts.angebotNummer)}`))
  }
  add(trennlinie(W))

  add(ep.align('left'))
  if (opts.kunde) {
    kundeZeilen(add, opts.kunde, W)
    add(trennlinie(W))
  }

  positionsZeilen(add, opts.positionen, W, false)
  add(trennlinie(W))
  add(ep.textLine(zweispaltig('Positionen', String(opts.positionen.length), W)))

  if (opts.notiz) {
    add(ep.newline())
    add(ep.textLine(truncate(opts.notiz, W)))
  }

  add(ep.newline())
  add(ep.align('center'))
  add(ep.textLine('Ware erhalten:'))
  add(ep.newline(2))
  add(ep.textLine('_'.repeat(Math.min(W - 4, 28))))
  add(ep.textLine('Datum, Unterschrift'))
  add(ep.newline())
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())
  return Buffer.concat(parts)
}

export interface RechnungBonOptionen {
  breite:      number
  firmenname?: string
  uid?:        string
  nummer:      number
  /** ISO-Zeitpunkt */
  datum:       string
  kunde?:      KundeBlock | undefined
  /** Positionen aller enthaltenen Lieferscheine, zusammengeführt */
  positionen:  BelegzweigPosition[]
  /** Enthaltene Lieferschein-Nummern (Referenzblock) */
  lieferscheinNummern: number[]
  gesamtbetragCent: number
}

/**
 * Sammelrechnung als Bon: Positionen mit Preisen, USt-Aufteilung, Gesamtbetrag.
 * Hinweis: KEIN RKSV-Beleg (das ist der Barzahlungsbeleg der Kasse) — dies ist
 * die Ausgangsrechnung des Angebot→Lieferschein→Rechnung-Zweigs.
 */
export function baueRechnungBon(opts: RechnungBonOptionen): Buffer {
  const W = opts.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  add(ep.align('center'))
  if (opts.firmenname) add(ep.textLine(truncate(opts.firmenname, W)))
  if (uidZeile(opts.uid)) add(ep.textLine(uidZeile(opts.uid)))
  add(ep.newline())
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('RECHNUNG'))
  add(ep.textSize(1, 1))
  add(ep.textLine(formatBelegnummer('rechnung', opts.nummer)))
  add(ep.bold(false))
  add(ep.textLine(formatDatumNur(wienerZeit(new Date(opts.datum)).datum)))
  add(trennlinie(W))

  add(ep.align('left'))
  if (opts.kunde) {
    kundeZeilen(add, opts.kunde, W)
    add(trennlinie(W))
  }

  positionsZeilen(add, opts.positionen, W, true)
  add(trennlinie(W))

  // USt-Aufteilung aus den Positionen
  for (const satz of new Set(opts.positionen.map(p => p.mwstSatz))) {
    for (const z of berechneSteueraufteilungVonPositionen(opts.positionen.filter(p => p.mwstSatz === satz))) {
      add(ep.textLine(`${MWST_LABELS[satz]}: Netto ${formatCent(z.nettoCent)} USt ${formatCent(z.ustCent)}`))
    }
  }

  add(ep.newline())
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine(zweispaltig('SUMME', formatCent(opts.gesamtbetragCent), Math.floor(W / 2))))
  add(ep.textSize(1, 1))
  add(ep.bold(false))

  if (opts.lieferscheinNummern.length > 0) {
    add(ep.newline())
    add(ep.textLine('Enthaltene Lieferscheine:'))
    add(ep.textLine(truncate(
      opts.lieferscheinNummern.map(n => formatBelegnummer('lieferschein', n)).join(', '), W * 2)))
  }

  add(ep.newline())
  add(ep.align('center'))
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())
  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Inventur-Protokoll (kompakt: nur Abweichungen — Vollprotokoll gibt es als CSV/A4)
// ---------------------------------------------------------------------------

export interface InventurBonOptionen {
  breite:      number
  firmenname?: string
  bezeichnung: string
  /** ISO-Zeitpunkt (Abschluss bzw. Druckzeitpunkt bei Zwischenstand) */
  datum:       string
  erstelltVon: string
  zwischenstand?: boolean
  /** NUR Positionen mit Abweichung (Aufrufer filtert) */
  abweichungen: Array<{ bezeichnung: string; sollMenge: number; istMenge: number }>
  gesamtPositionen: number
  gezaehlt:         number
}

export function baueInventurBon(opts: InventurBonOptionen): Buffer {
  const W = opts.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  add(ep.align('center'))
  if (opts.firmenname) { add(ep.textLine(truncate(opts.firmenname, W))) }
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('INVENTUR'))
  add(ep.textSize(1, 1))
  add(ep.bold(false))
  add(ep.textLine(truncate(opts.bezeichnung, W)))
  if (opts.zwischenstand) add(ep.textLine('(Zwischenstand)'))
  add(ep.textLine(`${formatDatum(opts.datum)} · ${truncate(opts.erstelltVon, 20)}`))
  add(trennlinie(W))

  add(ep.align('left'))
  if (opts.abweichungen.length === 0) {
    add(ep.textLine('Keine Abweichungen — Bestand stimmt.'))
  } else {
    add(ep.bold(true))
    add(ep.textLine('Abweichungen:'))
    add(ep.bold(false))
    for (const a of opts.abweichungen) {
      const diff = a.istMenge - a.sollMenge
      add(ep.textLine(truncate(a.bezeichnung, W)))
      add(ep.textLine(zweispaltig(
        `  Soll ${formatMenge(a.sollMenge)} · Ist ${formatMenge(a.istMenge)}`,
        `${diff > 0 ? '+' : ''}${formatMenge(diff)}`,
        W,
      )))
    }
  }
  add(trennlinie(W))
  add(ep.textLine(zweispaltig('Positionen', String(opts.gesamtPositionen), W)))
  add(ep.textLine(zweispaltig('Gezählt', String(opts.gezaehlt), W)))
  add(ep.textLine(zweispaltig('Abweichungen', String(opts.abweichungen.length), W)))
  add(ep.newline())
  add(ep.align('center'))
  add(ep.textLine('Vollprotokoll: CSV/A4-Export'))
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())
  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Wareneingangs-Bon
// ---------------------------------------------------------------------------

export interface WareneingangBonOptionen {
  breite:      number
  firmenname?: string
  lieferant?:  string
  /** ISO-Zeitpunkt der Erfassung */
  datum:       string
  erfasstVon:  string
  positionen:  Array<{ bezeichnung: string; menge: number }>
}

export function baueWareneingangBon(opts: WareneingangBonOptionen): Buffer {
  const W = opts.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  add(ep.align('center'))
  if (opts.firmenname) { add(ep.textLine(truncate(opts.firmenname, W))) }
  add(ep.bold(true))
  add(ep.textSize(2, 2))
  add(ep.textLine('WARENEINGANG'))
  add(ep.textSize(1, 1))
  add(ep.bold(false))
  if (opts.lieferant) add(ep.textLine(`Lieferant: ${truncate(opts.lieferant, W - 11)}`))
  add(ep.textLine(`${formatDatum(opts.datum)} · ${truncate(opts.erfasstVon, 20)}`))
  add(trennlinie(W))

  add(ep.align('left'))
  for (const p of opts.positionen) {
    add(ep.textLine(zweispaltig(truncate(p.bezeichnung, W - 8), `+${formatMenge(p.menge)}`, W)))
  }
  add(trennlinie(W))
  add(ep.textLine(zweispaltig('Positionen', String(opts.positionen.length), W)))
  add(ep.newline())
  add(ep.align('center'))
  add(ep.textLine('powered by s/e smarte events'))

  add(ep.newline(4))
  add(ep.cut())
  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Kassensturz-Bon
// ---------------------------------------------------------------------------

export interface KassensturzDruckDaten {
  datum:          string   // YYYY-MM-DD
  kassenId:       string
  firmenname:     string
  stueck:         { label: string; anzahl: number; summeCent: number }[]
  istCent:        number
  startgeldCent:  number
  sollCent:       number
  differenzCent:  number
}

export function baueKassensturzBon(
  d:      KassensturzDruckDaten,
  kontext: DruckerKontext,
): Buffer {
  const W    = kontext.breite
  const parts: Buffer[] = []
  const add  = (b: Buffer) => parts.push(b)

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  // Kopf
  add(ep.align('center'))
  add(ep.font({ bold: true }))
  add(ep.textLine(truncate(d.firmenname.toUpperCase(), W)))
  add(ep.font())
  add(ep.textLine(`Kasse: ${d.kassenId}`))
  add(ep.newline())
  add(ep.font({ bold: true }))
  add(ep.textLine('KASSENSTURZ'))
  add(ep.font())
  add(ep.textLine(formatDatumNur(d.datum)))
  add(trennlinie(W))

  // Stückelung
  add(ep.align('left'))
  const aktiveStueck = d.stueck.filter(s => s.anzahl > 0)
  if (aktiveStueck.length > 0) {
    add(ep.textLine('STUECKELUNG:'))
    for (const s of aktiveStueck) {
      const zeile = `${s.label} x${s.anzahl}`
      add(ep.textLine(zweispaltig(zeile, formatCent(s.summeCent), W)))
    }
    add(trennlinie(W))
  }

  // Ergebnis
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(zweispaltig('IST', formatCent(d.istCent), Math.floor(W / 2))))
  add(ep.font())

  if (d.startgeldCent > 0) {
    add(ep.textLine(zweispaltig('  davon Startgeld', formatCent(d.startgeldCent), W)))
  }
  add(ep.textLine(zweispaltig('SOLL', formatCent(d.sollCent), W)))
  add(trennlinie(W))

  // Differenz
  add(ep.align('center'))
  if (d.differenzCent === 0) {
    add(ep.font({ bold: true }))
    add(ep.textLine('Kassensturz ausgeglichen'))
    add(ep.font())
  } else if (d.differenzCent > 0) {
    add(ep.textLine(zweispaltig('Ueberschuss', formatCent(d.differenzCent), W)))
  } else {
    add(ep.font({ bold: true }))
    add(ep.textLine(zweispaltig('FEHLBETRAG', formatCent(Math.abs(d.differenzCent)), W)))
    add(ep.font())
  }

  add(trennlinie(W))
  add(ep.textLine(`Gedruckt: ${formatDatum(new Date().toISOString())}`))
  add(ep.newline(2))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// Kassenbuch-Bon
// ---------------------------------------------------------------------------

export function baueKassenbuchBon(
  kb:      KassenbuchResponse,
  mandant: { firmenname: string; kassenId: string },
  kontext: DruckerKontext,
): Buffer {
  const W = kontext.breite
  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  // Kopf
  add(ep.align('center'))
  add(ep.font({ bold: true }))
  add(ep.textLine(truncate(mandant.firmenname.toUpperCase(), W)))
  add(ep.font())
  add(ep.textLine(`Kasse: ${mandant.kassenId}`))
  add(ep.newline())
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine('KASSENBUCH'))
  add(ep.font())
  const vonStr = formatDatumNur(kb.von)
  const bisStr = formatDatumNur(kb.bis)
  add(ep.textLine(kb.von === kb.bis ? vonStr : `${vonStr} - ${bisStr}`))
  add(trennlinie(W))

  // Übersicht
  add(ep.align('left'))
  add(ep.textLine(zweispaltig('Einlagen',  formatCent(kb.einlagenCent),  W)))
  add(ep.textLine(zweispaltig('Entnahmen', formatCent(kb.entnahmenCent), W)))
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(zweispaltig('SALDO', (kb.saldoCent >= 0 ? '+' : '') + formatCent(kb.saldoCent), Math.floor(W / 2))))
  add(ep.font())
  add(trennlinie(W))

  // Buchungsliste
  if (kb.buchungen.length === 0) {
    add(ep.align('center'))
    add(ep.textLine('Keine Buchungen'))
  } else {
    for (const b of kb.buchungen) {
      const art    = b.typ === 'einlage' ? 'Einl.' : 'Entn.'
      const betrag = (b.typ === 'einlage' ? '+' : '-') + formatCent(b.betragCent)
      // Erste Zeile: Art + Betrag
      add(ep.textLine(zweispaltig(`${art} ${formatDatumNur(b.datum)}`, betrag, W)))
      // Zweite Zeile: Grund (eingerückt), falls vorhanden
      if (b.grund) {
        add(ep.textLine(`  ${truncate(b.grund, W - 2)}`))
      }
    }
    add(trennlinie(W))
  }

  add(ep.align('center'))
  add(ep.textLine(`Gedruckt: ${formatDatum(new Date().toISOString())}`))
  add(ep.newline(2))
  add(ep.cut())

  return Buffer.concat(parts)
}

// ---------------------------------------------------------------------------
// USt-Aufteilung berechnen
// ---------------------------------------------------------------------------

interface UStEintrag {
  label: string
  netto: number
  ust:   number
}

function ustAufteilung(beleg: BelegResponse): UStEintrag[] {
  const eintraege: UStEintrag[] = []
  const saetze: [MwStSatz, number][] = [
    ['normal',      beleg.betraege.normal],
    ['ermaessigt1', beleg.betraege.ermaessigt1],
    ['ermaessigt2', beleg.betraege.ermaessigt2],
    ['ermaessigt3', beleg.betraege.ermaessigt3 ?? 0],
    ['null',        beleg.betraege.null],
    ['besonders',   beleg.betraege.besonders],
  ]
  for (const [satz, brutto] of saetze) {
    if (brutto === 0) continue
    const prozent = MWST_SAETZE[satz]
    // Brutto = Netto + USt = Netto * (1 + p/100)
    const netto = Math.round(brutto / (1 + prozent / 100))
    const ust   = brutto - netto
    eintraege.push({
      label: MWST_LABELS[satz],
      netto,
      ust,
    })
  }
  return eintraege
}

// ---------------------------------------------------------------------------
// Lieferbestellungs-Bon
// ---------------------------------------------------------------------------

/**
 * Erstellt einen ESC/POS-Bon für eine eingehende Lieferbestellung.
 *
 *   ┌────────────────────────────┐
 *   │  FIRMENNAME                │
 *   │  UID                       │
 *   │  ──────────                │
 *   │  LIEFERBESTELLUNG          │
 *   │  Lieferando  #EXT-123      │
 *   │  15.01.2025  14:32         │
 *   │  ──────────                │
 *   │  Max Mustermann            │
 *   │  Tel: +43 123 456 789      │
 *   │  Adr: Musterstr. 1, Wien   │
 *   │  ──────────                │
 *   │  2x Margherita      12,00  │
 *   │    Notiz: ohne Oliven      │
 *   │  1x Cola             2,50  │
 *   │  ──────────                │
 *   │  GESAMT             14,50  │
 *   │  ──────────                │
 *   │  Notiz: bitte klingeln     │
 *   └────────────────────────────┘
 */
export function baueLieferbestellungBon(
  bestellung: LieferbestellungResponse,
  mandant:    MandantInfo,
  kontext:    DruckerKontext,
): Buffer {
  const W = kontext.breite

  const parts: Buffer[] = []
  const add = (b: Buffer): void => { parts.push(b) }

  add(ep.init())
  add(ep.selectCodepage(19))
  add(ep.selectInternational(2))

  // ----- Kopf -----
  add(ep.align('center'))
  add(ep.font({ bold: true, doubleHeight: true, doubleWidth: true }))
  add(ep.textLine(truncate(mandant.firmenname.toUpperCase(), Math.floor(W / 2))))
  add(ep.font())
  if (!istSteuernummer(mandant.uid)) add(ep.textLine(mandant.uid))
  add(ep.newline())

  // ----- Typ -----
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine('LIEFERBESTELLUNG'))
  add(ep.font())
  const providerLabel = LIEFERBESTELLUNG_PROVIDER_LABELS[bestellung.provider] ?? bestellung.provider
  add(ep.textLine(`${providerLabel}  #${bestellung.externeId}`))
  add(ep.textLine(formatDatum(bestellung.createdAt)))
  add(trennlinie(W))

  // ----- Kundendaten -----
  add(ep.align('left'))
  if (bestellung.lieferName)    add(ep.textLine(bestellung.lieferName))
  if (bestellung.lieferTelefon) add(ep.textLine(`Tel: ${bestellung.lieferTelefon}`))
  if (bestellung.lieferAdresse) add(ep.textLine(`Adr: ${truncate(bestellung.lieferAdresse, W - 5)}`))
  if (bestellung.lieferName || bestellung.lieferTelefon || bestellung.lieferAdresse) {
    add(trennlinie(W))
  }

  // ----- Positionen -----
  for (const p of bestellung.positionen) {
    const mengeStr = `${p.menge}x ${p.bezeichnung}`
    const preisStr = formatCent(p.einzelpreisBreuttoCent * p.menge)
    add(ep.textLine(zweispaltig(mengeStr, preisStr, W)))
    if (p.notiz) {
      add(ep.textLine(`  Notiz: ${truncate(p.notiz, W - 9)}`))
    }
  }
  add(trennlinie(W))

  // ----- Gesamt -----
  // Volle Breite W (nur doppelte Höhe, normale Zeichenbreite) → Betrag rechtsbündig.
  add(ep.font({ bold: true, doubleHeight: true }))
  add(ep.textLine(zweispaltig('GESAMT', formatCent(bestellung.gesamtbetragCent), W)))
  add(ep.font())

  // ----- Bestellnotiz -----
  if (bestellung.notiz) {
    add(trennlinie(W))
    add(ep.align('left'))
    add(ep.textLine(`Notiz: ${truncate(bestellung.notiz, W - 7)}`))
  }

  add(ep.newline(2))
  add(ep.cut())

  return Buffer.concat(parts)
}
