import { z } from 'zod'
import { LayoutImportSchema } from './layout-import.js'
import { MAX_SCAN_GERAETE, ScanBereicheSchema, ScanGeraetSchema, type ScanGeraet } from './netzscan.js'

/**
 * Aufträge des Serviceportals an eine Box (Schritt 5: Betrieb einrichten).
 *
 * Richtung: Portal → Box. Die Box holt Aufträge von sich aus ab (HTTPS GET, kein offener Port) und führt sie nur aus, wenn
 *   1. der Empfang in ihrer Konfiguration eingeschaltet ist,
 *   2. die Signatur des Portals stimmt (Ed25519; den öffentlichen Schlüssel kennt die Box aus ihrer Konfiguration),
 *   3. der Auftrag für GENAU diese Box bestimmt, nicht abgelaufen und noch nicht ausgeführt ist, und
 *   4. seine Art in der Liste unten steht. Etwas anderes als diese Arten gibt es nicht.
 *
 * Sonderfall `netz-scannen`: liest nur (TCP-Verbindungsaufbau + SNMP im eigenen LAN, nur private Netze, höchstens /24 je
 * Bereich) und braucht auf der Box ZUSÄTZLICH PORTAL_NETZSCAN_AKTIV=true. Er ist die einzige Art, deren Ergebnis mehr als
 * Zahlen enthält: die gefundenen Geräte (Adresse, offene Ports, Modell) — nichts aus dem Bestand der Kassa.
 *
 * Zugänge retten (`passwort-vorlaeufig`, `passwort-link`, `geraete-code`) braucht auf der Box ZUSÄTZLICH
 * PORTAL_BENUTZER_AKTIV=true. Das Passwort reist dabei nie im Klartext: das Portal schickt nur den bcrypt-Hash eines
 * vorläufigen Passworts, das die Person bei der nächsten Anmeldung ändern muss. Der Geräte-Code ist sechsstellig, gilt
 * zehn Minuten ab Ausführung und erlaubt nur die Anmeldung auf einem Gerät — Passwort oder PIN braucht es trotzdem.
 *
 * RKSV (`sonderbeleg`, `dep-export`) braucht auf der Box ZUSÄTZLICH PORTAL_RKSV_AKTIV (Standard an): Die Box erstellt einen
 * Null-, Monats- oder Jahresbeleg mit ihrer Signatureinheit und druckt ihn auf Wunsch; ein DEP-Export wird auf der Box
 * gesichert und gepackt ins Archiv des Portals geladen. Belege und Exporte reisen über die Archiv-Routen, nicht im Ergebnis.
 *
 * Bewusst NICHT dabei: Kassen anlegen (eigene Signatureinheit, Startbeleg, FinanzOnline — nicht aus der Ferne), Löschen,
 * Preise ändern, Benutzer anlegen oder Rechte ändern. Das Layout wird nur hinzugefügt und zugeordnet, nie gelöscht.
 */

export const AUFTRAG_SCHEMA = 1

// ---------------------------------------------------------------------------
// Die zugelassenen Aktionen
// ---------------------------------------------------------------------------

export const AuftragDruckerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  ip:   z.string().trim().min(1).max(64),
  port: z.number().int().min(1).max(65535).default(9100),
})
export type AuftragDrucker = z.infer<typeof AuftragDruckerSchema>

export const AuftragKasseSchema = z.object({
  /** Kassen-ID der vorhandenen Kasse (z. B. „K-001"), nicht die technische UUID */
  kassenId:    z.string().trim().min(1).max(40),
  bezeichnung: z.string().trim().min(1).max(100),
})
export type AuftragKasse = z.infer<typeof AuftragKasseSchema>

/** Warengruppen, Artikel, Optionen, Farben und Raster aus einer Vorlage hinzufügen (nichts wird gelöscht). */
export const LayoutAnwendenSchema = z.object({
  art:    z.literal('layout-anwenden'),
  layout: LayoutImportSchema,
})

/** Bonierdrucker anlegen. Gibt es schon einen gleichen Namens, bleibt er unverändert. */
export const BonierdruckerAnlegenSchema = z.object({
  art:     z.literal('bonierdrucker-anlegen'),
  drucker: z.array(AuftragDruckerSchema).min(1).max(20),
})

