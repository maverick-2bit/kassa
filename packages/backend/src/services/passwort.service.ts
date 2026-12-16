/**
 * Passwort vergessen, Erstpasswort, eigenes Passwort ändern.
 *
 * - „Passwort vergessen": Einmal-Link per Mail (PASSWORT_LINK_MINUTEN gültig). Gespeichert wird nur der SHA-256 des
 *   Schlüssels; ein neuer Link ersetzt die alten desselben Kontos.
 * - Erstpasswort: Legt ein Admin ein Konto ohne Passwort an oder setzt es zurück, erzeugt die Kassa eines. Bei der
 *   nächsten Anmeldung mit E-Mail und Passwort muss der Benutzer ein eigenes setzen (users.passwort_aendern_pflicht).
 * - Jede Änderung beendet die übrigen Anmeldungen des Kontos (auth/sitzungs-grenze.ts).
 */

import { createHash, randomBytes, randomInt } from 'node:crypto'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { PASSWORT_LINK_MINUTEN, type PasswortAendernInput } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { passwortLinks, users } from '../db/schema.js'
import { setzeSitzungsGrenze } from '../auth/sitzungs-grenze.js'
import { hashPassword, verifyPassword } from './auth.service.js'

type UserRow = typeof users.$inferSelect

export class PasswortError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

/** PIN-only-Konten (Eventpersonal) haben eine interne Platzhalter-Adresse — dorthin geht keine Mail (user.service.ts) */
export function istPinKonto(email: string): boolean {
  return email.endsWith('@pin.kellner.lokal')
}

/** So viele Konten mit derselben E-Mail bekommen höchstens einen Link (wie die Anmeldung: auth.service.ts) */
const MAX_KONTEN_JE_EMAIL = 20

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Gut abtippbar (ohne 0/O, 1/l/I), in Vierergruppen: z. B. „kT7m-Q2xa-Hp9w" — rund 69 Bit Zufall */
const ZEICHEN = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function erzeugeErstPasswort(): string {
  const gruppe = () => Array.from({ length: 4 }, () => ZEICHEN[randomInt(ZEICHEN.length)]).join('')
  return [gruppe(), gruppe(), gruppe()].join('-')
}

/** Passwort neu setzen und alles nachziehen, was daran hängt — in einer Transaktion. */
async function speicherePasswort(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  userId: string,
  passwort: string,
  pflicht: boolean,
): Promise<UserRow> {
  return speichereHash(tx, userId, await hashPassword(passwort), pflicht)
}

async function speichereHash(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  userId: string,
  passwordHash: string,
  pflicht: boolean,
): Promise<UserRow> {
  const jetzt = new Date()
  const [row] = await tx.update(users).set({
    passwordHash,
    passwortAendernPflicht: pflicht,
    passwortGeaendertAm:    jetzt,
    updatedAt:              jetzt,
  }).where(eq(users.id, userId)).returning()
  if (!row) throw new PasswortError(404, 'Benutzer nicht gefunden')
  // Offene Links aus „Passwort vergessen" gelten nach jeder Änderung nicht mehr
  await tx.delete(passwortLinks).where(eq(passwortLinks.userId, userId))
  return row
}

// ---------------------------------------------------------------------------
// Passwort vergessen
// ---------------------------------------------------------------------------

export interface PasswortLink {
  user:       Pick<UserRow, 'id' | 'mandantId' | 'email' | 'name'>
  /** Geht in den Link der Mail — nirgends sonst gespeichert */
  schluessel: string
}

/**
 * Für jedes aktive Konto mit dieser E-Mail einen frischen Link anlegen (ältere desselben Kontos verfallen).
 * Leere Liste, wenn es die Adresse nicht gibt — der Aufrufer antwortet trotzdem gleich.
 */
export async function legeLinksAn(db: Db, email: string, jetzt = new Date()): Promise<PasswortLink[]> {
  const adresse = email.trim().toLowerCase()
  if (istPinKonto(adresse)) return []
  const konten = await db
    .select({ id: users.id, mandantId: users.mandantId, email: users.email, name: users.name })
    .from(users)
    .where(and(eq(users.email, adresse), eq(users.aktiv, true)))
    .limit(MAX_KONTEN_JE_EMAIL)

  const links: PasswortLink[] = []
  for (const user of konten) {
    const schluessel = randomBytes(32).toString('base64url')
    await db.transaction(async (tx) => {
      await tx.delete(passwortLinks).where(eq(passwortLinks.userId, user.id))
      await tx.insert(passwortLinks).values({
        userId:         user.id,
        schluesselHash: sha256(schluessel),
        gueltigBis:     new Date(jetzt.getTime() + PASSWORT_LINK_MINUTEN * 60_000),
      })
    })
    links.push({ user, schluessel })
  }
  return links
}

/** Passwort über den Link aus der Mail setzen. Der Link gilt danach nicht mehr. */
export async function setzePasswortMitLink(db: Db, schluessel: string, passwort: string): Promise<UserRow> {
  const ungueltig = new PasswortError(400, 'Der Link ist ungültig oder abgelaufen — bitte einen neuen anfordern')
  return db.transaction(async (tx) => {
    // Den Link atomar beanspruchen: zwei gleichzeitige Aufrufe mit demselben Link setzen nie beide ein Passwort
    const [link] = await tx.update(passwortLinks)
      .set({ verwendetAt: new Date() })
      .where(and(
        eq(passwortLinks.schluesselHash, sha256(schluessel)),
        isNull(passwortLinks.verwendetAt),
        gt(passwortLinks.gueltigBis, new Date()),
      ))
      .returning({ userId: passwortLinks.userId })
    if (!link) throw ungueltig

    const [user] = await tx.select().from(users).where(eq(users.id, link.userId)).limit(1)
    if (!user || !user.aktiv) throw ungueltig

    const row = await speicherePasswort(tx, user.id, passwort, false)
    setzeSitzungsGrenze(user.id, row.passwortGeaendertAm ?? new Date())
    return row
  })
}

