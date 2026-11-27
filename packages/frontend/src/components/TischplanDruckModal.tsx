/**
 * TischplanDruckModal — Tischplan als A4-PDF: Überschrift, Hoch-/Querformat, Logo.
 * Live-Vorschau des PDFs; von dort herunterladen oder drucken.
 * Das Logo liegt zentral in der Kassa (GET/PUT /api/tischplan/logo) und erscheint damit
 * auf jedem Gerät automatisch; ändern darf es nur ein Admin.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { tischplanApi } from '../lib/api'
import { Modal } from './ui/Modal'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import {
  logoAusDatei,
  tischplanPdfUrl,
  type TischplanDruckAusrichtung,
  type TischplanDruckElement,
} from '../lib/tischplan-pdf'

const AUSRICHTUNGEN: { wert: TischplanDruckAusrichtung; label: string }[] = [
  { wert: 'hoch', label: 'Hochformat' },
  { wert: 'quer', label: 'Querformat' },
  { wert: 'auto', label: 'Automatisch' },
]

export function TischplanDruckModal({
  open, onClose, bereichName, elemente,
}: {
  open:        boolean
  onClose:     () => void
  bereichName: string
  elemente:    TischplanDruckElement[]
}) {
  const [titel, setTitel]             = useState(`Tischplan ${bereichName}`)
  const [ausrichtung, setAusrichtung] = useState<TischplanDruckAusrichtung>('hoch')
  const [mitLogo, setMitLogo]         = useState(true)
  const [url, setUrl]                 = useState<string | null>(null)
  const [fehler, setFehler]           = useState<string | null>(null)
  const rahmen = useRef<HTMLIFrameElement>(null)

  const qc = useQueryClient()
  const logoQuery = useQuery({
    queryKey: ['tischplan-logo'],
    queryFn:  () => tischplanApi.ladeLogo(),
    enabled:  open,
  })
  const gespeichertesLogo = logoQuery.data?.logo ?? null
  const logo = mitLogo ? gespeichertesLogo : null

  const logoSpeichern = useMutation({
    mutationFn: async (datei: File) => tischplanApi.speichereLogo(await logoAusDatei(datei)),
    onSuccess:  () => { setFehler(null); setMitLogo(true); qc.invalidateQueries({ queryKey: ['tischplan-logo'] }) },
    onError:    (e) => setFehler(e instanceof Error ? e.message : String(e)),
  })
  const logoLoeschen = useMutation({
    mutationFn: () => tischplanApi.loescheLogo(),
    onSuccess:  () => { setFehler(null); qc.invalidateQueries({ queryKey: ['tischplan-logo'] }) },
    onError:    (e) => setFehler(e instanceof Error ? e.message : String(e)),
  })

  // Beim Öffnen: Titel auf den aktuellen Bereich
  useEffect(() => { if (open) setTitel(`Tischplan ${bereichName}`) }, [open, bereichName])

  // PDF bei jeder Änderung neu erzeugen (kurz entprellt, alte Blob-URL freigeben)
  useEffect(() => {
    if (!open || logoQuery.isLoading) return   // erst mit Logo erzeugen, kein Flackern
    let abgebrochen = false
    let erzeugt: string | null = null
    const t = setTimeout(() => {
      tischplanPdfUrl(elemente, {
        titel: titel.trim() || `Tischplan ${bereichName}`,
        ausrichtung,
        logo: logo?.daten ?? null,
        ...(logo ? { logoVerhaeltnis: logo.verhaeltnis } : {}),
      })
        .then((u) => {
          if (abgebrochen) { URL.revokeObjectURL(u); return }
          erzeugt = u
          setUrl(u)
          setFehler(null)
        })
        .catch((e) => !abgebrochen && setFehler(e instanceof Error ? e.message : String(e)))
    }, 250)
    return () => {
      abgebrochen = true
      clearTimeout(t)
      if (erzeugt) URL.revokeObjectURL(erzeugt)
    }
  }, [open, elemente, titel, ausrichtung, logo, bereichName, logoQuery.isLoading])

  const drucken = () => {
    const f = rahmen.current?.contentWindow
    if (!f) return
    f.focus()
    f.print()
  }

  const dateiname = `${(titel.trim() || 'Tischplan').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-')}.pdf`

  return (
    <Modal open={open} onClose={onClose} title="Tischplan drucken / als PDF" size="xl">
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="lg:w-64 shrink-0 space-y-4 text-sm">
          <label className="block">
            <span className="text-xs font-medium text-ink-muted">Überschrift</span>
            <Input value={titel} maxLength={80} onChange={(e) => setTitel(e.target.value)} className="mt-0.5 h-8 w-full text-sm" />
          </label>

          <fieldset>
            <legend className="text-xs font-medium text-ink-muted mb-1">Papier: A4</legend>
            <div className="flex rounded-md border border-line-strong overflow-hidden text-xs">
              {AUSRICHTUNGEN.map((a) => (
                <button
                  key={a.wert} type="button"
                  onClick={() => setAusrichtung(a.wert)}
                  className={`flex-1 py-1.5 ${ausrichtung === a.wert ? 'bg-brand-600 text-white' : 'bg-panel text-ink hover:bg-panel-2'}`}
                >
                  {a.label}
                </button>
              ))}
            </div>
            {ausrichtung === 'auto' && (
              <p className="mt-1 text-[11px] text-ink-subtle leading-tight">Nimmt das Format, in dem der Plan größer gedruckt wird.</p>
            )}
          </fieldset>

          <div>
            <p className="text-xs font-medium text-ink-muted mb-1">Logo rechts unten</p>
            {gespeichertesLogo ? (
              <div className="space-y-1.5">
                <img src={gespeichertesLogo.daten} alt="Logo" className="max-h-16 max-w-full rounded border border-line bg-white p-1" />
                <label className="flex items-center gap-1.5 cursor-pointer text-xs text-ink">
                  <input type="checkbox" checked={mitLogo} onChange={(e) => setMitLogo(e.target.checked)} className="h-3.5 w-3.5" />
                  Logo auf diesem Ausdruck
                </label>
                <div className="flex gap-3">
                  <LogoWahl label="Anderes Logo …" laedt={logoSpeichern.isPending} onDatei={(d) => logoSpeichern.mutate(d)} />
                  <button
                    type="button"
                    disabled={logoLoeschen.isPending}
                    onClick={() => { if (confirm('Logo aus der Kassa entfernen? Es fehlt dann auf allen Ausdrucken.')) logoLoeschen.mutate() }}
                    className="text-xs text-red-600 hover:underline disabled:opacity-50"
                  >
                    Entfernen
                  </button>
                </div>
              </div>
            ) : (
              <LogoWahl label="Logo hochladen …" laedt={logoSpeichern.isPending} knopf onDatei={(d) => logoSpeichern.mutate(d)} />
            )}
            <p className="mt-1 text-[11px] text-ink-subtle leading-tight">
              Gilt für die ganze Kassa (alle Geräte). Am besten ein PNG mit transparentem Hintergrund. Ändern nur als Admin.
            </p>
          </div>

          {fehler && <p className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700">{fehler}</p>}
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          {url ? (
            <iframe
              ref={rahmen}
              src={url}
              title="Vorschau Tischplan"
              data-testid="tischplan-pdf-vorschau"
              className="h-[65vh] w-full rounded-md border border-line bg-white"
            />
          ) : (
            <div className="h-[65vh] w-full rounded-md border border-line bg-panel-2 flex items-center justify-center text-sm text-ink-subtle">
              PDF wird erstellt …
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {url && (
              <a
                href={url}
                download={dateiname}
                className="inline-flex items-center rounded-md border border-line-strong bg-panel px-3 py-1.5 text-sm font-medium text-ink hover:border-brand-400"
              >
                PDF herunterladen
              </a>
            )}
            <Button variant="secondary" onClick={drucken} disabled={!url}>🖨 Drucken</Button>
            <Button onClick={onClose}>Schließen</Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function LogoWahl({ label, laedt, knopf, onDatei }: {
  label:  string
  laedt:  boolean
  knopf?: boolean
  onDatei: (datei: File) => void
}) {
  return (
    <label className={knopf
      ? 'inline-flex cursor-pointer items-center rounded-md border border-line-strong bg-panel px-3 py-1.5 text-xs font-medium text-ink hover:border-brand-400'
      : 'cursor-pointer text-xs text-brand-600 hover:underline'}
    >
      {laedt ? 'Wird hochgeladen …' : label}
      <input
        type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={laedt}
        onChange={(e) => {
          const datei = e.target.files?.[0]
          e.target.value = ''
          if (datei) onDatei(datei)
        }}
      />
    </label>
  )
}
