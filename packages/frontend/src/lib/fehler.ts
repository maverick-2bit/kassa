/**
 * Lesbare Fehlermeldung aus einer ApiError. Validierungsfehler kommen vom
 * Server als JSON-Liste von Zod-Issues — die zeigen wir als Sätze, nicht als JSON.
 */
export function fehlerText(err: unknown): string {
  const nachricht = err instanceof Error ? err.message : String(err)
  if (nachricht.startsWith('[')) {
    try {
      const issues = JSON.parse(nachricht) as Array<{ message?: string }>
      const texte = issues.map(i => i.message).filter(Boolean)
      if (texte.length > 0) return texte.join(' · ')
    } catch { /* kein JSON — Originaltext */ }
  }
  return nachricht
}
