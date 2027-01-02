/**
 * Drizzle ORM Schema – PostgreSQL
 *
 * Multi-Tenant-fähig: Jede relevante Tabelle hat mandant_id.
 * RKSV-konform: Belege sind unveränderlich (kein UPDATE, kein DELETE).
 * Lückenlose Belegnummern werden auf Service-Ebene durchgesetzt.
 */

import { sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { ScanGeraet } from '@kassa/shared'
import {
  pgTable,
  uuid,
  text,
  varchar,
  integer,
  bigint,
  real,
  doublePrecision,
  timestamp,
  date,
  jsonb,
  boolean,
  uniqueIndex,
  index,
  primaryKey,
} from 'drizzle-orm/pg-core'

// ---------------------------------------------------------------------------
// Mandanten (Firmen / Unternehmen)
// ---------------------------------------------------------------------------

export const mandanten = pgTable('mandanten', {
  id:           uuid('id').primaryKey().defaultRandom(),
  firmenname:   text('firmenname').notNull(),
  /** Österr. UID: ATU + 8 Ziffern */
  uid:          varchar('uid', { length: 11 }).notNull(),
  /** Nachfolger eines früheren Mandanten (Betreiberwechsel) */
  vorgaengerId: uuid('vorgaenger_id'),
  status:       varchar('status', { length: 20 }).notNull().default('aktiv'),

  /** Freitext-Fußzeile auf Belegen / PDFs — z. B. Adresse, Dankestext, Website */
  belegFusstext:            text('beleg_fusstext'),
  /** Optionaler Kopftext unterhalb des Firmennamens (Adresse, Slogan o. ä.) */
  belegKopftext:            text('beleg_kopftext'),
  /** Steuertabelle (Normal/Ermäßigt/Null) am Ende des Belegs anzeigen */
  belegZeigeSteuertabelle:  boolean('beleg_zeige_steuertabelle').notNull().default(true),
  /** QR-Code für digitalen Beleg am Ende drucken */
  belegZeigeQr:             boolean('beleg_zeige_qr').notNull().default(false),
  /** Zahlungsangaben auf der A4-Rechnung / im Rechnungs-Mail */
  rechnungIban:             varchar('rechnung_iban', { length: 34 }),
  rechnungBic:              varchar('rechnung_bic',  { length: 11 }),
  rechnungZahlungszielTage: integer('rechnung_zahlungsziel_tage').notNull().default(14),
  /** Auftragsbelege (Angebot bis Rechnung): Nettopreise, Nummernformat (laufend | jahr), Aufdruck */
  auftragNettoPreise:       boolean('auftrag_netto_preise').notNull().default(false),
  belegnummernFormat:       varchar('belegnummern_format', { length: 10 }).$type<'laufend' | 'jahr'>().notNull().default('laufend'),
  rechnungLogo:             text('rechnung_logo'),
  rechnungSiegel:           text('rechnung_siegel'),
  rechnungBankname:         varchar('rechnung_bankname', { length: 100 }),
  rechnungBriefkopfname:    varchar('rechnung_briefkopfname', { length: 120 }),
  /** Ab hier zählen neue Kunden; leer = nach der höchsten Nummer */
  kundennummerNaechste:     integer('kundennummer_naechste'),
  rechnungEinleitung:       varchar('rechnung_einleitung',  { length: 500 }),
  rechnungSchlusstext:      varchar('rechnung_schlusstext', { length: 1000 }),
  rechnungFusszeile:        varchar('rechnung_fusszeile',   { length: 1000 }),

  // Gebuchte / aktivierte Funktions-Module
  /** Gastro-Betrieb: Tische, Tisch-Tabs, grafischer Tischplan, Bonierdrucker */
  modulGastroAktiv:    boolean('modul_gastro_aktiv').notNull().default(true),
  /** Angebotswesen: Angebote, Lieferscheine, Zielrechnungen */
  modulAngeboteAktiv:  boolean('modul_angebote_aktiv').notNull().default(false),
  /** Lieferservice-Integration: Lieferando, Mergeport und eigene Webhooks */
  modulMergeportAktiv:      boolean('modul_mergeport_aktiv').notNull().default(false),
  /** Tischreservierungen: intern + optionaler Online-Buchungslink */
  modulReservierungenAktiv: boolean('modul_reservierungen_aktiv').notNull().default(false),
  /** Personalzeiterfassung: PIN-Stempeluhr + Stundenauswertung */
  modulZeiterfassungAktiv:  boolean('modul_zeiterfassung_aktiv').notNull().default(false),
  /** SB-Terminal: Selbstbedienungs-Kiosk + Abholmonitor */
  modulSbTerminalAktiv:     boolean('modul_sb_terminal_aktiv').notNull().default(false),
  /** Gänge-Steuerung: Kellner feuert Gänge einzeln (AUS = alles sofort) */
  modulGaengeAktiv:         boolean('modul_gaenge_aktiv').notNull().default(false),
  /** Anzahl wählbarer Gänge im Gang-Wähler (1..9) */
  gaengeAnzahl:             integer('gaenge_anzahl').notNull().default(3),
  /**
   * Umrüstzeit in Minuten: so lange bleibt ein Tisch nach dem Ende einer
   * Reservierung zusätzlich blockiert (Neueindecken). 0 = aus.
   */
  umruestMinuten:           integer('umruest_minuten').notNull().default(0),
  /** Ticketing: Events, Online-Tickets, Einlasskontrolle */
  modulTicketsAktiv:        boolean('modul_tickets_aktiv').notNull().default(false),
  /** Sprachbestellung: Kellner-App nimmt Bestellungen per Headset/Sprache entgegen */
  modulSpracheAktiv:        boolean('modul_sprache_aktiv').notNull().default(false),
  /**
   * Öffentliche Adresse der Ticket-App (z. B. https://tickets.example.at).
   * Links und QR-Codes in Ticket-E-Mails bauen darauf auf. null = nicht eingerichtet.
   */
  ticketBasisUrl:           varchar('ticket_basis_url', { length: 300 }),
  /** Öffentliche Adresse der Einlass-App — für den Einrichtungs-QR der Scanner-Handys */
  einlassBasisUrl:          varchar('einlass_basis_url', { length: 300 }),
  /** Ticketshop: Kasse für die RKSV-Belege der Online-Verkäufe (null = Verkauf aus) */
  ticketVerkaufKasseId:     uuid('ticket_verkauf_kasse_id').references((): AnyPgColumn => kassen.id, { onDelete: 'set null' }),
  ticketAgbUrl:             varchar('ticket_agb_url', { length: 300 }),
  ticketDatenschutzUrl:     varchar('ticket_datenschutz_url', { length: 300 }),
  ticketImpressumUrl:       varchar('ticket_impressum_url', { length: 300 }),
  /** Hinweis im Kaufformular (z. B. Rücktrittsrecht bei Veranstaltungen mit fixem Termin) */
  ticketKaufhinweis:        text('ticket_kaufhinweis'),

  /**
   * Ab diesem Belegbetrag muss ein Storno freigegeben werden (PIN eines
   * Berechtigten). 0 = aus — dann darf jeder mit Storno-Recht alles stornieren.
   */
  stornoFreigabeAbCent:     integer('storno_freigabe_ab_cent').notNull().default(0),
  /**
   * Rabatt-Freigabe: ab diesem Nachlass muss ein Berechtigter per PIN
   * freigeben — prozentual ODER absolut, was zuerst greift. 0 = aus.
   * Ohne sie wäre die Storno-Schwelle per 100-%-Rabatt umgehbar.
   */
  rabattFreigabeAbProzent:  integer('rabatt_freigabe_ab_prozent').notNull().default(0),
  rabattFreigabeAbCent:     integer('rabatt_freigabe_ab_cent').notNull().default(0),
  /**
   * Länge aller PINs dieses Betriebs: 4 oder 6 Ziffern. Nach einem Wechsel
   * gelten PINs der anderen Länge nicht mehr (users.pinLaenge) und müssen neu
   * vergeben werden — ein Teilbestand kurzer PINs bliebe sonst ratbar.
   */
  pinLaenge:                integer('pin_laenge').notNull().default(4),

  // Pro-Mandant-Stripe-Konto (Gast-Onlinezahlung). AES-256-GCM-verschlüsselt
  // (Muster crypto/master-key.ts). Leer → globale Env-Keys als Fallback.
  /** Stripe Secret Key (sk_…), verschlüsselt */
  stripeSecretKeyEnc:     text('stripe_secret_key_enc'),
  /** Stripe Webhook Signing Secret (whsec_…), verschlüsselt */
  stripeWebhookSecretEnc: text('stripe_webhook_secret_enc'),

  /** Drucker-Keep-Alive-Intervall in Sekunden (0 = aus) — hält Bondrucker aus dem Schlafmodus */
  druckerKeepAliveSekunden: integer('drucker_keep_alive_sekunden').notNull().default(60),

  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  uidIdx: uniqueIndex('mandanten_uid_idx').on(t.uid).where(sql`status = 'aktiv'`),
}))

// ---------------------------------------------------------------------------
// Geschäftstag: Tagesbeginn je Mandant, gültig ab einem Stichtag
// ---------------------------------------------------------------------------

/**
 * Ab `gueltigAb` (Wiener Kalendertag) beginnt der Geschäftstag des Mandanten um
 * `beginn` (HH:MM, Wiener Ortszeit). Für den Kalendertag D gilt der Eintrag mit
 * dem größten gueltigAb <= D; ohne Eintrag 00:00 — dann ist der Geschäftstag der
 * Kalendertag. Rechenkern: @kassa/shared (geschaeftstag.ts).
 */
export const mandantTagesbeginn = pgTable('mandant_tagesbeginn', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  gueltigAb: date('gueltig_ab', { mode: 'string' }).notNull(),
  beginn:    varchar('beginn', { length: 5 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantAbIdx: uniqueIndex('mandant_tagesbeginn_mandant_ab_idx').on(t.mandantId, t.gueltigAb),
}))

export type MandantTagesbeginn = typeof mandantTagesbeginn.$inferSelect

// ---------------------------------------------------------------------------
// Kassen (Cash Registers)
// ---------------------------------------------------------------------------

export const kassen = pgTable('kassen', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),

  /** Kassen-Identifikationsnummer (gemäß RKSV, eindeutig pro Mandant) */
  kassenId:    varchar('kassen_id', { length: 40 }).notNull(),
  bezeichnung: text('bezeichnung'),

  /** Status: aktiv | ausser_betrieb */
  status:    varchar('status', { length: 20 }).notNull().default('aktiv'),
  umgebung:  varchar('umgebung', { length: 20 }).notNull().default('produktion'),

  // SEE-Daten
  seeZertifikatDer:      text('see_zertifikat_der').notNull(),          // base64 DER
  /** AES-256-GCM verschlüsselter privater Schlüssel (siehe crypto/master-key.ts) */
  seePrivateKeyEnc:      text('see_private_key_enc').notNull(),
  seeZertifikatSn:       text('see_zertifikat_sn').notNull(),
  seeGueltigBis:         timestamp('see_gueltig_bis', { withTimezone: true }).notNull(),

  // RKSV-Laufzeitdaten
  umsatzzaehlerCent:     bigint('umsatzzaehler_cent', { mode: 'bigint' }).notNull().default(sql`0`),
  letzteBelegNummer:     integer('letzte_beleg_nummer').notNull().default(0),
  /** Kompletter maschinenlesbarer Code des letzten Belegs (Verkettungs-Basis, Detailspez) */
  letzterBelegCode:      text('letzter_beleg_code'),
  /** AES-256-GCM-verschlüsselter Umsatzzähler-Schlüssel (32 Byte; wird bei FON gemeldet) */
  aesSchluesselEnc:      text('aes_schluessel_enc'),

  // Signaturerstellungseinheit: 'software' (Dev, ZDA AT0) | 'atrust_hsm' (a.sign RK HSM) | 'atrust_chip' (Signaturkarte)
  seeTyp:                varchar('see_typ', { length: 20 }).notNull().default('software'),
  /** ZDA-Kennzeichen im QR-Prefix (_R1-<ZDA>_): AT0 Software, AT1 A-Trust, … */
  seeZdaId:              varchar('see_zda_id', { length: 10 }).notNull().default('AT0'),
  atrustBasisUrl:        text('atrust_basis_url'),
  atrustBenutzer:        text('atrust_benutzer'),
  /** AES-256-GCM-verschlüsseltes A-Trust-Passwort (Muster master-key.ts) */
  atrustPasswortEnc:     text('atrust_passwort_enc'),
  /** AES-256-GCM-verschlüsselte PIN der Signaturkarte (see_typ 'atrust_chip') */
  kartePinEnc:           text('karte_pin_enc'),
  /**
   * true = die Karte hat die PIN abgelehnt. Die Kassa signiert dann NICHT mehr von selbst (jeder weitere
   * Versuch kostet einen der wenigen Fehlversuche der Karte) — erst eine neu eingetragene PIN hebt das auf.
   */
  kartePinGesperrt:      boolean('karte_pin_gesperrt').notNull().default(false),
  /** Wortlaut der letzten PIN-Ablehnung (z. B. „noch 2 Versuche") */
  kartePinHinweis:       text('karte_pin_hinweis'),

  /** Gesetzt, solange die SEE ausgefallen ist (Belege tragen den Ausfallmarker, statt signiert zu sein). NULL = SEE in Betrieb. */
  seeAusgefallenSeit:    timestamp('see_ausgefallen_seit', { withTimezone: true }),

  /** Zeitpunkt der Außerbetriebnahme (Schlussbeleg erstellt, status='ausser_betrieb'). NULL = in Betrieb. */
  ausserBetriebAm:       timestamp('ausser_betrieb_am', { withTimezone: true }),
  /** Monat (JJJJ-MM), für den der automatische Monatsbeleg erledigt ist (monatsbeleg-auto.service.ts) */
  letzterMonatsbelegMonat: varchar('letzter_monatsbeleg_monat', { length: 7 }),

  // FinanzOnline-Status
  bei_fo_registriert:    boolean('bei_fo_registriert').notNull().default(false),
  fo_pruefwert:          text('fo_pruefwert'),
  registriert_am:        timestamp('registriert_am', { withTimezone: true }),

  // Bondrucker-Konfiguration (ESC/POS via TCP — z. B. Epson TM-T20, Star TSP100).
  // Die Inline-Felder sind der aufgelöste SNAPSHOT des gewählten Pool-Druckers
  // (druckerId): der Druckpfad liest weiterhin nur diese Felder. Auswahl/Bearbeiten
  // eines Pool-Druckers frischt den Snapshot auf. Siehe drucker-Tabelle unten.
  /** Gewählter Bondrucker aus der mandantenweiten Bibliothek (null = kein Drucker) */
  druckerId:             uuid('drucker_id'),
  druckerIp:             varchar('drucker_ip',   { length: 64 }),
  druckerPort:           integer('drucker_port').notNull().default(9100),
  druckerAktiv:          boolean('drucker_aktiv').notNull().default(false),
  /** Zeichen pro Zeile — 32 für 58mm-Papier, 42 oder 48 für 80mm */
  druckerBreite:         integer('drucker_breite_zeichen').notNull().default(42),
  /** TCP-Timeout in Sekunden (Standard: 5) */
  druckerTimeoutSek:     integer('drucker_timeout_sek').notNull().default(5),

  // Belegausgabe (Papier-Bon und/oder digitaler Beleg via QR)
  /** 'drucken' | 'digital' (QR → öffentliche Web-Ansicht) | 'beides' */
  belegModus:            varchar('beleg_modus', { length: 16 }).notNull().default('drucken'),
  /** Optionale öffentliche Basis-URL für den digitalen Beleg-QR (leer = Origin der Kassa-App) */
  belegBasisUrl:         varchar('beleg_basis_url', { length: 255 }),
  /** Basis-URL der Gast-Bestell-App für den Tisch-QR (leer = kein QR-Druck möglich) */
  gastBasisUrl:          varchar('gast_basis_url', { length: 300 }),
  /** Gast-Bestellung per Tisch-QR: aus | tab (ohne Zahlung → offener Tisch) | online (Zahlung per Stripe) — siehe GastModusEnum */
  gastModus:             varchar('gast_modus', { length: 10 }).notNull().default('aus'),

  // KDS-Konfiguration (Küchen-Display-System)
  /** Mapping Stations-Slug → IP-Adresse, z. B. { kueche: "192.168.192.210" } */
  kdsStationen:          jsonb('kds_stationen').notNull().default({}),
  kdsPort:               integer('kds_port').notNull().default(9100),
  kdsAktiv:              boolean('kds_aktiv').notNull().default(false),

  // POS-Konfiguration (Zahlungsarten + Darstellung)
  /** Erlaubte Zahlungsarten: ["bar", "karte", "sonstige"] — Subset davon pro Kasse */
  erlaubteZahlungsarten: jsonb('erlaubte_zahlungsarten').notNull().default(['bar', 'karte', 'sonstige']),
  /** Artikelbilder im Kassen-Raster anzeigen */
  artikelbilderAktiv:    boolean('artikel_bilder_aktiv').notNull().default(true),
  /** Artikel je Zeile im Kachel-Raster — gilt für Kasse, Kellner-App und Favoriten-Editor */
  artikelProZeile:       integer('artikel_pro_zeile').notNull().default(4),
  /** Startseite nach Login: tische | kasse | kasse_favoriten | dashboard */
  startseite:            varchar('startseite', { length: 20 }).notNull().default('tische'),
  /** Kellner-App: Betriebsart — tische | theke (Direktverkauf ohne Tische) */
  kellnerModus:          varchar('kellner_modus', { length: 20 }).notNull().default('tische'),
  /** Kellner-App: Tischauswahl beim Öffnen — manuell | liste | plan */
  kellnerTischwahl:      varchar('kellner_tischwahl', { length: 20 }).notNull().default('manuell'),
  /** Kellner-App: Favoriten als ersten Reiter in der Artikelwahl anzeigen */
  kellnerFavoritenAktiv: boolean('kellner_favoriten_aktiv').notNull().default(false),
  /** Artikelwahl (Kasse, Tisch, Kellner-App): zuerst die Favoriten zeigen */
  startFavoriten:        boolean('start_favoriten').notNull().default(true),
  /** Artikelwahl: Start-Warengruppe, wenn nicht die Favoriten (null = erste sichtbare) */
  startKategorieId:      uuid('start_kategorie_id').references((): AnyPgColumn => kategorien.id, { onDelete: 'set null' }),
  /** Direktverkauf: Optionen/Varianten abfragen (Warengruppe und Artikel können abweichen); Tisch-Bestellungen fragen immer */
  optionenAbfrage:       boolean('optionen_abfrage').notNull().default(true),

  // ZVT-Kartenterminal-Konfiguration (Hobex/Payroc & kompatible über Standard-ZVT-Protokoll)
  zvtIp:                 varchar('zvt_ip',   { length: 64 }),
  zvtPort:               integer('zvt_port').notNull().default(20007),
  /** Optionales Terminal-Passwort (manche Geräte verlangen es bei Authorization) */
  zvtPasswort:           varchar('zvt_passwort', { length: 16 }),
  zvtAktiv:              boolean('zvt_aktiv').notNull().default(false),

  /** Geheimnis für eingehende Lieferando/Mergeport-Webhooks (URL-Parameter secret=…) */
  webhookSecret:         text('webhook_secret').notNull().$defaultFn(() => randomUUID()),
  /** Öffentlichen Online-Buchungslink für Gäste freischalten */
  onlineBuchungAktiv:    boolean('online_buchung_aktiv').notNull().default(false),

  /** E-Mail-Adresse für automatische Tagesabschluss-Zusammenfassung (Feature 7) */
  abschlussEmail:        text('abschluss_email'),
  /** Automatischer Tagesabschluss: Uhrzeit 'HH:MM' Wiener Zeit (null = aus). Uhrzeiten vor 12:00 schließen den VORTAG ab (mit verschobenem Tagesbeginn: den davor beendeten Geschäftstag, siehe auto-abschluss.service.ts). */
  autoAbschlussUhrzeit:  text('auto_abschluss_uhrzeit'),
  /** Abschlusstag (YYYY-MM-DD), für den zuletzt automatisch abgeschlossen wurde — Idempotenz-Stempel des Auto-Abschluss-Crons */
  letzterAutoAbschlussTag: text('letzter_auto_abschluss_tag'),
  /** Self-Checkout via QR — Gäste können offene Rechnung einsehen und Zahlung anfordern */
  selfCheckoutAktiv:     boolean('self_checkout_aktiv').notNull().default(false),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kassenIdIdx: uniqueIndex('kassen_mandant_kassenid_idx').on(t.mandantId, t.kassenId),
}))

