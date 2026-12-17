/**
 * Datenbankschema des Serviceportals.
 *
 * Bewusst ohne Array- und Enum-Typen (wie beim Backend): postgres.js muss so keine Typ-OIDs abfragen.
 * Listen stehen als jsonb.
 */

import { sql } from 'drizzle-orm'
import {
  bigint, boolean, customType, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core'

/** Binärdaten (postgres.js liefert und nimmt Buffer) */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' })
import type { AuftragErgebnis, LayoutImport, PortalMeldung } from '@kassa/shared'

// ---------------------------------------------------------------------------
// Benutzer des Portals (Betreiber). Anmeldung mit Passwort UND Authenticator-App (TOTP).
// ---------------------------------------------------------------------------

export const portalBenutzer = pgTable('portal_benutzer', {
  id:           uuid('id').primaryKey().defaultRandom(),
  /** Kleingeschrieben gespeichert */
  email:        varchar('email', { length: 200 }).notNull(),
  passwortHash: varchar('passwort_hash', { length: 100 }).notNull(),
  /** AES-256-GCM-verschlüsseltes Base32-Geheimnis (siehe auth/verschluesselung.ts); null = noch keins */
  totpGeheimnis: varchar('totp_geheimnis', { length: 300 }),
  /** true erst, wenn der Benutzer einen Code aus der App bestätigt hat */
  totpAktiv:    boolean('totp_aktiv').notNull().default(false),
  /** Letzter benutzter 30-Sekunden-Schritt — derselbe Code gilt kein zweites Mal (Wiedereinspielung) */
  totpLetzterSchritt: bigint('totp_letzter_schritt', { mode: 'number' }),
  aktiv:        boolean('aktiv').notNull().default(true),
  fehlversuche: integer('fehlversuche').notNull().default(0),
  gesperrtBis:  timestamp('gesperrt_bis', { withTimezone: true }),
  letzterLogin: timestamp('letzter_login', { withTimezone: true }),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  emailIdx: uniqueIndex('portal_benutzer_email_idx').on(t.email),
}))

// ---------------------------------------------------------------------------
// Betriebe (Kunden) und ihre Boxen (eine Kassa-Installation beim Kunden)
// ---------------------------------------------------------------------------

export const portalBetriebe = pgTable('portal_betriebe', {
  id:        uuid('id').primaryKey().defaultRandom(),
  name:      varchar('name', { length: 200 }).notNull(),
  notiz:     varchar('notiz', { length: 2000 }),
  aktiv:     boolean('aktiv').notNull().default(true),
  /** Gebuchte Module (Vermerk), Liste von Modulnamen */
  module:    jsonb('module').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nameIdx: uniqueIndex('portal_betriebe_name_idx').on(t.name),
}))

export const portalBoxen = pgTable('portal_boxen', {
  id:         uuid('id').primaryKey().defaultRandom(),
  betriebId:  uuid('betrieb_id').notNull().references(() => portalBetriebe.id, { onDelete: 'cascade' }),
  name:       varchar('name', { length: 100 }).notNull(),
  /** SHA-256 des Tokens (hex). Das Token selbst speichert das Portal nie. */
  tokenHash:  varchar('token_hash', { length: 64 }).notNull(),
  /** Letzte vier Zeichen des Tokens — nur zum Wiedererkennen */
  tokenHinweis: varchar('token_hinweis', { length: 8 }).notNull(),
  aktiv:      boolean('aktiv').notNull().default(true),
  tokenErneuertAm: timestamp('token_erneuert_am', { withTimezone: true }),
  // Stand der letzten Meldung
  zuletztGesehen: timestamp('zuletzt_gesehen', { withTimezone: true }),
  version:    varchar('version', { length: 40 }),
  /** Letzte vollständige Meldung (vom Portal beim Empfang gegen das Schema geprüft) */
  meldung:    jsonb('meldung').$type<PortalMeldung>(),
  createdAt:  timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt:  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  tokenIdx:   uniqueIndex('portal_boxen_token_idx').on(t.tokenHash),
  betriebIdx: index('portal_boxen_betrieb_idx').on(t.betriebId),
}))

