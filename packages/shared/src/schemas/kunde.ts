import { z } from 'zod'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Lesbarer Anzeigename: "Firma / Vorname Nachname", fallback auf verfügbare Teile */
export function kundeBezeichnung(k: {
  firma?: string | null
  vorname?: string | null
  nachname?: string | null
}): string {
  const name = [k.vorname, k.nachname].filter(Boolean).join(' ')
  if (k.firma && name) return `${k.firma} / ${name}`
  return k.firma ?? name ?? '(Unbekannt)'
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** Kundennummer: frei wählbar, je Betrieb nur einmal */
export const KundennummerSchema = z.number().int().min(1).max(99_999_999)

export const KundeInputSchema = z.object({
  /** Fehlt sie, zählt die Kassa von der zuletzt vergebenen Nummer weiter */
  nummer:   KundennummerSchema.optional(),
  /** Datenübernahme: die mitgebrachte Nummer verstellt die Zählung nicht */
  zaehlungBehalten: z.boolean().optional(),
  firma:    z.string().trim().max(200).optional(),
  vorname:  z.string().trim().max(100).optional(),
  nachname: z.string().trim().max(100).optional(),
  email:    z.string().trim().max(200).optional(),
  telefon:  z.string().trim().max(50).optional(),
  strasse:  z.string().trim().max(200).optional(),
  plz:      z.string().trim().max(20).optional(),
  ort:      z.string().trim().max(100).optional(),
  land:         z.string().trim().length(2).default('AT'),
  uid:          z.string().trim().max(30).optional(),
  kreditAktiv:  z.boolean().default(false),
  rechnungPerMail: z.boolean().default(false),
  notizen:      z.string().trim().max(2000).nullable().optional(),
  /** Preisliste mit Sonderpreisen für diesen Kunden; null/fehlt = normale Preise */
  preislisteId: z.string().guid().nullable().optional(),
  /** Abweichendes Zahlungsziel in Tagen; null/fehlt = Vorgabe des Betriebs */
  zahlungszielTage: z.number().int().min(0).max(365).nullable().optional(),
  /** Fester Hinweis auf jeder Rechnung dieses Kunden (z. B. Übergang der Steuerschuld) */
  rechnungshinweis: z.string().trim().max(500).nullable().optional(),
}).refine(d => d.firma || d.nachname, {
  message: 'Firma oder Nachname ist erforderlich',
  path:    ['nachname'],
}).refine(d => !d.rechnungPerMail || !!d.email, {
  message: 'Für den Rechnungsversand per E-Mail ist eine E-Mail-Adresse nötig',
  path:    ['email'],
})
export type KundeInput = z.infer<typeof KundeInputSchema>

export const KundeUpdateSchema = z.object({
  nummer:   KundennummerSchema.optional(),
  firma:    z.string().trim().max(200).optional(),
  vorname:  z.string().trim().max(100).optional(),
  nachname: z.string().trim().max(100).optional(),
  email:    z.string().trim().max(200).optional(),
  telefon:  z.string().trim().max(50).optional(),
  strasse:  z.string().trim().max(200).optional(),
  plz:      z.string().trim().max(20).optional(),
  ort:      z.string().trim().max(100).optional(),
  land:        z.string().trim().length(2).optional(),
  uid:         z.string().trim().max(30).optional(),
  aktiv:       z.boolean().optional(),
  kreditAktiv: z.boolean().optional(),
  rechnungPerMail: z.boolean().optional(),
  notizen:     z.string().trim().max(2000).nullable().optional(),
  preislisteId: z.string().guid().nullable().optional(),
  /** Abweichendes Zahlungsziel in Tagen; null/fehlt = Vorgabe des Betriebs */
  zahlungszielTage: z.number().int().min(0).max(365).nullable().optional(),
  /** Fester Hinweis auf jeder Rechnung dieses Kunden (z. B. Übergang der Steuerschuld) */
  rechnungshinweis: z.string().trim().max(500).nullable().optional(),
})
export type KundeUpdate = z.infer<typeof KundeUpdateSchema>

export const KundeSchema = z.object({
  id:          z.string().guid(),
  nummer:      z.number().int(),
  bezeichnung: z.string(),
  firma:       z.string().optional(),
  vorname:     z.string().optional(),
  nachname:    z.string().optional(),
  email:       z.string().optional(),
  telefon:     z.string().optional(),
  strasse:     z.string().optional(),
  plz:         z.string().optional(),
  ort:         z.string().optional(),
  land:        z.string(),
  uid:         z.string().optional(),
  aktiv:       z.boolean(),
  kreditAktiv: z.boolean(),
  rechnungPerMail: z.boolean(),
  notizen:     z.string().nullable().optional(),
  /** Zugewiesene Preisliste (Sonderpreise); null = normale Preise */
  preislisteId: z.string().guid().nullable().optional(),
  /** Abweichendes Zahlungsziel in Tagen; null/fehlt = Vorgabe des Betriebs */
  zahlungszielTage: z.number().int().min(0).max(365).nullable().optional(),
  /** Fester Hinweis auf jeder Rechnung dieses Kunden (z. B. Übergang der Steuerschuld) */
  rechnungshinweis: z.string().trim().max(500).nullable().optional(),
  createdAt:   z.string(),
  updatedAt:   z.string(),
})
export type Kunde = z.infer<typeof KundeSchema>

/** Eingefrierter Snapshot zum Zeitpunkt des Belegs */
export const KundeSnapshotSchema = z.object({
  id:          z.string().guid(),
  nummer:      z.number().int(),
  bezeichnung: z.string(),
  firma:       z.string().optional(),
  vorname:     z.string().optional(),
  nachname:    z.string().optional(),
  email:       z.string().optional(),
  telefon:     z.string().optional(),
  strasse:     z.string().optional(),
  plz:         z.string().optional(),
  ort:         z.string().optional(),
  land:        z.string().optional(),
  uid:         z.string().optional(),
  kreditAktiv: z.boolean().optional(),
})
export type KundeSnapshot = z.infer<typeof KundeSnapshotSchema>

/** Kompakte Beleg-Zusammenfassung für die Rechnungshistorie eines Kunden */
export const KundeBelegVorschauSchema = z.object({
  id:               z.string().guid(),
  belegNummer:      z.number().int(),
  belegDatum:       z.string(),
  belegTyp:         z.string(),
  gesamtbetragCent: z.number().int(),
  summeBarCent:     z.number().int(),
  summeKarteCent:   z.number().int(),
})
export type KundeBelegVorschau = z.infer<typeof KundeBelegVorschauSchema>

export const KundeSuchfilterSchema = z.object({
  suche: z.string().trim().max(200).optional(),
  nurAktive: z.boolean().default(true),
  limit: z.number().int().min(1).max(200).default(50),
})
export type KundeSuchfilter = z.infer<typeof KundeSuchfilterSchema>
