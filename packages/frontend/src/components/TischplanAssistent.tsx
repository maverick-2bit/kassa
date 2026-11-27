/**
 * TischplanAssistent — erzeugt einen Saalplan aus Reihen und Tafeln.
 *
 * Eingaben: Tafeln je Reihe, Tischnummern je Tafel, Startnummer, Präfix,
 * Nummerierung (horizontal/vertikal, optional mit Zehnersprung), Ausrichtung
 * der Tafeln, Lage von Bühne und Bar.
 * Vorschau: Tischnummer anklicken → direkt überschreiben (Enter springt weiter).
 * Übernahme: als grafischer Tischplan (Saal-Anordnung inkl. Bühne/Bar) oder nur
 * die Tischnummern (schlichtes Raster) — in einen neuen Bereich oder als Ersatz
 * eines bestehenden.
 *
 * Die Rechnung (Nummern + Positionen) liegt in @kassa/shared/tischplan-generator.
 */

import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type {
  TischplanAssistentOptionen,
  TischplanAssistentReihe,
  TischplanBereich,
  TischplanFarbe,
  TischplanZonePosition,
} from '@kassa/shared'
import {
  ASSISTENT_GRENZEN,
  TISCHPLAN_ASSISTENT_STANDARD,
  erzeugeNummernRaster,
  erzeugeTischplan,
  istTisch,
  nummeriereTische,
  pruefeAssistentOptionen,
  pruefeTischnummern,
} from '@kassa/shared'
import { tischplanApi } from '../lib/api'
import { Modal } from './ui/Modal'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import { Select } from './ui/Select'
import { TISCHPLAN_FARBE_BG, TISCHPLAN_FARBE_TEXT } from './tischplanFarben'
import { TischplanDruckModal } from './TischplanDruckModal'

type Modus = 'grafisch' | 'nummern'

