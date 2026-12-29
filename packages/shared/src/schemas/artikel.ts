import { z } from 'zod'
import { StationSchema } from './station.js'
import { KategorieFarbeSchema } from './kategorie.js'
import { parseAllergene } from '../allergene.js'
import { eanFehler } from '../ean.js'

/**
 * Allergen-Eingabe ("a, c g") → normalisiert "A,C,G" (sortiert, ohne Doppelte);
 * leer → null; unbekannte Buchstaben → Validierungsfehler. undefined = unverändert.
 */
export const AllergeneEingabeSchema = z.string().max(80).nullable().optional().transform((v, ctx) => {
  if (v === undefined) return undefined
  const r = parseAllergene(v)
  if (!r.ok) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Unbekannte Allergen-Codes: ${r.ungueltig.join(', ')} (erlaubt: A–H, L–P, R)`,
    })
    return z.NEVER
  }
  return r.wert
}).optional()   // zod 4: nach einem transform muss das Feld erneut ausdrücklich optional sein, sonst wird der Schlüssel Pflicht

/**
 * Österreichische MwSt-Sätze gemäß RKSV.
 *
 * `ermaessigt3` = 4,9 % für ausgewählte Nahrungsmittel (Lieferungen, UStG Anlage 3), seit
 * 1.7.2026. In QR-Code und DEP steht er im Feld „Betrag-Satz-Besonders (19 %, 4,9 %)" mit dem
 * 19-%-Satz; Belegzeilen, Berichte, Tagesabschluss und Exporte führen ihn getrennt.
 */
export const MwStSatzSchema = z.enum(['normal', 'ermaessigt1', 'ermaessigt2', 'ermaessigt3', 'null', 'besonders'])
export type MwStSatz = z.infer<typeof MwStSatzSchema>

export const MWST_LABELS: Record<MwStSatz, string> = {
  normal:      '20 % (Normal)',
  ermaessigt1: '10 % (Ermäßigt)',
  ermaessigt2: '13 % (Ermäßigt 2)',
  ermaessigt3: '4,9 % (Ermäßigt 3)',
  null:        '0 %',
  besonders:   '19 % (Sondersteuersatz)',
}

/**
 * Prozentwerte der Sätze — dieselben Zahlen wie `MWST_PROZENT` in @kassa/rksv (shared
 * hängt nicht von rksv ab; ein Test hält beide gleich).
 */
export const MWST_PROZENT_SATZ: Record<MwStSatz, number> = {
  normal:      20,
  ermaessigt1: 10,
  ermaessigt2: 13,
  ermaessigt3: 4.9,
  null:        0,
  besonders:   19,
}

// ---------------------------------------------------------------------------
// Stückliste / Rezept — ein Bestandteil (Rohstoff-Artikel) + Menge
// ---------------------------------------------------------------------------

/** Bestandteil in der Response (mit Bezeichnung zur Anzeige). */
export const ArtikelBestandteilSchema = z.object({
  bestandteilArtikelId: z.string().guid(),
  bezeichnung:          z.string(),
  menge:                z.number().int().positive(),
})
export type ArtikelBestandteil = z.infer<typeof ArtikelBestandteilSchema>

/** Bestandteil im Input/Update (ohne Bezeichnung — wird serverseitig aufgelöst). */
export const ArtikelBestandteilInputSchema = z.object({
  bestandteilArtikelId: z.string().guid(),
  menge:                z.number().int().positive('Menge muss positiv sein'),
})

/**
 * EAN/GTIN-Eingabe: EAN-8, UPC-A, EAN-13 oder GTIN-14 mit gültiger Prüfziffer (siehe ean.ts).
 * null leert das Feld. Eindeutig je Mandant prüft das Backend.
 */
export const EanEingabeSchema = z.string().trim().superRefine((v, ctx) => {
  const fehler = eanFehler(v)
  if (fehler) ctx.addIssue({ code: z.ZodIssueCode.custom, message: fehler })
})

// ---------------------------------------------------------------------------
// Artikel
// ---------------------------------------------------------------------------

export const ArtikelSchema = z.object({
  id:                   z.string().guid(),
  mandantId:            z.string().guid(),
  bezeichnung:          z.string(),
  preisBruttoCent:      z.number().int(),
  mwstSatz:             MwStSatzSchema,
  artikelnummer:        z.string().nullable(),
  /** Allergen-Buchstaben, kommagetrennt und sortiert ("A,C,G"); null = keine Angabe */
  allergene:            z.string().nullable().optional(),
  station:              StationSchema.nullable(),
  /** Eigene Kachel-Farbe; null = Farbe der Warengruppe (Muster wie station) */
  farbe:                KategorieFarbeSchema.nullable(),
  kategorieId:          z.string().guid().nullable(),
  /** Slot (1..n) im Raster der Warengruppe; fehlende Nummern = leere Felder; null = nach reihenfolge anhängen */
  rasterPosition:       z.number().int().positive().nullable(),
  aktiv:                z.boolean(),
  lagerstandAktiv:      z.boolean(),
  /** Negativ, wenn mehr geliefert wurde, als eingebucht war (Wareneingang fehlt noch) */
  lagerstandMenge:      z.number().int().nullable(),
  mindestbestand:       z.number().int().nonnegative().nullable(),
  /** Storno bucht zurück ins Lager? null = automatisch (ohne Rezeptur ja, mit Rezeptur nein) */
  stornoLagerRueck:     z.boolean().nullable().optional(),
  /** Seriennummern-Verwaltung: Bestand = Anzahl freier Seriennummern im Pool */
  seriennummernAktiv:   z.boolean(),
  istFavorit:           z.boolean(),
  reihenfolge:          z.number().int(),
  favoritenReihenfolge: z.number().int(),
  bonierdruckerId:      z.string().guid().nullable(),
  /** Bonierbon auch beim direkten „Bon erstellen" drucken (sonst nur bei Tischbuchung) */
  bonierBeiDirektverkauf: z.boolean(),
  /** Rohstoff/Bestandteil: nur Lager, nicht direkt verkäuflich */
  istBestandteil:       z.boolean(),
  /** Rezept: Bestandteile dieses Verkaufsartikels (leer = kein Rezept) */
  bestandteile:         z.array(ArtikelBestandteilSchema).default([]),
  /** Abgeleitete Verfügbarkeit aus dem Rezept (min über Bestandteile); null = kein Rezept */
  verfuegbareMenge:     z.number().int().nonnegative().nullable().optional(),
  lieferantId:          z.string().guid().nullable(),
  /** EAN/GTIN als Artikelkennzeichnung (eindeutig je Mandant; Altbestand kann ungültig sein) */
  ean:                  z.string().nullable().optional(),
  /** Einkaufspreis netto in Cent; null = unbekannt */
  einkaufspreisCent:    z.number().int().nonnegative().nullable().optional(),
  /** Artikelnummer beim Lieferanten */
  lieferantenArtikelnummer: z.string().nullable().optional(),
  hersteller:           z.string().nullable().optional(),
  herstellerArtikelnummer: z.string().nullable().optional(),
  /** SB-Terminal-Sichtbarkeit: null = erbt von der Kategorie, true/false = Override */
  terminalSichtbar:     z.boolean().nullable(),
  /** Optionen-Abfrage im Direktverkauf: null = wie die Warengruppe, true = immer fragen, false = nie fragen */
  optionenAbfrage:      z.boolean().nullable(),
  /** Artikelbild als Data-URL (client-seitig auf max. 200×200 px / JPEG komprimiert) */
  bild:                 z.string().nullable().optional(),
  createdAt:            z.string(),
  updatedAt:            z.string(),
})
export type Artikel = z.infer<typeof ArtikelSchema>

export const ArtikelInputSchema = z.object({
  mandantId:       z.string().guid(),
  bezeichnung:     z.string().trim().min(1, 'Bezeichnung erforderlich').max(200),
  /** Cent; negativ erlaubt (Pfand-/Retourartikel wie „Becher retour") */
  preisBruttoCent: z.number().int(),
  mwstSatz:        MwStSatzSchema,
  // artikelnummer wird serverseitig automatisch generiert – nie vom Client gesetzt
  allergene:       AllergeneEingabeSchema,
  station:         StationSchema.optional().nullable(),
  farbe:           KategorieFarbeSchema.optional().nullable(),
  kategorieId:     z.string().guid().optional().nullable(),
  rasterPosition:  z.number().int().positive().max(999).optional().nullable(),
  lagerstandAktiv: z.boolean().default(false),
  lagerstandMenge: z.number().int().nonnegative().nullable().default(null),
  mindestbestand:  z.number().int().nonnegative().nullable().default(null),
  stornoLagerRueck: z.boolean().nullable().optional(),
  seriennummernAktiv: z.boolean().default(false),
  istFavorit:      z.boolean().default(false),
  bonierdruckerId: z.string().guid().optional().nullable(),
  bonierBeiDirektverkauf: z.boolean().default(false),
  istBestandteil:  z.boolean().default(false),
  bestandteile:    z.array(ArtikelBestandteilInputSchema).default([]),
  lieferantId:     z.string().guid().optional().nullable(),
  ean:             EanEingabeSchema.optional().nullable(),
  einkaufspreisCent: z.number().int().nonnegative().optional().nullable(),
  lieferantenArtikelnummer: z.string().trim().max(60).optional().nullable(),
  hersteller:      z.string().trim().max(100).optional().nullable(),
  herstellerArtikelnummer: z.string().trim().max(60).optional().nullable(),
  terminalSichtbar: z.boolean().nullable().default(null),
  optionenAbfrage:  z.boolean().nullable().optional(),
  bild:            z.string().nullable().optional(),
})
export type ArtikelInput = z.infer<typeof ArtikelInputSchema>

export const ArtikelUpdateSchema = z.object({
  bezeichnung:          z.string().trim().min(1).max(200).optional(),
  preisBruttoCent:      z.number().int().optional(),
  mwstSatz:             MwStSatzSchema.optional(),
  allergene:            AllergeneEingabeSchema,
  station:              StationSchema.optional().nullable(),
  farbe:                KategorieFarbeSchema.optional().nullable(),
  kategorieId:          z.string().guid().optional().nullable(),
  rasterPosition:       z.number().int().positive().max(999).optional().nullable(),
  aktiv:                z.boolean().optional(),
  lagerstandAktiv:      z.boolean().optional(),
  lagerstandMenge:      z.number().int().nullable().optional(),
  mindestbestand:       z.number().int().nonnegative().nullable().optional(),
  stornoLagerRueck:     z.boolean().nullable().optional(),
  seriennummernAktiv:   z.boolean().optional(),
  istFavorit:           z.boolean().optional(),
  reihenfolge:          z.number().int().nonnegative().optional(),
  favoritenReihenfolge: z.number().int().nonnegative().optional(),
  bonierdruckerId:      z.string().guid().nullable().optional(),
  bonierBeiDirektverkauf: z.boolean().optional(),
  istBestandteil:       z.boolean().optional(),
  bestandteile:         z.array(ArtikelBestandteilInputSchema).optional(),
  lieferantId:          z.string().guid().nullable().optional(),
  ean:                  EanEingabeSchema.nullable().optional(),
  einkaufspreisCent:    z.number().int().nonnegative().nullable().optional(),
  lieferantenArtikelnummer: z.string().trim().max(60).nullable().optional(),
  hersteller:           z.string().trim().max(100).nullable().optional(),
  herstellerArtikelnummer: z.string().trim().max(60).nullable().optional(),
  terminalSichtbar:     z.boolean().nullable().optional(),
  optionenAbfrage:      z.boolean().nullable().optional(),
  bild:                 z.string().nullable().optional(),
})
export type ArtikelUpdate = z.infer<typeof ArtikelUpdateSchema>
