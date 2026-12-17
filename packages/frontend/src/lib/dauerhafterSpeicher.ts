/**
 * Bittet den Browser, die Daten der Kassa dauerhaft zu behalten (Storage API, „persistent storage").
 *
 * Ohne diese Bitte gilt der Speicher als „best effort": Der Browser darf localStorage und IndexedDB räumen, wenn ihm
 * der Platz knapp wird oder er die Seite für unwichtig hält. Dann ist das Geräte-Merkmal weg (eine Kassa im Internet
 * verlangt wieder einen Geräte-Code, obwohl das Gerät am Server freigegeben ist) — und offline gepufferte Verkäufe
 * gleich mit.
 *
 * Chrome entscheidet ohne Rückfrage (installierte App, Lesezeichen, häufige Nutzung), Firefox fragt einmal nach.
 * Gegen „Websitedaten beim Schließen löschen" in den Browser-Einstellungen hilft das nicht. Absagen und Fehler bleiben
 * folgenlos; gefragt wird höchstens einmal je Seitenaufruf.
 */

type SpeicherApi = Pick<StorageManager, 'persist'> & Partial<Pick<StorageManager, 'persisted'>>

let gefragt = false

/**
 * true = der Browser behält die Daten, false = abgelehnt, null = nicht gefragt (schon gefragt, keine Storage API,
 * Fehler). `speicher` nur für Tests.
 */
export async function bitteUmDauerhaftenSpeicher(
  speicher: SpeicherApi | undefined = typeof navigator !== 'undefined' ? navigator.storage : undefined,
): Promise<boolean | null> {
  if (gefragt || typeof speicher?.persist !== 'function') return null
  gefragt = true
  try {
    if (await speicher.persisted?.()) return true
    return await speicher.persist()
  } catch {
    return null
  }
}

/** Nur für Tests: wieder „noch nicht gefragt". */
export function vergissSpeicherBitte(): void {
  gefragt = false
}
