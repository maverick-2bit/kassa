import { z } from 'zod'

/**
 * Meldung einer Kassa-Box an das Serviceportal (Version 1).
 *
 * Technischer Zustand: Erreichbarkeit, Version, Sicherungen, Speicher, Geräte, Fehler. Keine Umsätze, Belege,
 * Kunden- oder Artikeldaten. Das Schema ist die Grenze: das Backend baut die Meldung genau so und prüft sie vor dem
 * Senden; das Portal prüft sie beim Empfang.
 *
 * Einzige Ausnahme mit Personendaten: die Benutzerkonten (Name, E-Mail, Rolle, Stand des Passworts) und die
 * freigegebenen Geräte — nur, wenn die Box PORTAL_BENUTZER_AKTIV=true hat (Entscheidung 2026-12: der Betreiber muss
 * Zugänge aus der Ferne retten können). Nie Passwörter, Hashes, PINs oder Geräte-Merkmale.
 */

export const PortalBackupSchema = z.object({
  letzteSicherung: z.string().nullable(),
  alterStunden:    z.number().nullable(),
  zustand:         z.enum(['ok', 'veraltet', 'fehlt']),
})

/**
 * Verschlüsselte Sicherung außer Haus (Dienst „backup"). `aus` = kein Ziel eingerichtet; `fehlt` = eingerichtet, aber
 * noch nie gelungen. Nie Ziel, Zugangsdaten oder Fehlertexte — nur der Stand.
 */
export const PortalAusserHausSchema = z.object({
  zustand:         z.enum(['aus', 'ok', 'veraltet', 'fehlt']),
  letzteSicherung: z.string().nullable(),
  alterStunden:    z.number().nullable(),
  /** Die Konfiguration (Schlüssel der .env) liegt mit in der Sicherung — ohne sie sind die Signaturschlüssel verloren */
  schluesselDabei: z.boolean(),
  /** Letzte bestandene Prüfung des Ziels (Stichprobe, wöchentlich); null = noch keine */
  letztePruefung:  z.string().nullable(),
  /** Die jüngste Prüfung ist gescheitert */
  pruefungFehlgeschlagen: z.boolean(),
})
export type PortalAusserHaus = z.infer<typeof PortalAusserHausSchema>

export const PortalDruckerSchema = z.object({
  quelle:     z.enum(['beleg', 'bonier']),
  name:       z.string().max(100),
  erreichbar: z.boolean(),
  geprueftAm: z.string(),
  fehler:     z.string().max(200).nullable(),
})

export const PortalKasseSchema = z.object({
  id:               z.string().guid(),
  kassenId:         z.string().max(40),
  bezeichnung:      z.string().max(200).nullable(),
  status:           z.string().max(20),
  umgebung:         z.string().max(20),
  seeTyp:           z.string().max(20),
  /** Signatureinheit ausgefallen seit … (null = in Betrieb) */
  seeAusgefallenSeit: z.string().nullable(),
  /** Ablauf des Signaturzertifikats */
  seeGueltigBis:    z.string(),
  /** Bons, die nicht zugestellt wurden und noch nicht bestätigt sind */
  offeneBonProbleme: z.number().int().nonnegative(),
})

/** Ein Benutzerkonto der Kassa (nur mit PORTAL_BENUTZER_AKTIV) */
export const PortalKassaBenutzerSchema = z.object({
  id:          z.string().guid(),
  name:        z.string().max(200),
  /** null = Konto nur mit PIN (Eventpersonal), ohne E-Mail und Passwort */
  email:       z.string().max(200).nullable(),
  rolle:       z.string().max(20),
  aktiv:       z.boolean(),
  /** Betreiber der Installation (erster Admin) */
  betreiber:   z.boolean(),
  /** Hat ein vorläufiges Passwort und muss es bei der nächsten Anmeldung ändern */
  vorlaeufig:  z.boolean(),
  hatPin:      z.boolean(),
  /** Letzte erfolgreiche Anmeldung (Passwort oder PIN) der letzten 90 Tage, sonst null */
  letzteAnmeldung: z.string().nullable(),
})
export type PortalKassaBenutzer = z.infer<typeof PortalKassaBenutzerSchema>

