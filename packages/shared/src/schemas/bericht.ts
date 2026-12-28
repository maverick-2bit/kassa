import { z } from 'zod'
import { MwStZeileSchema } from './tagesabschluss.js'

// ---------------------------------------------------------------------------
// Filter
// ---------------------------------------------------------------------------

export const BerichtGruppierungSchema = z.enum(['tag', 'woche', 'monat'])
export type BerichtGruppierung = z.infer<typeof BerichtGruppierungSchema>

export const BerichtFilterSchema = z.object({
  /** Kassen-IDs; leer = alle zugänglichen Kassen des Mandanten */
  kasseIds:          z.array(z.string().guid()).default([]),
  /** Startdatum YYYY-MM-DD (Geschäftstag; ohne verschobenen Tagesbeginn = Wiener Kalendertag) */
  von:               z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  /** Enddatum YYYY-MM-DD (Geschäftstag, inklusiv) */
  bis:               z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  /** Nur Zielrechnungen (Verkauf auf offenen Posten) anzeigen */
  nurZielrechnungen: z.boolean().default(false),
  /** Optionaler Uhrzeit-Filter (Wiener Ortszeit, HH:MM). Über Mitternacht erlaubt:
   *  zeitVon 22:00 / zeitBis 02:00 liefert die Nachtstunden. */
  zeitVon:           z.string().regex(/^\d{2}:\d{2}$/).optional(),
  zeitBis:           z.string().regex(/^\d{2}:\d{2}$/).optional(),
  /** Zeitliche Gruppierung der Tabelle */
  gruppierung:       BerichtGruppierungSchema.default('tag'),
})
export type BerichtFilter = z.infer<typeof BerichtFilterSchema>

// ---------------------------------------------------------------------------
// Ergebnis
// ---------------------------------------------------------------------------

export const BerichtZeileSchema = z.object({
  /** Periodenbezeichnung: YYYY-MM-DD (Tag), YYYY-KWww (Woche), YYYY-MM (Monat) */
  periode:      z.string(),
  anzahlBelege: z.number().int(),
  anzahlStornos: z.number().int(),
  umsatzCent:   z.number().int(),
  barCent:      z.number().int(),
  karteCent:    z.number().int(),
  sonstigCent:  z.number().int(),
  /** Umsatz aus Zielrechnungen (Verkauf auf offenen Posten) — Teilmenge des Umsatzes */
  zielCent:            z.number().int(),
  anzahlZielrechnungen: z.number().int(),
})
export type BerichtZeile = z.infer<typeof BerichtZeileSchema>

export const BerichtGesamtSchema = z.object({
  anzahlBelege:  z.number().int(),
  anzahlStornos: z.number().int(),
  umsatzCent:    z.number().int(),
  barCent:       z.number().int(),
  karteCent:     z.number().int(),
  sonstigCent:   z.number().int(),
  zielCent:            z.number().int(),
  anzahlZielrechnungen: z.number().int(),
  mwst:          z.array(MwStZeileSchema),
})
export type BerichtGesamt = z.infer<typeof BerichtGesamtSchema>

/** Eine Rechnung oder Stornorechnung aus dem Angebotszweig (Angebot → Lieferschein → Rechnung) */
export const RechnungsBuchungSchema = z.object({
  /** „SR-0001" bzw. „ST-0001" */
  nummer:     z.string(),
  art:        z.enum(['rechnung', 'storno']),
  /** ISO-Zeitpunkt der Rechnung bzw. des Stornos */
  datum:      z.string(),
  kunde:      z.string().optional(),
  /** Storno: negativ */
  bruttoCent: z.number().int(),
  nettoCent:  z.number().int(),
  ustCent:    z.number().int(),
  mwst:       z.array(MwStZeileSchema),
})
export type RechnungsBuchung = z.infer<typeof RechnungsBuchungSchema>

/**
 * Rechnungen ohne Kassenbeleg. Bewusst getrennt vom Kassenumsatz: Sie stehen in keinem Tagesabschluss und in keinem
 * RKSV-Beleg — die Summe der Kasse muss weiterhin zum Z-Bon passen.
 */
export const BerichtRechnungenSchema = z.object({
  bruttoCent: z.number().int(),
  nettoCent:  z.number().int(),
  ustCent:    z.number().int(),
  mwst:       z.array(MwStZeileSchema),
  buchungen:  z.array(RechnungsBuchungSchema),
})
export type BerichtRechnungen = z.infer<typeof BerichtRechnungenSchema>

export const BerichtResponseSchema = z.object({
  von:         z.string(),
  bis:         z.string(),
  kasseIds:    z.array(z.string().guid()),
  zeilen:      z.array(BerichtZeileSchema),
  gesamt:      BerichtGesamtSchema,
  /** Fehlt mit Uhrzeit-Filter — Rechnungen haben kein sinnvolles Zeitfenster */
  rechnungen:  BerichtRechnungenSchema.optional(),
})
export type BerichtResponse = z.infer<typeof BerichtResponseSchema>

// ---------------------------------------------------------------------------
// Artikel-Umsatzbericht
// ---------------------------------------------------------------------------

