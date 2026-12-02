/**
 * Ausführung eines (bereits geprüften) Auftrags vom Serviceportal.
 *
 * Nur drei Aktionen, alle über die vorhandenen Dienste der Kassa und alle nur ADDITIV:
 *   layout-anwenden        Layout-Import (ohne Löschen: katalogLoeschen bleibt aus), wiederholbar
 *   bonierdrucker-anlegen  fehlende Bonierdrucker anlegen; gleichnamige bleiben unverändert
 *   kassen-benennen        Bezeichnung vorhandener Kassen setzen — nie eine Kasse anlegen (RKSV!)
 *
 * Die Rückmeldung enthält nur Zahlen und feste Sätze — keine Namen aus dem Bestand der Box.
 */

import { and, eq } from 'drizzle-orm'
import type { AuftragAktion, AuftragErgebnis, LayoutBericht, PortalAuftrag } from '@kassa/shared'
import type { Db } from '../db/client.js'
import { bonierdrucker, kassen, mandanten } from '../db/schema.js'
import { erstelleBonierdrucker } from './bonierdrucker.service.js'
import { wendeLayoutAn } from './layout-import.service.js'

type Ergebnis = AuftragErgebnis

const nenne = (n: number, einzahl: string, mehrzahl: string) => `${n} ${n === 1 ? einzahl : mehrzahl}`

function fasseLayoutZusammen(b: LayoutBericht): Ergebnis {
  const g = b.zaehler.gruppen
  const a = b.zaehler.artikel
  const zeilen = [
    `Gruppen: ${g.neu} neu, ${g.gefunden} vorhanden wiederverwendet`,
    `Artikel: ${a.neu} neu, ${a.zugeordnet} vorhandenen zugeordnet`,
  ]
  if (a.mehrdeutig > 0) zeilen.push(`${nenne(a.mehrdeutig, 'Artikel war', 'Artikel waren')} nicht eindeutig und blieb${a.mehrdeutig === 1 ? '' : 'en'} unberührt`)
  if (a.nichtGefundenNichtAngelegt > 0) zeilen.push(`${nenne(a.nichtGefundenNichtAngelegt, 'Artikel', 'Artikel')} nicht gefunden und nicht angelegt`)
  return {
    status: 'angewendet',
    zusammenfassung: `Layout angewendet: ${nenne(g.neu, 'neue Gruppe', 'neue Gruppen')}, ${nenne(a.neu, 'neuer Artikel', 'neue Artikel')}.`,
    zeilen,
  }
}

async function bonierdruckerAnlegen(db: Db, mandantId: string, drucker: Extract<AuftragAktion, { art: 'bonierdrucker-anlegen' }>['drucker']): Promise<Ergebnis> {
  const vorhanden = await db.select({ name: bonierdrucker.name }).from(bonierdrucker).where(eq(bonierdrucker.mandantId, mandantId))
  const namen = new Set(vorhanden.map(d => d.name.trim().toLowerCase()))
  let neu = 0, uebersprungen = 0
  for (const d of drucker) {
    const schluessel = d.name.trim().toLowerCase()
    if (namen.has(schluessel)) { uebersprungen++; continue }
    await erstelleBonierdrucker(db, mandantId, { name: d.name, ip: d.ip, port: d.port, istBackup: false, fallbackId: null })
    namen.add(schluessel)
    neu++
  }
  return {
    status: 'angewendet',
    zusammenfassung: `Bonierdrucker: ${neu} angelegt, ${uebersprungen} gab es schon.`,
    zeilen: [],
  }
}

async function kassenBenennen(db: Db, mandantId: string, liste: Extract<AuftragAktion, { art: 'kassen-benennen' }>['kassen']): Promise<Ergebnis> {
  let gesetzt = 0, fehlend = 0
  for (const k of liste) {
    const geaendert = await db.update(kassen).set({ bezeichnung: k.bezeichnung })
      .where(and(eq(kassen.mandantId, mandantId), eq(kassen.kassenId, k.kassenId)))
      .returning({ id: kassen.id })
    if (geaendert.length > 0) gesetzt++; else fehlend++
  }
  const zeilen = fehlend > 0 ? [`${nenne(fehlend, 'Kasse', 'Kassen')} gibt es bei dem Betrieb nicht — nichts angelegt`] : []
  return {
    status: gesetzt > 0 ? 'angewendet' : 'fehlgeschlagen',
    zusammenfassung: `Kassen benannt: ${gesetzt} von ${liste.length}.`,
    zeilen,
  }
}

/** Führt die Aktion aus. Wirft bei unerwarteten Fehlern (der Aufrufer macht daraus „fehlgeschlagen" ohne Einzelheiten). */
export async function fuehreAuftragAus(db: Db, auftrag: PortalAuftrag): Promise<Ergebnis> {
  const [mandant] = await db.select({ id: mandanten.id }).from(mandanten).where(eq(mandanten.id, auftrag.mandantId)).limit(1)
  if (!mandant) {
    return { status: 'abgelehnt', zusammenfassung: 'Diesen Betrieb gibt es auf dieser Box nicht.', zeilen: [] }
  }
  const { aktion, mandantId } = auftrag
  switch (aktion.art) {
    case 'layout-anwenden': {
      const bericht = await wendeLayoutAn(db, mandantId, aktion.layout, {
        dryRun: false, fehlendeAnlegen: true, spaltenSetzen: false, katalogLoeschen: false,
      })
      return fasseLayoutZusammen(bericht)
    }
    case 'bonierdrucker-anlegen': return bonierdruckerAnlegen(db, mandantId, aktion.drucker)
    case 'kassen-benennen':       return kassenBenennen(db, mandantId, aktion.kassen)
  }
}

