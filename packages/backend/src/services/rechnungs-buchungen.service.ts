/**
 * Rechnungen aus dem Angebotszweig (Angebot → Lieferschein → Rechnung) als Buchungen für Umsatzbericht und BMD-Export.
 *
 * Sie haben keinen Kassenbeleg und fehlen deshalb in allem, was nur `belege` liest. Jede Rechnung zählt an ihrem
 * Rechnungsdatum, ihr Storno mit negativen Beträgen am Tag des Stornos — eine Rechnung vom Dezember, im Jänner
 * storniert, bleibt also im Dezember stehen. Tage sind Kalendertage (Wien): Das Rechnungsdatum steht auf dem Papier,
 * ein verschobener Tagesbeginn der Gastronomie gilt dafür nicht.
 *
 * Kasse: Eine Rechnung zählt genau einmal, bei der Kasse ihres ersten Lieferscheins. Die Exporte je Kasse ergeben
 * damit zusammen jede Rechnung ohne Dopplung.
 */

import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import {
  MWST_LABELS,
  berechneSteueraufteilungVonPositionen,
  formatBelegnummer,
  type AngebotPosition,
  type BerichtRechnungen,
  type KundeSnapshot,
  type LiferscheinResponse,
  type MwStZeile,
  type RechnungsBuchung,
} from '@kassa/shared'
import type { Db } from '../db/client.js'
import { datumsBereich } from '../db/datum.js'
import { lieferscheine, sammelrechnungen } from '../db/schema.js'

const WIENER_TAG = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' })

/** Steuer je Satz — dieselbe Rechnung wie auf dem A4-Ausdruck, damit Buchhaltung und Papier auf den Cent stimmen. */
function steuerJeSatz(positionen: AngebotPosition[]): MwStZeile[] {
  const saetze = [...new Set(positionen.map(p => p.mwstSatz))]
  return saetze.flatMap(satz =>
    berechneSteueraufteilungVonPositionen(positionen.filter(p => p.mwstSatz === satz)).map(z => ({
      satzKey: satz, label: MWST_LABELS[satz], bruttoCent: z.bruttoCent, nettoCent: z.nettoCent, ustCent: z.ustCent,
    })))
}

const summe = (zeilen: { bruttoCent: number; nettoCent: number; ustCent: number }[]) => ({
  bruttoCent: zeilen.reduce((s, z) => s + z.bruttoCent, 0),
  nettoCent:  zeilen.reduce((s, z) => s + z.nettoCent, 0),
  ustCent:    zeilen.reduce((s, z) => s + z.ustCent, 0),
})

/** Vorzeichen drehen, ohne aus 0 ein -0 zu machen */
const minus = (n: number) => (n === 0 ? 0 : -n)

export async function holeRechnungsBuchungen(
  db: Db, mandantId: string, kasseIds: string[], von: string, bis: string,
): Promise<RechnungsBuchung[]> {
  const rechnungen = await db.select().from(sammelrechnungen)
    .where(and(
      eq(sammelrechnungen.mandantId, mandantId),
      or(
        datumsBereich(sql`${sammelrechnungen.datum}`, von, bis),
        datumsBereich(sql`${sammelrechnungen.storniertAm}`, von, bis),
      ),
    ))
    .orderBy(asc(sammelrechnungen.nummer))
  if (rechnungen.length === 0) return []

  const lsIds = [...new Set(rechnungen.flatMap(r => r.lieferscheinIds as string[]))]
  const lsRows = lsIds.length === 0 ? [] : await db
    .select({ id: lieferscheine.id, nummer: lieferscheine.nummer, kasseId: lieferscheine.kasseId, positionen: lieferscheine.positionen })
    .from(lieferscheine)
    .where(and(eq(lieferscheine.mandantId, mandantId), inArray(lieferscheine.id, lsIds)))
  const lsNachId = new Map(lsRows.map(l => [l.id, l]))

  const erlaubt    = new Set(kasseIds)
  const imZeitraum = (d: Date) => { const tag = WIENER_TAG.format(d); return tag >= von && tag <= bis }

  const buchungen: RechnungsBuchung[] = []
  for (const r of rechnungen) {
    const ls = (r.lieferscheinIds as string[]).flatMap(id => lsNachId.get(id) ?? []).sort((a, b) => a.nummer - b.nummer)
    if (!ls[0] || !erlaubt.has(ls[0].kasseId)) continue

    // Nach dem Storno korrigierte Lieferscheine: gebucht bleibt, was auf der stornierten Rechnung stand
    const inhalt = (r.lieferscheineSnapshot as LiferscheinResponse[] | null) ?? ls
    const mwst  = steuerJeSatz(inhalt.flatMap(l => l.positionen as AngebotPosition[]))
    const kunde = (r.kundeSnapshot as KundeSnapshot | null)?.bezeichnung
    const basis = kunde ? { kunde } : {}

    if (imZeitraum(r.datum)) {
      buchungen.push({ nummer: formatBelegnummer('rechnung', r.nummer), art: 'rechnung', datum: r.datum.toISOString(), ...basis, ...summe(mwst), mwst })
    }
    if (r.storniertAm && imZeitraum(r.storniertAm)) {
      const negativ = mwst.map(z => ({
        ...z, bruttoCent: minus(z.bruttoCent), nettoCent: minus(z.nettoCent), ustCent: minus(z.ustCent),
      }))
      buchungen.push({
        nummer: formatBelegnummer('storno', r.stornoNummer ?? 0), art: 'storno', datum: r.storniertAm.toISOString(), ...basis, ...summe(negativ), mwst: negativ,
      })
    }
  }
  return buchungen.sort((a, b) => a.datum.localeCompare(b.datum))
}

/** Summen über alle Buchungen. Netto und Steuer werden je Rechnung addiert, nicht aus der Gesamtsumme neu gerechnet. */
export function summiereRechnungen(buchungen: RechnungsBuchung[]): BerichtRechnungen {
  const jeSatz = new Map<string, MwStZeile>()
  for (const z of buchungen.flatMap(b => b.mwst)) {
    const bisher = jeSatz.get(z.satzKey)
    jeSatz.set(z.satzKey, bisher ? { ...bisher, ...summe([bisher, z]) } : { ...z })
  }
  return {
    ...summe(buchungen),
    mwst: [...jeSatz.values()].filter(z => z.bruttoCent !== 0 || z.ustCent !== 0),
    buchungen,
  }
}
