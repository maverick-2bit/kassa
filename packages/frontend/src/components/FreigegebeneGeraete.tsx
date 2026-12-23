/**
 * Einstellungen → Geräte: freigegebene Geräte verwalten. Nur auf Kassen mit eingeschalteter Gerätefreigabe
 * (GERAETE_FREIGABE=true) — die Seite fragt das vorher ab (useGeraeteFreigabe).
 */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AppGeraet } from '@kassa/shared'
import { geraeteApi } from '../lib/api'
import { GERAETE_SCHLUESSEL, useGeraeteFreigabe } from '../lib/useGeraeteFreigabe'
import { GeraetSichernKarte } from './GeraetSichern'
import { Button } from './ui/Button'
import { Input } from './ui/Input'

const zeit = (iso: string) => new Date(iso).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })

export function FreigegebeneGeraete() {
  const qc     = useQueryClient()
  const abfrage = useGeraeteFreigabe()
  const [name, setName]         = useState('')
  const [fragt, setFragt]       = useState<string | null>(null)
  const neuLaden = () => void qc.invalidateQueries({ queryKey: GERAETE_SCHLUESSEL })

  const code    = useMutation({ mutationFn: (n: string) => geraeteApi.code({ name: n }), onSuccess: () => setName('') })
  const sperren = useMutation({ mutationFn: geraeteApi.sperren, onSettled: () => { setFragt(null); neuLaden() } })

  if (!abfrage.data?.aktiv) return null
  const offen    = abfrage.data.geraete.filter(g => !g.gesperrtAt)
  const gesperrt = abfrage.data.geraete.filter(g => g.gesperrtAt)

  const zeile = (g: AppGeraet) => (
    <li key={g.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">
          {g.name}
          {g.dieses && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">dieses Gerät</span>}
          {g.hatSchluessel && !g.gesperrtAt && <span className="ml-2 rounded bg-green-50 px-1.5 py-0.5 text-[10px] font-semibold text-green-700">gesichert</span>}
        </p>
        <p className="text-xs text-ink-muted">
          {g.gesperrtAt
            ? `Gesperrt am ${zeit(g.gesperrtAt)}`
            : g.zuletztAktivAt ? `Zuletzt benutzt ${zeit(g.zuletztAktivAt)}` : `Freigegeben am ${zeit(g.erstelltAt)}`}
        </p>
      </div>
      {!g.gesperrtAt && !g.dieses && (
        fragt === g.id ? (
          <div className="flex gap-2">
            <Button variant="danger" size="sm" loading={sperren.isPending} onClick={() => sperren.mutate(g.id)}>Wirklich sperren</Button>
            <Button variant="secondary" size="sm" onClick={() => setFragt(null)}>Abbrechen</Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setFragt(g.id)}>Sperren</Button>
        )
      )}
    </li>
  )

  return (
    <section data-testid="freigegebene-geraete" className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Freigegebene Geräte</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Diese Kassa ist über das Internet erreichbar. Anmelden kann sich nur, wer ein freigegebenes Gerät benutzt —
          PIN oder Passwort braucht es zusätzlich. Ein gesperrtes Gerät ist sofort abgemeldet.
        </p>
      </div>

      <GeraetSichernKarte />

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) code.mutate(name.trim()) }}
      >
        <label className="min-w-[14rem] flex-1 text-sm text-ink">
          Neues Gerät (Kasse oder Kellner-App)
          <Input value={name} maxLength={60} placeholder="z. B. Handy Anna" onChange={e => setName(e.target.value)} />
        </label>
        <Button type="submit" disabled={!name.trim()} loading={code.isPending}>Code erzeugen</Button>
      </form>
      {code.isError && <p role="alert" className="text-xs text-red-600">{code.error instanceof Error ? code.error.message : 'Fehler'}</p>}
      {code.data && (
        <div className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-center space-y-1">
          <p data-testid="geraete-code" className="font-mono text-3xl font-black tracking-[0.3em] text-brand-800">
            {code.data.code.slice(0, 3)} {code.data.code.slice(3)}
          </p>
          <p className="text-xs text-brand-700">
            Am neuen Gerät anmelden und den Code eingeben. Gültig bis{' '}
            {new Date(code.data.gueltigBis).toLocaleTimeString('de-AT', { timeStyle: 'short' })}, einmal verwendbar.
          </p>
          <button type="button" onClick={neuLaden} className="text-xs text-brand-700 underline">Liste aktualisieren</button>
        </div>
      )}

      <ul className="divide-y divide-line rounded-lg border border-line">{offen.map(zeile)}</ul>
      {sperren.isError && <p role="alert" className="text-xs text-red-600">{sperren.error instanceof Error ? sperren.error.message : 'Fehler'}</p>}

      {gesperrt.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-ink-muted">Gesperrte Geräte ({gesperrt.length})</summary>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line opacity-70">{gesperrt.map(zeile)}</ul>
        </details>
      )}
    </section>
  )
}
