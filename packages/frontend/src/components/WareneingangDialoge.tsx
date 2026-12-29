/** Wareneingang erfassen (Lieferant, Rechnung, Artikel mit Einkaufspreis und freiwilligen Seriennummern), ansehen und bezahlen */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Artikel, Wareneingang, WareneingangUpdate } from '@kassa/shared'
import { formatDatumDe } from '@kassa/shared'
import { artikelApi, lieferantApi, wareneingangApi } from '../lib/api'
import { getAuth } from '../lib/auth'
import { fehlerText } from '../lib/fehler'
import { formatPreis } from '../lib/format'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { leseZahl } from '../lib/positionen'
import { ArtikelSuche } from './ArtikelSuche'
import { Button } from './ui/Button'
import { Field } from './ui/Field'
import { Input } from './ui/Input'
import { Modal } from './ui/Modal'
import { Select } from './ui/Select'

const euro = (cent: number | null) => cent === null ? '' : (cent / 100).toFixed(2).replace('.', ',')
/** Leeres Feld → null, Unlesbares → undefined */
const cent = (text: string): number | null | undefined => {
  if (!text.trim()) return null
  const z = leseZahl(text)
  return z === null ? undefined : Math.round(z * 100)
}
const nummern = (text: string) => text.split(/[\n\t;,]+/).map(s => s.trim()).filter(Boolean)

/** Alles neu laden, was von Bestand, Einkaufspreis oder Seriennummern abhängt */
export function useLagerNeuLaden() {
  const qc = useQueryClient()
  return () => {
    for (const k of ['wareneingaenge', 'lagerbuchungen', 'artikel', 'seriennummern', 'inventuren', 'inventur', 'bestellvorschlag']) {
      void qc.invalidateQueries({ queryKey: [k] })
    }
  }
}

// ---------------------------------------------------------------------------
// Rechnungsdaten (beim Erfassen und später)
// ---------------------------------------------------------------------------

interface Rechnung { nummer: string; datum: string; betrag: string; faellig: string; bezahlt: string; notiz: string }

const leereRechnung: Rechnung = { nummer: '', datum: '', betrag: '', faellig: '', bezahlt: '', notiz: '' }
const vonEingang = (w: Wareneingang): Rechnung => ({
  nummer: w.rechnungsnummer ?? '', datum: w.rechnungsdatum ?? '', betrag: euro(w.rechnungsbetragCent),
  faellig: w.faelligAm ?? '', bezahlt: w.bezahltAm ?? '', notiz: w.notiz ?? '',
})

function rechnungZuInput(r: Rechnung): WareneingangUpdate | string {
  const betrag = cent(r.betrag)
  if (betrag === undefined) return 'Der Rechnungsbetrag ist ungültig'
  return {
    rechnungsnummer: r.nummer.trim() || null, rechnungsdatum: r.datum || null, rechnungsbetragCent: betrag,
    faelligAm: r.faellig || null, bezahltAm: r.bezahlt || null, notiz: r.notiz.trim() || null,
  }
}

