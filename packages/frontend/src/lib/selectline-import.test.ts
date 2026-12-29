import { describe, expect, it } from 'vitest'
import { ArtikelInputSchema, KundeInputSchema, LieferantInputSchema, WartungsvertragInputSchema, ersteVertragsperiode, positionFaellig, rechnungFaellig } from '@kassa/shared'
import {
  beginnFuerErstenMonat, landCode, mwstAusProzent, parseVertraege, vertragInput, vertragJahresnettoCent, nettoZuBruttoCent, parseArtikel, parseBestand, parseKunden, parseLieferanten, parsePreisgruppen, text, zahl,
} from './selectline-import'

describe('Spaltenzugriff', () => {
  it('findet Überschriften unabhängig von Groß-/Kleinschreibung, ß und Sonderzeichen', () => {
    expect(text({ 'Straße': ' Hauptstr. 1 ' }, 'strasse')).toBe('Hauptstr. 1')
    expect(text({ 'E-Mail': 'a@b.at' }, 'email')).toBe('a@b.at')
    expect(text({ A: null, a: 'x' }, 'a')).toBe('x')
  })
  it('liest Zahlen mit Komma und Punkt', () => {
    expect(zahl({ P: '12,50' }, 'p')).toBe(12.5)
    expect(zahl({ P: 12.5 }, 'p')).toBe(12.5)
    expect(zahl({ P: 'abc' }, 'p')).toBeNull()
    expect(zahl({ P: '' }, 'p')).toBeNull()
  })
  it('Länderkennzeichen → ISO', () => {
    expect(landCode('D')).toBe('DE')
    expect(landCode('A')).toBe('AT')
    expect(landCode('')).toBe('AT')
    expect(landCode('CH')).toBe('CH')
    expect(landCode('xyz')).toBe('AT')
  })
})

describe('Lieferanten', () => {
  const zeilen = [
    { Nummer: '70001', Firma: 'Kosatec Computer GmbH', 'Straße': 'Carl-Miele Straße 3', PLZ: '38112', Ort: 'Braunschweig', Land: 'D',
      Telefon: '+49 531 23544 3000', 'E-Mail': 'info@kosatec.de', UID: 'DE 123 456 789', 'Zahlungsbed.': '3', Notiz: 'Vorkasse' },
    { Nummer: '70002', Firma: '', Vorname: '', Name: '' },
    { Nummer: '70003', Firma: 'Alt GmbH', Inaktiv: 'ja' },
    { Nummer: '70004', Name: 'Huber', Vorname: 'Franz', 'E-Mail': 'kaputt', 'Zahlungsbed.': '14 Tage netto' },
  ]
  const r = parseLieferanten(zeilen)

  it('übernimmt Adresse, UID, Land und merkt sich die SelectLine-Nr. in der Notiz', () => {
    const k = r.eintraege[0]!
    expect(k.input).toMatchObject({
      name: 'Kosatec Computer GmbH', strasse: 'Carl-Miele Straße 3', plz: '38112', ort: 'Braunschweig', land: 'DE',
      uid: 'DE123456789', email: 'info@kosatec.de',
    })
    expect(k.input.notiz).toBe('SelectLine-Nr. 70001\nVorkasse')
  })
  it('überspringt leere und inaktive, verwirft ungültige E-Mail, ignoriert reine Zahlen als Zahlungsbedingung', () => {
    expect(r.eintraege.map(e => e.nummer)).toEqual(['70001', '70004'])
    expect(r.uebersprungen).toHaveLength(2)
    expect(r.eintraege[0]!.input.zahlungsbedingung).toBeNull()
    expect(r.eintraege[1]!.input.email).toBeNull()
    expect(r.eintraege[1]!.input.name).toBe('Franz Huber')
    expect(r.eintraege[1]!.input.zahlungsbedingung).toBe('14 Tage netto')
  })
  it('jedes Ergebnis besteht die API-Validierung', () => {
    for (const e of r.eintraege) expect(LieferantInputSchema.safeParse(e.input).success, e.nummer).toBe(true)
  })
})