// ---------------------------------------------------------------------------
// Fehlerberichte der Boxen, je Box und Fehlergruppe zusammengezählt
// ---------------------------------------------------------------------------

export const portalFehler = pgTable('portal_fehler', {
  id:        uuid('id').primaryKey().defaultRandom(),
  boxId:     uuid('box_id').notNull().references(() => portalBoxen.id, { onDelete: 'cascade' }),
  hash:      varchar('hash', { length: 40 }).notNull(),
  name:      varchar('name', { length: 100 }).notNull(),
  meldung:   varchar('meldung', { length: 300 }).notNull(),
  route:     varchar('route', { length: 200 }),
  anzahl:    integer('anzahl').notNull(),
  ersterAm:  timestamp('erster_am', { withTimezone: true }).notNull(),
  letzterAm: timestamp('letzter_am', { withTimezone: true }).notNull(),
}, (t) => ({
  eindeutigIdx: uniqueIndex('portal_fehler_box_hash_idx').on(t.boxId, t.hash),
  letzterIdx:   index('portal_fehler_letzter_idx').on(t.boxId, t.letzterAm),
}))

// ---------------------------------------------------------------------------
// Alarme: ein Alarm ist ein Zustand mit Lebenslauf (erkannt → ausgelöst → behoben), kein einzelnes Ereignis.
// Identität: Box + Schlüssel (Code + Ziel, z. B. 'drucker|<Betrieb>/bonier/Küche'). Solange ein Alarm nicht behoben ist,
// gibt es je Box und Schlüssel genau eine Zeile.
// ---------------------------------------------------------------------------

export const portalAlarme = pgTable('portal_alarme', {
  id:         uuid('id').primaryKey().defaultRandom(),
  boxId:      uuid('box_id').notNull().references(() => portalBoxen.id, { onDelete: 'cascade' }),
  schluessel: varchar('schluessel', { length: 300 }).notNull(),
  code:       varchar('code', { length: 40 }).notNull(),
  ziel:       varchar('ziel', { length: 250 }),
  /** 'kritisch' | 'warnung' */
  stufe:      varchar('stufe', { length: 10 }).notNull(),
  /** Letzter bekannter Wortlaut */
  text:       varchar('text', { length: 400 }).notNull(),
  erkanntAm:  timestamp('erkannt_am', { withTimezone: true }).notNull(),
  /** Zuletzt in einer Bewertung als Problem gesehen — Grundlage der Schonfrist vor „behoben" */
  zuletztGesehenAm: timestamp('zuletzt_gesehen_am', { withTimezone: true }).notNull(),
  /** Benachrichtigung ausgelöst (null = noch in der Entprellung, oder noch nicht zustellbar) */
  ausgeloestAm: timestamp('ausgeloest_am', { withTimezone: true }),
  letzteBenachrichtigungAm: timestamp('letzte_benachrichtigung_am', { withTimezone: true }),
  quittiertAm:  timestamp('quittiert_am', { withTimezone: true }),
  quittiertVon: varchar('quittiert_von', { length: 200 }),
  behobenAm:    timestamp('behoben_am', { withTimezone: true }),
}, (t) => ({
  offenIdx: uniqueIndex('portal_alarme_offen_idx').on(t.boxId, t.schluessel).where(sql`${t.behobenAm} IS NULL`),
  boxIdx:   index('portal_alarme_box_idx').on(t.boxId, t.behobenAm),
}))

// ---------------------------------------------------------------------------
// Vorlagen (Grundstruktur eines Betriebs: Warengruppen, Artikel, Optionen) und Aufträge an die Boxen
// ---------------------------------------------------------------------------

export const portalVorlagen = pgTable('portal_vorlagen', {
  id:           uuid('id').primaryKey().defaultRandom(),
  name:         varchar('name', { length: 120 }).notNull(),
  beschreibung: varchar('beschreibung', { length: 500 }),
  /** Das Layout im Format des Layout-Imports der Kassa (Layout-Export einer fertigen Kassa) */
  layout:       jsonb('layout').$type<LayoutImport>().notNull(),
  gruppen:      integer('gruppen').notNull(),
  artikel:      integer('artikel').notNull(),
  createdAt:    timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  nameIdx: uniqueIndex('portal_vorlagen_name_idx').on(t.name),
}))

