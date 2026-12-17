/**
 * Automatischer Monatsbeleg (MONATSBELEG_AUTO, Standard an).
 *
 * Regeln (mit dem Betreiber abgestimmt, 2026-12-16):
 *  - Fällig am letzten Tag des Kalendermonats (Wiener Zeit) zur Uhrzeit des automatischen Tagesabschlusses der Kasse,
 *    wenn diese ab 12:00 liegt — sonst um 23:59. (Ein Abschluss nach Mitternacht läge schon im nächsten Monat.)
 *  - Im Dezember entsteht der Jahresbeleg (er ist der Monatsbeleg für Dezember) — danach mit der BMF-App prüfen.
 *  - Gibt es für den Monat schon einen Monats- oder Jahresbeleg (z. B. von Hand), entsteht keiner mehr.
 *  - War die Kassa zur Fälligkeit aus, holt der nächste Lauf den Beleg für den VORMONAT nach — aber nur, solange im
 *    neuen Monat noch kein Umsatz (Barzahlungs- oder Stornobeleg) gebucht ist. Sonst bleibt es eine Aufgabe für die
 *    Kassa (Protokoll); ein Monatsbeleg mitten im Folgemonat wäre irreführend.
 *  - Nur Kassen in Betrieb (status aktiv, mit Startbeleg vor Monatsende).
 *  - Idempotenz über kassen.letzter_monatsbeleg_monat (JJJJ-MM): je Monat höchstens ein automatischer Beleg.
 *  - Jeder so erstellte Beleg kommt ins Archiv (Ordner der Kasse + Serviceportal), Quelle „automatisch".
 */

import { and, eq, inArray, lt, notInArray, sql } from 'drizzle-orm'
import { ARCHIV_BELEG_TYPEN } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { belege, kassen } from '../db/schema.js'
import { erstelleJahresbeleg, erstelleMonatsbeleg, type BelegServiceDeps } from './beleg.service.js'
import { wienJetzt } from './auto-abschluss.service.js'
import { archiviereBeleg, type ArchivConfig } from './sonderbeleg-archiv.service.js'

type Logger = {
  info:  (msg: string) => void
  warn?: (obj: unknown, msg: string) => void
  error: (obj: unknown, msg: string) => void
}

export interface MonatsbelegErgebnis {
  kasseId:   string
  kassenId:  string
  monat:     string
  belegTyp:  'Monatsbeleg' | 'Jahresbeleg'
  /** 'erstellt' | 'vorhanden' (schon von Hand) | 'umsatz-im-folgemonat' (nicht nachgeholt) | 'fehler' */
  ausgang:   'erstellt' | 'vorhanden' | 'umsatz-im-folgemonat' | 'fehler'
  belegNummer?: number
  nachgeholt: boolean
}

/** Nach einem Fehler (z. B. Signatureinheit nicht erreichbar) erst nach dieser Pause wieder versuchen */
const FEHLER_PAUSE_MS = 15 * 60_000
const fehlerSeit = new Map<string, number>()
const gewarnt = new Set<string>()

/** Nur für Tests: Merker zurücksetzen */
export function setzeMonatsbelegMerkerZurueck(): void {
  fehlerSeit.clear()
  gewarnt.clear()
}

export function letzterTagDesMonats(datum: string): string {
  const [j, m] = datum.split('-').map(Number) as [number, number]
  const tage = new Date(Date.UTC(j, m, 0)).getUTCDate()
  return `${datum.slice(0, 7)}-${String(tage).padStart(2, '0')}`
}

