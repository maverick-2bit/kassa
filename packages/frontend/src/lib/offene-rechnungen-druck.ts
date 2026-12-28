/** Liste der offenen Rechnungen als A4-Ausdruck */

import type { OffenerPostenResponse } from '@kassa/shared'
import { centZuEuro, esc, formatBelegnummer, formatDatumDe } from '@kassa/shared'

export const postenBeleg = (op: OffenerPostenResponse): string =>
  op.sammelrechnungNummer !== undefined ? formatBelegnummer('rechnung', op.sammelrechnungNummer)
    : op.belegNummer ? `Beleg ${op.belegNummer}` : `OP-${String(op.nummer).padStart(4, '0')}`

export const ueberfaellig = (op: OffenerPostenResponse, heute: string): boolean =>
  op.status !== 'bezahlt' && !!op.faelligAm && op.faelligAm < heute

/** Älteste zuerst; unten die Summe und wie viel davon überfällig ist */
export function offeneRechnungenHtml(posten: OffenerPostenResponse[], firmenname: string, heute: string): string {
  const liste  = posten.filter(op => op.restCent > 0).sort((a, b) => a.datum.localeCompare(b.datum))
  const summe  = (l: OffenerPostenResponse[]) => l.reduce((s, op) => s + op.restCent, 0)
  const spaet  = liste.filter(op => ueberfaellig(op, heute))
  const zeilen = liste.map(op => `<tr>
      <td>${esc(postenBeleg(op))}</td><td>${formatDatumDe(op.datum)}</td><td>${esc(op.kunde?.bezeichnung ?? '–')}</td>
      <td${ueberfaellig(op, heute) ? ' class="spaet"' : ''}>${op.faelligAm ? formatDatumDe(op.faelligAm) : '–'}</td>
      <td class="r">${centZuEuro(op.betragCent)}</td><td class="r">${op.bezahltCent ? centZuEuro(op.bezahltCent) : '–'}</td><td class="r"><b>${centZuEuro(op.restCent)}</b></td>
    </tr>`).join('')
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>Offene Rechnungen ${formatDatumDe(heute)}</title>
  <style>
    @page{size:A4;margin:15mm}
    body{font-family:Arial,sans-serif;margin:2rem;color:#111}
    h1{font-size:1.3rem;margin:0 0 .2rem} .sub{color:#555;font-size:.85rem;margin:0 0 1.2rem}
    table{width:100%;border-collapse:collapse;font-size:.8rem}
    th,td{padding:.35rem .4rem;border-bottom:1px solid #ddd;text-align:left} .r{text-align:right;white-space:nowrap}
    thead th{background:#f5f5f5;font-size:.7rem;color:#555} tr{break-inside:avoid}
    .spaet{color:#b91c1c;font-weight:bold} tfoot td{border-bottom:0;font-weight:bold}
    @media print{body{margin:0}}
  </style></head><body onload="print()">
  <h1>Offene Rechnungen</h1>
  <p class="sub">${esc(firmenname)} · Stand ${formatDatumDe(heute)} · ${liste.length} offen</p>
  <table><thead><tr><th>Rechnung</th><th>Datum</th><th>Kunde</th><th>Zahlbar bis</th><th class="r">Betrag</th><th class="r">Bezahlt</th><th class="r">Offen</th></tr></thead>
  <tbody>${zeilen}</tbody>
  <tfoot><tr><td colspan="6">Summe offen</td><td class="r">${centZuEuro(summe(liste))}</td></tr>
  ${spaet.length ? `<tr><td colspan="6" class="spaet">davon überfällig (${spaet.length})</td><td class="r spaet">${centZuEuro(summe(spaet))}</td></tr>` : ''}</tfoot></table>
  </body></html>`
}

export function druckeOffeneRechnungen(posten: OffenerPostenResponse[], firmenname: string, heute: string): void {
  const win = window.open('', '_blank', 'width=900,height=1200')
  if (!win) { alert('Bitte Pop-ups für diese Seite erlauben.'); return }
  win.document.write(offeneRechnungenHtml(posten, firmenname, heute))
  win.document.close()
}