function RechnungsFelder({ r, onChange, warenwertCent }: { r: Rechnung; onChange: (r: Rechnung) => void; warenwertCent: number }) {
  const setze = (patch: Partial<Rechnung>) => onChange({ ...r, ...patch })
  const vorschlag = (faktor: number) => setze({ betrag: euro(Math.round(warenwertCent * faktor)) })
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Rechnungsnummer des Lieferanten" htmlFor="we-rechnung">
        <Input id="we-rechnung" maxLength={60} value={r.nummer} onChange={e => setze({ nummer: e.target.value })} />
      </Field>
      <Field label="Rechnungsdatum" htmlFor="we-rechnungsdatum">
        <Input id="we-rechnungsdatum" type="date" value={r.datum} onChange={e => setze({ datum: e.target.value })} />
      </Field>
      <div>
        <Field label="Rechnungsbetrag brutto (€)" htmlFor="we-betrag">
          <Input id="we-betrag" inputMode="decimal" value={r.betrag} onChange={e => setze({ betrag: e.target.value })} />
        </Field>
        {warenwertCent > 0 && !r.betrag.trim() && (
          <p className="mt-1 space-x-3 text-xs">
            <button type="button" className="text-brand-600 hover:underline" onClick={() => vorschlag(1.2)}>Warenwert + 20 %</button>
            <button type="button" className="text-brand-600 hover:underline" onClick={() => vorschlag(1)}>ohne USt</button>
          </p>
        )}
      </div>
      <Field label="Zahlbar bis" htmlFor="we-faellig">
        <Input id="we-faellig" type="date" value={r.faellig} onChange={e => setze({ faellig: e.target.value })} />
      </Field>
      <div>
        <Field label="Bezahlt am" htmlFor="we-bezahlt">
          <Input id="we-bezahlt" type="date" value={r.bezahlt} onChange={e => setze({ bezahlt: e.target.value })} />
        </Field>
        <button type="button" className="mt-1 text-xs text-brand-600 hover:underline" onClick={() => setze({ bezahlt: r.bezahlt ? '' : heuteKalendertag() })}>
          {r.bezahlt ? 'Doch nicht bezahlt' : 'Heute bezahlt'}
        </button>
      </div>
      <Field label="Notiz" htmlFor="we-notiz">
        <Input id="we-notiz" maxLength={2000} value={r.notiz} onChange={e => setze({ notiz: e.target.value })} />
      </Field>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Erfassen
// ---------------------------------------------------------------------------

interface Zeile { schluessel: number; artikelId: string; bezeichnung: string; mitSerien: boolean; menge: string; ek: string; serien: string }
let zaehler = 0

/** `vorlage`: stornierten Eingang als Ausgangspunkt nehmen */
export function WareneingangErfassen({ vorlage, onClose, onFertig }: {
  vorlage?: Wareneingang | undefined; onClose: () => void; onFertig: (w: Wareneingang) => void
}) {
  const mandantId = getAuth()?.mandant.id ?? ''
  const qc        = useQueryClient()
  const neuLaden  = useLagerNeuLaden()
  const artikel     = useQuery({ queryKey: ['artikel', mandantId, true], queryFn: () => artikelApi.list(mandantId, true) })
  const lieferanten = useQuery({ queryKey: ['lieferanten'], queryFn: lieferantApi.list })

  const [lieferantId, setLieferantId] = useState(vorlage?.lieferantId ?? '')
  const [datum,    setDatum]    = useState(vorlage?.datum ?? heuteKalendertag())
  const [rechnung, setRechnung] = useState<Rechnung>(vorlage ? vonEingang(vorlage) : leereRechnung)
  const [zeilen,   setZeilen]   = useState<Zeile[]>(() => (vorlage?.positionen ?? []).map(p => ({
    schluessel: ++zaehler, artikelId: p.artikelId, bezeichnung: p.bezeichnung, mitSerien: p.seriennummern.length > 0,
    menge: String(p.menge), ek: euro(p.einkaufspreisCent), serien: p.seriennummern.join('\n'),
  })))
  const [fehler, setFehler] = useState<string | null>(null)

  const setze = (i: number, patch: Partial<Zeile>) => { setFehler(null); setZeilen(z => z.map((x, k) => (k === i ? { ...x, ...patch } : x))) }
  const nimm  = (a: Artikel) => {
    setFehler(null)
    setZeilen(z => [...z, { schluessel: ++zaehler, artikelId: a.id, bezeichnung: a.bezeichnung, mitSerien: a.seriennummernAktiv, menge: '1', ek: euro(a.einkaufspreisCent ?? null), serien: '' }])
  }
  const warenwert = zeilen.reduce((s, z) => s + Math.round((leseZahl(z.menge) ?? 0) * (cent(z.ek) ?? 0)), 0)

  const neuerLieferant = useMutation({
    mutationFn: (name: string) => lieferantApi.create({ name }),
    onSuccess:  async (l) => { await qc.invalidateQueries({ queryKey: ['lieferanten'] }); setLieferantId(l.id) },
    onError:    (e) => setFehler(fehlerText(e)),
  })
  const speichern = useMutation({
    mutationFn: wareneingangApi.create,
    onSuccess:  (w) => { neuLaden(); onFertig(w) },
    onError:    (e) => setFehler(fehlerText(e)),
  })

  const absenden = () => {
    if (!lieferantId) { setFehler('Bitte einen Lieferanten wählen'); return }
    if (!datum) { setFehler('Bitte das Datum des Wareneingangs angeben'); return }
    if (zeilen.length === 0) { setFehler('Bitte mindestens einen Artikel erfassen'); return }
    const kopf = rechnungZuInput(rechnung)
    if (typeof kopf === 'string') { setFehler(kopf); return }
    const positionen = []
    for (const z of zeilen) {
      const menge = leseZahl(z.menge), ek = cent(z.ek), sn = z.mitSerien ? nummern(z.serien) : []
      if (menge === null || menge <= 0 || !Number.isInteger(menge)) { setFehler(`${z.bezeichnung}: Bitte eine ganze Stückzahl angeben`); return }
      if (ek === undefined || (ek !== null && ek < 0)) { setFehler(`${z.bezeichnung}: Der Einkaufspreis ist ungültig`); return }
      if (sn.length > menge) { setFehler(`${z.bezeichnung}: ${sn.length} Seriennummern, aber nur ${menge} Stück`); return }
      positionen.push({ artikelId: z.artikelId, menge, ...(ek !== null ? { einkaufspreisCent: ek } : {}), ...(sn.length ? { seriennummern: sn } : {}) })
    }
    speichern.mutate({ lieferantId, datum, ...kopf, positionen })
  }
  const schliessen = () => { if (zeilen.length === 0 || window.confirm('Eingaben verwerfen?')) onClose() }

  return (
    <Modal open onClose={schliessen} closeOnBackdrop={false} size="xl" title="Wareneingang erfassen">
      {artikel.isLoading || lieferanten.isLoading ? <p className="py-6 text-center text-sm text-ink-subtle">Wird geladen…</p> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Field label="Lieferant" htmlFor="we-lieferant" required>
                <Select id="we-lieferant" value={lieferantId} onChange={e => { setLieferantId(e.target.value); setFehler(null) }}>
                  <option value="">Bitte wählen…</option>
                  {(lieferanten.data ?? []).filter(l => l.aktiv || l.id === lieferantId).sort((a, b) => a.name.localeCompare(b.name))
                    .map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </Select>
              </Field>
              <button type="button" disabled={neuerLieferant.isPending} className="mt-1 text-xs text-brand-600 hover:underline"
                      onClick={() => { const n = window.prompt('Name des neuen Lieferanten:')?.trim(); if (n) neuerLieferant.mutate(n) }}>
                + Neuer Lieferant
              </button>
            </div>
            <Field label="Ware erhalten am" htmlFor="we-datum" required>
              <Input id="we-datum" type="date" value={datum} onChange={e => setDatum(e.target.value)} />
            </Field>
          </div>

          <div className="space-y-3">
            <ArtikelSuche artikel={artikel.data ?? []} onWahl={nimm}
                          rechts={a => a.einkaufspreisCent !== null && a.einkaufspreisCent !== undefined ? `EK ${formatPreis(a.einkaufspreisCent)}` : ''} />
            {zeilen.map((z, i) => {
              const sn = nummern(z.serien).length
              return (
                <div key={z.schluessel} data-testid="we-position" className="space-y-2 rounded-lg border border-line bg-panel-2 p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="min-w-0 text-sm font-semibold text-ink">{z.bezeichnung}</p>
                    <button type="button" className="shrink-0 text-xs text-red-600 hover:underline" onClick={() => setZeilen(l => l.filter((_, k) => k !== i))}>Entfernen</button>
                  </div>
                  <div className="grid grid-cols-3 items-end gap-3">
                    <Field label="Menge" htmlFor={`we-menge-${i}`}>
                      <Input id={`we-menge-${i}`} aria-label={`Menge ${z.bezeichnung}`} inputMode="numeric" value={z.menge} onChange={e => setze(i, { menge: e.target.value })} />
                    </Field>
                    <Field label="EK netto je Stück (€)" htmlFor={`we-ek-${i}`}>
                      <Input id={`we-ek-${i}`} aria-label={`Einkaufspreis ${z.bezeichnung}`} inputMode="decimal" value={z.ek} onChange={e => setze(i, { ek: e.target.value })} />
                    </Field>
                    <p className="pb-2 text-right font-mono text-sm text-ink">{formatPreis(Math.round((leseZahl(z.menge) ?? 0) * (cent(z.ek) ?? 0)))}</p>
                  </div>
                  {z.mitSerien && (
                    <div>
                      <label htmlFor={`we-sn-${i}`} className="text-xs text-ink-muted">Seriennummern (freiwillig, eine je Zeile, auch per Scanner) · {sn} von {z.menge || 0}</label>
                      <textarea id={`we-sn-${i}`} aria-label={`Seriennummern ${z.bezeichnung}`} rows={2} value={z.serien} onChange={e => setze(i, { serien: e.target.value })}
                                className="mt-1 w-full rounded-md border border-line-strong bg-panel px-3 py-2 font-mono text-sm" />
                    </div>
                  )}
                </div>
              )
            })}
            <p className="flex justify-between text-sm"><span className="text-ink-muted">Warenwert netto</span><strong className="font-mono" data-testid="we-warenwert">{formatPreis(warenwert)}</strong></p>
          </div>

          <div className="border-t border-line pt-4">
            <p className="mb-3 text-sm text-ink-muted">Rechnung des Lieferanten. Ist sie noch nicht da, kannst du sie später ergänzen.</p>
            <RechnungsFelder r={rechnung} onChange={r => { setRechnung(r); setFehler(null) }} warenwertCent={warenwert} />
          </div>
          {fehler && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{fehler}</p>}
          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="secondary" onClick={schliessen}>Abbrechen</Button>
            <Button loading={speichern.isPending} onClick={absenden}>Einbuchen</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Ansehen, Rechnungsdaten ändern, stornieren
// ---------------------------------------------------------------------------

export function WareneingangDetail({ eingang, onClose, onKopieren }: { eingang: Wareneingang; onClose: () => void; onKopieren: (w: Wareneingang) => void }) {
  const neuLaden = useLagerNeuLaden()
  const [w, setW]               = useState(eingang)
  const [rechnung, setRechnung] = useState(() => vonEingang(eingang))
  const [fehler, setFehler]     = useState<string | null>(null)
  const speichern = useMutation({
    mutationFn: (i: WareneingangUpdate) => wareneingangApi.update(w.id, i),
    onSuccess:  () => { neuLaden(); onClose() },
    onError:    (e) => setFehler(fehlerText(e)),
  })
  const stornieren = useMutation({
    mutationFn: () => wareneingangApi.stornieren(w.id),
    onSuccess:  (neu) => { neuLaden(); setW(neu); setFehler(null) },
    onError:    (e) => setFehler(fehlerText(e)),
  })
  const absenden = () => {
    const i = rechnungZuInput(rechnung)
    if (typeof i === 'string') setFehler(i); else speichern.mutate(i)
  }
  return (
    <Modal open onClose={onClose} size="xl" title={`Wareneingang ${w.nummer}${w.storniertAm ? ' (storniert)' : ''}`}>
      <div className="space-y-5">
        <p className="text-sm text-ink"><strong>{w.lieferantName}</strong> · erhalten am {formatDatumDe(w.datum)}{w.benutzer ? ` · erfasst von ${w.benutzer}` : ''}</p>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs text-ink-muted"><tr><th className="px-3 py-2">Artikel</th><th className="px-3 py-2 text-right">Menge</th><th className="px-3 py-2 text-right">EK netto</th><th className="px-3 py-2 text-right">Summe</th></tr></thead>
            <tbody className="divide-y divide-line">
              {w.positionen.map((p, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 text-ink">{p.bezeichnung}{p.seriennummern.length > 0 && <span className="block break-all font-mono text-xs text-ink-muted">SN: {p.seriennummern.join(', ')}</span>}</td>
                  <td className="px-3 py-2 text-right font-mono">{p.menge}</td>
                  <td className="px-3 py-2 text-right font-mono">{p.einkaufspreisCent === null ? '–' : formatPreis(p.einkaufspreisCent)}</td>
                  <td className="px-3 py-2 text-right font-mono">{p.einkaufspreisCent === null ? '–' : formatPreis(p.menge * p.einkaufspreisCent)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t border-line font-semibold"><td className="px-3 py-2" colSpan={3}>Warenwert netto</td><td className="px-3 py-2 text-right font-mono">{formatPreis(w.warenwertCent)}</td></tr></tfoot>
          </table>
        </div>
        {!w.storniertAm && <RechnungsFelder r={rechnung} onChange={r => { setRechnung(r); setFehler(null) }} warenwertCent={w.warenwertCent} />}
        {fehler && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{fehler}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          {w.storniertAm ? (
            <>
              <Button variant="secondary" onClick={onClose}>Schließen</Button>
              <Button onClick={() => onKopieren(w)}>Berichtigt neu erfassen</Button>
            </>
          ) : (
            <>
              <Button variant="danger" loading={stornieren.isPending}
                      onClick={() => { if (window.confirm(`Wareneingang ${w.nummer} stornieren? Ware und Seriennummern werden wieder aus dem Lager genommen.`)) stornieren.mutate() }}>
                Stornieren
              </Button>
              <Button variant="secondary" onClick={onClose}>Schließen</Button>
              <Button loading={speichern.isPending} onClick={absenden}>Speichern</Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Schnell aus der Liste: Eingangsrechnung mit Datum als bezahlt vermerken */
export function BezahltDialog({ eingang, onClose }: { eingang: Wareneingang; onClose: () => void }) {
  const neuLaden = useLagerNeuLaden()
  const [datum, setDatum] = useState(heuteKalendertag)
  const speichern = useMutation({
    mutationFn: () => wareneingangApi.update(eingang.id, { bezahltAm: datum }),
    onSuccess:  () => { neuLaden(); onClose() },
  })
  return (
    <Modal open onClose={onClose} title="Eingangsrechnung bezahlt">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (datum) speichern.mutate() }}>
        <p className="flex justify-between gap-3 rounded-lg border border-line bg-panel-2 px-4 py-3 text-sm">
          <span className="text-ink">{eingang.lieferantName}{eingang.rechnungsnummer ? ` · ${eingang.rechnungsnummer}` : ''}</span>
          <strong className="font-mono text-ink">{eingang.rechnungsbetragCent === null ? '–' : formatPreis(eingang.rechnungsbetragCent)}</strong>
        </p>
        <Field label="Bezahlt am" htmlFor="eingang-bezahlt"><Input id="eingang-bezahlt" type="date" value={datum} onChange={e => setDatum(e.target.value)} /></Field>
        {speichern.isError && <p className="text-sm text-red-600" role="alert">{fehlerText(speichern.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" loading={speichern.isPending} disabled={!datum}>Als bezahlt markieren</Button>
        </div>
      </form>
    </Modal>
  )
}