describe('Kunden', () => {
  it('übernimmt das Zahlungsziel; Skonto steht in den Notizen, „bereits bezahlt" (0 Tage) zählt nicht', () => {
    const [zehn, skonto, bezahlt, alt] = parseKunden([
      { Nummer: '1', Firma: 'A', 'Zahlungsbed.': '3', 'Zahlungsbedingung (Text)': '10 Tage netto', 'Zahlungsziel (Tage)': 10 },
      { Nummer: '2', Firma: 'B', 'Zahlungsbed.': '2', 'Zahlungsbedingung (Text)': '10 T 2%, 30 Tage netto', 'Zahlungsziel (Tage)': 30 },
      { Nummer: '3', Firma: 'C', 'Zahlungsbed.': '14', 'Zahlungsbedingung (Text)': 'bereits bezahlt', 'Zahlungsziel (Tage)': 0 },
      { Nummer: '4', Firma: 'D', 'Zahlungsbed.': '9' },
    ]).eintraege.map(e => e.input)
    expect(zehn).toMatchObject({ zahlungszielTage: 10, notizen: 'SelectLine Kd.-Nr. 1' })
    expect(skonto).toMatchObject({ zahlungszielTage: 30, notizen: 'SelectLine Kd.-Nr. 2\nZahlungsbedingung: 10 T 2%, 30 Tage netto' })
    expect(bezahlt).not.toHaveProperty('zahlungszielTage')
    expect(alt).not.toHaveProperty('zahlungszielTage')
  })

  const r = parseKunden([
    { Nummer: '5053', Firma: 'API Österreich GmbH', 'Straße': 'Wienerstraße 111', PLZ: '2700', Ort: 'Wiener Neustadt', Land: 'A', Telefon: '0502155-0', 'E-Mail': 'vertrieb@api.at', UID: 'ATU1' },
    { Nummer: '3002', Name: 'Danci', Vorname: 'Ion', Ort: 'Unterpremstätten' },
    { Nummer: '3003', Vorname: 'Nur Vorname' },
    { Nummer: '9', Firma: '', Name: '', Vorname: '' },
    { Nummer: '8', Firma: 'Alt', Inaktiv: 'ja' },
  ])
  it('Firmenkunde wird vollständig übernommen, Marke steht in den Notizen', () => {
    expect(r.eintraege[0]!.input).toMatchObject({ firma: 'API Österreich GmbH', land: 'AT', plz: '2700', uid: 'ATU1', email: 'vertrieb@api.at' })
    expect(r.eintraege[0]!.input.notizen).toBe('SelectLine Kd.-Nr. 5053')
  })
  it('Privatkunde: Name → Nachname, Vorname bleibt erhalten', () => {
    expect(r.eintraege[1]!.input).toMatchObject({ nachname: 'Danci', vorname: 'Ion', ort: 'Unterpremstätten' })
  })
  it('nur Vorname genügt als Nachname; ganz ohne Namen und inaktive werden übersprungen', () => {
    expect(r.eintraege[2]!.input.nachname).toBe('Nur Vorname')
    expect(r.eintraege).toHaveLength(3)
    expect(r.uebersprungen).toHaveLength(2)
  })
  it('jedes Ergebnis besteht die API-Validierung', () => {
    for (const e of r.eintraege) expect(KundeInputSchema.safeParse(e.input).success, e.nummer).toBe(true)
  })
})

