/**
 * Auftragsbelege als A4-Geschäftsbrief: Logo und Absender rechts oben, Anschrift im Fensterbereich, Belegdaten,
 * Positionen mit Artikelnummer/Einheit/Rabatt, Summen, Zahlungs-QR und eigene Texte.
 *
 * Ein Aufbau für Angebot, Auftragsbestätigung, Lieferschein, Rechnung und Stornorechnung. Er gilt, sobald in den
 * Einstellungen ein Logo oder ein eigener Text hinterlegt ist; sonst bleibt das einfache Layout aus `rechnung.ts`.
 */

import QRCode from 'qrcode'
import type { AngebotPosition, AngebotResponse, AuftragResponse, LiferscheinResponse, RechnungMandantInfo, SammelrechnungResponse } from '@kassa/shared'
import {
  belegsumme, berechneSteueraufteilungVonPositionen, centZuEuro, einzelbetrag, einzelpreis, esc, formatBelegnummer, formatDatumDe,
  formatiereIban, formatMenge, formatMwstProzent, istNettobeleg, MWST_SAETZE, normalisiereIban,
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

export function qrSvg(inhalt: string, mm: number): string {
  const { modules } = QRCode.create(inhalt, { errorCorrectionLevel: 'M' })
  let pfad = ''
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) pfad += `M${x} ${y}h1v1h-1z`
  }
  return `<svg width="${mm}mm" height="${mm}mm" viewBox="0 0 ${modules.size} ${modules.size}" shape-rendering="crispEdges" role="img" aria-label="Zahlungs-QR-Code"><path d="${pfad}" fill="#000"/></svg>`
}

// ---------------------------------------------------------------------------
// Aufbau
// ---------------------------------------------------------------------------

interface Gruppe { kopf?: string; positionen: AngebotPosition[] }

interface Brief {
  titel:       string
  nummer:      string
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
  zahlung?:    { iban: string; bic?: string | null | undefined; betragCent: number }
  unterschrift?: boolean
  stempel?:    string
  exemplar?:   string
}

const HOEHE = 297
const OBEN = 12
const UNTEN = 10
const KOPFZONE = 80      // Logo, Absender und Anschrift
const FOLGEKOPF = 12
const TABELLENKOPF = 8
const zeilenZahl = (text: string, zeichen: number) =>
  text.split('\n').reduce((n, z) => n + Math.max(1, Math.ceil(z.length / zeichen)), 0)
const mitUmbruch = (text: string) => esc(text).replace(/\n/g, '<br>')

interface Spalte { titel: string; mm: number; klasse: string; wert: (p: AngebotPosition, nr: number) => string }

