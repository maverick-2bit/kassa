import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { getTheme, toggleTheme, type ThemeMode } from './theme'
import type { KdsBon, KdsStation, KdsSseEvent } from './types'
import { STATION_LABELS, STATION_FARBEN } from './types'
import { nachEingang } from './reihenfolge'
import { fetchBons, ladeKassen, nachrichtSenden, sbAbgeholt, sbBestellungen, codeEinloesen, type KdsKasse, type SbBestellungEintrag } from './api'
import { domainAusHost } from '@kassa/shared'
import { useKdsSse } from './hooks/useKdsSse'
import { BonKarte } from './components/BonKarte'
import { GrossAnzeige } from './components/GrossAnzeige'
import { BonArchiv } from './components/BonArchiv'
import { HilfeKnopf } from './components/HilfeFenster'
import { HILFE_BONS, HILFE_EINRICHTUNG } from './hilfe/texte'

// Konfiguration aus URL-Parametern; localStorage als Rückfallebene, damit ein
// Neustart ohne Parameter (z. B. nach URL-Bereinigung) eingerichtet bleibt.
function getConfig() {
  const params  = new URLSearchParams(window.location.search)
  const token   = params.get('token')   ?? localStorage.getItem('kds:token')   ?? ''
  const station = params.get('station') ?? localStorage.getItem('kds:station') ?? ''
  return {
    station: (station || 'kueche') as KdsStation,
    /** Erst nach expliziter Wahl am Gerät — sonst zeigt die App die Stationswahl. */
    stationGewaehlt: Boolean(station),
    token,
  }
}

function merkeConfig(station: KdsStation, token: string) {
  localStorage.setItem('kds:token', token)
  localStorage.setItem('kds:station', station)
  const url = new URL(window.location.href)
  url.searchParams.set('station', station)
  url.searchParams.set('token', token)
  window.history.replaceState({}, '', url.toString())
}

/**
 * Verbindung zurücksetzen → Einrichtungsbildschirm. Nötig, wenn der gemerkte
 * Token ungültig geworden ist (z. B. ein vor v0.7.162 verwendetes Login-JWT,
 * das nach 8 h abläuft) — vorher gab es aus diesem Zustand keinen Weg zurück.
 */
function verbindungZuruecksetzen() {
  localStorage.removeItem('kds:token')
  localStorage.removeItem('kds:station')
  window.location.href = window.location.pathname   // Params abwerfen + neu laden
}

/** Hell/Dunkel-Umschalter für die Kopfleiste (Standard hell). */
function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => getTheme())
  return (
    <button
      onClick={() => setMode(toggleTheme())}
      title={mode === 'dark' ? 'Zu hellem Modus wechseln' : 'Zu dunklem Modus wechseln'}
      aria-label="Farbschema umschalten"
      className="flex items-center justify-center w-9 h-9 rounded-lg bg-panel-2 hover:bg-line text-ink-muted hover:text-ink transition"
    >
      {mode === 'dark' ? (
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="4" />
          <path strokeLinecap="round" d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" />
        </svg>
      )}
    </button>
  )
}

/**
 * Einrichtung: mit Geräte-Token (aus dem QR der Geräte-Seite) fehlt nur noch
 * die Stationswahl. Ohne Token zeigt der Schirm die Scan-Anleitung — das
 * frühere Pflichtfeld „JWT-Token einfügen" war für Endanwender unbrauchbar
 * (woher nehmen, und ein Login-Token stirbt nach 8 Stunden).
 */