// ---------------------------------------------------------------------------
// Belege (Receipts) – UNVERÄNDERLICH (append-only)
// ---------------------------------------------------------------------------

export const belege = pgTable('belege', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:     uuid('kasse_id').notNull().references(() => kassen.id),

  /** Lückenlose laufende Nummer pro Kasse */
  belegNummer: integer('beleg_nummer').notNull(),
  belegDatum:  timestamp('beleg_datum', { withTimezone: true }).notNull(),
  belegTyp:    varchar('beleg_typ', { length: 30 }).notNull(),

  // Beträge pro Steuersatz (in Cent)
  betragNormalCent:      integer('betrag_normal_cent').notNull().default(0),
  betragErmaessigt1Cent: integer('betrag_ermaessigt1_cent').notNull().default(0),
  betragErmaessigt2Cent: integer('betrag_ermaessigt2_cent').notNull().default(0),
  /**
   * 4,9 % (ausgewählte Nahrungsmittel, seit 1.7.2026). Der QR-Code trägt ihn zusammen mit
   * `betragBesondersCent` in EINEM Feld (Betrag-Satz-Besonders (19 %, 4,9 %)); hier bleibt er
   * getrennt, damit Berichte, Tagesabschluss und Exporte beide Sätze unterscheiden.
   */
  betragErmaessigt3Cent: integer('betrag_ermaessigt3_cent').notNull().default(0),
  betragNullCent:        integer('betrag_null_cent').notNull().default(0),
  betragBesondersCent:   integer('betrag_besonders_cent').notNull().default(0),

  // Zahlungsaufteilung
  summeBarCent:      integer('summe_bar_cent').notNull().default(0),
  summeKarteCent:    integer('summe_karte_cent').notNull().default(0),
  summeSonstigeCent: integer('summe_sonstige_cent').notNull().default(0),

  // RKSV-Signaturfelder
  umsatzzaehlerVerschluesselt: text('umsatzzaehler_verschluesselt').notNull(),
  zertifikatSn:                text('zertifikat_sn').notNull(),
  sigVorbeleg:                 text('sig_vorbeleg').notNull(),
  signaturwert:                text('signaturwert').notNull(),
  maschinenlesbareCode:        text('maschinenlesbare_code').notNull(),

  /** Original-Positionen als JSON (für Storno und Reporting) */
  positionen: jsonb('positionen').notNull(),

  /** Verweis auf den Original-Beleg (nur bei Stornobeleg gesetzt) */
  verweisBelegId: uuid('verweis_beleg_id').references((): AnyPgColumn => belege.id),

  /** Kunde (optional) — FK auf kunden-Tabelle */
  kundeId: uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  /** Eingefrierter Kunden-Snapshot zum Zeitpunkt der Buchung */
  kundeSnapshot: jsonb('kunde_snapshot'),

  /**
   * Idempotenz-Schlüssel des Verkaufs (Header Idempotency-Key der Kassa, Migration 0084):
   * derselbe Verkauf ein zweites Mal (verlorene Antwort, Offline-Warteschlange) liefert den
   * schon gebuchten Beleg statt eines zweiten. Eindeutig je Kasse, NULL = ohne Schlüssel.
   */
  idempotenzSchluessel: uuid('idempotenz_schluessel'),
  /** SHA-256 des Verkaufs (ohne Freigabe-PIN): derselbe Schlüssel mit anderem Warenkorb → 422 */
  idempotenzHash:       varchar('idempotenz_hash', { length: 64 }),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  belegNrIdx:     uniqueIndex('belege_kasse_belegnr_idx').on(t.kasseId, t.belegNummer),
  idempotenzIdx:  uniqueIndex('belege_kasse_idempotenz_idx').on(t.kasseId, t.idempotenzSchluessel),
  datumIdx:       index('belege_datum_idx').on(t.belegDatum),
  verweisIdx:     index('belege_verweis_idx').on(t.verweisBelegId),
}))

// ---------------------------------------------------------------------------
// Kunden (CRM) — Kundenstammdaten pro Mandant
// ---------------------------------------------------------------------------

export const preislisten = pgTable('preislisten', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  name:      varchar('name', { length: 80 }).notNull(),
  aktiv:     boolean('aktiv').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nameIdx: uniqueIndex('preislisten_mandant_name_idx').on(t.mandantId, t.name),
}))

export const preislistenPreise = pgTable('preislisten_preise', {
  id:           uuid('id').primaryKey().defaultRandom(),
  preislisteId: uuid('preisliste_id').notNull().references(() => preislisten.id, { onDelete: 'cascade' }),
  artikelId:    uuid('artikel_id').notNull().references((): AnyPgColumn => artikel.id, { onDelete: 'cascade' }),
  /** Sonderpreis brutto in Cent */
  preisBruttoCent: integer('preis_brutto_cent').notNull(),
}, (t) => ({
  eindeutigIdx: uniqueIndex('preislisten_preise_eindeutig_idx').on(t.preislisteId, t.artikelId),
  artikelIdx:   index('preislisten_preise_artikel_idx').on(t.artikelId),
}))

export type PreislisteRow      = typeof preislisten.$inferSelect
export type PreislistenPreisRow = typeof preislistenPreise.$inferSelect

export const kunden = pgTable('kunden', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),

  /** Laufende Kundennummer pro Mandant (1, 2, 3, …) */
  nummer:    integer('nummer').notNull(),

  firma:    varchar('firma',    { length: 200 }),
  vorname:  varchar('vorname',  { length: 100 }),
  nachname: varchar('nachname', { length: 100 }),
  email:    varchar('email',    { length: 200 }),
  telefon:  varchar('telefon',  { length: 50  }),
  strasse:  varchar('strasse',  { length: 200 }),
  plz:      varchar('plz',      { length: 20  }),
  ort:      varchar('ort',      { length: 100 }),
  land:     varchar('land',     { length: 2   }).notNull().default('AT'),
  uid:      varchar('uid',      { length: 30  }),

  aktiv:       boolean('aktiv').notNull().default(true),
  /** Kreditkunde: darf "Auf Kredit" buchen */
  kreditAktiv: boolean('kredit_aktiv').notNull().default(false),
  /** Rechnungen gehen automatisch per E-Mail raus (braucht eine E-Mail-Adresse) */
  rechnungPerMail: boolean('rechnung_per_mail').notNull().default(false),
  /** Freitext-Notizen zum Kunden (intern, erscheint nicht auf Belegen) */
  notizen:     text('notizen'),
  /** Preisliste mit Sonderpreisen für diesen Kunden (manuell zugewiesen) */
  preislisteId: uuid('preisliste_id').references(() => preislisten.id, { onDelete: 'set null' }),
  /** Abweichendes Zahlungsziel in Tagen; null = Vorgabe des Betriebs */
  zahlungszielTage: integer('zahlungsziel_tage'),
  /** Fester Hinweis auf jeder Rechnung dieses Kunden (z. B. Übergang der Steuerschuld) */
  rechnungshinweis: varchar('rechnungshinweis', { length: 500 }),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx:  uniqueIndex('kunden_mandant_nummer_idx').on(t.mandantId, t.nummer),
  sucheIdx:   index('kunden_suche_idx').on(t.mandantId, t.aktiv),
}))

export type Kunde    = typeof kunden.$inferSelect
export type NewKunde = typeof kunden.$inferInsert

// ---------------------------------------------------------------------------
// Angebote — nicht RKSV-relevant, kein Lagerstand
// ---------------------------------------------------------------------------

export const angebote = pgTable('angebote', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id),

  /** Laufende Angebotsnummer pro Mandant */
  nummer:    integer('nummer').notNull(),

  datum:     timestamp('datum', { withTimezone: true }).notNull().defaultNow(),
  gueltigBis: varchar('gueltig_bis', { length: 10 }),   // YYYY-MM-DD
  status:    varchar('status', { length: 20 }).notNull().default('offen'),
  notiz:     text('notiz'),

  /** Positionen als JSON (aufgelöst: bezeichnung, menge, preis, mwstSatz) */
  positionen:       jsonb('positionen').notNull(),
  gesamtbetragCent: integer('gesamtbetrag_cent').notNull(),

  /** Kunde (optional) */
  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('angebote_mandant_nummer_idx').on(t.mandantId, t.nummer),
  statusIdx: index('angebote_status_idx').on(t.mandantId, t.status),
}))

export type Angebot    = typeof angebote.$inferSelect
export type NewAngebot = typeof angebote.$inferInsert

// ---------------------------------------------------------------------------
// Kundenaufträge — zwischen Angebot und Lieferschein, nicht RKSV-relevant
// (nicht zu verwechseln mit portal_auftraege: das sind Fernwartungs-Aufträge des Serviceportals)
// ---------------------------------------------------------------------------

export const kundenauftraege = pgTable('kundenauftraege', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id),
  angebotId: uuid('angebot_id').references(() => angebote.id),
  nummer:    integer('nummer').notNull(),
  datum:     timestamp('datum', { withTimezone: true }).notNull().defaultNow(),
  /** offen | teilgeliefert | geliefert (aus den Lieferscheinen) | abgeschlossen | storniert (von Hand) */
  status:    varchar('status', { length: 20 }).notNull().default('offen'),
  notiz:     text('notiz'),
  positionen:       jsonb('positionen').notNull(),
  gesamtbetragCent: integer('gesamtbetrag_cent').notNull(),
  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('kundenauftraege_mandant_nummer_idx').on(t.mandantId, t.nummer),
  statusIdx: index('kundenauftraege_status_idx').on(t.mandantId, t.status),
}))

// ---------------------------------------------------------------------------
// Lieferscheine — aus Angebot, Auftrag, Wartungsvertrag oder direkt; nicht RKSV-relevant
// ---------------------------------------------------------------------------

export const lieferscheine = pgTable('lieferscheine', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id),
  /** Herkunft: Angebot, Auftrag oder Wartungsvertrag; alles leer = direkter Lieferschein */
  angebotId: uuid('angebot_id').references(() => angebote.id),
  auftragId: uuid('auftrag_id').references(() => kundenauftraege.id),
  /** Ware wurde mit diesem Lieferschein vom Lager abgebucht (Storno bucht nur dann zurück) */
  lagerGebucht: boolean('lager_gebucht').notNull().default(false),
  wartungsvertragId: uuid('wartungsvertrag_id').references((): AnyPgColumn => wartungsvertraege.id),
  /** Abrechnungsmonat eines Wartungslieferscheins (YYYY-MM) */
  periode: varchar('periode', { length: 7 }),
  /** Nach einem Storno der Rechnung: nicht automatisch neu verrechnen, nur auf Anweisung */
  manuellVerrechnen: boolean('manuell_verrechnen').notNull().default(false),

  /** Laufende Lieferscheinnummer pro Mandant */
  nummer: integer('nummer').notNull(),

  datum:  timestamp('datum', { withTimezone: true }).notNull().defaultNow(),
  status: varchar('status', { length: 20 }).notNull().default('offen'),
  notiz:  text('notiz'),

  /** Positionen-Snapshot aus dem Angebot (bezeichnung, menge, preis, mwstSatz) */
  positionen: jsonb('positionen').notNull(),

  /** Kunde (optional, übernommen vom Angebot) */
  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('lieferscheine_mandant_nummer_idx').on(t.mandantId, t.nummer),
  kundeIdx:  index('lieferscheine_kunde_idx').on(t.mandantId, t.kundeId),
  statusIdx: index('lieferscheine_status_idx').on(t.mandantId, t.status),
  auftragIdx: index('lieferscheine_auftrag_idx').on(t.auftragId),
  // Pro Vertrag und Monat höchstens ein Wartungslieferschein → der Monatslauf ist wiederholbar
  periodeIdx: uniqueIndex('lieferscheine_vertrag_periode_idx').on(t.wartungsvertragId, t.periode)
    .where(sql`${t.wartungsvertragId} IS NOT NULL`),
}))

export type Lieferschein    = typeof lieferscheine.$inferSelect
export type NewLiferschein  = typeof lieferscheine.$inferInsert

// ---------------------------------------------------------------------------
// Wartungsverträge — wiederkehrende Leistungen je Kunde; zum Monatswechsel entsteht
// daraus ein Wartungslieferschein, später die Sammelrechnung. Nicht RKSV-relevant.
// ---------------------------------------------------------------------------

