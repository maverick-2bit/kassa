/**
 * Kennung des Betriebs bei der Finanz („Ordnungsbegriff des Unternehmers", § 3 Z 19 RKSV): UID-Nummer oder — vor allem
 * bei Kleinunternehmen ohne UID — die Steuernummer. Beides steht im Feld `uid` des Mandanten, die Steuernummer
 * immer in der Schreibweise „12 345/6789" (Finanzamt 2 Stellen, Steuernummer 7 Stellen).
 */

const UID          = /^ATU\d{8}$/
const STEUERNUMMER = /^\d{2} \d{3}\/\d{4}$/

/** Eingabe in die einheitliche Schreibweise bringen; keine gültige UID oder Steuernummer → null */
export function normalisiereFirmenkennung(eingabe: string): string | null {
  const kompakt = eingabe.replace(/[\s\-/.]/g, '').toUpperCase()
  if (UID.test(kompakt)) return kompakt
  const st = /^(\d{2})(\d{3})(\d{4})$/.exec(kompakt)
  return st ? `${st[1]} ${st[2]}/${st[3]}` : null
}

export const istSteuernummer = (kennung: string): boolean => STEUERNUMMER.test(kennung)

/**
 * „UID: ATU…" für Belege, Rechnungen und Mails. Ohne UID leer: die Steuernummer ist dort nicht vorgeschrieben und
 * geht Kunden nichts an.
 */
export const uidZeile = (kennung: string | null | undefined): string =>
  kennung && !istSteuernummer(kennung) ? `UID: ${kennung}` : ''

/** Firmenname und UID in einer Zeile, ohne UID nur der Name */
export const firmaMitUid = (firmenname: string, kennung: string | null | undefined, trenner = ' · '): string =>
  [firmenname, uidZeile(kennung)].filter(Boolean).join(trenner)
