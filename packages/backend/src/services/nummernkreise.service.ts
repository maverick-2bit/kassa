/** Einstellungen → Nummerierungen: welche Nummer der nächste Beleg jeder Art bekommt. Liest nur, vergibt nichts. */

import { eq, sql } from 'drizzle-orm'
import { formatBelegnummer, type AuftragsbelegArt, type BelegnummernFormat, type Nummernkreise } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { wartungsvertraege } from '../db/schema.js'
import { naechsteBelegnummer } from './auftragsbeleg.service.js'
import { wienJetzt } from './auto-abschluss.service.js'
import { naechsteKundennummer } from './kunde.service.js'
import { naechsteNummer as naechsteBestellnummer } from './einkauf-bestellung.service.js'
import { naechsteNummer as naechsterWareneingang } from './wareneingang.service.js'

const ARTEN: AuftragsbelegArt[] = ['angebot', 'auftrag', 'lieferschein', 'rechnung', 'storno']

export async function ladeNummernkreise(db: Db, mandantId: string, jetzt = new Date()): Promise<Nummernkreise> {
  const jahr = wienJetzt(jetzt).datum.slice(0, 4)
  const belege = async (format: BelegnummernFormat) => Object.fromEntries(await Promise.all(ARTEN.map(async art =>
    [art, formatBelegnummer(art, await naechsteBelegnummer(db, mandantId, art, format, jetzt))]))) as Record<AuftragsbelegArt, string>
  const [laufend, jeJahr, einkaufBestellung, wareneingang, kunde, [w]] = await Promise.all([
    belege('laufend'), belege('jahr'),
    naechsteBestellnummer(db, mandantId, Number(jahr)),
    naechsterWareneingang(db, mandantId, jahr),
    naechsteKundennummer(db, mandantId),
    db.select({ n: sql<number>`COALESCE(MAX(${wartungsvertraege.nummer}), 0) + 1` }).from(wartungsvertraege).where(eq(wartungsvertraege.mandantId, mandantId)),
  ])
  return { belege: { laufend, jahr: jeJahr }, einkaufBestellung, wareneingang, kunde: String(kunde), wartungsvertrag: String(w?.n ?? 1) }
}