export const wartungsvertraege = pgTable('wartungsvertraege', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id),
  kundeId:   uuid('kunde_id').notNull().references(() => kunden.id),

  /** Laufende Vertragsnummer pro Mandant */
  nummer:      integer('nummer').notNull(),
  bezeichnung: varchar('bezeichnung', { length: 200 }).notNull(),

  /** Vertragsbeginn / -ende (YYYY-MM-DD); ende = null → unbefristet */
  beginn: varchar('beginn', { length: 10 }).notNull(),
  ende:   varchar('ende',   { length: 10 }),

  /** Sammelrechnung: monatlich | quartal | halbjahr | jahr */
  rechnungsIntervall: varchar('rechnungs_intervall', { length: 12 }).notNull().default('monatlich'),
  /** Häufigkeit: Anzahl Abrechnungen im Rechnungsintervall (monatlich × 12 = 1 Jahr); null = unbefristet */
  anzahlAbrechnungen: integer('anzahl_abrechnungen'),
  status:             varchar('status', { length: 12 }).notNull().default('aktiv'),
  notiz:              text('notiz'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('wartungsvertraege_mandant_nummer_idx').on(t.mandantId, t.nummer),
  kundeIdx:  index('wartungsvertraege_kunde_idx').on(t.mandantId, t.kundeId),
  statusIdx: index('wartungsvertraege_status_idx').on(t.status),
}))

export const wartungsvertragPositionen = pgTable('wartungsvertrag_positionen', {
  id:         uuid('id').primaryKey().defaultRandom(),
  vertragId:  uuid('vertrag_id').notNull().references(() => wartungsvertraege.id, { onDelete: 'cascade' }),
  reihenfolge: integer('reihenfolge').notNull().default(0),

  artikelId:          uuid('artikel_id'),
  bezeichnung:        varchar('bezeichnung', { length: 200 }).notNull(),
  menge:              integer('menge').notNull().default(1),
  einzelpreisBruttoCent: integer('einzelpreis_brutto_cent').notNull(),
  /** Gesetzt = Position rechnet netto */
  einzelpreisNettoCent:  integer('einzelpreis_netto_cent'),
  rabattProzent:      doublePrecision('rabatt_prozent'),
  einheit:            varchar('einheit', { length: 20 }),
  zusatz:             varchar('zusatz', { length: 500 }),
  mwstSatz:           varchar('mwst_satz', { length: 20 }).notNull(),

  /** Abweichendes Intervall je Position (z. B. Zertifikat jährlich); null = wie das Rechnungsintervall des Vertrags */
  intervall:  varchar('intervall', { length: 12 }),
  /** Fälligkeitsmonat 1–12; null = Monat des Vertragsbeginns */
  ankerMonat: integer('anker_monat'),
}, (t) => ({
  vertragIdx: index('wartungsvertrag_positionen_vertrag_idx').on(t.vertragId),
}))

export type Wartungsvertrag    = typeof wartungsvertraege.$inferSelect
export type WartungsvertragPos = typeof wartungsvertragPositionen.$inferSelect

// ---------------------------------------------------------------------------
// Sammelrechnungen — fasst mehrere Lieferscheine zu einer Rechnung zusammen
// ---------------------------------------------------------------------------

export const sammelrechnungen = pgTable('sammelrechnungen', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),

  /** Laufende Sammelrechnungsnummer pro Mandant */
  nummer: integer('nummer').notNull(),

  /** Rechnungsdatum; kann vom Tag der Erstellung (created_at) abweichen */
  datum: timestamp('datum', { withTimezone: true }).notNull().defaultNow(),
  /** Nachträgliche Änderungen des Datums ([{ am, von, alt, neu }]) */
  datumAenderungen: jsonb('datum_aenderungen').notNull().default([]),

  /** IDs der enthaltenen Lieferscheine (als JSON-Array) */
  lieferscheinIds: jsonb('lieferschein_ids').notNull(),
  /** Inhalt einer stornierten Rechnung, abgelegt vor der ersten Korrektur ihrer Lieferscheine; null = unverändert */
  lieferscheineSnapshot: jsonb('lieferscheine_snapshot'),

  gesamtbetragCent: integer('gesamtbetrag_cent').notNull(),

  /** Kundebezug (vom ersten LS übernommen — alle müssen demselben Kunden gehören) */
  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),

  /** Entstanden aus einem Wartungsvertrag */
  wartungsvertragId: uuid('wartungsvertrag_id').references((): AnyPgColumn => wartungsvertraege.id, { onDelete: 'set null' }),
  /** Ziel des automatischen Mailversands (gesetzt = Versand vorgesehen); email_versandt_am = zugestellt */
  emailEmpfaenger:  varchar('email_empfaenger', { length: 200 }),
  emailVersandtAm:  timestamp('email_versandt_am', { withTimezone: true }),
  emailFehler:      text('email_fehler'),
  /** Ausdruck für die Buchhaltung erledigt (Sammelliste) */
  buchhaltungGedrucktAm: timestamp('buchhaltung_gedruckt_am', { withTimezone: true }),
  /** Freigabe durch den Betreiber: erst danach werden Wartungsrechnungen versendet/gedruckt (null = wartet) */
  freigegebenAm: timestamp('freigegeben_am', { withTimezone: true }),
  /** Storniert: die Rechnung bleibt (Nummer lückenlos), ihre Lieferscheine sind wieder offen */
  storniertAm: timestamp('storniert_am', { withTimezone: true }),
  stornoGrund: text('storno_grund'),
  /** Nummer der Stornorechnung (eigene Reihe je Betrieb) + Mailversand an den Kunden */
  stornoNummer:           integer('storno_nummer'),
  stornoEmailVersandtAm:  timestamp('storno_email_versandt_am', { withTimezone: true }),
  stornoEmailFehler:      text('storno_email_fehler'),
  /** Beim Erstellen eingefroren (Nachdruck bleibt gleich); null = ältere Rechnung, es gilt die Vorgabe des Betriebs */
  zahlungszielTage: integer('zahlungsziel_tage'),
  rechnungshinweis: varchar('rechnungshinweis', { length: 500 }),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('sammelrechnungen_mandant_nummer_idx').on(t.mandantId, t.nummer),
  kundeIdx:  index('sammelrechnungen_kunde_idx').on(t.mandantId, t.kundeId),
  versandIdx: index('sammelrechnungen_versand_idx').on(t.mandantId, t.emailVersandtAm, t.buchhaltungGedrucktAm),
}))

export type Sammelrechnung    = typeof sammelrechnungen.$inferSelect
export type NewSammelrechnung = typeof sammelrechnungen.$inferInsert

// ---------------------------------------------------------------------------
// Gutscheine — Ausgabe und Einlösung
// ---------------------------------------------------------------------------

export const gutscheine = pgTable('gutscheine', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),

  /** Eindeutiger Code pro Mandant (z. B. "GS-A3B7-X2Y9") */
  code:   varchar('code', { length: 20 }).notNull(),
  nummer: integer('nummer').notNull(),
  datum:  timestamp('datum', { withTimezone: true }).notNull().defaultNow(),

  /** aktiv | teileingeloest | eingeloest | storniert */
  status: varchar('status', { length: 20 }).notNull().default('aktiv'),

  betragCent:  integer('betrag_cent').notNull(),
  bezahltCent: integer('bezahlt_cent').notNull().default(0),

  /** Optionales Ablaufdatum (YYYY-MM-DD) */
  gueltigBis: varchar('gueltig_bis', { length: 10 }),

  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),

  notiz:     text('notiz'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  codeIdx:   uniqueIndex('gutscheine_mandant_code_idx').on(t.mandantId, t.code),
  nummerIdx: uniqueIndex('gutscheine_mandant_nummer_idx').on(t.mandantId, t.nummer),
  statusIdx: index('gutscheine_status_idx').on(t.mandantId, t.status),
}))

export type Gutschein    = typeof gutscheine.$inferSelect
export type NewGutschein = typeof gutscheine.$inferInsert

// ---------------------------------------------------------------------------
// Gutschein-Buchungen — lückenlose Transaktionshistorie pro Gutschein
// ---------------------------------------------------------------------------

export const gutscheinBuchungen = pgTable('gutschein_buchungen', {
  id:          uuid('id').primaryKey().defaultRandom(),
  gutscheinId: uuid('gutschein_id').notNull().references(() => gutscheine.id, { onDelete: 'cascade' }),
  mandantId:   uuid('mandant_id').notNull(),

  /** ausstellung | einloesung | restgutschein | storno */
  typ: varchar('typ', { length: 20 }).notNull(),

  /** Positiv = Guthaben (Ausstellung), negativ = Verbrauch (Einlösung, Storno) */
  betragCent:   integer('betrag_cent').notNull(),
  /** Restwert des Gutscheins nach dieser Buchung */
  restCentNach: integer('rest_cent_nach').notNull(),

  /** Optionaler Beleg-Bezug (Einlösung am Kassatisch) */
  belegId: uuid('beleg_id').references(() => belege.id, { onDelete: 'set null' }),

  /** Bei typ = 'restgutschein': ID des neu erstellten Gutscheins */
  verknuepfterGutscheinId: uuid('verknuepfter_gutschein_id'),

  notiz:     text('notiz'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  gutscheinIdx: index('gutschein_buchungen_gutschein_idx').on(t.gutscheinId),
  mandantIdx:   index('gutschein_buchungen_mandant_idx').on(t.mandantId),
}))

export type GutscheinBuchung    = typeof gutscheinBuchungen.$inferSelect
export type NewGutscheinBuchung = typeof gutscheinBuchungen.$inferInsert

// ---------------------------------------------------------------------------
// Offene Posten — Kreditverkäufe, die später bezahlt werden
// ---------------------------------------------------------------------------

export const offenePosten = pgTable('offene_posten', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),

  /** Laufende Nummer pro Mandant */
  nummer: integer('nummer').notNull(),

  datum:  timestamp('datum', { withTimezone: true }).notNull().defaultNow(),
  /** offen | teilbezahlt | bezahlt */
  status: varchar('status', { length: 20 }).notNull().default('offen'),

  /** Kunden-FK + Snapshot */
  kundeId:       uuid('kunde_id').references(() => kunden.id, { onDelete: 'set null' }),
  kundeSnapshot: jsonb('kunde_snapshot'),

  /** Optionaler Verweis auf den auslösenden Beleg */
  belegId: uuid('beleg_id').references(() => belege.id, { onDelete: 'set null' }),
  /** Entstanden aus dieser Sammelrechnung (entfällt mit ihrem Storno) */
  sammelrechnungId: uuid('sammelrechnung_id').references((): AnyPgColumn => sammelrechnungen.id, { onDelete: 'set null' }),

  /** Ursprungsbetrag in Cent */
  betragCent:  integer('betrag_cent').notNull(),
  /** Bereits bezahlter Betrag in Cent */
  bezahltCent: integer('bezahlt_cent').notNull().default(0),
  /** Einzelne Zahlungen mit Tag des Eingangs ([{ datum, betragCent }]); ältere Zahlungen stehen nur in bezahlt_cent */
  zahlungen:   jsonb('zahlungen').notNull().default([]),
  /** Verschickte Mahnungen ([{ datum, stufe }]) */
  mahnungen:   jsonb('mahnungen').notNull().default([]),

  notiz: text('notiz'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx: uniqueIndex('offene_posten_mandant_nummer_idx').on(t.mandantId, t.nummer),
  kundeIdx:  index('offene_posten_kunde_idx').on(t.mandantId, t.kundeId),
  statusIdx: index('offene_posten_status_idx').on(t.mandantId, t.status),
}))

export type OffenerPosten    = typeof offenePosten.$inferSelect
export type NewOffenerPosten = typeof offenePosten.$inferInsert

// ---------------------------------------------------------------------------
// Benutzer (Auth) — pro Mandant
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  email:          varchar('email', { length: 200 }).notNull(),
  passwordHash:   text('password_hash').notNull(),
  /** bcrypt-Hash des PINs — null = kein PIN gesetzt */
  pinHash:        text('pin_hash'),
  /**
   * Ziffernzahl des gesetzten PINs (4 oder 6; aus dem Hash nicht ablesbar).
   * Weicht sie von mandanten.pinLaenge ab, zählt der PIN nicht mehr.
   */
  pinLaenge:      integer('pin_laenge').notNull().default(4),
  name:           text('name').notNull(),
  /** admin | kellner */
  rolle:          varchar('rolle', { length: 20 }).notNull().default('kellner'),
  /** Fein-granulare Berechtigungen als JSON-Array (z. B. ["tische","kasse"]) */
  berechtigungen: jsonb('berechtigungen').notNull(),
  aktiv:          boolean('aktiv').notNull().default(true),
  /**
   * Betreiber der Installation (wer den Kassen-PC betreibt, nicht ein Mandant unter vielen):
   * darf als Einziger die Datenbank sichern/herunterladen (alle Mandanten!), die Kassa
   * aktualisieren, die Systemwerte sehen und weitere Mandanten anlegen.
   *
   * NUR gesetzt durch die Migration (Admins des ältesten Mandanten), die Ersteinrichtung
   * (erster Benutzer überhaupt) und per SQL — keine API schreibt sie, und der Mandanten-
   * Import verwirft sie (services/mandant-transfer.service.ts), sonst könnte sich jeder
   * Admin mit einer präparierten Übergabedatei selbst zum Betreiber machen.
   */
  istBetreiber:   boolean('ist_betreiber').notNull().default(false),
  /**
   * Das Passwort hat ein Admin vergeben bzw. die Kassa erzeugt (Erstpasswort): Bei der nächsten Anmeldung mit
   * E-Mail und Passwort muss der Benutzer ein eigenes setzen, vorher geht nichts anderes (auth/plugin.ts).
   */
  passwortAendernPflicht: boolean('passwort_aendern_pflicht').notNull().default(false),
  /** Letzte Passwort-Änderung — Anmeldungen von davor gelten nicht mehr (auth/sitzungs-grenze.ts) */
  passwortGeaendertAm:    timestamp('passwort_geaendert_am', { withTimezone: true }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // E-Mail ist je Betrieb eindeutig — dieselbe Adresse darf in mehreren Mandanten vorkommen
  emailIdx:  uniqueIndex('users_mandant_email_idx').on(t.mandantId, t.email),
  emailSucheIdx: index('users_email_suche_idx').on(t.email),
}))

/**
 * Einmal-Links aus „Passwort vergessen" (Migration 0092). Gespeichert wird nur der SHA-256 des Schlüssels — wer die
 * Datenbank liest, kann damit kein Passwort setzen. Kurz gültig, einmal verwendbar; ein neuer Link ersetzt die alten.
 */
export const passwortLinks = pgTable('passwort_links', {
  id:             uuid('id').primaryKey().defaultRandom(),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  schluesselHash: varchar('schluessel_hash', { length: 64 }).notNull(),
  erstelltAt:     timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  gueltigBis:     timestamp('gueltig_bis', { withTimezone: true }).notNull(),
  verwendetAt:    timestamp('verwendet_at', { withTimezone: true }),
}, (t) => ({
  schluesselIdx: uniqueIndex('passwort_links_schluessel_idx').on(t.schluesselHash),
  userIdx:       index('passwort_links_user_idx').on(t.userId),
}))

export type User    = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

// ---------------------------------------------------------------------------
// User ↔ Kassen (Zuordnung welche Kellner an welchen Kassen arbeiten)
// ---------------------------------------------------------------------------

export const userKassen = pgTable('user_kassen', {
  userId:  uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kasseId: uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
}, (t) => ({
  pk: primaryKey({ columns: [t.userId, t.kasseId] }),
}))

// ---------------------------------------------------------------------------
// Bondrucker-Bibliothek — mandantenweiter Pool von Rechnungs-/Bondruckern.
// Jede Kasse wählt daraus ihren Drucker (kassen.druckerId); die kassen.drucker*-
// Inline-Felder sind der aufgelöste Snapshot (Druckpfad bleibt unverändert).
// ---------------------------------------------------------------------------

export const drucker = pgTable('drucker', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  name:        text('name').notNull(),
  ip:          varchar('ip', { length: 64 }).notNull(),
  port:        integer('port').notNull().default(9100),
  /** Zeichen pro Zeile — 32 für 58mm, 42/48 für 80mm */
  breiteZeichen: integer('breite_zeichen').notNull().default(42),
  /** TCP-Timeout in Sekunden */
  timeoutSek:  integer('timeout_sek').notNull().default(5),
  aktiv:       boolean('aktiv').notNull().default(true),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('drucker_mandant_idx').on(t.mandantId),
}))

// ---------------------------------------------------------------------------
// Bonierdrucker — ESC/POS-Drucker für Bonierzettel (mandantenweit)
// ---------------------------------------------------------------------------