function erzeugeBrief(b: Brief, m: RechnungMandantInfo): string {
  const alle    = b.gruppen.flatMap(g => g.positionen)
  const netto   = istNettobeleg(alle)
  const rabatt  = b.mitPreisen && alle.some(p => p.rabattProzent)
  const artNr   = alle.some(p => p.artikelnummer)
  const summand = (p: AngebotPosition) => einzelbetrag(p)

  // ---- Spalten: die Bezeichnung bekommt, was übrig bleibt ----
  const spalten: Spalte[] = [
    { titel: 'Pos',    mm: 9,  klasse: 'm', wert: (_p, nr) => String(nr) },
    { titel: 'Anzahl', mm: 14, klasse: 'r', wert: p => formatMenge(p.menge) },
    { titel: 'Einheit', mm: 14, klasse: '', wert: p => esc(p.einheit || 'Stk.') },
    ...(artNr ? [{ titel: 'Art.-Nr.', mm: 23, klasse: 'umbruch', wert: (p: AngebotPosition) => esc(p.artikelnummer) }] : []),
    { titel: 'Bezeichnung', mm: 0, klasse: 'umbruch', wert: p => `${esc(p.bezeichnung)}${
      p.zusatz ? `<div class="zusatz">${mitUmbruch(p.zusatz)}</div>` : ''}${
      p.seriennummern?.length ? `<div class="zusatz">Seriennummer: ${p.seriennummern.map(esc).join(', ')}</div>` : ''}` },
    ...(b.mitPreisen ? [
      { titel: 'E-Preis', mm: 20, klasse: 'r', wert: (p: AngebotPosition) => geld(einzelpreis(p)) },
      { titel: 'MwSt %',  mm: 14, klasse: 'r', wert: (p: AngebotPosition) => formatMwstProzent(MWST_SAETZE[p.mwstSatz] ?? 0) },
      ...(rabatt ? [{ titel: 'Rabatt %', mm: 16, klasse: 'r', wert: (p: AngebotPosition) => p.rabattProzent ? formatMenge(p.rabattProzent) : '' }] : []),
      { titel: 'Gesamt',  mm: 22, klasse: 'r', wert: (p: AngebotPosition) => geld(summand(p)) },
    ] : []),
  ]
  const bezeichnung = spalten.find(s => s.mm === 0)!
  bezeichnung.mm = 175 - spalten.reduce((s, x) => s + x.mm, 0)
  // Zeichen je Zeile knapp gerechnet: Eine zu hoch geschätzte Zeile kostet Platz, eine zu niedrige schneidet ab
  const zeichen      = Math.floor((bezeichnung.mm - 3) / 1.95)
  const zeichenKlein = Math.floor((bezeichnung.mm - 3) / 1.75)

  type Zeile = SeitenZeile & { html: string }
  const zeilen: Zeile[] = []
  let nr = 0
  b.gruppen.forEach((g, i) => {
    if (g.kopf) {
      if (i > 0) zeilen.push({ art: 'leer', hoehe: 3, html: `<tr style="height:3mm"><td colspan="${spalten.length}"></td></tr>` })
      zeilen.push({ art: 'kopf', hoehe: 7, html: `<tr class="gruppe" style="height:7mm"><td colspan="${spalten.length}">${esc(g.kopf)}</td></tr>` })
    }
    for (const p of g.positionen) {
      nr++
      const text  = 4.4 * zeilenZahl(p.bezeichnung, zeichen)
        + 3.8 * (p.zusatz ? zeilenZahl(p.zusatz, zeichenKlein) : 0)
        + 3.8 * (p.seriennummern?.length ? zeilenZahl(`Seriennummer: ${p.seriennummern.join(', ')}`, zeichenKlein) : 0)
      const hoehe = 2.6 + Math.max(text, 4.4 * zeilenZahl(p.artikelnummer ?? '', 10))
      zeilen.push({
        art: 'pos', hoehe, betragCent: summand(p),
        html: `<tr class="pos" style="height:${hoehe.toFixed(1)}mm">${spalten.map(s => `<td class="${s.klasse}">${s.wert(p, nr)}</td>`).join('')}</tr>`,
      })
    }
  })

  // ---- Summen ----
  const steuer = berechneSteueraufteilungVonPositionen(alle)
  const summe  = belegsumme(alle)
  const summenZeilen: [string, string, boolean][] = !b.mitPreisen ? [] : netto
    ? [
        ['Netto-Betrag', geld(steuer.reduce((s, z) => s + z.nettoCent, 0)), false],
        ...steuer.map((z): [string, string, boolean] => [`+ ${formatMwstProzent(z.satz)} % MwSt von ${geld(z.nettoCent)}`, geld(z.ustCent), false]),
        [b.summenText, geld(summe), true],
      ]
    : [
        [b.summenText, geld(summe), true],
        ...steuer.map((z): [string, string, boolean] => [`darin ${formatMwstProzent(z.satz)} % MwSt von netto ${geld(z.nettoCent)}`, geld(z.ustCent), false]),
      ]
  const summenHtml = summenZeilen.length === 0 ? '' : `
    <table class="summen">${summenZeilen.map(([t, w, fett]) => `<tr${fett ? ' class="brutto"' : ''}><td>${t}</td><td class="r">EUR ${w}</td></tr>`).join('')}</table>`

  const nachtext     = b.nachtext.filter(Boolean)
  const nachtextHtml = nachtext.map(t => `<p class="nachtext">${mitUmbruch(t)}</p>`).join('')
  const zahlungHtml  = b.zahlung ? `
    <div class="zahlen"><div>Einfach bezahlen per Scan &amp; Pay:</div>${qrSvg(epcInhalt({
      empfaenger: m.firmenname, iban: b.zahlung.iban, bic: b.zahlung.bic, betragCent: b.zahlung.betragCent, zweck: b.nummer,
    }), 26)}</div>` : ''
  const unterschriftHtml = b.unterschrift ? '<div class="unterschrift"><div>Ware erhalten: Datum, Unterschrift</div></div>' : ''

  // ---- Fußzeile und Seitenmaße ----
  const bank      = [m.iban ? `IBAN ${formatiereIban(m.iban)}` : '', m.bic ? `BIC ${m.bic}` : '', `UID ${m.uid}`].filter(Boolean).join('  ·  ')
  const fussMm    = 7 + 3.3 * (1 + (m.fusszeile ? zeilenZahl(m.fusszeile, 125) : 0))
  const nutzhoehe = HOEHE - OBEN - UNTEN - fussMm - 3
  const kopfMm    = KOPFZONE + 9 + 4.8 * b.daten.reduce((n, [, w]) => n + zeilenZahl(w, 70), 0) + (b.einleitung ? 4 + 4.6 * zeilenZahl(b.einleitung, 88) : 0) + 4
  const abschluss = 4 + 5.6 * summenZeilen.length + nachtext.reduce((s, t) => s + 3 + 4.6 * zeilenZahl(t, 88), 0)
    + (b.zahlung ? 36 : 0) + (b.unterschrift ? 24 : 0)
  const seiten = paginiere(zeilen, { erste: nutzhoehe - kopfMm - TABELLENKOPF, folge: nutzhoehe - FOLGEKOPF - TABELLENKOPF, abschluss })

  const k = b.kunde
  const anschrift = k ? [k.bezeichnung, k.strasse, [k.plz, k.ort].filter(Boolean).join(' ')].filter(Boolean).map(z => esc(z)).join('<br>') : ''
  const absender  = [m.firmenname, ...(m.kopftext ?? '').split('\n').slice(0, 2)].map(z => z.trim()).filter(Boolean).join(' · ')

  const seitenHtml = seiten.map((s, i) => {
    const kopf = i === 0 ? `
    <div class="kopfzone">
      <div class="firma">${m.logo ? `<img src="${esc(m.logo)}" alt="">` : ''}<strong>${esc(m.firmenname)}</strong>${m.kopftext ? `<br>${mitUmbruch(m.kopftext)}` : ''}</div>
      <div class="anschrift"><div class="absender">${esc(absender)}</div>${anschrift}</div>
      ${b.stempel ? `<div class="stempel">${esc(b.stempel)}</div>` : ''}
    </div>
    <h1>${esc(b.titel)} <span>Nr. ${b.nummer}</span>${b.titelZusatz ? ` <small>${esc(b.titelZusatz)}</small>` : ''}</h1>
    <table class="daten">${b.daten.map(([t, w]) => `<tr><td>${esc(t)}</td><td>${esc(w)}</td></tr>`).join('')}</table>
    ${b.einleitung ? `<p class="einleitung">${mitUmbruch(b.einleitung)}</p>` : ''}` : `
    <div class="folgekopf">${esc(m.firmenname)} · ${esc(b.titel)} ${b.nummer}${b.stempel ? ` · ${esc(b.stempel)}` : ''}</div>`
    const uebertrag = (text: string, cent: number) => b.mitPreisen
      ? `<tr class="uebertrag"><td colspan="${spalten.length - 1}">${text}</td><td class="r">${geld(cent)}</td></tr>` : ''
    return `
<div class="seite">
  ${b.exemplar ? `<div class="exemplar">${esc(b.exemplar)}</div>` : ''}
  ${kopf}
  <table class="positionen">
    <colgroup>${spalten.map(x => `<col style="width:${x.mm}mm">`).join('')}</colgroup>
    <thead><tr>${spalten.map(x => `<th class="${x.klasse}">${x.titel}</th>`).join('')}</tr></thead>
    <tbody>${s.uebertragVor !== null ? uebertrag(`Übertrag von Seite ${i}`, s.uebertragVor) : ''}${s.zeilen.map(z => z.html).join('')}${
      s.zwischensummeNach !== null ? uebertrag(`Übertrag auf Seite ${i + 2}`, s.zwischensummeNach) : ''}</tbody>
  </table>
  ${s.letzte ? `<div class="abschluss">${summenHtml}${nachtextHtml}${zahlungHtml}${unterschriftHtml}</div>` : ''}
  <div class="fuss" style="height:${fussMm}mm">${m.fusszeile ? `${mitUmbruch(m.fusszeile)}<br>` : ''}${esc(bank)}<span class="seitenzahl">Seite ${i + 1} von ${seiten.length}</span></div>
</div>`
  }).join('\n')

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<title>${esc(b.titel)} ${b.nummer} – ${esc(m.firmenname)}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #111; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .seite { position: relative; width: 210mm; height: ${HOEHE}mm; margin: 0 auto; padding: ${OBEN}mm 15mm ${UNTEN}mm 20mm; overflow: hidden; break-after: page; }
  .seite:last-child { break-after: auto; }
  .kopfzone { position: relative; height: ${KOPFZONE}mm; overflow: hidden; }
  .firma { position: absolute; top: 0; right: 0; width: 85mm; text-align: right; font-size: 8.5pt; line-height: 1.4; }
  .firma img { display: block; margin: 0 0 2mm auto; max-width: 80mm; max-height: 24mm; }
  .anschrift { position: absolute; top: 34mm; left: 0; width: 85mm; font-size: 10.5pt; line-height: 1.4; }
  .absender { font-size: 6.5pt; color: #444; border-bottom: 0.2mm solid #888; margin-bottom: 3mm; padding-bottom: 0.5mm; white-space: nowrap; overflow: hidden; }
  .stempel { position: absolute; right: 0; bottom: 2mm; border: 0.6mm solid #b91c1c; color: #b91c1c; font-weight: bold; padding: 1mm 3mm; }
  h1 { height: 9mm; font-size: 13pt; letter-spacing: 1px; white-space: nowrap; }
  h1 span { letter-spacing: 0; }
  h1 small { font-size: 8pt; font-weight: normal; letter-spacing: 0; }
  .daten td { line-height: 4.8mm; vertical-align: top; }
  .daten td:first-child { width: 38mm; color: #333; }
  .einleitung { margin-top: 4mm; line-height: 4.6mm; }
  .positionen { width: 175mm; margin-top: 4mm; border-collapse: collapse; table-layout: fixed; }
  .folgekopf { height: ${FOLGEKOPF - 4}mm; font-size: 8.5pt; color: #444; border-bottom: 0.2mm solid #888; }
  .positionen th { height: ${TABELLENKOPF}mm; font-size: 8pt; text-align: left; border-top: 0.3mm solid #111; border-bottom: 0.3mm solid #111; padding: 0 1mm; }
  .positionen td { padding: 1.2mm 1mm; line-height: 4.4mm; vertical-align: top; font-size: 9pt; }
  .positionen .pos td { border-bottom: 0.1mm solid #ddd; }
  .r, .positionen th.r { text-align: right; }
  .m, .positionen th.m { text-align: center; }
  .umbruch { overflow-wrap: anywhere; }
  .zusatz { font-size: 8pt; line-height: 3.8mm; color: #333; }
  .gruppe td { font-weight: bold; background: #f3f4f6; }
  .positionen .uebertrag td { height: ${MASSE.uebertrag}mm; font-style: italic; text-align: right; border-top: 0.2mm solid #888; }
  .abschluss { margin-top: 0; padding-top: 3mm; border-top: 0.3mm solid #111; }
  .summen { margin-left: auto; border-collapse: collapse; }
  .summen td { line-height: 5.2mm; padding-left: 8mm; }
  .summen .brutto td { font-weight: bold; font-size: 11pt; }
  .nachtext { margin-top: 3mm; line-height: 4.6mm; }
  .zahlen { margin-top: 3mm; } .zahlen svg { margin-top: 1.5mm; }
  .unterschrift { padding-top: 18mm; } .unterschrift div { width: 80mm; border-top: 0.2mm solid #111; padding-top: 1mm; font-size: 8pt; }
  .fuss { position: absolute; left: 20mm; right: 15mm; bottom: ${UNTEN}mm; border-top: 0.2mm solid #888; padding-top: 2mm; font-size: 7pt; line-height: 3.3mm; color: #333; overflow: hidden; }
  .seitenzahl { float: right; }
  .exemplar { position: absolute; top: 4mm; left: 20mm; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 1px; color: #444; border: 0.2mm solid #888; padding: 0.5mm 2.5mm; }
</style>
</head>
<body>
<div class="seiten">${seitenHtml}
</div>
<script>window.onload = () => window.print()</script>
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
    titel: 'ANGEBOT', nummer: formatBelegnummer('angebot', a.nummer), kunde: a.kunde, mitPreisen: true, summenText: 'Angebotssumme',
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
      ...(ls.length === 1 ? [['Lieferschein', `${lsNr[0]} vom ${formatDatumDe(ls[0]!.datum)}`] as [string, string]] : []),
      ...(ls.length > 1 ? [
        ['Lieferscheine', lsNr.join(', ')],
        ['Leistungszeitraum', `${formatDatumDe(ls[0]!.datum)} – ${formatDatumDe(ls[ls.length - 1]!.datum)}`],
      ] as [string, string][] : []),
      ...(forderung && faellig ? [['Fällig', tage! > 0 ? `zum ${faellig} ohne Abzug` : 'sofort ohne Abzug'] as [string, string]] : []),
    ],
    einleitung: opts.storno
      ? `Die Rechnung ${rechnungNr} ist hiermit storniert. Bitte überweisen Sie dazu nichts.`
      : m.einleitung || 'Wir bedanken uns für Ihren Auftrag und berechnen Ihnen folgende Lieferungen und Leistungen:',
    gruppen: ls.map((l, i) => ({
      positionen: l.positionen,
      ...(ls.length > 1 || l.periode ? { kopf: `Lieferschein ${lsNr[i]} vom ${formatDatumDe(l.datum)}${l.periode ? ` · Wartung ${periode(l.periode)}` : ''}` } : {}),
    })),
    nachtext: [sr.rechnungshinweis ?? '', opts.storno ? '' : m.schlusstext ?? ''],
    ...(forderung && m.iban ? { zahlung: { iban: m.iban, bic: m.bic, betragCent: sr.gesamtbetragCent } } : {}),
    ...(storniert ? { stempel: `STORNIERT am ${formatDatumDe(sr.storniertAm!)}` } : {}),
    ...(opts.exemplar ? { exemplar: opts.exemplar } : {}),
  }, m)
}
