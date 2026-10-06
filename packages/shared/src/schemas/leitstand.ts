import { z } from 'zod'

// ---------------------------------------------------------------------------
// Leitstand — Status-Meldung einer Kassa-Box an die zentrale Übersicht
//
// Vertrag `schema: 1` (Box → Leitstand, Push, ausgehend per HTTPS, alle ~60 s):
//
//   POST <LEITSTAND_URL>
//   Authorization: Bearer <LEITSTAND_TOKEN>
//   Content-Type:  application/json
//
// Der Vertrag ist eine ALLOWLIST: jedes Objekt ist `.strict()`. Ein Feld, das hier
// nicht steht, kann die Box nicht verlassen — so lässt sich der Datenschutz-Grundsatz
// technisch erzwingen:
//
//   KEINE Umsätze/Beträge, keine Gäste-/Kundendaten, keine Artikel/Belegnummern/
//   Namen von Personen, keine Geheimnisse (Token, Passwörter, Schlüssel) und keine
//   IP-Adressen interner Geräte. Erlaubt sind technische Zustände, Zeitstempel
//   („letzter Beleg" ohne Inhalt) und die Firmenbezeichnung der Mandanten.
//
// Alle Felder außer `schema`, `gesendetAm` und `box.version` sind optional: der Sender
// lässt weg, was er nicht verlässlich weiß, statt zu raten. Arrays haben höchstens
// 50 Einträge, Texte höchstens 200 Zeichen.
// ---------------------------------------------------------------------------

export const LEITSTAND_SCHEMA_VERSION = 1

/** Obergrenze für Arrays (kassen, drucker, fehler) */
export const LEITSTAND_MAX_EINTRAEGE = 50
/** Obergrenze für jeden Text */
export const LEITSTAND_MAX_TEXT = 200

/** Meldeintervall: Standard, Untergrenze (Sender) und Obergrenze (vom Server vorgebbar) */
export const LEITSTAND_INTERVALL_STANDARD = 60
export const LEITSTAND_INTERVALL_MIN      = 30
export const LEITSTAND_INTERVALL_MAX      = 300

/** Größte Antwort, die die Box vom Leitstand liest (Byte) */
export const LEITSTAND_MAX_ANTWORT_BYTES = 64 * 1024

const text      = z.string().min(1).max(LEITSTAND_MAX_TEXT)
/** ISO-8601, wie `Date#toISOString` (UTC mit „Z") */
const zeitpunkt = z.string().datetime()
const stunden   = z.number().min(0).finite()

export const LeitstandOsSchema = z.enum(['windows', 'linux', 'andere'])
export type LeitstandOs = z.infer<typeof LeitstandOsSchema>

export const LeitstandSchwereSchema = z.enum(['info', 'warnung', 'fehler'])
export type LeitstandSchwere = z.infer<typeof LeitstandSchwereSchema>

/** Stabiler Schlüssel einer Störung, z. B. `drucker.offline`, `zahlterminal.nicht-erreichbar` */
export const LeitstandFehlerCodeSchema = z.string().min(3).max(60).regex(
  /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/,
  'Kleinbuchstaben, Ziffern, Punkt und Bindestrich (z. B. drucker.offline)',
)

export const LeitstandBoxSchema = z.object({
  hostname:         text.optional(),
  os:               LeitstandOsSchema.optional(),
  /** Version der Kassa (z. B. „0.8.54") */
  version:          z.string().min(1).max(40),
  laufzeitSekunden: z.number().int().min(0).optional(),
}).strict()

export const LeitstandSignaturSchema = z.object({
  /** Signaturerstellungseinheit in Betrieb (kein Ausfall, Zertifikat nicht abgelaufen) */
  seeOk:                   z.boolean().optional(),
  finanzOnlineRegistriert: z.boolean().optional(),
}).strict()

export const LeitstandKasseSchema = z.object({
  /** Kassen-Identifikationsnummer (RKSV), z. B. „KASSE-01" */
  kassenId:       text,
  bezeichnung:    text.nullish(),
  firmenname:     text.nullish(),
  /** Zeitpunkt des letzten Belegs (nur der Zeitstempel, nie Inhalt); null = noch keiner */
  letzterBelegAm: zeitpunkt.nullish(),
  signatur:       LeitstandSignaturSchema.optional(),
}).strict()

export const LeitstandDbSchema = z.object({
  ok:       z.boolean(),
  latenzMs: z.number().int().min(0).optional(),
}).strict()

export const LeitstandSicherungenSchema = z.object({
  dbAlterStunden:      stunden.optional(),
  depAlterStunden:     stunden.optional(),
  offsiteAktiv:        z.boolean().optional(),
  offsiteAlterStunden: stunden.optional(),
}).strict()

export const LeitstandDruckerSchema = z.object({
  /** Bezeichnung, wie sie in der Kassa vergeben wurde — nie eine IP-Adresse */
  name:        text,
  ok:          z.boolean(),
  zuletztOkAm: zeitpunkt.nullish(),
}).strict()