export const bonierdrucker = pgTable('bonierdrucker', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  name:        text('name').notNull(),
  ip:          varchar('ip', { length: 64 }).notNull(),
  port:        integer('port').notNull().default(9100),
  /** Zweitdrucker (Spalte heißt aus Altgründen ist_backup): empfängt automatisch eine Kopie jedes Bonierbons — springt NICHT bei Ausfall ein */
  istBackup:   boolean('ist_backup').notNull().default(false),
  /** Backup-Drucker: springt ein, wenn dieser Drucker nicht erreichbar ist (Spalte fallback_id) */
  fallbackId:  uuid('fallback_id').references((): AnyPgColumn => bonierdrucker.id, { onDelete: 'set null' }),
  aktiv:       boolean('aktiv').notNull().default(true),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('bonierdrucker_mandant_idx').on(t.mandantId),
}))

// ---------------------------------------------------------------------------
// Artikel-Kategorien — optionale Gruppierung für POS-Ansicht
// ---------------------------------------------------------------------------

export const kategorien = pgTable('kategorien', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id),
  name:            text('name').notNull(),
  /** Farbschlüssel für Tab-Darstellung (grau | rot | orange | ...) */
  farbe:           varchar('farbe', { length: 20 }).notNull().default('grau'),
  reihenfolge:     integer('reihenfolge').notNull().default(0),
  aktiv:           boolean('aktiv').notNull().default(true),
  /** Übergeordnete Warengruppe (Untergruppen-Baum); null = Hauptgruppe/Reiter */
  parentId:        uuid('parent_id').references((): AnyPgColumn => kategorien.id, { onDelete: 'set null' }),
  /** Standard-Bonierdrucker für alle Artikel dieser Kategorie */
  bonierdruckerId: uuid('bonierdrucker_id').references(() => bonierdrucker.id, { onDelete: 'set null' }),
  /** KDS-Stations-Vorgabe für alle Artikel dieser Kategorie (artikel.station geht vor) */
  station:         varchar('station', { length: 20 }),
  /** SB-Terminal: Artikel dieser Warengruppe am Bestellterminal anzeigen */
  terminalSichtbar: boolean('terminal_sichtbar').notNull().default(false),
  /** Optionen-Abfrage im Direktverkauf: NULL = wie die Kasse, true = immer fragen, false = nie fragen (Artikel geht vor) */
  optionenAbfrage: boolean('optionen_abfrage'),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('kategorien_mandant_idx').on(t.mandantId),
  parentIdx:  index('kategorien_parent_idx').on(t.parentId),
}))

// ---------------------------------------------------------------------------
// Artikel (Produkte) – für späteren Bestellprozess
// ---------------------------------------------------------------------------

export const artikel = pgTable('artikel', {
  id:                  uuid('id').primaryKey().defaultRandom(),
  mandantId:           uuid('mandant_id').notNull().references(() => mandanten.id),
  bezeichnung:         text('bezeichnung').notNull(),
  preisBruttoCent:     integer('preis_brutto_cent').notNull(),
  mwstSatz:            varchar('mwst_satz', { length: 20 }).notNull(),
  artikelnummer:       varchar('artikelnummer', { length: 40 }),
  /** Allergen-Buchstaben, kommagetrennt und sortiert ("A,C,G"); null = keine Angabe */
  allergene:           varchar('allergene', { length: 40 }),
  /** KDS-Station für Bonierbon-Routing (null = nicht bonieren, z.B. Pfand) */
  station:             varchar('station', { length: 20 }),
  /** Eigene Kachel-Farbe; null = Farbe der Warengruppe (Muster wie station) */
  farbe:               varchar('farbe', { length: 20 }),
  /** Optionale Kategorie-Zuordnung für Tab-Gruppierung in der POS-Ansicht */
  kategorieId:         uuid('kategorie_id').references(() => kategorien.id),
  /** Slot (1..n) im Kassen-Raster der Warengruppe; Lücken = leere Felder; null = nach reihenfolge anhängen */
  rasterPosition:      integer('raster_position'),
  aktiv:               boolean('aktiv').notNull().default(true),
  /** Countdown-Artikel: Lagerstand wird bei jeder Buchung automatisch reduziert */
  lagerstandAktiv:     boolean('lagerstand_aktiv').notNull().default(false),
  /** Aktueller Lagerstand (null wenn lagerstandAktiv=false) */
  lagerstandMenge:     integer('lagerstand_menge'),
  /** Mindestbestand – Alarm wenn lagerstandMenge ≤ mindestbestand */
  mindestbestand:      integer('mindestbestand'),
  /** Storno bucht zurück ins Lager? null = automatisch (ohne Rezeptur ja, mit Rezeptur nein) — storno-lager.service */
  stornoLagerRueck:    boolean('storno_lager_rueck'),
  /** Seriennummern-Verwaltung: Bestand = Anzahl freier Seriennummern im Pool */
  seriennummernAktiv:  boolean('seriennummern_aktiv').notNull().default(false),
  /** SB-Terminal-Sichtbarkeit: NULL = erbt von der Kategorie, true/false = Override */
  terminalSichtbar:    boolean('terminal_sichtbar'),
  /** Optionen-Abfrage im Direktverkauf: NULL = wie die Warengruppe, true = immer fragen, false = nie fragen */
  optionenAbfrage:     boolean('optionen_abfrage'),
  /** Erscheint im Favoriten-Tab der POS-Ansicht */
  istFavorit:          boolean('ist_favorit').notNull().default(false),
  /** Sortierung innerhalb der Kategorie (global, für alle Kassen gleich) */
  reihenfolge:         integer('reihenfolge').notNull().default(0),
  /** Sortierung im Favoriten-Tab (global) */
  favoritenReihenfolge: integer('favoriten_reihenfolge').notNull().default(0),
  /** Override: Bonierdrucker für diesen Artikel (überschreibt Kategorie-Einstellung) */
  bonierdruckerId:     uuid('bonierdrucker_id').references(() => bonierdrucker.id, { onDelete: 'set null' }),
  /** Bonierbon auch beim direkten „Bon erstellen" drucken (sonst nur bei Tischbuchung) */
  bonierBeiDirektverkauf: boolean('bonier_bei_direktverkauf').notNull().default(false),
  /** Rohstoff/Bestandteil: nur Lager, nicht direkt verkäuflich (aus der Bonieroberfläche ausgeblendet) */
  istBestandteil:      boolean('ist_bestandteil').notNull().default(false),
  /** Lieferant für Bestellliste und Einkauf */
  lieferantId:         uuid('lieferant_id').references((): AnyPgColumn => lieferanten.id, { onDelete: 'set null' }),
  /** EAN/GTIN als Artikelkennzeichnung (EAN-8/UPC-A/EAN-13/GTIN-14 mit Prüfziffer; eindeutig je Mandant) */
  ean:                 varchar('ean', { length: 20 }),
  /** Einkaufspreis netto in Cent (letzter bekannter Preis beim Lieferanten) */
  einkaufspreisCent:   integer('einkaufspreis_cent'),
  /** Artikelnummer beim Lieferanten (für Bestellungen) */
  lieferantenArtikelnummer: varchar('lieferanten_artikelnummer', { length: 60 }),
  hersteller:          varchar('hersteller', { length: 100 }),
  herstellerArtikelnummer: varchar('hersteller_artikelnummer', { length: 60 }),
  /** Artikelbild als Data-URL (max. 200×200 px JPEG, client-seitig komprimiert) */
  bild:                text('bild'),
  createdAt:           timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:           timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantNummerIdx: uniqueIndex('artikel_mandant_nummer_idx').on(t.mandantId, t.artikelnummer),
  kategorieIdx:     index('artikel_kategorie_idx').on(t.kategorieId),
  /** EAN eindeutig je Mandant über den GTIN-14-Schlüssel (Migration 0085) */
  eanIdx:           uniqueIndex('artikel_mandant_ean_idx')
    .on(t.mandantId, sql`lpad(${t.ean}, greatest(length(${t.ean}), 14), '0')`)
    .where(sql`${t.ean} IS NOT NULL`),
}))

// ---------------------------------------------------------------------------
// Sprachbestellung (optionales Modul): Synonyme je Artikel
//
// Umgangsnamen, die Kellner sagen („Seidl", „Krügerl"). `text` ist die Schreibweise für die Anzeige,
// `text_norm` die normalisierte (Kleinbuchstaben, ohne Umlaute/Satzzeichen) für Eindeutigkeit und Abgleich.
// Eigene Tabelle statt Spalte auf `artikel`: Mandanten ohne Modul zahlen dafür nichts (leere Tabelle).
// ---------------------------------------------------------------------------

export const artikelSynonyme = pgTable('artikel_synonyme', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  artikelId: uuid('artikel_id').notNull().references((): AnyPgColumn => artikel.id, { onDelete: 'cascade' }),
  text:      varchar('text', { length: 80 }).notNull(),
  textNorm:  varchar('text_norm', { length: 80 }).notNull(),
  /** Reihenfolge der Eingabe (0-basiert) — bleibt in der Anzeige erhalten */
  position:  integer('position').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  eindeutigIdx: uniqueIndex('artikel_synonyme_artikel_text_idx').on(t.artikelId, t.textNorm),
  mandantIdx:   index('artikel_synonyme_mandant_idx').on(t.mandantId),
}))

// ---------------------------------------------------------------------------
// Artikel-Stückliste / Rezept — ein Verkaufsartikel besteht aus Bestandteilen
// (Rohstoff-Artikeln) mit Menge. Beim Verkauf/Bonieren wird der Lagerstand der
// Bestandteile abgebucht; erreicht ein Bestandteil 0, gilt der Verkaufsartikel
// als ausverkauft (abgeleitete Verfügbarkeit).
// ---------------------------------------------------------------------------

export const artikelBestandteile = pgTable('artikel_bestandteile', {
  id:                  uuid('id').primaryKey().defaultRandom(),
  mandantId:           uuid('mandant_id').notNull().references(() => mandanten.id),
  /** Der zusammengesetzte Verkaufsartikel */
  verkaufsartikelId:   uuid('verkaufsartikel_id').notNull().references((): AnyPgColumn => artikel.id, { onDelete: 'cascade' }),
  /** Der Bestandteil/Rohstoff (ebenfalls ein Artikel, mit eigenem Lagerstand) */
  bestandteilArtikelId: uuid('bestandteil_artikel_id').notNull().references((): AnyPgColumn => artikel.id, { onDelete: 'cascade' }),
  /** Menge des Bestandteils je 1× Verkaufsartikel */
  menge:               integer('menge').notNull(),
}, (t) => ({
  uniq:            uniqueIndex('artikel_bestandteil_uniq_idx').on(t.verkaufsartikelId, t.bestandteilArtikelId),
  verkaufsIdx:     index('artikel_bestandteil_verkaufs_idx').on(t.verkaufsartikelId),
  bestandteilIdx:  index('artikel_bestandteil_bestandteil_idx').on(t.bestandteilArtikelId),
}))

// ---------------------------------------------------------------------------
// Kasse ↔ Kategorien-Sichtbarkeit — welche Warengruppen im POS erscheinen
// ---------------------------------------------------------------------------

export const kassekategorieSichtbarkeit = pgTable('kasse_kategorie_sichtbarkeit', {
  kasseId:    uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  kategorieId: uuid('kategorie_id').notNull().references(() => kategorien.id, { onDelete: 'cascade' }),
}, (t) => ({
  pk:       primaryKey({ columns: [t.kasseId, t.kategorieId] }),
  kasseIdx: index('kks_kasse_idx').on(t.kasseId),
}))

/**
 * Favoriten je Kasse mit fester Reihenfolge. artikelId NULL = Platzhalter
 * (graue, gesperrte Kachel zum Auffüllen des Rasters). Existiert für eine
 * Kasse KEIN Eintrag, gelten (abwärtskompatibel) die globalen istFavorit-
 * Artikel in favoritenReihenfolge.
 */
export const kasseFavoriten = pgTable('kasse_favoriten', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  position:  integer('position').notNull(),
  /** NULL = Platzhalter */
  artikelId: uuid('artikel_id').references(() => artikel.id, { onDelete: 'cascade' }),
}, (t) => ({
  kasseIdx: index('kasse_favoriten_kasse_idx').on(t.kasseId),
}))

/**
 * Artikel-Anordnung je Kasse + Warengruppe (eigenes Kachel-Raster, z. B. für 4 statt 3 Spalten).
 *
 * Existiert für (kasse_id, kategorie_id) mindestens eine Zeile, gilt diese Anordnung:
 * `position` = 1-basierter Slot im Raster der Warengruppe NACH den Untergruppen-Kacheln,
 * fehlende Slotnummern sind leere Felder, `ausgeblendet` = der Artikel erscheint an dieser Kasse
 * in dieser Warengruppe nicht (position dann NULL), Artikel OHNE Zeile werden hinten angehängt.
 * Keine Zeile = Standard-Layout (artikel.raster_position). Zeilen zu Artikeln, die inzwischen in einer
 * anderen Warengruppe liegen, gelten nicht (Lesepfad filtert auf artikel.kategorie_id).
 *
 * Tabellen-CHECK (nur in der Migration): ausgeblendet ⇔ position IS NULL, sonst position >= 1.
 */
export const kasseArtikelLayout = pgTable('kasse_artikel_layout', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:      uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  kategorieId:  uuid('kategorie_id').notNull().references(() => kategorien.id, { onDelete: 'cascade' }),
  artikelId:    uuid('artikel_id').notNull().references(() => artikel.id, { onDelete: 'cascade' }),
  /** NULL nur zusammen mit ausgeblendet */
  position:     integer('position'),
  ausgeblendet: boolean('ausgeblendet').notNull().default(false),
}, (t) => ({
  artikelIdx:   uniqueIndex('kasse_artikel_layout_artikel_idx').on(t.kasseId, t.kategorieId, t.artikelId),
  positionIdx:  uniqueIndex('kasse_artikel_layout_position_idx').on(t.kasseId, t.kategorieId, t.position).where(sql`${t.position} IS NOT NULL`),
  kategorieIdx: index('kasse_artikel_layout_kategorie_idx').on(t.kategorieId),
  artikelFkIdx: index('kasse_artikel_layout_artikel_fk_idx').on(t.artikelId),
}))

/**
 * Bonierdrucker-Sichtbarkeit pro Kasse. Bonierdrucker sind mandantweite Geräte;
 * dieser Join wählt, welche für eine bestimmte Kasse aktiv sind. Existiert für
 * eine Kasse KEIN Eintrag, gelten (abwärtskompatibel) alle Bonierdrucker.
 */
export const kasseBonierdruckerSichtbarkeit = pgTable('kasse_bonierdrucker_sichtbarkeit', {
  kasseId:        uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  bonierdruckerId: uuid('bonierdrucker_id').notNull().references(() => bonierdrucker.id, { onDelete: 'cascade' }),
}, (t) => ({
  pk:       primaryKey({ columns: [t.kasseId, t.bonierdruckerId] }),
  kasseIdx: index('kbs_kasse_idx').on(t.kasseId),
}))

/**
 * Kassen-Ausnahmen beim Bon-Routing: an DIESER Kasse druckt eine Warengruppe bzw. ein Artikel auf einem
 * anderen Bonierdrucker / geht an eine andere KDS-Station als die allgemeine Vorgabe
 * (kategorien.bonierdrucker_id/station, artikel.bonierdrucker_id/station).
 *
 * Rangfolge (das Genauere gewinnt): Artikel an der Kasse → Artikel allgemein → Warengruppe an der Kasse →
 * Warengruppe allgemein. Keine Zeile = die allgemeine Vorgabe gilt (abwärtskompatibel).
 * kein_drucker / keine_station = ausdrücklich kein Drucker / keine Station an dieser Kasse (auch wenn die
 * Vorgabe einen hat). Beides leer = keine Angabe für diesen Wert.
 *
 * Tabellen-CHECKs (nur in der Migration): genau eines von kategorie_id/artikel_id; kein_drucker schließt
 * bonierdrucker_id aus, keine_station schließt station aus.
 */
export const kasseRouting = pgTable('kasse_routing', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:         uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  kategorieId:     uuid('kategorie_id').references(() => kategorien.id, { onDelete: 'cascade' }),
  artikelId:       uuid('artikel_id').references(() => artikel.id, { onDelete: 'cascade' }),
  bonierdruckerId: uuid('bonierdrucker_id').references(() => bonierdrucker.id, { onDelete: 'set null' }),
  keinDrucker:     boolean('kein_drucker').notNull().default(false),
  station:         varchar('station', { length: 20 }),
  keineStation:    boolean('keine_station').notNull().default(false),
}, (t) => ({
  kategorieIdx:   uniqueIndex('kasse_routing_kategorie_idx').on(t.kasseId, t.kategorieId).where(sql`${t.kategorieId} IS NOT NULL`),
  artikelIdx:     uniqueIndex('kasse_routing_artikel_idx').on(t.kasseId, t.artikelId).where(sql`${t.artikelId} IS NOT NULL`),
  kategorieFkIdx: index('kasse_routing_kategorie_fk_idx').on(t.kategorieId),
  artikelFkIdx:   index('kasse_routing_artikel_fk_idx').on(t.artikelId),
  druckerFkIdx:   index('kasse_routing_drucker_fk_idx').on(t.bonierdruckerId),
}))