export function TischplanAssistent({
  open, onClose, kasseId, bereiche, onUebernommen,
}: {
  open:          boolean
  onClose:       () => void
  kasseId:       string
  bereiche:      TischplanBereich[]
  onUebernommen: (bereichId: string) => void
}) {
  const qc = useQueryClient()

  const [opt, setOpt]           = useState<TischplanAssistentOptionen>(TISCHPLAN_ASSISTENT_STANDARD)
  const [nummern, setNummern]   = useState<Record<string, string>>({})
  const [bearbeite, setBearbeite] = useState<string | null>(null)
  const [name, setName]         = useState('Saal')
  const [ziel, setZiel]         = useState<string>('neu')     // 'neu' | Bereich-ID
  const [modus, setModus]       = useState<Modus>('grafisch')
  const [fehler, setFehler]     = useState<string | null>(null)
  const [druckOffen, setDruckOffen] = useState(false)

  const set = <K extends keyof TischplanAssistentOptionen>(k: K, v: TischplanAssistentOptionen[K]) =>
    setOpt((o) => ({ ...o, [k]: v }))
  const setReihe = (i: number, patch: Partial<TischplanAssistentReihe>) =>
    setOpt((o) => ({ ...o, reihen: o.reihen.map((r, j) => (j === i ? { ...r, ...patch } : r)) }))

  const eingabeFehler = pruefeAssistentOptionen(opt)
  const plan = useMemo(
    () => (eingabeFehler ? null : erzeugeTischplan(opt, nummern)),
    [opt, nummern, eingabeFehler],
  )
  // Reihenfolge der Nummerierung — für „Enter springt zum nächsten Tisch" und das Nummern-Raster
  const reihenfolge = useMemo(
    () => (eingabeFehler ? [] : nummeriereTische(opt).map((t) => t.schluessel)),
    [opt, eingabeFehler],
  )

  const tische = plan?.elemente.filter((e) => e.art === 'tisch') ?? []
  const probleme = pruefeTischnummern(plan?.elemente ?? [])

  // Nummern, die es in ANDEREN Bereichen schon gibt (der ersetzte zählt nicht)
  const vergeben = useMemo(() => new Set(
    bereiche
      .filter((b) => b.id !== ziel)
      .flatMap((b) => b.elemente.filter(istTisch).map((e) => e.bezeichnung.trim().toLowerCase())),
  ), [bereiche, ziel])
  const kollision = tische.filter((t) => vergeben.has(t.bezeichnung.trim().toLowerCase()))

  const zielBereich = bereiche.find((b) => b.id === ziel) ?? null
  const manuellGeaendert = Object.keys(nummern).length

  const blockiert =
    eingabeFehler ??
    plan?.warnung ??
    (probleme.leer.length ? `${probleme.leer.length} Tisch(e) ohne Nummer.` : null) ??
    (probleme.doppelt.size ? `Doppelte Nummer(n): ${[...probleme.doppelt].join(', ')}` : null) ??
    (kollision.length
      ? `Schon in einem anderen Bereich vergeben: ${kollision.slice(0, 8).map((t) => t.bezeichnung).join(', ')}${kollision.length > 8 ? ' …' : ''}`
      : null) ??
    (!name.trim() ? 'Bereichsname fehlt.' : null)

  // Was übernommen (und gedruckt) wird: Saal-Anordnung oder schlichtes Nummern-Raster
  const zielElemente = useMemo(() => {
    if (!plan) return []
    if (modus === 'grafisch') return plan.elemente.map(({ schluessel: _s, ...e }) => e)
    return erzeugeNummernRaster(
      reihenfolge.map((k) => plan.elemente.find((t) => t.schluessel === k)!.bezeichnung),
      opt.plaetzeJeTisch,
    )
  }, [plan, modus, reihenfolge, opt.plaetzeJeTisch])

  const uebernahmeMut = useMutation({
    mutationFn: () => {
      const elemente = zielElemente
      return tischplanApi.uebernehme({
        kasseId,
        name: name.trim(),
        ...(zielBereich ? { ersetzeBereichId: zielBereich.id } : {}),
        elemente,
      })
    },
    onSuccess: (b) => {
      // Tischplan steckt unter mehreren Schlüsseln (Editor, Tische, QR, POS-Konfig)
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('tischplan') })
      onUebernommen(b.id)
      setNummern({})
      setZiel('neu')
      onClose()
    },
    onError: (err) => setFehler(err instanceof Error ? err.message : String(err)),
  })

  const uebernehmen = () => {
    setFehler(null)
    if (zielBereich && zielBereich.elemente.length > 0 && !confirm(
      `Bereich „${zielBereich.name}" ersetzen? Seine ${zielBereich.elemente.length} Element(e) werden gelöscht; ` +
      'Reservierungen an diesen Tischen verlieren die Tischzuordnung.',
    )) return
    uebernahmeMut.mutate()
  }

  const nummerSetzen = (schluessel: string, wert: string, vorschlag: string) => {
    setNummern((n) => {
      const neu = { ...n }
      if (wert.trim() === vorschlag) delete neu[schluessel]
      else neu[schluessel] = wert
      return neu
    })
  }
  const naechster = (schluessel: string) => {
    const i = reihenfolge.indexOf(schluessel)
    setBearbeite(i >= 0 && i < reihenfolge.length - 1 ? reihenfolge[i + 1]! : null)
  }
  const vorschlaege = useMemo(
    () => new Map(eingabeFehler ? [] : nummeriereTische(opt).map((t) => [t.schluessel, t.nummer])),
    [opt, eingabeFehler],
  )

  return (
    <Modal open={open} onClose={onClose} title="Tischplan-Assistent" size="xl" closeOnBackdrop={false}>
      <div className="flex flex-col lg:flex-row gap-5">
        {/* ── Eingaben ───────────────────────────────────────────── */}
        <div className="lg:w-72 shrink-0 space-y-4 text-sm">
          <div>
            <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-1.5">Reihen</p>
            <div className="space-y-1.5">
              <div className="grid grid-cols-[2.5rem_1fr_1fr_1.5rem] gap-1.5 text-[11px] text-ink-subtle">
                <span />
                <span>Tafeln</span>
                <span>Tische je Tafel</span>
                <span />
              </div>
              {opt.reihen.map((r, i) => (
                <div key={i} className="grid grid-cols-[2.5rem_1fr_1fr_1.5rem] gap-1.5 items-center">
                  <span className="text-xs text-ink-muted">R{i + 1}</span>
                  <Input
                    type="number" min={1} max={ASSISTENT_GRENZEN.tafeln}
                    aria-label={`Reihe ${i + 1}: Tafeln`}
                    value={r.tafeln}
                    onChange={(e) => setReihe(i, { tafeln: Number(e.target.value) })}
                    className="h-8 w-full text-sm"
                  />
                  <Input
                    type="number" min={1} max={ASSISTENT_GRENZEN.tischeProTafel}
                    aria-label={`Reihe ${i + 1}: Tische je Tafel`}
                    value={r.tischeProTafel}
                    onChange={(e) => setReihe(i, { tischeProTafel: Number(e.target.value) })}
                    className="h-8 w-full text-sm"
                  />
                  <button
                    type="button"
                    title="Reihe entfernen"
                    disabled={opt.reihen.length <= 1}
                    onClick={() => set('reihen', opt.reihen.filter((_, j) => j !== i))}
                    className="text-ink-subtle hover:text-red-600 disabled:opacity-30"
                  >✕</button>
                </div>
              ))}
            </div>
            <Button
              size="sm" variant="secondary" className="mt-2 text-xs"
              disabled={opt.reihen.length >= ASSISTENT_GRENZEN.reihen}
              onClick={() => set('reihen', [...opt.reihen, { ...opt.reihen[opt.reihen.length - 1]! }])}
            >
              + Reihe
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Startnummer</span>
              <Input
                type="number" min={0} value={opt.startnummer}
                onChange={(e) => set('startnummer', Number(e.target.value))}
                className="mt-0.5 h-8 w-full text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Präfix (optional)</span>
              <Input
                value={opt.praefix} maxLength={10} placeholder="z. B. T"
                onChange={(e) => set('praefix', e.target.value)}
                className="mt-0.5 h-8 w-full text-sm"
              />
            </label>
          </div>

          <fieldset>
            <legend className="text-xs font-medium text-ink-muted mb-1">Nummerierung</legend>
            <div className="flex rounded-md border border-line-strong overflow-hidden text-xs">
              {(['horizontal', 'vertikal'] as const).map((n) => (
                <button
                  key={n} type="button"
                  onClick={() => set('nummerierung', n)}
                  className={`flex-1 py-1.5 ${opt.nummerierung === n ? 'bg-brand-600 text-white' : 'bg-panel text-ink hover:bg-panel-2'}`}
                >
                  {n === 'horizontal' ? '→ horizontal' : '↓ vertikal'}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-ink-subtle leading-tight">
              {opt.nummerierung === 'horizontal'
                ? 'Zeilenweise quer über alle Tafeln einer Reihe.'
                : 'Tafel für Tafel, entlang der Tafel.'}
            </p>
            <label className="mt-1.5 flex items-start gap-1.5 cursor-pointer">
              <input
                type="checkbox" checked={opt.zehnerSprung}
                onChange={(e) => set('zehnerSprung', e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5"
              />
              <span className="text-xs text-ink leading-tight">
                Jede {opt.nummerierung === 'horizontal' ? 'Zeile' : 'Tafel'} beginnt beim nächsten Zehner
                <span className="block text-[11px] text-ink-subtle">z. B. 11–17, dann 21–27</span>
              </span>
            </label>
          </fieldset>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Tafeln stehen</span>
              <Select
                value={opt.tafelAusrichtung}
                onChange={(e) => set('tafelAusrichtung', e.target.value as TischplanAssistentOptionen['tafelAusrichtung'])}
                className="mt-0.5 w-full py-1 text-sm"
              >
                <option value="senkrecht">senkrecht</option>
                <option value="waagrecht">waagrecht</option>
              </Select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-ink-muted">Plätze je Tisch</span>
              <Input
                type="number" min={0} max={50} value={opt.plaetzeJeTisch}
                onChange={(e) => set('plaetzeJeTisch', Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
                className="mt-0.5 h-8 w-full text-sm"
              />
            </label>
            <ZoneWahl label="Bühne" wert={opt.buehne} onChange={(v) => set('buehne', v)} />
            <ZoneWahl label="Bar"   wert={opt.bar}    onChange={(v) => set('bar', v)} />
          </div>
        </div>

        {/* ── Vorschau + Übernahme ───────────────────────────────── */}
        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-xs text-ink-muted">
              {tische.length} Tische · Nummer anklicken zum Ändern (Enter = nächster Tisch)
            </p>
            {manuellGeaendert > 0 && (
              <button
                type="button"
                onClick={() => setNummern({})}
                className="text-xs text-brand-600 hover:underline shrink-0"
              >
                {manuellGeaendert} geänderte Nummer(n) zurücksetzen
              </button>
            )}
          </div>

          <div className="relative w-full aspect-[4/3] bg-panel-2 rounded-xl border-2 border-dashed border-line-strong overflow-hidden select-none [container-type:inline-size]">
            {!plan && (
              <p className="absolute inset-0 flex items-center justify-center text-sm text-red-600 px-6 text-center">
                {eingabeFehler}
              </p>
            )}
            {plan?.elemente.map((el) => {
              const pos = { left: `${el.x}%`, top: `${el.y}%`, width: `${el.breite}%`, height: `${el.hoehe}%` }
              if (el.art !== 'tisch') {
                const f = el.farbe as TischplanFarbe
                return (
                  <div
                    key={el.art}
                    style={{ position: 'absolute', ...pos }}
                    className={`flex items-center justify-center rounded-lg border-2 font-bold tracking-widest uppercase text-xs ${TISCHPLAN_FARBE_BG[f]} ${TISCHPLAN_FARBE_TEXT[f]}`}
                  >
                    {el.bezeichnung}
                  </div>
                )
              }
              const s = el.schluessel!
              const key = el.bezeichnung.trim().toLowerCase()
              const problem = !key || probleme.doppelt.has(key) || vergeben.has(key)
              const geaendert = s in nummern
              return (
                <div key={s} style={{ position: 'absolute', ...pos }}>
                  {bearbeite === s ? (
                    <input
                      autoFocus
                      defaultValue={el.bezeichnung}
                      maxLength={40}
                      aria-label="Tischnummer"
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={(e) => { nummerSetzen(s, e.currentTarget.value, vorschlaege.get(s) ?? ''); setBearbeite((b) => (b === s ? null : b)) }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { nummerSetzen(s, e.currentTarget.value, vorschlaege.get(s) ?? ''); naechster(s) }
                        if (e.key === 'Escape') { e.stopPropagation(); setBearbeite(null) }
                      }}
                      className="w-full h-full rounded border-2 border-brand-500 bg-panel text-center text-[11px] font-bold text-ink outline-none px-0"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBearbeite(s)}
                      title={problem ? 'Nummer leer, doppelt oder schon vergeben' : 'Nummer ändern'}
                      className={`w-full h-full rounded border-2 text-[clamp(0.65rem,2.3cqw,1.1rem)] font-extrabold leading-none overflow-hidden ${
                        problem
                          ? 'border-red-500 bg-red-100 text-red-800'
                          : geaendert
                            ? 'border-brand-500 bg-brand-50 text-brand-800'
                            : 'border-ink-muted bg-panel text-ink hover:border-brand-400'
                      }`}
                    >
                      {el.bezeichnung || '?'}
                    </button>
                  )}
                </div>
              )
            })}
          </div>

          {/* Übernahme */}
          <div className="rounded-lg border border-line bg-panel-2 p-3 space-y-2.5">
            <div className="grid sm:grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs font-medium text-ink-muted">Übernehmen in</span>
                <Select
                  value={ziel}
                  onChange={(e) => {
                    setZiel(e.target.value)
                    const b = bereiche.find((x) => x.id === e.target.value)
                    if (b) setName(b.name)
                  }}
                  className="mt-0.5 w-full py-1 text-sm"
                >
                  <option value="neu">Neuer Bereich</option>
                  {bereiche.map((b) => (
                    <option key={b.id} value={b.id}>„{b.name}" ersetzen ({b.elemente.length} Elemente)</option>
                  ))}
                </Select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-ink-muted">Bereichsname</span>
                <Input
                  value={name} maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-0.5 h-8 w-full text-sm"
                />
              </label>
            </div>

            <fieldset className="space-y-1">
              <legend className="text-xs font-medium text-ink-muted mb-1">Was übernehmen?</legend>
              <label className="flex items-start gap-1.5 cursor-pointer">
                <input type="radio" name="tpa-modus" checked={modus === 'grafisch'} onChange={() => setModus('grafisch')} className="mt-0.5" />
                <span className="text-xs text-ink leading-tight">
                  Grafischer Tischplan
                  <span className="block text-[11px] text-ink-subtle">Anordnung wie in der Vorschau, inkl. Bühne und Bar</span>
                </span>
              </label>
              <label className="flex items-start gap-1.5 cursor-pointer">
                <input type="radio" name="tpa-modus" checked={modus === 'nummern'} onChange={() => setModus('nummern')} className="mt-0.5" />
                <span className="text-xs text-ink leading-tight">
                  Nur die Tischnummern
                  <span className="block text-[11px] text-ink-subtle">
                    Tische als schlichtes Raster, ohne Bühne/Bar. Kassa, Kellner, QR-Codes und Reservierung kennen die Nummern.
                  </span>
                </span>
              </label>
            </fieldset>

            {(blockiert || fehler) && (
              <p className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700">{fehler ?? blockiert}</p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => setDruckOffen(true)}
                disabled={!plan || !!plan.warnung}
                title="Vorschau als A4 drucken oder als PDF speichern — auch ohne Übernahme"
                className="mr-auto"
              >
                🖨 Drucken / PDF
              </Button>
              <Button variant="secondary" onClick={onClose}>Abbrechen</Button>
              <Button
                onClick={uebernehmen}
                disabled={!!blockiert}
                loading={uebernahmeMut.isPending}
              >
                {zielBereich ? `„${zielBereich.name}" ersetzen` : 'Tischplan übernehmen'}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <TischplanDruckModal
        open={druckOffen}
        onClose={() => setDruckOffen(false)}
        bereichName={name.trim() || 'Saal'}
        elemente={zielElemente}
      />
    </Modal>
  )
}

function ZoneWahl({ label, wert, onChange }: {
  label: string
  wert: TischplanZonePosition
  onChange: (v: TischplanZonePosition) => void
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-ink-muted">{label}</span>
      <Select
        value={wert}
        onChange={(e) => onChange(e.target.value as TischplanZonePosition)}
        className="mt-0.5 w-full py-1 text-sm"
      >
        <option value="oben">oben</option>
        <option value="unten">unten</option>
        <option value="keine">keine</option>
      </Select>
    </label>
  )
}