export const portalAuftraege = pgTable('portal_auftraege', {
  id:         uuid('id').primaryKey().defaultRandom(),
  boxId:      uuid('box_id').notNull().references(() => portalBoxen.id, { onDelete: 'cascade' }),
  /** Betrieb (Mandant) auf der Box */
  mandantId:  uuid('mandant_id').notNull(),
  art:        varchar('art', { length: 40 }).notNull(),
  /** Kurzbeschreibung für die Anzeige (enthält keine Daten, die nicht ohnehin im Portal stehen) */
  titel:      varchar('titel', { length: 300 }).notNull(),
  /** Der exakte, signierte Text (JSON eines PortalAuftrag) — wird unverändert an die Box ausgeliefert */
  inhalt:     text('inhalt').notNull(),
  signatur:   varchar('signatur', { length: 200 }).notNull(),
  /** 'offen' | 'abgeholt' | 'angewendet' | 'fehlgeschlagen' | 'abgelehnt' | 'abgelaufen' */
  status:     varchar('status', { length: 20 }).notNull().default('offen'),
  erstelltAm: timestamp('erstellt_am', { withTimezone: true }).notNull().defaultNow(),
  erstelltVon: varchar('erstellt_von', { length: 200 }).notNull(),
  gueltigBis: timestamp('gueltig_bis', { withTimezone: true }).notNull(),
  abgeholtAm: timestamp('abgeholt_am', { withTimezone: true }),
  erledigtAm: timestamp('erledigt_am', { withTimezone: true }),
  ergebnis:   jsonb('ergebnis').$type<AuftragErgebnis>(),
}, (t) => ({
  boxIdx: index('portal_auftraege_box_idx').on(t.boxId, t.status),
}))

// ---------------------------------------------------------------------------
// Archiv je Kasse: RKSV-Sonderbelege (mit PDF und QR-Inhalt) und DEP-Exporte (gepackt). Die Box lädt hoch; Sonderbelege
// bleiben, DEP-Exporte nur DEP_EXPORT_AUFBEWAHRUNG_TAGE (aufbewahrenBis).
// ---------------------------------------------------------------------------

export const portalArchiv = pgTable('portal_archiv', {
  id:          uuid('id').primaryKey().defaultRandom(),
  boxId:       uuid('box_id').notNull().references(() => portalBoxen.id, { onDelete: 'cascade' }),
  mandantId:   uuid('mandant_id').notNull(),
  kassenId:    varchar('kassen_id', { length: 40 }).notNull(),
  /** 'Startbeleg' | 'Nullbeleg' | 'Monatsbeleg' | 'Jahresbeleg' | 'Schlussbeleg' | 'dep7' */
  art:         varchar('art', { length: 20 }).notNull(),
  /** Beleg auf der Box (nur Sonderbelege) — je Box höchstens einmal */
  belegId:     uuid('beleg_id'),
  belegNummer: integer('beleg_nummer'),
  zeitpunkt:   timestamp('zeitpunkt', { withTimezone: true }).notNull(),
  maschinenlesbarerCode: text('maschinenlesbarer_code'),
  signaturAusgefallen:   boolean('signatur_ausgefallen'),
  /** 'automatisch' | 'portal' | 'kassa' */
  quelle:      varchar('quelle', { length: 20 }),
  /** Portal-Auftrag (DEP-Export) */
  auftragId:   uuid('auftrag_id'),
  anzahlBelege: integer('anzahl_belege'),
  dateiname:   varchar('dateiname', { length: 160 }).notNull(),
  mime:        varchar('mime', { length: 60 }).notNull(),
  groesse:     integer('groesse').notNull(),
  sha256:      varchar('sha256', { length: 64 }).notNull(),
  inhalt:      bytea('inhalt').notNull(),
  /** NULL = unbegrenzt */
  aufbewahrenBis: timestamp('aufbewahren_bis', { withTimezone: true }),
  erstelltAm:  timestamp('erstellt_am', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  kasseIdx: index('portal_archiv_kasse_idx').on(t.boxId, t.mandantId, t.kassenId, t.zeitpunkt),
  belegIdx: uniqueIndex('portal_archiv_beleg_idx').on(t.boxId, t.belegId),
}))
