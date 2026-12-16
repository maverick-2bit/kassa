import { z } from 'zod'
import { TagesbeginnEintragSchema } from './geschaeftstag.js'

// ---------------------------------------------------------------------------
// User-Rollen
// ---------------------------------------------------------------------------

export const RolleSchema = z.enum(['admin', 'kellner'])
export type Rolle = z.infer<typeof RolleSchema>

export const ROLLE_LABELS: Record<Rolle, string> = {
  admin:   'Administrator',
  kellner: 'Kellner',
}

// ---------------------------------------------------------------------------
// Berechtigungen (fein-granular, pro User konfigurierbar)
// ---------------------------------------------------------------------------

export const BerechtigungSchema = z.enum([
  'tische',              // Tisch-Management bedienen
  'kasse',               // Schnellkasse bedienen
  'belege.lesen',        // Beleg-Verlauf einsehen
  'belege.stornieren',   // Belege stornieren
  'artikel.verwalten',   // Artikel anlegen/bearbeiten/deaktivieren
  'einstellungen',       // Drucker- und KDS-Konfiguration ändern
  'user.verwalten',      // Benutzer anlegen/bearbeiten (Admin)
  'kunden.verwalten',    // Kundenstamm (CRM) einsehen und bearbeiten
  'kasse.kredit',        // Kreditverkauf (Auf Kredit buchen) verwenden
  'freigabe',            // Storno über der Freigabeschwelle per PIN freigeben
  'tickets',             // Ticketing: Events, Tickets ausstellen/stornieren
])
export type Berechtigung = z.infer<typeof BerechtigungSchema>

export const ALLE_BERECHTIGUNGEN: Berechtigung[] = BerechtigungSchema.options

export const BERECHTIGUNG_LABELS: Record<Berechtigung, string> = {
  'tische':            'Tische',
  'kasse':             'Schnellkasse',
  'belege.lesen':      'Belege einsehen',
  'belege.stornieren': 'Belege stornieren',
  'artikel.verwalten': 'Artikel verwalten',
  'einstellungen':     'Einstellungen',
  'user.verwalten':    'Benutzer verwalten',
  'kunden.verwalten':  'Kunden (CRM)',
  'kasse.kredit':      'Kreditverkauf (Auf Kredit buchen)',
  'freigabe':          'Storno freigeben (Chef-PIN)',
  'tickets':           'Tickets & Events verwalten',
}

// ---------------------------------------------------------------------------
// PIN
// ---------------------------------------------------------------------------

/**
 * Erlaubte PIN-Längen — eine Einstellung je Mandant, gilt für alle Benutzer.
 * Nach einem Wechsel zählen PINs der anderen Länge nicht mehr.
 */
export const PinLaengeSchema = z.union([z.literal(4), z.literal(6)])
export type PinLaenge = z.infer<typeof PinLaengeSchema>

/** PIN mit 4 oder 6 Ziffern — welche Länge gilt, prüft das Backend gegen den Mandanten. */
export const PinSchema = z.string().regex(/^(\d{4}|\d{6})$/, 'PIN muss 4 oder 6 Ziffern haben')

/**
 * Fehlercode der PIN-Bremse (HTTP 429): zu viele falsche PIN-Eingaben, bis zum
 * Ablauf der Sperre wird gar keine PIN geprüft. Der Body nennt `wartenSekunden`.
 */
export const PIN_GESPERRT_CODE = 'pin_gesperrt'

/** Fehlercode (HTTP 400): PIN hat nicht die Länge des Betriebs; der Body nennt `pinLaenge`. */
export const PIN_LAENGE_CODE = 'pin_laenge'

/**
 * Geräte-Vertrauen: signiertes Merkmal, das ein Gerät nach einer erfolgreichen
 * Anmeldung bekommt (`geraetToken` in der Login-Antwort) und bei PIN-Eingaben
 * mitschickt. Solche Geräte zählen Fehlversuche in einem eigenen Topf — ein
 * Fremder ohne Merkmal kann sie nicht aussperren. KEIN Anmelde-Token.
 */
