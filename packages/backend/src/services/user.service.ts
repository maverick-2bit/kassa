import bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import type { Berechtigung, User as PublicUser, UserCreateInput, UserUpdateInput } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { istAktiverBetreiber } from '../auth/betreiber.js'
import { kassen, mandanten, userKassen, users } from '../db/schema.js'
import { setzeSitzungsGrenze } from '../auth/sitzungs-grenze.js'
import { hashPassword, userZuDto } from './auth.service.js'
import { erzeugeErstPasswort, vergibErstPasswort } from './passwort.service.js'
import { alsPinLaenge } from './pin-laenge.js'

const BCRYPT_COST = 10

export class UserError extends Error {
  constructor(public readonly httpStatus: number, message: string) {
    super(message)
  }
}

export interface UserServiceDeps { db: Db }

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Die zugeordneten Kassen müssen dem Mandanten gehören. user_kassen kennt keinen
 * Mandanten: eine fremde Kasse wurde klaglos zugeordnet (und stand dann in der
 * Login-Antwort des Benutzers), eine unbekannte scheiterte erst am FK (500).
 * Liefert die Kassen ohne Doppelte — ein doppeltes Paar verletzte den Primärschlüssel.
 */
async function pruefeKassenDesMandanten(db: Db, kassenIds: string[], mandantId: string): Promise<string[]> {
  const ids = [...new Set(kassenIds)]
  if (ids.length === 0) return ids
  const eigene = await db
    .select({ id: kassen.id })
    .from(kassen)
    .where(and(inArray(kassen.id, ids), eq(kassen.mandantId, mandantId)))
  if (eigene.length !== ids.length) throw new UserError(404, 'Kasse nicht gefunden')
  return ids
}

async function setzeKassenZuordnung(tx: Tx, userId: string, kassenIds: string[]): Promise<void> {
  await tx.delete(userKassen).where(eq(userKassen.userId, userId))
  if (kassenIds.length > 0) {
    await tx.insert(userKassen).values(kassenIds.map(kasseId => ({ userId, kasseId })))
  }
}

/**
 * Neue PINs müssen die Länge des Betriebs haben (4 oder 6 Ziffern) — eine PIN
 * in der anderen Länge wäre sofort ungültig, weil die Prüfungen sie ignorieren.
 */
async function pruefePinLaengeDesBetriebs(db: Db, pin: string, mandantId: string): Promise<void> {
  const [m] = await db
    .select({ pinLaenge: mandanten.pinLaenge })
    .from(mandanten)
    .where(eq(mandanten.id, mandantId))
    .limit(1)
  const laenge = alsPinLaenge(m?.pinLaenge)
  if (pin.length !== laenge) {
    throw new UserError(400, `PIN muss ${laenge} Ziffern haben (Einstellung des Betriebs)`)
  }
}

/**
 * PIN ist pro Mandant eindeutig — bei der PIN-Eingabe muss eindeutig ein User
 * identifizierbar sein. Wird bcrypt-verglichen, da Hashes nicht direkt vergleichbar.
 * Nur PINs derselben Länge können gleich sein.
 */
async function pruefePinEindeutig(
  db: Db,
  pin: string,
  mandantId: string,
  ausnehmenUserId?: string,
): Promise<void> {
  const basis = and(
    eq(users.mandantId, mandantId), eq(users.aktiv, true), isNotNull(users.pinHash),
    eq(users.pinLaenge, pin.length),
  )
  const where = ausnehmenUserId ? and(basis, ne(users.id, ausnehmenUserId)) : basis

  const kandidaten = await db.select({ id: users.id, pinHash: users.pinHash }).from(users).where(where)

  for (const u of kandidaten) {
    if (u.pinHash && await bcrypt.compare(pin, u.pinHash)) {
      throw new UserError(409, 'Dieser PIN ist bereits vergeben — PINs müssen eindeutig sein')
    }
  }
}

/**
 * Betreiber-Konten schützen. Wer ein Konto ändern darf (Passwort, PIN, E-Mail), kann sich
 * danach als dieses Konto anmelden — ohne diese Prüfung machte sich jeder andere Admin des
 * Betreiber-Mandanten per Passwort-Reset selbst zum Betreiber. Darum: das Konto eines
 * Betreibers ändert nur ein Betreiber, und der letzte aktive Betreiber bleibt aktiv (sonst
 * könnte niemand mehr aktualisieren oder sichern).
 *
 * Fragt die Datenbank nur, wenn das Zielkonto Betreiber ist — der Normalfall kostet nichts.
 */
