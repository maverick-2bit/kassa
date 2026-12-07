/**
 * Netzscan in den Einstellungen — Eingabe lesen und Ergebnis darstellen (rein, testbar).
 */

import { leseScanBereiche, type ScanGeraet } from '@kassa/shared'

/** Eingabe → Bereiche (getrennt durch Komma, Leerzeichen oder Zeile); dieselben Grenzen wie im Backend. */
export function leseBereichEingabe(text: string): { ok: true; bereiche: string[] } | { ok: false; fehler: string } {
  const teile = text.split(/[\s,;]+/).filter(t => t !== '')
  if (teile.length === 0) return { ok: false, fehler: 'Bitte mindestens einen Bereich angeben, z. B. 192.168.1.0/24.' }
  const r = leseScanBereiche(teile)
  return r.ok ? { ok: true, bereiche: r.bereiche.map(b => b.netz) } : r
}

const PORT_NAME: Record<number, string> = { 9100: '9100 (RAW)', 515: '515 (LPD)', 631: '631 (IPP)', 80: '80 (Web)', 443: '443 (Web)' }
export const portName = (p: number): string => PORT_NAME[p] ?? String(p)

/** Modell und Name aus SNMP, sonst ein Strich. */
export const geraetText = (g: ScanGeraet): string => [g.modell, g.name].filter(Boolean).join(' · ') || '—'
