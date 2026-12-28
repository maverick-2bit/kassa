import { z } from 'zod'
import { KundeSnapshotSchema } from './kunde.js'

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export const OffenerPostenStatusSchema = z.enum(['offen', 'teilbezahlt', 'bezahlt'])
export type OffenerPostenStatus = z.infer<typeof OffenerPostenStatusSchema>

export const OFFENER_POSTEN_STATUS_LABELS: Record<OffenerPostenStatus, string> = {
  offen:       'Offen',
  teilbezahlt: 'Teilbezahlt',
  bezahlt:     'Bezahlt',
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** Vom Frontend/Backend beim Erstellen eines Offenen Postens */
export const OffenerPostenInputSchema = z.object({
  kundeId:    z.string().guid(),
  belegId:    z.string().guid().optional(),
  betragCent: z.number().int().positive(),
  notiz:      z.string().trim().max(2000).optional(),
})
export type OffenerPostenInput = z.infer<typeof OffenerPostenInputSchema>

/** Eine erfasste Zahlung mit dem Tag des Eingangs (YYYY-MM-DD) */
export const ZahlungseingangSchema = z.object({
  datum:      z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  betragCent: z.number().int(),
})
export type Zahlungseingang = z.infer<typeof ZahlungseingangSchema>

/** Zahlung auf einen Offenen Posten */
export const OffenerPostenZahlungSchema = z.object({
  zahlungCent: z.number().int().positive(),
  /** Tag des Zahlungseingangs; ohne Angabe heute */
  datum:       z.iso.date().optional(),
  notiz:       z.string().trim().max(2000).optional(),
})
export type OffenerPostenZahlung = z.infer<typeof OffenerPostenZahlungSchema>

/** Antwort-DTO */
export const OffenerPostenResponseSchema = z.object({
  id:          z.string().guid(),
  nummer:      z.number().int(),
  datum:       z.string(),
  status:      OffenerPostenStatusSchema,
  kundeId:     z.string().guid().nullable(),
  kunde:       KundeSnapshotSchema.optional(),
  belegId:     z.string().guid().nullable().optional(),
  belegNummer: z.number().int().nullable().optional(),
  /** Rechnung aus dem Angebotszweig (SR-…), zu der dieser Posten gehört */
  sammelrechnungNummer: z.number().int().optional(),
  sammelrechnungId:     z.string().guid().optional(),
  /** Zahlbar bis (YYYY-MM-DD), sofern die Rechnung oder der Betrieb ein Zahlungsziel hat */
  faelligAm:   z.string().optional(),
  zahlungen:   z.array(ZahlungseingangSchema),
  betragCent:  z.number().int(),
  bezahltCent: z.number().int(),
  restCent:    z.number().int(),
  notiz:       z.string().optional(),
  createdAt:   z.string(),
  updatedAt:   z.string(),
})
export type OffenerPostenResponse = z.infer<typeof OffenerPostenResponseSchema>
