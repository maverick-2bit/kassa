/**
 * Zeitangaben für die Anzeige (rein, `jetzt` kommt von außen).
 */

/** „gerade eben", „vor 5 Minuten", „vor 3 Stunden", „vor 2 Tagen"; ohne Zeitpunkt „noch nie". */
export function vorZeit(iso: string | null, jetzt: Date): string {
  if (iso === null) return 'noch nie'
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return 'unbekannt'
  const sek = Math.round((jetzt.getTime() - t) / 1000)
  if (sek < 0)       return 'gerade eben' // leicht vorgehende Uhr der Box
  if (sek < 45)      return 'gerade eben'
  if (sek < 3600)    { const m = Math.max(1, Math.round(sek / 60));   return `vor ${m} ${m === 1 ? 'Minute' : 'Minuten'}` }
  if (sek < 86_400)  { const h = Math.round(sek / 3600);              return `vor ${h} ${h === 1 ? 'Stunde' : 'Stunden'}` }
  const tage = Math.round(sek / 86_400)
  return `vor ${tage} ${tage === 1 ? 'Tag' : 'Tagen'}`
}

/** „27.11.2026, 14:05" (österreichisch, Wiener Zeit). */
export function datumZeit(iso: string | null): string {
  if (iso === null) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Vienna' })
}

/** „27.11.2026" */
export function datum(iso: string | null): string {
  if (iso === null) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('de-AT', { dateStyle: 'short', timeZone: 'Europe/Vienna' })
}

/** Laufzeit kurz: „3 Std 12 Min", „2 Tage 4 Std", „45 Sek". */
export function laufzeit(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden))
  if (s < 60) return `${s} Sek`
  const min = Math.floor(s / 60)
  if (min < 60) return `${min} Min`
  const std = Math.floor(min / 60)
  if (std < 24) return `${std} Std ${min % 60} Min`
  const tage = Math.floor(std / 24)
  return `${tage} ${tage === 1 ? 'Tag' : 'Tage'} ${std % 24} Std`
}

/** Gigabyte mit Komma: „60,0 GB"; ohne Wert „—". */
export function gb(wert: number | null): string {
  return wert === null ? '—' : `${wert.toFixed(1).replace('.', ',')} GB`
}
