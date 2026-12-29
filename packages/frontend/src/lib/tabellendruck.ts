/** Einfache A4-Liste mit Überschrift und Summenzeilen in einem Druckfenster */

import { esc } from '@kassa/shared'

export interface Druckliste {
  titel:   string
  /** Unter der Überschrift, z. B. Firma und Zeitraum */
  zusatz:  string
  /** Spaltenüberschriften; mit „>" am Anfang rechtsbündig */
  kopf:    string[]
  zeilen:  string[][]
  summen?: [string, string][]
  /** Absatz unter der Tabelle */
  hinweis?: string
}

export function drucklisteHtml(d: Druckliste): string {
  const rechts = d.kopf.map(k => k.startsWith('>'))
  const zelle  = (t: string, i: number, tag: 'td' | 'th') => `<${tag}${rechts[i] ? ' class="r"' : ''}>${esc(t)}</${tag}>`
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(d.titel)}</title>
  <style>
    @page{size:A4;margin:15mm}
    body{font-family:Arial,sans-serif;margin:2rem;color:#111}
    h1{font-size:1.3rem;margin:0 0 .2rem} .sub{color:#555;font-size:.85rem;margin:0 0 1.2rem}
    table{width:100%;border-collapse:collapse;font-size:.8rem}
    th,td{padding:.35rem .4rem;border-bottom:1px solid #ddd;text-align:left;vertical-align:top} .r{text-align:right;white-space:nowrap}
    thead th{background:#f5f5f5;font-size:.7rem;color:#555} tr{break-inside:avoid}
    tfoot td{border-bottom:0;font-weight:bold} .hinweis{font-size:.75rem;color:#555;margin-top:1rem}
    @media print{body{margin:0}}
  </style></head><body onload="print()">
  <h1>${esc(d.titel)}</h1><p class="sub">${esc(d.zusatz)}</p>
  <table><thead><tr>${d.kopf.map((k, i) => zelle(k.replace(/^>/, ''), i, 'th')).join('')}</tr></thead>
  <tbody>${d.zeilen.map(z => `<tr>${z.map((t, i) => zelle(t, i, 'td')).join('')}</tr>`).join('')}</tbody>
  <tfoot>${(d.summen ?? []).map(([l, w]) => `<tr><td colspan="${d.kopf.length - 1}">${esc(l)}</td><td class="r">${esc(w)}</td></tr>`).join('')}</tfoot></table>
  ${d.hinweis ? `<p class="hinweis">${esc(d.hinweis)}</p>` : ''}
  </body></html>`
}

export function drucke(d: Druckliste): void {
  const win = window.open('', '_blank', 'width=900,height=1200')
  if (!win) { alert('Bitte Pop-ups für diese Seite erlauben.'); return }
  win.document.write(drucklisteHtml(d))
  win.document.close()
}
