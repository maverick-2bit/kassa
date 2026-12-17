/**
 * RKSV eines Betriebs auf einer Box: Sonderbelege und DEP-Exporte auslösen, Archiv je Kasse ansehen.
 *
 * - Null-, Monats- und Jahresbeleg erstellt die Kassa mit ihrer Signatureinheit und druckt ihn auf Wunsch am Bondrucker;
 *   ins Archiv kommt er mit PDF und QR-Code (vom Bildschirm mit „BMF Belegcheck" scannbar).
 * - DEP-Export: die Kassa sichert das DEP und lädt es gepackt hoch (30 Tage im Archiv); „DEP sichern" nur auf der Box.
 * - Monatsbelege erstellt die Kassa ohnehin selbst (MONATSBELEG_AUTO) — sie erscheinen hier mit Quelle „automatisch".
 * Auf der Box braucht es PORTAL_AUFTRAEGE_AKTIV (für die Knöpfe) und PORTAL_RKSV_AKTIV (Standard an).
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import type { ArchivEintrag, AuftragAngelegt, AuftragAnlegen, PortalMeldung, SonderbelegArt } from '@kassa/shared'
import { api } from '../lib/sitzung'
import { datum, datumZeit } from '../lib/zeit'
import { Dialog, Fehlermeldung, Knopf } from './ui'

type Betrieb = PortalMeldung['betriebe'][number]

type Frage =
  | { art: 'sonderbeleg'; kassenId: string; beleg: SonderbelegArt }
  | { art: 'dep-export'; kassenId: string; hochladen: boolean }

const ART_TEXT: Record<ArchivEintrag['art'], string> = {
  Startbeleg: 'Startbeleg', Nullbeleg: 'Nullbeleg', Monatsbeleg: 'Monatsbeleg', Jahresbeleg: 'Jahresbeleg',
  Schlussbeleg: 'Schlussbeleg', dep7: 'DEP-Export',
}
const QUELLE_TEXT: Record<string, string> = { automatisch: 'automatisch', portal: 'Portal', kassa: 'an der Kassa' }

const Zelle = ({ children, className = '' }: { children: ReactNode; className?: string }) => <td className={`px-3 py-2 align-top text-ink ${className}`}>{children}</td>

function groesse(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function herunterladen(id: string): Promise<void> {
  const { blob, dateiname } = await api.archivDatei(id)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = dateiname
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function RksvKarte({ boxId, betrieb }: { boxId: string; betrieb: Betrieb }) {
  const qc = useQueryClient()
  const [frage, setFrage] = useState<Frage | null>(null)
  const [drucken, setDrucken] = useState(true)
  const [ergebnis, setErgebnis] = useState<AuftragAngelegt | null>(null)
  const [kasseFilter, setKasseFilter] = useState<string>('')
  const [qr, setQr] = useState<ArchivEintrag | null>(null)
  const [ladeFehler, setLadeFehler] = useState<string | null>(null)

  const archiv = useQuery({
    queryKey: ['archiv', boxId, betrieb.id, kasseFilter],
    queryFn:  () => api.archiv(boxId, betrieb.id, kasseFilter || undefined),
  })
  const anlegen = useMutation({
    mutationFn: (eingabe: AuftragAnlegen) => api.auftragAnlegen(eingabe),
    onSuccess: (a) => { setFrage(null); setErgebnis(a); void qc.invalidateQueries({ queryKey: ['auftraege'] }) },
  })
  const fragen = (f: Frage) => { anlegen.reset(); setDrucken(true); setFrage(f) }
  const ausfuehren = () => {
    if (!frage) return
    anlegen.mutate(frage.art === 'sonderbeleg'
      ? { art: 'sonderbeleg', boxId, mandantId: betrieb.id, kassenId: frage.kassenId, beleg: frage.beleg, drucken }
      : { art: 'dep-export', boxId, mandantId: betrieb.id, kassenId: frage.kassenId, hochladen: frage.hochladen })
  }
  const laden = async (id: string) => {
    setLadeFehler(null)
    try { await herunterladen(id) } catch (e) { setLadeFehler(e instanceof Error ? e.message : 'Download fehlgeschlagen') }
  }

  const kassen = betrieb.kassen.filter(k => k.status === 'aktiv')

  return (
    <div className="space-y-4" data-testid="rksv">
      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-subtle">RKSV</h3>
        {kassen.length === 0 ? <p className="text-sm text-ink-muted">Keine Kasse in Betrieb.</p> : (
          <div className="divide-y divide-line rounded-lg border border-line">
            {kassen.map(k => (
              <div key={k.id} className="flex flex-wrap items-center gap-2 px-3 py-2" data-testid="rksv-kasse">
                <span className="mr-auto text-sm"><span className="font-medium">{k.kassenId}</span>{k.bezeichnung && <span className="text-ink-muted"> · {k.bezeichnung}</span>}</span>
                {(['Nullbeleg', 'Monatsbeleg', 'Jahresbeleg'] as const).map(beleg => (
                  <Knopf key={beleg} variante="sekundaer" className="px-2.5 py-1 text-xs" onClick={() => fragen({ art: 'sonderbeleg', kassenId: k.kassenId, beleg })}>{beleg}</Knopf>
                ))}
                <Knopf variante="sekundaer" className="px-2.5 py-1 text-xs" onClick={() => fragen({ art: 'dep-export', kassenId: k.kassenId, hochladen: true })}>DEP-Export</Knopf>
                <Knopf variante="sekundaer" className="px-2.5 py-1 text-xs" onClick={() => fragen({ art: 'dep-export', kassenId: k.kassenId, hochladen: false })}>DEP sichern</Knopf>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-xs font-semibold uppercase tracking-wide text-ink-subtle">Archiv</h3>
          {betrieb.kassen.length > 1 && (
            <select aria-label="Kasse" value={kasseFilter} onChange={e => setKasseFilter(e.target.value)}
              className="rounded-md border border-line-strong bg-panel px-2 py-1 text-xs text-ink">
              <option value="">Alle Kassen</option>
              {betrieb.kassen.map(k => <option key={k.id} value={k.kassenId}>{k.kassenId}</option>)}
            </select>
          )}
          <Knopf variante="sekundaer" className="px-2.5 py-1 text-xs" onClick={() => void archiv.refetch()}>Aktualisieren</Knopf>
        </div>
        {ladeFehler && <Fehlermeldung>{ladeFehler}</Fehlermeldung>}
        {archiv.isError ? <Fehlermeldung>{archiv.error instanceof Error ? archiv.error.message : 'Archiv nicht geladen'}</Fehlermeldung>
          : !archiv.data ? <p className="text-sm text-ink-muted">Lädt …</p>
          : archiv.data.length === 0 ? <p className="text-sm text-ink-muted" data-testid="archiv-leer">Noch nichts im Archiv. Sonderbelege kommen, sobald die Box angebunden ist (PORTAL_RKSV_AKTIV).</p>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
                  {['Datum', 'Kasse', 'Art', 'Nr.', 'Quelle', ''].map(h => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {archiv.data.map(e => (
                    <tr key={e.id} data-testid="archiv-zeile">
                      <Zelle className="whitespace-nowrap">{datumZeit(e.zeitpunkt)}</Zelle>
                      <Zelle>{e.kassenId}</Zelle>
                      <Zelle>
                        {ART_TEXT[e.art]}
                        {e.signaturAusgefallen && <span className="ml-1.5 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-300">nicht signiert</span>}
                        {e.art === 'dep7' && <span className="block text-xs text-ink-muted">{e.anzahlBelege ?? 0} Belege · {groesse(e.groesse)}{e.aufbewahrenBis ? ` · bis ${datum(e.aufbewahrenBis)}` : ''}</span>}
                      </Zelle>
                      <Zelle>{e.belegNummer ?? '—'}</Zelle>
                      <Zelle className="text-ink-muted">{e.quelle ? QUELLE_TEXT[e.quelle] ?? e.quelle : '—'}</Zelle>
                      <Zelle className="whitespace-nowrap text-right">
                        {e.maschinenlesbarerCode && <button type="button" className="mr-3 text-brand-600 hover:underline" onClick={() => setQr(e)}>QR-Code</button>}
                        <button type="button" className="text-brand-600 hover:underline" onClick={() => void laden(e.id)}>{e.art === 'dep7' ? 'Herunterladen' : 'PDF'}</button>
                      </Zelle>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      {frage && (
        <Dialog titel={frage.art === 'sonderbeleg' ? `${frage.beleg} an Kasse ${frage.kassenId}` : `${frage.hochladen ? 'DEP-Export' : 'DEP sichern'}: Kasse ${frage.kassenId}`} onClose={() => setFrage(null)}>
          <div className="space-y-4">
            {frage.art === 'sonderbeleg' ? (
              <>
                <p className="text-sm text-ink">
                  Die Kassa erstellt einen signierten {frage.beleg} (Betrag 0 €). Er steht danach unwiderruflich im
                  Datenerfassungsprotokoll und im Archiv dieser Kasse.
                </p>
                {frage.beleg === 'Jahresbeleg' && (
                  <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300">
                    Der Jahresbeleg gehört ans Jahresende (er ist der Monatsbeleg für Dezember) und muss danach mit der App
                    „BMF Belegcheck" geprüft werden — den QR-Code zeigt das Archiv.
                  </p>
                )}
                <label className="flex items-center gap-2 text-sm text-ink">
                  <input type="checkbox" checked={drucken} onChange={e => setDrucken(e.target.checked)} />
                  Am Bondrucker der Kasse drucken
                </label>
              </>
            ) : (
              <p className="text-sm text-ink">
                {frage.hochladen
                  ? 'Die Kassa sichert das Datenerfassungsprotokoll (DEP7) und lädt es gepackt ins Archiv. Es bleibt 30 Tage zum Herunterladen.'
                  : 'Die Kassa sichert das Datenerfassungsprotokoll (DEP7) bei sich — wie „DEP sichern" an der Kassa.'}
              </p>
            )}
            <p className="text-xs text-ink-muted">Die Kassa holt den Auftrag beim nächsten Abruf ab (meist innerhalb einer halben Minute, bei älteren Kassen bis zu 2 Minuten).</p>
            {anlegen.isError && <Fehlermeldung>{anlegen.error instanceof Error ? anlegen.error.message : 'Fehlgeschlagen'}</Fehlermeldung>}
            <div className="flex justify-end gap-2">
              <Knopf variante="sekundaer" onClick={() => setFrage(null)}>Abbrechen</Knopf>
              <Knopf onClick={ausfuehren} disabled={anlegen.isPending} data-testid="rksv-ausfuehren">
                {frage.art === 'sonderbeleg' ? `${frage.beleg} erstellen` : frage.hochladen ? 'Exportieren' : 'Sichern'}
              </Knopf>
            </div>
          </div>
        </Dialog>
      )}

      {ergebnis && <RksvErgebnis auftrag={ergebnis} onFertig={() => { setErgebnis(null); void archiv.refetch() }} />}

      {qr && (
        <Dialog titel={`${ART_TEXT[qr.art]} Nr. ${qr.belegNummer ?? ''} · ${qr.kassenId}`} onClose={() => setQr(null)}>
          <div className="space-y-3 text-center" data-testid="archiv-qr">
            <div className="inline-block rounded-lg bg-white p-3"><QRCodeSVG value={qr.maschinenlesbarerCode ?? ''} size={260} level="M" /></div>
            <p className="text-sm text-ink-muted">{datumZeit(qr.zeitpunkt)} — mit der App „BMF Belegcheck" scannen.</p>
            <p className="break-all text-left font-mono text-[10px] text-ink-subtle">{qr.maschinenlesbarerCode}</p>
            <div className="flex justify-end"><Knopf onClick={() => setQr(null)}>Schließen</Knopf></div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

const STATUS_TEXT: Record<string, string> = {
  offen:          'Wartet, bis die Kassa den Auftrag abholt (meist innerhalb einer halben Minute, bei älteren Kassen bis zu 2 Minuten) …',
  abgeholt:       'Die Kassa arbeitet am Auftrag …',
  angewendet:     'Erledigt',
  fehlgeschlagen: 'Fehlgeschlagen',
  abgelehnt:      'Von der Kassa abgelehnt',
  abgelaufen:     'Abgelaufen — die Kassa hat den Auftrag nicht rechtzeitig abgeholt',
}

function RksvErgebnis({ auftrag, onFertig }: { auftrag: AuftragAngelegt; onFertig: () => void }) {
  const stand = useQuery({
    queryKey: ['auftraege'],
    queryFn:  api.auftraege,
    refetchInterval: (q) => {
      const a = q.state.data?.auftraege.find(x => x.id === auftrag.id)
      return a && (a.status === 'offen' || a.status === 'abgeholt') ? 5_000 : false
    },
  })
  const aktuell = stand.data?.auftraege.find(x => x.id === auftrag.id) ?? auftrag
  const fertig = !(aktuell.status === 'offen' || aktuell.status === 'abgeholt')
  return (
    <Dialog titel={auftrag.titel} onClose={onFertig}>
      <div className="space-y-4" data-testid="rksv-ergebnis">
        <div className="rounded-lg border border-line px-3 py-2 text-sm">
          <p className={`font-medium ${aktuell.status === 'angewendet' ? 'text-green-700 dark:text-green-400' : fertig ? 'text-red-700 dark:text-red-400' : 'text-ink'}`}>
            {STATUS_TEXT[aktuell.status] ?? aktuell.status}
          </p>
          {aktuell.zusammenfassung && <p className="mt-1 text-ink-muted">{aktuell.zusammenfassung}</p>}
          {aktuell.zeilen.length > 0 && <ul className="mt-1 list-disc pl-5 text-ink-muted">{aktuell.zeilen.map(z => <li key={z}>{z}</li>)}</ul>}
        </div>
        <div className="flex justify-end"><Knopf onClick={onFertig}>{fertig ? 'Zum Archiv' : 'Schließen'}</Knopf></div>
      </div>
    </Dialog>
  )
}
