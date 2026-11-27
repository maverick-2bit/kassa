import { z } from 'zod'

export const TischplanFormSchema  = z.enum(['rechteck', 'rund'])
export type TischplanForm = z.infer<typeof TischplanFormSchema>

export const TISCHPLAN_FORM_LABELS: Record<TischplanForm, string> = {
  rechteck: 'Rechteck',
  rund:     'Rund',
}

export const TischplanFarbeSchema = z.enum(['grau', 'rot', 'orange', 'gelb', 'gruen', 'blau', 'lila', 'pink'])
export type TischplanFarbe = z.infer<typeof TischplanFarbeSchema>

export const TISCHPLAN_FARBE_LABELS: Record<TischplanFarbe, string> = {
  grau:   'Grau',
  rot:    'Rot',
  orange: 'Orange',
  gelb:   'Gelb',
  gruen:  'Grün',
  blau:   'Blau',
  lila:   'Lila',
  pink:   'Pink',
}

/**
 * Art eines Elements: Nur `tisch` ist ein echter Tisch (Tab, Reservierung, QR).
 * Bühne und Bar sind reine Orientierung auf dem Plan und tauchen in keiner Tischliste auf.
 */
export const TischplanArtSchema = z.enum(['tisch', 'buehne', 'bar'])
export type TischplanArt = z.infer<typeof TischplanArtSchema>

export const TISCHPLAN_ART_LABELS: Record<TischplanArt, string> = {
  tisch:  'Tisch',
  buehne: 'Bühne',
  bar:    'Bar',
}

/** Nur echte Tische — Bühne/Bar ausblenden (Listen, Etiketten, Reservierung, Kellner). */
export function istTisch(el: { art?: TischplanArt | string }): boolean {
  return (el.art ?? 'tisch') === 'tisch'
}

// ---------------------------------------------------------------------------
// Element (ein Tisch auf der Planfläche)
// ---------------------------------------------------------------------------

export const TischplanElementSchema = z.object({
  id:          z.string().guid(),
  bereichId:   z.string().guid(),
  bezeichnung: z.string(),
  art:         TischplanArtSchema,
  form:        TischplanFormSchema,
  farbe:       TischplanFarbeSchema,
  x:           z.number(),
  y:           z.number(),
  breite:      z.number(),
  hoehe:       z.number(),
  /** Dürfen Gäste diesen Tisch online reservieren? */
  onlineReservierbar: z.boolean(),
  /** Sitzplätze (0 = unbekannt) — filtert Online-Vorschläge nach Personenzahl */
  plaetze:     z.number().int(),
})
export type TischplanElement = z.infer<typeof TischplanElementSchema>

export const TischplanElementErstellenSchema = z.object({
  kasseId:     z.string().guid(),
  bereichId:   z.string().guid(),
  bezeichnung: z.string().trim().min(1).max(40),
  art:         TischplanArtSchema.default('tisch'),
  form:        TischplanFormSchema.default('rechteck'),
  farbe:       TischplanFarbeSchema.default('grau'),
  x:           z.number().min(0).max(95).default(10),
  y:           z.number().min(0).max(95).default(10),
  // Mindestmaß 2 %: der Tischplan-Assistent legt große Säle (60+ Tische) auf eine Fläche;
  // Höchstmaß 100 %: Bühne und Bar sind breite Bänder.
  breite:      z.number().min(2).max(100).default(10),
  hoehe:       z.number().min(2).max(100).default(8),
  onlineReservierbar: z.boolean().default(false),
  plaetze:     z.number().int().min(0).max(50).default(0),
})
export type TischplanElementErstellen = z.infer<typeof TischplanElementErstellenSchema>

export const TischplanElementAktualisierenSchema = z.object({
  bezeichnung: z.string().trim().min(1).max(40).optional(),
  art:         TischplanArtSchema.optional(),
  form:        TischplanFormSchema.optional(),
  farbe:       TischplanFarbeSchema.optional(),
  x:           z.number().min(0).max(95).optional(),
  y:           z.number().min(0).max(95).optional(),
  breite:      z.number().min(2).max(100).optional(),
  hoehe:       z.number().min(2).max(100).optional(),
  onlineReservierbar: z.boolean().optional(),
  plaetze:     z.number().int().min(0).max(50).optional(),
})
export type TischplanElementAktualisieren = z.infer<typeof TischplanElementAktualisierenSchema>