export const GeraetTokenSchema = z.string().max(512)

/** Öffentlich (vor dem Login): wie viele Ziffern das PIN-Feld braucht. */
export const PinInfoSchema = z.object({ pinLaenge: PinLaengeSchema })
export type PinInfo = z.infer<typeof PinInfoSchema>

// ---------------------------------------------------------------------------
// User (Public-DTO — kein passwordHash, kein pinHash!)
// ---------------------------------------------------------------------------

export const UserSchema = z.object({
  id:             z.string().guid(),
  mandantId:      z.string().guid(),
  email:          z.string().email(),
  name:           z.string(),
  rolle:          RolleSchema,
  berechtigungen: z.array(BerechtigungSchema),
  kassenIds:      z.array(z.string().guid()),
  hatPin:         z.boolean(),
  /** Ziffernzahl des gesetzten PINs — weicht sie vom Betrieb ab, gilt der PIN nicht mehr. */
  pinLaenge:      PinLaengeSchema,
  aktiv:          z.boolean(),
  /**
   * Betreiber der Installation (siehe backend users.istBetreiber): sieht und darf die
   * systemweiten Dinge (Datenbank-Sicherung, Update, Systemwerte, weitere Mandanten).
   * Reine Anzeige — jede Route prüft den Stand serverseitig in der Datenbank.
   */
  istBetreiber:   z.boolean().default(false),
  /**
   * Muss vor allem anderen ein eigenes Passwort setzen (Erstpasswort bzw. von einem Admin vergeben). In der
   * Anmeldung nur nach E-Mail + Passwort gesetzt — die PIN-Anmeldung kennt das Passwort nicht. In der
   * Benutzerverwaltung: das Konto wartet noch auf die Änderung.
   */
  passwortAendern: z.boolean().default(false),
  createdAt:      z.string(),
})
export type User = z.infer<typeof UserSchema>

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

export const LoginInputSchema = z.object({
  email:    z.string().email('Ungültige E-Mail-Adresse'),
  passwort: z.string().min(1, 'Passwort erforderlich'),
  /** Bisheriges Geräte-Merkmal — dann bleibt das Gerät dasselbe (derselbe Fehlversuchs-Topf). */
  geraetToken: GeraetTokenSchema.optional(),
  /**
   * Betrieb, bei dem man sich anmeldet. Nötig, wenn dieselbe E-Mail in mehreren Betrieben vorkommt UND das Passwort
   * in mehreren passt — sonst antwortet der Server mit der Auswahl (siehe LoginAuswahlSchema).
   */
  mandantId: z.string().guid().optional(),
})
export type LoginInput = z.infer<typeof LoginInputSchema>

/** Antwort (HTTP 409), wenn E-Mail + Passwort zu mehreren Betrieben passen: der Benutzer wählt einen. */
export const LoginAuswahlSchema = z.object({
  fehler:         z.string(),
  mandantAuswahl: z.array(z.object({ id: z.string().guid(), firmenname: z.string() })).min(2),
})
export type LoginAuswahl = z.infer<typeof LoginAuswahlSchema>

export const PinLoginInputSchema = z.object({
  kasseId: z.string().guid(),
  pin:     PinSchema,
  geraetToken: GeraetTokenSchema.optional(),
})
export type PinLoginInput = z.infer<typeof PinLoginInputSchema>

