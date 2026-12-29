/** Schwund, Bruch, Eigenverbrauch und Bestandskorrekturen buchen, mit Aufstellung zu Einkaufswerten für die Buchhaltung */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { Artikel, LagerAbgangArt, LagerbuchungArt } from '@kassa/shared'
import { formatDatumDe, LAGERBUCHUNG_ART_LABELS, LagerAbgangArtSchema } from '@kassa/shared'
import { artikelApi, lagerbuchungApi, seriennummerApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { alsCsv, ladeCsvHerunter } from '../lib/bestellvorschlagExport'
import { aufstellung, aufstellungCsv, summenJeArt } from '../lib/einkauf-auswertung'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { leseZahl } from '../lib/positionen'
import { drucke } from '../lib/tabellendruck'
import { ArtikelSuche } from '../components/ArtikelSuche'
import { useLagerNeuLaden } from '../components/WareneingangDialoge'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'
import { Zeitraum } from './EingangsrechnungenPage'

const ABGAENGE = LagerAbgangArtSchema.options
const GRUPPEN: Record<'abgang' | 'inventur' | 'zugang' | 'alle', { text: string; arten: readonly LagerbuchungArt[] }> = {
  abgang:   { text: 'Schwund, Bruch, Eigenverbrauch', arten: ABGAENGE },
  inventur: { text: 'Inventur & Korrektur', arten: ['korrektur', 'inventur'] },
  zugang:   { text: 'Zugänge', arten: ['wareneingang', 'anfangsbestand'] },
  alle:     { text: 'Alle', arten: Object.keys(LAGERBUCHUNG_ART_LABELS) as LagerbuchungArt[] },
}

export function LagerbuchungenPage() {
  const jahr = heuteKalendertag().slice(0, 4)
  const [von, setVon] = useState(`${jahr}-01-01`)
  const [bis, setBis] = useState(`${jahr}-12-31`)
  const [gruppe, setGruppe] = useState<keyof typeof GRUPPEN>('abgang')
  const [dialog, setDialog] = useState<'abgang' | 'korrektur' | null>(null)
  const neuLaden = useLagerNeuLaden()

  const abfrage = useQuery({
    queryKey: ['lagerbuchungen', von, bis],
    queryFn:  () => lagerbuchungApi.list({ ...(von ? { von } : {}), ...(bis ? { bis } : {}) }),
  })
  const stornieren = useMutation({ mutationFn: lagerbuchungApi.stornieren, onSuccess: neuLaden, onError: e => alert(fehlerText(e)) })
  const liste    = (abfrage.data ?? []).filter(b => GRUPPEN[gruppe].arten.includes(b.art))
  const gueltige = liste.filter(b => !b.storniertAm)
  const summen   = summenJeArt(liste)
  const zeitraum = `${von ? formatDatumDe(von) : 'Beginn'} bis ${bis ? formatDatumDe(bis) : 'heute'}`

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">Schwund &amp; Korrektur</h1>
          <p className="mt-0.5 text-sm text-ink-muted">Schwund, Bruch, Eigenverbrauch und Korrekturen mit ihren Einkaufswerten.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setDialog('korrektur')}>Bestand korrigieren</Button>
          <Button onClick={() => setDialog('abgang')}>+ Schwund, Bruch, Eigenverbrauch</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Zeitraum von={von} bis={bis} onVon={setVon} onBis={setBis} />
        <div className="flex gap-2">
          <Button variant="secondary" disabled={gueltige.length === 0} onClick={() => ladeCsvHerunter(alsCsv(aufstellungCsv(liste)), `lagerbuchungen-${von || 'beginn'}-${bis || 'heute'}.csv`)}>CSV</Button>
          <Button variant="secondary" disabled={gueltige.length === 0} onClick={() => drucke(aufstellung(liste, getAuth()?.mandant.firmenname ?? '', zeitraum))}>🖨 Aufstellung drucken</Button>
        </div>
      </div>
      <div className="flex w-fit flex-wrap overflow-hidden rounded-lg border border-line">
        {(Object.keys(GRUPPEN) as (keyof typeof GRUPPEN)[]).map(k => (
          <button key={k} type="button" onClick={() => setGruppe(k)}
                  className={`border-r border-line px-3 py-1.5 text-xs font-medium last:border-0 ${gruppe === k ? 'bg-brand-600 text-white' : 'bg-panel text-ink-muted hover:bg-panel-2'}`}>
            {GRUPPEN[k].text}
          </button>
        ))}
      </div>

      {summen.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3" data-testid="lager-summen">
          {summen.map(s => (
            <div key={s.art} className="rounded-xl border border-line bg-panel p-4">
              <p className="text-xl font-bold text-ink">{formatPreis(s.wertCent)}</p>
              <p className="mt-0.5 text-xs text-ink-muted">{LAGERBUCHUNG_ART_LABELS[s.art]} · {s.menge} Stk.</p>
              {s.ohnePreis > 0 && <p className="mt-0.5 text-xs text-amber-700">{s.ohnePreis} ohne Einkaufspreis</p>}
            </div>
          ))}
        </div>
      )}

      {abfrage.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(abfrage.error)}</p>}
      {abfrage.isLoading ? <p className="text-sm text-ink-muted">Wird geladen…</p> : liste.length === 0 ? (
        <p className="py-16 text-center text-ink-muted">Keine Buchungen in diesem Zeitraum.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="border-b border-line bg-panel-2 text-left text-xs text-ink-muted">
              <tr><th className="px-4 py-3">Datum</th><th className="px-4 py-3">Art</th><th className="px-4 py-3">Artikel</th><th className="px-4 py-3 text-right">Menge</th><th className="px-4 py-3 text-right">Bestand danach</th><th className="px-4 py-3 text-right">EK netto</th><th className="px-4 py-3 text-right">Wert netto</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {liste.map(b => (
                <tr key={b.id} className={b.storniertAm ? 'text-ink-subtle line-through' : 'text-ink'}>
                  <td className="px-4 py-3">{formatDatumDe(b.datum)}</td>
                  <td className="px-4 py-3">{LAGERBUCHUNG_ART_LABELS[b.art]}</td>
                  <td className="px-4 py-3">{b.bezeichnung}<span className="block text-xs text-ink-muted">{[b.grund, b.seriennummern.length ? `SN ${b.seriennummern.join(', ')}` : '', b.benutzer].filter(Boolean).join(' · ')}</span></td>
                  <td className="px-4 py-3 text-right font-mono">{b.menge > 0 ? `+${b.menge}` : b.menge}</td>
                  <td className="px-4 py-3 text-right font-mono">{b.bestandNachher ?? '–'}</td>
                  <td className="px-4 py-3 text-right font-mono">{b.einkaufspreisCent === null ? '–' : formatPreis(b.einkaufspreisCent)}</td>
                  <td className="px-4 py-3 text-right font-mono">{b.wertCent === null ? '–' : formatPreis(b.wertCent)}</td>
                  <td className="px-4 py-3 text-right">
                    {!b.storniertAm && (b.art === 'korrektur' || (ABGAENGE as readonly string[]).includes(b.art)) && (
                      <button type="button" disabled={stornieren.isPending} className="text-xs font-medium text-red-600 hover:underline"
                              onClick={() => { if (window.confirm('Diese Buchung stornieren? Der Bestand ist dann wieder wie vorher.')) stornieren.mutate(b.id) }}>Stornieren</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog && <BuchungDialog korrektur={dialog === 'korrektur'} onClose={() => setDialog(null)} />}
    </div>
  )
}

function BuchungDialog({ korrektur, onClose }: { korrektur: boolean; onClose: () => void }) {
  const mandantId = getAuth()?.mandant.id ?? ''
  const neuLaden  = useLagerNeuLaden()
  const stamm     = useQuery({ queryKey: ['artikel', mandantId, true], queryFn: () => artikelApi.list(mandantId, true) })
  const [artikel, setArtikel] = useState<Artikel | null>(null)
  const [art,     setArt]     = useState<LagerAbgangArt>('schwund')
  const [menge,   setMenge]   = useState('')
  const [ek,      setEk]      = useState('')
  const [datum,   setDatum]   = useState(heuteKalendertag)
  const [grund,   setGrund]   = useState('')
  const [serien,  setSerien]  = useState<string[]>([])
  const pool = useQuery({
    queryKey: ['seriennummern', artikel?.id, 'verfuegbar'],
    queryFn:  () => seriennummerApi.list({ artikelId: artikel!.id, status: 'verfuegbar' }),
    enabled:  !korrektur && !!artikel?.seriennummernAktiv,
  })
  const waehle = (a: Artikel) => {
    setArtikel(a); setSerien([]); setMenge(korrektur ? '' : '1')
    setEk(a.einkaufspreisCent == null ? '' : (a.einkaufspreisCent / 100).toFixed(2).replace('.', ','))
  }

  const stueck  = leseZahl(menge)
  const preis   = ek.trim() ? leseZahl(ek) : null
  const bestand = artikel?.lagerstandMenge ?? 0
  const gueltig = !!artikel && !!datum && stueck !== null && Number.isInteger(stueck) &&
    (korrektur ? stueck >= 0 : stueck > 0 && serien.length <= stueck && (!ek.trim() || (preis !== null && preis >= 0)))
  const speichern = useMutation({
    mutationFn: async () => {
      const kopf = { artikelId: artikel!.id, datum, ...(grund.trim() ? { grund: grund.trim() } : {}) }
      return korrektur
        ? lagerbuchungApi.korrektur({ ...kopf, neuerBestand: stueck! })
        : lagerbuchungApi.abgang({ ...kopf, art, menge: stueck!, ...(preis !== null ? { einkaufspreisCent: Math.round(preis * 100) } : {}), ...(serien.length ? { seriennummern: serien } : {}) })
    },
    onSuccess: () => { neuLaden(); onClose() },
  })

  return (
    <Modal open onClose={onClose} closeOnBackdrop={false} title={korrektur ? 'Bestand korrigieren (Einzelinventur)' : 'Schwund, Bruch oder Eigenverbrauch'}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (gueltig) speichern.mutate() }}>
        {!korrektur && (
          <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-line">
            {ABGAENGE.map(a => (
              <button key={a} type="button" aria-pressed={art === a} onClick={() => setArt(a)}
                      className={`px-2 py-2 text-sm font-medium ${art === a ? 'bg-brand-600 text-white' : 'bg-panel text-ink-muted hover:bg-panel-2'}`}>
                {LAGERBUCHUNG_ART_LABELS[a]}
              </button>
            ))}
          </div>
        )}
        {artikel ? (
          <div className="flex items-baseline justify-between gap-3 rounded-lg border border-line bg-panel-2 px-4 py-3 text-sm">
            <span className="font-semibold text-ink">{artikel.bezeichnung}
              <span className="block text-xs font-normal text-ink-muted">{artikel.lagerstandAktiv ? `Bestand laut Kassa: ${bestand}` : 'Noch ohne Lagerführung'}</span></span>
            <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setArtikel(null)}>Anderer Artikel</button>
          </div>
        ) : <ArtikelSuche artikel={stamm.data ?? []} onWahl={waehle} autoFocus />}
        {artikel && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={korrektur ? 'Gezählter Bestand' : 'Menge'} htmlFor="lb-menge">
                <Input id="lb-menge" inputMode="numeric" autoFocus value={menge} onChange={e => setMenge(e.target.value)} />
              </Field>
              <Field label="Datum" htmlFor="lb-datum"><Input id="lb-datum" type="date" value={datum} onChange={e => setDatum(e.target.value)} /></Field>
            </div>
            {korrektur
              ? stueck !== null && gueltig && <p className="text-sm text-ink-muted">Differenz: <strong className="text-ink">{stueck - bestand > 0 ? '+' : ''}{stueck - bestand}</strong></p>
              : <Field label="Einkaufspreis netto je Stück (€)" htmlFor="lb-ek" {...(!ek.trim() ? { hint: 'Ohne Einkaufspreis fehlt der Wert in der Aufstellung.' } : {})}>
                  <Input id="lb-ek" inputMode="decimal" value={ek} onChange={e => setEk(e.target.value)} />
                </Field>}
            {!korrektur && (pool.data?.length ?? 0) > 0 && (
              <div>
                <p className="mb-1 text-sm font-medium text-ink">Welches Gerät? (freiwillig)</p>
                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                  {pool.data!.map(({ seriennummer: sn }) => (
                    <button key={sn} type="button" aria-pressed={serien.includes(sn)} onClick={() => setSerien(l => l.includes(sn) ? l.filter(x => x !== sn) : [...l, sn])}
                            className={`rounded-md border px-2.5 py-1 font-mono text-xs ${serien.includes(sn) ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong text-ink'}`}>{sn}</button>
                  ))}
                </div>
                {stueck !== null && serien.length > stueck && <p className="mt-1 text-xs text-red-600">Mehr Seriennummern als Stück gewählt.</p>}
              </div>
            )}
            <Field label="Grund (freiwillig)" htmlFor="lb-grund"><Input id="lb-grund" maxLength={300} value={grund} onChange={e => setGrund(e.target.value)} /></Field>
          </>
        )}
        {speichern.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(speichern.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" loading={speichern.isPending} disabled={!gueltig}>Buchen</Button>
        </div>
      </form>
    </Modal>
  )
}
