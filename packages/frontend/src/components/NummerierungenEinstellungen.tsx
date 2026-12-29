/** Einstellungen → Nummerierungen: Format der Auftragsbelege wählen und sehen, welche Nummer als nächste kommt. */

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AuftragsbelegArt, BelegnummernFormat } from '@kassa/shared'
import { mandantApi } from '../lib/api'
import { fehlerText } from '../lib/fehler'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Select } from './ui/Select'

const BELEGE: [AuftragsbelegArt, string][] = [
  ['angebot', 'Angebot'], ['auftrag', 'Auftragsbestätigung'], ['lieferschein', 'Lieferschein'], ['rechnung', 'Rechnung'], ['storno', 'Stornorechnung'],
]
const FORMAT: Record<BelegnummernFormat, string> = { laufend: 'fortlaufend', jahr: 'jedes Jahr neu ab 001' }

export function NummerierungenEinstellungen() {
  const qc         = useQueryClient()
  const stammdaten = useQuery({ queryKey: ['mandant-stammdaten'], queryFn: mandantApi.getStammdaten })
  const kreise     = useQuery({ queryKey: ['nummernkreise'], queryFn: mandantApi.getNummernkreise, staleTime: 0 })
  const [format, setFormat]   = useState<BelegnummernFormat>('laufend')
  const [kunde, setKunde]     = useState<string | null>(null)   // null = unverändert
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null)
  const gespeichert = stammdaten.data?.belegnummernFormat
  useEffect(() => { if (gespeichert) setFormat(gespeichert) }, [gespeichert])

  const kundeGueltig = kunde === null || /^[1-9]\d{0,7}$/.test(kunde.trim())
  const kundeNeu     = kunde !== null && kundeGueltig && kunde.trim() !== kreise.data?.kunde

  const speichern = useMutation({
    mutationFn: () => mandantApi.patchStammdaten({ belegnummernFormat: format, ...(kundeNeu && { kundennummerNaechste: Number(kunde) }) }),
    onSuccess: () => { setKunde(null); void qc.invalidateQueries({ queryKey: ['nummernkreise'] }); void qc.invalidateQueries({ queryKey: ['mandant-stammdaten'] }); setMeldung({ ok: true, text: 'Gespeichert' }) },
    onError:   (err) => setMeldung({ ok: false, text: fehlerText(err) }),
  })

  const fehler = stammdaten.error ?? kreise.error
  const k      = kreise.data
  const zeilen: [string, string, string][] = !k ? [] : [
    ...BELEGE.map(([art, name]): [string, string, string] => [name, k.belege[format][art], FORMAT[format]]),
    ['Bestellung beim Lieferanten', k.einkaufBestellung, FORMAT.jahr],
    ['Wareneingang', k.wareneingang, FORMAT.jahr],
    ['Kunde', k.kunde, 'ab der zuletzt eingegebenen Nummer'],
    ['Wartungsvertrag', k.wartungsvertrag, FORMAT.laufend],
  ]
  return (
    <section className="space-y-5 rounded-lg border border-line bg-panel p-6 shadow-sm" data-testid="nummerierungen">
      <div>
        <h2 className="text-base font-semibold text-ink">Nummerierungen</h2>
        <p className="mt-0.5 text-sm text-ink-muted">Welche Nummer der nächste Beleg bekommt. Bestehende Belege behalten ihre Nummer.</p>
      </div>
      {!k || !stammdaten.data ? <p className="text-sm text-ink-muted">{fehler ? fehlerText(fehler) : 'Wird geladen…'}</p> : (
        <div className="max-w-2xl space-y-4">
          <Field label="Belegnummern" htmlFor="nr-format"
                 hint="Für Angebote, Aufträge, Lieferscheine und Rechnungen, gilt ab dem nächsten Beleg. Achtung bei einem Umstieg mitten im Jahr: Nummern, die das alte Programm heuer schon vergeben hat, kämen sonst doppelt vor.">
            <Select id="nr-format" value={format} onChange={e => { setFormat(e.target.value as BelegnummernFormat); setMeldung(null) }}>
              <option value="laufend">Fortlaufend (SR-0001)</option>
              <option value="jahr">Je Jahr (R{new Date().getFullYear()}001)</option>
            </Select>
          </Field>
          <Field label="Nächste Kundennummer" htmlFor="nr-kunde"
                 hint="Neue Kunden zählen ab hier weiter, vergebene Nummern werden übersprungen. Gibst du bei einem Kunden selbst eine Nummer ein, geht es von dort weiter.">
            <Input id="nr-kunde" inputMode="numeric" maxLength={8} value={kunde ?? k.kunde} onChange={e => { setKunde(e.target.value); setMeldung(null) }} />
          </Field>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-ink-muted">
              <tr><th className="py-1.5 pr-3 font-medium">Beleg</th><th className="py-1.5 pr-3 font-medium">Nächste Nummer</th><th className="py-1.5 font-medium">Zählung</th></tr>
            </thead>
            <tbody className="divide-y divide-line border-y border-line">
              {zeilen.map(([name, nummer, zaehlung]) => (
                <tr key={name}><td className="py-1.5 pr-3 text-ink">{name}</td><td className="py-1.5 pr-3 font-mono text-ink">{nummer}</td><td className="py-1.5 text-ink-muted">{zaehlung}</td></tr>
              ))}
              <tr><td className="py-1.5 pr-3 text-ink">Kassenbeleg</td><td className="py-1.5 pr-3 text-ink-muted">je Kasse</td><td className="py-1.5 text-ink-muted">fortlaufend, gesetzlich vorgeschrieben</td></tr>
            </tbody>
          </table>
          {meldung && <p className={`text-sm ${meldung.ok ? 'text-green-700' : 'text-red-600'}`} role={meldung.ok ? 'status' : 'alert'}>{meldung.text}</p>}
          <Button loading={speichern.isPending} disabled={!kundeGueltig || (format === gespeichert && !kundeNeu)} onClick={() => { setMeldung(null); speichern.mutate() }}>Speichern</Button>
        </div>
      )}
    </section>
  )
}
