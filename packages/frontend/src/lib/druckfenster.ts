/** A4-Ausdruck in einem eigenen Fenster öffnen und den Druckdialog starten */

import { schreibeUndDrucke } from '@kassa/shared'

export function oeffneDruckfenster(html: string, groesse = 'width=900,height=1200'): void {
  const fenster = window.open('', '_blank', groesse)
  if (!fenster) {
    alert('Bitte Pop-ups für diese Seite erlauben, um zu drucken.')
    return
  }
  schreibeUndDrucke(fenster, html)
}