export const LoginResponseSchema = z.object({
  token:   z.string(),
  /** Geräte-Merkmal fürs nächste Mal (im Gerät speichern, beim Abmelden NICHT löschen). */
  geraetToken: z.string().optional(),
  user:    UserSchema,
  mandant: z.object({
    id:                  z.string().guid(),
    firmenname:          z.string(),
    uid:                 z.string(),
    modulGastroAktiv:         z.boolean(),
    modulAngeboteAktiv:       z.boolean(),
    modulMergeportAktiv:      z.boolean(),
    modulReservierungenAktiv: z.boolean(),
    modulZeiterfassungAktiv:  z.boolean(),
    modulSbTerminalAktiv:     z.boolean(),
    modulGaengeAktiv:         z.boolean(),
    modulTicketsAktiv:        z.boolean(),
    modulSpracheAktiv:        z.boolean(),
    /** Anzahl wählbarer Gänge (1..9) für den Gang-Wähler */
    gaengeAnzahl:             z.number().int(),
    /** Ziffernzahl der PINs dieses Betriebs */
    pinLaenge:                PinLaengeSchema,
    /**
     * Tagesbeginn-Historie des Betriebs (Geschäftstag). Leer = Standard 00:00.
     * Das Frontend rechnet „heute" damit — mit denselben Funktionen wie das
     * Backend (@kassa/shared, geschaeftstag).
     */
    tagesRegel:               z.array(TagesbeginnEintragSchema),
  }),
  kassen: z.array(z.object({
    id:          z.string().guid(),
    kassenId:    z.string(),
    bezeichnung: z.string().nullable(),
    umgebung:    z.string(),
  })),
})
export type LoginResponse = z.infer<typeof LoginResponseSchema>

// ---------------------------------------------------------------------------
// User-Verwaltung (CRUD)
// ---------------------------------------------------------------------------

export const UserCreateInputSchema = z.object({
  name:           z.string().trim().min(1).max(100),
  /**
   * E-Mail + Passwort sind für Kellner OPTIONAL: Eventpersonal loggt sich nur
   * per PIN am Handy ein — ein E-Mail-Konto je Aushilfe wäre praxisfremd.
   * Ohne E-Mail/Passwort ist ein PIN Pflicht (sonst wäre das Konto unbenutzbar)
   * und die Rolle muss kellner sein (Admins brauchen den vollen Zugang).
   */
  email:          z.string().email('Ungültige E-Mail-Adresse').optional(),
  passwort:       z.string().min(8, 'Passwort muss mindestens 8 Zeichen lang sein').optional(),
  rolle:          RolleSchema,
  berechtigungen: z.array(BerechtigungSchema),
  kassenIds:      z.array(z.string().guid()),
  pin:            PinSchema.optional(),
  /** Mit E-Mail, aber ohne Passwort erzeugt die Kassa ein Erstpasswort — auf Wunsch geht es gleich per Mail hinaus */
  zugangPerMail:  z.boolean().optional(),
}).superRefine((u, ctx) => {
  // Mit E-Mail hat das Konto einen Zugang: das Passwort gibt der Admin vor, oder die Kassa erzeugt ein Erstpasswort
  const hatZugang = !!u.email
  if (u.passwort && !u.email) {
    ctx.addIssue({ code: 'custom', path: ['email'], message: 'Zum Passwort gehört eine E-Mail-Adresse' })
  }
  if (!hatZugang && !u.pin) {
    ctx.addIssue({ code: 'custom', path: ['pin'], message: 'Ohne E-Mail ist ein PIN erforderlich' })
  }
  if (!hatZugang && u.rolle !== 'kellner') {
    ctx.addIssue({ code: 'custom', path: ['rolle'], message: 'Administratoren brauchen eine E-Mail-Adresse' })
  }
})
export type UserCreateInput = z.infer<typeof UserCreateInputSchema>

/**
 * Antwort auf das Anlegen bzw. „Passwort zurücksetzen" in der Benutzerverwaltung. `erstPasswort` steht nur drin, wenn
 * die Kassa es erzeugt hat — es wird genau dieses eine Mal angezeigt. `perMail`: die Zugangsdaten sind verschickt.
 */
export const ErstPasswortSchema = z.object({
  erstPasswort: z.string(),
  perMail:      z.boolean(),
  /** Grund, warum die Mail nicht hinausging (kein Versand eingerichtet, Mailserver lehnte ab) */
  mailFehler:   z.string().optional(),
})
export type ErstPasswort = z.infer<typeof ErstPasswortSchema>