export async function pruefeBetreiberKonto(
  db:          Db,
  ziel:        typeof users.$inferSelect,
  anfragerId:  string | undefined,
  mandantId:   string,
  deaktiviert: boolean,
): Promise<void> {
  if (ziel.istBetreiber !== true) return
  if (!anfragerId || !(await istAktiverBetreiber(db, anfragerId, mandantId))) {
    throw new UserError(403, 'Das Konto eines Betreibers kann nur ein Betreiber ändern')
  }
  if (!deaktiviert) return
  const [anderer] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(
      eq(users.istBetreiber, true), eq(users.aktiv, true), eq(users.rolle, 'admin'), ne(users.id, ziel.id),
    ))
    .limit(1)
  if (!anderer) throw new UserError(409, 'Der letzte Betreiber kann nicht deaktiviert werden')
}

/**
 * E-Mail ist je Betrieb eindeutig (Unique-Index users_mandant_email_idx) — dieselbe Adresse darf in mehreren Mandanten
 * vorkommen, die Anmeldung unterscheidet sie am Passwort bzw. per Betriebs-Auswahl. Vorab prüfen, sonst meldet erst
 * der Index die Kollision und der Admin sieht nur einen Serverfehler. Erwartet die E-Mail kleingeschrieben.
 */
async function pruefeEmailFrei(db: Db, mandantId: string, email: string, ausnehmenUserId?: string): Promise<void> {
  const where = ausnehmenUserId
    ? and(eq(users.mandantId, mandantId), eq(users.email, email), ne(users.id, ausnehmenUserId))
    : and(eq(users.mandantId, mandantId), eq(users.email, email))

  const [vergeben] = await db.select({ id: users.id }).from(users).where(where).limit(1)
  if (vergeben) throw new UserError(409, 'E-Mail bereits vergeben')
}
export async function listUsers(mandantId: string, deps: UserServiceDeps): Promise<PublicUser[]> {
  const rows = await deps.db
    .select()
    .from(users)
    .where(eq(users.mandantId, mandantId))
    .orderBy(users.createdAt)
  return Promise.all(rows.map(r => userZuDto(r, deps.db)))
}

export async function createUser(
  input: UserCreateInput,
  mandantId: string,
  deps: UserServiceDeps,
): Promise<{ user: PublicUser; erstPasswort?: string }> {
  // PIN-only-Kellner (Eventpersonal): ohne E-Mail/Passwort bekommt das Konto
  // eine nicht erratbare interne Platzhalter-Adresse und ein Zufallspasswort —
  // der E-Mail-Login ist damit faktisch unmöglich, der Zugang läuft NUR über
  // den PIN am Handy. Platzhalter statt nullable-Spalte: die E-Mail ist überall
  // NOT NULL + eindeutig verdrahtet, und ihr Wert ist für den Betrieb unsichtbar.
  const email = (input.email ?? `${randomBytes(9).toString('hex')}@pin.kellner.lokal`).toLowerCase()
  // Mit E-Mail, aber ohne Passwort: die Kassa erzeugt ein Erstpasswort, das bei der ersten Anmeldung zu ändern ist
  const erstPasswort = input.email && !input.passwort ? erzeugeErstPasswort() : undefined
  const passwort = input.passwort ?? erstPasswort ?? randomBytes(24).toString('hex')

  await pruefeEmailFrei(deps.db, mandantId, email)

  if (input.pin) {
    await pruefePinLaengeDesBetriebs(deps.db, input.pin, mandantId)
    await pruefePinEindeutig(deps.db, input.pin, mandantId)
  }

  const kassenIds = await pruefeKassenDesMandanten(deps.db, input.kassenIds, mandantId)

  const passwordHash = await hashPassword(passwort)
  const pinHash      = input.pin ? await bcrypt.hash(input.pin, BCRYPT_COST) : null

  const berechtigungen: Berechtigung[] = input.rolle === 'admin' ? [] : input.berechtigungen

  // Benutzer und Zuordnung gemeinsam — scheitert die Zuordnung, bleibt kein
  // Benutzer ohne Kassen zurück
  const row = await deps.db.transaction(async (tx) => {
    const [neu] = await tx
      .insert(users)
      .values({
        mandantId,
        email,
        passwordHash,
        pinHash,
        ...(input.pin ? { pinLaenge: input.pin.length } : {}),
        name:           input.name,
        rolle:          input.rolle,
        berechtigungen,
        aktiv:          true,
        passwortAendernPflicht: erstPasswort !== undefined,
      })
      .returning()
    if (!neu) throw new UserError(500, 'User konnte nicht angelegt werden')

    await setzeKassenZuordnung(tx, neu.id, kassenIds)
    return neu
  })

  const user = await userZuDto(row, deps.db)
  return erstPasswort ? { user, erstPasswort } : { user }
}