// ---------------------------------------------------------------------------
// Eigenes Passwort ändern
// ---------------------------------------------------------------------------

/**
 * @param mitPflicht Die Anmeldung trägt die Änderungspflicht (Erstpasswort): dann fragt die Änderung nicht noch einmal
 *                   nach dem bisherigen Passwort — das wurde eben bei der Anmeldung geprüft.
 */
export async function aendereEigenesPasswort(
  db: Db,
  userId: string,
  mandantId: string,
  input: PasswortAendernInput,
  mitPflicht: boolean,
): Promise<UserRow> {
  const [user] = await db.select().from(users)
    .where(and(eq(users.id, userId), eq(users.mandantId, mandantId))).limit(1)
  if (!user || !user.aktiv) throw new PasswortError(404, 'Benutzer nicht gefunden')
  if (istPinKonto(user.email)) throw new PasswortError(400, 'Dieses Konto meldet sich nur mit PIN an')

  // 400 statt 401: die Oberfläche meldet bei 401 ab — ein Tippfehler soll nicht die Sitzung kosten
  const ohneAltes = mitPflicht && user.passwortAendernPflicht
  if (!ohneAltes) {
    if (!input.altesPasswort || !await verifyPassword(input.altesPasswort, user.passwordHash)) {
      throw new PasswortError(400, 'Das bisherige Passwort stimmt nicht')
    }
  }
  if (await verifyPassword(input.neuesPasswort, user.passwordHash)) {
    throw new PasswortError(400, 'Bitte ein anderes Passwort als das bisherige wählen')
  }

  const row = await db.transaction(tx => speicherePasswort(tx, user.id, input.neuesPasswort, false))
  setzeSitzungsGrenze(user.id, row.passwortGeaendertAm ?? new Date())
  return row
}

// ---------------------------------------------------------------------------
// Erstpasswort (Benutzerverwaltung)
// ---------------------------------------------------------------------------

/**
 * Ein Admin setzt das Passwort eines Kontos zurück: Die Kassa erzeugt ein Erstpasswort, das bei der nächsten Anmeldung
 * geändert werden muss. Die laufenden Anmeldungen des Kontos enden. Betreiber-Konten schützt der Aufrufer
 * (user.service.ts: pruefeBetreiberKonto) — er hat das Zielkonto ohnehin geladen.
 */
export async function vergibErstPasswort(db: Db, ziel: UserRow): Promise<{ row: UserRow; passwort: string }> {
  if (istPinKonto(ziel.email)) throw new PasswortError(400, 'Dieses Konto meldet sich nur mit PIN an — es hat kein Passwort')
  const passwort = erzeugeErstPasswort()
  const row = await db.transaction(tx => speicherePasswort(tx, ziel.id, passwort, true))
  setzeSitzungsGrenze(ziel.id, row.passwortGeaendertAm ?? new Date())
  return { row, passwort }
}


// ---------------------------------------------------------------------------
// Aufträge vom Serviceportal (PORTAL_BENUTZER_AKTIV)
// ---------------------------------------------------------------------------

/** Konto eines Betriebs, dessen Passwort sich aus der Ferne retten lässt: aktiv, mit E-Mail (kein PIN-Konto). */
async function rettbaresKonto(db: Db, mandantId: string, userId: string): Promise<UserRow> {
  const [user] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.mandantId, mandantId))).limit(1)
  if (!user) throw new PasswortError(404, 'Diesen Benutzer gibt es bei dem Betrieb nicht.')
  if (!user.aktiv) throw new PasswortError(409, 'Der Benutzer ist deaktiviert.')
  if (istPinKonto(user.email)) throw new PasswortError(400, 'Das Konto meldet sich nur mit PIN an und hat kein Passwort.')
  return user
}

/**
 * Passwort vom Serviceportal — es kommt nur als bcrypt-Hash. Wie „Passwort zurücksetzen" in der Benutzerverwaltung:
 * laufende Anmeldungen enden; mit `pflicht` muss die Person es bei der nächsten Anmeldung ändern.
 */
export async function setzeVorlaeufigenHash(db: Db, mandantId: string, userId: string, passwortHash: string, pflicht = true): Promise<UserRow> {
  await rettbaresKonto(db, mandantId, userId)
  return db.transaction(async (tx) => {
    const row = await speichereHash(tx, userId, passwortHash, pflicht)
    setzeSitzungsGrenze(userId, row.passwortGeaendertAm ?? new Date())
    return row
  })
}

/** Link „Neues Passwort festlegen" für genau dieses Konto (frühere Links des Kontos gelten nicht mehr). */
export async function legeLinkAnFuer(db: Db, mandantId: string, userId: string, jetzt = new Date()): Promise<PasswortLink> {
  const user = await rettbaresKonto(db, mandantId, userId)
  const schluessel = randomBytes(32).toString('base64url')
  await db.transaction(async (tx) => {
    await tx.delete(passwortLinks).where(eq(passwortLinks.userId, user.id))
    await tx.insert(passwortLinks).values({
      userId:         user.id,
      schluesselHash: sha256(schluessel),
      gueltigBis:     new Date(jetzt.getTime() + PASSWORT_LINK_MINUTEN * 60_000),
    })
  })
  return { user: { id: user.id, mandantId: user.mandantId, email: user.email, name: user.name }, schluessel }
}