// ---------------------------------------------------------------------------
// Tisch-Tabs — offene Tische mit akkumulierten Positionen
// ---------------------------------------------------------------------------

export const tischTabs = pgTable('tisch_tabs', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:      uuid('kasse_id').notNull().references(() => kassen.id),
  tischNummer:  varchar('tisch_nummer', { length: 40 }).notNull(),
  kellner:      varchar('kellner', { length: 100 }).notNull().default('Service'),
  /** Akkumulierte Positionen als JSON-Array [{artikelId, bezeichnung, preisBruttoCent, menge, station?}] */
  positionen:   jsonb('positionen').notNull(),
  /** offen | bezahlt | zusammengefuehrt | verworfen */
  status:       varchar('status', { length: 20 }).notNull().default('offen'),
  geoffnetAm:   timestamp('geoffnet_am', { withTimezone: true }).notNull().defaultNow(),
  geschlossenAm: timestamp('geschlossen_am', { withTimezone: true }),
  belegId:      uuid('beleg_id'),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kasseStatusIdx: index('tisch_tabs_kasse_status_idx').on(t.kasseId, t.status),
}))

// ---------------------------------------------------------------------------
// Tab-Ereignisse — Audit-Log aller Aktionen am offenen Tisch
// ---------------------------------------------------------------------------

export const tabEreignisse = pgTable('tab_ereignisse', {
  id:        uuid('id').primaryKey().defaultRandom(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id),
  tabId:     uuid('tab_id').notNull().references(() => tischTabs.id),
  /** geoeffnet | bonierung | positionen_aktualisiert | tisch_gewechselt | kellner_umbenannt | bezahlt | gesplittet */
  typ:       varchar('typ', { length: 40 }).notNull(),
  /** Typ-spezifische Nutzdaten */
  details:   jsonb('details').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  tabIdx: index('tab_ereignisse_tab_idx').on(t.tabId),
}))

export type TabEreignis    = typeof tabEreignisse.$inferSelect
export type NewTabEreignis = typeof tabEreignisse.$inferInsert

// ---------------------------------------------------------------------------
// Modifikator-Gruppen (Varianten-Gruppen für Artikel, z. B. "Größe", "Sauce")
// ---------------------------------------------------------------------------

export const modifikatorGruppen = pgTable('modifikator_gruppen', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  name:        text('name').notNull(),
  /** 'pflicht' = mindestens eine Auswahl nötig | 'optional' = Auswahl optional */
  typ:         varchar('typ', { length: 20 }).notNull().default('optional'),
  /** Maximale Anzahl auswählbarer Optionen (null = unbegrenzt) */
  maxAuswahl:  integer('max_auswahl'),
  /** true = jede gewählte Option (samt Anzahl) wird eine eigene Position (z. B. 3 Spritzer statt 1 mit 3 Optionen) */
  jeAuswahlArtikel: boolean('je_auswahl_artikel').notNull().default(false),
  reihenfolge: integer('reihenfolge').notNull().default(0),
  aktiv:       boolean('aktiv').notNull().default(true),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('modifikator_gruppen_mandant_idx').on(t.mandantId),
}))

// ---------------------------------------------------------------------------
// Modifikatoren (Optionen innerhalb einer Gruppe, z. B. "Klein", "Groß")
// ---------------------------------------------------------------------------

export const modifikatoren = pgTable('modifikatoren', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  gruppeId:       uuid('gruppe_id').notNull().references(() => modifikatorGruppen.id, { onDelete: 'cascade' }),
  name:           text('name').notNull(),
  /** Preisaufschlag in Cent (0 = kostenlos, negative Werte = Rabatt) */
  aufschlagCent:  integer('aufschlag_cent').notNull().default(0),
  reihenfolge:    integer('reihenfolge').notNull().default(0),
  aktiv:          boolean('aktiv').notNull().default(true),
  /** Lagerstand für diese Variante (null = kein Countdown) */
  lagerstandMenge: integer('lagerstand_menge'),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  gruppeIdx: index('modifikatoren_gruppe_idx').on(t.gruppeId),
}))

// ---------------------------------------------------------------------------
// Artikel ↔ Modifikator-Gruppen (welche Gruppen gelten für welchen Artikel)
// ---------------------------------------------------------------------------

export const artikelModifikatorGruppen = pgTable('artikel_modifikator_gruppen', {
  artikelId:   uuid('artikel_id').notNull().references(() => artikel.id, { onDelete: 'cascade' }),
  gruppeId:    uuid('gruppe_id').notNull().references(() => modifikatorGruppen.id, { onDelete: 'cascade' }),
  reihenfolge: integer('reihenfolge').notNull().default(0),
}, (t) => ({
  pk:         primaryKey({ columns: [t.artikelId, t.gruppeId] }),
  artikelIdx: index('amg_artikel_idx').on(t.artikelId),
}))

// ---------------------------------------------------------------------------
// Bepreiste Varianten: welche Option eines Artikels schon aufgelöst ist
//
// Artikel aus dem Altsystem haben ihren Preis in der Option („Bier" 0,00 mit „0,5l" +5,00). Ist die
// Optionen-Abfrage abgeschaltet, fällt die Preisauswahl weg. In der Verwaltung entscheidet der Benutzer je
// Variante: eigener Artikel ('angelegt') oder keiner ('verworfen'). Gemerkt wird je Paar Artikel + Option,
// weil Optionsgruppen geteilt sind — gelöst wird die Gruppe am Ende nur von DIESEM Artikel.
// ---------------------------------------------------------------------------

export const artikelVarianteErledigt = pgTable('artikel_variante_erledigt', {
  artikelId:     uuid('artikel_id').notNull().references((): AnyPgColumn => artikel.id, { onDelete: 'cascade' }),
  modifikatorId: uuid('modifikator_id').notNull().references(() => modifikatoren.id, { onDelete: 'cascade' }),
  /** 'angelegt' = es gibt jetzt einen eigenen Artikel | 'verworfen' = diese Variante wird nicht übernommen */
  art:           varchar('art', { length: 20 }).notNull(),
  /** Der daraus entstandene Artikel (nur bei 'angelegt'); wird er gelöscht, bleibt die Entscheidung */
  artikelNeuId:  uuid('artikel_neu_id').references((): AnyPgColumn => artikel.id, { onDelete: 'set null' }),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk:         primaryKey({ columns: [t.artikelId, t.modifikatorId] }),
  artikelIdx: index('ave_artikel_idx').on(t.artikelId),
}))

// ---------------------------------------------------------------------------
// Tischplan-Bereiche (Räume / Zonen)
// ---------------------------------------------------------------------------

export const tischplanBereiche = pgTable('tischplan_bereiche', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:     uuid('kasse_id').notNull().references(() => kassen.id),
  name:        text('name').notNull(),
  reihenfolge: integer('reihenfolge').notNull().default(0),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kasseIdx: index('tischplan_bereiche_kasse_idx').on(t.kasseId),
}))

// ---------------------------------------------------------------------------
// Tischplan-Elemente (Tisch-Symbole auf der Planfläche)
// ---------------------------------------------------------------------------

export const tischplanElemente = pgTable('tischplan_elemente', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:     uuid('kasse_id').notNull().references(() => kassen.id),
  bereichId:   uuid('bereich_id').notNull().references(() => tischplanBereiche.id, { onDelete: 'cascade' }),
  /** Muss tischNummer eines TischTabs entsprechen — so wird der offene Tab gefunden */
  bezeichnung: text('bezeichnung').notNull(),
  /** 'rechteck' | 'rund' */
  form:        varchar('form', { length: 20 }).notNull().default('rechteck'),
  /** Farbschlüssel (grau | rot | orange | gelb | gruen | blau | lila | pink) */
  farbe:       varchar('farbe', { length: 20 }).notNull().default('grau'),
  /** Position und Größe als Prozentsatz der Canvas-Fläche (0–100) */
  x:           real('x').notNull().default(10),
  y:           real('y').notNull().default(10),
  breite:      real('breite').notNull().default(10),
  hoehe:       real('hoehe').notNull().default(8),
  /** Dürfen Gäste diesen Tisch online reservieren? */
  onlineReservierbar: boolean('online_reservierbar').notNull().default(false),
  /** Sitzplätze (0 = unbekannt) — filtert die Online-Vorschläge nach Personenzahl */
  plaetze:     integer('plaetze').notNull().default(0),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  bereichIdx: index('tischplan_elemente_bereich_idx').on(t.bereichId),
}))

// ---------------------------------------------------------------------------
// Type-Exports (für Service-Layer)
// ---------------------------------------------------------------------------

export type Mandant     = typeof mandanten.$inferSelect
export type NewMandant  = typeof mandanten.$inferInsert
export type Kasse       = typeof kassen.$inferSelect
export type NewKasse    = typeof kassen.$inferInsert
export type Beleg       = typeof belege.$inferSelect
export type NewBeleg    = typeof belege.$inferInsert
export type Kategorie   = typeof kategorien.$inferSelect
export type NewKategorie = typeof kategorien.$inferInsert
export type Artikel     = typeof artikel.$inferSelect
export type NewArtikel  = typeof artikel.$inferInsert
export type TischTab    = typeof tischTabs.$inferSelect
export type NewTischTab = typeof tischTabs.$inferInsert

export type Bonierdrucker    = typeof bonierdrucker.$inferSelect
export type NewBonierdrucker = typeof bonierdrucker.$inferInsert

export type TischplanBereich    = typeof tischplanBereiche.$inferSelect
export type NewTischplanBereich = typeof tischplanBereiche.$inferInsert
export type TischplanElement    = typeof tischplanElemente.$inferSelect
export type NewTischplanElement = typeof tischplanElemente.$inferInsert

export type ModifikatorGruppe    = typeof modifikatorGruppen.$inferSelect
export type NewModifikatorGruppe = typeof modifikatorGruppen.$inferInsert
export type Modifikator          = typeof modifikatoren.$inferSelect
export type NewModifikator       = typeof modifikatoren.$inferInsert

// ---------------------------------------------------------------------------
// Lieferbestellungen (Lieferando / Mergeport Webhook-Eingang)
// ---------------------------------------------------------------------------

export const lieferbestellungen = pgTable('lieferbestellungen', {
  id:               uuid('id').primaryKey().defaultRandom(),
  mandantId:        uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:          uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),

  /** Externe Bestell-ID des Lieferdiensts */
  externeId:        text('externe_id').notNull(),
  /** Lieferdienst-Bezeichnung: 'lieferando' | 'mergeport' | 'custom' */
  provider:         varchar('provider', { length: 40 }).notNull(),

  /** Status: neu | bestaetigt | fertig | abgelehnt | storniert */
  status:           varchar('status', { length: 20 }).notNull().default('neu'),

  /** Bestellpositionen (normalisiert) */
  positionen:       jsonb('positionen').notNull(),
  /** Gesamtbetrag in Cent */
  gesamtbetragCent: integer('gesamtbetrag_cent').notNull(),

  // Lieferadresse / Kundendaten
  lieferName:       text('liefer_name'),
  lieferTelefon:    text('liefer_telefon'),
  lieferAdresse:    text('liefer_adresse'),
  notiz:            text('notiz'),

  /** Vollständiger Original-Payload für Debugging/Audit */
  rohDaten:         jsonb('roh_daten').notNull().default({}),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kasseIdx:    index('lieferbestellungen_kasse_idx').on(t.kasseId),
  statusIdx:   index('lieferbestellungen_status_idx').on(t.mandantId, t.status),
  externeIdx:  uniqueIndex('lieferbestellungen_externe_idx').on(t.provider, t.externeId),
}))

export type Lieferbestellung    = typeof lieferbestellungen.$inferSelect
export type NewLieferbestellung = typeof lieferbestellungen.$inferInsert

// ---------------------------------------------------------------------------
// Kassenbuch — Bar-Einlagen und -Entnahmen (nicht umsatzbezogen)
// ---------------------------------------------------------------------------

export const kassenbuchBuchungen = pgTable('kassenbuch_buchungen', {
  id:         uuid('id').primaryKey().defaultRandom(),
  kasseId:    uuid('kasse_id').notNull().references(() => kassen.id),
  typ:        varchar('typ', { length: 20 }).notNull(), // 'einlage' | 'entnahme'
  betragCent: integer('betrag_cent').notNull(),
  grund:      text('grund'),
  userId:     uuid('user_id'),
  datum:      varchar('datum', { length: 10 }).notNull(), // YYYY-MM-DD
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kasseIdx: index('kassenbuch_kasse_idx').on(t.kasseId, t.datum),
}))

export type KassenbuchBuchungRow    = typeof kassenbuchBuchungen.$inferSelect
export type NewKassenbuchBuchungRow = typeof kassenbuchBuchungen.$inferInsert

// ---------------------------------------------------------------------------
// Audit-Log — Protokoll sicherheitsrelevanter Aktionen
// ---------------------------------------------------------------------------

export const auditLogs = pgTable('audit_logs', {
  id:        uuid('id').primaryKey().$defaultFn(() => randomUUID()),
  /** Mandant — null bei Pre-Auth-Ereignissen (z. B. Login-Fehlschlag unbekannter User) */
  mandantId: uuid('mandant_id'),
  /** Benutzer — null bei fehlgeschlagenen Logins (User evtl. nicht gefunden) */
  userId:    uuid('user_id'),
  /** Strukturierter Aktions-Schlüssel, z. B. "login.erfolg" */
  aktion:    varchar('aktion', { length: 80 }).notNull(),
  /** Zusätzliche kontextabhängige Details */
  details:   jsonb('details'),
  /** IP-Adresse des Clients (IPv4 oder IPv6, max. 45 Zeichen) */
  ipAdresse: varchar('ip_adresse', { length: 45 }),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Komposit deckt den einzigen Reader (Filter mandantId + Sortierung createdAt
  // DESC, siehe audit.route.ts) ohne separaten Sort-Schritt ab und ersetzt die
  // beiden vormaligen Einzel-Indizes (mandantId allein = Präfix; createdAt
  // allein hatte keinen Reader). Weniger Index-Pflege bei jedem Audit-Insert.
  mandantCreatedIdx: index('audit_logs_mandant_created_idx').on(t.mandantId, t.createdAt),
}))

export type AuditLog    = typeof auditLogs.$inferSelect
export type NewAuditLog = typeof auditLogs.$inferInsert

// ---------------------------------------------------------------------------
// DEP-Sicherungen — Protokoll automatischer und manueller Archiv-Exporte
// ---------------------------------------------------------------------------

export const depSicherungen = pgTable('dep_sicherungen', {
  id:            uuid('id').primaryKey().defaultRandom(),
  mandantId:     uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:       uuid('kasse_id').notNull().references(() => kassen.id),
  erstelltAm:   timestamp('erstellt_am', { withTimezone: true }).notNull().defaultNow(),
  /** 'dep7' | 'dep131' */
  format:        varchar('format', { length: 10 }).notNull(),
  anzahlBelege:  integer('anzahl_belege').notNull(),
  dateipfad:     text('dateipfad').notNull(),
  dateiname:     text('dateiname').notNull(),
  /** true = Cron, false = manuell ausgelöst */
  automatisch:   boolean('automatisch').notNull().default(false),
}, (t) => ({
  kasseIdx: index('dep_sicherungen_kasse_idx').on(t.kasseId, t.erstelltAm),
}))

export type DepSicherung    = typeof depSicherungen.$inferSelect

/**
 * Archiv der RKSV-Sonderbelege (Start-, Null-, Monats-, Jahres-, Schlussbeleg): PDF im Ordner der Kasse und Meldung ans
 * Serviceportal — je Beleg genau einmal (sonderbeleg-archiv.service.ts).
 */
export const sonderbelegArchiv = pgTable('sonderbeleg_archiv', {
  belegId:          uuid('beleg_id').primaryKey().references(() => belege.id),
  mandantId:        uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:          uuid('kasse_id').notNull().references(() => kassen.id),
  /** 'automatisch' (Monatsbeleg-Automatik) | 'portal' (Portal-Auftrag) | 'kassa' (an der Kassa erstellt) */
  quelle:           varchar('quelle', { length: 20 }).notNull().default('kassa'),
  /** PDF im Ordner der Kasse; NULL = konnte nicht geschrieben werden */
  dateiPfad:        text('datei_pfad'),
  archiviertAm:     timestamp('archiviert_am', { withTimezone: true }).notNull().defaultNow(),
  /** Das Serviceportal hat den Beleg angenommen (NULL = noch nicht, oder kein Portal) */
  portalGemeldetAm: timestamp('portal_gemeldet_am', { withTimezone: true }),
}, (t) => ({
  offenIdx: index('sonderbeleg_archiv_offen_idx').on(t.portalGemeldetAm),
}))
export type NewDepSicherung = typeof depSicherungen.$inferInsert

