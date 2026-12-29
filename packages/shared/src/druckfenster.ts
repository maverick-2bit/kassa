/**
 * Druckfenster befüllen und den Druck starten.
 *
 * Der Druckbefehl kommt bewusst vom ÖFFNENDEN Fenster und nicht aus dem HTML: ein leeres Fenster erbt die
 * Content-Security-Policy der Kassa (`script-src 'self'`), ein `<script>` oder `onload="print()"` im
 * hineingeschriebenen Dokument wird deshalb stillschweigend blockiert.
 */

/** Der benötigte Teil von `Window` (dieses Paket kommt ohne DOM-Typen aus) */
export interface Druckfenster {
  document: { write(html: string): void; close(): void; readonly readyState: string }
  addEventListener(typ: 'load', fn: () => void, opt: { once: true }): void
  focus(): void
  print(): void
}

export function schreibeUndDrucke(fenster: Druckfenster, html: string): void {
  fenster.document.write(html)
  fenster.document.close()
  const drucke = () => { fenster.focus(); fenster.print() }
  // Erst nach dem Laden drucken, sonst fehlt das Logo. Der Horcher kommt nach write(): das Öffnen des Dokuments
  // entfernt alle vorher angemeldeten.
  if (fenster.document.readyState === 'complete') drucke()
  else fenster.addEventListener('load', drucke, { once: true })
}