export const ArtikelBerichtFilterSchema = z.object({
  kasseIds: z.array(z.string().guid()).default([]),
  von:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  /** Maximale Anzahl zurückgegebener Artikel (Standard: 200) */
  limit:    z.coerce.number().int().min(1).max(1000).default(200),
})
export type ArtikelBerichtFilter = z.infer<typeof ArtikelBerichtFilterSchema>

export const ArtikelBerichtZeileSchema = z.object({
  bezeichnung:  z.string(),
  mengeSumme:   z.number().int(),
  umsatzCent:   z.number().int(),
})
export type ArtikelBerichtZeile = z.infer<typeof ArtikelBerichtZeileSchema>

export const ArtikelBerichtResponseSchema = z.object({
  von:      z.string(),
  bis:      z.string(),
  kasseIds: z.array(z.string().guid()),
  zeilen:   z.array(ArtikelBerichtZeileSchema),
})
export type ArtikelBerichtResponse = z.infer<typeof ArtikelBerichtResponseSchema>

// ---------------------------------------------------------------------------
// Warengruppen-Bericht
// ---------------------------------------------------------------------------

export const WarengruppeBerichtFilterSchema = ArtikelBerichtFilterSchema

export const WarengruppeBerichtZeileSchema = z.object({
  kategorieName: z.string(),
  mengeSumme:    z.number().int(),
  umsatzCent:    z.number().int(),
})
export type WarengruppeBerichtZeile = z.infer<typeof WarengruppeBerichtZeileSchema>

export const WarengruppeBerichtResponseSchema = z.object({
  von:      z.string(),
  bis:      z.string(),
  kasseIds: z.array(z.string().guid()),
  zeilen:   z.array(WarengruppeBerichtZeileSchema),
})
export type WarengruppeBerichtResponse = z.infer<typeof WarengruppeBerichtResponseSchema>

// ---------------------------------------------------------------------------
// Stunden-Bericht (Umsatz nach Tageszeit)
// ---------------------------------------------------------------------------

export const StundenBerichtFilterSchema = z.object({
  kasseIds: z.array(z.string().guid()).default([]),
  von:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
})
export type StundenBerichtFilter = z.infer<typeof StundenBerichtFilterSchema>

export const StundenBerichtZeileSchema = z.object({
  stunde:        z.number().int().min(0).max(23),
  anzahlBelege:  z.number().int(),
  anzahlStornos: z.number().int(),
  umsatzCent:    z.number().int(),
  barCent:       z.number().int(),
  karteCent:     z.number().int(),
  sonstigCent:   z.number().int(),
})
export type StundenBerichtZeile = z.infer<typeof StundenBerichtZeileSchema>

export const StundenBerichtResponseSchema = z.object({
  von:      z.string(),
  bis:      z.string(),
  kasseIds: z.array(z.string().guid()),
  /** Immer 24 Einträge (Stunde 0–23), Stunden ohne Umsatz mit Nullwerten. Die Reihenfolge beginnt bei der Stunde des Tagesbeginns (06:00 → 6, 7, …, 23, 0, …, 5). */
  zeilen:   z.array(StundenBerichtZeileSchema),
  gesamt:   BerichtGesamtSchema,
})
export type StundenBerichtResponse = z.infer<typeof StundenBerichtResponseSchema>

// ---------------------------------------------------------------------------
// Kellner-Bericht (Umsatz pro Kellner / Servicekraft)
// ---------------------------------------------------------------------------

export const KellnerBerichtFilterSchema = z.object({
  kasseIds: z.array(z.string().guid()).default([]),
  von:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
})
export type KellnerBerichtFilter = z.infer<typeof KellnerBerichtFilterSchema>

export const KellnerBerichtZeileSchema = z.object({
  kellner:       z.string(),
  anzahlBelege:  z.number().int(),
  anzahlStornos: z.number().int(),
  umsatzCent:    z.number().int(),
  barCent:       z.number().int(),
  karteCent:     z.number().int(),
  sonstigCent:   z.number().int(),
})
export type KellnerBerichtZeile = z.infer<typeof KellnerBerichtZeileSchema>

export const KellnerBerichtResponseSchema = z.object({
  von:      z.string(),
  bis:      z.string(),
  kasseIds: z.array(z.string().guid()),
  zeilen:   z.array(KellnerBerichtZeileSchema),
  gesamt:   BerichtGesamtSchema,
})
export type KellnerBerichtResponse = z.infer<typeof KellnerBerichtResponseSchema>

// ---------------------------------------------------------------------------
// Kassen-Vergleich (alle Kassen eines Mandanten nebeneinander)
// ---------------------------------------------------------------------------

export const KassenVergleichFilterSchema = z.object({
  von: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
})
export type KassenVergleichFilter = z.infer<typeof KassenVergleichFilterSchema>

export const KassenVergleichZeileSchema = z.object({
  kasseId:       z.string().guid(),
  kassenId:      z.string(),
  bezeichnung:   z.string().nullable(),
  anzahlBelege:  z.number().int(),
  anzahlStornos: z.number().int(),
  umsatzCent:    z.number().int(),
  barCent:       z.number().int(),
  karteCent:     z.number().int(),
  sonstigCent:   z.number().int(),
  avgBonCent:    z.number().int(),
})
export type KassenVergleichZeile = z.infer<typeof KassenVergleichZeileSchema>

