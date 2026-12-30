/**
 * Auftragsbelege als A4-Geschäftsbrief: Logo und Absender rechts oben, Anschrift im Fensterbereich, Belegdaten,
 * Positionen mit Artikelnummer/Einheit/Rabatt, Summen, Zahlungs-QR und eigene Texte.
 *
 * Ein Aufbau für Angebot, Auftragsbestätigung, Lieferschein, Rechnung, Stornorechnung, Mahnung und Kassenbeleg. Er gilt, sobald in den
 * Einstellungen ein Logo oder ein eigener Text hinterlegt ist; sonst bleibt das einfache Layout aus `rechnung.ts`.
 */

import QRCode from 'qrcode'
import type { AngebotPosition, AngebotResponse, AuftragResponse, BelegResponse, LiferscheinResponse, OffenerPostenResponse, QrRaster, RechnungMandantInfo, SammelrechnungResponse } from '@kassa/shared'
import {
  belegsumme, berechneSteueraufteilung, berechneSteueraufteilungVonPositionen, centZuEuro, einzelbetrag, einzelpreis, esc, formatBelegnummer, formatDatumDe,
  formatiereIban, formatMenge, istNettobeleg, MAHNSTUFEN, MWST_SAETZE, normalisiereIban, qrRasterSvg, uidZeile,
} from '@kassa/shared'
import { MASSE, paginiere, type SeitenZeile } from './sammelrechnung-seiten'

export function istBrief(m: RechnungMandantInfo): boolean {
  return !!(m.logo || m.einleitung || m.schlusstext || m.fusszeile)
}

/** Tausenderpunkte wie im Geschäftsbrief üblich: 1.234,56 */
function geld(cent: number): string {
  const [ganz, rest] = centZuEuro(Math.abs(cent)).split(',') as [string, string]
  return `${cent < 0 ? '-' : ''}${ganz.replace(/\B(?=(\d{3})+$)/g, '.')},${rest}`
}

// ---------------------------------------------------------------------------
// Zahlungs-QR (EPC069-12, „Zahlen mit Code")
// ---------------------------------------------------------------------------

export function epcInhalt(z: { empfaenger: string; iban: string; bic?: string | null | undefined; betragCent: number; zweck: string }): string {
  return [
    'BCD', '002', '1', 'SCT', z.bic ?? '', z.empfaenger.slice(0, 70), normalisiereIban(z.iban),
    `EUR${(z.betragCent / 100).toFixed(2)}`, '', '', z.zweck.slice(0, 140),
  ].join('\n')
}

export const qrRaster = (inhalt: string): QrRaster => QRCode.create(inhalt, { errorCorrectionLevel: 'M' }).modules

export function qrSvg(inhalt: string, mm: number): string {
  return qrRasterSvg(qrRaster(inhalt), mm, 'Zahlungs-QR-Code')
}

// ---------------------------------------------------------------------------
// Aufbau
// ---------------------------------------------------------------------------

interface Gruppe { kopf?: string; positionen: AngebotPosition[] }

interface Brief {
  titel:       string
  /** Fehlt bei Mahnungen */
  nummer?:     string
  /** Klein hinter der Nummer */
  titelZusatz?: string
  daten:       [string, string][]
  kunde?:      AngebotResponse['kunde']
  einleitung?: string
  gruppen:     Gruppe[]
  mitPreisen:  boolean
  summenText:  string
  /** Absätze unter den Summen */
  nachtext:    string[]
  /** Eigener Schlusstext der Einstellungen, kursiv neben dem Zahlungs-QR */
  schluss?:    string
  zahlung?:    { iban: string; bic?: string | null | undefined; betragCent: number; zweck?: string }
  unterschrift?: boolean
  /** Eigene Tabelle statt der Positionen (Mahnung); die letzte Spalte trägt den Betrag für den Übertrag */
  tabelle?:    { spalten: { titel: string; mm: number; klasse: string }[]; zeilen: { zellen: string[]; betragCent: number }[] }
  /** Fertige Summen statt der aus den Positionen gerechneten: Text, Cent, hervorgehoben */
  summen?:     [string, number, boolean][]
  /** Signatur des Kassenbelegs (RKSV) */
  signatur?:   { code: string; text: string }
  stempel?:    string
  exemplar?:   string
}

