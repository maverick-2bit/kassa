import { z } from 'zod'
import { MwStSatzSchema } from './artikel.js'

// ---------------------------------------------------------------------------
// Lagerbuchungen — alles, was den Bestand außerhalb des Verkaufs ändert, mit Einkaufswert
// ---------------------------------------------------------------------------

const Datum = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT')
const Ids   = z.string().guid()

/** Diese Arten bucht der Betrieb von Hand als Abgang; sie stehen in der Aufstellung für die Buchhaltung */
export const LagerAbgangArtSchema = z.enum(['schwund', 'bruch', 'eigenverbrauch'])
export type LagerAbgangArt = z.infer<typeof LagerAbgangArtSchema>

export const LagerbuchungArtSchema = z.enum([
  ...LagerAbgangArtSchema.options, 'korrektur', 'inventur', 'wareneingang', 'anfangsbestand',
])
export type LagerbuchungArt = z.infer<typeof LagerbuchungArtSchema>

export const LAGERBUCHUNG_ART_LABELS: Record<LagerbuchungArt, string> = {
  schwund:        'Schwund',
  bruch:          'Bruch',
  eigenverbrauch: 'Eigenverbrauch',
  korrektur:      'Korrektur (Einzelinventur)',
  inventur:       'Inventurdifferenz',
  wareneingang:   'Wareneingang',
  anfangsbestand: 'Anfangsbestand',
}

const Menge       = z.number().int().positive().max(1_000_000)
const PreisCent   = z.number().int().nonnegative().max(100_000_000)
const SerienListe = z.array(z.string().trim().min(1).max(100)).max(1000)

export const LagerAbgangInputSchema = z.object({
  artikelId: Ids,
  art:       LagerAbgangArtSchema,
  menge:     Menge,
  datum:     Datum,
  grund:     z.string().trim().max(300).optional(),
  /** Einkaufspreis netto je Stück; ohne Angabe gilt der Preis am Artikel */
  einkaufspreisCent: PreisCent.optional(),
  /** Ausgeschiedene Geräte aus dem Bestand; darf weniger sein als die Menge */
  seriennummern: SerienListe.optional(),
}).refine(d => (d.seriennummern?.length ?? 0) <= d.menge, { message: 'Mehr Seriennummern als Stück angegeben', path: ['seriennummern'] })
export type LagerAbgangInput = z.infer<typeof LagerAbgangInputSchema>

/** Einzelinventur: Bestand eines Artikels auf die gezählte Menge setzen */
export const LagerKorrekturInputSchema = z.object({
  artikelId:    Ids,
  neuerBestand: z.number().int().nonnegative().max(1_000_000),
  datum:        Datum,
  grund:        z.string().trim().max(300).optional(),
})
export type LagerKorrekturInput = z.infer<typeof LagerKorrekturInputSchema>

export const LagerAnfangsbestandInputSchema = z.object({
  datum:      Datum,
  positionen: z.array(z.object({
    artikelId: Ids,
    menge:     z.number().int().nonnegative().max(1_000_000),
    einkaufspreisCent: PreisCent.optional(),
  })).min(1).max(5000),
})
export type LagerAnfangsbestandInput = z.infer<typeof LagerAnfangsbestandInputSchema>

export interface LagerAnfangsbestandErgebnis { uebernommen: number; uebersprungen: number }

export const LagerbuchungSchema = z.object({
  id:          Ids,
  artikelId:   Ids.nullable(),
  bezeichnung: z.string(),
  art:         LagerbuchungArtSchema,
  datum:       z.string(),
  /** Zugang positiv, Abgang negativ */
  menge:       z.number().int(),
  /** Fehlt bei Artikeln ohne Lagerführung */
  bestandNachher:    z.number().int().nullable(),
  einkaufspreisCent: z.number().int().nullable(),
  /** menge × Einkaufspreis; fehlt ohne Einkaufspreis */
  wertCent:          z.number().int().nullable(),
  mwstSatz:      MwStSatzSchema,
  grund:         z.string().nullable(),
  seriennummern: z.array(z.string()),
  benutzer:      z.string(),
  storniertAm:   z.string().nullable(),
  createdAt:     z.string(),
})
export type Lagerbuchung = z.infer<typeof LagerbuchungSchema>

// ---------------------------------------------------------------------------
// Wareneingang — Lieferung eines Lieferanten samt Eingangsrechnung
// ---------------------------------------------------------------------------

export const WareneingangPositionInputSchema = z.object({
  artikelId: Ids,
  menge:     Menge,
  /** Einkaufspreis netto je Stück; wird am Artikel als letzter Einkaufspreis gemerkt */
  einkaufspreisCent: PreisCent.optional(),
  /** Freiwillig, auch nur für einen Teil der Stücke */
  seriennummern: SerienListe.optional(),
}).refine(p => (p.seriennummern?.length ?? 0) <= p.menge, { message: 'Mehr Seriennummern als Stück angegeben', path: ['seriennummern'] })
export type WareneingangPositionInput = z.infer<typeof WareneingangPositionInputSchema>

const RechnungsFelder = {
  rechnungsnummer:    z.string().trim().max(60).nullable().optional(),
  rechnungsdatum:     Datum.nullable().optional(),
  /** Rechnungsbetrag brutto */
  rechnungsbetragCent: z.number().int().max(2_000_000_000).nullable().optional(),
  faelligAm:          Datum.nullable().optional(),
  bezahltAm:          Datum.nullable().optional(),
  notiz:              z.string().trim().max(2000).nullable().optional(),
}

export const WareneingangInputSchema = z.object({
  lieferantId: Ids,
  datum:       Datum,
  ...RechnungsFelder,
  positionen:  z.array(WareneingangPositionInputSchema).min(1, 'Mindestens ein Artikel erforderlich').max(300),
})
export type WareneingangInput = z.infer<typeof WareneingangInputSchema>

/** Rechnungsdaten und Zahlung lassen sich jederzeit ergänzen; Artikel und Mengen nur über Storno */
export const WareneingangUpdateSchema = z.object(RechnungsFelder)
export type WareneingangUpdate = z.infer<typeof WareneingangUpdateSchema>

export interface WareneingangPosition {
  artikelId:         string
  bezeichnung:       string
  menge:             number
  einkaufspreisCent: number | null
  seriennummern:     string[]
}

export interface Wareneingang {
  id:                  string
  nummer:              string
  lieferantId:         string
  lieferantName:       string
  datum:               string
  rechnungsnummer:     string | null
  rechnungsdatum:      string | null
  rechnungsbetragCent: number | null
  faelligAm:           string | null
  bezahltAm:           string | null
  notiz:               string | null
  positionen:          WareneingangPosition[]
  /** Summe Menge × Einkaufspreis, netto */
  warenwertCent:       number
  benutzer:            string
  storniertAm:         string | null
  createdAt:           string
}