// ---------------------------------------------------------------------------
// Prüfungs-Tokens — zeitlich begrenzte Read-only-Links für Finanzprüfer
// ---------------------------------------------------------------------------

export const pruefungsTokens = pgTable('pruefungs_tokens', {
  id:                 uuid('id').primaryKey().defaultRandom(),
  mandantId:          uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:            uuid('kasse_id').notNull().references(() => kassen.id),
  /** 32 zufällige Bytes als Hex-String (64 Zeichen) */
  token:              varchar('token', { length: 64 }).notNull(),
  erstelltAm:        timestamp('erstellt_am', { withTimezone: true }).notNull().defaultNow(),
  gueltigBis:         timestamp('gueltig_bis', { withTimezone: true }).notNull(),
  erstelltVonUserId:  uuid('erstellt_von_user_id').references(() => users.id, { onDelete: 'set null' }),
  beschreibung:       text('beschreibung'),
  widerrufen:         boolean('widerrufen').notNull().default(false),
  letzteVerwendung:   timestamp('letzte_verwendung', { withTimezone: true }),
}, (t) => ({
  tokenIdx: uniqueIndex('pruefungs_tokens_token_idx').on(t.token),
  kasseIdx: index('pruefungs_tokens_kasse_idx').on(t.kasseId),
}))

export type PruefungsToken    = typeof pruefungsTokens.$inferSelect
export type NewPruefungsToken = typeof pruefungsTokens.$inferInsert

// ---------------------------------------------------------------------------
// Lieferanten — Stammdaten für Einkauf + Bestellliste
// ---------------------------------------------------------------------------

export const lieferanten = pgTable('lieferanten', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  name:        text('name').notNull(),
  kontakt:     text('kontakt'),
  email:       varchar('email', { length: 200 }),
  telefon:     varchar('telefon', { length: 50 }),
  notiz:       text('notiz'),
  strasse:     varchar('strasse', { length: 200 }),
  plz:         varchar('plz', { length: 20 }),
  ort:         varchar('ort', { length: 100 }),
  land:        varchar('land', { length: 2 }).notNull().default('AT'),
  /** UID-Nummer des Lieferanten (z. B. ATU12345678) */
  uid:         varchar('uid', { length: 30 }),
  /** Unsere Kundennummer beim Lieferanten (für Bestellungen) */
  kundennummer: varchar('kundennummer', { length: 60 }),
  /** Zahlungsbedingung als Freitext, z. B. „14 Tage 2 % Skonto, 30 Tage netto" */
  zahlungsbedingung: varchar('zahlungsbedingung', { length: 200 }),
  /** Übliche Lieferzeit in Tagen */
  lieferzeitTage: integer('lieferzeit_tage'),
  aktiv:       boolean('aktiv').notNull().default(true),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('lieferanten_mandant_idx').on(t.mandantId),
}))

export type Lieferant    = typeof lieferanten.$inferSelect
export type NewLieferant = typeof lieferanten.$inferInsert

// ---------------------------------------------------------------------------
// Einkaufsbestellungen — Bestellung BEI einem Lieferanten (nicht: Bestellungen von Kunden)
// ---------------------------------------------------------------------------

export const einkaufBestellungen = pgTable('einkauf_bestellungen', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  /** Laufende Nummer je Mandant und Jahr, z. B. B2026001 */
  nummer:       varchar('nummer', { length: 20 }).notNull(),
  lieferantId:  uuid('lieferant_id').notNull().references(() => lieferanten.id),
  /** entwurf | gesendet | teilgeliefert | erledigt | storniert */
  status:       varchar('status', { length: 20 }).notNull().default('entwurf'),
  bemerkung:    text('bemerkung'),
  liefertermin: date('liefertermin', { mode: 'string' }),
  gesendetAm:   timestamp('gesendet_am', { withTimezone: true }),
  gesendetAn:   varchar('gesendet_an', { length: 200 }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx:   uniqueIndex('einkauf_bestellungen_nummer_idx').on(t.mandantId, t.nummer),
  lieferantIdx: index('einkauf_bestellungen_lieferant_idx').on(t.lieferantId),
  statusIdx:   index('einkauf_bestellungen_status_idx').on(t.mandantId, t.status),
}))

export const einkaufBestellpositionen = pgTable('einkauf_bestellpositionen', {
  id:            uuid('id').primaryKey().defaultRandom(),
  bestellungId:  uuid('bestellung_id').notNull().references(() => einkaufBestellungen.id, { onDelete: 'cascade' }),
  position:      integer('position').notNull(),
  artikelId:     uuid('artikel_id').references((): AnyPgColumn => artikel.id, { onDelete: 'set null' }),
  bezeichnung:   text('bezeichnung').notNull(),
  lieferantenArtikelnummer: varchar('lieferanten_artikelnummer', { length: 60 }),
  menge:         integer('menge').notNull(),
  /** Einkaufspreis netto je Stück in Cent */
  einkaufspreisCent: integer('einkaufspreis_cent'),
  gelieferteMenge: integer('geliefert_menge').notNull().default(0),
}, (t) => ({
  bestellungIdx: index('einkauf_bestellpositionen_bestellung_idx').on(t.bestellungId),
}))

export type EinkaufBestellungRow     = typeof einkaufBestellungen.$inferSelect
export type EinkaufBestellpositionRow = typeof einkaufBestellpositionen.$inferSelect

// ---------------------------------------------------------------------------
// KDS-Bons — aktive Bonierbons für Browser-basiertes Küchen-Display
// ---------------------------------------------------------------------------

export const kdsBons = pgTable('kds_bons', {
  id:         uuid('id').primaryKey().defaultRandom(),
  mandantId:  uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  bonNummer:  varchar('bon_nummer', { length: 20 }).notNull(),
  station:    varchar('station', { length: 20 }).notNull(),
  tisch:      varchar('tisch', { length: 40 }).notNull(),
  bereich:    varchar('bereich', { length: 60 }),
  kellner:    varchar('kellner', { length: 60 }).notNull(),
  /** [{id, bezeichnung, menge, details?, erledigt}] */
  positionen: jsonb('positionen').notNull().$type<KdsPosition[]>(),
  /** 'offen' | 'erledigt' */
  status:     varchar('status', { length: 20 }).notNull().default('offen'),
  /** Verweis auf die SB-Bestellung (Kiosk) — steuert Badge + Auto-„bereit" */
  sbBestellungId:  uuid('sb_bestellung_id'),
  /** 4-stellige SB-Bestellnummer für den Badge am KDS (denormalisiert) */
  sbBestellNummer: varchar('sb_bestell_nummer', { length: 10 }),
  erstelltAt: timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  /** Zeitpunkt der (vollständigen) Erledigung — Basis der Küchen-Durchlaufzeiten */
  erledigtAt: timestamp('erledigt_at', { withTimezone: true }),
}, (t) => ({
  mandantStationIdx: index('kds_bons_mandant_station_idx').on(t.mandantId, t.station, t.status),
  sbBestellungIdx:   index('kds_bons_sb_bestellung_idx').on(t.sbBestellungId),
}))

/**
 * Bonierung je Bestell-ID (Idempotenz): „Nochmal senden“ mit derselben ID legt keinen zweiten
 * KDS-Bon an, bucht den Lagerstand nicht doppelt ab und sendet nur an die Ziele, die vorher
 * scheiterten. `ergebnis` = null solange die erste Bonierung noch läuft.
 */
export const bonierBestellungen = pgTable('bonier_bestellungen', {
  bestellId: uuid('bestell_id').primaryKey(),
  mandantId: uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  kasseId:   uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  bonNummer: varchar('bon_nummer', { length: 20 }).notNull(),
  /** Letzter Stand je Ziel (BonierungErgebnis); null = erste Bonierung läuft noch */
  ergebnis:  jsonb('ergebnis'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  createdIdx: index('bonier_bestellungen_created_idx').on(t.createdAt),
}))

/**
 * Lagerabzug einer Bonierung an der Kasse („Bonieren", dann kassieren): Der Beleg verrechnet ihn, damit jede Ware
 * genau einmal vom Lager abgebucht wird (Migration 0088). positionen = [{ artikelId, menge }] je Verkaufsartikel.
 */
export const bonierLagerabzuege = pgTable('bonier_lagerabzuege', {
  bestellId:    uuid('bestell_id').primaryKey(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  kasseId:      uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  positionen:   jsonb('positionen').notNull(),
  verrechnetAm: timestamp('verrechnet_am', { withTimezone: true }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  createdIdx: index('bonier_lagerabzuege_created_idx').on(t.createdAt),
}))

/**
 * Offene Meldungen zu Bons, die der SERVER selbst ausgelöst hat (Direktverkauf-Beleg, Gast-Bestellung,
 * SB-Terminal): dort wartet an der Kasse niemand auf die Antwort der Bonierung. Eine Zeile je Bestellung, solange
 * der Bon nicht (am vorgesehenen Gerät) ankam bzw. am Backup-Drucker liegt und das Personal es nicht bestätigt hat.
 * `eingabe` + `sb` sind die Bonierung für „Nochmal senden“ — mit derselben Bestell-ID, damit nichts doppelt druckt.
 */
export const bonProbleme = pgTable('bon_probleme', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  kasseId:     uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  /** 'direktverkauf' | 'gast' | 'sb' */
  quelle:      varchar('quelle', { length: 20 }).notNull(),
  tisch:       varchar('tisch', { length: 60 }).notNull(),
  bestellId:   uuid('bestell_id').notNull(),
  /** Die Bonierung (BonierungInput samt bestellId) */
  eingabe:     jsonb('eingabe').notNull(),
  /** SB-Option der Bonierung (Browser-KDS-Badge); null bei Direktverkauf */
  sb:          jsonb('sb'),
  /** BonierZielFehler[] — Ziele ohne Bon */
  fehler:      jsonb('fehler').notNull().default(sql`'[]'::jsonb`),
  /** BonierUmleitung[] — Bons am Backup-Drucker statt am vorgesehenen Drucker */
  umleitungen: jsonb('umleitungen').notNull().default(sql`'[]'::jsonb`),
  /** gesetzt: „Verstanden“ bzw. alles zugestellt — erscheint nicht mehr */
  erledigtAt:  timestamp('erledigt_at', { withTimezone: true }),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:   timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  bestellIdx: uniqueIndex('bon_probleme_bestell_idx').on(t.bestellId),
  kasseIdx:   index('bon_probleme_kasse_idx').on(t.kasseId, t.erledigtAt),
}))

/**
 * Papierdruck der KDS-Bons (Erledigt-Bon, Teilbon, Nachdrucken) je Station: dieser
 * Bonierdrucker druckt für diese Station. Ohne Eintrag gilt wie früher "alle aktiven
 * Bonierdrucker, die keine Zweitdrucker sind".
 */
export const kdsStationDrucker = pgTable('kds_station_drucker', {
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  station:         varchar('station', { length: 20 }).notNull(),
  bonierdruckerId: uuid('bonierdrucker_id').notNull().references(() => bonierdrucker.id, { onDelete: 'cascade' }),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.mandantId, t.station] }),
}))

/**
 * Fester Fallback-Bonierdrucker je Mandant: scheitert ein Bonierdruck auf dem vorgesehenen
 * Drucker (und auf dessen eigenem Fallback), geht der Bon an diesen Drucker — damit kein Bon verloren geht.
 */
export const bonierFallbackDrucker = pgTable('bonier_fallback_drucker', {
  mandantId:       uuid('mandant_id').primaryKey().references(() => mandanten.id, { onDelete: 'cascade' }),
  bonierdruckerId: uuid('bonierdrucker_id').notNull().references(() => bonierdrucker.id, { onDelete: 'cascade' }),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export interface KdsPosition {
  id:             string
  bezeichnung:    string
  menge:          number
  /** Per Teilbon GESENDETE (= gedruckte) Stückzahl */
  erledigtMenge?: number
  /** Per Antippen als fertig MARKIERTE Stücke — reine Anzeige, kein Druck */
  haken?:         number
  details?:       string
  erledigt:       boolean
}

export type KdsBon    = typeof kdsBons.$inferSelect
export type NewKdsBon = typeof kdsBons.$inferInsert

// ---------------------------------------------------------------------------
// Druck-Log — Protokoll aller Druckversuche (Bon, Bonierbon, Test)
// ---------------------------------------------------------------------------

export const druckLog = pgTable('druck_log', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id, { onDelete: 'cascade' }),
  kasseId:     uuid('kasse_id').references(() => kassen.id, { onDelete: 'set null' }),
  druckerIp:   varchar('drucker_ip', { length: 64 }).notNull(),
  /** 'bon' | 'bonierbon' | 'test' | 'tisch-etikett' | 'gutschein' | 'inventur' | 'wareneingang' */
  druckerTyp:  varchar('drucker_typ', { length: 20 }).notNull(),
  belegId:     uuid('beleg_id'),
  erfolg:      boolean('erfolg').notNull(),
  fehlerText:  text('fehler_text'),
  erstelltAt:  timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('druck_log_mandant_idx').on(t.mandantId, t.erstelltAt),
  kasseIdx:   index('druck_log_kasse_idx').on(t.kasseId,   t.erstelltAt),
}))

export type DruckLogEintrag    = typeof druckLog.$inferSelect
export type NewDruckLogEintrag = typeof druckLog.$inferInsert

// ---------------------------------------------------------------------------
// DB-Sicherungen — PostgreSQL-Dump-Protokoll
// ---------------------------------------------------------------------------

export const dbSicherungen = pgTable('db_sicherungen', {
  id:           uuid('id').primaryKey().defaultRandom(),
  erstelltAm:   timestamp('erstellt_am', { withTimezone: true }).notNull().defaultNow(),
  dateiname:    text('dateiname').notNull(),
  dateipfad:    text('dateipfad').notNull(),
  dateigroesse: bigint('dateigroesse', { mode: 'number' }).notNull().default(0),
  automatisch:  boolean('automatisch').notNull().default(false),
  erfolgreich:  boolean('erfolgreich').notNull().default(true),
  fehler:       text('fehler'),
}, (t) => ({
  erstelltIdx: index('db_sicherungen_erstellt_idx').on(t.erstelltAm),
}))

export type DbSicherung    = typeof dbSicherungen.$inferSelect
export type NewDbSicherung = typeof dbSicherungen.$inferInsert

// ---------------------------------------------------------------------------
// Tischreservierungen
// ---------------------------------------------------------------------------

export const reservierungen = pgTable('reservierungen', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:        uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),

  datum:          varchar('datum', { length: 10 }).notNull(),  // YYYY-MM-DD
  zeitVon:        varchar('zeit_von', { length: 5 }).notNull(), // HH:MM
  dauer:          integer('dauer').notNull().default(90),       // Minuten

  personenAnzahl: integer('personen_anzahl').notNull(),
  name:           text('name').notNull(),
  telefon:        text('telefon'),
  email:          text('email'),
  notiz:          text('notiz'),
  /** Freitext-Fallback (Altbestand); für neue Reservierungen zählt tischId */
  tischLabel:     text('tisch_label'),
  /** Echte Bindung an einen Tisch des Tischplans — Grundlage der Kollisionsprüfung */
  tischId:        uuid('tisch_id').references(() => tischplanElemente.id, { onDelete: 'set null' }),

  /** wartend | bestaetigt | erschienen | nicht_erschienen | storniert */
  status:         varchar('status', { length: 20 }).notNull().default('bestaetigt'),
  /** intern | online */
  quelle:         varchar('quelle', { length: 10 }).notNull().default('intern'),
  onlineToken:    uuid('online_token').notNull().$defaultFn(() => randomUUID()),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantDatumIdx: index('reservierungen_mandant_datum_idx').on(t.mandantId, t.datum),
  kasseDatumIdx:   index('reservierungen_kasse_datum_idx').on(t.kasseId, t.datum),
  onlineTokenIdx:  uniqueIndex('reservierungen_online_token_idx').on(t.onlineToken),
}))

export type Reservierung    = typeof reservierungen.$inferSelect
export type NewReservierung = typeof reservierungen.$inferInsert

// ---------------------------------------------------------------------------
// Personalzeiterfassung — Arbeitszeiten (Schichten)
// ---------------------------------------------------------------------------

