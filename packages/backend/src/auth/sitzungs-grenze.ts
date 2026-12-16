/**
 * Nach einer Passwort-Änderung gelten die bisherigen Anmeldungen des Benutzers nicht mehr.
 *
 * Anmelde-Tokens sind JWTs ohne Server-Zustand. Damit nicht jede Anfrage die Datenbank fragen muss, merkt sich der
 * Prozess je Benutzer den Zeitpunkt der letzten Änderung und lehnt Tokens ab, die davor ausgestellt wurden (`iat`).
 * Die Spalte users.passwort_geaendert_am hält denselben Zeitpunkt fest; nach einem Neustart des Backends wird sie
 * NICHT nachgeladen — ältere Tokens gelten dann bis zu ihrem Ablauf (JWT_EXPIRES_IN, Standard 8 h). Das Backend läuft
 * je Kassa als ein Prozess und startet selten neu; ein Abgleich bei jeder Anfrage stünde dazu nicht im Verhältnis.
 *
 * Verglichen wird in ganzen Sekunden (so genau ist `iat`): Ein Token aus derselben Sekunde wie die Änderung gilt —
 * sonst wäre der Token, den die Änderung selbst zurückgibt, sofort ungültig.
 */

const grenzen = new Map<string, number>()

/** Ab jetzt gelten nur noch Anmeldungen, die ab dieser Sekunde ausgestellt wurden. */
export function setzeSitzungsGrenze(userId: string, zeit: Date = new Date()): void {
  if (grenzen.size >= 10_000) grenzen.clear()
  grenzen.set(userId, Math.floor(zeit.getTime() / 1000))
}

/** Gilt ein Token mit diesem Ausstellungszeitpunkt (Sekunden) für den Benutzer noch? */
export function sitzungGilt(userId: string, iat: number | undefined): boolean {
  const grenze = grenzen.get(userId)
  if (grenze === undefined) return true
  return typeof iat === 'number' && iat >= grenze
}

/** Nur für Tests */
export function vergissSitzungsGrenzen(): void {
  grenzen.clear()
}