export const KassenVergleichResponseSchema = z.object({
  von:    z.string(),
  bis:    z.string(),
  zeilen: z.array(KassenVergleichZeileSchema),
  gesamt: BerichtGesamtSchema,
})
export type KassenVergleichResponse = z.infer<typeof KassenVergleichResponseSchema>

// ---------------------------------------------------------------------------
// Buchungsjournal-Filter (DATEV/BMD-Export)
// ---------------------------------------------------------------------------

export const BuchungsjournalFilterSchema = z.object({
  kasseIds: z.array(z.string().guid()).default([]),
  von:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
})
export type BuchungsjournalFilter = z.infer<typeof BuchungsjournalFilterSchema>

// ---------------------------------------------------------------------------
// Küchen-Bericht (KDS-Durchlaufzeiten je Station/Artikel + Stoßzeiten)
// ---------------------------------------------------------------------------

export const KuechenBerichtFilterSchema = z.object({
  von: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
  bis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ungültiges Datum (YYYY-MM-DD)'),
})
export type KuechenBerichtFilter = z.infer<typeof KuechenBerichtFilterSchema>

export const KuechenBerichtStationZeileSchema = z.object({
  station:       z.string(),
  anzahlBons:    z.number().int(),
  avgMinuten:    z.number(),
  medianMinuten: z.number(),
  maxMinuten:    z.number(),
})
export type KuechenBerichtStationZeile = z.infer<typeof KuechenBerichtStationZeileSchema>

export const KuechenBerichtArtikelZeileSchema = z.object({
  bezeichnung: z.string(),
  anzahl:      z.number().int(),
  /** Ø der Durchlaufzeit der Bons, auf denen der Artikel stand (Näherung) */
  avgMinuten:  z.number(),
})
export type KuechenBerichtArtikelZeile = z.infer<typeof KuechenBerichtArtikelZeileSchema>

export const KuechenBerichtStundenZeileSchema = z.object({
  stunde:     z.number().int(),
  anzahlBons: z.number().int(),
})
export type KuechenBerichtStundenZeile = z.infer<typeof KuechenBerichtStundenZeileSchema>

export const KuechenBerichtVerlaufZeileSchema = z.object({
  /** Bucket-Beginn (Wiener Zeit): 'YYYY-MM-DD' (Tag) bzw. 'YYYY-MM-DD HH:00' (Stunde) */
  zeitpunkt:  z.string(),
  station:    z.string(),
  anzahlBons: z.number().int(),
  avgMinuten: z.number(),
})
export type KuechenBerichtVerlaufZeile = z.infer<typeof KuechenBerichtVerlaufZeileSchema>

export const KuechenBerichtResponseSchema = z.object({
  von:              z.string(),
  bis:              z.string(),
  gesamtBons:       z.number().int(),
  avgMinutenGesamt: z.number(),
  /** Noch offene (nicht erledigte) Bons im Zeitraum — Vollständigkeits-Hinweis */
  offeneBons:       z.number().int(),
  stationen:        z.array(KuechenBerichtStationZeileSchema),
  topArtikel:       z.array(KuechenBerichtArtikelZeileSchema),
  stunden:          z.array(KuechenBerichtStundenZeileSchema),
  /** Ø-Zubereitungszeit im Zeitverlauf je Station — Ein-Tages-Zeitraum stundenweise, sonst tageweise */
  granularitaet:    z.enum(['stunde', 'tag']),
  verlauf:          z.array(KuechenBerichtVerlaufZeileSchema),
})
export type KuechenBerichtResponse = z.infer<typeof KuechenBerichtResponseSchema>

// ---------------------------------------------------------------------------
// Bericht auf dem Bondrucker ausgeben
// ---------------------------------------------------------------------------

/**
 * Die Berichts-Seite schickt die Tabelle so, wie sie auch in den CSV-Export geht
 * (erste Zeile = Spaltenüberschriften). Der Server macht daraus einen Bon — so
 * braucht es für jeden Bericht keinen eigenen Drucker-Code.
 */
export const BerichtDruckInputSchema = z.object({
  kasseId:    z.string().guid(),
  /** Drucker der Bibliothek; fehlt er, druckt der Bondrucker der Kasse */
  druckerId:  z.string().guid().optional(),
  titel:      z.string().min(1).max(60),
  /** Zeitraum / Hinweis unter dem Titel, z. B. "01.10.2026 – 07.10.2026" */
  zeitraum:   z.string().max(80).optional(),
  /** Welche Kasse(n) der Bericht umfasst, z. B. "Bar [2], Terrasse [3]" — steht im Kopf des Bons */
  kassen:     z.string().max(300).optional(),
  zeilen:     z.array(z.array(z.string().max(120)).max(12)).min(1).max(500),
})

export type BerichtDruckInput = z.infer<typeof BerichtDruckInputSchema>