/** Bezeichnungen vorhandener Kassen setzen (neue Kassen legt dieser Weg nie an). */
export const KassenBenennenSchema = z.object({
  art:   z.literal('kassen-benennen'),
  kassen: z.array(AuftragKasseSchema).min(1).max(20),
})

/**
 * Das LAN der Box nach Geräten durchsuchen (vor allem Drucker). Leere Liste = automatisch: die /24-Netze der Drucker,
 * die die Box schon kennt.
 */
export const NetzScannenSchema = z.object({
  art:      z.literal('netz-scannen'),
  bereiche: ScanBereicheSchema,
})

/** bcrypt-Hash (Kosten 10–12) — nur so kommt ein Passwort zur Box */
const BcryptHashSchema = z.string().regex(/^\$2[aby]\$1[0-2]\$[./A-Za-z0-9]{53}$/, 'Kein bcrypt-Hash')

/** Passwort setzen (meist vorläufig: Änderungspflicht bei der nächsten Anmeldung); laufende Anmeldungen enden. */
export const PasswortVorlaeufigSchema = z.object({
  art:          z.literal('passwort-vorlaeufig'),
  userId:       z.string().guid(),
  passwortHash: BcryptHashSchema,
  /** true = die Person muss es bei der nächsten Anmeldung ändern */
  pflicht:      z.boolean().default(true),
})

/** Link „Neues Passwort festlegen" an die hinterlegte E-Mail-Adresse schicken (braucht den Mailversand der Box). */
export const PasswortLinkSchema = z.object({
  art:    z.literal('passwort-link'),
  userId: z.string().guid(),
})

/** Geräte-Code für ein neues Gerät hinterlegen (Notweg, wenn kein freigegebenes Gerät mehr da ist). */
export const GeraeteCodeSchema = z.object({
  art:  z.literal('geraete-code'),
  code: z.string().regex(/^\d{6}$/),
  name: z.string().trim().min(1).max(60),
})

/** Sonderbelege, die das Portal auslösen darf (Startbeleg und Schlussbeleg bleiben an der Kassa) */
export const SONDERBELEG_ARTEN = ['Nullbeleg', 'Monatsbeleg', 'Jahresbeleg'] as const
export type SonderbelegArt = typeof SONDERBELEG_ARTEN[number]

/** Null-, Monats- oder Jahresbeleg an einer Kasse erstellen (signiert) und auf Wunsch am Bondrucker drucken. */
export const SonderbelegSchema = z.object({
  art:      z.literal('sonderbeleg'),
  /** Kassen-ID der Kasse (z. B. „K-001"), nicht die technische UUID */
  kassenId: z.string().trim().min(1).max(40),
  beleg:    z.enum(SONDERBELEG_ARTEN),
  drucken:  z.boolean().default(true),
})

/** DEP7-Export einer Kasse: auf der Box sichern und (hochladen=true) gepackt ins Archiv des Portals laden. */
export const DepExportSchema = z.object({
  art:       z.literal('dep-export'),
  kassenId:  z.string().trim().min(1).max(40),
  hochladen: z.boolean().default(true),
})

export const AuftragAktionSchema = z.discriminatedUnion('art', [
  LayoutAnwendenSchema,
  BonierdruckerAnlegenSchema,
  KassenBenennenSchema,
  NetzScannenSchema,
  PasswortVorlaeufigSchema,
  PasswortLinkSchema,
  GeraeteCodeSchema,
  SonderbelegSchema,
  DepExportSchema,
])
export type AuftragAktion = z.infer<typeof AuftragAktionSchema>
export type AuftragArt = AuftragAktion['art']

export const AUFTRAG_ARTEN = [
  'layout-anwenden', 'bonierdrucker-anlegen', 'kassen-benennen', 'netz-scannen',
  'passwort-vorlaeufig', 'passwort-link', 'geraete-code',
  'sonderbeleg', 'dep-export',
] as const

/** Arten, die Zugänge betreffen: auf der Box nur mit PORTAL_BENUTZER_AKTIV, kurze Gültigkeit */
export const ZUGANGS_ARTEN: readonly AuftragArt[] = ['passwort-vorlaeufig', 'passwort-link', 'geraete-code']

