/**
 * Notweg zur Gerätefreigabe: Kommt niemand mehr hinein (einziges Gerät verloren oder gesperrt), erzeugt der Betreiber
 * am Server einen Einrichtungs-Code (aufgerufen von ops/zentral/kunde.sh im Backend-Container):
 *
 *   node dist/cli/geraete-code.js [mandantId]      ohne mandantId: nur, wenn es genau einen Betrieb gibt
 *
 * Der Code erlaubt nur die Anmeldung auf dem Gerät — PIN oder Passwort braucht es trotzdem.
 */

import { createDbWithPool } from '../db/client.js'
import { mandanten } from '../db/schema.js'
import { GeraeteFreigabe } from '../services/geraete-freigabe.service.js'

async function main(): Promise<void> {
  const url       = process.env['DATABASE_URL']
  const jwtSecret = process.env['JWT_SECRET']
  if (!url || !jwtSecret) throw new Error('DATABASE_URL und JWT_SECRET müssen gesetzt sein.')
  const { db, sql } = createDbWithPool(url)
  try {
    const alle    = await db.select({ id: mandanten.id, name: mandanten.firmenname }).from(mandanten)
    const gesucht = process.argv[2]
    const treffer = gesucht ? alle.filter(m => m.id === gesucht) : alle
    if (treffer.length !== 1) {
      throw new Error(gesucht
        ? `Betrieb ${gesucht} nicht gefunden.`
        : `Bitte die Betriebs-ID angeben:\n${alle.map(m => `  ${m.id}  ${m.name}`).join('\n')}`)
    }
    const betrieb  = treffer[0]!
    const freigabe = new GeraeteFreigabe({ db, aktiv: true, jwtSecret })
    const { code, gueltigBis } = await freigabe.codeErzeugen(betrieb.id, 'Vom Betreiber freigegeben', 'app')
    const bis = gueltigBis.toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' })
    console.log(`${betrieb.name}: Code ${code.slice(0, 3)} ${code.slice(3)} — gültig bis ${bis}`)
  } finally {
    await sql.end()
  }
}

main().catch((e: unknown) => {
  console.error('FEHLER:', e instanceof Error ? e.message : e)
  process.exit(1)
})
