/**
 * „Drucker im Netz suchen": durchsucht bis zu vier Bereiche des LAN (nur private Netze, höchstens /24) nach Geräten und
 * kennzeichnet Drucker. Ein gefundener Drucker lässt sich direkt einrichten — das Formular ist dann mit Adresse und Port
 * vorbelegt. Es wird nur eine Verbindung aufgebaut und per SNMP nach dem Modell gefragt; gedruckt wird nichts.
 */

import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { bereichVorschlag, type ScanGeraet } from '@kassa/shared'
import { netzscanApi } from '../../lib/api'
import { geraetText, leseBereichEingabe, portName } from '../../lib/netzscan'
import { useServerHost } from '../../lib/serverHost'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'

export function NetzScanModal({ sichtbar, vorhanden, onClose, onUebernehmen }: {
  /** false, solange das Formular „Drucker einrichten" darüber offen ist — das Ergebnis bleibt erhalten */
  sichtbar:      boolean
  /** Adressen schon eingerichteter Drucker → Name, damit die Liste sie als „schon eingerichtet" zeigt */
  vorhanden:     ReadonlyMap<string, string>
  onClose:       () => void
  onUebernehmen: (g: ScanGeraet) => void
}) {
  const vorschlag = useQuery({ queryKey: ['netzscan-vorschlag'], queryFn: netzscanApi.vorschlag, staleTime: 0 })
  const { host } = useServerHost()
  const [eingabe, setEingabe] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)

  // Vorbelegen, sobald der Vorschlag da ist — sonst das Netz, über das der Browser die Kassa erreicht
  useEffect(() => {
    if (eingabe !== null || vorschlag.isLoading) return
    const bereiche = vorschlag.data?.bereiche.length ? vorschlag.data.bereiche : bereichVorschlag(host ? [host] : [])
    setEingabe(bereiche.join(', '))
  }, [eingabe, vorschlag.isLoading, vorschlag.data, host])

  const scan = useMutation({
    mutationFn: (bereiche: string[]) => netzscanApi.scan(bereiche),
    onError: (err) => setFehler(err instanceof Error ? err.message : String(err)),
  })

  function suchen() {
    setFehler(null)
    const b = leseBereichEingabe(eingabe ?? '')
    if (!b.ok) { setFehler(b.fehler); return }
    scan.mutate(b.bereiche)
  }

  const ergebnis = scan.data
  const drucker = ergebnis?.geraete.filter(g => g.drucker).length ?? 0
  return (
    <Modal open={sichtbar} onClose={onClose} title="Drucker im Netz suchen" size="xl" closeOnBackdrop={!scan.isPending}>
      <div className="space-y-4">
        <p className="text-sm text-ink-muted">
          Sucht im Netzwerk der Kassa nach Geräten und erkennt Drucker an den Ports 9100, 515 und 631; per SNMP wird nach Modell
          und Name gefragt. Gedruckt wird dabei nichts. Ein Bereich mit 254 Adressen dauert einige Sekunden.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[16rem] flex-1">
            <Field label="Bereiche" hint="bis zu vier, nur private Netze, je Bereich höchstens /24 — z. B. 192.168.1.0/24">
              <Input aria-label="Bereiche" data-testid="netzscan-bereiche" value={eingabe ?? ''} placeholder="192.168.1.0/24"
                onChange={e => setEingabe(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') suchen() }} />
            </Field>
          </div>
          <Button onClick={suchen} loading={scan.isPending} disabled={scan.isPending} data-testid="netzscan-suchen">Suchen</Button>
        </div>

        {fehler && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="netzscan-fehler">{fehler}</div>}
        {scan.isPending && <p className="text-sm text-ink-muted">Suche läuft …</p>}

        {ergebnis && !scan.isPending && (
          <div className="space-y-2" data-testid="netzscan-ergebnis">
            <p className="text-sm text-ink">
              {ergebnis.geraete.length === 0
                ? `Keine Geräte gefunden (${ergebnis.adressen} Adressen in ${ergebnis.bereiche.join(', ')}).`
                : `${ergebnis.geraete.length} ${ergebnis.geraete.length === 1 ? 'Gerät' : 'Geräte'} gefunden, davon ${drucker} Drucker (${ergebnis.adressen} Adressen in ${Math.max(1, Math.round(ergebnis.dauerMs / 1000))} s).`}
            </p>
            {ergebnis.geraete.length > 0 && (
              <div className="max-h-[50vh] overflow-auto rounded-lg border border-line">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-panel-2 text-ink-muted">
                    <tr>
                      <th className="px-2 py-1.5 font-semibold">Adresse</th>
                      <th className="px-2 py-1.5 font-semibold">Offene Ports</th>
                      <th className="px-2 py-1.5 font-semibold">Modell / Name</th>
                      <th className="px-2 py-1.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {ergebnis.geraete.map(g => {
                      const schon = vorhanden.get(g.ip)
                      return (
                        <tr key={g.ip} data-testid="netzscan-geraet" data-drucker={g.drucker} className={g.drucker ? 'bg-emerald-50/60' : ''}>
                          <td className="px-2 py-1.5 font-mono text-ink">
                            {g.ip}
                            {g.drucker && <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 font-sans text-[11px] font-medium text-emerald-800">Drucker</span>}
                          </td>
                          <td className="px-2 py-1.5 text-ink-muted">{g.ports.map(portName).join(', ')}</td>
                          <td className="px-2 py-1.5 text-ink-muted">{geraetText(g)}</td>
                          <td className="px-2 py-1.5 text-right whitespace-nowrap">
                            {schon
                              ? <span className="text-ink-subtle">schon eingerichtet: {schon}</span>
                              : g.drucker && (
                                <button type="button" data-testid="netzscan-uebernehmen" onClick={() => onUebernehmen(g)}
                                  className="rounded border border-line-strong px-2 py-1 text-ink hover:border-brand-400">Einrichten</button>
                              )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end border-t border-line pt-3">
          <Button variant="secondary" onClick={onClose} data-testid="netzscan-schliessen">Schließen</Button>
        </div>
      </div>
    </Modal>
  )
}