export async function updateUser(
  id: string,
  input: UserUpdateInput,
  mandantId: string,
  deps: UserServiceDeps,
  /** Wer ändert (Token-Subjekt) — nötig, um Betreiber-Konten zu schützen */
  anfragerId?: string,
): Promise<PublicUser> {
  const [existing] = await deps.db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.mandantId, mandantId)))
    .limit(1)
  if (!existing) throw new UserError(404, 'Benutzer nicht gefunden')

  await pruefeBetreiberKonto(deps.db, existing, anfragerId, mandantId, input.aktiv === false)

  // Vor jeder Änderung prüfen: mit fremder Kasse bleibt der Benutzer ganz unverändert
  const kassenIds = input.kassenIds === undefined
    ? undefined
    : await pruefeKassenDesMandanten(deps.db, input.kassenIds, mandantId)

  const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() }

  if (input.name      !== undefined) updates.name           = input.name
  if (input.email     !== undefined) updates.email          = input.email.toLowerCase()
  // Vergibt ein Admin einem ANDEREN Konto ein Passwort, muss dieses es bei der nächsten Anmeldung ändern — und seine
  // laufenden Anmeldungen enden. Das eigene Passwort ändert man über „Passwort ändern" (passwort.service.ts).
  const fremdesPasswort = input.passwort !== undefined && id !== anfragerId
  if (input.passwort  !== undefined) {
    updates.passwordHash          = await hashPassword(input.passwort)
    updates.passwortAendernPflicht = fremdesPasswort
    updates.passwortGeaendertAm    = new Date()
  }
  if (input.aktiv     !== undefined) updates.aktiv          = input.aktiv
  if (input.berechtigungen !== undefined) {
    updates.berechtigungen = existing.rolle === 'admin' ? [] : input.berechtigungen
  }

  // E-Mail: die eigene (auch unverändert mitgeschickte) zählt nicht als vergeben
  if (updates.email !== undefined) await pruefeEmailFrei(deps.db, mandantId, updates.email, id)

  // PIN: null = PIN entfernen, string = neuen PIN setzen
  if (input.pin !== undefined) {
    if (input.pin !== null) {
      await pruefePinLaengeDesBetriebs(deps.db, input.pin, mandantId)
      await pruefePinEindeutig(deps.db, input.pin, mandantId, id)
      updates.pinLaenge = input.pin.length
    }
    updates.pinHash = input.pin === null ? null : await bcrypt.hash(input.pin, BCRYPT_COST)
  }

  // Benutzer und Zuordnung gemeinsam — scheitert die neue Zuordnung, bleiben die
  // alte und die übrigen Felder stehen
  const row = await deps.db.transaction(async (tx) => {
    const [geaendert] = await tx
      .update(users)
      .set(updates)
      .where(eq(users.id, id))
      .returning()
    if (!geaendert) throw new UserError(500, 'Update fehlgeschlagen')

    if (kassenIds !== undefined) await setzeKassenZuordnung(tx, id, kassenIds)
    return geaendert
  })
  if (fremdesPasswort) setzeSitzungsGrenze(id, row.passwortGeaendertAm ?? new Date())

  return userZuDto(row, deps.db)
}

/**
 * „Passwort zurücksetzen" in der Benutzerverwaltung: neues Erstpasswort, Änderungspflicht, laufende Anmeldungen enden.
 * Das eigene Konto setzt man so nicht zurück (dafür gibt es „Passwort ändern"), Betreiber-Konten nur ein Betreiber.
 */
export async function setzePasswortZurueck(
  id: string,
  mandantId: string,
  anfragerId: string,
  deps: UserServiceDeps,
): Promise<{ user: PublicUser; passwort: string }> {
  if (id === anfragerId) throw new UserError(400, 'Das eigene Passwort bitte über „Passwort ändern" setzen')
  const [ziel] = await deps.db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.mandantId, mandantId)))
    .limit(1)
  if (!ziel) throw new UserError(404, 'Benutzer nicht gefunden')
  if (!ziel.aktiv) throw new UserError(409, 'Der Benutzer ist deaktiviert')
  await pruefeBetreiberKonto(deps.db, ziel, anfragerId, mandantId, false)

  const { row, passwort } = await vergibErstPasswort(deps.db, ziel)
  return { user: await userZuDto(row, deps.db), passwort }
}

export async function deactivateUser(
  id: string,
  mandantId: string,
  requestingUserId: string,
  deps: UserServiceDeps,
): Promise<PublicUser> {
  if (id === requestingUserId) throw new UserError(400, 'Eigenes Konto kann nicht deaktiviert werden')

  const [existing] = await deps.db
    .select()
    .from(users)
    .where(and(eq(users.id, id), eq(users.mandantId, mandantId)))
    .limit(1)
  if (!existing) throw new UserError(404, 'Benutzer nicht gefunden')

  await pruefeBetreiberKonto(deps.db, existing, requestingUserId, mandantId, true)

  const [row] = await deps.db
    .update(users)
    .set({ aktiv: false, updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning()
  if (!row) throw new UserError(500, 'Deaktivierung fehlgeschlagen')

  return userZuDto(row, deps.db)
}