/** RKSV-Arten: auf der Box nur mit PORTAL_RKSV_AKTIV (Standard an) */
export const RKSV_ARTEN: readonly AuftragArt[] = ['sonderbeleg', 'dep-export']

export const AUFTRAG_ART_NAME: Record<AuftragArt, string> = {
  'layout-anwenden':       'Layout anwenden',
  'bonierdrucker-anlegen': 'Bonierdrucker anlegen',
  'kassen-benennen':       'Kassen benennen',
  'netz-scannen':          'Netz nach Druckern durchsuchen',
  'passwort-vorlaeufig':   'Passwort setzen',
  'passwort-link':         'Passwort-Link per Mail',
  'geraete-code':          'Geräte-Code',
  'sonderbeleg':           'Sonderbeleg',
  'dep-export':            'DEP-Export',
}

// ---------------------------------------------------------------------------
// Der Auftrag selbst (das Portal signiert genau diesen Text)
// ---------------------------------------------------------------------------

export const PortalAuftragSchema = z.object({
  schema:       z.literal(AUFTRAG_SCHEMA),
  id:           z.string().guid(),
  /** SHA-256 (hex) des Zugangs-Tokens der Box, für die der Auftrag gilt — ein Auftrag für eine andere Box wird abgelehnt */
  boxTokenHash: z.string().length(64),
  /** Der Betrieb (Mandant) auf der Box */
  mandantId:    z.string().guid(),
  erstelltAm:   z.string(),
  gueltigBis:   z.string(),
  aktion:       AuftragAktionSchema,
})
export type PortalAuftrag = z.infer<typeof PortalAuftragSchema>

/**
 * Was die Box beim Abholen bekommt. `inhalt` ist der EXAKTE, signierte Text (JSON eines PortalAuftrag) — die Box prüft die
 * Signatur über diese Zeichen und liest ihn erst danach. So gibt es keine Kanonisierung, die auseinanderlaufen könnte.
 */
export const AuftragAbholungSchema = z.object({
  auftraege: z.array(z.object({
    id:      z.string().guid(),
    inhalt:  z.string().max(8_000_000),
    /** Ed25519-Signatur über `inhalt` (UTF-8), base64 */
    signatur: z.string().max(200),
  })).max(10),
})
export type AuftragAbholung = z.infer<typeof AuftragAbholungSchema>

export const AuftragStatusSchema = z.enum(['offen', 'abgeholt', 'angewendet', 'fehlgeschlagen', 'abgelehnt', 'abgelaufen'])
export type AuftragStatus = z.infer<typeof AuftragStatusSchema>

/**
 * Rückmeldung der Box: nur Zahlen und Hinweise, keine Artikel-, Kunden- oder Belegdaten. Einzige Ausnahme: beim Netzscan
 * die gefundenen Geräte (technische Daten des LAN, nicht des Betriebs).
 */
export const AuftragErgebnisSchema = z.object({
  status:          z.enum(['angewendet', 'fehlgeschlagen', 'abgelehnt']),
  zusammenfassung: z.string().max(500),
  zeilen:          z.array(z.string().max(200)).max(30).default([]),
  geraete:         z.array(ScanGeraetSchema).max(MAX_SCAN_GERAETE).optional(),
})
export type AuftragErgebnis = z.infer<typeof AuftragErgebnisSchema>

// ---------------------------------------------------------------------------
// Verwaltung im Portal (Oberfläche → Portal-Backend)
// ---------------------------------------------------------------------------

export const VorlageAnlegenSchema = z.object({
  name:         z.string().trim().min(1, 'Name erforderlich').max(120),
  beschreibung: z.string().trim().max(500).optional(),
  layout:       LayoutImportSchema,
})
export type VorlageAnlegen = z.infer<typeof VorlageAnlegenSchema>

export interface Vorlage {
  id:           string
  name:         string
  beschreibung: string | null
  gruppen:      number
  artikel:      number
  erstelltAm:   string
}

