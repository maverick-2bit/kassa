import { z } from 'zod'
import { AngebotPositionSchema } from './angebot.js'
import { KundeSnapshotSchema } from './kunde.js'
import { OffenerPostenStatusSchema, ZahlungseingangSchema } from './offenerPosten.js'

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export const LiferscheinStatusSchema = z.enum(['offen', 'abgeschlossen', 'storniert'])
export type  LiferscheinStatus = z.infer<typeof LiferscheinStatusSchema>

export const LIEFERSCHEIN_STATUS_LABELS: Record<LiferscheinStatus, string> = {
  offen:         'Offen',
  abgeschlossen: 'Abgeschlossen',
  storniert:     'Storniert',
}

// ---------------------------------------------------------------------------
// Input / Update
// ---------------------------------------------------------------------------

/** Zuweisung von Seriennummern zu einer Position (Index in den Positionen von Angebot, Auftrag bzw. Eingabe). */
export const SerialZuweisungSchema = z.object({
  positionIndex: z.number().int().nonnegative(),
  seriennummern: z.array(z.string().trim().min(1)),
  /** Bewusst weniger Nummern als Stück: Der Rest geht ohne Seriennummer hinaus (Nummer unbekannt) */
  ohneSeriennummer: z.boolean().optional(),
})
export type SerialZuweisung = z.infer<typeof SerialZuweisungSchema>

/** Liefermenge je Position eines Auftrags (Index in auftrag.positionen) */
export const LieferMengeSchema = z.object({
  positionIndex: z.number().int().nonnegative(),
  menge:         z.number().nonnegative(),
})
export type LieferMenge = z.infer<typeof LieferMengeSchema>

/** Ein Lieferschein entsteht aus einem Angebot, aus einem Auftrag oder direkt (Kunde + Positionen). */
export const LiferscheinInputSchema = z.object({
  angebotId: z.string().guid().optional(),
  auftragId: z.string().guid().optional(),
  /** Teillieferung eines Auftrags; ohne Angabe wird alles geliefert, was noch offen ist */
  mengen:    z.array(LieferMengeSchema).optional(),
  /** Direkter Lieferschein: Kasse, Kunde und Positionen */
  kasseId:    z.string().guid().optional(),
  kundeId:    z.string().guid().optional(),
  positionen: z.array(AngebotPositionSchema).min(1, 'Mindestens eine Position erforderlich').max(200).optional(),
  notiz:     z.string().trim().max(2000).optional(),
  /** Pro serialisierter Position die gewählten Seriennummern aus dem Pool */
  serialZuweisungen: z.array(SerialZuweisungSchema).optional(),
  /** Eingetippte Seriennummern, die noch nicht im Lager erfasst sind, beim Liefern gleich anlegen */
  seriennummernErfassen: z.boolean().optional(),
}).superRefine((d, ctx) => {
  const quellen = [d.angebotId, d.auftragId, d.positionen].filter(q => q !== undefined).length
  if (quellen !== 1) {
    ctx.addIssue({ code: 'custom', message: 'Genau eine Quelle angeben: Angebot, Auftrag oder Positionen' })
  } else if (d.positionen && (!d.kasseId || !d.kundeId)) {
    ctx.addIssue({ code: 'custom', message: 'Für einen direkten Lieferschein sind Kasse und Kunde nötig' })
  }
  if (d.mengen && !d.auftragId) ctx.addIssue({ code: 'custom', message: 'Liefermengen gibt es nur bei Aufträgen' })
})
export type LiferscheinInput = z.infer<typeof LiferscheinInputSchema>

/** Neuer Inhalt eines noch nicht verrechneten Lieferscheins; Seriennummern immer vollständig angeben */
const InhaltSchema = z.object({
  /** `auftragPos` aus dem Lieferschein mitgeben, damit der Lieferstand des Auftrags stimmt */
  positionen:            z.array(AngebotPositionSchema).min(1, 'Mindestens eine Position erforderlich').max(200),
  serialZuweisungen:     z.array(SerialZuweisungSchema).optional(),
  seriennummernErfassen: z.boolean().optional(),
})
export type LiferscheinInhalt = z.infer<typeof InhaltSchema>

export const LiferscheinUpdateSchema = z.object({
  /** Storniert wird nur über den eigenen Weg (Lager und Seriennummern müssen mit) */
  status: z.enum(['offen', 'abgeschlossen']).optional(),
  notiz:  z.string().trim().max(2000).optional(),
  inhalt: InhaltSchema.optional(),
})
export type LiferscheinUpdate = z.infer<typeof LiferscheinUpdateSchema>

// ---------------------------------------------------------------------------
// Response
// ---------------------------------------------------------------------------

export const LiferscheinResponseSchema = z.object({
  id:            z.string().guid(),
  nummer:        z.number().int(),
  datum:         z.string(),
  status:        LiferscheinStatusSchema,
  /** Bei Wartungslieferscheinen fehlt der Angebotsbezug — dafür gibt es den Vertragsbezug */
  angebotId:     z.string().guid().optional(),
  angebotNummer: z.number().int().optional(),
  auftragId:     z.string().guid().optional(),
  auftragNummer: z.number().int().optional(),
  wartungsvertragId:     z.string().guid().optional(),
  wartungsvertragNummer: z.number().int().optional(),
  /** Abrechnungsmonat eines Wartungslieferscheins ("YYYY-MM") */
  periode:       z.string().optional(),
  positionen:    z.array(AngebotPositionSchema),
  notiz:         z.string().optional(),
  kunde:         KundeSnapshotSchema.optional(),
  createdAt:     z.string(),
})
export type LiferscheinResponse = z.infer<typeof LiferscheinResponseSchema>