describe('Artikel', () => {
  it('Steuersätze', () => {
    expect(mwstAusProzent(20)).toBe('normal')
    expect(mwstAusProzent(10)).toBe('ermaessigt1')
    expect(mwstAusProzent(4.9)).toBe('ermaessigt3')
    expect(mwstAusProzent(7)).toBeNull()
    expect(mwstAusProzent(null)).toBeNull()
  })

  const r = parseArtikel([
    { Artikelnummer: '4670803', EAN: '8715946708034', Bezeichnung: 'Epson 604XL yellow', Warengruppe: 'Tinte', 'Steuer %': 20,
      'VK netto (Listenpreis)': 40.83, 'VK brutto': 49, 'Einkaufspreis (letzter)': 33.33, Lieferant: '70001', Hersteller: 'Epson', 'Hersteller-Art.Nr.': 'C13T10H44010' },
    { Artikelnummer: 'X1', Bezeichnung: 'Nur netto', 'Steuer %': 10, 'VK netto (Listenpreis)': 10 },
    { Artikelnummer: 'X2', Bezeichnung: 'Ohne Preis', 'Steuer %': 20 },
    { Artikelnummer: 'X3', Bezeichnung: 'Inaktiv', Inaktiv: 'ja' },
    { Artikelnummer: 'X4', Bezeichnung: '' },
  ])
  it('übernimmt Preise in Cent, EAN, Einkauf, Hersteller; SelectLine-Nr. wird Lieferanten-Artikelnummer', () => {
    const a = r.eintraege[0]!
    expect(a.input).toMatchObject({
      bezeichnung: 'Epson 604XL yellow', preisBruttoCent: 4900, mwstSatz: 'normal', ean: '8715946708034', einkaufspreisCent: 3333,
      lieferantenArtikelnummer: '4670803', hersteller: 'Epson', herstellerArtikelnummer: 'C13T10H44010',
    })
    expect(a.warengruppe).toBe('Tinte')
    expect(a.lieferantNummer).toBe('70001')
    expect(a.hatVerkaufspreis).toBe(true)
  })
  it('Seriennummernpflicht kommt aus der eigenen Spalte; ohne Spalte bleibt sie aus', () => {
    const { eintraege } = parseArtikel(['ja', 'nein', ''].map((Seriennummern, i) => ({ Artikelnummer: `S${i}`, Bezeichnung: `Drucker ${i}`, 'Steuer %': 20, 'VK brutto': 10, Seriennummern })))
    expect(eintraege.map(e => e.input.seriennummernAktiv)).toEqual([true, false, false])
    expect(r.eintraege[0]!.input.seriennummernAktiv).toBe(false)
  })
  it('rechnet Netto-Listenpreis mit Steuersatz auf Brutto um', () => {
    expect(r.eintraege[1]!.input.preisBruttoCent).toBe(1100)
    expect(r.eintraege[1]!.input.mwstSatz).toBe('ermaessigt1')
  })
  it('zählt Artikel ohne Verkaufspreis; überspringt inaktive und unbenannte', () => {
    expect(r.ohnePreis).toBe(1)
    expect(r.eintraege.map(e => e.nummer)).toEqual(['4670803', 'X1', 'X2'])
    expect(r.uebersprungen).toHaveLength(2)
  })
  it('jedes Ergebnis besteht die API-Validierung (mit Mandant)', () => {
    for (const e of r.eintraege) {
      const p = ArtikelInputSchema.safeParse({ ...e.input, mandantId: '11111111-1111-4111-8111-111111111111' })
      expect(p.success, e.nummer).toBe(true)
    }
  })
})

