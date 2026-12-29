import { z } from 'zod'
import { AngebotPositionSchema } from './angebot.js'
import { KundeSnapshotSchema } from './kunde.js'

/** Der Lieferstand ergibt sich aus den Lieferscheinen; „abgeschlossen" heißt: der Rest wird nicht mehr geliefert. */
export const KundenauftragStatusSchema = z.enum(['offen', 'teilgeliefert', 'geliefert', 'abgeschlossen', 'storniert'])
export type KundenauftragStatus = z.infer<typeof KundenauftragStatusSchema>

export const KUNDENAUFTRAG_STATUS_LABELS: Record<KundenauftragStatus, string> = {
  offen:         'Offen',
  teilgeliefert: 'Teilgeliefert',
  geliefert:     'Geliefert',
  abgeschlossen: 'Abgeschlossen',
  storniert:     'Storniert',
}

/** Aus einem Angebot (nur angebotId) oder direkt (Kasse, Kunde, Positionen) */
export const AuftragInputSchema = z.object({
  angebotId:  z.string().guid().optional(),
  kasseId:    z.string().guid().optional(),
  kundeId:    z.string().guid().optional(),
  positionen: z.array(AngebotPositionSchema).min(1, 'Mindestens eine Position erforderlich').max(200).optional(),
  notiz:      z.string().trim().max(2000).optional(),
}).superRefine((d, ctx) => {
  if ((d.angebotId !== undefined) === (d.positionen !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'Entweder ein Angebot oder Positionen angeben' })
  } else if (d.positionen && (!d.kasseId || !d.kundeId)) {
    ctx.addIssue({ code: 'custom', message: 'Für einen Auftrag sind Kasse und Kunde nötig' })
  }
})
export type AuftragInput = z.infer<typeof AuftragInputSchema>

/** Kunde und Positionen lassen sich nur ändern, solange nichts geliefert ist */
export const AuftragUpdateSchema = z.object({
  kundeId:    z.string().guid().optional(),
  positionen: z.array(AngebotPositionSchema).min(1).max(200).optional(),
  notiz:      z.string().trim().max(2000).nullable().optional(),
  /** abgeschlossen = Rest wird nicht geliefert, offen = wieder öffnen, storniert = Auftrag entfällt */
  status:     z.enum(['offen', 'abgeschlossen', 'storniert']).optional(),
})
export type AuftragUpdate = z.infer<typeof AuftragUpdateSchema>

export const AuftragResponseSchema = z.object({
  id:               z.string().guid(),
  nummer:           z.number().int(),
  datum:            z.string(),
  status:           KundenauftragStatusSchema,
  angebotId:        z.string().guid().optional(),
  angebotNummer:    z.number().int().optional(),
  positionen:       z.array(AngebotPositionSchema),
  /** Gelieferte Menge je Position (gleiche Reihenfolge) */
  geliefert:        z.array(z.number()),
  lieferscheine:    z.array(z.object({ id: z.string().guid(), nummer: z.number().int(), datum: z.string(), status: z.string() })),
  gesamtbetragCent: z.number().int(),
  notiz:            z.string().optional(),
  kunde:            KundeSnapshotSchema.optional(),
  createdAt:        z.string(),
})
export type AuftragResponse = z.infer<typeof AuftragResponseSchema>

// ---------------------------------------------------------------------------
// Suche über alle Auftragsbelege und Seriennummern
// ---------------------------------------------------------------------------

export const BelegSucheTrefferSchema = z.object({
  art:        z.enum(['angebot', 'auftrag', 'lieferschein', 'rechnung']),
  id:         z.string().guid(),
  nummer:     z.number().int(),
  datum:      z.string(),
  status:     z.string(),
  kunde:      z.string().optional(),
  betragCent: z.number().int(),
})
export type BelegSucheTreffer = z.infer<typeof BelegSucheTrefferSchema>

export const SeriennummerTrefferSchema = z.object({
  id:           z.string().guid(),
  seriennummer: z.string(),
  status:       z.enum(['verfuegbar', 'verkauft', 'ausgebucht']),
  artikel:      z.string(),
  erfasstAm:    z.string(),
  verkauftAm:   z.string().optional(),
  kunde:        z.string().optional(),
  lieferschein: z.object({ id: z.string().guid(), nummer: z.number().int() }).optional(),
  rechnung:     z.object({ id: z.string().guid(), nummer: z.number().int() }).optional(),
  belegId:      z.string().guid().optional(),
  belegNummer:  z.number().int().optional(),
  /** Herkunft: von wem und wann geliefert (Garantie) */
  wareneingang: z.object({ id: z.string().guid(), nummer: z.string(), datum: z.string(), lieferant: z.string(), rechnungsnummer: z.string().optional() }).optional(),
  /** Ausgeschieden als Schwund, Bruch oder Eigenverbrauch */
  ausgebucht:   z.object({ art: z.string(), datum: z.string() }).optional(),
})
export type SeriennummerTreffer = z.infer<typeof SeriennummerTrefferSchema>