// ---------------------------------------------------------------------------
// Bereich (Raum / Zone)
// ---------------------------------------------------------------------------

export const TischplanBereichSchema = z.object({
  id:          z.string().guid(),
  kasseId:     z.string().guid(),
  name:        z.string(),
  reihenfolge: z.number().int(),
  elemente:    z.array(TischplanElementSchema),
})
export type TischplanBereich = z.infer<typeof TischplanBereichSchema>

export const TischplanBereichErstellenSchema = z.object({
  kasseId: z.string().guid(),
  name:    z.string().trim().min(1).max(60),
})
export type TischplanBereichErstellen = z.infer<typeof TischplanBereichErstellenSchema>

export const TischplanBereichAktualisierenSchema = z.object({
  name:        z.string().trim().min(1).max(60).optional(),
  reihenfolge: z.number().int().min(0).optional(),
})
export type TischplanBereichAktualisieren = z.infer<typeof TischplanBereichAktualisierenSchema>

// ---------------------------------------------------------------------------
// Logo des Betriebs (rechts unten auf dem gedruckten Tischplan)
// ---------------------------------------------------------------------------

/** Höchstlänge der Data-URL (~1,5 MB Bild) — der Browser verkleinert vorher auf 900 px */
export const TISCHPLAN_LOGO_MAX_ZEICHEN = 2_000_000

export const TischplanLogoSchema = z.object({
  daten:       z.string().max(TISCHPLAN_LOGO_MAX_ZEICHEN, 'Logo ist zu groß')
                 .regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'Nur PNG oder JPEG'),
  verhaeltnis: z.number().positive().max(50),
})
export type TischplanLogo = z.infer<typeof TischplanLogoSchema>

// ---------------------------------------------------------------------------
// Übernahme aus dem Tischplan-Assistenten (ganzer Bereich in einem Schritt)
// ---------------------------------------------------------------------------

/** Ein Element des Assistenten — ohne IDs, der Server legt alles atomar an. */
export const TischplanVorlageElementSchema = z.object({
  bezeichnung: z.string().trim().min(1).max(40),
  art:         TischplanArtSchema.default('tisch'),
  form:        TischplanFormSchema.default('rechteck'),
  farbe:       TischplanFarbeSchema.default('grau'),
  x:           z.number().min(0).max(95),
  y:           z.number().min(0).max(95),
  breite:      z.number().min(2).max(100),
  hoehe:       z.number().min(2).max(100),
  plaetze:     z.number().int().min(0).max(50).default(0),
})
export type TischplanVorlageElement = z.infer<typeof TischplanVorlageElementSchema>

export const TischplanUebernahmeSchema = z.object({
  kasseId: z.string().guid(),
  /** Name des neuen Bereichs (oder neuer Name des ersetzten) */
  name:    z.string().trim().min(1).max(60),
  /** Gesetzt: Elemente DIESES Bereichs werden ersetzt statt einen neuen anzulegen */
  ersetzeBereichId: z.string().guid().optional(),
  elemente: z.array(TischplanVorlageElementSchema).min(1).max(500),
}).superRefine((v, ctx) => {
  // Doppelte Tischnummern machen Tabs mehrdeutig (Tabs finden ihren Tisch über die Nummer).
  const gesehen = new Set<string>()
  v.elemente.forEach((e, i) => {
    if (e.art !== 'tisch') return
    const key = e.bezeichnung.trim().toLowerCase()
    if (gesehen.has(key)) {
      ctx.addIssue({ code: 'custom', path: ['elemente', i, 'bezeichnung'], message: `Tischnummer „${e.bezeichnung}" doppelt` })
    }
    gesehen.add(key)
  })
})
export type TischplanUebernahme = z.infer<typeof TischplanUebernahmeSchema>