// Maße in mm. Anschrift, Belegtitel und Falzmarken sitzen so, dass der Brief ins Fensterkuvert passt.
const HOEHE = 297
const OBEN = 12
const UNTEN = 10
const LINKS = 20
const RECHTS = 10
const BREITE = 210 - LINKS - RECHTS
const KOPFZONE = 83      // Logo, Absender und Anschrift
const TITEL = 14
const DATENZEILE = 2.9
const DATEN_MIN = 16
const FOLGEKOPF = 12
const TABELLENKOPF = 7.2
const FALZMARKEN = [105, 148.5, 210]
const zeilenZahl = (text: string, zeichen: number) =>
  text.split('\n').reduce((n, z) => n + Math.max(1, Math.ceil(z.length / zeichen)), 0)
/** 20 → 20,00 */
const prozent = (satz: number) => geld(Math.round(satz * 100))
/** Ungefähre Zeichenbreite in Arial (Anteil der Schriftgröße), eher zu breit als zu schmal */
const zeichenbreite = (z: string) => /[iljtfrI.,:;|!'()[\]/\- ]/.test(z) ? 0.34 : /[MWmw@%]/.test(z) ? 0.9 : /[A-ZÄÖÜ&]/.test(z) ? 0.72 : 0.56
/** Zeilen, die ein Text in einer Spalte braucht: Umbruch zwischen Wörtern, überlange Wörter werden geteilt */
export function umbruchZeilen(text: string, mm: number, pt: number): number {
  const breite = (s: string) => [...s].reduce((n, z) => n + zeichenbreite(z), 0) * pt * 0.3528
  let zeilen = 0
  for (const absatz of text.split('\n')) {
    let belegt = 0
    zeilen++
    for (const wort of absatz.split(/(?<=[ -])/)) {
      const b = breite(wort)
      if (belegt > 0 && belegt + b > mm) { zeilen++; belegt = 0 }
      if (b > mm) { zeilen += Math.ceil(b / mm) - 1; belegt = b % mm } else belegt += b
    }
  }
  return zeilen
}
const mitUmbruch = (text: string) => esc(text).replace(/\n/g, '<br>')

interface Spalte { titel: string; mm: number; klasse: string; wert?: (p: AngebotPosition, nr: number) => string }

function erzeugeBrief(b: Brief, m: RechnungMandantInfo): string {
  const alle    = b.gruppen.flatMap(g => g.positionen)
  const netto   = istNettobeleg(alle)
  const rabatt  = b.mitPreisen && alle.some(p => p.rabattProzent)
  const artNr   = alle.some(p => p.artikelnummer)
  const summand = (p: AngebotPosition) => einzelbetrag(p)

  // ---- Spalten: die Bezeichnung bekommt, was übrig bleibt ----
  const spalten: Spalte[] = b.tabelle?.spalten.map(s => ({ ...s })) ?? [
    { titel: 'Pos',    mm: 8,  klasse: '', wert: (_p, nr) => String(nr) },
    { titel: 'Anzahl', mm: 13, klasse: 'r', wert: p => formatMenge(p.menge) },
    { titel: 'Einheit', mm: 13, klasse: '', wert: p => esc(p.einheit || 'Stk.') },
    ...(artNr ? [{ titel: 'Art.-Nr.', mm: 21, klasse: 'umbruch', wert: (p: AngebotPosition) => esc(p.artikelnummer) }] : []),
    { titel: 'Bezeichnung', mm: 0, klasse: 'umbruch', wert: p => `${esc(p.bezeichnung)}${
      p.zusatz ? `<div class="zusatz">${mitUmbruch(p.zusatz)}</div>` : ''}${
      p.seriennummern?.length ? `<div class="zusatz sn">Seriennummer: ${p.seriennummern.map(esc).join(', ')}</div>` : ''}` },
    ...(b.mitPreisen ? [
      { titel: 'E-Preis', mm: 19, klasse: 'r', wert: (p: AngebotPosition) => geld(einzelpreis(p)) },
      { titel: 'MwSt %',  mm: 15, klasse: 'r', wert: (p: AngebotPosition) => prozent(MWST_SAETZE[p.mwstSatz] ?? 0) },
      ...(rabatt ? [{ titel: 'Rabatt %', mm: 15, klasse: 'r', wert: (p: AngebotPosition) => p.rabattProzent ? prozent(p.rabattProzent) : '' }] : []),
      { titel: 'Gesamt',  mm: rabatt ? 20 : 26, klasse: 'r', wert: (p: AngebotPosition) => geld(summand(p)) },
    ] : []),
  ]
  const bezeichnung = spalten.find(s => s.mm === 0)!
  bezeichnung.mm = BREITE - spalten.reduce((s, x) => s + x.mm, 0)
  const textMm = bezeichnung.mm - 2

  type Zeile = SeitenZeile & { html: string }
  const zeilen: Zeile[] = []
  let nr = 0
  b.gruppen.forEach(g => {
    if (g.kopf) {
      zeilen.push({ art: 'kopf', hoehe: 5, html: `<tr class="gruppe" style="height:5mm"><td colspan="${spalten.length}">${esc(g.kopf)}</td></tr>` })
    }
    for (const p of g.positionen) {
      nr++
      const text  = 4.4 * umbruchZeilen(p.bezeichnung, textMm, 9)
        + 3.4 * (p.zusatz ? umbruchZeilen(p.zusatz, textMm, 8) : 0)
        + (p.seriennummern?.length ? 2 + 3.4 * umbruchZeilen(`Seriennummer: ${p.seriennummern.join(', ')}`, textMm, 8) : 0)
      const hoehe = Math.max(10, 3.4 + Math.max(text, 4.4 * umbruchZeilen(p.artikelnummer ?? '', 19, 9)))
      zeilen.push({
        art: 'pos', hoehe, betragCent: summand(p),
        html: `<tr class="pos" style="height:${hoehe.toFixed(1)}mm">${spalten.map(s => `<td class="${s.klasse}">${s.wert!(p, nr)}</td>`).join('')}</tr>`,
      })
    }
  })

  for (const z of b.tabelle?.zeilen ?? []) zeilen.push({
    art: 'pos', hoehe: 7, betragCent: z.betragCent,
    html: `<tr class="pos" style="height:7mm">${z.zellen.map((w, i) => `<td class="${spalten[i]!.klasse}">${esc(w)}</td>`).join('')}</tr>`,
  })

  // ---- Summen ----
  const steuer = berechneSteueraufteilungVonPositionen(alle)
  const summe  = belegsumme(alle)
  const summenZeilen: [string, string, boolean][] = b.summen ? b.summen.map(([t, c, f]) => [t, geld(c), f]) : !b.mitPreisen ? [] : netto
    ? [
        ['Netto-Betrag', geld(steuer.reduce((s, z) => s + z.nettoCent, 0)), false],
        ...steuer.map((z): [string, string, boolean] => [`+ ${prozent(z.satz)} % MwSt von ${geld(z.nettoCent)} EUR`, geld(z.ustCent), false]),
        [b.summenText, geld(summe), true],
      ]
    : [
        [b.summenText, geld(summe), true],
        ...steuer.map((z): [string, string, boolean] => [`darin ${prozent(z.satz)} % MwSt von netto ${geld(z.nettoCent)} EUR`, geld(z.ustCent), false]),
      ]
  const summenHtml = summenZeilen.length === 0 ? '' : `
    <table class="summen">${summenZeilen.map(([t, w, fett]) => `<tr${fett ? ' class="brutto"' : ''}><td>${t}</td><td class="eur">EUR</td><td class="r betrag">${w}</td></tr>`).join('')}</table>`

  const nachtext     = b.nachtext.filter(Boolean)
  const nachtextHtml = nachtext.map(t => `<p class="nachtext">${mitUmbruch(t)}</p>`).join('')
  const schluss      = b.schluss?.trim() ?? ''
  // Ein kurzer Satz steht rechts neben dem QR-Code, ein längerer Text liest sich nur linksbündig
  const schlussHtml  = schluss ? `<div class="schluss${zeilenZahl(schluss, 85) > 1 ? ' lang' : ''}">${mitUmbruch(schluss)}</div>` : ''
  const zahlungHtml  = b.zahlung ? `
    <div class="zahlen"><div>Einfach bezahlen per Scan &amp; Pay:</div>${qrSvg(epcInhalt({
      empfaenger: m.firmenname, iban: b.zahlung.iban, bic: b.zahlung.bic, betragCent: b.zahlung.betragCent, zweck: b.zahlung.zweck ?? b.nummer ?? '',
    }), 20)}</div>` : ''
  const untenHtml = schlussHtml || zahlungHtml ? `<div class="unten">${schlussHtml || '<div></div>'}${zahlungHtml}</div>` : ''
  const unterschriftHtml = b.unterschrift ? '<div class="unterschrift"><div>Ware erhalten: Datum, Unterschrift</div></div>' : ''

  const signaturHtml = b.signatur ? `
    <div class="signatur"><div>${esc(b.signatur.text)}<div class="code">${esc(b.signatur.code)}</div></div>${qrRasterSvg(qrRaster(b.signatur.code), 35, 'RKSV-QR-Code')}</div>` : ''

  // ---- Fußzeile und Seitenmaße ----
  const uid       = uidZeile(m.uid).replace('UID:', 'UID-Nr.:')
  const bank      = [
    ...(m.iban ? [...(m.bankname ? [`<strong>Bankverbindung: ${esc(m.bankname)}</strong>`] : []), `IBAN: ${formatiereIban(m.iban)}`] : []),
    ...(m.iban && m.bic ? [`BIC: ${esc(m.bic)}`] : []),
    ...(uid ? [`<strong>${esc(uid)}</strong>`] : []),
  ]
  const fussMm    = 2.5 + 3.3 * Math.max(1, bank.length, m.fusszeile ? zeilenZahl(m.fusszeile, 86) : 0)
  const nutzhoehe = HOEHE - OBEN - UNTEN - fussMm - 3
  const kopfMm    = KOPFZONE + TITEL + Math.max(DATEN_MIN, DATENZEILE * b.daten.reduce((n, [, w]) => n + zeilenZahl(w, 110), 0))
    + 9 + (b.einleitung ? 4.4 * zeilenZahl(b.einleitung, 95) : 0) + 1
  const luft      = b.zahlung ? 12 : 5   // Abstand zwischen Abschluss und Fußzeile
  const abschluss = luft + 3 + (summenZeilen.length ? 4 + 4 * summenZeilen.length : 0) + nachtext.reduce((s, x) => s + 2 + 4.2 * zeilenZahl(x, 95), 0)
    + Math.max(b.zahlung ? 26 : 0, schluss ? 2 + 3.6 * zeilenZahl(schluss, 85) : 0) + (b.unterschrift ? 24 : 0) + (b.signatur ? 40 : 0)
  const seiten = paginiere(zeilen, { erste: nutzhoehe - kopfMm - TABELLENKOPF, folge: nutzhoehe - FOLGEKOPF - TABELLENKOPF, abschluss })

  const k = b.kunde
  const anschrift = k ? [k.bezeichnung, k.strasse, [k.plz, k.ort].filter(Boolean).join(' ')].filter(Boolean).map(z => esc(z)).join('<br>') : ''
  const briefname = m.briefkopfname || m.firmenname
  const absender  = [briefname, ...(m.kopftext ?? '').split('\n').slice(0, 2)].map(z => z.trim()).filter(Boolean).join(' , ')

  const seitenHtml = seiten.map((s, i) => {
    const kopf = i === 0 ? `
    <div class="kopfzone">
      <div class="firma">${m.logo ? `<img class="logo" src="${esc(m.logo)}" alt="">` : ''}<strong>${esc(briefname)}</strong>${
        m.kopftext ? `<div>${mitUmbruch(m.kopftext)}</div>` : ''}${m.siegel ? `<img class="siegel" src="${esc(m.siegel)}" alt="">` : ''}</div>
      <div class="anschrift"><div class="absender">${esc(absender)}</div>${anschrift}</div>
      ${b.stempel ? `<div class="stempel">${esc(b.stempel)}</div>` : ''}
    </div>
    <h1>${esc(b.titel)}${b.nummer ? ` <span>Nr. ${b.nummer}</span>` : ''}${b.titelZusatz ? ` <small>${esc(b.titelZusatz)}</small>` : ''}</h1>
    <div class="datenblock"><table class="daten">${b.daten.map(([t, w]) => `<tr><td>${esc(t)}</td><td>: ${esc(w)}</td></tr>`).join('')}</table></div>
    ${b.einleitung ? `<p class="einleitung">${mitUmbruch(b.einleitung)}</p>` : ''}` : `
    <div class="folgekopf">${esc(briefname)} · ${esc(b.titel)} ${b.nummer ?? ''}${b.stempel ? ` · ${esc(b.stempel)}` : ''}</div>`
    const uebertrag = (text: string, cent: number) => b.mitPreisen
      ? `<tr class="uebertrag"><td colspan="${spalten.length - 1}">${text}</td><td class="r">${geld(cent)}</td></tr>` : ''
    return `
<div class="seite">
  ${i === 0 ? FALZMARKEN.map(y => `<div class="falz" style="top:${y}mm"></div>`).join('') : ''}
  ${b.exemplar ? `<div class="exemplar">${esc(b.exemplar)}</div>` : ''}
  ${kopf}
  <table class="positionen">
    <colgroup>${spalten.map(x => `<col style="width:${x.mm}mm">`).join('')}</colgroup>
    <thead><tr>${spalten.map(x => `<th class="${x.klasse}">${x.titel}</th>`).join('')}</tr></thead>
    <tbody>${s.uebertragVor !== null ? uebertrag(`Übertrag von Seite ${i}`, s.uebertragVor) : ''}${s.zeilen.map(z => z.html).join('')}${
      s.zwischensummeNach !== null ? uebertrag(`Übertrag auf Seite ${i + 2}`, s.zwischensummeNach) : ''}</tbody>
  </table>
  ${s.letzte ? `<div class="abschluss">${summenHtml}${nachtextHtml}${untenHtml}${unterschriftHtml}${signaturHtml}</div>` : ''}
  <div class="fuss" style="height:${fussMm.toFixed(1)}mm"><div>${mitUmbruch(m.fusszeile ?? '')}</div><div class="bank">${bank.join('<br>')}</div></div>
  ${seiten.length > 1 ? `<div class="seitenzahl">Seite ${i + 1} von ${seiten.length}</div>` : ''}
</div>`
  }).join('\n')

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<title>${esc([b.titel, b.nummer].filter(Boolean).join(' '))} – ${esc(m.firmenname)}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #000; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .seite { position: relative; width: 210mm; height: ${HOEHE}mm; margin: 0 auto; padding: ${OBEN}mm ${RECHTS}mm ${UNTEN}mm ${LINKS}mm; overflow: hidden; break-after: page; }
  .seite:last-child { break-after: auto; }
  .falz { position: absolute; left: 2mm; width: 8mm; border-top: 0.2mm solid #000; }
  .kopfzone { position: relative; height: ${KOPFZONE}mm; overflow: hidden; }
  .firma { position: absolute; top: 2.5mm; right: 3mm; width: 85mm; height: 79mm; display: flex; flex-direction: column; align-items: flex-end; text-align: right; font-size: 10pt; line-height: 4mm; }
  .firma > * { flex: none; }
  .firma strong { font-size: 12pt; line-height: 5mm; }
  .firma .logo { max-width: 54mm; max-height: 23mm; margin-bottom: 1.5mm; }
  .firma .siegel { flex: 0 1 auto; min-height: 0; max-width: 60mm; max-height: 20.5mm; margin-top: 6mm; object-fit: contain; object-position: right top; }
  .anschrift { position: absolute; top: 32.5mm; left: 0; width: 90mm; font-size: 10pt; line-height: 4mm; }
  .absender { height: 7mm; font-size: 7pt; white-space: nowrap; overflow: hidden; }
  .stempel { position: absolute; left: 0; bottom: 2mm; border: 0.6mm solid #b91c1c; color: #b91c1c; font-weight: bold; padding: 1mm 3mm; }
  h1 { height: ${TITEL}mm; font-size: 12pt; line-height: 6mm; letter-spacing: 0.28em; white-space: nowrap; }
  h1 span, h1 small { letter-spacing: 0; }
  h1 small { font-size: 8pt; font-weight: normal; }
  .daten { border-collapse: collapse; }
  .daten td { font-size: 7pt; line-height: ${DATENZEILE}mm; vertical-align: top; }
  .daten td:first-child { width: 20mm; white-space: nowrap; padding-right: 2mm; }
  .einleitung { line-height: 4.4mm; }
  .datenblock { min-height: ${DATEN_MIN}mm; margin-bottom: 9mm; }
  .positionen { width: ${BREITE}mm; margin-top: 1mm; border-collapse: collapse; table-layout: fixed; }
  .folgekopf { height: ${FOLGEKOPF - 1}mm; font-size: 8pt; }
  .positionen th { height: ${TABELLENKOPF}mm; font-size: 9pt; text-align: left; white-space: nowrap; border-top: 0.2mm solid #000; border-bottom: 0.2mm solid #000; padding: 0 1mm; }
  .positionen td { padding: 2.4mm 1mm 0; line-height: 4.4mm; vertical-align: top; }
  .positionen tr > :first-child { padding-left: 0; }
  .positionen tr > :last-child { padding-right: 0; }
  .r, .positionen th.r { text-align: right; }
  .umbruch { overflow-wrap: anywhere; }
  .zusatz { font-size: 8pt; line-height: 3.4mm; }
  .sn { margin-top: 2mm; }
  .positionen .gruppe td { padding-top: 1.4mm; font-size: 8pt; line-height: 3.6mm; }
  .positionen .uebertrag td { height: ${MASSE.uebertrag}mm; font-style: italic; text-align: right; }
  .abschluss { position: absolute; left: ${LINKS}mm; right: ${RECHTS}mm; bottom: ${(UNTEN + fussMm + luft).toFixed(1)}mm; }
  .summen { width: 100%; border-collapse: collapse; border-top: 0.2mm solid #000; }
  .summen td { line-height: 3.6mm; padding: 0.2mm 0; }
  .summen tr:first-child td { padding-top: 1.2mm; }
  .summen .eur { width: 12mm; } .summen .betrag { width: 20mm; }
  .summen .brutto td { font-weight: bold; line-height: 4.4mm; padding: 0.6mm 0; border-top: 3px double #000; border-bottom: 3px double #000; }
  .nachtext { margin-top: 2mm; line-height: 4.2mm; }
  .unten { display: flex; justify-content: space-between; margin-top: 1.2mm; font-size: 8pt; line-height: 3.6mm; font-style: italic; }
  .schluss { width: 127mm; text-align: right; } .schluss.lang { text-align: left; }
  .zahlen { flex: none; text-align: right; } .zahlen svg { margin: 1.4mm 3mm 0 0; }
  .unterschrift { padding-top: 18mm; } .unterschrift div { width: 80mm; border-top: 0.2mm solid #000; padding-top: 1mm; font-size: 8pt; }
  .signatur { display: flex; justify-content: space-between; gap: 6mm; margin-top: 4mm; font-size: 7pt; line-height: 3mm; } .signatur svg { flex: none; }
  .signatur .code { margin-top: 1.5mm; font-family: 'Courier New', monospace; font-size: 5.5pt; line-height: 2.4mm; overflow-wrap: anywhere; }
  .fuss { position: absolute; left: ${LINKS}mm; right: ${RECHTS}mm; bottom: ${UNTEN}mm; display: flex; justify-content: space-between; border-top: 0.2mm solid #000; padding-top: 1.8mm; font-size: 8pt; line-height: 3.3mm; }
  .fuss > :first-child { width: 122mm; overflow-wrap: anywhere; }
  .bank { flex: none; text-align: right; }
  .seitenzahl { position: absolute; left: 0; right: 0; bottom: 5mm; text-align: center; font-size: 7pt; }
  .exemplar { position: absolute; top: 4mm; left: ${LINKS}mm; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 1px; border: 0.2mm solid #000; padding: 0.5mm 2.5mm; }
</style>
</head>
<body>
<div class="seiten">${seitenHtml}
</div>
</body>
</html>`
}

// ---------------------------------------------------------------------------
// Die einzelnen Belege
// ---------------------------------------------------------------------------

const kundendaten = (k: AngebotResponse['kunde']): [string, string][] => [
  ...(k?.nummer ? [['Kunden-Nr.', String(k.nummer)] as [string, string]] : []),
  ...(k?.uid    ? [['Ihre USt-IdNr.', k.uid] as [string, string]] : []),
]

const periode = (p: string) => `${p.slice(5, 7)}/${p.slice(0, 4)}`

export function angebotBrief(a: AngebotResponse, m: RechnungMandantInfo): string {
  return erzeugeBrief({
    titel: 'ANGEBOT', titelZusatz: '(Bitte immer mit angeben!)', nummer: formatBelegnummer('angebot', a.nummer), kunde: a.kunde, mitPreisen: true, summenText: 'Angebotssumme',
    daten: [
      ['Datum', formatDatumDe(a.datum)], ...kundendaten(a.kunde),
      ...(a.gueltigBis ? [['Gültig bis', formatDatumDe(`${a.gueltigBis}T12:00:00Z`)] as [string, string]] : []),
    ],
    einleitung: 'Vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen folgende Lieferungen und Leistungen an:',
    gruppen: [{ positionen: a.positionen }], nachtext: [a.notiz ?? '', 'Dieses Angebot ist freibleibend.'],
  }, m)
}

export function auftragBrief(a: AuftragResponse, m: RechnungMandantInfo): string {
  return erzeugeBrief({
    titel: 'AUFTRAGSBESTÄTIGUNG', nummer: formatBelegnummer('auftrag', a.nummer), kunde: a.kunde, mitPreisen: true, summenText: 'Auftragssumme',
    daten: [
      ['Datum', formatDatumDe(a.datum)], ...kundendaten(a.kunde),
      ...(a.angebotNummer !== undefined ? [['Angebot', formatBelegnummer('angebot', a.angebotNummer)] as [string, string]] : []),
    ],
    einleitung: 'Vielen Dank für Ihren Auftrag. Wir bestätigen Ihnen folgende Lieferungen und Leistungen:',
    gruppen: [{ positionen: a.positionen }], nachtext: [a.notiz ?? ''],
    ...(a.status === 'storniert' ? { stempel: 'STORNIERT' } : {}),
  }, m)
}

export function lieferscheinBrief(ls: LiferscheinResponse, m: RechnungMandantInfo): string {
  const bezug: [string, string][] =
    ls.auftragNummer !== undefined ? [['Auftrag', formatBelegnummer('auftrag', ls.auftragNummer)]]
    : ls.angebotNummer !== undefined ? [['Angebot', formatBelegnummer('angebot', ls.angebotNummer)]] : []
  return erzeugeBrief({
    titel: 'LIEFERSCHEIN', nummer: formatBelegnummer('lieferschein', ls.nummer), kunde: ls.kunde, mitPreisen: false, summenText: '',
    daten: [['Datum', formatDatumDe(ls.datum)], ...kundendaten(ls.kunde), ...bezug],
    einleitung: 'Wir liefern Ihnen wie vereinbart:',
    gruppen: [{ positionen: ls.positionen }], nachtext: [ls.notiz ?? ''], unterschrift: true,
    ...(ls.status === 'storniert' ? { stempel: 'STORNIERT' } : {}),
  }, m)
}

/** `sr` kommt für die Stornorechnung schon mit negativen Preisen */
export function rechnungBrief(
  sr: SammelrechnungResponse, original: SammelrechnungResponse, m: RechnungMandantInfo, opts: { exemplar?: string; storno?: boolean },
): string {
  const rechnungNr = formatBelegnummer('rechnung', original.nummer)
  const nummer     = opts.storno ? formatBelegnummer('storno', original.stornoNummer ?? 0) : rechnungNr
  const storniert  = !opts.storno && !!sr.storniertAm
  const ls         = sr.lieferscheine
  const lsNr       = ls.map(l => formatBelegnummer('lieferschein', l.nummer))
  const tage       = sr.zahlungszielTage ?? m.zahlungszielTage
  const forderung  = !opts.storno && !storniert && sr.gesamtbetragCent > 0
  const faellig    = tage === undefined ? '' : formatDatumDe(new Date(Date.parse(sr.datum) + tage * 86_400_000).toISOString())
  return erzeugeBrief({
    titel: opts.storno ? 'STORNORECHNUNG' : 'RECHNUNG', nummer, kunde: sr.kunde, mitPreisen: true, summenText: 'Brutto-Betrag',
    ...(forderung ? { titelZusatz: '(Bei Zahlung bitte immer angeben!)' } : {}),
    daten: [
      ['Datum', formatDatumDe(sr.datum)],
      ...(opts.storno ? [['Storno zu', `${rechnungNr} vom ${formatDatumDe(original.datum)}`] as [string, string]] : []),
      ...kundendaten(sr.kunde),
      ...(ls.length === 1 ? [['Lieferschein', `${lsNr[0]} / ${formatDatumDe(ls[0]!.datum)}`] as [string, string]] : []),
      ...(ls.length > 1 ? [
        ['Lieferschein', lsNr.join(' ')],
        ['Leistungszeitraum', `${formatDatumDe(ls[0]!.datum)} – ${formatDatumDe(ls[ls.length - 1]!.datum)}`],
      ] as [string, string][] : []),
      ...(forderung && faellig ? [(tage! > 0 ? ['Fällig zum', `${faellig} ohne Abzug`] : ['Fällig', 'sofort ohne Abzug']) as [string, string]] : []),
    ],
    einleitung: opts.storno
      ? `Die Rechnung ${rechnungNr} ist hiermit storniert. Bitte überweisen Sie dazu nichts.`
      : m.einleitung || 'Wir bedanken uns für Ihren Auftrag und berechnen Ihnen folgende Lieferungen und Leistungen:',
    gruppen: ls.map((l, i) => ({
      positionen: l.positionen,
      ...(ls.length > 1 || l.periode ? { kopf: `Lieferschein ${lsNr[i]} vom ${formatDatumDe(l.datum)}${l.periode ? ` · Wartung ${periode(l.periode)}` : ''}` } : {}),
    })),
    nachtext: [sr.rechnungshinweis ?? ''], ...(!opts.storno && m.schlusstext ? { schluss: m.schlusstext } : {}),
    ...(forderung && m.iban ? { zahlung: { iban: m.iban, bic: m.bic, betragCent: sr.gesamtbetragCent } } : {}),
    ...(storniert ? { stempel: `STORNIERT am ${formatDatumDe(sr.storniertAm!)}` } : {}),
    ...(opts.exemplar ? { exemplar: opts.exemplar } : {}),
  }, m)
}

const MAHNTEXT = [
  'sicher haben Sie es nur übersehen: Folgende Rechnungen sind noch offen. Wir bitten um Zahlung bis',
  'trotz unserer Zahlungserinnerung sind folgende Rechnungen noch offen. Bitte überweisen Sie den Betrag bis',
  'trotz mehrmaliger Aufforderung sind folgende Rechnungen noch offen. Bitte überweisen Sie den Betrag bis spätestens',
  'folgende Rechnungen sind trotz unserer Mahnungen noch offen. Bitte überweisen Sie den Betrag bis spätestens',
]

/** Offene Rechnungen eines Kunden in einem Brief; `heute` und `zahlbarBis` als YYYY-MM-DD */
export function mahnungBrief(
  posten: OffenerPostenResponse[], mahnung: { stufe: number; heute: string; zahlbarBis: string }, beleg: (op: OffenerPostenResponse) => string, m: RechnungMandantInfo,
): string {
  const liste = [...posten].sort((a, b) => a.datum.localeCompare(b.datum))
  const offen = liste.reduce((s, op) => s + op.restCent, 0)
  const kunde = liste[0]?.kunde
  const frist = formatDatumDe(mahnung.zahlbarBis)
  return erzeugeBrief({
    titel: MAHNSTUFEN[mahnung.stufe - 1]!.toUpperCase(), kunde, mitPreisen: true, summenText: '',
    daten: [['Datum', formatDatumDe(mahnung.heute)], ...kundendaten(kunde), ['Zahlbar bis', frist]],
    einleitung: `Sehr geehrte Damen und Herren,\n${MAHNTEXT[mahnung.stufe - 1]} ${frist}.${
      mahnung.stufe === MAHNSTUFEN.length ? ' Danach müssen wir die Forderung ohne weitere Ankündigung an ein Inkassobüro übergeben.' : ''}`,
    gruppen: [],
    tabelle: {
      spalten: [
        { titel: 'Rechnung', mm: 0, klasse: '' }, { titel: 'Datum', mm: 28, klasse: '' }, { titel: 'Fällig am', mm: 28, klasse: '' },
        { titel: 'Betrag', mm: 28, klasse: 'r' }, { titel: 'Bezahlt', mm: 28, klasse: 'r' }, { titel: 'Offen', mm: 28, klasse: 'r' },
      ],
      zeilen: liste.map(op => ({
        betragCent: op.restCent,
        zellen: [beleg(op), formatDatumDe(op.datum), op.faelligAm ? formatDatumDe(op.faelligAm) : '', geld(op.betragCent), op.bezahltCent ? geld(op.bezahltCent) : '', geld(op.restCent)],
      })),
    },
    summen: [['Offener Betrag', offen, true]],
    nachtext: ['Haben Sie inzwischen bezahlt, betrachten Sie dieses Schreiben bitte als gegenstandslos.'],
    ...(m.iban && offen > 0 ? { zahlung: { iban: m.iban, bic: m.bic, betragCent: offen, zweck: liste.map(beleg).join(' ') } } : {}),
  }, m)
}

/** Signierter Kassenbeleg als A4-Rechnung; der RKSV-Code steht als QR-Code auf der letzten Seite */
export function kassenbelegBrief(b: BelegResponse, m: RechnungMandantInfo): string {
  const zeit = new Intl.DateTimeFormat('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' }).format(new Date(b.belegDatum))
  const bezahlt = ([['Bar', b.summeBarCent], ['Karte', b.summeKarteCent], ['Sonstige', b.summeSonstigeCent]] as const)
    .filter(([, cent]) => cent !== 0).map(([art, cent]) => `${art} EUR ${geld(cent)}`).join(', ')
  return erzeugeBrief({
    titel: 'RECHNUNG', nummer: String(b.belegNummer), kunde: b.kunde, mitPreisen: true, summenText: 'Brutto-Betrag',
    daten: [['Datum', `${formatDatumDe(b.belegDatum)} ${zeit}`], ['Belegart', b.belegTyp], ...kundendaten(b.kunde), ...(bezahlt ? [['Bezahlt', bezahlt] as [string, string]] : [])],
    gruppen: [{ positionen: b.positionen as AngebotPosition[] }],
    summen: [
      ['Brutto-Betrag', b.gesamtbetragCent, true],
      ...berechneSteueraufteilung(b).map((z): [string, number, boolean] => [`darin ${prozent(z.satz)} % MwSt von netto ${geld(z.nettoCent)} EUR`, z.ustCent, false]),
    ],
    nachtext: [], signatur: { code: b.maschinenlesbareCode, text: `Elektronisch signiert nach RKSV. Zertifikat-SN: ${b.zertifikatSn}` },
  }, m)
}
