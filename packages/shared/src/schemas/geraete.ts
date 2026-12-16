import { z } from 'zod'

// ---------------------------------------------------------------------------
// Gerätefreigabe (Kassen im Internet, GERAETE_FREIGABE=true) — siehe backend geraete-freigabe.service.ts
// ---------------------------------------------------------------------------

/** Fehlercode (HTTP 403) bei der Anmeldung: Dieses Gerät braucht erst einen Einrichtungs-Code. */
export const GERAET_FREIGABE_CODE = 'geraet_nicht_freigegeben'

/** 'app' = Kasse oder Kellner-App, 'kds' = Küchenbildschirm */
export const GeraeteArtSchema = z.enum(['app', 'kds'])
export type GeraeteArt = z.infer<typeof GeraeteArtSchema>

export const GeraeteCodeInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  art:  GeraeteArtSchema.default('app'),
})
export type GeraeteCodeInput = z.input<typeof GeraeteCodeInputSchema>

export const GeraeteCodeEinloesenSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/) })

export interface GeraeteCodeAntwort { code: string; gueltigBis: string }
export interface GeraeteEinloesenAntwort { geraetToken: string }

export interface AppGeraet {
  id:             string
  name:           string
  art:            GeraeteArt
  erstelltAt:     string
  zuletztAktivAt: string | null
  /** gesetzt = gesperrt */
  gesperrtAt:     string | null
  /** Das Gerät, von dem die Anfrage kommt */
  dieses:         boolean
}

export interface GeraeteListe { aktiv: boolean; geraete: AppGeraet[] }