function SetupScreen({ vorhandenerToken, onSave }: { vorhandenerToken: string; onSave: (station: KdsStation, token: string) => void }) {
  const [station, setStation]         = useState<KdsStation>('kueche')
  const [geraeteToken, setGeraeteToken] = useState(vorhandenerToken)
  const [code, setCode]               = useState('')
  const [laedt, setLaedt]             = useState(false)
  const [fehler, setFehler]           = useState<string | null>(null)
  const hatToken = Boolean(geraeteToken)
  // Kassa im Internet (unter einer Domain): Dort bringt der QR-Code keinen Zugang mit, verbunden wird mit dem Code
  const imInternet = domainAusHost(window.location.protocol, window.location.hostname) !== null

  const verbinden = async () => {
    const c = code.replace(/\D/g, '')
    if (c.length !== 6 || laedt) return
    setLaedt(true)
    setFehler(null)
    try {
      setGeraeteToken(await codeEinloesen(c))
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Verbindung fehlgeschlagen')
    } finally {
      setLaedt(false)
    }
  }

  const starten = () => {
    const tok = geraeteToken.trim()
    if (!tok) return
    merkeConfig(station, tok)
    onSave(station, tok)
  }

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center p-6">
      <HilfeKnopf aktuell={HILFE_EINRICHTUNG} className="fixed right-3 top-3 z-20" />
      <div className="bg-panel rounded-2xl p-8 w-full max-w-md space-y-6">
        <h1 className="text-2xl font-black text-ink">KDS Einrichtung</h1>

        {!hatToken && (
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 space-y-3">
            <p className="font-bold">Dieses Gerät ist noch nicht verbunden.</p>
            {imInternet ? (
              <p>
                An der Kassa unter <strong>Einstellungen → Geräte</strong> bei „KDS Küche/Schank" einen Code
                erzeugen und hier eingeben:
              </p>
            ) : (
              <>
                <p>
                  <strong>Tablet/Handy:</strong> an der Kassa unter <strong>Einstellungen → Geräte</strong> den
                  QR-Code „KDS Küche/Schank" scannen — fertig.
                </p>
                <p>
                  <strong>PC ohne Kamera:</strong> dort auf „Code für PC-Einrichtung" klicken
                  und den 6-stelligen Code hier eingeben:
                </p>
              </>
            )}
            <div className="flex gap-2">
              <input
                value={code}
                onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setFehler(null) }}
                onKeyDown={e => e.key === 'Enter' && verbinden()}
                inputMode="numeric"
                placeholder="000000"
                className="min-w-0 flex-1 bg-panel-2 text-ink rounded-xl px-4 py-3 text-xl font-mono font-black tracking-[0.25em] text-center border border-line focus:outline-none focus:border-line-strong"
              />
              <button
                onClick={verbinden}
                disabled={code.length !== 6 || laedt}
                className="px-5 rounded-xl bg-amber-500 text-white font-black text-sm disabled:opacity-40"
              >
                {laedt ? '…' : 'Verbinden'}
              </button>
            </div>
            {fehler && <p className="text-red-600 text-xs font-medium">{fehler}</p>}
          </div>
        )}

        {hatToken && !vorhandenerToken && (
          <p className="rounded-xl border border-green-300 bg-green-50 px-4 py-2.5 text-sm text-green-800 font-medium">
            ✓ Gerät verbunden — jetzt die Station wählen.
          </p>
        )}

        <div className="space-y-2">
          <label className="text-ink-muted text-sm font-medium">Station</label>
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(STATION_LABELS) as KdsStation[]).map(s => (
              <button
                key={s}
                onClick={() => setStation(s)}
                style={{ borderColor: station === s ? STATION_FARBEN[s] : 'transparent' }}
                className="py-3 rounded-xl bg-panel-2 text-ink font-bold border-2 transition-all"
              >
                {STATION_LABELS[s]}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={starten}
          disabled={!hatToken}
          className="w-full py-4 rounded-xl font-black text-ink text-lg disabled:opacity-40"
          style={{ backgroundColor: STATION_FARBEN[station] }}
        >
          {STATION_LABELS[station]} starten
        </button>
      </div>
    </div>
  )
}