export const arbeitszeiten = pgTable('arbeitszeiten', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:      uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  userId:       uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Denormalisiert für Anzeige/Export, auch wenn User gelöscht wird */
  userName:     text('user_name').notNull(),

  beginn:       timestamp('beginn', { withTimezone: true }).notNull(),
  ende:         timestamp('ende',   { withTimezone: true }),
  pauseMinuten: integer('pause_minuten').notNull().default(0),

  notiz:        text('notiz'),
  /** pin = Stempel via PIN-Terminal; admin = manueller Eintrag */
  quelle:       varchar('quelle', { length: 10 }).notNull().default('pin'),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantUserIdx: index('arbeitszeiten_mandant_user_idx').on(t.mandantId, t.userId),
  mandantBeginnIdx: index('arbeitszeiten_mandant_beginn_idx').on(t.mandantId, t.beginn),
  offenesIdx: index('arbeitszeiten_offenes_idx').on(t.mandantId, t.userId, t.ende),
}))

export type Arbeitszeit    = typeof arbeitszeiten.$inferSelect
export type NewArbeitszeit = typeof arbeitszeiten.$inferInsert

// ---------------------------------------------------------------------------
// Werbefolien — Slideshow-Inhalte für Kundendisplay im Leerlauf (Feature 6)
// ---------------------------------------------------------------------------

export const werbefolien = pgTable('werbefolien', {
  id:               uuid('id').primaryKey().defaultRandom(),
  mandantId:        uuid('mandant_id').notNull().references(() => mandanten.id),
  titel:            text('titel').notNull().default(''),
  bildBase64:       text('bild_base64').notNull(),
  mimeType:         varchar('mime_type', { length: 50 }).notNull().default('image/jpeg'),
  reihenfolge:      integer('reihenfolge').notNull().default(0),
  aktiv:            boolean('aktiv').notNull().default(true),
  anzeigedauerSek:  integer('anzeigedauer_sek').notNull().default(8),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:        timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantReihenfolgeIdx: index('werbefolien_mandant_idx').on(t.mandantId, t.reihenfolge),
}))

export type Werbefolie    = typeof werbefolien.$inferSelect
export type NewWerbefolie = typeof werbefolien.$inferInsert

// ---------------------------------------------------------------------------
// Dienstplan-Schichten (Feature 3)
// ---------------------------------------------------------------------------

export const dienstplanSchichten = pgTable('dienstplan_schichten', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:        uuid('kasse_id').notNull().references(() => kassen.id, { onDelete: 'cascade' }),
  userId:         uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  userName:       text('user_name').notNull(),
  datum:          varchar('datum', { length: 10 }).notNull(),  // YYYY-MM-DD
  beginnGeplant:  varchar('beginn_geplant', { length: 5 }).notNull(), // HH:MM
  endeGeplant:    varchar('ende_geplant',   { length: 5 }).notNull(), // HH:MM
  position:       text('position'),
  notiz:          text('notiz'),
  /** geplant | bestaetigt | krank | abwesend */
  status:         varchar('status', { length: 20 }).notNull().default('geplant'),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:      timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantDatumIdx: index('dienstplan_mandant_datum_idx').on(t.mandantId, t.datum),
  kasseDatumIdx:   index('dienstplan_kasse_datum_idx').on(t.kasseId,   t.datum),
}))

export type DienstplanSchicht    = typeof dienstplanSchichten.$inferSelect
export type NewDienstplanSchicht = typeof dienstplanSchichten.$inferInsert

// ---------------------------------------------------------------------------
// Preisregeln (Happy Hour / zeitgesteuerte Preise)
// ---------------------------------------------------------------------------

export const preisregeln = pgTable('preisregeln', {
  id:            uuid('id').primaryKey().defaultRandom(),
  mandantId:     uuid('mandant_id').notNull().references(() => mandanten.id),
  name:          varchar('name', { length: 80 }).notNull(),
  aktiv:         boolean('aktiv').notNull().default(true),
  /** ISO-Wochentage 1=Mo..7=So als JSON-Array (leer erlaubt, wenn datum_tage gesetzt) */
  wochentage:    jsonb('wochentage').notNull(),
  /** Konkrete Kalendertage YYYY-MM-DD als JSON-Array */
  datumTage:     jsonb('datum_tage').notNull().default([]),
  /** Zeitfenster [{von,bis}] als JSON-Array (HH:MM) */
  zeitfenster:   jsonb('zeitfenster').notNull().default([]),
  /** Aktionszeitraum (optional, YYYY-MM-DD) */
  gueltigVon:    varchar('gueltig_von', { length: 10 }),
  gueltigBis:    varchar('gueltig_bis', { length: 10 }),
  /** Prozent-Abschlag; 0 = kein Prozentrabatt (dann greifen die Aktionspreise) */
  rabattProzent: integer('rabatt_prozent').notNull(),
  /** Fixe Aktionspreise je Artikel [{artikelId, preisCent}] — schlagen den Prozentsatz */
  artikelPreise: jsonb('artikel_preise').notNull().default([]),
  /** Betroffene Kategorie-IDs als JSON-Array */
  kategorieIds:  jsonb('kategorie_ids').notNull().default([]),
  /** Betroffene Einzel-Artikel-IDs als JSON-Array (kategorie_ids UND artikel_ids leer = alle Artikel) */
  artikelIds:    jsonb('artikel_ids').notNull().default([]),
  /** Mengenaktion „kaufe X, zahle Y" (alle drei gesetzt oder alle null); Zählweise artikel | auswahl */
  mengeKauf:     integer('menge_kauf'),
  mengeZahle:    integer('menge_zahle'),
  mengeModus:    varchar('menge_modus', { length: 10 }),
  /** Ende nach so vielen Aktionstagen (gueltig_bis wird daraus berechnet) */
  wiederholungen: integer('wiederholungen'),
  createdAt:     timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:     timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantIdx: index('preisregeln_mandant_idx').on(t.mandantId),
}))

export type Preisregel    = typeof preisregeln.$inferSelect
export type NewPreisregel = typeof preisregeln.$inferInsert

// ---------------------------------------------------------------------------
// Seriennummern (striktes Pool-Modell pro Artikel)
// ---------------------------------------------------------------------------

export const seriennummern = pgTable('seriennummern', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  artikelId:      uuid('artikel_id').notNull().references(() => artikel.id),
  seriennummer:   varchar('seriennummer', { length: 100 }).notNull(),
  /** verfuegbar | verkauft | ausgebucht */
  status:         varchar('status', { length: 20 }).notNull().default('verfuegbar'),
  belegId:        uuid('beleg_id'),
  lieferscheinId: uuid('lieferschein_id'),
  verkauftAm:     timestamp('verkauft_am', { withTimezone: true }),
  /** Mit diesem Wareneingang gekommen (NULL = ohne Wareneingang erfasst) */
  wareneingangId: uuid('wareneingang_id').references((): AnyPgColumn => wareneingaenge.id, { onDelete: 'set null' }),
  /** Mit dieser Buchung ausgeschieden (Schwund, Bruch, Eigenverbrauch) */
  lagerbuchungId: uuid('lagerbuchung_id').references((): AnyPgColumn => lagerbuchungen.id, { onDelete: 'set null' }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  // Eine Seriennummer ist pro Artikel eindeutig
  artikelSnUnique: uniqueIndex('seriennummern_artikel_sn_unique').on(t.artikelId, t.seriennummer),
  artikelStatusIdx: index('seriennummern_artikel_status_idx').on(t.artikelId, t.status),
  wareneingangIdx: index('seriennummern_wareneingang_idx').on(t.wareneingangId),
}))

export type Seriennummer    = typeof seriennummern.$inferSelect
export type NewSeriennummer = typeof seriennummern.$inferInsert

// ---------------------------------------------------------------------------
// SB-Bestellungen (Selbstbedienungs-Terminal + Abholmonitor)
// ---------------------------------------------------------------------------

/** Positions-Snapshot: Preise zum Bestellzeitpunkt eingefroren */
export interface SbBestellungPosition {
  artikelId:       string
  bezeichnung:     string
  menge:           number
  preisBruttoCent: number
}

export const sbBestellungen = pgTable('sb_bestellungen', {
  id:            uuid('id').primaryKey().defaultRandom(),
  mandantId:     uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:       uuid('kasse_id').notNull().references(() => kassen.id),
  /** 4-stellig, täglich ab 1 je Mandant — erst bei erfolgreicher Zahlung vergeben */
  bestellNummer: integer('bestell_nummer'),
  /** Kalendertag des Nummernkreises (YYYY-MM-DD) */
  datum:         date('datum').notNull(),
  positionen:    jsonb('positionen').notNull().$type<SbBestellungPosition[]>(),
  summeCent:     integer('summe_cent').notNull(),
  /** zahlung | offen | bereit | abgeholt | abgebrochen */
  status:        varchar('status', { length: 20 }).notNull().default('zahlung'),
  /** ZVT-Job der laufenden Kartenzahlung (in-memory, nur zur Poll-Zuordnung) */
  zvtJobId:      uuid('zvt_job_id'),
  /** RKSV-Beleg nach erfolgreicher Zahlung */
  belegId:       uuid('beleg_id').references(() => belege.id),
  erstelltAt:    timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  bereitAt:      timestamp('bereit_at', { withTimezone: true }),
  abgeholtAt:    timestamp('abgeholt_at', { withTimezone: true }),
}, (t) => ({
  // Bestellnummer eindeutig je Mandant und Tag (NULLs kollidieren nicht)
  nummerTagUnique: uniqueIndex('sb_bestellungen_nummer_tag_unique').on(t.mandantId, t.datum, t.bestellNummer),
  mandantStatusIdx: index('sb_bestellungen_mandant_status_idx').on(t.mandantId, t.status),
}))

export type SbBestellungRow    = typeof sbBestellungen.$inferSelect
export type NewSbBestellungRow = typeof sbBestellungen.$inferInsert

// ---------------------------------------------------------------------------
// Gast-Bestellungen (Handy-Bestellung am Tisch, sofort online bezahlt via Stripe)
// ---------------------------------------------------------------------------

export const gastBestellungen = pgTable('gast_bestellungen', {
  id:                    uuid('id').primaryKey().defaultRandom(),
  mandantId:             uuid('mandant_id').notNull().references(() => mandanten.id),
  kasseId:               uuid('kasse_id').notNull().references(() => kassen.id),
  tischNummer:           varchar('tisch_nummer', { length: 40 }).notNull(),
  positionen:            jsonb('positionen').notNull().$type<SbBestellungPosition[]>(),
  summeCent:             integer('summe_cent').notNull(),
  /** Freiwilliges Trinkgeld (0%-USt-Belegposition); im Beleg mitverrechnet */
  trinkgeldCent:         integer('trinkgeld_cent').notNull().default(0),
  /** zahlung | finalisiere | bezahlt | abgebrochen */
  status:                varchar('status', { length: 20 }).notNull().default('zahlung'),
  stripeSessionId:       varchar('stripe_session_id', { length: 255 }),
  stripePaymentIntentId: varchar('stripe_payment_intent_id', { length: 255 }),
  /** RKSV-Beleg nach erfolgreicher Zahlung */
  belegId:               uuid('beleg_id').references(() => belege.id),
  createdAt:             timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:             timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantStatusIdx: index('gast_bestellungen_mandant_status_idx').on(t.mandantId, t.status),
  stripeSessionIdx: index('gast_bestellungen_stripe_session_idx').on(t.stripeSessionId),
}))

export type GastBestellungRow    = typeof gastBestellungen.$inferSelect
export type NewGastBestellungRow = typeof gastBestellungen.$inferInsert

// ---------------------------------------------------------------------------
// Inventur (dokumentierte, datierte Bestandsaufnahme)
// ---------------------------------------------------------------------------

export const inventuren = pgTable('inventuren', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id),
  bezeichnung:     varchar('bezeichnung', { length: 120 }).notNull(),
  /** offen | abgeschlossen */
  status:          varchar('status', { length: 20 }).notNull().default('offen'),
  erstelltVon:     varchar('erstellt_von', { length: 120 }).notNull().default(''),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  abgeschlossenAm: timestamp('abgeschlossen_am', { withTimezone: true }),
}, (t) => ({
  mandantStatusIdx: index('inventuren_mandant_status_idx').on(t.mandantId, t.status),
}))

export const inventurPositionen = pgTable('inventur_positionen', {
  id:          uuid('id').primaryKey().defaultRandom(),
  inventurId:  uuid('inventur_id').notNull().references(() => inventuren.id, { onDelete: 'cascade' }),
  artikelId:   uuid('artikel_id').notNull().references(() => artikel.id),
  /** Snapshot der Artikel-Bezeichnung zum Zeitpunkt der Anlage */
  bezeichnung: varchar('bezeichnung', { length: 200 }).notNull(),
  /** Erwarteter Bestand (Snapshot bei Anlage) */
  sollMenge:   integer('soll_menge').notNull(),
  /** Gezählter Bestand (null = noch nicht gezählt) */
  istMenge:    integer('ist_menge'),
  /** Einkaufspreis netto beim Abschluss (Warenwert zum Stichtag) */
  einkaufspreisCent: integer('einkaufspreis_cent'),
  createdAt:   timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  inventurArtikelIdx: uniqueIndex('inventur_positionen_inventur_artikel_idx').on(t.inventurId, t.artikelId),
}))

export type InventurRow             = typeof inventuren.$inferSelect
export type InventurPositionRow     = typeof inventurPositionen.$inferSelect

// ---------------------------------------------------------------------------
// Wareneingänge (Lieferung + Eingangsrechnung) und Lagerbuchungen
// ---------------------------------------------------------------------------

export const wareneingaenge = pgTable('wareneingaenge', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id),
  /** Laufende Nummer je Mandant und Jahr, z. B. WE2027001 */
  nummer:          varchar('nummer', { length: 20 }).notNull(),
  lieferantId:     uuid('lieferant_id').notNull().references(() => lieferanten.id),
  datum:           date('datum', { mode: 'string' }).notNull(),
  rechnungsnummer: varchar('rechnungsnummer', { length: 60 }),
  rechnungsdatum:  date('rechnungsdatum', { mode: 'string' }),
  /** Rechnungsbetrag brutto */
  rechnungsbetragCent: integer('rechnungsbetrag_cent'),
  faelligAm:       date('faellig_am', { mode: 'string' }),
  bezahltAm:       date('bezahlt_am', { mode: 'string' }),
  notiz:           text('notiz'),
  /** Momentaufnahme: [{artikelId, bezeichnung, menge, einkaufspreisCent, seriennummern}] */
  positionen:      jsonb('positionen').notNull(),
  /** Summe der Positionen netto */
  warenwertCent:   integer('warenwert_cent').notNull().default(0),
  benutzer:        varchar('benutzer', { length: 120 }).notNull().default(''),
  storniertAm:     timestamp('storniert_am', { withTimezone: true }),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nummerIdx:    uniqueIndex('wareneingaenge_nummer_idx').on(t.mandantId, t.nummer),
  datumIdx:     index('wareneingaenge_datum_idx').on(t.mandantId, t.datum),
  lieferantIdx: index('wareneingaenge_lieferant_idx').on(t.lieferantId),
}))

export const lagerbuchungen = pgTable('lagerbuchungen', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  /** NULL, wenn der Artikel später gelöscht wurde — Bezeichnung und Wert bleiben */
  artikelId:   uuid('artikel_id').references(() => artikel.id, { onDelete: 'set null' }),
  bezeichnung: varchar('bezeichnung', { length: 200 }).notNull(),
  /** schwund | bruch | eigenverbrauch | korrektur | inventur | wareneingang | anfangsbestand */
  art:         varchar('art', { length: 20 }).notNull(),
  datum:       date('datum', { mode: 'string' }).notNull(),
  /** Zugang positiv, Abgang negativ */
  menge:       integer('menge').notNull(),
  /** NULL bei Artikeln ohne Lagerführung */
  bestandNachher:    integer('bestand_nachher'),
  /** Einkaufspreis netto je Stück zum Zeitpunkt der Buchung */
  einkaufspreisCent: integer('einkaufspreis_cent'),
  mwstSatz:       varchar('mwst_satz', { length: 20 }).notNull(),
  grund:          varchar('grund', { length: 300 }),
  seriennummern:  jsonb('seriennummern').notNull().default([]),
  benutzer:       varchar('benutzer', { length: 120 }).notNull().default(''),
  wareneingangId: uuid('wareneingang_id').references(() => wareneingaenge.id),
  inventurId:     uuid('inventur_id').references(() => inventuren.id),
  storniertAm:    timestamp('storniert_am', { withTimezone: true }),
  createdAt:      timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  datumIdx:   index('lagerbuchungen_datum_idx').on(t.mandantId, t.datum),
  artikelIdx: index('lagerbuchungen_artikel_idx').on(t.artikelId),
}))

