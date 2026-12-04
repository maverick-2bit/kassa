/**
 * FoStatusBanner — Warnbanner für provisorisch (ohne FinanzOnline) eingerichtete
 * Kassen.
 *
 * Wurde die Kasse ohne FON-Zugangsdaten eingerichtet (z. B. kurzfristig am
 * Event), darf sie provisorisch kassieren, MUSS aber die FinanzOnline-
 * Registrierung zeitnah nachtragen. Der Banner weist app-weit darauf hin und
 * bietet das Nachtragen direkt an (SEE + Kasse registrieren, Startbeleg prüfen).
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useKassenLeistenAusgeblendet } from '../lib/kassenLeisten'
import { SEE_TYP_LABELS } from '@kassa/shared'
import { belegApi, seeApi } from '../lib/api'
import { hasBerechtigung } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'

/** Hinweis verkleinert (schmale Zeile), pro Gerät; Standard: groß. */
const KLEIN_KEY = 'kassa:foBannerKlein'

/**
 * Rechts im Banner: der Knopf „Jetzt nachtragen" — nur für Benutzer mit dem Recht „Einstellungen" (die Registrierung
 * trägt FinanzOnline-Zugangsdaten des Betriebs ein). Alle anderen sehen den Hinweis statt eines Knopfs, der nur mit
 * „Keine Berechtigung" enden würde.
 */
export function FoNachtragenAktion({ darfRegistrieren, offen, onUmschalten }: {
  darfRegistrieren: boolean
  offen:            boolean
  onUmschalten:     () => void
}) {
  if (!darfRegistrieren) {
    return (
      <span data-testid="fo-banner-hinweis" className="ml-auto text-xs text-amber-900">
        Bitte der Chefin oder dem Chef Bescheid geben.
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onUmschalten}
      className="ml-auto rounded-md bg-amber-950/10 hover:bg-amber-950/20 px-3 py-1 font-medium transition whitespace-nowrap"
    >
      {offen ? 'Schließen' : 'Jetzt nachtragen'}
    </button>
  )
}

