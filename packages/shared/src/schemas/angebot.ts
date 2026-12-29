import { z } from 'zod'
import { MwStSatzSchema } from './artikel.js'
import { KundeInputSchema, KundeSnapshotSchema } from './kunde.js'

// ---------------------------------------------------------------------------
// Position (pre-resolved — Frontend schickt bereits aufgelöste Daten)
// ---------------------------------------------------------------------------

export const AngebotPositionSchema = z.object({
  bezeichnung:        z.string().min(1).max(200).trim(),
  menge:              z.number().positive(),
  einzelpreisBreutto: z.number().int(),
  mwstSatz:           MwStSatzSchema,
  /** Netto-Einzelpreis: gesetzt = diese Position rechnet netto (der Bruttopreis ist dann nur abgeleitet) */
  einzelpreisNettoCent: z.number().int().optional(),
  /** Rabatt auf die Zeile in % */
  rabattProzent:      z.number().min(0).max(100).optional(),
  /** Für den Aufdruck: Artikelnummer, Einheit (fehlt = „Stk."), Zusatztext unter der Bezeichnung */
  artikelnummer:      z.string().trim().max(40).optional(),
  einheit:            z.string().trim().max(20).optional(),
  zusatz:             z.string().trim().max(500).optional(),
  /** Position des Auftrags, die hier geliefert wird (Index; nur auf Lieferscheinen aus einem Auftrag) */
  auftragPos:         z.number().int().nonnegative().optional(),
  /** Referenz auf den Artikel (für Seriennummern-Zuordnung; fehlt bei freien Positionen) */
  artikelId:          z.string().guid().optional(),
  /** Zugewiesene Seriennummern (auf Lieferschein/Rechnung; für den Aufdruck) */
  seriennummern:      z.array(z.string()).optional(),
  /** So viele Stück gingen ohne bekannte Seriennummer hinaus (nur intern sichtbar) */
  ohneSeriennummer:   z.number().int().positive().optional(),
})
export type AngebotPosition = z.infer<typeof AngebotPositionSchema>

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export const AngebotInputSchema = z.object({
  kasseId:    z.string().guid(),
  positionen: z.array(AngebotPositionSchema).min(1, 'Mindestens eine Position erforderlich'),
  gueltigBis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notiz:      z.string().trim().max(2000).optional(),
  kundeId:    z.string().guid().optional(),
  neuerKunde: KundeInputSchema.optional(),
})
export type AngebotInput = z.infer<typeof AngebotInputSchema>

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export const AngebotStatusSchema = z.enum(['offen', 'angenommen', 'abgelehnt', 'abgelaufen'])
export type AngebotStatus = z.infer<typeof AngebotStatusSchema>

export const ANGEBOT_STATUS_LABELS: Record<AngebotStatus, string> = {
  offen:       'Offen',
  angenommen:  'Angenommen',
  abgelehnt:   'Abgelehnt',
  abgelaufen:  'Abgelaufen',
}

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

export const AngebotResponseSchema = z.object({
  id:               z.string().guid(),
  nummer:           z.number().int(),
  datum:            z.string(),
  gueltigBis:       z.string().optional(),
  status:           AngebotStatusSchema,
  positionen:       z.array(AngebotPositionSchema),
  gesamtbetragCent: z.number().int(),
  notiz:            z.string().optional(),
  kunde:            KundeSnapshotSchema.optional(),
  /** Aus dem Angebot entstandener (nicht stornierter) Auftrag; geändert wird dann dort */
  auftrag:          z.object({ id: z.string().guid(), nummer: z.number().int() }).optional(),
  createdAt:        z.string(),
})
export type AngebotResponse = z.infer<typeof AngebotResponseSchema>

// ---------------------------------------------------------------------------
// Update (Status; Inhalt nur, solange nichts daraus entstanden ist)
// ---------------------------------------------------------------------------

export const AngebotUpdateSchema = z.object({
  status:     AngebotStatusSchema.optional(),
  kundeId:    z.string().guid().optional(),
  positionen: z.array(AngebotPositionSchema).min(1, 'Mindestens eine Position erforderlich').optional(),
  /** null = ohne Ablaufdatum */
  gueltigBis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notiz:      z.string().trim().max(2000).nullable().optional(),
})
export type AngebotUpdate = z.infer<typeof AngebotUpdateSchema>