function UhrDisplay() {
  const [uhrzeit, setUhrzeit] = useState(() =>
    new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  )
  useEffect(() => {
    const id = setInterval(() => {
      setUhrzeit(new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
    }, 1000)
    return () => clearInterval(id)
  }, [])
  return <span className="font-mono tabular-nums text-ink-muted text-sm">{uhrzeit}</span>
}

interface GesendeteNachricht {
  text:      string
  zeit:      string
  ok:        boolean
  empfaenger: string   // "Alle Kassen" oder Kassen-Namen
  fehler?:   string
}

function ChatPanel({
  station, token, farbe, onClose,
}: {
  station: string
  token:   string
  farbe:   string
  onClose: () => void
}) {
  const [text, setText]               = useState('')
  const [senden, setSenden]           = useState(false)
  const [verlauf, setVerlauf]         = useState<GesendeteNachricht[]>([])
  const [kassen, setKassen]           = useState<KdsKasse[]>([])
  const [gewaehlteIds, setGewaehlteIds] = useState<string[]>([])   // leer = alle
  const inputRef                      = useRef<HTMLTextAreaElement>(null)

  // Kassen beim Öffnen laden
  useEffect(() => {
    ladeKassen(token)
      .then(setKassen)
      .catch(() => { /* bei Fehler einfach leer lassen — Broadcast klappt trotzdem */ })
    inputRef.current?.focus()
  }, [token])

  const alleGewaehlt = gewaehlteIds.length === 0

  function toggleKasse(id: string) {
    setGewaehlteIds(prev =>
      prev.includes(id) ? prev.filter(k => k !== id) : [...prev, id]
    )
  }

  function empfaengerLabel(): string {
    if (alleGewaehlt) return 'Alle Kassen'
    return gewaehlteIds
      .map(id => kassen.find(k => k.id === id))
      .filter(Boolean)
      .map(k => k!.bezeichnung ?? k!.kassenId)
      .join(', ')
  }

  async function absenden() {
    const msg = text.trim()
    if (!msg || senden) return
    setSenden(true)
    const label = empfaengerLabel()
    try {
      await nachrichtSenden(msg, station, token, gewaehlteIds)
      setVerlauf(v => [...v, {
        text:       msg,
        zeit:       new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }),
        ok:         true,
        empfaenger: label,
      }])
      setText('')
    } catch (e) {
      setVerlauf(v => [...v, {
        text:       msg,
        zeit:       new Date().toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' }),
        ok:         false,
        empfaenger: label,
        fehler:     e instanceof Error ? e.message : 'Fehler',
      }])
    } finally {
      setSenden(false)
      inputRef.current?.focus()
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-panel rounded-2xl w-full max-w-md flex flex-col shadow-2xl border border-line" style={{ maxHeight: '85vh' }}>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-line shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-2xl">💬</span>
            <div>
              <p className="font-black text-ink">Nachricht an Kellner</p>
              <p className="text-xs text-ink-muted">von {STATION_LABELS[station as KdsStation] ?? station}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-ink-subtle hover:text-ink transition text-xl font-bold w-8 h-8 flex items-center justify-center rounded-lg hover:bg-panel-2"
          >✕</button>
        </div>

        {/* Empfänger-Selektor */}
        {kassen.length > 1 && (
          <div className="px-5 py-3 border-b border-line shrink-0">
            <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Empfänger</p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setGewaehlteIds([])}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                  alleGewaehlt
                    ? 'text-ink'
                    : 'bg-panel-2 text-ink-muted hover:text-ink'
                }`}
                style={alleGewaehlt ? { backgroundColor: farbe } : {}}
              >
                📢 Alle Kassen
              </button>
              {kassen.map(k => {
                const aktiv = gewaehlteIds.includes(k.id)
                return (
                  <button
                    key={k.id}
                    onClick={() => toggleKasse(k.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                      aktiv
                        ? 'text-ink'
                        : 'bg-panel-2 text-ink-muted hover:text-ink'
                    }`}
                    style={aktiv ? { backgroundColor: farbe } : {}}
                  >
                    {k.bezeichnung ?? k.kassenId}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Verlauf */}
        {verlauf.length > 0 && (
          <div className="flex-1 overflow-auto px-5 py-3 space-y-2 min-h-0">
            {verlauf.map((m, i) => (
              <div key={i} className={`rounded-xl px-4 py-2.5 text-sm ${m.ok ? 'bg-panel-2' : 'bg-red-900/40 border border-red-700'}`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-ink leading-snug">{m.text}</p>
                  <span className="text-ink-subtle text-xs shrink-0 mt-0.5">{m.zeit}</span>
                </div>
                {m.ok ? (
                  <p className="text-xs text-green-600 dark:text-green-400 mt-1">✓ Gesendet an: {m.empfaenger}</p>
                ) : (
                  <p className="text-xs text-red-600 dark:text-red-400 mt-1">✗ {m.fehler}</p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Eingabe */}
        <div className="px-5 py-4 space-y-3 shrink-0">
          <textarea
            ref={inputRef}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); absenden() } }}
            rows={3}
            maxLength={500}
            placeholder="Nachricht eingeben… (Enter zum Senden)"
            className="w-full bg-panel-2 text-ink rounded-xl px-4 py-3 text-sm border border-line focus:outline-none focus:border-line-strong resize-none placeholder-ink-subtle"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-ink-subtle truncate">
              → {empfaengerLabel()}
            </span>
            <button
              onClick={absenden}
              disabled={!text.trim() || senden}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm text-ink transition disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              style={{ backgroundColor: farbe }}
            >
              {senden ? '⏳ Senden…' : '📤 Senden'}
            </button>
          </div>
        </div>

      </div>
    </div>
  )
}

interface KellerAntwort {
  text:             string
  kasseBezeichnung: string
  zeit:             string
}

/**
 * SB-Abhol-Leiste: zeigt „zur Abholung bereit"-Bestellungen des SB-Terminals
 * als Chips. Tap = Abholung quittiert → verschwindet vom Abholmonitor.
 * Aktualisiert per Polling (10 s) — robust, kein eigener SSE-Kanal nötig.
 */
function SbAbholLeiste({ token }: { token: string }) {
  const [bereite, setBereite] = useState<SbBestellungEintrag[]>([])
  const [laedt, setLaedt]     = useState<string | null>(null)

  useEffect(() => {
    let aktiv = true
    const laden = async () => {
      try {
        const liste = await sbBestellungen(token)
        if (aktiv) setBereite(liste.filter(b => b.status === 'bereit'))
      } catch { /* Modul inaktiv oder Netzfehler — Leiste bleibt einfach leer */ }
    }
    void laden()
    const t = setInterval(laden, 10_000)
    return () => { aktiv = false; clearInterval(t) }
  }, [token])

  if (bereite.length === 0) return null

  const abholen = async (id: string) => {
    setLaedt(id)
    try {
      await sbAbgeholt(id, token)
      setBereite(prev => prev.filter(b => b.id !== id))
    } catch (e) {
      alert('Konnte nicht quittiert werden: ' + (e instanceof Error ? e.message : e))
    } finally {
      setLaedt(null)
    }
  }

  return (
    <div className="flex items-center gap-3 px-5 py-2.5 border-b border-line bg-panel-2 overflow-x-auto">
      <span className="shrink-0 text-sm font-bold text-ink-muted">Zur Abholung bereit:</span>
      {bereite.map(b => (
        <button
          key={b.id}
          onClick={() => abholen(b.id)}
          disabled={laedt === b.id}
          title="Tippen = als abgeholt quittieren"
          className="shrink-0 flex items-center gap-2 rounded-full bg-brand-600 pl-3 pr-2 py-1.5 text-white font-black font-mono text-lg hover:opacity-85 transition disabled:opacity-50"
        >
          {String(b.bestellNummer).padStart(4, '0')}
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-bold font-sans">✓ abgeholt</span>
        </button>
      ))}
    </div>
  )
}

export default function App() {
  const [config, setConfig] = useState(getConfig)
  const [bons, setBons]     = useState<KdsBon[]>([])
  const [verbunden, setVerbunden] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const [chatOffen, setChatOffen]   = useState(false)
  const [antworten, setAntworten]   = useState<KellerAntwort[]>([])
  const [ansicht, setAnsicht]       = useState<'kds' | 'gross' | 'archiv'>('kds')
  const audioCtxRef = useRef<AudioContext | null>(null)

  const { station, token } = config
  const istKonfiguriert     = Boolean(token) && config.stationGewaehlt

  // Initial-Laden
  useEffect(() => {
    if (!istKonfiguriert) return
    fetchBons(station, token)
      .then(data => { setBons(data); setVerbunden(true); setFehler(null) })
      .catch(e => setFehler(e.message))
  }, [station, token, istKonfiguriert])

  // SSE-Handler
  const handleEvent = useCallback((event: KdsSseEvent) => {
    switch (event.typ) {
      case 'snapshot':
        setBons(event.bons)
        setVerbunden(true)
        setFehler(null)
        break

      case 'neuer_bon':
        setBons(prev => {
          if (prev.some(b => b.id === event.bon.id)) return prev
          // Ton abspielen – geteilter AudioContext (Browser-Cap: max ~6 Instanzen)
          try {
            if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
              audioCtxRef.current = new AudioContext()
            }
            const ctx = audioCtxRef.current
            if (ctx.state === 'suspended') { void ctx.resume() }
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.connect(gain); gain.connect(ctx.destination)
            osc.frequency.value = 880
            gain.gain.setValueAtTime(0.3, ctx.currentTime)
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
            osc.start(); osc.stop(ctx.currentTime + 0.4)
          } catch { /* AudioContext nicht verfügbar */ }
          // Hinten anfügen: Bons werden chronologisch abgearbeitet — der älteste steht links oben, der neue zuletzt
          return [...prev, event.bon]
        })
        break

      case 'bon_erledigt':
        setBons(prev => prev.filter(b => b.id !== event.bonId))
        break

      case 'position_toggle':
        setBons(prev => prev.map(b =>
          b.id !== event.bonId ? b : {
            ...b,
            positionen: b.positionen.map(p => {
              if (p.id !== event.positionId) return p
              return {
                ...p,
                erledigt: event.erledigt,
                ...(event.erledigtMenge !== undefined ? { erledigtMenge: event.erledigtMenge } : {}),
                ...(event.haken !== undefined ? { haken: event.haken } : {}),
              }
            }),
          }
        ))
        break

      case 'kellner_antwort':
        try {
          if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
            audioCtxRef.current = new AudioContext()
          }
          const ctx = audioCtxRef.current
          if (ctx.state === 'suspended') { void ctx.resume() }
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.connect(gain); gain.connect(ctx.destination)
          osc.frequency.value = 523
          gain.gain.setValueAtTime(0.3, ctx.currentTime)
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5)
          osc.start(); osc.stop(ctx.currentTime + 0.5)
        } catch { /* AudioContext nicht verfügbar */ }
        setAntworten(prev => [...prev, {
          text:             event.text,
          kasseBezeichnung: event.kasseBezeichnung,
          zeit:             event.zeit,
        }])
        break
    }
  }, [])

  useKdsSse({ station, token, onEvent: handleEvent })

  const handleErledigt = useCallback((bonId: string) => {
    setBons(prev => prev.filter(b => b.id !== bonId))
  }, [])

  // Aggregierte offene Artikel über alle Bons dieser Station
  const aggregiertArtikel = useMemo(() => {
    const map = new Map<string, number>()
    for (const bon of bons) {
      for (const pos of bon.positionen) {
        if (pos.erledigt) continue
        const offen = pos.menge - (pos.erledigtMenge ?? 0)
        if (offen <= 0) continue
        const key = pos.bezeichnung + (pos.details ? ` · ${pos.details}` : '')
        map.set(key, (map.get(key) ?? 0) + offen)
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1])
  }, [bons])

  if (!istKonfiguriert) {
    return (
      <SetupScreen
        vorhandenerToken={token}
        onSave={(s, t) => setConfig({ station: s, stationGewaehlt: true, token: t })}
      />
    )
  }

  const farbe = STATION_FARBEN[station] ?? '#6b7280'

  return (
    <div className="min-h-screen bg-surface text-ink flex flex-col">

      {/* Top-Bar */}
      <div
        className="flex items-center justify-between px-5 py-3 shrink-0"
        style={{ borderBottom: `3px solid ${farbe}` }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-3 h-3 rounded-full"
            style={{ backgroundColor: verbunden ? '#22c55e' : '#ef4444' }}
          />
          <span className="font-black text-xl" style={{ color: farbe }}>
            {STATION_LABELS[station]}
          </span>
          <span className="bg-panel-2 text-ink-muted rounded-full px-3 py-0.5 text-sm font-bold">
            {bons.length} offen
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setAnsicht('gross')}
            title="Großanzeige öffnen"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-panel-2 hover:bg-line text-ink-muted hover:text-ink text-sm font-medium transition"
          >
            <span>⬛</span>
            <span className="hidden sm:inline">Großanzeige</span>
          </button>
          <button
            onClick={() => setAnsicht('archiv')}
            title="Bon-Archiv öffnen"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-panel-2 hover:bg-line text-ink-muted hover:text-ink text-sm font-medium transition"
          >
            <span>📋</span>
            <span className="hidden sm:inline">Archiv</span>
          </button>
          <button
            onClick={() => setChatOffen(true)}
            title="Nachricht an Kellner senden"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-panel-2 hover:bg-line text-ink-muted hover:text-ink text-sm font-medium transition"
          >
            <span>💬</span>
            <span className="hidden sm:inline">Nachricht</span>
          </button>
          <HilfeKnopf aktuell={HILFE_BONS} />
          <ThemeToggle />
          <UhrDisplay />
        </div>
      </div>

      {ansicht === 'gross' && (
        <div className="fixed inset-0 z-40">
          <GrossAnzeige
            bons={bons}
            station={station}
            farbe={farbe}
            onZurueck={() => setAnsicht('kds')}
          />
        </div>
      )}

      {ansicht === 'archiv' && (
        <div className="fixed inset-0 z-40">
          <BonArchiv
            station={station}
            token={token}
            farbe={farbe}
            onZurueck={() => setAnsicht('kds')}
          />
        </div>
      )}

      {chatOffen && (
        <ChatPanel
          station={station}
          token={token}
          farbe={farbe}
          onClose={() => setChatOffen(false)}
        />
      )}

      {/* Antworten von Kellnern */}
      {antworten.length > 0 && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2 w-full max-w-sm px-4 pointer-events-none">
          {antworten.map((a, i) => (
            <div key={i} className="pointer-events-auto bg-panel-2 border-2 border-line-strong rounded-2xl shadow-2xl overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-2.5" style={{ backgroundColor: farbe + '33', borderBottom: `2px solid ${farbe}` }}>
                <span className="text-xl">↩</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-black text-ink truncate">Antwort von {a.kasseBezeichnung}</p>
                  <p className="text-xs text-ink-muted">
                    {new Date(a.zeit).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
                <button
                  onClick={() => setAntworten(prev => prev.filter((_, j) => j !== i))}
                  className="text-ink-muted hover:text-ink font-bold text-lg w-7 h-7 flex items-center justify-center rounded-full hover:bg-line transition shrink-0"
                >✕</button>
              </div>
              <div className="px-4 py-3">
                <p className="text-ink font-medium leading-snug whitespace-pre-wrap break-words">{a.text}</p>
              </div>
              <div className="px-4 pb-3">
                <button
                  onClick={() => setAntworten(prev => prev.filter((_, j) => j !== i))}
                  className="w-full py-2 rounded-xl text-sm font-bold text-ink transition hover:opacity-80"
                  style={{ backgroundColor: farbe }}
                >✓ OK</button>
              </div>
            </div>
          ))}
          {antworten.length > 1 && (
            <button
              onClick={() => setAntworten([])}
              className="pointer-events-auto self-center px-5 py-2 rounded-xl bg-line text-ink text-sm font-bold shadow-lg hover:bg-line-strong transition"
            >
              Alle schließen ({antworten.length})
            </button>
          )}
        </div>
      )}

      {/* Fehler-Banner */}
      {fehler && (
        <div className="bg-red-900/50 text-red-700 dark:text-red-300 text-sm px-5 py-2 text-center space-x-3">
          <span>
            {/401/.test(fehler)
              ? 'Geräte-Verbindung ungültig oder abgelaufen.'
              : `Verbindungsfehler: ${fehler} – wird automatisch erneut versucht…`}
          </span>
          {/401/.test(fehler) && (
            <button
              onClick={verbindungZuruecksetzen}
              className="rounded-lg bg-red-700 px-3 py-1 text-white font-bold text-xs"
            >
              Neu verbinden
            </button>
          )}
        </div>
      )}

      {/* SB-Terminal: bereite Bestellungen — Tap = abgeholt (verschwindet vom Monitor) */}
      <SbAbholLeiste token={token} />

      {/* Haupt-Bereich: Aggregations-Spalte links + Bons-Grid rechts */}
      <div className="flex-1 flex overflow-hidden">

        {/* Linke Aggregations-Spalte — bewusst Theme-Farben statt festem
            Schwarz (der alte #111113-Hintergrund machte die Spalte im hellen
            Modus unlesbar: dunkle Schrift auf dunklem Grund) und groß genug,
            um aus Küchen-Distanz lesbar zu sein. */}
        <div className="w-64 shrink-0 flex flex-col border-r-2 border-line overflow-y-auto bg-panel-2">
          <div className="px-3 pt-3 pb-2">
            <p className="text-sm font-black uppercase tracking-widest text-ink-muted">
              Offen gesamt
            </p>
          </div>
          {aggregiertArtikel.length === 0 ? (
            <div className="flex-1 flex items-center justify-center">
              <span className="text-ink-subtle text-lg">–</span>
            </div>
          ) : (
            <div className="flex-1 px-2 pb-3 space-y-1">
              {aggregiertArtikel.map(([bezeichnung, menge]) => (
                <div
                  key={bezeichnung}
                  className="flex items-start gap-2.5 px-2 py-2 rounded-lg hover:bg-panel transition-colors"
                >
                  <span
                    className="text-2xl font-black tabular-nums shrink-0 min-w-[2.75rem] text-right leading-tight"
                    style={{ color: farbe }}
                  >
                    {menge}×
                  </span>
                  <span className="text-lg text-ink font-semibold leading-snug break-words">
                    {bezeichnung}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bons-Grid */}
        <div className="flex-1 overflow-auto p-4">
          {bons.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 text-ink-subtle">
              <div className="text-6xl">✓</div>
              <div className="text-xl font-bold">Keine offenen Bestellungen</div>
            </div>
          ) : (
            <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 auto-rows-max">
              {nachEingang(bons).map(bon => (
                <BonKarte
                  key={bon.id}
                  bon={bon}
                  token={token}
                  onErledigt={handleErledigt}
                />
              ))}
            </div>
          )}
        </div>

      </div>

    </div>
  )
}