// ---------------------------------------------------------------------------
// Ticketing — Events, Bänder (Jugendschutz), Ticketarten, Tickets
// ---------------------------------------------------------------------------

export const ticketEvents = pgTable('ticket_events', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  titel:        varchar('titel', { length: 200 }).notNull(),
  beschreibung: text('beschreibung'),
  beginn:       timestamp('beginn', { withTimezone: true }).notNull(),
  ende:         timestamp('ende', { withTimezone: true }),
  ort:          varchar('ort', { length: 200 }).notNull(),
  adresse:      varchar('adresse', { length: 300 }),
  /** Hervorgehobene Zeile im Ticketkopf, z. B. „Motto: wird nach der Party enthüllt" */
  hinweis:      varchar('hinweis', { length: 200 }),
  /** null = Firmenname des Mandanten */
  veranstalter: varchar('veranstalter', { length: 200 }),
  /** entwurf | test | veroeffentlicht | abgesagt */
  status:       varchar('status', { length: 20 }).notNull().default('entwurf'),
  /** Mindestalter am Eventtag; null = keins */
  mindestalter: integer('mindestalter'),
  /** Name je Ticket verpflichtend (personalisierte Tickets) */
  namePflicht:  boolean('name_pflicht').notNull().default(false),
  /** Geburtsdaten + Namen werden so viele Tage nach Eventende gelöscht */
  datenLoeschenNachTagen: integer('daten_loeschen_nach_tagen').notNull().default(30),
  datenGeloeschtAt:       timestamp('daten_geloescht_at', { withTimezone: true }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  mandantBeginnIdx: index('ticket_events_mandant_beginn_idx').on(t.mandantId, t.beginn),
}))

export const ticketBaender = pgTable('ticket_baender', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  eventId:     uuid('event_id').notNull().references(() => ticketEvents.id, { onDelete: 'cascade' }),
  /** „Grün" — steht auf Ticket und am Einlass */
  bezeichnung: varchar('bezeichnung', { length: 60 }).notNull(),
  /** Hex-Farbe #rrggbb */
  farbe:       varchar('farbe', { length: 7 }).notNull(),
  /** Altersbereich am Eventtag, beide Grenzen inklusiv; null = offen */
  alterVon:    integer('alter_von'),
  alterBis:    integer('alter_bis'),
  /** Hinweis fürs Einlasspersonal, z. B. „kein Alkohol" */
  hinweis:     varchar('hinweis', { length: 200 }),
  reihenfolge: integer('reihenfolge').notNull().default(0),
}, (t) => ({
  eventIdx: index('ticket_baender_event_idx').on(t.eventId),
}))

export const ticketArten = pgTable('ticket_arten', {
  id:               uuid('id').primaryKey().defaultRandom(),
  mandantId:        uuid('mandant_id').notNull().references(() => mandanten.id),
  eventId:          uuid('event_id').notNull().references(() => ticketEvents.id, { onDelete: 'cascade' }),
  bezeichnung:      varchar('bezeichnung', { length: 120 }).notNull(),
  beschreibung:     text('beschreibung'),
  preisCent:        integer('preis_cent').notNull().default(0),
  mwstSatz:         varchar('mwst_satz', { length: 20 }).notNull().default('ermaessigt2'),
  /** Anzahl verfügbarer Tickets; null = unbegrenzt */
  kontingent:       integer('kontingent'),
  maxProBestellung: integer('max_pro_bestellung').notNull().default(10),
  verkaufAb:        timestamp('verkauf_ab', { withTimezone: true }),
  verkaufBis:       timestamp('verkauf_bis', { withTimezone: true }),
  /** false = nur intern ausstellbar (Freikarten o. Ä.) */
  onlineVerkauf:    boolean('online_verkauf').notNull().default(true),
  reihenfolge:      integer('reihenfolge').notNull().default(0),
  createdAt:        timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  eventIdx: index('ticket_arten_event_idx').on(t.eventId),
}))

export const tickets = pgTable('tickets', {
  id:           uuid('id').primaryKey().defaultRandom(),
  mandantId:    uuid('mandant_id').notNull().references(() => mandanten.id),
  eventId:      uuid('event_id').notNull().references(() => ticketEvents.id),
  ticketArtId:  uuid('ticket_art_id').references(() => ticketArten.id, { onDelete: 'set null' }),
  /** Steht im QR — systemweit eindeutig, nicht erratbar */
  code:         varchar('code', { length: 32 }).notNull(),
  /** einzel = 1× gültig | mehrfach = beliebig oft (Crew, Feuerwehr, …) */
  typ:          varchar('typ', { length: 20 }).notNull().default('einzel'),
  /** Nur bei mehrfach: Crew, Feuerwehr, Technik, … */
  rolle:        varchar('rolle', { length: 60 }),
  /** Snapshot: Ticketart bzw. Rolle — steht so auf dem Ticket */
  bezeichnung:  varchar('bezeichnung', { length: 120 }).notNull(),
  name:         varchar('name', { length: 200 }),
  /** Geburtsdatum des Gastes (nicht des Käufers) — Grundlage für das Band */
  geburtsdatum: date('geburtsdatum', { mode: 'string' }),
  /** Empfänger-Adresse (intern ausgestellt) */
  email:        varchar('email', { length: 254 }),
  /** reserviert | gueltig | storniert */
  status:       varchar('status', { length: 20 }).notNull().default('gueltig'),
  preisCent:    integer('preis_cent').notNull().default(0),
  mwstSatz:     varchar('mwst_satz', { length: 20 }).notNull().default('ermaessigt2'),
  /** Erster Einlass — zählt für die Besucherzahl (Mehrfachtickets genau einmal) */
  ersterEinlassAt:  timestamp('erster_einlass_at', { withTimezone: true }),
  letzterEinlassAt: timestamp('letzter_einlass_at', { withTimezone: true }),
  /** Name des Einlass-Geräts beim ersten Einlass („bereits eingelöst an Einlass 2") */
  ersterEinlassGeraet: varchar('erster_einlass_geraet', { length: 60 }),
  einlassAnzahl:    integer('einlass_anzahl').notNull().default(0),
  ausgestelltVon:   uuid('ausgestellt_von').references(() => users.id, { onDelete: 'set null' }),
  /** Online gekauft: zugehörige Shop-Bestellung (null = intern ausgestellt) */
  bestellungId:     uuid('bestellung_id').references((): AnyPgColumn => ticketBestellungen.id, { onDelete: 'set null' }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:    timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  codeIdx:        uniqueIndex('tickets_code_idx').on(t.code),
  eventStatusIdx: index('tickets_event_status_idx').on(t.eventId, t.status),
  bestellungIdx:  index('tickets_bestellung_idx').on(t.bestellungId),
  eventUpdatedIdx: index('tickets_event_updated_idx').on(t.eventId, t.updatedAt),
}))

/** Snapshot je Ticketart in einer Shop-Bestellung */
export interface TicketBestellPosition {
  ticketArtId: string
  bezeichnung: string
  menge:       number
  preisCent:   number
  mwstSatz:    string
}

/** Rechnung auf Firma (optional beim Online-Kauf) */
export interface TicketBestellRechnung {
  firma:   string
  strasse: string
  plz:     string
  ort:     string
  land:    string
  uid:     string | null
}

/**
 * Online-Bestellung im Ticketshop. Während der Zahlung hält sie ihre Tickets
 * (Status „reserviert") im Kontingent fest; läuft die Reservierung ab, werden
 * die reservierten Tickets gelöscht — sie waren nie gültig und nie sichtbar.
 */
export const ticketBestellungen = pgTable('ticket_bestellungen', {
  id:              uuid('id').primaryKey().defaultRandom(),
  mandantId:       uuid('mandant_id').notNull().references(() => mandanten.id),
  eventId:         uuid('event_id').notNull().references(() => ticketEvents.id, { onDelete: 'cascade' }),
  /** zahlung | finalisiere | bezahlt | abgelaufen | abgebrochen */
  status:          varchar('status', { length: 20 }).notNull().default('zahlung'),
  name:            varchar('name', { length: 200 }).notNull(),
  email:           varchar('email', { length: 254 }).notNull(),
  rechnung:        jsonb('rechnung').$type<TicketBestellRechnung>(),
  positionen:      jsonb('positionen').$type<TicketBestellPosition[]>().notNull(),
  summeCent:       integer('summe_cent').notNull(),
  reserviertBis:   timestamp('reserviert_bis', { withTimezone: true }).notNull(),
  stripeSessionId: varchar('stripe_session_id', { length: 255 }),
  /** Adresse der Ticket-App bei der Bestellung — Rückfall für Links ohne eingerichtete Ticket-Adresse */
  basisUrl:        varchar('basis_url', { length: 300 }),
  belegId:         uuid('beleg_id').references(() => belege.id, { onDelete: 'set null' }),
  agbAkzeptiertAt: timestamp('agb_akzeptiert_at', { withTimezone: true }).notNull(),
  bezahltAt:       timestamp('bezahlt_at', { withTimezone: true }),
  emailGesendetAt: timestamp('email_gesendet_at', { withTimezone: true }),
  emailFehler:     varchar('email_fehler', { length: 500 }),
  createdAt:       timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:       timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  eventIdx: index('ticket_bestellungen_event_idx').on(t.eventId, t.createdAt),
  offenIdx: index('ticket_bestellungen_offen_idx').on(t.status, t.reserviertBis),
}))

export type TicketEventRow      = typeof ticketEvents.$inferSelect
export type TicketBandRow       = typeof ticketBaender.$inferSelect
export type TicketArtRow        = typeof ticketArten.$inferSelect
export type TicketRow           = typeof tickets.$inferSelect
export type TicketBestellungRow = typeof ticketBestellungen.$inferSelect

// ---------------------------------------------------------------------------
// Einlass — Scanner-Geräte (einzeln sperrbar) + Protokoll jedes Scans
// ---------------------------------------------------------------------------

export const einlassGeraete = pgTable('einlass_geraete', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  /** „Einlass 1", „Handy Tom" — steht im Protokoll und in „bereits eingelöst an …" */
  name:           varchar('name', { length: 60 }).notNull(),
  erstelltAt:     timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  zuletztAktivAt: timestamp('zuletzt_aktiv_at', { withTimezone: true }),
  /** Gesetzt = gesperrt: der Geräte-Token gilt ab sofort nicht mehr */
  widerrufenAt:   timestamp('widerrufen_at', { withTimezone: true }),
}, (t) => ({
  mandantIdx: index('einlass_geraete_mandant_idx').on(t.mandantId),
}))

// ---------------------------------------------------------------------------
// Gerätefreigabe — nur für Kassen im Internet (GERAETE_FREIGABE=true, services/geraete-freigabe.service.ts)
// ---------------------------------------------------------------------------

export const appGeraete = pgTable('app_geraete', {
  id:             uuid('id').primaryKey().defaultRandom(),
  mandantId:      uuid('mandant_id').notNull().references(() => mandanten.id),
  name:           varchar('name', { length: 60 }).notNull(),
  /** 'app' = Kasse/Kellner-App, 'kds' = Küchenbildschirm */
  art:            varchar('art', { length: 10 }).notNull().default('app'),
  erstelltAt:     timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  zuletztAktivAt: timestamp('zuletzt_aktiv_at', { withTimezone: true }),
  /** Gesetzt = gesperrt: keine Anmeldung mehr, laufende Anmeldungen gelten nicht mehr */
  widerrufenAt:   timestamp('widerrufen_at', { withTimezone: true }),
}, (t) => ({
  mandantIdx: index('app_geraete_mandant_idx').on(t.mandantId),
}))

/** Offene Einrichtungs-Codes (nur HMAC) — beim Einlösen gelöscht */
export const geraeteCodes = pgTable('geraete_codes', {
  id:         uuid('id').primaryKey().defaultRandom(),
  mandantId:  uuid('mandant_id').notNull().references(() => mandanten.id),
  name:       varchar('name', { length: 60 }).notNull(),
  art:        varchar('art', { length: 10 }).notNull().default('app'),
  codeHash:   varchar('code_hash', { length: 64 }).notNull(),
  gueltigBis: timestamp('gueltig_bis', { withTimezone: true }).notNull(),
}, (t) => ({
  hashUq: uniqueIndex('geraete_codes_hash_uq').on(t.codeHash),
}))

/** Schlüssel des Betriebssystems je freigegebenem Gerät (nur der öffentliche Teil) — services/geraete-schluessel.service.ts */
export const geraeteSchluessel = pgTable('geraete_schluessel', {
  geraetId:         uuid('geraet_id').primaryKey().references(() => appGeraete.id, { onDelete: 'cascade' }),
  mandantId:        uuid('mandant_id').notNull().references(() => mandanten.id),
  credentialId:     text('credential_id').notNull(),
  /** COSE-Schlüssel, base64url */
  publicKey:        text('public_key').notNull(),
  zaehler:          bigint('zaehler', { mode: 'number' }).notNull().default(0),
  erstelltAt:       timestamp('erstellt_at', { withTimezone: true }).notNull().defaultNow(),
  zuletztBenutztAt: timestamp('zuletzt_benutzt_at', { withTimezone: true }),
}, (t) => ({
  credentialUq: uniqueIndex('geraete_schluessel_credential_uq').on(t.credentialId),
}))

export const ticketEinlassLog = pgTable('ticket_einlass_log', {
  id:          uuid('id').primaryKey().defaultRandom(),
  mandantId:   uuid('mandant_id').notNull().references(() => mandanten.id),
  eventId:     uuid('event_id').notNull().references(() => ticketEvents.id, { onDelete: 'cascade' }),
  ticketId:    uuid('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
  geraetId:    uuid('geraet_id').references(() => einlassGeraete.id, { onDelete: 'set null' }),
  /** Snapshot des Gerätenamens (bleibt lesbar, auch wenn das Gerät gelöscht wird) */
  geraetName:  varchar('geraet_name', { length: 60 }),
  /** Erkannter Ticket-Code bzw. gekürzter Rohinhalt eines fremden QR-Codes */
  code:        varchar('code', { length: 64 }).notNull(),
  ergebnis:    varchar('ergebnis', { length: 30 }).notNull(),
  offline:     boolean('offline').notNull().default(false),
  zeitpunkt:   timestamp('zeitpunkt', { withTimezone: true }).notNull().defaultNow(),
  empfangenAt: timestamp('empfangen_at', { withTimezone: true }).notNull().defaultNow(),
  /** Offline-Scan: vom Gerät vergebene ID — macht das Nachreichen wiederholbar */
  scanId:          uuid('scan_id'),
  /** Offline-Scan: Entscheidung des Geräts ohne Verbindung (null = online geprüft) */
  lokalesErgebnis: varchar('lokales_ergebnis', { length: 30 }),
}, (t) => ({
  eventZeitIdx: index('ticket_einlass_log_event_zeit_idx').on(t.eventId, t.zeitpunkt),
  ticketIdx:    index('ticket_einlass_log_ticket_idx').on(t.ticketId),
  scanIdx:      uniqueIndex('ticket_einlass_log_scan_idx').on(t.scanId).where(sql`${t.scanId} IS NOT NULL`),
}))

export type EinlassGeraetRow    = typeof einlassGeraete.$inferSelect
export type TicketEinlassLogRow = typeof ticketEinlassLog.$inferSelect

// ---------------------------------------------------------------------------
// Aufträge vom Serviceportal: was diese Box schon ausgeführt (oder abgelehnt) hat.
// Zweck: jeder Auftrag läuft höchstens EINMAL (auch wenn das Portal ihn erneut ausliefert) und die Rückmeldung
// lässt sich wiederholen, falls sie das Portal nicht erreicht hat.
// ---------------------------------------------------------------------------

export const portalAuftraegeErledigt = pgTable('portal_auftraege_erledigt', {
  auftragId:       uuid('auftrag_id').primaryKey(),
  /** 'layout-anwenden' | 'bonierdrucker-anlegen' | 'kassen-benennen' | 'netz-scannen' | 'unbekannt' */
  art:             varchar('art', { length: 40 }).notNull(),
  mandantId:       uuid('mandant_id'),
  /** 'angewendet' | 'fehlgeschlagen' | 'abgelehnt' */
  status:          varchar('status', { length: 20 }).notNull(),
  zusammenfassung: varchar('zusammenfassung', { length: 500 }).notNull(),
  zeilen:          jsonb('zeilen').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** Nur beim Netzscan: die gefundenen Geräte (für eine erneute Rückmeldung) */
  geraete:         jsonb('geraete').$type<ScanGeraet[]>(),
  erledigtAm:      timestamp('erledigt_am', { withTimezone: true }).notNull().defaultNow(),
  /** Das Portal hat das Ergebnis angenommen */
  gemeldetAm:      timestamp('gemeldet_am', { withTimezone: true }),
})
