import { z } from 'zod'

/**
 * Archiv je Kasse im Serviceportal: RKSV-Sonderbelege (Start-, Null-, Monats-, Jahres-, Schlussbeleg) und DEP-Exporte.
 *
 * Richtung: Box → Portal. Die Box lädt jeden Sonderbeleg einmal hoch (mit PDF und dem maschinenlesbaren Code für den
 * QR-Code), DEP-Exporte nur auf Auftrag. Keine Umsatzbelege, keine Personendaten: Sonderbelege haben keine Positionen.
 * Auf der Box braucht es dafür PORTAL_URL/PORTAL_TOKEN und PORTAL_RKSV_AKTIV (Standard an).
 */

export const ARCHIV_BELEG_TYPEN = ['Startbeleg', 'Nullbeleg', 'Monatsbeleg', 'Jahresbeleg', 'Schlussbeleg'] as const
export type ArchivBelegTyp = typeof ARCHIV_BELEG_TYPEN[number]

/** Größte PDF eines Sonderbelegs (base64), großzügig — üblich sind wenige KB */
export const MAX_ARCHIV_PDF_BASE64 = 2_000_000
/** Größter gepackter DEP-Export, den das Portal annimmt */
export const MAX_DEP_EXPORT_BYTES = 200 * 1024 * 1024
/** So lange hält das Portal einen DEP-Export; Sonderbelege bleiben */
export const DEP_EXPORT_AUFBEWAHRUNG_TAGE = 30

/** Ein Sonderbeleg, wie die Box ihn ins Archiv lädt (POST /api/box/archiv/beleg). */
export const ArchivBelegSchema = z.object({
  mandantId:             z.string().guid(),
  /** Kassen-ID (z. B. „K-001") */
  kassenId:              z.string().trim().min(1).max(40),
  belegId:               z.string().guid(),
  belegTyp:              z.enum(ARCHIV_BELEG_TYPEN),
  belegNummer:           z.number().int().min(0),
  /** ISO-Zeitpunkt des Belegs */
  belegDatum:            z.string().min(10).max(40),
  /** Inhalt des QR-Codes (RKSV maschinenlesbarer Code) */
  maschinenlesbarerCode: z.string().min(1).max(4000),
  /** Erstellt, während die Signatureinheit ausgefallen war (dann ist der Beleg nicht signiert) */
  signaturAusgefallen:   z.boolean(),
  /** Wie es dazu kam */
  quelle:                z.enum(['automatisch', 'portal', 'kassa']),
  /** PDF des Belegs, base64 */
  pdf:                   z.string().max(MAX_ARCHIV_PDF_BASE64),
})
export type ArchivBeleg = z.infer<typeof ArchivBelegSchema>

/** Kopfzeilen beim Hochladen eines DEP-Exports (POST /api/box/archiv/dep, Body = gzip) */
export const ArchivDepKopfSchema = z.object({
  mandantId:    z.string().guid(),
  kassenId:     z.string().trim().min(1).max(40),
  /** Portal-Auftrag, zu dem der Export gehört */
  auftragId:    z.string().guid(),
  dateiname:    z.string().regex(/^[A-Za-z0-9._-]{1,120}$/),
  anzahlBelege: z.coerce.number().int().min(0),
  /** SHA-256 (hex) des gepackten Inhalts */
  sha256:       z.string().regex(/^[0-9a-f]{64}$/),
})
export type ArchivDepKopf = z.infer<typeof ArchivDepKopfSchema>

export type ArchivArt = ArchivBelegTyp | 'dep7'

/** Ein Eintrag im Archiv, wie die Oberfläche des Portals ihn bekommt */
export interface ArchivEintrag {
  id:            string
  boxId:         string
  mandantId:     string
  kassenId:      string
  art:           ArchivArt
  /** Belegnummer (Sonderbelege) */
  belegNummer:   number | null
  /** Zeitpunkt des Belegs bzw. des Exports */
  zeitpunkt:     string
  maschinenlesbarerCode: string | null
  signaturAusgefallen:   boolean | null
  quelle:        'automatisch' | 'portal' | 'kassa' | null
  /** Nur DEP-Export */
  anzahlBelege:  number | null
  dateiname:     string
  groesse:       number
  /** null = unbegrenzt */
  aufbewahrenBis: string | null
  erstelltAm:    string
}