/** Neuer Auftrag aus der Oberfläche; das Portal baut daraus die signierte Aktion. */
export const AuftragAnlegenSchema = z.discriminatedUnion('art', [
  z.object({ art: z.literal('layout-anwenden'),       boxId: z.string().guid(), mandantId: z.string().guid(), vorlageId: z.string().guid() }),
  z.object({ art: z.literal('bonierdrucker-anlegen'), boxId: z.string().guid(), mandantId: z.string().guid(), drucker: z.array(AuftragDruckerSchema).min(1).max(20) }),
  z.object({ art: z.literal('kassen-benennen'),       boxId: z.string().guid(), mandantId: z.string().guid(), kassen: z.array(AuftragKasseSchema).min(1).max(20) }),
  z.object({ art: z.literal('netz-scannen'),          boxId: z.string().guid(), mandantId: z.string().guid(), bereiche: ScanBereicheSchema }),
  // Passwort und Code erzeugt das Portal selbst und zeigt sie genau einmal (AuftragAngelegt.einmalig)
  z.object({
    art: z.literal('passwort-vorlaeufig'), boxId: z.string().guid(), mandantId: z.string().guid(), userId: z.string().guid(),
    /** Leer = das Portal erzeugt eines */
    passwort: z.string().min(8, 'Mindestens 8 Zeichen').max(200).optional(),
    pflicht:  z.boolean().default(true),
  }),
  z.object({ art: z.literal('passwort-link'),         boxId: z.string().guid(), mandantId: z.string().guid(), userId: z.string().guid() }),
  z.object({ art: z.literal('geraete-code'),          boxId: z.string().guid(), mandantId: z.string().guid(), name: z.string().trim().min(1, 'Name erforderlich').max(60) }),
  z.object({
    art: z.literal('sonderbeleg'), boxId: z.string().guid(), mandantId: z.string().guid(),
    kassenId: z.string().trim().min(1).max(40), beleg: z.enum(SONDERBELEG_ARTEN), drucken: z.boolean().default(true),
  }),
  z.object({
    art: z.literal('dep-export'), boxId: z.string().guid(), mandantId: z.string().guid(),
    kassenId: z.string().trim().min(1).max(40), hochladen: z.boolean().default(true),
  }),
])
export type AuftragAnlegen = z.infer<typeof AuftragAnlegenSchema>

export interface AuftragEintrag {
  id:          string
  boxId:       string
  boxName:     string
  betriebName: string
  /** Name des Betriebs (Mandanten) auf der Box, soweit die letzte Meldung ihn kennt */
  mandantName: string | null
  mandantId:   string
  art:         AuftragArt
  /** Kurzbeschreibung, z. B. „Layout „Gasthaus Standard" (12 Gruppen, 140 Artikel)" */
  titel:       string
  status:      AuftragStatus
  erstelltAm:  string
  gueltigBis:  string
  abgeholtAm:  string | null
  erledigtAm:  string | null
  zusammenfassung: string | null
  zeilen:      string[]
  /** Nur beim Netzscan: die gefundenen Geräte */
  geraete:     ScanGeraet[]
}

/**
 * Antwort auf „Auftrag anlegen" — bei Zugangs-Aufträgen mit dem, was das Portal NUR JETZT zeigt: das Passwort speichert
 * es nirgends (im Auftrag steht nur sein Hash); der Code steht im signierten Auftrag, gilt aber nur kurz und einmal.
 */
export interface AuftragAngelegt extends AuftragEintrag {
  einmalig?: {
    /** Vorläufiges Passwort (passwort-vorlaeufig) */
    passwort?: string
    /** Geräte-Code (geraete-code) */
    code?:     string
  }
}

export interface AuftraegeAntwort {
  /** false = auf dem Portal ist kein Signaturschlüssel eingerichtet: Aufträge lassen sich nicht anlegen */
  signaturEingerichtet: boolean
  auftraege: AuftragEintrag[]
}

/** Ein Betrieb (Mandant) auf einer Box, wie ihn die letzte Meldung nennt — Ziel eines Auftrags. */
export interface AuftragZiel {
  boxId:       string
  boxName:     string
  betriebName: string
  mandantId:   string
  mandantName: string
  kassen:      { kassenId: string; bezeichnung: string | null }[]
}
