import { useState, useCallback, useEffect } from 'react'
import QRCode from 'qrcode'
import { generiereRechnungHtml, schreibeUndDrucke } from '@kassa/shared'
import type { KdsBon, KdsPosition } from '../types'
import { bonErledigt, bonTeilbon, positionHaken, sbRechnung } from '../api'

interface BonKarteProps {
  bon:     KdsBon
  token:   string
  onErledigt: (bonId: string) => void
}

/** Alter-Badge: grün < 5min, gelb < 10min, rot >= 10min — tickt jede Minute */
function AlterBadge({ erstelltAt }: { erstelltAt: string }) {
  const berechne = () => Math.floor((Date.now() - new Date(erstelltAt).getTime()) / 60_000)
  const [minuten, setMinuten] = useState(berechne)

  useEffect(() => {
    const id = setInterval(() => setMinuten(berechne()), 60_000)
    return () => clearInterval(id)
  }, [erstelltAt])

  const [cls, label] =
    minuten < 5  ? ['bg-emerald-700 text-emerald-100', `${minuten}m`] :
    minuten < 10 ? ['bg-amber-600 text-amber-100',   `${minuten}m`] :
                   ['bg-red-600 text-red-100 animate-pulse', `${minuten}m !`]
  return (
    <span className={`px-2 py-0.5 rounded-full text-sm font-bold tabular-nums ${cls}`}>
      {label}
    </span>
  )
}

function offeneMenge(pos: KdsPosition): number {
  return pos.menge - (pos.erledigtMenge ?? 0)
}

/** Rechnung zur SB-Bestellung als A4-Druckdialog öffnen (Browser-Druck am KDS-Gerät) */
function RechnungButton({ sbBestellungId, token }: { sbBestellungId: string; token: string }) {
  const [laedt, setLaedt] = useState(false)

  const drucken = useCallback(async () => {
    setLaedt(true)
    try {
      const { beleg, mandant } = await sbRechnung(sbBestellungId, token)
      const html = generiereRechnungHtml(beleg, mandant, code => QRCode.create(code, { errorCorrectionLevel: 'M' }).modules)
      const win  = window.open('', '_blank', 'width=900,height=1200')
      if (!win) { alert('Bitte Pop-ups erlauben, um die Rechnung zu drucken.'); return }
      schreibeUndDrucke(win, html)
    } catch (e) {
      alert('Rechnung konnte nicht geladen werden: ' + (e instanceof Error ? e.message : e))
    } finally {
      setLaedt(false)
    }
  }, [sbBestellungId, token])

  return (
    <button
      onClick={drucken}
      disabled={laedt}
      title="Rechnung drucken"
      className="px-2 py-1 rounded-lg bg-panel border border-line-strong text-xs font-bold text-ink-muted hover:text-ink transition"
    >
      🖨 Rechnung
    </button>
  )
}

