/**
 * Bestell-PDF (A4) einer Einkaufsbestellung — geht an den Lieferanten.
 *
 * Derselbe Aufbau wie die Auftragsbelege im Frontend (lib/beleg-brief.ts): Logo und Firma rechts oben, Anschrift im
 * Fensterbereich, Titel mit Nummer, Belegdaten,
 * Positionstabelle (Pos., Art.-Nr. beim Lieferanten, Bezeichnung, Menge, EK netto, Summe), Gesamtsumme,
 * Bemerkung, Zahlungsbedingung, Fußtext. Schrift Helvetica (WinAnsi: Umlaute und „€" sind abgedeckt).
 * Seitenumbruch mit wiederholtem Tabellenkopf.
 */

import { formatiereIban, uidZeile } from '@kassa/shared'
import PDFDocument from 'pdfkit'
import type { EinkaufBestellung } from '@kassa/shared'

export interface BestellPdfFirma {
  firmenname: string
  uid?:       string | null
  kopftext?:  string | null
  fusstext?:  string | null
  /** Data-URLs; pdfkit kann PNG und JPEG */
  logo?:      string | null
  siegel?:    string | null
  briefkopfname?: string | null
  bankname?:  string | null
  iban?:      string | null
  bic?:       string | null
}

export interface BestellPdfLieferant {
  name:               string
  kontakt?:           string | null
  strasse?:           string | null
  plz?:               string | null
  ort?:               string | null
  land?:              string | null
  uid?:               string | null
  /** Unsere Kundennummer beim Lieferanten */
  kundennummer?:      string | null
  zahlungsbedingung?: string | null
}

const MM = 72 / 25.4
const SEITE_B = 210 * MM
const SEITE_H = 297 * MM
const RAND = 20 * MM
const INHALT_B = SEITE_B - RAND - 10 * MM

/** 1250 → „12,50 €" (Tausenderpunkte) */
export function formatEuro(cent: number): string {
  const neg = cent < 0
  const abs = Math.abs(cent)
  const euro = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const rest = String(abs % 100).padStart(2, '0')
  return `${neg ? '-' : ''}${euro},${rest} €`
}

/** YYYY-MM-DD bzw. ISO-Zeitpunkt → 31.12.2026 (Wiener Zeit für Zeitpunkte) */
export function formatDatum(wert: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(wert)) {
    const [j, m, t] = wert.split('-')
    return `${t}.${m}.${j}`
  }
  return new Intl.DateTimeFormat('de-AT', { timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(wert))
}