export function FoStatusBanner() {
  const identity    = getKasseIdentity()
  const kasseId     = identity?.kasseId ?? ''
  const queryClient = useQueryClient()
  const leistenAus  = useKassenLeistenAusgeblendet()
  const pfad        = useLocation().pathname
  const [klein, setKlein]   = useState<boolean>(() => {
    try { return localStorage.getItem(KLEIN_KEY) === '1' } catch { return false }
  })
  const kleinSetzen = (wert: boolean) => {
    setKlein(wert)
    try { localStorage.setItem(KLEIN_KEY, wert ? '1' : '0') } catch { /* ignorieren */ }
  }
  const [offen, setOffen]   = useState(false)
  const [tid, setTid]       = useState('')
  const [benId, setBenId]   = useState('')
  const [pin, setPin]       = useState('')
  const [fehler, setFehler] = useState<string | null>(null)
  const [bestaetigt, setBestaetigt] = useState(false)

  const { data: status } = useQuery({
    queryKey: ['fo-status', kasseId],
    queryFn:  () => belegApi.foStatus(kasseId),
    enabled:  !!kasseId,
    refetchInterval: 60_000,
  })

  // Vor der Fiskalisierung noch einmal prüfen, womit die Kasse signiert (Stick gesteckt? A-Trust online erreichbar?)
  const darfPruefen = hasBerechtigung('einstellungen')
  const { data: vorpruefung, isFetching: pruefIstAm, refetch: neuPruefen } = useQuery({
    queryKey: ['fo-vorpruefung', kasseId],
    queryFn:  () => seeApi.fiskalisierungVorpruefung(kasseId),
    enabled:  !!kasseId && offen && darfPruefen,
    staleTime: 0,
  })

  const registrieren = useMutation({
    mutationFn: () => belegApi.foRegistrieren(kasseId, {
      teilnehmerId: tid.trim(), benutzerkennung: benId.trim(), pin: pin.trim(),
    }),
    onSuccess: () => {
      setFehler(null); setPin(''); setOffen(false)
      queryClient.invalidateQueries({ queryKey: ['fo-status', kasseId] })
    },
    onError: (err) => setFehler(err instanceof Error ? err.message : String(err)),
  })

  if (!status || status.registriert) return null
  // Auf der Kassen-Seite per Knopf ausblendbar (Tablet quer: mehr Platz für Artikel)
  if (leistenAus && /^\/kasse\/?$/.test(pfad)) return null

  const vorpruefungOk = !!vorpruefung && vorpruefung.probleme.length === 0
  const kannRegistrieren = tid.trim() && benId.trim() && pin.trim() && vorpruefungOk && bestaetigt
  // Der Server verlangt für die Registrierung das Recht „Einstellungen" (POST /belege/fo-registrierung) — wer es nicht hat,
  // bekommt statt des Formulars den Hinweis, es der Chefin oder dem Chef zu sagen.
  const darfRegistrieren = hasBerechtigung('einstellungen')

  // Verkleinert: nur eine schmale Erinnerungszeile (pro Gerät gemerkt)
  if (klein && !offen) {
    return (
      <div data-testid="fo-banner" className="sticky top-0 z-40 bg-amber-500 text-amber-950 shadow-md">
        <div className="mx-auto max-w-6xl px-4 py-0.5 text-xs flex items-center gap-2">
          <span aria-hidden>⚠</span>
          <span className="font-medium">FinanzOnline-Registrierung ausstehend</span>
          <button
            type="button"
            onClick={() => kleinSetzen(false)}
            className="ml-auto rounded px-2 py-0.5 hover:bg-amber-950/10 whitespace-nowrap"
            title="Hinweis wieder groß anzeigen"
          >
            ▼ Anzeigen
          </button>
        </div>
      </div>
    )
  }

  return (
    <div data-testid="fo-banner" className="sticky top-0 z-40 bg-amber-500 text-amber-950 shadow-md">
      <div className="mx-auto max-w-6xl px-4 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold flex items-center gap-1.5">
            <span aria-hidden>⚠</span> FinanzOnline-Registrierung ausstehend
          </span>
          <span className="text-amber-900">
            Provisorische Kasse — Belege werden signiert, aber die FON-Registrierung ist <strong>zeitnah nachzutragen</strong>.
          </span>
          <FoNachtragenAktion
            darfRegistrieren={darfRegistrieren}
            offen={offen}
            onUmschalten={() => { setOffen(o => !o); setFehler(null); setBestaetigt(false) }}
          />
          <button
            type="button"
            onClick={() => { setOffen(false); kleinSetzen(true) }}
            className="rounded-md px-2 py-1 hover:bg-amber-950/10 transition whitespace-nowrap"
            title="Hinweis auf eine schmale Zeile verkleinern"
          >
            ▲ Verkleinern
          </button>
        </div>

        {offen && darfRegistrieren && (
          <div className="mt-2.5 rounded-md bg-amber-50 border border-amber-300 p-3">
            <div data-testid="fo-vorpruefung" className="mb-3 rounded border border-amber-300 bg-white p-2.5 text-xs text-ink">
              {pruefIstAm && !vorpruefung && <p>Prüfe die Signatur dieser Kasse …</p>}
              {vorpruefung && (
                <>
                  <p>
                    Signatur dieser Kasse: <strong>{SEE_TYP_LABELS[vorpruefung.seeTyp]}</strong>
                    {vorpruefung.zertifikatSn ? <span className="text-ink-muted"> · Zertifikat {vorpruefung.zertifikatSn}</span> : null}
                  </p>
                  {vorpruefung.probleme.map(p => <p key={p} className="mt-1 font-medium text-red-700" role="alert">✗ {p}</p>)}
                  {vorpruefung.hinweise.map(h => <p key={h} className="mt-1 text-amber-800">{h}</p>)}
                  {vorpruefung.probleme.length === 0 && <p className="mt-1 text-green-700">✓ Signatur geprüft — die Kasse kann fiskalisiert werden.</p>}
                  <button type="button" onClick={() => { void neuPruefen() }} disabled={pruefIstAm}
                    className="mt-1.5 underline disabled:opacity-50">{pruefIstAm ? 'Prüfe …' : 'Noch einmal prüfen'}</button>
                </>
              )}
              {!vorpruefung && !pruefIstAm && <p className="text-red-700" role="alert">Die Signatur konnte nicht geprüft werden. Bitte „Jetzt nachtragen“ schließen und erneut öffnen.</p>}
              {vorpruefung && (
                <label className="mt-2 flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={bestaetigt} onChange={e => setBestaetigt(e.target.checked)} data-testid="fo-signatur-bestaetigung" />
                  <span>Bestätigt: Der Kunde signiert mit <strong>{SEE_TYP_LABELS[vorpruefung.seeTyp]}</strong>. Danach ist die Kasse bei FinanzOnline gemeldet.</span>
                </label>
              )}
            </div>
            <p className="text-xs text-amber-800 mb-2">
              FinanzOnline-Zugangsdaten eingeben — Kasse und Signatureinrichtung werden registriert
              und der Kassenstatus abgefragt (den Startbeleg prüfst du danach mit der BMF-BelegCheck-App).
              Die Zugangsdaten werden nicht gespeichert.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input value={tid} onChange={e => setTid(e.target.value)} placeholder="Teilnehmer-ID (TID)" autoComplete="off"
                className="rounded border border-amber-300 bg-panel px-2 py-1.5 text-sm text-ink" />
              <input value={benId} onChange={e => setBenId(e.target.value)} placeholder="Benutzerkennung (BenID)" autoComplete="off"
                className="rounded border border-amber-300 bg-panel px-2 py-1.5 text-sm text-ink" />
              <input value={pin} onChange={e => setPin(e.target.value)} placeholder="PIN" type="password" autoComplete="off"
                className="rounded border border-amber-300 bg-panel px-2 py-1.5 text-sm text-ink" />
            </div>
            {fehler && <p className="mt-2 text-xs text-red-700">{fehler}</p>}
            <div className="mt-2.5">
              <button
                type="button"
                disabled={!kannRegistrieren || registrieren.isPending}
                onClick={() => { setFehler(null); registrieren.mutate() }}
                className="rounded-md bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white px-3 py-1.5 text-sm font-medium transition"
              >
                {registrieren.isPending ? 'Registriere bei FinanzOnline…' : 'Bei FinanzOnline registrieren'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