export const LeitstandZahlterminalSchema = z.object({
  konfiguriert: z.boolean(),
  erreichbar:   z.boolean().optional(),
}).strict()

export const LeitstandUpdateSchema = z.object({
  /** Nur gesetzt, wenn eine NEUERE Version als die laufende bekannt ist */
  verfuegbareVersion: z.string().min(1).max(40).optional(),
  updaterLaeuft:      z.boolean().optional(),
}).strict()

export const LeitstandFernwartungSchema = z.object({
  anbieter: z.string().min(1).max(40),
  /** TeamViewer-ID: nur Ziffern (wird in der Kassa ohnehin zum Vorlesen angezeigt) */
  id:       z.string().regex(/^\d{6,12}$/, 'nur Ziffern'),
}).strict()

export const LeitstandSpeicherSchema = z.object({
  ramFreiMb:          z.number().int().min(0).optional(),
  plattenFreiProzent: z.number().min(0).max(100).optional(),
}).strict()

export const LeitstandFehlerSchema = z.object({
  code:   LeitstandFehlerCodeSchema,
  schwere: LeitstandSchwereSchema,
  text,
  /** Seit wann besteht die Störung (ISO-8601) */
  seit:   zeitpunkt.nullish(),
}).strict()

/** Die Meldung Box → Leitstand (`schema: 1`). */
export const LeitstandPayloadSchema = z.object({
  schema:       z.literal(LEITSTAND_SCHEMA_VERSION),
  gesendetAm:   zeitpunkt,
  box:          LeitstandBoxSchema,
  kassen:       z.array(LeitstandKasseSchema).max(LEITSTAND_MAX_EINTRAEGE).optional(),
  db:           LeitstandDbSchema.optional(),
  sicherungen:  LeitstandSicherungenSchema.optional(),
  drucker:      z.array(LeitstandDruckerSchema).max(LEITSTAND_MAX_EINTRAEGE).optional(),
  zahlterminal: LeitstandZahlterminalSchema.optional(),
  update:       LeitstandUpdateSchema.optional(),
  fernwartung:  LeitstandFernwartungSchema.optional(),
  speicher:     LeitstandSpeicherSchema.optional(),
  fehler:       z.array(LeitstandFehlerSchema).max(LEITSTAND_MAX_EINTRAEGE).optional(),
}).strict()
export type LeitstandPayload = z.infer<typeof LeitstandPayloadSchema>
export type LeitstandKasse   = z.infer<typeof LeitstandKasseSchema>
export type LeitstandFehler  = z.infer<typeof LeitstandFehlerSchema>
export type LeitstandDrucker = z.infer<typeof LeitstandDruckerSchema>

/**
 * Antwort des Leitstands auf `200`: `{ ok, intervallSekunden, serverZeit, hinweise }`.
 * Bewusst NICHT strict — ein neuerer Leitstand darf Felder ergänzen. `intervallSekunden`
 * übernimmt die Box nur innerhalb von 30–300 s.
 */
export const LeitstandAntwortSchema = z.object({
  ok:                z.boolean(),
  intervallSekunden: z.number().optional(),
  serverZeit:        z.string().max(64).optional(),
  hinweise:          z.array(z.string().max(1000)).max(100).optional(),
})
export type LeitstandAntwort = z.infer<typeof LeitstandAntwortSchema>

// ---------------------------------------------------------------------------
// Verwaltung in der Kassa (Einstellungen → System → Leitstand, nur Administratoren)
// ---------------------------------------------------------------------------

/** GET /api/system/leitstand — nie das Token, von der URL nur der Hostname */
export const LeitstandStatusSchema = z.object({
  aktiv:                       z.boolean(),
  urlHost:                     z.string().nullable(),
  intervallSekunden:           z.number().int().nullable(),
  letzteErfolgreicheMeldungAm: z.string().nullable(),
  /** Kurz und ohne Token; auch der Konfigurationsfehler, wenn der Dienst deshalb aus ist */
  letzterFehler:               z.string().nullable(),
  naechsterVersuchAm:          z.string().nullable(),
})
export type LeitstandStatus = z.infer<typeof LeitstandStatusSchema>

/** POST /api/system/leitstand/test — Ergebnis der sofort gesendeten Testmeldung */
export const LeitstandTestErgebnisSchema = z.object({
  ok:       z.boolean(),
  /** HTTP-Status des Leitstands; null, wenn keine Antwort kam (Netz, Zeitüberschreitung) */
  status:   z.number().int().nullable(),
  dauerMs:  z.number().int().min(0),
  /** Hinweise des Servers (aus der Antwort) */
  hinweise: z.array(z.string()),
  fehler:   z.string().nullable(),
})
export type LeitstandTestErgebnis = z.infer<typeof LeitstandTestErgebnisSchema>
