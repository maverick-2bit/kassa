import { writeFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import type { AngebotPosition, LiferscheinResponse, RechnungMandantInfo, SammelrechnungResponse } from '@kassa/shared'
import { belegsumme } from '@kassa/shared'
import { epcInhalt, istBrief, qrSvg } from './beleg-brief'
import { generiereAngebotHtml, generiereLiferscheinHtml, generiereSammelrechnungHtml } from './rechnung'

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const m: RechnungMandantInfo = {
  firmenname: 'Muster & Co e.U.', uid: 'ATU12345678', kopftext: 'Hauptstraße 1\n8750 Judenburg\nTel. 03572 12345\nwww.beispiel.at',
  iban: 'AT611904300234573201', bic: 'BKAUATWW', zahlungszielTage: 14, logo: LOGO,
  schlusstext: 'Die Ware bleibt bis zur vollständigen Bezahlung unser Eigentum!', fusszeile: 'Irrtum und Druckfehler vorbehalten. Es gelten unsere AGB.',
}
const kunde = { id: 'k', nummer: 10042, bezeichnung: 'Gasthaus <Kette>', strasse: 'Dorfplatz 3', plz: '8700', ort: 'Leoben', uid: 'ATU87654321' } as NonNullable<LiferscheinResponse['kunde']>
const pos = (p: Partial<AngebotPosition>): AngebotPosition =>
  ({ bezeichnung: 'Service', menge: 1, einzelpreisBreutto: 12000, einzelpreisNettoCent: 10000, mwstSatz: 'normal', ...p })
const ls = (nummer: number, positionen: AngebotPosition[]): LiferscheinResponse =>
  ({ id: `l${nummer}`, nummer, datum: '2027-01-04T10:00:00.000Z', status: 'abgeschlossen', createdAt: '2027-01-04T10:00:00.000Z', kunde, positionen })
const sr = (lieferscheine: LiferscheinResponse[], extra: Partial<SammelrechnungResponse> = {}): SammelrechnungResponse => ({
  id: 's', nummer: 202700001, datum: '2027-01-05T10:00:00.000Z', createdAt: '2027-01-05T10:00:00.000Z', kunde, lieferscheine,
  gesamtbetragCent: belegsumme(lieferscheine.flatMap(l => l.positionen)), ...extra,
})
const ausgabe = process.env['BRIEF_AUSGABE']
const zeige = (name: string, html: string) => { if (ausgabe) writeFileSync(`${ausgabe}/${name}.html`, html.replace(/<script>.*<\/script>/, '')); return html }

describe('Auftragsbelege als Geschäftsbrief', () => {
  const einfach = [
    pos({ bezeichnung: 'Bondrucker Epson TM-T20III Ethernet', artikelnummer: 'EPS-TM20-ETH', einzelpreisNettoCent: 123450, rabattProzent: 25, seriennummern: ['X7AB012345'] }),
    pos({ bezeichnung: 'Arbeitszeit', menge: 1.5, einheit: 'Std.', zusatz: 'Einrichtung vor Ort\nEinschulung', einzelpreisNettoCent: 9500 }),
  ]

  it('Rechnung: Belegdaten, Nettospalten, Rabatt, Steuer, Fälligkeit und Zahlungs-QR', () => {
    const html = zeige('rechnung', generiereSammelrechnungHtml(sr([ls(202700001, einfach)]), m))
    for (const text of [
      'RECHNUNG <span>Nr. R2027001</span>', '(Bei Zahlung bitte immer angeben!)', '10042', 'L2027001 vom 04.01.2027', 'ATU87654321', 'zum 19.01.2027 ohne Abzug',
      'Rabatt %', '1.234,50', '925,88', 'Seriennummer: X7AB012345', 'Einrichtung vor Ort<br>Einschulung', '1,5', 'Std.',
      '+ 20 % MwSt von 1.068,38', '213,68', '1.282,06', 'unser Eigentum', 'Scan &amp; Pay', 'Gasthaus &lt;Kette&gt;', 'IBAN AT61 1904 3002 3457 3201',
    ]) expect(html, text).toContain(text)
    expect(html).not.toContain('Sammelrechnung')
  })

  it('Spalten nur, wenn es etwas zu zeigen gibt; Bruttopreise weisen die enthaltene Steuer aus', () => {
    const { einzelpreisNettoCent: _n, ...brutto } = pos({})
    const html = generiereSammelrechnungHtml(sr([ls(1, [brutto])]), m)
    expect(html).not.toContain('Rabatt %')
    expect(html).not.toContain('Art.-Nr.')
    expect(html).toContain('darin 20 % MwSt von netto 100,00')
    expect(html).toContain('L-0001')
  })

  it('Stornorechnung: eigene Nummer, negative Beträge, kein Zahlungs-QR', () => {
    const storno = sr([ls(202700001, einfach)], { storniertAm: '2027-01-08T10:00:00.000Z', stornoNummer: 202700001 })
    const html = zeige('storno', generiereSammelrechnungHtml(storno, m, { storno: true, exemplar: 'Kopie Buchhaltung' }))
    expect(html).toContain('Nr. ST2027001')
    expect(html).toContain('-1.282,06')
    expect(html).toContain('R2027001 vom 05.01.2027')
    expect(html).not.toContain('Scan &amp; Pay')
    expect(generiereSammelrechnungHtml(storno, m)).toContain('STORNIERT am 08.01.2027')
  })

  it('lange Rechnung über mehrere Lieferscheine: jede Position genau einmal, Übertrag je Seite', () => {
    const viele = (von: number) => Array.from({ length: 24 }, (_, i) => pos({
      bezeichnung: `Position ${von + i} mit einer etwas längeren Bezeichnung, die umbricht`, artikelnummer: `ART-${von + i}-LANG-0815`, rabattProzent: i % 3 ? 0 : 10,
      ...(i % 4 ? {} : { zusatz: 'Zusatztext zur Position, der auch einmal über mehr als eine Zeile gehen darf', seriennummern: ['SN-1000001', 'SN-1000002', 'SN-1000003'] }),
    }))
    const html = zeige('lang', generiereSammelrechnungHtml(sr([ls(202700001, viele(100)), ls(202700002, viele(200))], { rechnungshinweis: 'Fester Hinweis' }), m))
    for (let i = 0; i < 24; i++) for (const n of [100 + i, 200 + i]) expect(html.split(`Position ${n} mit`)).toHaveLength(2)
    const seiten = html.split('<div class="seite">').length - 1
    expect(seiten).toBeGreaterThan(2)
    expect(html.split('Übertrag von Seite').length).toBe(seiten)
    expect(html).toContain('Lieferschein L2027002 vom')
  })

  it('Lieferschein ohne Preise mit Unterschrift; Angebot mit Gültigkeit', () => {
    const l = zeige('lieferschein', generiereLiferscheinHtml({ ...ls(202700003, einfach), auftragNummer: 202700004 }, m))
    expect(l).toContain('AB2027004')
    expect(l).toContain('Ware erhalten')
    expect(l).not.toContain('E-Preis')
    expect(l).not.toContain('925,88')
    const a = zeige('angebot', generiereAngebotHtml({
      id: 'a', nummer: 202700007, datum: '2027-01-04T10:00:00.000Z', createdAt: '', status: 'offen', gueltigBis: '2027-02-01', positionen: einfach, gesamtbetragCent: 128206, kunde,
    }, m))
    expect(a).toContain('A2027007')
    expect(a).toContain('01.02.2027')
  })

  it('ohne Logo und Texte bleibt das bisherige Layout', () => {
    const schlicht: RechnungMandantInfo = { firmenname: 'Test', uid: 'ATU1', zahlungszielTage: 14 }
    expect(istBrief(schlicht)).toBe(false)
    const html = zeige('schlicht', generiereSammelrechnungHtml(sr([ls(1, einfach)]), schlicht))
    expect(html).toContain('<h1>Rechnung</h1>')
    expect(html).toContain('Einzelpreis netto')
    expect(html).toContain('925,88')
    expect(generiereLiferscheinHtml(ls(1, einfach), schlicht)).not.toContain('undefined')
  })
})

describe('Zahlungs-QR', () => {
  it('Inhalt nach EPC069-12', () => {
    expect(epcInhalt({ empfaenger: 'Muster e.U.', iban: 'AT61 1904 3002 3457 3201', bic: 'BKAUATWW', betragCent: 128206, zweck: 'R2027001' }))
      .toBe('BCD\n002\n1\nSCT\nBKAUATWW\nMuster e.U.\nAT611904300234573201\nEUR1282.06\n\n\nR2027001')
    expect(qrSvg('test', 26)).toMatch(/^<svg .*viewBox="0 0 21 21"/)
  })
})