describe('Preisgruppen → Preislisten', () => {
  const zeilen = [
    { Artikelnummer: 'A1', Bezeichnung: 'Toner', 'Preisgruppe 1 – Elektro Pauritsch (netto)': 40, 'Preisgruppe 2 – Tersus (netto)': 50.25, 'Preisgruppe 4 (netto)': null, 'Preisgruppe 5 (netto)': '' },
    { Artikelnummer: 'A2', Bezeichnung: 'Kabel', 'Preisgruppe 1 – Elektro Pauritsch (netto)': null, 'Preisgruppe 2 – Tersus (netto)': '1,5', 'Preisgruppe 4 (netto)': null, 'Preisgruppe 5 (netto)': '' },
    { Artikelnummer: 'A3', Bezeichnung: 'Alt', Inaktiv: 'ja', 'Preisgruppe 2 – Tersus (netto)': 9 },
    { Artikelnummer: '',   Bezeichnung: 'Ohne Nummer', 'Preisgruppe 2 – Tersus (netto)': 9 },
  ]
  const g = parsePreisgruppen(zeilen as never)

  it('findet die Gruppen mit Namen aus der Überschrift; leere Gruppen fehlen', () => {
    expect(g.map(x => [x.nummer, x.name])).toEqual([['1', 'Elektro Pauritsch'], ['2', 'Tersus']])
  })
  it('liest Preise (Zahl oder Text mit Komma); inaktive Artikel und Zeilen ohne Nummer zählen nicht', () => {
    expect(g[1]!.eintraege).toEqual([{ artikelNr: 'A1', nettoEuro: 50.25 }, { artikelNr: 'A2', nettoEuro: 1.5 }])
    expect(g[0]!.eintraege).toEqual([{ artikelNr: 'A1', nettoEuro: 40 }])
  })
  it('Gruppe ohne Namen in der Überschrift heißt „Preisgruppe N"', () => {
    const r = parsePreisgruppen([{ Artikelnummer: 'A1', 'Preisgruppe 4 (netto)': 7 }] as never)
    expect(r).toEqual([{ nummer: '4', name: 'Preisgruppe 4', eintraege: [{ artikelNr: 'A1', nettoEuro: 7 }] }])
  })
  it('keine Preisgruppen-Spalten → leer', () => {
    expect(parsePreisgruppen([{ Artikelnummer: 'A1', Bezeichnung: 'X' }] as never)).toEqual([])
  })
  it('netto → brutto je Steuersatz, kaufmännisch gerundet', () => {
    expect(nettoZuBruttoCent(50.25, 'normal')).toBe(6030)
    expect(nettoZuBruttoCent(10, 'ermaessigt1')).toBe(1100)
    expect(nettoZuBruttoCent(33.33, 'normal')).toBe(4000)
    expect(nettoZuBruttoCent(0, 'normal')).toBe(0)
    expect(nettoZuBruttoCent(10, 'null')).toBe(1000)
  })
})

