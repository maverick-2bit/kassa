/**
 * Suche über alle Auftragsbelege und über Seriennummern — serverseitig, also über den ganzen Bestand und nicht nur
 * über die zuletzt geladenen Belege. Treffer: Belegnummer, Kunde, Bezeichnung/Artikelnummer/Zusatz, Seriennummer, Notiz.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  belegsumme,
  formatBelegnummer,
  JAHRESNUMMER_AB,
  type AngebotPosition,
  type AuftragsbelegArt,
  type BelegSucheTreffer,
  type SeriennummerTreffer,
} from '@kassa/shared'
import type { Db } from '../db/client.js'

const JE_ART = 60

/** % _ und \ wörtlich suchen */
const muster = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`

/**
 * Aufgedruckte Nummer → gespeicherte Nummer: „R2027001", „SR-0012" oder nur „12". Nennt die Eingabe ein Kürzel, gilt
 * sie nur für die passende Belegart.
 */
export function deuteBelegnummer(eingabe: string, art: AuftragsbelegArt): number | null {
  const m = /^([A-Z]*)[-\s]*(\d{1,10})$/.exec(eingabe.trim().toUpperCase())
  if (!m) return null
  const [, kuerzel, ziffern] = m as unknown as [string, string, string]
  const nummer = Number(ziffern)
  const jahr   = ziffern.length >= 7 && /^(19|20|21)/.test(ziffern)
    ? Number(ziffern.slice(0, 4)) * 100_000 + Number(ziffern.slice(4)) : null
  const wert = jahr !== null && Number(ziffern.slice(4)) < 100_000 ? jahr : nummer
  if (wert > 2_147_483_647) return null
  if (kuerzel && !formatBelegnummer(art, wert).startsWith(kuerzel + (wert >= JAHRESNUMMER_AB ? '' : '-'))) return null
  return wert
}

type Zeile = { id: string; nummer: number; datum: Date | string; status: string; kunde: string | null; betrag?: number; positionen?: AngebotPosition[] }

/** Text in den Positionen: Bezeichnung, Artikelnummer, Zusatz und Seriennummern (nicht in Preisen oder IDs) */
const positionsTreffer = (spalte: SQL, m: string) => sql`EXISTS (
  SELECT 1 FROM jsonb_array_elements(${spalte}) p
  WHERE p->>'bezeichnung' ILIKE ${m} OR p->>'artikelnummer' ILIKE ${m} OR p->>'zusatz' ILIKE ${m}
     OR (p->'seriennummern')::text ILIKE ${m})`

const kundeTreffer = (m: string) => sql`(b.kunde_snapshot->>'bezeichnung' ILIKE ${m} OR b.kunde_snapshot->>'nummer' ILIKE ${m} OR b.kunde_snapshot->>'ort' ILIKE ${m})`

export async function sucheAuftragsbelege(db: Db, mandantId: string, q: string): Promise<BelegSucheTreffer[]> {
  const m  = muster(q)
  const nr = (art: AuftragsbelegArt, spalte: SQL) => {
    const n = deuteBelegnummer(q, art)
    return n === null ? sql`false` : sql`${spalte} = ${n}`
  }
  const nummer = sql`b.nummer`
  const inPositionen = positionsTreffer(sql`b.positionen`, m)

  const [angebote, auftraege, lieferscheine, rechnungen] = await Promise.all([
    db.execute(sql`SELECT b.id, b.nummer, b.datum, b.status, b.kunde_snapshot->>'bezeichnung' AS kunde, b.gesamtbetrag_cent AS betrag
      FROM angebote b WHERE b.mandant_id = ${mandantId}
        AND (${nr('angebot', nummer)} OR ${kundeTreffer(m)} OR b.notiz ILIKE ${m} OR ${inPositionen})
      ORDER BY b.datum DESC LIMIT ${JE_ART}`),
    db.execute(sql`SELECT b.id, b.nummer, b.datum, b.status, b.kunde_snapshot->>'bezeichnung' AS kunde, b.gesamtbetrag_cent AS betrag
      FROM kundenauftraege b WHERE b.mandant_id = ${mandantId}
        AND (${nr('auftrag', nummer)} OR ${kundeTreffer(m)} OR b.notiz ILIKE ${m} OR ${inPositionen})
      ORDER BY b.datum DESC LIMIT ${JE_ART}`),
    db.execute(sql`SELECT b.id, b.nummer, b.datum, b.status, b.kunde_snapshot->>'bezeichnung' AS kunde, b.positionen
      FROM lieferscheine b WHERE b.mandant_id = ${mandantId}
        AND (${nr('lieferschein', nummer)} OR ${kundeTreffer(m)} OR b.notiz ILIKE ${m} OR ${inPositionen})
      ORDER BY b.datum DESC LIMIT ${JE_ART}`),
    db.execute(sql`SELECT b.id, b.nummer, b.datum, CASE WHEN b.storniert_am IS NULL THEN 'gestellt' ELSE 'storniert' END AS status,
        b.kunde_snapshot->>'bezeichnung' AS kunde, b.gesamtbetrag_cent AS betrag
      FROM sammelrechnungen b WHERE b.mandant_id = ${mandantId}
        AND (${nr('rechnung', nummer)} OR ${nr('storno', sql`b.storno_nummer`)} OR ${kundeTreffer(m)}
          OR EXISTS (SELECT 1 FROM lieferscheine l WHERE l.mandant_id = b.mandant_id AND b.lieferschein_ids ? l.id::text
                       AND (${nr('lieferschein', sql`l.nummer`)} OR ${positionsTreffer(sql`COALESCE((SELECT s->'positionen' FROM jsonb_array_elements(b.lieferscheine_snapshot) s WHERE s->>'id' = l.id::text), l.positionen)`, m)})))
      ORDER BY b.datum DESC LIMIT ${JE_ART}`),
  ])

  const treffer = (art: BelegSucheTreffer['art'], zeilen: unknown): BelegSucheTreffer[] =>
    [...(zeilen as Iterable<Zeile>)].map(z => ({
      art, id: z.id, nummer: Number(z.nummer), datum: new Date(z.datum).toISOString(), status: z.status,
      ...(z.kunde ? { kunde: z.kunde } : {}),
      betragCent: z.positionen ? belegsumme(z.positionen) : Number(z.betrag),
    }))
  return [
    ...treffer('angebot', angebote), ...treffer('auftrag', auftraege),
    ...treffer('lieferschein', lieferscheine), ...treffer('rechnung', rechnungen),
  ].sort((a, b) => b.datum.localeCompare(a.datum))
}

/** Wohin ging dieses Gerät? Artikel, Lieferschein, gültige Rechnung, Kunde — auch für Verkäufe an der Kassa. */
export async function sucheSeriennummern(db: Db, mandantId: string, q: string): Promise<SeriennummerTreffer[]> {
  const zeilen = await db.execute(sql`
    SELECT s.id, s.seriennummer, s.status, s.created_at AS erfasst, s.verkauft_am AS verkauft, a.bezeichnung AS artikel,
           l.id AS ls_id, l.nummer AS ls_nummer, r.id AS r_id, r.nummer AS r_nummer,
           b.id AS beleg_id, b.beleg_nummer AS beleg_nummer,
           COALESCE(l.kunde_snapshot->>'bezeichnung', b.kunde_snapshot->>'bezeichnung') AS kunde,
           w.id AS we_id, w.nummer AS we_nummer, w.datum::text AS we_datum, w.rechnungsnummer AS we_rechnung, lf.name AS we_lieferant,
           lb.art AS lb_art, lb.datum::text AS lb_datum
    FROM seriennummern s
    JOIN artikel a ON a.id = s.artikel_id
    LEFT JOIN lieferscheine l ON l.id = s.lieferschein_id
    LEFT JOIN belege b ON b.id = s.beleg_id
    LEFT JOIN wareneingaenge w ON w.id = s.wareneingang_id
    LEFT JOIN lieferanten lf ON lf.id = w.lieferant_id
    LEFT JOIN lagerbuchungen lb ON lb.id = s.lagerbuchung_id
    LEFT JOIN LATERAL (
      SELECT x.id, x.nummer FROM sammelrechnungen x
      WHERE x.mandant_id = s.mandant_id AND x.storniert_am IS NULL AND l.id IS NOT NULL AND x.lieferschein_ids ? l.id::text
      ORDER BY x.nummer DESC LIMIT 1) r ON true
    WHERE s.mandant_id = ${mandantId} AND s.seriennummer ILIKE ${muster(q)}
    ORDER BY s.verkauft_am DESC NULLS FIRST, s.seriennummer LIMIT 100`)
  type S = {
    id: string; seriennummer: string; status: SeriennummerTreffer['status']; erfasst: Date | string; verkauft: Date | string | null; artikel: string
    ls_id: string | null; ls_nummer: number | null; r_id: string | null; r_nummer: number | null
    beleg_id: string | null; beleg_nummer: number | null; kunde: string | null
    we_id: string | null; we_nummer: string; we_datum: string; we_rechnung: string | null; we_lieferant: string; lb_art: string | null; lb_datum: string
  }
  return [...(zeilen as unknown as Iterable<S>)].map(z => ({
    id: z.id, seriennummer: z.seriennummer, status: z.status, artikel: z.artikel, erfasstAm: new Date(z.erfasst).toISOString(),
    ...(z.verkauft ? { verkauftAm: new Date(z.verkauft).toISOString() } : {}),
    ...(z.kunde ? { kunde: z.kunde } : {}),
    ...(z.ls_id ? { lieferschein: { id: z.ls_id, nummer: Number(z.ls_nummer) } } : {}),
    ...(z.r_id  ? { rechnung: { id: z.r_id, nummer: Number(z.r_nummer) } } : {}),
    ...(z.beleg_id ? { belegId: z.beleg_id, belegNummer: Number(z.beleg_nummer) } : {}),
    ...(z.we_id ? { wareneingang: { id: z.we_id, nummer: z.we_nummer, datum: z.we_datum, lieferant: z.we_lieferant, ...(z.we_rechnung ? { rechnungsnummer: z.we_rechnung } : {}) } } : {}),
    ...(z.lb_art ? { ausgebucht: { art: z.lb_art, datum: z.lb_datum } } : {}),
  }))
}
