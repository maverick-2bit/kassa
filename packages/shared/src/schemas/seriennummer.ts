import { z } from 'zod'

// ---------------------------------------------------------------------------
// Seriennummern — striktes Pool-Modell PRO ARTIKEL.
//
// Beim Wareneingang werden die Seriennummern der Stücke erfasst (Status
// 'verfuegbar') — freiwillig, der Lagerstand zählt unabhängig davon. Beim Verkauf
// (Lieferschein/Rechnung) werden Seriennummern aus dem freien Pool gewählt →
// 'verkauft' + Verweis; Stücke ohne bekannte Nummer gehen ausdrücklich ohne hinaus.
// Schwund, Bruch und Eigenverbrauch setzen sie auf 'ausgebucht'.
// ---------------------------------------------------------------------------

export const SeriennummerStatusSchema = z.enum(['verfuegbar', 'verkauft', 'ausgebucht'])
export type SeriennummerStatus = z.infer<typeof SeriennummerStatusSchema>

export const SeriennummerSchema = z.object({
  id:             z.string().guid(),
  artikelId:      z.string().guid(),
  seriennummer:   z.string(),
  status:         SeriennummerStatusSchema,
  /** Bei Verkauf über eine Rechnung/Beleg */
  belegId:        z.string().guid().nullable(),
  /** Bei Verkauf über einen Lieferschein */
  lieferscheinId: z.string().guid().nullable(),
  verkauftAm:     z.string().nullable(),
  createdAt:      z.string(),
})
export type Seriennummer = z.infer<typeof SeriennummerSchema>

/** Seriennummern für einen Artikel erfassen (Wareneingang). */
export const SeriennummernErfassenInputSchema = z.object({
  artikelId:    z.string().guid(),
  seriennummern: z.array(z.string().trim().min(1).max(100)).min(1).max(1000),
})
export type SeriennummernErfassenInput = z.infer<typeof SeriennummernErfassenInputSchema>
