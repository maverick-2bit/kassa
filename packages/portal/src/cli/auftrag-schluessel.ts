/**
 * Erzeugt das Schlüsselpaar für die Aufträge an die Boxen:
 *
 *   pnpm --filter @kassa/portal auftrag-schluessel
 *
 * Der PRIVATE Schlüssel gehört in die .env des Portals (PORTAL_AUFTRAG_SCHLUESSEL) und nirgends sonst hin. Der ÖFFENTLICHE
 * kommt in die .env jeder Box (PORTAL_AUFTRAG_OEFFENTLICH). Beides wird genau einmal ausgegeben und nirgends gespeichert.
 * Wer den privaten Schlüssel hat, kann jeder Box, die den öffentlichen kennt, Aufträge erteilen: sicher aufbewahren.
 */

import { erzeugeSchluesselpaar } from '../auth/auftrag-signatur.js'

const paar = erzeugeSchluesselpaar()
console.log('')
console.log('Portal (.env des Portals) — GEHEIM, nur dort:')
console.log(`PORTAL_AUFTRAG_SCHLUESSEL=${paar.privat}`)
console.log('')
console.log('Jede Box (.env der Kassa), die Aufträge annehmen soll:')
console.log('PORTAL_AUFTRAEGE_AKTIV=true')
console.log(`PORTAL_AUFTRAG_OEFFENTLICH=${paar.oeffentlich}`)
console.log('')