export function vormonat(monat: string): string {
  const [j, m] = monat.split('-').map(Number) as [number, number]
  return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, '0')}`
}

/** Uhrzeit, ab der der Monatsbeleg am Monatsletzten fällig ist */
export function faelligUm(autoAbschlussUhrzeit: string | null): string {
  return autoAbschlussUhrzeit && autoAbschlussUhrzeit >= '12:00' ? autoAbschlussUhrzeit : '23:59'
}

const wienMonat = (spalte: typeof belege.belegDatum) => sql<string>`to_char(${spalte} AT TIME ZONE 'Europe/Vienna', 'YYYY-MM')`

/**
 * Prüft alle Kassen und erstellt fällige Monats-/Jahresbelege. Mit festem `jetzt` deterministisch testbar.
 */
export async function fuehreFaelligeMonatsbelegeDurch(
  db: Db, belegDeps: BelegServiceDeps, config: Pick<ArchivConfig, 'DEP_BACKUP_DIR'>, jetzt: Date, log?: Logger,
): Promise<MonatsbelegErgebnis[]> {
  const { datum, hm } = wienJetzt(jetzt)
  const laufenderMonat = datum.slice(0, 7)
  const amMonatsletzten = datum === letzterTagDesMonats(datum)

  const kandidaten = await db.select({
    id: kassen.id, kassenId: kassen.kassenId, mandantId: kassen.mandantId,
    autoAbschlussUhrzeit: kassen.autoAbschlussUhrzeit, letzterMonat: kassen.letzterMonatsbelegMonat,
  }).from(kassen).where(eq(kassen.status, 'aktiv'))

  const ergebnisse: MonatsbelegErgebnis[] = []
  for (const k of kandidaten) {
    const jetztFaellig = amMonatsletzten && hm >= faelligUm(k.autoAbschlussUhrzeit)
    const monat = jetztFaellig ? laufenderMonat : vormonat(laufenderMonat)
    const nachgeholt = !jetztFaellig
    if (k.letzterMonat && k.letzterMonat >= monat) continue

    const fehler = fehlerSeit.get(k.id)
    if (fehler && jetzt.getTime() - fehler < FEHLER_PAUSE_MS) continue

    // In Betrieb in diesem Monat: Startbeleg bis Ende des Monats
    const [start] = await db.select({ id: belege.id }).from(belege).where(and(
      eq(belege.kasseId, k.id), eq(belege.belegTyp, 'Startbeleg'), sql`${wienMonat(belege.belegDatum)} <= ${monat}`,
    )).limit(1)
    if (!start) continue

    const belegTyp = monat.endsWith('-12') ? 'Jahresbeleg' as const : 'Monatsbeleg' as const
    const basis = { kasseId: k.id, kassenId: k.kassenId, monat, belegTyp, nachgeholt }

    // Schon vorhanden (von Hand)? Im laufenden Monat zählt ein Monatsbeleg nur, wenn er am Monatsletzten entstand oder
    // nach Umsatz dieses Monats — ein am Monatsanfang nachgeholter Beleg für den VORMONAT zählt hier nicht.
    const [vorhanden] = await db.select({ id: belege.id }).from(belege).where(and(
      eq(belege.kasseId, k.id), inArray(belege.belegTyp, ['Monatsbeleg', 'Jahresbeleg']),
      sql`${wienMonat(belege.belegDatum)} = ${monat}`,
      nachgeholt ? sql`true` : sql`(
        to_char(${belege.belegDatum} AT TIME ZONE 'Europe/Vienna', 'YYYY-MM-DD') = ${datum}
        OR EXISTS (SELECT 1 FROM belege u WHERE u.kasse_id = ${k.id} AND u.beleg_typ NOT IN (${sql.raw(ARCHIV_BELEG_TYPEN.map(t => `'${t}'`).join(', '))})
                   AND to_char(u.beleg_datum AT TIME ZONE 'Europe/Vienna', 'YYYY-MM') = ${monat} AND u.beleg_datum < ${belege.belegDatum}))`,
    )).limit(1)
    if (vorhanden) {
      await db.update(kassen).set({ letzterMonatsbelegMonat: monat }).where(eq(kassen.id, k.id))
      ergebnisse.push({ ...basis, ausgang: 'vorhanden' })
      continue
    }

    if (nachgeholt) {
      // Nicht nachholen, wenn im laufenden Monat schon Umsatz gebucht ist
      const [umsatz] = await db.select({ id: belege.id }).from(belege).where(and(
        eq(belege.kasseId, k.id), notInArray(belege.belegTyp, [...ARCHIV_BELEG_TYPEN]),
        sql`${wienMonat(belege.belegDatum)} = ${laufenderMonat}`,
      )).limit(1)
      if (umsatz) {
        const merker = `${k.id}/${monat}`
        if (!gewarnt.has(merker)) {
          gewarnt.add(merker)
          log?.warn?.({ kasseId: k.id, monat }, `Kasse ${k.kassenId}: ${belegTyp} für ${monat} fehlt und wird nicht automatisch nachgeholt — im neuen Monat ist schon Umsatz gebucht. Bitte an der Kassa prüfen.`)
        }
        ergebnisse.push({ ...basis, ausgang: 'umsatz-im-folgemonat' })
        continue
      }
      // Ein in DIESEM Monat schon nachgeholter Beleg zählt (sonst entstünde jede Minute einer)
      const [schonNachgeholt] = await db.select({ id: belege.id }).from(belege).where(and(
        eq(belege.kasseId, k.id), inArray(belege.belegTyp, ['Monatsbeleg', 'Jahresbeleg']),
        sql`${wienMonat(belege.belegDatum)} = ${laufenderMonat}`, lt(belege.belegDatum, jetzt),
      )).limit(1)
      if (schonNachgeholt) {
        await db.update(kassen).set({ letzterMonatsbelegMonat: monat }).where(eq(kassen.id, k.id))
        ergebnisse.push({ ...basis, ausgang: 'vorhanden' })
        continue
      }
    }

    try {
      const beleg = belegTyp === 'Jahresbeleg'
        ? await erstelleJahresbeleg({ kasseId: k.id }, belegDeps)
        : await erstelleMonatsbeleg({ kasseId: k.id }, belegDeps)
      await db.update(kassen).set({ letzterMonatsbelegMonat: monat }).where(eq(kassen.id, k.id))
      fehlerSeit.delete(k.id)
      await archiviereBeleg(db, config, beleg.id, 'automatisch', log)
      log?.info(`${belegTyp} automatisch erstellt: Kasse ${k.kassenId}, ${monat}, Nr. ${beleg.belegNummer}${nachgeholt ? ' (nachgeholt)' : ''}`)
      ergebnisse.push({ ...basis, ausgang: 'erstellt', belegNummer: beleg.belegNummer })
    } catch (err) {
      fehlerSeit.set(k.id, jetzt.getTime())
      log?.error({ err, kasseId: k.id }, `${belegTyp} für Kasse ${k.kassenId} (${monat}) konnte nicht erstellt werden — neuer Versuch in 15 Minuten`)
      ergebnisse.push({ ...basis, ausgang: 'fehler' })
    }
  }
  return ergebnisse
}