export const UserAngelegtSchema = UserSchema.extend({ zugang: ErstPasswortSchema.optional() })
export type UserAngelegt = z.infer<typeof UserAngelegtSchema>

export const PasswortZuruecksetzenInputSchema = z.object({ perMail: z.boolean().default(false) })
export type PasswortZuruecksetzenInput = z.infer<typeof PasswortZuruecksetzenInputSchema>

export const UserUpdateInputSchema = z.object({
  name:           z.string().trim().min(1).max(100).optional(),
  email:          z.string().email().optional(),
  passwort:       z.string().min(8).optional(),
  berechtigungen: z.array(BerechtigungSchema).optional(),
  kassenIds:      z.array(z.string().guid()).optional(),
  pin:            PinSchema.nullable().optional(),
  aktiv:          z.boolean().optional(),
})
export type UserUpdateInput = z.infer<typeof UserUpdateInputSchema>

// ---------------------------------------------------------------------------
// Passwort vergessen / ändern
// ---------------------------------------------------------------------------

/** Mindestlänge für selbst gewählte Passwörter (wie in der Benutzerverwaltung) */
export const KASSA_PASSWORT_MIN_LAENGE = 8

export const NeuesPasswortSchema = z.string()
  .min(KASSA_PASSWORT_MIN_LAENGE, `Passwort muss mindestens ${KASSA_PASSWORT_MIN_LAENGE} Zeichen lang sein`)
  .max(200, 'Passwort ist zu lang')

/**
 * Fehlercode (HTTP 403): Diese Anmeldung muss zuerst ein eigenes Passwort setzen — bis dahin lehnt der Server alles
 * außer `/api/auth/me` und `/api/auth/passwort-aendern` ab.
 */
export const PASSWORT_AENDERN_CODE = 'passwort_aendern'

export const PasswortVergessenInputSchema = z.object({
  email: z.string().trim().email('Ungültige E-Mail-Adresse'),
})
export type PasswortVergessenInput = z.infer<typeof PasswortVergessenInputSchema>

/**
 * Immer dieselbe Antwort, ob es die Adresse gibt oder nicht. `mailAktiv` sagt nur, ob diese Kassa überhaupt Mails
 * verschicken kann — sonst hilft nur der Administrator.
 */
export const PasswortVergessenAntwortSchema = z.object({ mailAktiv: z.boolean() })
export type PasswortVergessenAntwort = z.infer<typeof PasswortVergessenAntwortSchema>

/** Gültigkeit des Links aus „Passwort vergessen" */
export const PASSWORT_LINK_MINUTEN = 30

export const PasswortNeuInputSchema = z.object({
  schluessel: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/, 'Der Link ist unvollständig'),
  passwort:   NeuesPasswortSchema,
})
export type PasswortNeuInput = z.infer<typeof PasswortNeuInputSchema>

export const PasswortAendernInputSchema = z.object({
  /** Bei einer Änderungspflicht (Erstpasswort) nicht nötig — das wurde gerade bei der Anmeldung geprüft */
  altesPasswort: z.string().max(200).optional(),
  neuesPasswort: NeuesPasswortSchema,
})
export type PasswortAendernInput = z.infer<typeof PasswortAendernInputSchema>

/** Neuer Anmelde-Token: die bisherigen gelten nach der Änderung nicht mehr */
export const PasswortAendernAntwortSchema = z.object({ token: z.string(), user: UserSchema })
export type PasswortAendernAntwort = z.infer<typeof PasswortAendernAntwortSchema>

// ---------------------------------------------------------------------------
// Admin-User-Eingabe (im Setup — unverändert)
// ---------------------------------------------------------------------------

export const AdminUserInputSchema = z.object({
  name:     z.string().trim().min(1, 'Name erforderlich').max(100),
  email:    z.string().email('Ungültige E-Mail-Adresse'),
  passwort: z.string().min(8, 'Passwort muss mindestens 8 Zeichen lang sein'),
})
export type AdminUserInput = z.infer<typeof AdminUserInputSchema>