describe('Wartungsverträge', () => {
  const zeile = (z: Record<string, unknown>) => ({
    Vertragsnummer: 'W2022001', Kundennummer: '1001', Kunde: 'Muster GmbH', 'Übernehmen': 'ja', 'Erster Monat': '2027-01', Rechnung: 'vierteljährlich',
    Artikelnummer: '2500100', Bezeichnung: 'Monatslizenz', Menge: 1, Einheit: 'Stk.', 'Einzelpreis netto': 23, 'Rabatt %': null, 'Steuer %': 20,
    Intervall: 'monatlich', 'Fällig im Monat': null, Vertragsbeginn: '2022-08-01', Hinweis: 'Zertifikat ergänzt', ...z,
  })
  const KASSE = '11111111-1111-4111-8111-111111111111'
  const KUNDE = '22222222-2222-4222-8222-222222222222'
  const zertifikat = { Artikelnummer: '7007451', Bezeichnung: 'Zertifikat B', 'Einzelpreis netto': 59, Intervall: 'jährlich', 'Fällig im Monat': 7, Hinweis: '' }

  it('monatliche Lizenz mit jährlichem Zertifikat: erster Lieferschein im Jänner, Rechnung im März, Zertifikat im Juli', () => {
    const { eintraege, uebersprungen } = parseVertraege([zeile({}), zeile(zertifikat)])
    expect(uebersprungen).toEqual([])
    const input = vertragInput(eintraege[0]!, KASSE, KUNDE, new Map([['2500100', KASSE]]))
    expect(WartungsvertragInputSchema.safeParse(input).success).toBe(true)
    expect(input).toMatchObject({ beginn: '2026-12-31', rechnungsIntervall: 'quartal', notiz: 'SelectLine-Vertrag W2022001\nBeginn in SelectLine: 2022-08-01\nZertifikat ergänzt' })
    expect(input.positionen[0]).toMatchObject({ artikelId: KASSE, einzelpreisNettoCent: 2300, einzelpreisBreutto: 2760, mwstSatz: 'normal', intervall: 'monatlich' })
    const erste = ersteVertragsperiode(input.beginn)
    expect(erste).toBe('2027-01')
    const monate = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`)
    const faellig = (i: number) => monate.filter(m => positionFaellig({ ...input.positionen[i]!, intervall: input.positionen[i]!.intervall! }, m, erste))
    expect(faellig(0)).toEqual(monate)
    expect(faellig(1)).toEqual(['2027-07'])
    expect(monate.filter(m => rechnungFaellig('quartal', m, erste))).toEqual(['2027-03', '2027-06', '2027-09', '2027-12'])
    expect(vertragJahresnettoCent(eintraege[0]!)).toBe(12 * 2300 + 5900)
  })
  it('Jahresvertrag im Voraus: Lieferung und Rechnung im selben Monat', () => {
    const { eintraege } = parseVertraege([zeile({ 'Erster Monat': '2027-03', Rechnung: 'monatlich', Menge: 12, 'Rabatt %': 20, Intervall: 'jährlich', 'Fällig im Monat': 3 })])
    const input = vertragInput(eintraege[0]!, KASSE, KUNDE, new Map())
    expect(input.beginn).toBe('2027-02-28')
    expect(ersteVertragsperiode(input.beginn)).toBe('2027-03')
    expect(rechnungFaellig('monatlich', '2027-03', '2027-03')).toBe(true)
    expect(vertragJahresnettoCent(eintraege[0]!)).toBe(22080)
  })
  it('lässt einen Vertrag mit unlesbarer Zeile ganz aus und nennt den Grund', () => {
    const r = parseVertraege([zeile({}), zeile({ ...zertifikat, 'Einzelpreis netto': '' }), zeile({ Vertragsnummer: 'W2', 'Übernehmen': 'nein' })])
    expect(r.eintraege.map(v => [v.nummer, v.uebernehmen])).toEqual([['W2', false]])
    expect(r.uebersprungen).toEqual(['W2022001: Position „Zertifikat B": ohne Einzelpreis'])
  })
  it('Beginn liegt immer am letzten Tag des Vormonats', () => {
    expect(beginnFuerErstenMonat('2028-03')).toBe('2028-02-29')
  })
})

describe('Lagerbestand aus SelectLine', () => {
  it('nimmt nur aktive Lagerartikel; negative Bestände werden 0 und gemeldet', () => {
    const z = (nr: string, bestand: unknown, extra: object = {}) => ({ Artikelnummer: nr, Bezeichnung: `Artikel ${nr}`, Lagerartikel: 'ja', Lagerbestand: bestand, 'Einkaufspreis (letzter)': 12.345, ...extra })
    const r = parseBestand([z('1', 3), z('2', -4), z('3', null, { 'Einkaufspreis (letzter)': null }), z('4', 5, { Lagerartikel: 'nein' }), z('5', 5, { Inaktiv: 'ja' }), { Bezeichnung: 'ohne Nummer', Lagerartikel: 'ja' }])
    expect(r.eintraege).toEqual([
      { nummer: '1', bezeichnung: 'Artikel 1', menge: 3, einkaufspreisCent: 1235 },
      { nummer: '2', bezeichnung: 'Artikel 2', menge: 0, einkaufspreisCent: 1235 },
      { nummer: '3', bezeichnung: 'Artikel 3', menge: 0, einkaufspreisCent: null },
    ])
    expect(r.negativ).toEqual(['Artikel 2: -4'])
  })
})