export async function erzeugeBestellungPdf(
  bestellung: EinkaufBestellung, firma: BestellPdfFirma, lieferant: BestellPdfLieferant,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margins: { top: RAND, left: RAND, right: 0, bottom: 0 }, bufferPages: true,   // Seiten bricht nur der Code um
    info: { Title: `Bestellung ${bestellung.nummer}`, Author: firma.firmenname, Creator: 'Kassa' },
  })
  const teile: Buffer[] = []
  doc.on('data', (b: Buffer) => teile.push(b))
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(teile)))
    doc.on('error', reject)
  })

  const schwarz = '#000000'
  const linie = (yy: number, dicke = 0.6) => doc.moveTo(RAND, yy).lineTo(RAND + INHALT_B, yy).lineWidth(dicke).strokeColor(schwarz).stroke()
  const bild = (url: string | null | undefined, yMm: number, bMm: number, hMm: number): void => {
    const m = /^data:image\/(?:png|jpeg);base64,(.+)$/.exec(url ?? '')
    if (!m) return
    try { doc.image(Buffer.from(m[1]!, 'base64'), (197 - bMm) * MM, yMm * MM, { fit: [bMm * MM, hMm * MM], align: 'right' }) }
    catch { /* Ein unlesbares Bild darf die Bestellung nicht verhindern */ }
  }

  // ---- Fußzeile: Höhe zuerst, sie begrenzt die Seiten
  const uid  = uidZeile(firma.uid).replace('UID:', 'UID-Nr.:')
  const bank: [string, boolean][] = [
    ...(firma.iban ? [...(firma.bankname ? [[`Bankverbindung: ${firma.bankname}`, true] as [string, boolean]] : []), [`IBAN: ${formatiereIban(firma.iban)}`, false] as [string, boolean]] : []),
    ...(firma.iban && firma.bic ? [[`BIC: ${firma.bic}`, false] as [string, boolean]] : []),
    ...(uid ? [[uid, true] as [string, boolean]] : []),
  ]
  const fussB   = 122 * MM
  const fussTop = SEITE_H - 10 * MM - Math.max(bank.length * 9.4, firma.fusstext ? doc.font('Helvetica').fontSize(8).heightOfString(firma.fusstext, { width: fussB }) : 0) - 7
  const UNTEN   = fussTop - 4 * MM

  // ---- Briefkopf
  const name = firma.briefkopfname || firma.firmenname
  const hatLogo = !!firma.logo
  bild(firma.logo, 14.5, 54, 23)
  const rechts = { width: 90 * MM, align: 'right' as const }
  const xFirma = 107 * MM
  doc.fillColor(schwarz).font('Helvetica-Bold').fontSize(12).text(name, xFirma, (hatLogo ? 39 : 14.5) * MM, rechts)
  doc.font('Helvetica').fontSize(10)
  if (firma.kopftext) doc.text(firma.kopftext, xFirma, doc.y, rechts)
  bild(firma.siegel, Math.max(62, doc.y / MM + 3), 60, 20.5)

  // ---- Anschrift Lieferant
  const absender = [name, ...(firma.kopftext ?? '').split('\n').slice(0, 2)].map(z => z.trim()).filter(Boolean).join(' , ')
  doc.font('Helvetica').fontSize(7).text(absender, RAND, 44.5 * MM, { width: 85 * MM, height: 8, ellipsis: true })
  const anschrift = [
    lieferant.name, lieferant.kontakt ? `z. H. ${lieferant.kontakt}` : '', lieferant.strasse ?? '', [lieferant.plz, lieferant.ort].filter(Boolean).join(' '),
    lieferant.land && lieferant.land !== 'AT' ? lieferant.land : '',
  ].filter(Boolean).join('\n')
  doc.fontSize(10).text(anschrift, RAND, 51.5 * MM, { width: 85 * MM })

  // ---- Titel und Belegdaten
  doc.font('Helvetica-Bold').fontSize(12).text('B E S T E L L U N G', RAND, 95.5 * MM, { continued: true }).text(`  Nr. ${bestellung.nummer}`)
  const daten: [string, string][] = [
    ['Datum', formatDatum(bestellung.createdAt)],
    ...(bestellung.liefertermin ? [['Wunschtermin', formatDatum(bestellung.liefertermin)] as [string, string]] : []),
    ...(lieferant.kundennummer ? [['Unsere Kd.-Nr.', lieferant.kundennummer] as [string, string]] : []),
  ]
  let y = 109 * MM
  doc.font('Helvetica').fontSize(7)
  for (const [k, v] of daten) {
    doc.text(k, RAND, y, { lineBreak: false }).text(`: ${v}`, RAND + 20 * MM, y, { lineBreak: false })
    y += 2.9 * MM
  }
  y = Math.max(y, 125 * MM) + 9 * MM
  doc.fontSize(9).text('Wir bestellen bei Ihnen folgende Artikel:', RAND, y)
  y += 5 * MM

  // ---- Tabelle
  const spalte = (xMm: number, bMm: number) => ({ x: RAND + xMm * MM, width: bMm * MM })
  const sp = { pos: spalte(0, 8), menge: spalte(8, 12), art: spalte(22, 32), bez: spalte(56, 74), ek: spalte(132, 22), sum: spalte(156, 24) }
  const kopf = (yy: number): number => {
    linie(yy)
    doc.font('Helvetica-Bold').fontSize(9).fillColor(schwarz)
    const t = yy + 2.2 * MM
    doc.text('Pos', sp.pos.x, t, { lineBreak: false })
    doc.text('Anzahl', sp.menge.x, t, { width: sp.menge.width, align: 'right', lineBreak: false })
    doc.text('Art.-Nr.', sp.art.x, t, { lineBreak: false })
    doc.text('Bezeichnung', sp.bez.x, t, { lineBreak: false })
    doc.text('E-Preis', sp.ek.x, t, { width: sp.ek.width, align: 'right', lineBreak: false })
    doc.text('Gesamt', sp.sum.x, t, { width: sp.sum.width, align: 'right', lineBreak: false })
    linie(yy + 7.2 * MM)
    doc.font('Helvetica')
    return yy + 9.6 * MM
  }
  const neueSeite = (): void => {
    doc.addPage()
    doc.font('Helvetica').fontSize(8).fillColor(schwarz).text(`${name} · Bestellung ${bestellung.nummer}`, RAND, 12 * MM, { lineBreak: false })
  }
  y = kopf(y)
  const betrag = (cent: number | null) => cent === null ? '–' : formatEuro(cent).replace(' €', '')
  for (const p of bestellung.positionen) {
    doc.fontSize(9)
    const hoehe = Math.max(
      doc.heightOfString(p.bezeichnung, { width: sp.bez.width }),
      doc.heightOfString(p.lieferantenArtikelnummer ?? '', { width: sp.art.width }),
      12,
    ) + 3 * MM
    if (y + hoehe > UNTEN) { neueSeite(); y = kopf(23 * MM) }
    doc.text(String(p.position), sp.pos.x, y, { lineBreak: false })
    doc.text(String(p.menge), sp.menge.x, y, { width: sp.menge.width, align: 'right', lineBreak: false })
    doc.text(p.lieferantenArtikelnummer ?? '', sp.art.x, y, { width: sp.art.width })
    doc.text(p.bezeichnung, sp.bez.x, y, { width: sp.bez.width })
    doc.text(betrag(p.einkaufspreisCent), sp.ek.x, y, { width: sp.ek.width, align: 'right', lineBreak: false })
    doc.text(betrag(p.einkaufspreisCent === null ? null : p.menge * p.einkaufspreisCent), sp.sum.x, y, { width: sp.sum.width, align: 'right', lineBreak: false })
    y += hoehe
  }

  // ---- Abschluss: steht wie bei den Rechnungen am Seitenende
  const absaetze = [
    bestellung.bemerkung ?? '', lieferant.zahlungsbedingung ? `Zahlungsbedingung laut Vereinbarung: ${lieferant.zahlungsbedingung}` : '',
    'Bitte bestätigen Sie die Bestellung und den Liefertermin. Vielen Dank!',
  ].filter(Boolean)
  doc.fontSize(9)
  const abschluss = 9 * MM + absaetze.reduce((s, a) => s + doc.heightOfString(a, { width: INHALT_B }) + 5, 0)
  if (y + abschluss > UNTEN) { neueSeite(); y = 23 * MM }
  y = Math.max(y, UNTEN - abschluss)
  linie(y); linie(y + 1.6)
  doc.font('Helvetica-Bold').text(bestellung.summeUnvollstaendig ? 'Summe netto (ohne Positionen ohne Preis)' : 'Summe netto', RAND, y + 5, { lineBreak: false })
  doc.text('EUR', RAND + 148 * MM, y + 5, { lineBreak: false })
  doc.text(betrag(bestellung.summeNettoCent), sp.sum.x, y + 5, { width: sp.sum.width, align: 'right', lineBreak: false })
  linie(y + 17.4); linie(y + 19)
  y += 9 * MM
  doc.font('Helvetica')
  for (const a of absaetze) { doc.text(a, RAND, y, { width: INHALT_B }); y = doc.y + 5 }

  // ---- Falzmarken, Fuß und Seitenzahlen
  const seiten = doc.bufferedPageRange()
  for (let i = 0; i < seiten.count; i++) {
    doc.switchToPage(seiten.start + i)
    if (i === 0) for (const f of [105, 148.5, 210]) doc.moveTo(2 * MM, f * MM).lineTo(10 * MM, f * MM).lineWidth(0.6).strokeColor(schwarz).stroke()
    linie(fussTop)
    doc.font('Helvetica').fontSize(8).fillColor(schwarz)
    if (firma.fusstext) doc.text(firma.fusstext, RAND, fussTop + 5, { width: fussB })
    bank.forEach(([text, fett], n) => doc.font(fett ? 'Helvetica-Bold' : 'Helvetica').text(text, RAND, fussTop + 5 + n * 9.4, { width: INHALT_B, align: 'right', lineBreak: false }))
    if (seiten.count > 1) doc.font('Helvetica').fontSize(7).text(`Seite ${i + 1} von ${seiten.count}`, 0, SEITE_H - 7 * MM, { width: SEITE_B, align: 'center', lineBreak: false })
  }
  doc.end()
  return fertig
}
