/**
 * Anleitung zum Eintragen eines Box-Tokens (rein).
 */

/** Die zwei Zeilen für die `.env` der Box. `adresse` ist die Adresse, unter der das Portal erreichbar ist. */
export function umgebungsZeilen(adresse: string, token: string): string {
  const basis = adresse.replace(/\/+$/, '')
  return `PORTAL_URL=${basis}\nPORTAL_TOKEN=${token}`
}

/** Zeigt von einem Token nur Anfang und Ende („kpt_Ab…xY9z") — für Listen, nie das ganze Token. */
export function tokenGekuerzt(token: string): string {
  return token.length <= 12 ? token : `${token.slice(0, 7)}…${token.slice(-4)}`
}