// ---------------------------------------------------------------------------
// Sammelrechnung
// ---------------------------------------------------------------------------

/** Rechnungsdatum als Wiener Kalendertag */
const RechnungsdatumSchema = z.iso.date('Bitte ein gültiges Rechnungsdatum angeben')
  .refine(d => d >= '2000-01-01' && d <= '2099-12-31', 'Bitte ein gültiges Rechnungsdatum angeben')

/** Fehlercode, wenn das Rechnungsdatum bestätigt werden muss (dieselbe Anfrage mit `trotzdem: true`) */
export const DATUM_WARNUNG_CODE = 'datum_warnung'

export const SammelrechnungInputSchema = z.object({
  /** Abweichendes Rechnungsdatum; fehlt es, gilt heute ohne Prüfung der Reihenfolge */
  datum:    RechnungsdatumSchema.optional(),
  /** Warnungen zum Datum gelesen, trotzdem buchen */
  trotzdem: z.boolean().optional(),
  lieferscheinIds: z.array(z.string().guid()).min(1).max(100),
})
export type SammelrechnungInput = z.infer<typeof SammelrechnungInputSchema>

export const RechnungsdatumAendernSchema = z.object({ datum: RechnungsdatumSchema, trotzdem: z.boolean().optional() })
export type RechnungsdatumAendern = z.infer<typeof RechnungsdatumAendernSchema>

/** Protokoll: wer das Rechnungsdatum wann geändert hat (alt/neu als Kalendertag) */
export const DatumAenderungSchema = z.object({ am: z.string(), von: z.string(), alt: z.string(), neu: z.string() })
export type DatumAenderung = z.infer<typeof DatumAenderungSchema>

export const SammelrechnungResponseSchema = z.object({
  datumAenderungen: z.array(DatumAenderungSchema).optional(),
  id:               z.string().guid(),
  nummer:           z.number().int(),
  datum:            z.string(),
  kunde:            KundeSnapshotSchema.optional(),
  lieferscheine:    z.array(LiferscheinResponseSchema),
  gesamtbetragCent: z.number().int(),
  /** Aus einem Wartungsvertrag entstanden */
  wartungsvertragId: z.string().guid().optional(),
  /** Automatischer Mailversand: Ziel, Zustellung, letzter Fehler */
  emailEmpfaenger:  z.string().optional(),
  emailVersandtAm:  z.string().optional(),
  emailFehler:      z.string().optional(),
  /** Ausdruck für die Buchhaltung erledigt */
  buchhaltungGedrucktAm: z.string().optional(),
  /** Wartungsrechnungen: Freigabe durch den Betreiber; erst danach Versand/Druck */
  freigegebenAm:    z.string().optional(),
  /** Storniert: die Rechnung bleibt bestehen, ihre Lieferscheine sind wieder offen */
  storniertAm:      z.string().optional(),
  stornoGrund:      z.string().optional(),
  /** Nummer der Stornorechnung und Stand des Mails an den Kunden */
  stornoNummer:          z.number().int().optional(),
  stornoEmailVersandtAm: z.string().optional(),
  stornoEmailFehler:     z.string().optional(),
  /** Beim Erstellen eingefroren; fehlt bei älteren Rechnungen (dann gilt die Vorgabe des Betriebs) */
  zahlungszielTage:      z.number().int().optional(),
  rechnungshinweis:      z.string().optional(),
  /** Stand der Bezahlung aus dem offenen Posten (fehlt ohne Kunden, bei Betrag 0 und nach dem Storno) */
  zahlung: z.object({
    postenId:  z.string().guid(),
    status:    OffenerPostenStatusSchema,
    restCent:  z.number().int(),
    zahlungen: z.array(ZahlungseingangSchema),
  }).optional(),
  createdAt:        z.string(),
})
export type SammelrechnungResponse = z.infer<typeof SammelrechnungResponseSchema>

export const SammelrechnungFreigabeSchema = z.object({
  ids: z.array(z.string().guid()).min(1).max(200),
})
export type SammelrechnungFreigabe = z.infer<typeof SammelrechnungFreigabeSchema>

export const SammelrechnungFreigabeErgebnisSchema = z.object({
  freigegeben: z.array(SammelrechnungResponseSchema),
  abgelehnt:   z.array(z.object({ id: z.string(), nummer: z.number().int(), grund: z.string() })),
})
export type SammelrechnungFreigabeErgebnis = z.infer<typeof SammelrechnungFreigabeErgebnisSchema>

/** Rechnung korrigieren: stornieren, Lieferscheine ändern und neu verrechnen, alles in einem Zug */
export const SammelrechnungKorrekturSchema = z.object({
  lieferscheine: z.array(InhaltSchema.extend({ id: z.string().guid() })).min(1).max(100),
  grund:         z.string().trim().max(500).optional(),
})
export type SammelrechnungKorrektur = z.infer<typeof SammelrechnungKorrekturSchema>

export const SammelrechnungStornoSchema = z.object({
  grund: z.string().trim().max(500).optional(),
  /** Auch die Lieferscheine stornieren: Ware und Seriennummern kommen zurück ins Lager (Wartungslieferscheine bleiben offen) */
  lieferscheineStornieren: z.boolean().optional(),
})
export type SammelrechnungStorno = z.infer<typeof SammelrechnungStornoSchema>
