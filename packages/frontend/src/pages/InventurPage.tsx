import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { inventurApi, type InventurDetail, type InventurListeEintrag } from '../lib/api'
import { AusgabeDialog } from '../components/AusgabeDialog'
import { getKasseIdentity } from '../lib/kasse'
import { getAuth } from '../lib/auth'
import { druckeInventur } from '../lib/rechnung'
import { formatPreis } from '../lib/format'

// ---------------------------------------------------------------------------
// Inventur — Liste + Detail (Zählung / Protokoll)
// ---------------------------------------------------------------------------

export function InventurPage() {
  const [selectedId, setSelectedId] = useState<string | null>(null)

  return selectedId
    ? <InventurDetailView id={selectedId} onBack={() => setSelectedId(null)} />
    : <InventurListe onOpen={setSelectedId} />
}

function statusBadge(status: string) {
  return status === 'abgeschlossen'
    ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">abgeschlossen</span>
    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">offen</span>
}

// ── Liste ────────────────────────────────────────────────────────────────

function InventurListe({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient()
  const { data: liste, isLoading } = useQuery({ queryKey: ['inventuren'], queryFn: inventurApi.list })

  const anlegen = useMutation({
    mutationFn: () => inventurApi.create(window.prompt('Bezeichnung (optional):')?.trim() || undefined),
    onSuccess: (res) => { qc.invalidateQueries({ queryKey: ['inventuren'] }); onOpen(res.id) },
    onError: (e: unknown) => alert(e instanceof Error ? e.message : 'Anlegen fehlgeschlagen'),
  })

  const loeschen = useMutation({
    mutationFn: (id: string) => inventurApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['inventuren'] }),
  })

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-black text-ink">Inventur</h1>
          <p className="text-sm text-ink-muted">Bestandsaufnahme: zählen, Differenzen prüfen, auf den Lagerstand buchen.</p>
        </div>
        <button
          onClick={() => anlegen.mutate()}
          disabled={anlegen.isPending}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {anlegen.isPending ? 'Wird angelegt…' : '+ Neue Inventur'}
        </button>
      </div>

      {isLoading ? (
        <p className="text-sm text-ink-subtle">Wird geladen…</p>
      ) : (liste?.length ?? 0) === 0 ? (
        <p className="rounded-lg border border-line bg-panel p-6 text-center text-sm text-ink-subtle">
          Noch keine Inventur. Lege eine an, um den aktuellen Bestand zu zählen.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <table className="w-full text-sm">
            <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted">
              <tr>
                <th className="px-4 py-2">Bezeichnung</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Fortschritt</th>
                <th className="px-4 py-2">Angelegt</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {liste!.map((iv: InventurListeEintrag) => (
                <tr key={iv.id} className="border-t border-line hover:bg-panel-2">
                  <td className="px-4 py-2">
                    <button onClick={() => onOpen(iv.id)} className="font-medium text-brand-700 hover:underline">
                      {iv.bezeichnung}
                    </button>
                    {iv.erstelltVon && <span className="ml-2 text-xs text-ink-subtle">· {iv.erstelltVon}</span>}
                  </td>
                  <td className="px-4 py-2">{statusBadge(iv.status)}</td>
                  <td className="px-4 py-2 text-ink-muted">{iv.anzahlGezaehlt}/{iv.anzahlPositionen} gezählt</td>
                  <td className="px-4 py-2 text-ink-subtle">{new Date(iv.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => onOpen(iv.id)} className="text-xs font-medium text-brand-700 hover:underline">öffnen</button>
                    {iv.status === 'offen' && (
                      <button
                        onClick={() => { if (window.confirm('Diese offene Inventur verwerfen?')) loeschen.mutate(iv.id) }}
                        className="ml-3 text-xs font-medium text-red-600 hover:underline"
                      >verwerfen</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Detail (Zählung / Protokoll) ───────────────────────────────────────────

function InventurDetailView({ id, onBack }: { id: string; onBack: () => void }) {
  const qc = useQueryClient()
  const { data: inv, isLoading } = useQuery({ queryKey: ['inventur', id], queryFn: () => inventurApi.get(id) })

  const [entwurf, setEntwurf] = useState<Record<string, string>>({})
  const [suche, setSuche]     = useState('')
  const [nurUngezaehlt, setNurUngezaehlt] = useState(false)
  const [nurBestand, setNurBestand] = useState(false)

  // Server-Ist als Startwert; lokale Eingaben (entwurf) haben Vorrang.
  const istWert = (artikelId: string, serverIst: number | null): string =>
    artikelId in entwurf ? entwurf[artikelId]! : (serverIst === null ? '' : String(serverIst))

  const positionen = useMemo(() => {
    const q = suche.trim().toLowerCase()
    return (inv?.positionen ?? []).filter(p => {
      if (q && !p.bezeichnung.toLowerCase().includes(q)) return false
      if (nurBestand && p.sollMenge === 0 && istWert(p.artikelId, p.istMenge) === '') return false
      if (nurUngezaehlt && (istWert(p.artikelId, p.istMenge) !== '')) return false
      return true
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv, suche, nurUngezaehlt, nurBestand, entwurf])

  const speichern = useMutation({
    mutationFn: () => inventurApi.patchZaehlung(id, (inv?.positionen ?? []).map(p => ({
      artikelId: p.artikelId,
      istMenge:  istWert(p.artikelId, p.istMenge) === '' ? null : Math.max(0, Math.trunc(Number(istWert(p.artikelId, p.istMenge)))),
    }))),
    onSuccess: () => { setEntwurf({}); qc.invalidateQueries({ queryKey: ['inventur', id] }); qc.invalidateQueries({ queryKey: ['inventuren'] }) },
    onError: (e: unknown) => alert(e instanceof Error ? e.message : 'Speichern fehlgeschlagen'),
  })

  // Einheitlicher Ausgabe-Dialog (Bon · A4 · weitere Drucker · Mail · ohne)
  const [ausgabeOffen, setAusgabeOffen] = useState(false)

  const abschliessen = useMutation({
    mutationFn: async () => { await speichern.mutateAsync(); return inventurApi.abschliessen(id) },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['inventur', id] }); qc.invalidateQueries({ queryKey: ['inventuren'] })
      alert(`Inventur abgeschlossen: ${r.gebucht} Position(en) gebucht, ${r.ungezaehlt} nicht gezählt (unverändert).`)
    },
    onError: (e: unknown) => alert(e instanceof Error ? e.message : 'Abschließen fehlgeschlagen'),
  })

  if (isLoading || !inv) return <div className="p-4 text-sm text-ink-subtle">Wird geladen…</div>

  const offen        = inv.status === 'offen'
  const dirty        = Object.keys(entwurf).length > 0
  const gezaehlt     = inv.positionen.filter(p => istWert(p.artikelId, p.istMenge) !== '').length
  const zahlVon      = (p: InventurDetail['positionen'][number]) => { const r = istWert(p.artikelId, p.istMenge); return r === '' ? null : Number(r) }
  const warenwert    = inv.positionen.reduce((s, p) => s + (zahlVon(p) ?? 0) * (p.einkaufspreisCent ?? 0), 0)
  const abweichung   = inv.positionen.reduce((s, p) => { const ist = zahlVon(p); return s + (ist === null ? 0 : (ist - p.sollMenge) * (p.einkaufspreisCent ?? 0)) }, 0)
  const ohneEk       = inv.positionen.filter(p => (zahlVon(p) ?? 0) > 0 && p.einkaufspreisCent === null).length

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={onBack} className="text-ink-subtle hover:text-ink">‹ Zurück</button>
          <div>
            <h1 className="text-lg font-black text-ink">{inv.bezeichnung}</h1>
            <p className="text-xs text-ink-subtle">
              {statusBadge(inv.status)} · {gezaehlt}/{inv.positionen.length} gezählt
              {inv.abgeschlossenAm && ` · abgeschlossen ${new Date(inv.abgeschlossenAm).toLocaleString()}`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void inventurApi.downloadProtokoll(id, `${inv.bezeichnung.replace(/\s+/g, '-')}.csv`)}
            className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2"
          >CSV</button>
          <button
            onClick={() => setAusgabeOffen(true)}
            className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2"
          >🖨 Ausgabe</button>
          {offen && (
            <>
              <button
                onClick={() => speichern.mutate()}
                disabled={!dirty || speichern.isPending}
                className="rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2 disabled:opacity-50"
              >{speichern.isPending ? 'Speichern…' : 'Speichern'}</button>
              <button
                onClick={() => { if (window.confirm('Inventur abschließen? Die gezählten Ist-Mengen werden auf den Lagerstand gebucht.')) abschliessen.mutate() }}
                disabled={abschliessen.isPending}
                className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >{abschliessen.isPending ? 'Wird gebucht…' : 'Abschließen'}</button>
            </>
          )}
        </div>
      </div>

      {offen && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={suche} onChange={e => setSuche(e.target.value)} placeholder="Artikel suchen…"
            className="flex-1 rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
          />
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input type="checkbox" checked={nurUngezaehlt} onChange={e => setNurUngezaehlt(e.target.checked)} />
            nur ungezählte
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input type="checkbox" checked={nurBestand} onChange={e => setNurBestand(e.target.checked)} />
            nur mit Bestand
          </label>
        </div>
      )}

      <p className="text-sm text-ink-muted" data-testid="inventur-wert">
        Warenwert der gezählten Artikel zum Einkaufspreis: <strong className="text-ink">{formatPreis(warenwert)}</strong> netto
        {' · '}Wert der Differenzen: <strong className="text-ink">{formatPreis(abweichung)}</strong>
        {ohneEk > 0 && <span className="text-amber-700"> · {ohneEk} Artikel ohne Einkaufspreis, nicht enthalten</span>}
      </p>

      <div className="overflow-x-auto rounded-lg border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="bg-panel-2 text-left text-xs uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="px-4 py-2">Artikel</th>
              <th className="px-4 py-2 text-right">Soll</th>
              <th className="px-4 py-2 text-right">Ist</th>
              <th className="px-4 py-2 text-right">Differenz</th>
              <th className="px-4 py-2 text-right">EK netto</th>
              <th className="px-4 py-2 text-right">Warenwert</th>
            </tr>
          </thead>
          <tbody>
            {positionen.map(p => {
              const roh  = istWert(p.artikelId, p.istMenge)
              const ist  = roh === '' ? null : Number(roh)
              const diff = ist === null || Number.isNaN(ist) ? null : ist - p.sollMenge
              return (
                <tr key={p.artikelId} className="border-t border-line">
                  <td className="px-4 py-2 text-ink">{p.bezeichnung}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{p.sollMenge}</td>
                  <td className="px-4 py-2 text-right">
                    {offen ? (
                      <input
                        type="number" min={0} inputMode="numeric"
                        value={roh}
                        onChange={e => setEntwurf(prev => ({ ...prev, [p.artikelId]: e.target.value }))}
                        className="w-20 rounded-md border border-line-strong px-2 py-1 text-right font-mono focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
                        placeholder="—"
                      />
                    ) : (
                      <span className="font-mono text-ink">{p.istMenge ?? '—'}</span>
                    )}
                  </td>
                  <td className={`px-4 py-2 text-right font-mono ${diff === null ? 'text-ink-subtle' : diff === 0 ? 'text-ink-muted' : diff > 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {diff === null ? '—' : diff > 0 ? `+${diff}` : diff}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-ink-muted">{p.einkaufspreisCent === null ? '—' : formatPreis(p.einkaufspreisCent)}</td>
                  <td className="px-4 py-2 text-right font-mono text-ink">{ist === null || Number.isNaN(ist) || p.einkaufspreisCent === null ? '—' : formatPreis(ist * p.einkaufspreisCent)}</td>
                </tr>
              )
            })}
            {positionen.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-ink-subtle">Keine Positionen{suche || nurUngezaehlt ? ' (Filter aktiv)' : ''}.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <AusgabeDialog
        open={ausgabeOffen}
        onClose={() => setAusgabeOffen(false)}
        titel={`Inventur „${inv.bezeichnung}" ausgeben`}
        beschreibung={offen
          ? 'Zwischenstand — der Bon listet nur die Abweichungen, das Vollprotokoll gibt es als CSV/A4.'
          : 'Der Bon listet nur die Abweichungen, das Vollprotokoll gibt es als CSV/A4.'}
        onAusgabe={async (ziel) => {
          const identity = getKasseIdentity()
          const auth     = getAuth()
          switch (ziel.art) {
            case 'bon':
              if (!identity) throw new Error('Keine aktive Kasse — Bondruck braucht die Kassen-Zuordnung')
              await inventurApi.drucken(id, identity.kasseId)
              break
            case 'drucker':
              if (!identity) throw new Error('Keine aktive Kasse — Druck braucht die Kassen-Zuordnung')
              await inventurApi.drucken(id, identity.kasseId, ziel.druckerId)
              break
            case 'mail':
              await inventurApi.email(id, ziel.empfaenger)
              break
            case 'a4':
              if (auth) druckeInventur(inv, { firmenname: auth.mandant.firmenname, uid: auth.mandant.uid })
              break
            case 'keine':
              break
          }
        }}
      />
    </div>
  )
}
