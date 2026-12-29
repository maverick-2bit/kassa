/**
 * Gemeinsames der Auftragsbelege: Vorgaben des Betriebs (Preisbasis, Nummernformat), nächste Nummer, Positionen
 * für den Beleg aufbereiten und die Lagerbuchung der Lieferscheine.
 */

import { and, between, eq, inArray, lt, sql } from 'drizzle-orm'
import {
  JAHRESNUMMER_AB,
  jahresnummernBereich,
  mitPreisbasis,
  type AngebotPosition,
  type BelegnummernFormat,
} from '@kassa/shared'
import { angebote, artikel, kundenauftraege, lieferscheine, mandanten, sammelrechnungen } from '../db/schema.js'
import { wienJetzt } from './auto-abschluss.service.js'
import { dekrementiereBestandteile, ladeRezepte, type DbOrTx } from './bestandteil.service.js'
import { bucheStornoLagerZurueck, bewerteStornoLager } from './storno-lager.service.js'

export interface Belegvorgaben {
  netto:  boolean
  format: BelegnummernFormat
}

export async function ladeBelegvorgaben(db: DbOrTx, mandantId: string): Promise<Belegvorgaben> {
  const [m] = await db
    .select({ netto: mandanten.auftragNettoPreise, format: mandanten.belegnummernFormat })
    .from(mandanten).where(eq(mandanten.id, mandantId)).limit(1)
  return { netto: m?.netto ?? false, format: m?.format === 'jahr' ? 'jahr' : 'laufend' }
}

const NUMMERNKREIS = {
  angebot:      { tabelle: angebote,         spalte: angebote.nummer,               mandant: angebote.mandantId },
  auftrag:      { tabelle: kundenauftraege,  spalte: kundenauftraege.nummer,        mandant: kundenauftraege.mandantId },
  lieferschein: { tabelle: lieferscheine,    spalte: lieferscheine.nummer,          mandant: lieferscheine.mandantId },
  rechnung:     { tabelle: sammelrechnungen, spalte: sammelrechnungen.nummer,       mandant: sammelrechnungen.mandantId },
  storno:       { tabelle: sammelrechnungen, spalte: sammelrechnungen.stornoNummer, mandant: sammelrechnungen.mandantId },
} as const

/** Nächste Nummer im Kreis: je Jahr (Wiener Kalender) neu ab 1 oder fortlaufend. Ein eindeutiger Index sichert ab. */
export async function naechsteBelegnummer(
  db: DbOrTx, mandantId: string, art: keyof typeof NUMMERNKREIS, format: BelegnummernFormat, jetzt = new Date(),
): Promise<number> {
  const { tabelle, spalte, mandant } = NUMMERNKREIS[art]
  const bereich = format === 'jahr' ? jahresnummernBereich(Number(wienJetzt(jetzt).datum.slice(0, 4))) : null
  const [r] = await db
    .select({ hoechste: sql<number | null>`MAX(${spalte})` })
    .from(tabelle)
    .where(and(eq(mandant, mandantId), bereich ? between(spalte, bereich.von, bereich.bis) : lt(spalte, JAHRESNUMMER_AB)))
  return (r?.hoechste ?? bereich?.von ?? 0) + 1
}

/** Positionen vom Client: Preisbasis des Betriebs, Artikelnummer ergänzen; Lieferbezug und Seriennummern setzt nur der Server. */
export async function bereitePositionenVor(
  db: DbOrTx, mandantId: string, positionen: AngebotPosition[], netto: boolean,
): Promise<AngebotPosition[]> {
  const ohneNummer = [...new Set(positionen.filter(p => p.artikelId && !p.artikelnummer).map(p => p.artikelId!))]
  const rows = ohneNummer.length === 0 ? [] : await db
    .select({ id: artikel.id, nummer: artikel.artikelnummer }).from(artikel)
    .where(and(eq(artikel.mandantId, mandantId), inArray(artikel.id, ohneNummer)))
  const nummern = new Map(rows.map(r => [r.id, r.nummer]))
  return positionen.map(({ auftragPos: _a, seriennummern: _s, ohneSeriennummer: _o, ...p }) => {
    const nummer = p.artikelnummer || (p.artikelId ? nummern.get(p.artikelId) : null)
    return mitPreisbasis({ ...p, ...(nummer ? { artikelnummer: nummer } : {}) }, netto)
  })
}

/** Artikelmengen eines Lieferscheins; der Lagerstand zählt ganze Stück */
function artikelMengen(positionen: AngebotPosition[]): { artikelId: string; menge: number }[] {
  const mengen = new Map<string, number>()
  for (const p of positionen) if (p.artikelId) mengen.set(p.artikelId, (mengen.get(p.artikelId) ?? 0) + p.menge)
  return [...mengen].map(([artikelId, menge]) => ({ artikelId, menge: Math.round(menge) })).filter(m => m.menge > 0)
}

/**
 * Ware verlässt mit dem Lieferschein das Lager (Artikel mit Lagerführung und Rohstoffe von Rezepturen). Der Bestand darf
 * unter 0 gehen: Dann fehlt ein Wareneingang, und mit dem Nachbuchen oder dem Storno stimmt er wieder.
 */
export async function bucheLieferungAb(tx: DbOrTx, mandantId: string, positionen: AngebotPosition[]): Promise<void> {
  const mengen = artikelMengen(positionen)
  if (mengen.length === 0) return
  for (const { artikelId, menge } of mengen) {
    await tx.update(artikel)
      .set({ lagerstandMenge: sql`COALESCE(${artikel.lagerstandMenge}, 0) - ${menge}`, updatedAt: new Date() })
      .where(and(eq(artikel.id, artikelId), eq(artikel.mandantId, mandantId), eq(artikel.lagerstandAktiv, true)))
  }
  await dekrementiereBestandteile(tx, mandantId, mengen, await ladeRezepte(tx, mandantId, mengen.map(m => m.artikelId)))
}

/** Storno des Lieferscheins: Die Ware war nie weg, also kommt alles zurück — auch Rohstoffe. */
export async function bucheLieferungZurueck(tx: DbOrTx, mandantId: string, positionen: AngebotPosition[]): Promise<void> {
  const mengen = artikelMengen(positionen).map(m => ({ ...m, bezeichnung: '' }))
  if (mengen.length === 0) return
  const bewertung = await bewerteStornoLager(tx, mandantId, mengen)
  await bucheStornoLagerZurueck(tx, mandantId, bewertung, new Set(bewertung.map(b => b.index)))
}