/** Ein freigegebenes Gerät (Browser, Küchenbildschirm) — nur mit PORTAL_BENUTZER_AKTIV */
export const PortalKassaGeraetSchema = z.object({
  id:            z.string().guid(),
  name:          z.string().max(60),
  art:           z.string().max(10),
  erstelltAm:    z.string(),
  zuletztAktiv:  z.string().nullable(),
  gesperrt:      z.boolean(),
})
export type PortalKassaGeraet = z.infer<typeof PortalKassaGeraetSchema>

export const PortalBetriebSchema = z.object({
  id:         z.string().guid(),
  firmenname: z.string().max(200),
  status:     z.string().max(20),
  kassen:     z.array(PortalKasseSchema),
  drucker:    z.array(PortalDruckerSchema),
  /** Fehlt bei Boxen ohne PORTAL_BENUTZER_AKTIV (und bei älteren Versionen) */
  benutzer:   z.array(PortalKassaBenutzerSchema).max(500).optional(),
  /** Nur bei eingeschalteter Gerätefreigabe (Kassa im Internet) */
  geraete:    z.array(PortalKassaGeraetSchema).max(200).optional(),
  /** Gerätefreigabe eingeschaltet (GERAETE_FREIGABE) — nur mit PORTAL_BENUTZER_AKTIV gemeldet */
  geraeteFreigabe: z.boolean().optional(),
})

export const PortalFehlerSchema = z.object({
  /** Gruppierung gleichartiger Fehler */
  hash:      z.string().max(40),
  name:      z.string().max(100),
  /** Bereinigt: keine IDs, Adressen, Zahlen- oder SQL-Werte */
  meldung:   z.string().max(300),
  route:     z.string().max(200).nullable(),
  mandantId: z.string().guid().nullable(),
  anzahl:    z.number().int().positive(),
  ersterAm:  z.string(),
  letzterAm: z.string(),
})
export type PortalFehler = z.infer<typeof PortalFehlerSchema>

export const PortalMeldungSchema = z.object({
  schema:     z.literal(1),
  gesendetAm: z.string(),
  version:    z.string().max(40),
  uptimeSek:  z.number().int().nonnegative(),
  db:         z.object({ ok: z.boolean(), latenzMs: z.number().nullable() }),
  backups:    z.object({
    dbBackup:  PortalBackupSchema,
    depBackup: PortalBackupSchema,
    /** Fehlt bei älteren Versionen und bei Installationen ohne den Dienst „backup" */
    ausserHaus: PortalAusserHausSchema.optional(),
  }),
  speicher:   z.object({
    zustand:     z.enum(['ok', 'knapp', 'kritisch', 'unbekannt']),
    gesamtGb:    z.number().nullable(),
    freiGb:      z.number().nullable(),
    freiProzent: z.number().nullable(),
  }),
  betriebe: z.array(PortalBetriebSchema),
  /** Seit der letzten erfolgreichen Meldung aufgelaufene Serverfehler (gruppiert) */
  fehler:   z.array(PortalFehlerSchema).max(200),
})
export type PortalMeldung = z.infer<typeof PortalMeldungSchema>

/** Stand der Verbindung zum Portal (GET /api/system/portal) */
export const PortalStatusSchema = z.object({
  aktiv:            z.boolean(),
  /** Nur der Host der Portal-Adresse (nie das Token) */
  host:             z.string().nullable(),
  intervallSekunden: z.number().int().nullable(),
  letzterErfolg:    z.string().nullable(),
  letzterVersuch:   z.string().nullable(),
  letzterFehler:    z.string().nullable(),
  /** Fehlgeschlagene Meldungen in Folge */
  fehlerInFolge:    z.number().int().nonnegative(),
})
export type PortalStatus = z.infer<typeof PortalStatusSchema>
