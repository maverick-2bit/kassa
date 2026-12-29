/**
 * Lagerstand-Service: Bulk-Aktualisierung für Wareneingang und Inventur.
 *
 * Zwei Modi:
 *   - absolut     → Bestand direkt auf den angegebenen Wert setzen (Inventur)
 *   - wareneingang → Menge zum bestehenden Bestand addieren (Zugangsbuchung)
 *
 * Sicherheit: mandantId-Filter verhindert Cross-Tenant-Zugriff.
 *             Bei Artikeln wird zusätzlich lagerstandAktiv geprüft.
 */

import { and, eq, inArray, sql } from 'drizzle-orm'
import type { LagerstandBulkInput } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { artikel, modifikatoren } from '../db/schema.js'
import { wienJetzt } from './auto-abschluss.service.js'
import { bucheLager } from './lagerbuchung.service.js'

export async function bulkLagerstandAktualisieren(
  input: LagerstandBulkInput,
  mandantId: string,
  db: Db,
  benutzer = '',
): Promise<void> {
  if (input.artikel.length === 0 && input.modifikatoren.length === 0) return

  const isAbsolut = input.modus === 'absolut'

  await db.transaction(async (tx) => {
    // Artikel-Lagerstand (nur mit Lagerführung; fremde und unbekannte Artikel werden übergangen)
    const datum    = wienJetzt(new Date()).datum
    const gefuehrt = input.artikel.length === 0 ? new Set<string>() : new Set((await tx.select({ id: artikel.id }).from(artikel)
      .where(and(eq(artikel.mandantId, mandantId), eq(artikel.lagerstandAktiv, true), inArray(artikel.id, input.artikel.map(a => a.id)))))
      .map(a => a.id))
    for (const item of input.artikel) {
      if (!gefuehrt.has(item.id)) continue
      await bucheLager(tx, mandantId, {
        artikelId: item.id, datum, benutzer,
        ...(isAbsolut ? { art: 'inventur' as const, absolut: item.menge } : { art: 'wareneingang' as const, delta: item.menge }),
      })
    }

    // Modifikator-Varianten-Lagerstand
    for (const item of input.modifikatoren) {
      await tx
        .update(modifikatoren)
        .set({
          lagerstandMenge: isAbsolut
            ? item.menge
            : sql`GREATEST(0, COALESCE(${modifikatoren.lagerstandMenge}, 0) + ${item.menge})`,
        })
        .where(
          and(
            eq(modifikatoren.id, item.id),
            eq(modifikatoren.mandantId, mandantId),
          ),
        )
    }
  })
}