export function BonKarte({ bon, token, onErledigt }: BonKarteProps) {
  const [positionen, setPositionen] = useState<KdsPosition[]>(bon.positionen)

  // Externe Updates (SSE von anderen Bildschirmen) übernehmen — die App
  // aktualisiert bons immutabel, daher reicht der Referenzvergleich.
  useEffect(() => { setPositionen(bon.positionen) }, [bon.positionen])
  const [teilbonModus, setTeilbonModus] = useState(false)
  // Map: positionId → wie viele senden
  const [ausgewaehlt, setAusgewaehlt] = useState<Map<string, number>>(new Map())
  const [loading, setLoading]         = useState(false)

  function setMenge(posId: string, wert: number) {
    setAusgewaehlt(prev => {
      const next = new Map(prev)
      if (wert <= 0) next.delete(posId)
      else           next.set(posId, wert)
      return next
    })
  }

  /**
   * ✓-Knopf — druckt (erst hier entsteht der Runner-Beleg):
   *   – Teil markiert (Häkchen), aber nicht alles → die markierten Stücke als
   *     Teilbon senden („TEIL DER BESTELLUNG" + Rest klein); Bon bleibt offen.
   *   – Alles markiert oder nichts markiert → ganzen Bon abschließen
   *     („BESTELLUNG KOMPLETT" mit allen noch nicht gesendeten Positionen).
   */
  const handleErledigt = useCallback(async () => {
    const markiert = positionen
      .filter(p => !p.erledigt && (p.haken ?? 0) > 0)
      .map(p => ({ id: p.id, menge: Math.min(p.haken ?? 0, offeneMenge(p)) }))
    const alleMarkiert = positionen.every(p => p.erledigt || (p.haken ?? 0) >= offeneMenge(p))

    setLoading(true)
    try {
      if (markiert.length > 0 && !alleMarkiert) {
        // Zielwerte VOR dem Senden festhalten und danach ABSOLUT setzen —
        // aufaddieren würde mit dem SSE-Echo doppelt zählen (Race).
        const ziel = new Map(positionen.map(p => {
          const m = markiert.find(x => x.id === p.id)
          return [p.id, m ? (p.erledigtMenge ?? 0) + m.menge : null] as const
        }))
        await bonTeilbon(bon.id, markiert, token)
        setPositionen(prev => prev.map(p => {
          const z = ziel.get(p.id)
          if (z === null || z === undefined) return p
          return { ...p, erledigtMenge: z, haken: 0, erledigt: z >= p.menge }
        }))
      } else {
        await bonErledigt(bon.id, token)
        onErledigt(bon.id)
      }
    } catch (e) {
      alert('Fehler beim Speichern: ' + (e instanceof Error ? e.message : e))
    } finally {
      setLoading(false)
    }
  }, [bon.id, token, onErledigt, positionen])

  /**
   * Antippen (Normalmodus): EIN Stück als fertig MARKIEREN (Häkchen) — reine
   * Anzeige, löst KEINEN Druck aus und schließt nichts ab. Gedruckt wird erst
   * beim ✓-Knopf (auch mit Teilmenge) bzw. beim Teilbon-Senden.
   */
  const handlePositionTipp = useCallback(async (pos: KdsPosition) => {
    const offen = offeneMenge(pos) - (pos.haken ?? 0)
    if (pos.erledigt || offen <= 0 || loading) return
    setLoading(true)
    try {
      // Absoluten Serverwert übernehmen — ein lokales +1 würde mit dem
      // SSE-Echo desselben Klicks doppelt zählen (Race, live beobachtet).
      const res = await positionHaken(bon.id, pos.id, token)
      setPositionen(prev => prev.map(p =>
        p.id === pos.id ? { ...p, haken: res.haken } : p,
      ))
    } catch (e) {
      alert('Fehler: ' + (e instanceof Error ? e.message : e))
    } finally {
      setLoading(false)
    }
  }, [bon.id, token, loading])

  const handleTeilbon = useCallback(async () => {
    const posMengen = [...ausgewaehlt.entries()]
      .filter(([, m]) => m > 0)
      .map(([id, menge]) => ({ id, menge }))
    if (posMengen.length === 0) return

    setLoading(true)
    try {
      // Zielwerte VOR dem Senden festhalten und ABSOLUT setzen — aufaddieren
      // würde mit dem SSE-Echo desselben Aufrufs doppelt zählen (Race).
      const ziel = new Map(positionen.map(p => {
        const zuSenden = ausgewaehlt.get(p.id) ?? 0
        return [p.id, zuSenden > 0 ? (p.erledigtMenge ?? 0) + zuSenden : null] as const
      }))
      await bonTeilbon(bon.id, posMengen, token)
      setPositionen(prev =>
        prev.map(p => {
          const z = ziel.get(p.id)
          if (z === null || z === undefined) return p
          return {
            ...p,
            erledigtMenge: z,
            erledigt:      z >= p.menge,
          }
        })
      )
      setAusgewaehlt(new Map())
      setTeilbonModus(false)
    } catch (e) {
      alert('Fehler: ' + (e instanceof Error ? e.message : e))
    } finally {
      setLoading(false)
    }
  }, [bon.id, ausgewaehlt, token])

  const alleErledigt     = positionen.every(p => p.erledigt)
  const totalAusgewaehlt = [...ausgewaehlt.values()].reduce((s, n) => s + n, 0)
  // Für die ✓-Knopf-Beschriftung: markierte Stücke + ob damit alles fertig wäre
  const markierteStk     = positionen.reduce((s, p) => s + (p.erledigt ? 0 : Math.min(p.haken ?? 0, offeneMenge(p))), 0)
  const alleMarkiert     = positionen.every(p => p.erledigt || (p.haken ?? 0) >= offeneMenge(p))

  return (
    <div className="bg-panel border border-line rounded-2xl overflow-hidden flex flex-col">

      {/* Header */}
      <div className="bg-panel-2 px-4 py-3 flex items-start justify-between gap-2">
        <div>
          {bon.sbBestellNummer ? (
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-brand-600 px-2.5 py-1 font-mono text-2xl font-black leading-none text-white">
                {bon.sbBestellNummer}
              </span>
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-bold text-brand-800">SB</span>
            </div>
          ) : (
            <div className="text-2xl font-black text-ink leading-none">
              {bon.bereich ? `${bon.bereich} / T${bon.tisch}` : `Tisch ${bon.tisch}`}
            </div>
          )}
          <div className="text-sm text-ink-muted mt-1">{bon.kellner}</div>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <AlterBadge erstelltAt={bon.erstelltAt} />
          <span className="text-xs text-ink-subtle font-mono">{bon.bonNummer}</span>
          {bon.sbBestellungId && <RechnungButton sbBestellungId={bon.sbBestellungId} token={token} />}
        </div>
      </div>

      {/* Positionen */}
      <div className="flex-1 divide-y divide-line">
        {positionen.map(pos => {
          const offen    = offeneMenge(pos)
          const gewaehlt = ausgewaehlt.get(pos.id) ?? 0

          if (!teilbonModus) {
            // Normalmodus: Antippen markiert 1 Stück als fertig (Häkchen)
            const haken       = pos.haken ?? 0
            const vollMarkiert = !pos.erledigt && haken >= offen
            return (
              <button
                key={pos.id}
                onClick={() => handlePositionTipp(pos)}
                disabled={pos.erledigt || vollMarkiert || loading}
                title={pos.erledigt || vollMarkiert ? undefined : 'Antippen = 1 Stück fertig markieren (Druck erst bei ✓ Erledigt)'}
                className={[
                  'w-full text-left px-4 py-3 flex items-center gap-3 transition-colors',
                  pos.erledigt
                    ? 'opacity-40 text-ink-subtle cursor-default'
                    : vollMarkiert
                    ? 'bg-emerald-600/15 text-ink cursor-default'
                    : 'text-ink hover:bg-emerald-600/10 active:bg-emerald-600/20',
                ].join(' ')}
              >
                <span className={`text-xl font-black w-12 shrink-0 tabular-nums ${pos.erledigt ? 'text-ink-subtle' : 'text-amber-600 dark:text-amber-400'}`}>
                  {pos.erledigt ? (
                    `${pos.menge}×`
                  ) : pos.erledigtMenge ? (
                    <span>
                      <span className="text-ink-subtle line-through text-base">{pos.menge}</span>
                      <span className="text-amber-600 dark:text-amber-400">/{offen}×</span>
                    </span>
                  ) : (
                    `${pos.menge}×`
                  )}
                </span>
                <span className={`flex-1 text-lg font-semibold leading-tight ${pos.erledigt ? 'line-through' : ''}`}>
                  {pos.bezeichnung}
                  {pos.details && (
                    <span className="block text-sm font-normal text-ink-muted">{pos.details}</span>
                  )}
                </span>
                {haken > 0 && !pos.erledigt && (
                  <span className="text-sm text-emerald-600 dark:text-emerald-400 font-black shrink-0">
                    ✓ {haken} fertig
                  </span>
                )}
                {!!pos.erledigtMenge && !pos.erledigt && (
                  <span className="text-xs text-ink-subtle font-bold shrink-0">
                    {pos.erledigtMenge} gedruckt
                  </span>
                )}
              </button>
            )
          }

          // Teilbon-Modus
          return (
            <div
              key={pos.id}
              className={[
                'px-4 py-3 flex items-center gap-3',
                pos.erledigt ? 'opacity-40 text-ink-subtle' : 'text-ink',
              ].join(' ')}
            >
              <span className="text-xl font-black w-12 shrink-0 tabular-nums text-amber-600 dark:text-amber-400">
                {offen}×
              </span>
              <span className="flex-1 text-lg font-semibold leading-tight">
                {pos.bezeichnung}
                {pos.details && (
                  <span className="block text-sm font-normal text-ink-muted">{pos.details}</span>
                )}
              </span>

              {!pos.erledigt && offen > 0 && (
                offen === 1 ? (
                  // Checkbox bei Einzelstück
                  <button
                    onClick={() => setMenge(pos.id, gewaehlt > 0 ? 0 : 1)}
                    className={`w-7 h-7 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${
                      gewaehlt > 0 ? 'bg-blue-500 border-blue-500' : 'border-line-strong hover:border-line-strong'
                    }`}
                  >
                    {gewaehlt > 0 && <span className="text-white text-xs">✓</span>}
                  </button>
                ) : (
                  // Stepper bei mehreren
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => setMenge(pos.id, Math.max(0, gewaehlt - 1))}
                      className="w-8 h-8 rounded-lg bg-line hover:bg-line-strong text-ink font-bold text-lg flex items-center justify-center transition-colors"
                    >−</button>
                    <span className={`w-10 text-center font-black tabular-nums text-lg ${gewaehlt > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-ink-subtle'}`}>
                      {gewaehlt}
                    </span>
                    <button
                      onClick={() => setMenge(pos.id, Math.min(offen, gewaehlt + 1))}
                      className="w-8 h-8 rounded-lg bg-line hover:bg-line-strong text-ink font-bold text-lg flex items-center justify-center transition-colors"
                    >+</button>
                  </div>
                )
              )}
            </div>
          )
        })}
      </div>

      {/* Aktions-Buttons */}
      <div className="p-3 flex gap-2 bg-panel border-t border-line">
        {!teilbonModus ? (
          <>
            <button
              onClick={() => setTeilbonModus(true)}
              className="flex-1 py-3 rounded-xl bg-line text-ink font-bold text-sm active:bg-line-strong transition-colors"
            >
              Teilbon
            </button>
            <button
              onClick={handleErledigt}
              disabled={loading}
              className={[
                'flex-1 py-3 rounded-xl font-bold text-sm transition-colors',
                alleErledigt || alleMarkiert
                  ? 'bg-emerald-600 text-white active:bg-emerald-500'
                  : 'bg-emerald-800 text-emerald-200 active:bg-emerald-700',
                loading ? 'opacity-50 cursor-not-allowed' : '',
              ].join(' ')}
            >
              {loading
                ? '…'
                : markierteStk > 0 && !alleMarkiert
                ? `✓ Teil fertig (${markierteStk}) — drucken`
                : '✓ Erledigt — drucken'}
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => { setTeilbonModus(false); setAusgewaehlt(new Map()) }}
              className="flex-1 py-3 rounded-xl bg-line text-ink font-bold text-sm active:bg-line-strong"
            >
              Abbrechen
            </button>
            <button
              onClick={handleTeilbon}
              disabled={loading || totalAusgewaehlt === 0}
              className="flex-1 py-3 rounded-xl bg-blue-600 text-white font-bold text-sm active:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? '…' : `Senden (${totalAusgewaehlt})`}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
