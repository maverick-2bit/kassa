import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { ATRUST_ABNAHME_URL, beginnFuer, domainAusHost, formatiereIban, istGueltigeIban, normalisiereIban, type Artikel, type Kategorie, type SeeTyp } from '@kassa/shared'
import { druckerApi, druckerPoolApi, kdsGeraetApi, seeApi, downloadDepExport, healthApi, monitoringApi, mandantApi, stripeApi, kasseErweiterungApi, kategorieApi, artikelApi, tischplanApi, dbBackupApi, mandantUebergabeApi, belegApi, systemApi, rksvSelbsttestApi, type DbSicherungRow, type MonitoringStatus } from '../lib/api'
import { FernwartungKarte } from '../components/FernwartungKarte'
import { EinrichtungSeite } from '../components/einrichtung/EinrichtungSeite'
import { formatAusfallDauer } from '../components/SeeStatusBanner'
import { getKasseIdentity } from '../lib/kasse'
import { useIstBetreiber } from '../lib/betreiber'
import { useServerHost, merkeServerHost } from '../lib/serverHost'
import { geraeteBasis, geraeteBasisSicher, type GeraeteApp } from '../lib/geraeteAdressen'
import { ladeLanHttpsInfo } from '../lib/lanHttps'
import { LanHttpsKarte } from '../components/LanHttpsKarte'
import { FreigegebeneGeraete } from '../components/FreigegebeneGeraete'
import { useGeraeteFreigabe } from '../lib/useGeraeteFreigabe'
import { getAuth, hasModul, tagesRegel } from '../lib/auth'
import { heuteKalendertag } from '../lib/geschaeftstag'
import { Field } from '../components/ui/Field'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { TischplanEditor } from '../components/TischplanEditor'
import { parseTischEingabe } from '../components/TischEtikettenModal'
import { baumFlach, kategorieAnzeigeNamen, kategoriePfad } from '../lib/kategorie-baum'

// ---------------------------------------------------------------------------
// Bereichs-Navigation: gliedert die ~13 Sektionen in 6 Gruppen.
// Der aktive Bereich steht in der URL (?bereich=…) — so überlebt er den
// Seiten-Reload beim Kassen-Wechsel und ist direkt verlinkbar.
// ---------------------------------------------------------------------------

type Bereich = 'kassen' | 'beleg' | 'geraete' | 'rksv' | 'gastro' | 'terminal' | 'system'

const BEREICHE: { key: Bereich; label: string; beschreibung: string }[] = [
  { key: 'kassen',   label: 'Kassen & Drucker', beschreibung: 'Alle Kassen, Drucker, Warengruppen und KDS auf einen Blick — Kassen anlegen, zuordnen, umstellen' },
  { key: 'geraete',  label: 'Geräte',         beschreibung: 'Handys und Displays verbinden — QR scannen, fertig' },
  { key: 'beleg',    label: 'Beleg & Layout', beschreibung: 'Kopf-/Fußtext, Steuertabelle, QR — mit Live-Vorschau' },
  { key: 'rksv',     label: 'RKSV',           beschreibung: 'Datenexport und Signatureinrichtung' },
  { key: 'gastro',   label: 'Gastro',         beschreibung: 'Tischplan und Gast-Bestellsystem' },
  { key: 'terminal', label: 'SB-Terminal',    beschreibung: 'Bestellterminal-Sortiment und Geräte-Links' },
  { key: 'system',   label: 'System',         beschreibung: 'Updates, Datenbank-Sicherung und Systeminfo' },
]

export function EinstellungenPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // SB-Terminal-Bereich nur bei aktivem Modul anbieten
  const bereiche = BEREICHE.filter(b => b.key !== 'terminal' || hasModul('sbTerminal'))
  const raw = searchParams.get('bereich')
  const bereich: Bereich = (bereiche.some(b => b.key === raw) ? raw : 'kassen') as Bereich
  const aktiverBereich = bereiche.find(b => b.key === bereich)!

  return (
    <div className={`mx-auto ${bereich === 'kassen' ? 'max-w-[96rem]' : 'max-w-4xl'} px-4 py-6 sm:py-8 space-y-6`}>
      <header>
        <h1 className="text-2xl font-bold text-ink">Einstellungen</h1>
        <p className="mt-1 text-sm text-ink-muted">{aktiverBereich.beschreibung}</p>
      </header>

      {/* Bereichs-Navigation */}
      <div className="flex flex-wrap gap-1 rounded-xl bg-panel-2 p-1">
        {bereiche.map(b => (
          <button
            key={b.key}
            onClick={() => setSearchParams({ bereich: b.key }, { replace: true })}
            className={`flex-1 min-w-[7rem] rounded-lg px-3 py-2 text-sm font-medium transition ${
              bereich === b.key
                ? 'bg-panel text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>

      {bereich === 'kassen' && (
        <>
          <EinrichtungSeite />
          <AutoAbschlussSektion />
          <FreigabenSektion />
        </>
      )}
      {bereich === 'beleg' && (
        <RechnungslayoutSektion />
      )}
      {bereich === 'geraete' && (
        <GeraeteSektion />
      )}
      {bereich === 'rksv' && (
        <>
          <SeeEinheitSektion />
          <RksvExportSektion />
          <SeeAusfallSektion />
          <SignaturSelbsttestSektion />
        </>
      )}
      {bereich === 'gastro' && (
        <>
          {hasModul('gastro') && <TischplanSektion />}
          <GastQrCodeSektion />
          <StripeZahlungSektion />
        </>
      )}
      {bereich === 'terminal' && (
        <>
          <TerminalSortimentSektion />
          <TerminalUrlsSektion />
        </>
      )}
      {bereich === 'system' && (
        <>
          <AktualisierungSektion />
          <FernwartungKarte />
          <DruckerStatusSektion />
          <DbBackupSektion />
          <MandantUebergabeSektion />
          <MandantAnlegenSektion />
          <PortalSektion />
          <SystemInfoSektion />
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Drucker-Status + Keep-Alive (Einstellungen → System)
// ---------------------------------------------------------------------------

function DruckerStatusSektion() {
  const queryClient = useQueryClient()
  const [intervall, setIntervall] = useState<string>('')
  const [meldung, setMeldung]     = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  const status = useQuery({
    queryKey:        ['monitoring-status'],
    queryFn:         () => monitoringApi.get(),
    refetchInterval: 30_000,
  })

  useEffect(() => {
    if (status.data && intervall === '') {
      setIntervall(String(status.data.druckerKeepAlive.intervallSekunden))
    }
  }, [status.data, intervall])

  const speichern = useMutation({
    mutationFn: () => monitoringApi.setKeepAlive(Math.min(600, Math.max(0, parseInt(intervall, 10) || 0))),
    onSuccess:  (d) => {
      setMeldung({ typ: 'ok', text: d.intervallSekunden === 0 ? 'Keep-Alive ausgeschaltet' : `Keep-Alive alle ${d.intervallSekunden} s aktiv` })
      queryClient.invalidateQueries({ queryKey: ['monitoring-status'] })
    },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const pruefen = useMutation({
    mutationFn: () => monitoringApi.pruefeDrucker(),
    onSuccess:  () => queryClient.invalidateQueries({ queryKey: ['monitoring-status'] }),
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const drucker = status.data?.druckerKeepAlive.drucker ?? []

  return (
    <section className="rounded-lg bg-panel shadow-sm border border-line p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Drucker-Status & Keep-Alive</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            Pingt alle aktiven Drucker zyklisch an (Statusabfrage, druckt nichts) — verhindert,
            dass Bondrucker in den Energiespar-/Schlafmodus wechseln, und zeigt ihre Erreichbarkeit.
          </p>
        </div>
        <Button variant="secondary" onClick={() => pruefen.mutate()} loading={pruefen.isPending}>
          Jetzt prüfen
        </Button>
      </div>

      <div className="flex items-end gap-3">
        <Field label="Intervall (Sekunden)" hint="0 = aus · 1–600 (z. B. 300 = alle 5 min)">
          <Input
            type="number" min={0} max={600} value={intervall}
            onChange={e => { setIntervall(e.target.value); setMeldung(null) }}
            className="w-32"
          />
        </Field>
        <Button onClick={() => { setMeldung(null); speichern.mutate() }} loading={speichern.isPending}>
          Speichern
        </Button>
      </div>

      {meldung && (
        <div className={`rounded-md p-3 text-sm ${
          meldung.typ === 'ok'
            ? 'bg-green-50 border border-green-200 text-green-700'
            : 'bg-red-50 border border-red-200 text-red-700'
        }`}>{meldung.text}</div>
      )}

      {drucker.length === 0 ? (
        <p className="text-sm text-ink-muted border-t border-line pt-3">
          Noch kein Ping-Ergebnis — Keep-Alive aus, kein Drucker angelegt oder erster Lauf steht aus.
        </p>
      ) : (
        <div className="border-t border-line pt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-muted uppercase tracking-wide">
                <th className="py-2 pr-4">Drucker</th>
                <th className="py-2 pr-4">Adresse</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Antwortzeit</th>
                <th className="py-2">Zuletzt geprüft</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {drucker.map(d => (
                <tr key={`${d.ip}:${d.port}`}>
                  <td className="py-2 pr-4 font-medium text-ink">
                    {d.name}
                    <span className="ml-2 text-xs text-ink-subtle">{d.quelle === 'beleg' ? 'Beleg' : 'Bonier'}</span>
                  </td>
                  <td className="py-2 pr-4 font-mono text-xs text-ink-muted">{d.ip}:{d.port}</td>
                  <td className="py-2 pr-4">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${d.ok ? 'text-green-600' : 'text-red-600'}`}>
                      <span className={`w-2 h-2 rounded-full ${d.ok ? 'bg-green-500' : 'bg-red-500'}`} />
                      {d.ok ? (d.statusByte ? 'Online' : 'Erreichbar') : 'Nicht erreichbar'}
                    </span>
                    {d.fehler && <p className="text-xs text-red-500 mt-0.5">{d.fehler}</p>}
                  </td>
                  <td className="py-2 pr-4 font-mono text-xs text-ink-muted">{d.dauerMs} ms</td>
                  <td className="py-2 text-xs text-ink-muted">{new Date(d.geprueftAm).toLocaleTimeString('de-AT')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Automatischer Tagesabschluss (Uhrzeit + E-Mail-Zusammenfassung je Kasse)
// ---------------------------------------------------------------------------

/**
 * Freigabeschwelle für Storno.
 *
 * Storno-Missbrauch ist der klassische Schwundkanal im Gastro-Betrieb. Ab dem
 * eingestellten Betrag verlangt die Kassa den PIN eines Berechtigten — geprüft
 * wird im Backend, nicht hier.
 */
function FreigabenSektion() {
  const queryClient = useQueryClient()
  const [stornoEuro,  setStornoEuro]  = useState('0')
  const [rabattProzent, setRabattProzent] = useState('0')
  const [rabattEuro,  setRabattEuro]  = useState('0')
  const [meldung, setMeldung] = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  const abfrage = useQuery({
    queryKey: ['mandant-freigaben'],
    queryFn:  () => mandantApi.getFreigaben(),
  })

  useEffect(() => {
    if (!abfrage.data) return
    setStornoEuro((abfrage.data.stornoFreigabeAbCent / 100).toFixed(2).replace('.', ','))
    setRabattProzent(String(abfrage.data.rabattFreigabeAbProzent ?? 0))
    setRabattEuro(((abfrage.data.rabattFreigabeAbCent ?? 0) / 100).toFixed(2).replace('.', ','))
  }, [abfrage.data])

  const speichern = useMutation({
    mutationFn: () => {
      const euroZuCent = (s: string) => Math.round(Number(s.replace(',', '.')) * 100)
      const stornoCent = euroZuCent(stornoEuro)
      const rabCent    = euroZuCent(rabattEuro)
      const rabProz    = Number(rabattProzent)
      if (![stornoCent, rabCent, rabProz].every(n => Number.isFinite(n) && n >= 0)) {
        throw new Error('Bitte gültige Werte eingeben')
      }
      return mandantApi.patchFreigaben({
        stornoFreigabeAbCent:    stornoCent,
        rabattFreigabeAbProzent: Math.round(rabProz),
        rabattFreigabeAbCent:    rabCent,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mandant-freigaben'] })
      setMeldung({ typ: 'ok', text: 'Freigabeschwellen gespeichert' })
    },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const d = abfrage.data
  const feld = 'w-28 rounded-md border border-line-strong px-3 py-2 text-sm text-right font-mono ' +
               'focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none'

  return (
    <section className="rounded-lg bg-panel shadow-sm border border-line p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink">Freigaben</h2>
        <p className="text-sm text-ink-muted mt-0.5">
          Ab diesen Grenzen muss ein Berechtigter per PIN freigeben. Storno und Rabatt bleiben
          Kellner-Funktionen — es muss nur jemand mit dem Recht „Storno freigeben" seinen PIN
          dazugeben. Ohne Rabatt-Schwelle wäre die Storno-Schwelle per 100-%-Rabatt umgehbar.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label htmlFor="storno-schwelle" className="block text-sm font-medium text-ink mb-1">
            Storno ab
          </label>
          <div className="flex items-center gap-2">
            <input id="storno-schwelle" type="text" inputMode="decimal" value={stornoEuro}
              onChange={(e) => setStornoEuro(e.target.value)} className={feld} />
            <span className="text-sm text-ink-muted">€</span>
          </div>
        </div>
        <div>
          <label htmlFor="rabatt-prozent" className="block text-sm font-medium text-ink mb-1">
            Rabatt ab
          </label>
          <div className="flex items-center gap-2">
            <input id="rabatt-prozent" type="text" inputMode="numeric" value={rabattProzent}
              onChange={(e) => setRabattProzent(e.target.value.replace(/\D/g, ''))} className={feld} />
            <span className="text-sm text-ink-muted">%</span>
          </div>
        </div>
        <div>
          <label htmlFor="rabatt-euro" className="block text-sm font-medium text-ink mb-1">
            oder Nachlass ab
          </label>
          <div className="flex items-center gap-2">
            <input id="rabatt-euro" type="text" inputMode="decimal" value={rabattEuro}
              onChange={(e) => setRabattEuro(e.target.value)} className={feld} />
            <span className="text-sm text-ink-muted">€</span>
          </div>
        </div>
        <Button onClick={() => speichern.mutate()} loading={speichern.isPending}>
          Speichern
        </Button>
      </div>

      <p className="text-xs text-ink-subtle">
        0 = jeweils aus.{' '}
        {d && (d.stornoFreigabeAbCent > 0 || (d.rabattFreigabeAbProzent ?? 0) > 0 || (d.rabattFreigabeAbCent ?? 0) > 0)
          ? `Aktiv: ${[
              d.stornoFreigabeAbCent > 0 ? `Storno ab ${(d.stornoFreigabeAbCent / 100).toFixed(2).replace('.', ',')} €` : null,
              (d.rabattFreigabeAbProzent ?? 0) > 0 ? `Rabatt ab ${d.rabattFreigabeAbProzent} %` : null,
              (d.rabattFreigabeAbCent ?? 0) > 0 ? `Nachlass ab ${((d.rabattFreigabeAbCent ?? 0) / 100).toFixed(2).replace('.', ',')} €` : null,
            ].filter(Boolean).join(' · ')}.`
          : 'Aktuell alles aus — Storno und Rabatt sind ohne Freigabe möglich.'}
        {' '}Das Recht „Storno freigeben" vergibst du je Benutzer unter Personal; Administratoren
        haben es immer.
      </p>

      {meldung && (
        <p className={`text-sm ${meldung.typ === 'ok' ? 'text-brand-600' : 'text-red-600'}`}>
          {meldung.text}
        </p>
      )}
    </section>
  )
}

function AutoAbschlussSektion() {
  const identity    = getKasseIdentity()!
  const queryClient = useQueryClient()
  const [email, setEmail]     = useState('')
  const [aktiv, setAktiv]     = useState(false)
  const [uhrzeit, setUhrzeit] = useState('04:00')
  const [meldung, setMeldung] = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  const abfrage = useQuery({
    queryKey: ['kasse-abschluss', identity.kasseId],
    queryFn:  () => kasseErweiterungApi.getAbschluss(identity.kasseId),
  })

  useEffect(() => {
    if (!abfrage.data) return
    setEmail(abfrage.data.abschlussEmail ?? '')
    setAktiv(abfrage.data.autoAbschlussUhrzeit != null)
    if (abfrage.data.autoAbschlussUhrzeit) setUhrzeit(abfrage.data.autoAbschlussUhrzeit)
  }, [abfrage.data])

  const speichern = useMutation({
    mutationFn: () => kasseErweiterungApi.setAbschluss(identity.kasseId, {
      abschlussEmail:       email.trim() === '' ? null : email.trim(),
      autoAbschlussUhrzeit: aktiv ? uhrzeit : null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kasse-abschluss', identity.kasseId] })
      setMeldung({ typ: 'ok', text: 'Tagesabschluss-Einstellungen gespeichert' })
    },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  // Geschäftstag: Der Tagesbeginn (heute geltend) bestimmt, welcher Tag um `uhrzeit` abgeschlossen wird
  // (gleiche Regel wie im Backend, bestimmeAbschlussTag). Mit Tagesbeginn 00:00 bleibt alles wie bisher.
  const beginnHeute     = beginnFuer(tagesRegel(), heuteKalendertag())
  const verschoben      = beginnHeute !== '00:00'
  const vortag          = aktiv && uhrzeit < '12:00' && uhrzeit >= beginnHeute
  const vorTagesbeginn  = aktiv && verschoben && uhrzeit < beginnHeute
  const abschlussHinweis =
    !aktiv           ? 'Aus — Abschluss nur manuell über die Belege-Seite.'
    : vorTagesbeginn ? `Um ${uhrzeit} Uhr läuft der Geschäftstag noch (er endet erst um ${beginnHeute} Uhr).`
    : vortag         ? (verschoben
                         ? `Um ${uhrzeit} Uhr wird der soeben beendete Geschäftstag (Vortag) abgeschlossen.`
                         : `Um ${uhrzeit} Uhr wird der VORTAG abgeschlossen (Uhrzeiten vor 12:00).`)
    :                  (verschoben
                         ? `Um ${uhrzeit} Uhr wird der laufende Geschäftstag abgeschlossen.`
                         : `Um ${uhrzeit} Uhr wird der laufende Tag abgeschlossen.`)

  return (
    <section className="rounded-lg bg-panel shadow-sm border border-line p-6 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-ink">Automatischer Tagesabschluss</h2>
        <p className="text-sm text-ink-muted mt-0.5">
          Versendet die Tagesabschluss-Zusammenfassung (Z-Bon) dieser Kasse zur eingestellten
          Uhrzeit automatisch per E-Mail. Es wird nichts gedruckt; Tage ohne Belege werden
          übersprungen. Offene Tische verhindern den Abschluss nicht — sie werden in der
          E-Mail vermerkt.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="E-Mail-Empfänger" hint="Leer = keine Zusammenfassung (weder manuell noch automatisch)">
          <Input
            type="text"
            inputMode="email"
            value={email}
            onChange={e => { setEmail(e.target.value); setMeldung(null) }}
            placeholder="z. B. chef@betrieb.at"
          />
        </Field>
        <Field
          label="Automatisch abschließen"
          hint={abschlussHinweis}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => { setAktiv(a => !a); setMeldung(null) }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${aktiv ? 'bg-brand-600' : 'bg-panel-2 border border-line'}`}
              aria-pressed={aktiv}
              aria-label="Automatischen Tagesabschluss umschalten"
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition ${aktiv ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
            <Input
              type="time"
              value={uhrzeit}
              onChange={e => { if (e.target.value) setUhrzeit(e.target.value); setMeldung(null) }}
              disabled={!aktiv}
              className="w-32"
            />
          </div>
        </Field>
      </div>

      {vorTagesbeginn && (
        <div data-testid="auto-abschluss-vor-tagesbeginn" className="rounded-md p-3 text-sm bg-amber-50 border border-amber-200 text-amber-800">
          Der Geschäftstag ist zu diesem Zeitpunkt noch nicht zu Ende: Er beginnt um {beginnHeute} Uhr und
          läuft bis {beginnHeute} Uhr des Folgetages. Um {uhrzeit} Uhr wird der noch laufende Geschäftstag
          mit dem Stand zu dieser Uhrzeit abgeschlossen — spätere Belege kommen in der Zusammenfassung nicht
          mehr vor (der Tagesabschluss selbst enthält sie weiterhin). Soll der ganze Geschäftstag erfasst
          werden, stelle die Uhrzeit auf {beginnHeute} Uhr oder später.
        </div>
      )}

      {aktiv && email.trim() === '' && (
        <div className="rounded-md p-3 text-sm bg-amber-50 border border-amber-200 text-amber-800">
          Ohne E-Mail-Empfänger wird der automatische Abschluss zwar vermerkt, aber es
          erreicht dich keine Zusammenfassung.
        </div>
      )}

      {meldung && (
        <div className={`rounded-md p-3 text-sm ${
          meldung.typ === 'ok'
            ? 'bg-green-50 border border-green-200 text-green-700'
            : 'bg-red-50 border border-red-200 text-red-700'
        }`}>{meldung.text}</div>
      )}

      <div className="pt-2 border-t border-line">
        <Button
          onClick={() => { setMeldung(null); speichern.mutate() }}
          loading={speichern.isPending}
          disabled={abfrage.isLoading}
        >
          Speichern
        </Button>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Mandanten-Stammdaten (Firmeninfo + Belegfußtext)
// ---------------------------------------------------------------------------

/** Kleine Belegvorschau — zeigt wie der Bon aussehen wird */
function BelegVorschau({
  firmenname, uid, kopftext, fusstext, steuertabelle, qr,
}: {
  firmenname: string; uid: string
  kopftext: string; fusstext: string
  steuertabelle: boolean; qr: boolean
}) {
  const line = '─'.repeat(28)
  return (
    <div className="font-mono text-[10px] leading-[1.5] bg-panel border border-line rounded-lg p-4 shadow-inner select-none overflow-hidden">
      {/* Kopf */}
      <p className="text-center font-bold text-[11px]">{firmenname || 'Firmenname'}</p>
      {kopftext && kopftext.split('\n').map((l, i) => (
        <p key={i} className="text-center text-ink-muted">{l}</p>
      ))}
      <p className="text-center text-ink-muted">UID: {uid || 'ATU12345678'}</p>
      <p className="text-ink-subtle my-1">{line}</p>

      {/* Beispiel-Positionen */}
      <div className="space-y-0.5">
        <div className="flex justify-between"><span>2× Espresso</span><span>€ 5,60</span></div>
        <div className="flex justify-between"><span>1× Melange</span><span>€ 3,80</span></div>
        <div className="flex justify-between"><span>1× Apfelstrudel</span><span>€ 4,50</span></div>
      </div>

      <p className="text-ink-subtle my-1">{line}</p>
      <div className="flex justify-between font-bold text-[11px]">
        <span>GESAMT</span><span>€ 13,90</span>
      </div>
      <div className="flex justify-between text-ink-muted mt-0.5">
        <span>Bar</span><span>€ 20,00</span>
      </div>
      <div className="flex justify-between text-ink-muted">
        <span>Rückgeld</span><span>€ 6,10</span>
      </div>

      {/* Steuertabelle */}
      {steuertabelle && (
        <>
          <p className="text-ink-subtle my-1">{line}</p>
          <p className="text-ink-muted">Steuern</p>
          <div className="grid grid-cols-4 gap-x-2 text-ink-muted mt-0.5">
            <span>Satz</span><span className="text-right">Netto</span><span className="text-right">Steuer</span><span className="text-right">Brutto</span>
            <span>A 20%</span><span className="text-right">11,58</span><span className="text-right">2,32</span><span className="text-right">13,90</span>
          </div>
        </>
      )}

      {/* Fußzeile */}
      <p className="text-ink-subtle my-1">{line}</p>
      {fusstext ? fusstext.split('\n').map((l, i) => (
        <p key={i} className="text-center text-ink-muted">{l}</p>
      )) : <p className="text-center text-ink-subtle italic">Fußtext hier</p>}

      {/* QR-Platzhalter */}
      {qr && (
        <div className="flex flex-col items-center mt-2 gap-1">
          <div className="w-12 h-12 bg-panel-2 border border-line rounded flex items-center justify-center text-ink-subtle text-lg">
            ▦
          </div>
          <p className="text-ink-subtle text-[9px]">Digitaler Beleg</p>
        </div>
      )}

      {/* RKSV-Footer (immer sichtbar) */}
      <p className="text-ink-subtle mt-1">{line}</p>
      <p className="text-ink-subtle text-[9px] text-center">_R1_ AT1 2024-06-11T… €13,90 MdGjKs… =</p>
    </div>
  )
}

function RechnungslayoutSektion() {
  const queryClient = useQueryClient()
  const [kopftext,  setKopftext]  = useState('')
  const [fusstext,  setFusstext]  = useState('')
  const [steuertab, setSteuertab] = useState(true)
  const [zeigQr,    setZeigQr]    = useState(false)
  const [iban,      setIban]      = useState('')
  const [bic,       setBic]       = useState('')
  const [zahlungsziel, setZahlungsziel] = useState('14')
  const [meldung,   setMeldung]   = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  const stammdatenQuery = useQuery({
    queryKey: ['mandant-stammdaten'],
    queryFn:  mandantApi.getStammdaten,
  })

  useEffect(() => {
    const d = stammdatenQuery.data
    if (d) {
      setKopftext(d.belegKopftext ?? '')
      setFusstext(d.belegFusstext ?? '')
      setSteuertab(d.belegZeigeSteuertabelle)
      setZeigQr(d.belegZeigeQr)
      setIban(d.rechnungIban ? formatiereIban(d.rechnungIban) : '')
      setBic(d.rechnungBic ?? '')
      setZahlungsziel(String(d.rechnungZahlungszielTage))
    }
  }, [stammdatenQuery.data])

  const ibanOk = iban.trim() === '' || istGueltigeIban(iban)
  const zielTage = Number(zahlungsziel)
  const zielOk = Number.isInteger(zielTage) && zielTage >= 0 && zielTage <= 365

  const speichern = useMutation({
    mutationFn: () => mandantApi.patchStammdaten({
      belegKopftext:           kopftext.trim()  || null,
      belegFusstext:           fusstext.trim()  || null,
      belegZeigeSteuertabelle: steuertab,
      belegZeigeQr:            zeigQr,
      rechnungIban:            iban.trim() ? normalisiereIban(iban) : null,
      rechnungBic:             bic.trim() ? bic.trim().toUpperCase() : null,
      rechnungZahlungszielTage: zielTage,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['mandant-stammdaten'] })
      setMeldung({ typ: 'ok', text: 'Rechnungslayout gespeichert' })
    },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const d = stammdatenQuery.data

  const hatAenderung = d != null && (
    kopftext.trim()  !== (d.belegKopftext  ?? '') ||
    fusstext.trim()  !== (d.belegFusstext  ?? '') ||
    steuertab        !== d.belegZeigeSteuertabelle ||
    zeigQr           !== d.belegZeigeQr ||
    normalisiereIban(iban) !== (d.rechnungIban ?? '') ||
    bic.trim().toUpperCase() !== (d.rechnungBic ?? '') ||
    zielTage !== d.rechnungZahlungszielTage
  ) && ibanOk && zielOk

  return (
    <section className="rounded-lg bg-panel shadow-sm border border-line p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-ink">Rechnungslayout</h2>
        <p className="text-sm text-ink-muted mt-0.5">
          Kopf- und Fußtext, Steuertabelle, QR-Code — mit Live-Vorschau.
        </p>
      </div>

      {stammdatenQuery.isLoading ? (
        <p className="text-sm text-ink-muted">Wird geladen…</p>
      ) : d ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* Linke Spalte: Editierfelder */}
          <div className="space-y-4">

            {/* Firmenname / UID (nur Anzeige) */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <p className="text-xs font-medium text-ink-muted mb-1">Firmenname</p>
                <p className="text-sm font-medium text-ink bg-panel-2 rounded-md px-3 py-2 border border-line truncate">
                  {d.firmenname}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-ink-muted mb-1">UID-Nummer</p>
                <p className="text-sm font-mono text-ink bg-panel-2 rounded-md px-3 py-2 border border-line">
                  {d.uid}
                </p>
              </div>
            </div>

            <Field
              label="Kopftext"
              hint="Erscheint unter dem Firmennamen — z. B. Adresse, Slogan"
            >
              <textarea
                value={kopftext}
                onChange={e => { setKopftext(e.target.value); setMeldung(null) }}
                rows={2}
                maxLength={300}
                placeholder={'Musterstraße 1, 1010 Wien\nTel: +43 1 234567'}
                className="block w-full rounded-md border border-line-strong px-3 py-2 text-sm
                           placeholder-ink-subtle shadow-sm resize-y
                           focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
              />
              <p className="text-xs text-ink-subtle mt-1 text-right">{kopftext.length}/300</p>
            </Field>

            <Field
              label="Fußtext"
              hint="Dankestext, Website, Öffnungszeiten o. ä. — am Ende des Bons"
            >
              <textarea
                value={fusstext}
                onChange={e => { setFusstext(e.target.value); setMeldung(null) }}
                rows={3}
                maxLength={500}
                placeholder={'Vielen Dank für Ihren Besuch!\nwww.beispiel.at'}
                className="block w-full rounded-md border border-line-strong px-3 py-2 text-sm
                           placeholder-ink-subtle shadow-sm resize-y
                           focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none"
              />
              <p className="text-xs text-ink-subtle mt-1 text-right">{fusstext.length}/500</p>
            </Field>

            <div className="rounded-md border border-line p-3 space-y-3">
              <p className="text-sm font-medium text-ink">Zahlungsangaben auf A4-Rechnungen und Rechnungs-Mails</p>
              <Field label="IBAN" {...(ibanOk ? {} : { error: 'Diese IBAN ist ungültig (Prüfziffer stimmt nicht)' })}>
                <input
                  value={iban}
                  onChange={e => { setIban(e.target.value); setMeldung(null) }}
                  placeholder="AT61 1904 3002 3457 3201"
                  className={`block w-full rounded-md border px-3 py-2 text-sm font-mono shadow-sm outline-none
                              focus:border-brand-500 focus:ring-1 focus:ring-brand-500 ${ibanOk ? 'border-line-strong' : 'border-red-400'}`}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="BIC">
                  <input
                    value={bic}
                    onChange={e => { setBic(e.target.value.toUpperCase()); setMeldung(null) }}
                    placeholder="BKAUATWW"
                    maxLength={11}
                    className="block w-full rounded-md border border-line-strong px-3 py-2 text-sm font-mono shadow-sm outline-none
                               focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                  />
                </Field>
                <Field label="Zahlungsziel (Tage)" {...(zielOk ? {} : { error: 'Eine Zahl von 0 bis 365' })}>
                  <input
                    type="number" min={0} max={365}
                    value={zahlungsziel}
                    onChange={e => { setZahlungsziel(e.target.value); setMeldung(null) }}
                    className={`block w-full rounded-md border px-3 py-2 text-sm shadow-sm outline-none
                                focus:border-brand-500 focus:ring-1 focus:ring-brand-500 ${zielOk ? 'border-line-strong' : 'border-red-400'}`}
                  />
                </Field>
              </div>
            </div>

            {/* Schalter */}
            <div className="space-y-3 pt-1">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-ink">Steuertabelle anzeigen</p>
                  <p className="text-xs text-ink-muted">Aufschlüsselung nach Steuersatz am Bonende</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={steuertab}
                  onClick={() => { setSteuertab(v => !v); setMeldung(null) }}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${
                    steuertab ? 'bg-brand-600' : 'bg-panel-2'
                  }`}
                >
                  <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-panel shadow transition-transform ${
                    steuertab ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-ink">QR-Code drucken</p>
                  <p className="text-xs text-ink-muted">Link zum digitalen Beleg als QR am Bonende</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={zeigQr}
                  onClick={() => { setZeigQr(v => !v); setMeldung(null) }}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${
                    zeigQr ? 'bg-brand-600' : 'bg-panel-2'
                  }`}
                >
                  <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-panel shadow transition-transform ${
                    zeigQr ? 'translate-x-5' : 'translate-x-0'
                  }`} />
                </button>
              </label>
            </div>

            {meldung && (
              <div className={`rounded-md p-3 text-sm ${
                meldung.typ === 'ok'
                  ? 'bg-green-50 border border-green-200 text-green-700'
                  : 'bg-red-50 border border-red-200 text-red-700'
              }`}>{meldung.text}</div>
            )}

            <div className="pt-2 border-t border-line">
              <Button
                onClick={() => { setMeldung(null); speichern.mutate() }}
                loading={speichern.isPending}
                disabled={!hatAenderung}
              >
                Layout speichern
              </Button>
            </div>
          </div>

          {/* Rechte Spalte: Live-Vorschau */}
          <div>
            <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide mb-2">Vorschau</p>
            <BelegVorschau
              firmenname={d.firmenname}
              uid={d.uid}
              kopftext={kopftext}
              fusstext={fusstext}
              steuertabelle={steuertab}
              qr={zeigQr}
            />
          </div>

        </div>
      ) : null}
    </section>
  )
}

// ---------------------------------------------------------------------------
// RKSV-Export-Sektion (DEP7 + DEP131)
// ---------------------------------------------------------------------------

function RksvExportSektion() {
  const identity = getKasseIdentity()!
  const [vonDatum, setVonDatum] = useState('')
  const [bisDatum, setBisDatum] = useState('')
  const [meldung, setMeldung]   = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  const exportieren = async (format: 'dep7' | 'dep131') => {
    setMeldung(null)
    try {
      const { anzahl } = await downloadDepExport({
        kasseId:  identity.kasseId,
        format,
        ...(vonDatum && { vonDatum }),
        ...(bisDatum && { bisDatum }),
      })
      setMeldung({ typ: 'ok', text: `${anzahl} Belege exportiert` })
    } catch (err) {
      setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : 'Export fehlgeschlagen' })
    }
  }

  return (
    <section className="rounded-lg border border-line bg-panel p-5">
      <h2 className="text-base font-semibold text-ink mb-1">RKSV-Datenexport</h2>
      <p className="text-sm text-ink-muted mb-4">
        DEP7 enthält die maschinenlesbaren Codes (Signaturkette). DEP131 enthält alle
        Belege mit Positionen und Beträgen. Ohne Datumsangabe wird der gesamte Bestand exportiert.
      </p>

      <div className="flex flex-wrap gap-3 mb-4">
        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">Von (Datum)</label>
          <input
            type="date"
            value={vonDatum}
            onChange={e => setVonDatum(e.target.value)}
            className="rounded-md border border-line-strong px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">Bis (Datum)</label>
          <input
            type="date"
            value={bisDatum}
            onChange={e => setBisDatum(e.target.value)}
            min={vonDatum || undefined}
            className="rounded-md border border-line-strong px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => exportieren('dep7')} variant="secondary">
          DEP7 exportieren
        </Button>
        <Button onClick={() => exportieren('dep131')} variant="secondary">
          DEP131 exportieren
        </Button>
      </div>

      {meldung && (
        <p className={`mt-3 text-sm ${meldung.typ === 'ok' ? 'text-green-700' : 'text-red-600'}`}>
          {meldung.text}
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// SEE-Ausfall (Signatureinrichtung)
// ---------------------------------------------------------------------------

function SignaturSelbsttestSektion() {
  const identity = getKasseIdentity()!
  const [fehler, setFehler] = useState<string | null>(null)

  const test = useMutation({
    mutationFn: () => rksvSelbsttestApi.ausfuehren(identity.kasseId),
    onMutate:   () => setFehler(null),
    onError:    (err) => setFehler(err instanceof Error ? err.message : String(err)),
  })
  const e = test.data

  const statusBadge = (status: string) => {
    const cfg: Record<string, { label: string; cls: string }> = {
      ausfall:       { label: 'SEE-Ausfall (erwartet)', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
      der_altformat: { label: 'Altformat DER (integer)', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
      zeit_altformat: { label: 'QR-Uhrzeit in UTC (integer)', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
      ungueltig:     { label: 'UNGÜLTIG', cls: 'bg-red-50 text-red-700 border-red-200' },
    }
    const c = cfg[status] ?? { label: status, cls: 'bg-panel-2 text-ink-muted border-line' }
    return <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-medium ${c.cls}`}>{c.label}</span>
  }

  const kachel = (wert: number, label: string, warnAb?: number, warnCls = 'border-red-200 bg-red-50 text-red-700') => (
    <div className={`rounded-md border p-3 text-center ${
      warnAb !== undefined && wert >= warnAb ? warnCls : 'border-line bg-panel-2 text-ink'
    }`}>
      <div className="text-xl font-semibold">{wert}</div>
      <div className="text-xs text-ink-muted mt-0.5">{label}</div>
    </div>
  )

  return (
    <section className="rounded-lg border border-line bg-panel p-5">
      <h2 className="text-base font-semibold text-ink mb-1">Signatur-Selbsttest</h2>
      <p className="text-sm text-ink-muted mb-4">
        Verifiziert alle gespeicherten Belege dieser Kasse gegen das SEE-Zertifikat und prüft
        Signaturkette sowie Belegnummern — z. B. vor einer Abgabenprüfung. Reine Prüfung, es wird
        nichts verändert.
      </p>

      <div className="flex flex-wrap gap-2 mb-4">
        <Button onClick={() => test.mutate()} loading={test.isPending}>
          Selbsttest starten
        </Button>
        {e && (e.details.length > 0 || e.ketteAltformat > 0 || !e.ketteOk) && (
          <Button
            variant="secondary"
            onClick={() => rksvSelbsttestApi.downloadCsv(identity.kasseId, `signatur-selbsttest_${e.kassenId}.csv`)}
          >
            ⬇ CSV-Protokoll
          </Button>
        )}
      </div>

      {fehler && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 mb-4">{fehler}</div>
      )}

      {e && (
        <>
          <div className={`rounded-md border p-3 text-sm mb-4 ${
            e.ungueltig > 0 || !e.ketteOk || !e.nummernLueckenlos
              ? 'border-red-200 bg-red-50 text-red-700'
              : e.ketteGemischt
                ? 'border-amber-200 bg-amber-50 text-amber-700'
                : e.derAltformat > 0 || e.zeitAltformat > 0 || e.ketteAltformat > 0
                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                  : 'border-green-200 bg-green-50 text-green-700'
          }`}>
            {e.ungueltig > 0 ? (
              <><strong>{e.ungueltig} Beleg{e.ungueltig === 1 ? '' : 'e'} mit ungültiger Signatur.</strong> Bitte
              die Liste unten prüfen — mögliche Ursache: nachträgliche Veränderung oder Datendefekt.</>
            ) : !e.ketteOk || !e.nummernLueckenlos ? (
              <><strong>Kettenprüfung auffällig.</strong> Signaturen der einzelnen Belege sind in Ordnung,
              aber {!e.ketteOk && `die Verkettung ist unterbrochen${e.ketteBruchBeleg === null ? '' : ` (bei Beleg ${e.ketteBruchBeleg})`}`}{!e.ketteOk && !e.nummernLueckenlos && ' und '}
              {!e.nummernLueckenlos && 'die Belegnummern haben Lücken'}.</>
            ) : e.derAltformat > 0 || e.zeitAltformat > 0 || e.ketteAltformat > 0 ? (
              <>
                {e.derAltformat > 0 && (
                  <><strong>{e.derAltformat} Alt-Beleg{e.derAltformat === 1 ? '' : 'e'} im DER-Format</strong> (vor
                  dem Signaturformat-Fix erstellt): kryptographisch korrekt signiert und unverändert — nur die
                  Signatur-Codierung entsprach nicht der Norm. </>
                )}
                {e.zeitAltformat > 0 && (
                  <><strong>{e.zeitAltformat} Beleg{e.zeitAltformat === 1 ? '' : 'e'} mit der Uhrzeit in UTC im
                  QR-Code</strong> (vor der Umstellung auf feste Wiener Ortszeit erstellt): kryptographisch korrekt
                  signiert und unverändert — nur die Uhrzeit im QR-Code ist 1 bis 2 Stunden früher als die
                  tatsächliche. Gedruckte Belege lassen sich nicht ändern. </>
                )}
                {e.ketteAltformat > 0 && (
                  <><strong>Verkettung im Altformat: Belege {e.ketteAltformatVon}–{e.ketteAltformatBis}</strong> ({e.ketteAltformat} Beleg{e.ketteAltformat === 1 ? '' : 'e'},
                  vor der Korrektur der Verkettung erstellt) tragen als Verkettungswert den Hash des QR-Codes statt der JWS-Form (RKSV Anlage 1 Z 4):
                  signiert und unverändert, die Kette ist geschlossen — Prüfprogramme der Finanz (BMF-Prüftool) melden dort aber
                  Verkettungsfehler. {e.ketteGemischt
                    ? <strong>Achtung: auch nach dem Umstieg auf die neue Verkettung kamen noch Belege im Altformat vor — ist eine ältere Programmversion im Einsatz? </strong>
                    : 'Neue Belege werden richtig verkettet. '}</>
                )}
                Mit dem CSV-Protokoll dokumentierbar.
              </>
            ) : (
              <><strong>Alles in Ordnung</strong> — alle {e.gueltig} signierten Belege verifizieren korrekt.</>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-4">
            {kachel(e.geprueft, 'Geprüft')}
            {kachel(e.gueltig, 'Gültig')}
            {kachel(e.ausfall, 'SEE-Ausfall', 1, 'border-amber-200 bg-amber-50 text-amber-700')}
            {kachel(e.derAltformat, 'Altformat DER', 1, 'border-sky-200 bg-sky-50 text-sky-700')}
            {kachel(e.zeitAltformat, 'QR-Zeit in UTC', 1, 'border-sky-200 bg-sky-50 text-sky-700')}
            {kachel(e.ungueltig, 'Ungültig', 1)}
          </div>

          <div className="flex flex-wrap gap-4 text-sm mb-4">
            <span className={e.ketteOk ? 'text-green-700' : 'text-red-700'}>
              {e.ketteOk
                ? `✓ Signaturkette geschlossen${e.ketteAltformat > 0 ? ` (Belege ${e.ketteAltformatVon}–${e.ketteAltformatBis} im Altformat)` : ''}`
                : `✗ Signaturkette unterbrochen${e.ketteBruchBeleg === null ? '' : ` bei Beleg ${e.ketteBruchBeleg}`}`}
            </span>
            <span className={e.nummernLueckenlos ? 'text-green-700' : 'text-red-700'}>
              {e.nummernLueckenlos ? '✓ Belegnummern lückenlos' : '✗ Belegnummern mit Lücken'}
            </span>
            <span className="text-ink-subtle">Dauer: {e.dauerMs} ms</span>
          </div>

          {e.details.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-ink-subtle border-b border-line">
                    <th className="py-2 pr-3">Beleg-Nr.</th>
                    <th className="py-2 pr-3">Datum</th>
                    <th className="py-2 pr-3">Typ</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {e.details.map(d => (
                    <tr key={d.belegNummer} className="border-b border-line/60">
                      <td className="py-1.5 pr-3 font-mono">{d.belegNummer}</td>
                      <td className="py-1.5 pr-3">{new Date(d.belegDatum).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })}</td>
                      <td className="py-1.5 pr-3">{d.belegTyp}</td>
                      <td className="py-1.5">{statusBadge(d.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {e.detailsGekappt && (
                <p className="mt-2 text-xs text-ink-subtle">
                  Anzeige auf 500 Einträge gekappt — das CSV-Protokoll enthält alle.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function SeeAusfallSektion() {
  const identity    = getKasseIdentity()!
  const queryClient = useQueryClient()
  const [meldung, setMeldung] = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)
  const [tid, setTid]       = useState('')
  const [benId, setBenId]   = useState('')
  const [pin, setPin]       = useState('')

  const statusQuery = useQuery({
    queryKey: ['see-status', identity.kasseId],
    queryFn:  () => belegApi.seeStatus(identity.kasseId),
    refetchInterval: 30_000,
  })
  const status = statusQuery.data

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['see-status', identity.kasseId] })

  // FON-Zugangsdaten nur mitschicken, wenn alle drei Felder ausgefüllt sind.
  const fonCreds = () =>
    tid.trim() && benId.trim() && pin.trim()
      ? { teilnehmerId: tid.trim(), benutzerkennung: benId.trim(), pin: pin.trim() }
      : undefined

  const fonText = (fon?: { versucht: boolean; erfolgreich: boolean; fehler?: string }) =>
    !fon?.versucht ? ''
      : fon.erfolgreich ? ' FinanzOnline-Meldung übermittelt.'
      : ` FinanzOnline-Meldung fehlgeschlagen: ${fon.fehler ?? 'unbekannt'}.`

  const melden = useMutation({
    mutationFn: () => belegApi.seeAusfallMelden(identity.kasseId, fonCreds()),
    onSuccess: (res) => { invalidate(); setMeldung({ typ: 'ok', text: `SEE-Ausfall gemeldet — neue Belege tragen den Ausfallmarker.${fonText(res.fonMeldung)}` }) },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const wiederherstellen = useMutation({
    mutationFn: () => belegApi.seeWiederherstellen(identity.kasseId, fonCreds()),
    onSuccess: (res) => {
      invalidate()
      setPin('')
      setMeldung({ typ: 'ok', text: `Wieder in Betrieb. Sammelbeleg #${res.sammelbeleg.belegNummer} signiert.${fonText(res.fonMeldung)}` })
    },
    onError: (err) => setMeldung({ typ: 'fehler', text: err instanceof Error ? err.message : String(err) }),
  })

  const ausgefallen = status?.ausgefallen ?? false
  const dauer = status?.dauerMinuten != null ? formatAusfallDauer(status.dauerMinuten) : null

  return (
    <section className="rounded-lg border border-line bg-panel p-5">
      <h2 className="text-base font-semibold text-ink mb-1">Signatureinrichtung (SEE)</h2>
      <p className="text-sm text-ink-muted mb-4">
        Fällt die Signatureinrichtung aus, werden Belege weiter erstellt, aber mit dem RKSV-Marker
        „Sicherheitseinrichtung ausgefallen" statt einer Signatur. Bei Wiederinbetriebnahme wird ein
        signierter Sammelbeleg erstellt.
      </p>

      <div className={`rounded-md border p-3 text-sm mb-4 ${
        ausgefallen ? 'border-red-200 bg-red-50 text-red-700' : 'border-green-200 bg-green-50 text-green-700'
      }`}>
        {ausgefallen ? (
          <>
            <strong>Ausgefallen</strong>{dauer && <> seit {dauer}</>}. Belege werden nicht signiert.
            {status?.fonMeldungNoetig && <> Ausfall &gt; 48 h — <strong>FinanzOnline-Meldung erforderlich</strong>.</>}
          </>
        ) : (
          <><strong>In Betrieb</strong> — Belege werden signiert.</>
        )}
      </div>

      {/* Optionale FinanzOnline-Meldung — nur gesendet, wenn alle drei Felder gefüllt sind */}
      <details className="mb-4 rounded-md border border-line bg-panel-2 p-3">
        <summary className="cursor-pointer text-sm font-medium text-ink">
          FinanzOnline-Meldung (optional)
        </summary>
        <p className="mt-2 text-xs text-ink-muted">
          Nur nötig, um den Ausfall bzw. die Wiederinbetriebnahme direkt an FinanzOnline zu übermitteln
          (Ausfall &gt; 48 h ist meldepflichtig). Die Zugangsdaten werden nicht gespeichert.
        </p>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Field label="Teilnehmer-ID">
            <Input value={tid} onChange={e => setTid(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="Benutzerkennung">
            <Input value={benId} onChange={e => setBenId(e.target.value)} autoComplete="off" />
          </Field>
          <Field label="PIN">
            <Input type="password" value={pin} onChange={e => setPin(e.target.value)} autoComplete="off" />
          </Field>
        </div>
      </details>

      <div className="flex flex-wrap gap-2 pt-2 border-t border-line">
        {!ausgefallen ? (
          <Button
            variant="secondary"
            loading={melden.isPending}
            onClick={() => {
              setMeldung(null)
              if (confirm('SEE-Ausfall melden? Neue Belege werden bis zur Wiederinbetriebnahme NICHT signiert.')) {
                melden.mutate()
              }
            }}
          >
            SEE-Ausfall melden
          </Button>
        ) : (
          <Button
            loading={wiederherstellen.isPending}
            onClick={() => {
              setMeldung(null)
              if (confirm('Signatureinrichtung wieder in Betrieb nehmen? Es wird ein signierter Sammelbeleg erstellt.')) {
                wiederherstellen.mutate()
              }
            }}
          >
            Wieder in Betrieb nehmen
          </Button>
        )}
      </div>

      {meldung && (
        <p className={`mt-3 text-sm ${meldung.typ === 'ok' ? 'text-green-700' : 'text-red-600'}`}>
          {meldung.text}
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Tischplan-Sektion
// ---------------------------------------------------------------------------

function TischplanSektion() {
  return (
    <section className="rounded-lg border border-line bg-panel p-5">
      <h2 className="text-base font-semibold text-ink mb-1">Tischplan</h2>
      <p className="text-sm text-ink-muted mb-4">
        Bereiche anlegen und Tische per Drag &amp; Drop positionieren.
        Der fertige Plan erscheint auf der Tische-Seite als grafische Ansicht.
      </p>
      <TischplanEditor />
    </section>
  )
}

// ---------------------------------------------------------------------------
// Gast-QR-Code-Generator
// ---------------------------------------------------------------------------

function StripeZahlungSektion() {
  const qc = useQueryClient()
  const { data: status, isLoading } = useQuery({ queryKey: ['mandant-stripe'], queryFn: stripeApi.get })

  const [secretKey, setSecretKey]         = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [fehler, setFehler]               = useState('')

  const labelCls = 'block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-1.5'
  const inputCls = 'w-full rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none font-mono'

  const speichern = useMutation({
    mutationFn: () => {
      const patch: { secretKey?: string; webhookSecret?: string } = {}
      if (secretKey.trim())     patch.secretKey     = secretKey.trim()
      if (webhookSecret.trim()) patch.webhookSecret = webhookSecret.trim()
      return stripeApi.patch(patch)
    },
    onSuccess: () => {
      setSecretKey(''); setWebhookSecret(''); setFehler('')
      qc.invalidateQueries({ queryKey: ['mandant-stripe'] })
    },
    onError: (e: unknown) => setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen'),
  })

  const entfernen = useMutation({
    mutationFn: () => stripeApi.patch({ secretKey: null, webhookSecret: null }),
    onSuccess: () => { setSecretKey(''); setWebhookSecret(''); setFehler(''); qc.invalidateQueries({ queryKey: ['mandant-stripe'] }) },
  })

  const testen = useMutation({ mutationFn: stripeApi.test })
  const test = testen.data

  const nichtsEingegeben = !secretKey.trim() && !webhookSecret.trim()
  const hatKeys   = !!(status?.secretKeyGesetzt || status?.webhookSecretGesetzt)
  const webhookUrl = status ? `${window.location.origin}${status.webhookPfad}` : ''

  return (
    <section className="rounded-lg border border-line bg-panel p-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-ink">Online-Zahlung (Stripe)</h2>
        <p className="text-sm text-ink-muted mt-0.5">
          Eigenes Stripe-Konto für die Gast-Onlinebestellung — die Zahlungen fließen direkt an deinen Betrieb.
        </p>
      </div>

      {/* Status */}
      {!isLoading && status && (
        <div className="rounded-lg border border-line bg-panel-2 px-4 py-3 text-sm">
          {status.eigenesKontoAktiv ? (
            <span className="font-medium text-emerald-600">✓ Eigenes Stripe-Konto aktiv</span>
          ) : status.globalerFallbackAktiv ? (
            <span className="text-ink-muted">Globales Konto (Server-Fallback) aktiv — trage eigene Keys ein, damit die Zahlungen direkt an dich fließen.</span>
          ) : (
            <span className="font-medium text-amber-600">Noch nicht konfiguriert — Gäste können nicht online zahlen.</span>
          )}
        </div>
      )}

      {/* Keys (write-only) */}
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Stripe Secret Key</label>
          <input
            type="password" autoComplete="off" value={secretKey}
            onChange={e => setSecretKey(e.target.value)}
            placeholder={status?.secretKeyGesetzt ? '•••••••••• gesetzt — nur zum Ändern ausfüllen' : 'sk_live_… oder sk_test_…'}
            className={inputCls}
          />
        </div>
        <div>
          <label className={labelCls}>Webhook Signing Secret</label>
          <input
            type="password" autoComplete="off" value={webhookSecret}
            onChange={e => setWebhookSecret(e.target.value)}
            placeholder={status?.webhookSecretGesetzt ? '•••••••••• gesetzt' : 'whsec_…'}
            className={inputCls}
          />
        </div>

        {fehler && <p className="text-sm text-red-600">{fehler}</p>}

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => speichern.mutate()}
            disabled={nichtsEingegeben || speichern.isPending}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {speichern.isPending ? 'Speichern…' : 'Speichern'}
          </button>
          {hatKeys && (
            <button
              onClick={() => { if (window.confirm('Stripe-Keys dieses Betriebs wirklich entfernen?')) entfernen.mutate() }}
              disabled={entfernen.isPending}
              className="rounded-lg border border-line-strong px-4 py-2 text-sm font-medium text-ink hover:bg-panel-2 disabled:opacity-50"
            >
              Keys entfernen
            </button>
          )}
          <button
            onClick={() => testen.mutate()}
            disabled={testen.isPending}
            className="rounded-lg border border-line-strong px-4 py-2 text-sm font-medium text-ink hover:bg-panel-2 disabled:opacity-50"
          >
            {testen.isPending ? 'Teste…' : 'Verbindung testen'}
          </button>
          {speichern.isSuccess && <span className="text-sm text-emerald-600">Gespeichert ✓</span>}
        </div>

        {/* Ergebnis des Verbindungstests */}
        {test && (
          <div className="text-sm">
            {test.ok ? (
              <span className="text-emerald-600">
                ✓ Verbindung erfolgreich · {test.livemodus ? 'Live-Modus' : 'Test-Modus'}
                {test.waehrungen && test.waehrungen.length > 0 ? ` · ${test.waehrungen.join(', ')}` : ''}
                {test.eigene === false ? ' · globaler Fallback' : ''}
              </span>
            ) : test.grund === 'nicht_konfiguriert' ? (
              <span className="text-amber-600">Keine Keys hinterlegt — zuerst Secret-Key speichern.</span>
            ) : (
              <span className="text-red-600">✗ Stripe lehnt die Verbindung ab: {test.fehler}</span>
            )}
          </div>
        )}
      </div>

      {/* Webhook-URL zum Kopieren */}
      <div>
        <label className={labelCls}>Webhook-URL (in Stripe eintragen)</label>
        <div className="flex gap-2">
          <input
            readOnly value={webhookUrl}
            onFocus={e => e.currentTarget.select()}
            className={inputCls}
          />
          <button
            type="button"
            onClick={() => { void navigator.clipboard?.writeText(webhookUrl) }}
            className="shrink-0 rounded-lg border border-line-strong px-3 py-2 text-sm font-medium text-ink hover:bg-panel-2"
          >
            Kopieren
          </button>
        </div>
        <p className="text-xs text-ink-subtle mt-1">
          Im Stripe-Dashboard unter Entwickler → Webhooks diese URL für das Ereignis <code>checkout.session.completed</code> hinterlegen. Muss öffentlich erreichbar sein (Domain ggf. anpassen).
        </p>
      </div>

      <p className="text-xs text-ink-subtle">
        Zusätzlich muss je Kasse unter Kassen & Drucker → Details → „Gast-Bestellung per Tisch-QR" der Modus „Mit Online-Zahlung" gewählt sein.
      </p>
    </section>
  )
}

function GastQrCodeSektion() {
  const auth       = getAuth()!
  const kassen     = auth.kassen

  // Standard-Basis-URL: selber Host, Port 8082 (Docker) oder 5177 (Dev-Server)
  const defaultBase = geraeteBasis('gast', window.location.protocol, window.location.hostname)

  const [basisUrl, setBasisUrl]       = useState(defaultBase)
  const [kasseId, setKasseId]         = useState(kassen[0]?.id ?? '')
  const [gewaehlt, setGewaehlt]       = useState<Set<string>>(new Set())
  const [manuell, setManuell]         = useState('')
  /** Zieldrucker für Thermo-Etiketten: 'kasse' = Kassen-Bondrucker, sonst Bibliotheks-Drucker-ID */
  const [zielDrucker, setZielDrucker] = useState<string>('kasse')
  const [druckMeldung, setDruckMeldung] = useState<{ ok: boolean; text: string } | null>(null)
  const gridRef                       = useRef<HTMLDivElement>(null)

  // Drucker-Bibliothek + Kassen-Drucker-Konfig (gastBasisUrl entscheidet über QR am Etikett)
  const poolQuery = useQuery({ queryKey: ['drucker-pool'], queryFn: () => druckerPoolApi.list() })
  const kasseCfgQuery = useQuery({
    queryKey: ['drucker', kasseId],
    queryFn:  () => druckerApi.get(kasseId),
    enabled:  !!kasseId,
  })

  // Tischplan laden wenn Kasse gewählt
  const { data: bereiche } = useQuery({
    queryKey: ['tischplan-bereiche-qr', kasseId],
    queryFn:  () => tischplanApi.listeBereiche(kasseId),
    enabled:  !!kasseId,
  })

  // Bereiche mit bereinigten Tischnamen (für Gruppen-Chips + „alle je Bereich")
  const bereichGruppen = (bereiche ?? [])
    .map(b => ({
      id:     b.id,
      name:   b.name,
      tische: [...new Set(b.elemente.map(e => e.bezeichnung.trim()).filter(Boolean))],
    }))
    .filter(b => b.tische.length > 0)
  const planTische = [...new Set(bereichGruppen.flatMap(b => b.tische))]

  // Auswahl = Chips + manuelle Eingabe (Bereiche „1-20", Komma-Liste), dedupliziert
  const gewaehlteTische = useMemo(() => {
    const s = new Set<string>(gewaehlt)
    for (const t of parseTischEingabe(manuell)) s.add(t)
    return [...s]
  }, [gewaehlt, manuell])

  const urlFuer = (t: string): string =>
    `${basisUrl}/gast?kasseId=${encodeURIComponent(kasseId)}&tisch=${encodeURIComponent(t)}`

  /** Einzelnen QR (SVG) aus der Karten-Vorschau herunterladen. */
  function svgHerunterladen(t: string, karte: HTMLElement | null) {
    const svg = karte?.querySelector('svg')
    if (!svg) return
    const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href     = url
    a.download = `qr-${t.replace(/\s+/g, '-').toLowerCase()}.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  /** Thermo-Etiketten (riesige Nummer + QR darunter) auf Bondrucker/Bibliotheks-Drucker. */
  const etikettenMutation = useMutation({
    mutationFn: () => druckerApi.druckeTischEtiketten(kasseId, {
      tische: gewaehlteTische,
      mitQr:  true,   // Server druckt den QR nur, wenn die Gast-Bestell-Basis-URL gesetzt ist
      ...(zielDrucker !== 'kasse' ? { druckerId: zielDrucker } : {}),
    }),
    onSuccess: (r) => setDruckMeldung({ ok: true, text: `${r.anzahl} Etikett(en) gedruckt` }),
    onError:   (e) => setDruckMeldung({ ok: false, text: e instanceof Error ? e.message : 'Druck fehlgeschlagen' }),
  })

  /** Test-Etikett: druckt IMMER mit QR (Demo-URL, falls keine Gast-Basis-URL gesetzt). */
  const testEtikettMutation = useMutation({
    mutationFn: () => druckerApi.druckeTischEtiketten(kasseId, {
      tische: ['TEST'],
      mitQr:  true,
      testQr: true,
      ...(zielDrucker !== 'kasse' ? { druckerId: zielDrucker } : {}),
    }),
    onSuccess: () => setDruckMeldung({ ok: true, text: 'Test-Etikett gedruckt (QR ggf. mit Demo-URL)' }),
    onError:   (e) => setDruckMeldung({ ok: false, text: e instanceof Error ? e.message : 'Testdruck fehlgeschlagen' }),
  })

  /** A4-Bogen: Druckfenster mit den LOKAL gerenderten QR-Karten (kein externer Dienst). */
  function a4BogenDrucken() {
    if (!gridRef.current) return
    const win = window.open('', '_blank')
    if (!win) return
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Tisch-QR-Codes</title>
      <style>
        body{font-family:sans-serif;margin:0}
        .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;padding:16px}
        .karte{border:1px dashed #9ca3af;border-radius:12px;padding:16px;text-align:center;break-inside:avoid}
        .karte .name{font-size:20px;font-weight:800;margin-top:8px;color:#111}
        .karte .brand{font-size:9px;color:#9ca3af;margin-top:6px}
        .karte button{display:none}
        .karte .url{display:none}
        @media print{@page{margin:12mm}}
      </style></head><body><div class="grid">${gridRef.current.innerHTML}</div></body></html>`)
    win.document.close()
    win.focus()
    win.print()
  }

  return (
    <section className="rounded-lg border border-line bg-panel p-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-ink">Gast-Bestellsystem QR-Codes</h2>
        <p className="text-sm text-ink-muted mt-0.5">
          QR-Codes für Tische generieren — Gäste scannen und bestellen direkt.
        </p>
        {kasseCfgQuery.data?.gastModus === 'aus' && (
          <p className="text-[11px] text-amber-600 mt-1">
            ⚠ Gast-Bestellung ist für diese Kasse aus — die QR-Codes nehmen keine Bestellungen an.
            Modus wählen unter Einstellungen → Kassen & Drucker → Details der Kasse („Gast-Bestellung per Tisch-QR").
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Konfiguration */}
        <div className="space-y-4">
          {/* Basis-URL */}
          <div>
            <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-1.5">
              Gast-App URL
            </label>
            <input
              type="url"
              value={basisUrl}
              onChange={e => setBasisUrl(e.target.value)}
              placeholder="http://192.168.1.100:8082"
              className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500 outline-none font-mono"
            />
            <p className="text-xs text-ink-subtle mt-1">
              Produktiv: IP des Servers + Port 8082 · Dev: Port 5177
            </p>
          </div>

          {/* Kasse */}
          {kassen.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide mb-1.5">
                Kasse
              </label>
              <select
                value={kasseId}
                onChange={e => { setKasseId(e.target.value); setGewaehlt(new Set()) }}
                className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-brand-500 outline-none"
              >
                {kassen.map(k => (
                  <option key={k.id} value={k.id}>{k.bezeichnung ?? k.kassenId}</option>
                ))}
              </select>
            </div>
          )}

          {/* Tischauswahl — Mehrfachauswahl per Chips, ganze Bereiche per „alle" */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-ink-muted uppercase tracking-wide">
                Tische ({gewaehlteTische.length} gewählt)
              </label>
              {planTische.length > 0 && (
                <button
                  type="button"
                  className="text-xs text-brand-600 hover:underline"
                  onClick={() => setGewaehlt(new Set(gewaehlt.size === planTische.length ? [] : planTische))}
                >
                  {gewaehlt.size === planTische.length ? 'Keine' : 'Alle Bereiche'}
                </button>
              )}
            </div>
            <div className="space-y-2">
              {bereichGruppen.map(b => {
                const alleGewaehlt = b.tische.every(t => gewaehlt.has(t))
                return (
                  <div key={b.id}>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[11px] font-semibold text-ink-subtle">{b.name}</span>
                      <button
                        type="button"
                        className="text-[11px] text-brand-600 hover:underline"
                        onClick={() => setGewaehlt(prev => {
                          const s = new Set(prev)
                          if (alleGewaehlt) b.tische.forEach(t => s.delete(t))
                          else b.tische.forEach(t => s.add(t))
                          return s
                        })}
                      >
                        {alleGewaehlt ? 'keine' : 'alle'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {b.tische.map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setGewaehlt(prev => {
                            const s = new Set(prev)
                            if (s.has(t)) s.delete(t); else s.add(t)
                            return s
                          })}
                          className={`px-3 py-1.5 rounded-full text-sm border transition ${
                            gewaehlt.has(t)
                              ? 'bg-brand-600 text-white border-brand-600'
                              : 'bg-panel border-line text-ink hover:bg-panel-2'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
            <p className="text-xs text-ink-subtle mt-2">oder Nummern eingeben (Bereiche mit „-", mehrere mit Komma):</p>
            <input
              type="text"
              value={manuell}
              onChange={e => setManuell(e.target.value)}
              placeholder="z. B. 1-20, Bar, Terrasse 3"
              className="mt-1 w-full rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-brand-500 outline-none"
            />
            <p className="mt-2 text-[11px] text-ink-subtle">
              💡 Für den <strong>Bondrucker</strong> (Thermo-Etiketten, große Nummer + QR) nutzt du
              <strong> Tische → „🖨 Tischnummern drucken"</strong> — dort ist der Zieldrucker wählbar.
            </p>
          </div>
        </div>

        {/* QR-Karten-Vorschau (alle gewählten Tische; QRs LOKAL gerendert) */}
        <div className="bg-panel-2 rounded-xl border border-line p-4">
          {gewaehlteTische.length > 0 && kasseId ? (
            <div ref={gridRef} className="grid grid-cols-2 xl:grid-cols-3 gap-3">
              {gewaehlteTische.map(t => (
                <div key={t} className="karte bg-panel rounded-xl border border-line p-3 text-center" data-tisch={t}>
                  <QRCodeSVG value={urlFuer(t)} size={120} level="M" includeMargin={false} className="mx-auto" />
                  <p className="name text-sm font-bold text-ink mt-2 break-words">{t}</p>
                  <p className="brand text-[9px] text-ink-subtle mt-1">powered by s/e smarte events</p>
                  <p className="url text-[9px] text-ink-subtle break-all font-mono">{urlFuer(t)}</p>
                  <button
                    onClick={(ev) => svgHerunterladen(t, (ev.currentTarget as HTMLElement).closest('[data-tisch]'))}
                    className="mt-1.5 text-[11px] font-medium text-brand-600 hover:underline"
                  >
                    ⬇ SVG
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center text-ink-subtle space-y-2 py-10">
              <div className="text-5xl opacity-30">▦</div>
              <p className="text-sm">Tische wählen (einzeln, je Bereich „alle" oder oben „Alle Bereiche")</p>
            </div>
          )}
        </div>
      </div>

      {/* A4-Bogen drucken (Browser-Druckdialog → A4-Drucker oder „Als PDF speichern") */}
      {gewaehlteTische.length > 0 && basisUrl && kasseId && (
        <div className="border-t border-line pt-4 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-ink">A4-Bogen mit allen gewählten QR-Codes</p>
            <p className="text-xs text-ink-muted mt-0.5">
              {gewaehlteTische.length} Karte(n) — im Druckdialog A4-Drucker wählen oder „Als PDF speichern".
            </p>
          </div>
          <button
            onClick={a4BogenDrucken}
            className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 transition"
          >
            🖨 A4-Bogen drucken
          </button>
        </div>
      )}

      {/* Thermo-Etiketten auf den Bondrucker (riesige Nummer + QR darunter) */}
      {kasseId && (
        <div className="border-t border-line pt-4 space-y-2">
          <div>
            <p className="text-sm font-medium text-ink">Thermo-Etiketten (Bondrucker)</p>
            <p className="text-xs text-ink-muted mt-0.5">
              Riesige Tischnummer + Gast-QR direkt auf Bon-Papier — Zieldrucker wählen:
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZielDrucker('kasse')}
              className={`px-3 py-1.5 rounded-full text-sm border transition ${
                zielDrucker === 'kasse' ? 'bg-brand-600 text-white border-brand-600' : 'bg-panel border-line text-ink hover:bg-panel-2'
              }`}
            >
              🖨 Kassen-Bondrucker
            </button>
            {(poolQuery.data ?? []).filter(d => d.aktiv).map(d => (
              <button
                key={d.id}
                type="button"
                onClick={() => setZielDrucker(d.id)}
                className={`px-3 py-1.5 rounded-full text-sm border transition ${
                  zielDrucker === d.id ? 'bg-brand-600 text-white border-brand-600' : 'bg-panel border-line text-ink hover:bg-panel-2'
                }`}
              >
                🖨 {d.name}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              {/* Test-Etikett: prüft das Layout auch OHNE eingerichtete Gast-URL (Demo-QR) */}
              <button
                onClick={() => { setDruckMeldung(null); testEtikettMutation.mutate() }}
                disabled={testEtikettMutation.isPending}
                className="px-3 py-2 rounded-lg border border-line-strong text-ink text-sm font-medium hover:bg-panel-2 transition disabled:opacity-50"
              >
                {testEtikettMutation.isPending ? 'Druckt…' : '🧪 Test-Etikett'}
              </button>
              <button
                onClick={() => { setDruckMeldung(null); etikettenMutation.mutate() }}
                disabled={etikettenMutation.isPending || gewaehlteTische.length === 0}
                className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 transition disabled:opacity-50"
              >
                {etikettenMutation.isPending ? 'Druckt…' : `🖨 ${gewaehlteTische.length} Etikett(en) drucken`}
              </button>
            </div>
          </div>
          {!kasseCfgQuery.data?.gastBasisUrl && (
            <p className="text-[11px] text-amber-600">
              ⚠ Ohne Gast-Bestell-Basis-URL (Einstellungen → Kassen & Drucker → Details der Kasse) drucken die Etiketten OHNE QR-Code.
            </p>
          )}
          {druckMeldung && (
            <p className={`text-sm font-medium ${druckMeldung.ok ? 'text-green-600' : 'text-red-600'}`}>
              {druckMeldung.ok ? '✓ ' : ''}{druckMeldung.text}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Systeminfo-Sektion
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// DB-Backup
// ---------------------------------------------------------------------------

/**
 * Die Sicherung ist ein Dump der GANZEN Datenbank (alle Mandanten) — nur für den Betreiber sichtbar und
 * serverseitig auch nur für ihn erlaubt.
 */
function DbBackupSektion() {
  return useIstBetreiber() ? <DbBackupInhalt /> : null
}

function DbBackupInhalt() {
  const qc = useQueryClient()
  const [fehler, setFehler] = useState<string | null>(null)
  const [erfolg, setErfolg] = useState(false)

  const listeQuery = useQuery({
    queryKey: ['db-sicherungen'],
    queryFn:  dbBackupApi.liste,
    staleTime: 30_000,
  })

  const erstellenMutation = useMutation({
    mutationFn: dbBackupApi.erstellen,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['db-sicherungen'] })
      setErfolg(true)
      setTimeout(() => setErfolg(false), 4000)
    },
    onError: (err) => setFehler(err instanceof Error ? err.message : 'Backup fehlgeschlagen'),
  })

  function formatGroesse(bytes: number): string {
    if (bytes < 1024)       return `${bytes} B`
    if (bytes < 1024 ** 2)  return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  }

  function formatZeit(iso: string): string {
    const d = new Date(iso)
    return d.toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' })
  }

  const liste: DbSicherungRow[] = listeQuery.data ?? []
  const letzter = liste[0]

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-lg font-semibold text-ink">Datenbank-Backups</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            Täglicher PostgreSQL-Dump um 3:00 Uhr · letzten 30 Backups werden aufbewahrt
          </p>
        </div>
        <Button
          onClick={() => { setFehler(null); erstellenMutation.mutate() }}
          disabled={erstellenMutation.isPending}
          variant="secondary"
        >
          {erstellenMutation.isPending ? 'Erstelle Backup…' : '+ Backup jetzt erstellen'}
        </Button>
      </div>

      {fehler && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2">{fehler}</p>
      )}
      {erfolg && (
        <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2">
          ✓ Backup erfolgreich erstellt
        </p>
      )}

      <AusserHausHinweis />

      {/* Letztes Backup-Info */}
      {letzter && (
        <div className={`rounded-lg border px-4 py-3 flex items-center gap-3 ${letzter.erfolgreich ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50'}`}>
          <span className={`text-xl ${letzter.erfolgreich ? 'text-green-600' : 'text-red-500'}`}>
            {letzter.erfolgreich ? '✓' : '✗'}
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-ink">
              Letztes Backup: {formatZeit(letzter.erstelltAm)}
            </p>
            <p className="text-xs text-ink-muted">
              {letzter.dateiname} · {formatGroesse(letzter.dateigroesse)} · {letzter.automatisch ? 'automatisch' : 'manuell'}
            </p>
            {letzter.fehler && <p className="text-xs text-red-600 mt-0.5">{letzter.fehler}</p>}
          </div>
          <Button
            variant="secondary"
            onClick={() => void dbBackupApi.download(letzter.id, letzter.dateiname)}
          >
            ↓ Download
          </Button>
        </div>
      )}

      {/* Verlauf */}
      {liste.length > 1 && (
        <details className="group">
          <summary className="text-sm text-brand-600 cursor-pointer hover:text-brand-700 list-none flex items-center gap-1">
            <span className="group-open:rotate-90 transition-transform inline-block">›</span>
            Verlauf ({liste.length} Backups)
          </summary>
          <div className="mt-3 rounded-lg border border-line overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-panel-2 text-left text-ink-muted border-b border-line">
                <tr>
                  <th className="px-3 py-2 font-medium">Datum</th>
                  <th className="px-3 py-2 font-medium">Größe</th>
                  <th className="px-3 py-2 font-medium">Typ</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {liste.map(s => (
                  <tr key={s.id} className="hover:bg-panel-2">
                    <td className="px-3 py-2 font-mono text-ink">{formatZeit(s.erstelltAm)}</td>
                    <td className="px-3 py-2 text-ink-muted">{formatGroesse(s.dateigroesse)}</td>
                    <td className="px-3 py-2 text-ink-muted">{s.automatisch ? 'auto' : 'manuell'}</td>
                    <td className="px-3 py-2">
                      {s.erfolgreich
                        ? <span className="text-green-600 font-medium">OK</span>
                        : <span className="text-red-500 font-medium" title={s.fehler ?? ''}>Fehler</span>
                      }
                    </td>
                    <td className="px-3 py-2 text-right">
                      {s.erfolgreich && (
                        <button
                          type="button"
                          onClick={() => void dbBackupApi.download(s.id, s.dateiname)}
                          className="text-brand-600 hover:text-brand-700 hover:underline"
                        >
                          Download
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {listeQuery.isLoading && (
        <p className="text-sm text-ink-subtle">Wird geladen…</p>
      )}
      {!listeQuery.isLoading && liste.length === 0 && (
        <p className="text-sm text-ink-subtle">Noch keine Backups vorhanden. Täglich um 3:00 Uhr wird automatisch eines erstellt.</p>
      )}
    </section>
  )
}

/** Stand der verschlüsselten Sicherung außer Haus — die Backups oben liegen auf DIESEM Gerät und gehen mit ihm verloren. */
function AusserHausHinweis() {
  const { data } = useQuery({ queryKey: ['monitoring', 'system'], queryFn: monitoringApi.system, staleTime: 30_000 })
  const a = data?.ausserHaus
  if (!a) return null

  const zeit = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }) : '')
  const ok = a.zustand === 'ok' && a.schluesselDabei && !a.pruefungFehlgeschlagen
  const titel =
    a.zustand === 'aus'      ? 'Keine Sicherung außer Haus eingerichtet' :
    a.zustand === 'fehlt'    ? 'Sicherung außer Haus hat noch nie geklappt' :
    a.zustand === 'veraltet' ? `Sicherung außer Haus veraltet — zuletzt ${zeit(a.letzteSicherung)}` :
                               `Sicherung außer Haus: ${zeit(a.letzteSicherung)}`
  const text =
    a.zustand === 'aus'      ? 'Die Backups liegen nur auf diesem Gerät. Geht es kaputt, sind sie mit weg.' :
    a.zustand === 'fehlt'    ? 'Internet und Zugangsdaten zum Speicherplatz prüfen.' :
    !a.schluesselDabei       ? 'Achtung: Die Schlüssel der Kassa sind nicht dabei — die Datei .env getrennt aufbewahren.' :
    a.pruefungFehlgeschlagen ? 'Achtung: Die letzte Prüfung des Speicherplatzes ist fehlgeschlagen.' :
                               `Verschlüsselt, mit den Schlüsseln der Kassa${a.letztePruefung ? ` · zuletzt geprüft ${zeit(a.letztePruefung)}` : ''}`

  return (
    <div data-testid="ausser-haus" className={`rounded-lg border px-4 py-3 ${ok ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`}>
      <p className="text-sm font-medium text-ink">{titel}</p>
      <p className="text-xs text-ink-muted">{text}</p>
    </div>
  )
}

function MandantUebergabeSektion() {
  const auth = getAuth()!
  if (auth.user.rolle !== 'admin') return null

  const [expPw, setExpPw]       = useState('')
  const [expPw2, setExpPw2]     = useState('')
  const qc = useQueryClient()
  const [sperren, setSperren] = useState(true)
  const statusQuery = useQuery({ queryKey: ['mandant-uebergabe-status'], queryFn: mandantUebergabeApi.status })
  const aufheben = useMutation({
    mutationFn: mandantUebergabeApi.sperreAufheben,
    onSuccess:  () => { void qc.invalidateQueries({ queryKey: ['mandant-uebergabe-status'] }) },
  })
  const [expFehler, setExpFehler] = useState<string | null>(null)
  const [expOk, setExpOk]       = useState<string | null>(null)
  const [datei, setDatei]       = useState<File | null>(null)
  const [impPw, setImpPw]       = useState('')
  const [impFehler, setImpFehler] = useState<string | null>(null)
  const [impOk, setImpOk]       = useState<{ name: string; zeilen: number } | null>(null)

  const exportMut = useMutation({
    mutationFn: () => mandantUebergabeApi.exportieren(expPw, sperren),
    onSuccess:  (name) => { void qc.invalidateQueries({ queryKey: ['mandant-uebergabe-status'] }); setExpFehler(null); setExpOk(name); setExpPw(''); setExpPw2('') },
    onError:    (e) => { setExpOk(null); setExpFehler(e instanceof Error ? e.message : String(e)) },
  })
  const importMut = useMutation({
    mutationFn: () => mandantUebergabeApi.importieren(datei!, impPw),
    onSuccess:  (r) => { setImpFehler(null); setImpOk({ name: r.name, zeilen: r.zeilen }); setImpPw(''); setDatei(null) },
    onError:    (e) => { setImpOk(null); setImpFehler(e instanceof Error ? e.message : String(e)) },
  })

  const expBereit = expPw.length >= 10 && expPw === expPw2
  const istBetreiber = useIstBetreiber()

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Mandant übertragen</h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Diese Kassa (Mandant mit Artikeln, Layout, Benutzern, Belegen und Signaturschlüsseln) als verschlüsselte Datei
          mitnehmen und in einer anderen Kassa als <strong>zusätzlichen</strong> Mandanten einspielen. Vorhandene Daten dort bleiben unverändert.
          Danach nur noch dort arbeiten — an zwei Orten gleichzeitig entstehen doppelte Belegnummern.
        </p>
      </div>

      {statusQuery.data?.gesperrt && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 space-y-2" data-testid="uebergabe-gesperrt">
          <p><strong>Dieser Mandant ist für Belege gesperrt</strong> — er wurde auf eine andere Kassa übertragen. Hier kann nicht mehr kassiert werden, damit die Signaturkette nicht an zwei Orten weiterläuft.</p>
          <Button variant="secondary" disabled={aufheben.isPending} data-testid="uebergabe-sperre-aufheben" onClick={() => { if (window.confirm('Sperre wirklich aufheben? Läuft der Mandant gleichzeitig in der anderen Kassa weiter, entstehen doppelte Belegnummern und eine gegabelte Signaturkette.')) aufheben.mutate() }}>
            Sperre aufheben
          </Button>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink">Exportieren</h3>
          <Field label="Übergabe-Passwort (mind. 10 Zeichen)">
            <Input type="password" autoComplete="new-password" value={expPw} onChange={(e) => setExpPw(e.target.value)} data-testid="uebergabe-export-pw" />
          </Field>
          <Field label="Passwort wiederholen">
            <Input type="password" autoComplete="new-password" value={expPw2} onChange={(e) => setExpPw2(e.target.value)} data-testid="uebergabe-export-pw2" />
          </Field>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" checked={sperren} onChange={(e) => setSperren(e.target.checked)} className="mt-1" data-testid="uebergabe-sperren" />
            <span>Diese Kassa danach für Belege sperren (empfohlen) — verhindert doppelte Belegnummern und eine gegabelte Signaturkette.</span>
          </label>
          <Button variant="secondary" disabled={!expBereit || exportMut.isPending} onClick={() => { setExpFehler(null); setExpOk(null); exportMut.mutate() }} data-testid="uebergabe-export">
            {exportMut.isPending ? 'Erstelle Datei…' : 'Datei herunterladen'}
          </Button>
          <p className="text-xs text-ink-muted">Das Passwort steht nicht in der Datei — ohne es ist sie wertlos. Gut aufbewahren, aber nicht neben der Datei.</p>
          {expFehler && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2">{expFehler}</p>}
          {expOk && <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2" data-testid="uebergabe-export-ok">✓ Heruntergeladen: {expOk}{sperren ? ' — diese Kassa ist jetzt für Belege gesperrt.' : ''}</p>}
        </div>

        {!istBetreiber ? (
          <div className="space-y-2" data-testid="uebergabe-import-nur-betreiber">
            <h3 className="text-sm font-semibold text-ink">Einspielen</h3>
            <p className="text-sm text-ink-muted">Einen Mandanten einspielen darf nur der Betreiber dieser Kassa.</p>
          </div>
        ) : (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink">Einspielen</h3>
          <Field label="Übergabedatei (.kuep)">
            <input
              type="file" accept=".kuep" data-testid="uebergabe-import-datei"
              onChange={(e) => { setDatei(e.target.files?.[0] ?? null); setImpOk(null); setImpFehler(null) }}
              className="block w-full text-sm text-ink"
            />
          </Field>
          <Field label="Übergabe-Passwort">
            <Input type="password" autoComplete="off" value={impPw} onChange={(e) => setImpPw(e.target.value)} data-testid="uebergabe-import-pw" />
          </Field>
          <Button variant="secondary" disabled={!datei || impPw.length === 0 || importMut.isPending} onClick={() => { setImpFehler(null); setImpOk(null); importMut.mutate() }} data-testid="uebergabe-import">
            {importMut.isPending ? 'Spiele ein…' : 'Als zusätzlichen Mandanten einspielen'}
          </Button>
          {impFehler && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2" data-testid="uebergabe-import-fehler">{impFehler}</p>}
          {impOk && (
            <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2" data-testid="uebergabe-import-ok">
              ✓ Mandant „{impOk.name}“ eingespielt ({impOk.zeilen} Datensätze). Jetzt mit dem Login dieses Mandanten anmelden —
              er erscheint danach im Mandanten-Umschalter der Kopfleiste.
            </p>
          )}
        </div>
        )}
      </div>
    </section>
  )
}

/**
 * Weiteren Mandanten anlegen — nur der Betreiber (serverseitig geprüft: POST /api/setup verlangt seine
 * Anmeldung). Das Formular ist die Einrichtungsseite; hier steht nur der Weg dorthin.
 */
function MandantAnlegenSektion() {
  const navigate = useNavigate()
  if (!useIstBetreiber()) return null
  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-3" data-testid="mandant-anlegen">
      <div>
        <h2 className="text-lg font-semibold text-ink">Weiteren Mandanten anlegen</h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Ein weiterer Betrieb auf dieser Kassa: eigener Mandant mit eigener Kasse, eigenem Administrator und
          eigenem RKSV-Startbeleg. Das darf nur der Betreiber — die Einrichtungsseite ist für alle anderen gesperrt.
        </p>
      </div>
      <Button variant="secondary" onClick={() => navigate('/setup')} data-testid="mandant-anlegen-oeffnen">
        Einrichtungsseite öffnen →
      </Button>
    </section>
  )
}

/**
 * Verbindung dieser Kassa zum Serviceportal — nur der Betreiber sieht sie. Eingerichtet wird sie in der .env der Box
 * (PORTAL_URL, PORTAL_TOKEN); hier steht nur der Stand.
 */
function PortalSektion() {
  const istBetreiber = useIstBetreiber()
  const { data, isLoading } = useQuery({
    queryKey: ['system-portal'],
    queryFn:  systemApi.portal,
    enabled:  istBetreiber,
    refetchInterval: 30_000,
  })
  if (!istBetreiber) return null

  const zeit = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-AT') : '—')
  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-3" data-testid="portal-status">
      <div>
        <h2 className="text-lg font-semibold text-ink">Serviceportal</h2>
        <p className="mt-0.5 text-sm text-ink-muted">
          Die Kassa meldet ihren technischen Zustand (Erreichbarkeit, Version, Sicherungen, Geräte, Serverfehler) an das
          Serviceportal — keine Umsätze, Belege oder Personendaten.
        </p>
      </div>
      {isLoading || !data ? (
        <p className="text-sm text-ink-muted">Wird geladen…</p>
      ) : !data.aktiv ? (
        <p className="text-sm text-ink-muted">
          Nicht eingerichtet. Zum Einschalten PORTAL_URL und PORTAL_TOKEN in der .env der Box setzen (Token vergibt das Portal).
        </p>
      ) : (
        <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
          <dt className="text-ink-muted">Portal</dt>       <dd className="text-ink">{data.host}</dd>
          <dt className="text-ink-muted">Takt</dt>         <dd className="text-ink">alle {data.intervallSekunden} Sekunden</dd>
          <dt className="text-ink-muted">Letzter Kontakt</dt>
          <dd className={data.fehlerInFolge > 0 ? 'text-red-700' : 'text-ink'}>
            {zeit(data.letzterErfolg)}{data.fehlerInFolge > 0 ? ` — seitdem ${data.fehlerInFolge} Fehlschläge` : ''}
          </dd>
          {data.letzterFehler && (<><dt className="text-ink-muted">Letzter Fehler</dt><dd className="text-red-700">{data.letzterFehler}</dd></>)}
        </dl>
      )}
    </section>
  )
}

function AktualisierungSektion() {
  // Update starten darf jeder Admin (nicht nur der Betreiber) — der Server prüft dasselbe
  const istAdmin = getAuth()?.user.rolle === 'admin'
  const qc      = useQueryClient()
  const [angefordert, setAngefordert] = useState(false)
  const [schnell, setSchnell]         = useState(false)
  const [bestaetigen, setBestaetigen] = useState(false)
  const [erzwingen, setErzwingen]     = useState(false)
  const [fehler, setFehler]           = useState<string | null>(null)

  const statusQ = useQuery({
    queryKey:        ['system-status'],
    queryFn:         () => systemApi.status(),
    refetchInterval: schnell ? 3000 : 60_000,
    retry:           false,
  })

  // Manuelle Prüfung umgeht Server-Cache (10 Min) UND GitHub-CDN — wer den
  // Knopf drückt, will JETZT wissen, ob es ein Update gibt (Eventbetrieb).
  const pruefeFrisch = useMutation({
    mutationFn: () => systemApi.status(true),
    onSuccess:  (data) => { setFehler(null); qc.setQueryData(['system-status'], data) },
    onError:    (e) => setFehler(e instanceof Error ? e.message : String(e)),
  })
  const s        = statusQ.data
  const upStatus = s?.update?.status
  // Während des Updates startet das Backend neu → der Poll schlägt zeitweise fehl.
  const startetNeu = angefordert && statusQ.isError
  const laeuft     = angefordert || upStatus === 'laeuft'
  // „Update abgeschlossen — Jetzt neu laden" nur, solange die Ansicht den
  // neuen Stand noch NICHT übernommen hat. status.json behält den letzten
  // Lauf für immer — ohne diesen Vergleich stand die Box dauerhaft da und ihr
  // Reload-Knopf „tat nichts" (Test-PC-Befund: das las sich wie ein Defekt).
  const fertig     = upStatus === 'fertig' && !!s && s.installiert !== __APP_VERSION__

  useEffect(() => { setSchnell(angefordert || upStatus === 'laeuft') }, [angefordert, upStatus])
  useEffect(() => { if (upStatus === 'fertig' || upStatus === 'fehler') setAngefordert(false) }, [upStatus])

  const start = useMutation({
    mutationFn: systemApi.ausloesen,
    onSuccess:  () => { setAngefordert(true); setBestaetigen(false); setErzwingen(false); setFehler(null); void qc.invalidateQueries({ queryKey: ['system-status'] }) },
    onError:    (e) => { setFehler(e instanceof Error ? e.message : String(e)); setBestaetigen(false); setErzwingen(false) },
  })

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ink">Aktualisierung</h2>
          <p className="mt-0.5 text-sm text-ink-muted">Kassa direkt auf die neueste Version bringen.</p>
        </div>
        <button
          type="button"
          onClick={() => { setFehler(null); pruefeFrisch.mutate() }}
          disabled={pruefeFrisch.isPending || laeuft}
          className="text-xs text-brand-600 hover:text-brand-700 disabled:text-ink-subtle"
        >
          {pruefeFrisch.isPending ? 'Prüfe…' : '↻ Nach Updates suchen'}
        </button>
      </div>

      {/* Versionszeile */}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <div>
          <dt className="text-ink-muted">Installiert</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">v{s?.installiert ?? __APP_VERSION__}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Neueste</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">
            {s?.neueste ? `v${s.neueste}` : <span className="text-ink-subtle">unbekannt</span>}
          </dd>
        </div>
      </dl>

      {/* Statuszeile / Aktion */}
      {laeuft || startetNeu ? (
        <div className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-800">
          <div className="flex items-center gap-2 font-medium">
            <span className="h-2 w-2 animate-pulse rounded-full bg-brand-500" />
            Update läuft…
          </div>
          <p className="mt-1 text-brand-700">
            {startetNeu
              ? 'Die Kassa startet gerade neu — einen Moment, die Verbindung kommt gleich zurück.'
              : (s?.update?.schritt || 'Wird vorbereitet…')}
          </p>
          <p className="mt-2 text-xs text-brand-600">Bitte das Fenster offen lassen und jetzt nicht kassieren.</p>
        </div>
      ) : fertig ? (
        <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          <p className="font-medium">✓ Update abgeschlossen{s?.update?.version ? ` — v${s.update.version}` : ''}.</p>
          <p className="mt-1 text-green-700">Zum Übernehmen die Kassa neu laden.</p>
          <div className="mt-3">
            <Button variant="primary" onClick={() => window.location.reload()}>Jetzt neu laden</Button>
          </div>
        </div>
      ) : s && !s.updaterVerfuegbar ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="font-medium">Update-Dienst nicht aktiv.</p>
          <p className="mt-1 text-amber-700">
            Der Ein-Klick-Update-Dienst fehlt in dieser Installation. Einmal <strong>Kassa-Setup</strong> erneut
            ausführen (fügt ihn hinzu) — danach klappt „Jetzt aktualisieren" per Klick.
          </p>
        </div>
      ) : s?.updateVerfuegbar ? (
        <div className="rounded-lg border border-brand-200 bg-brand-50 p-4">
          <p className="text-sm font-medium text-brand-800">Update verfügbar: v{s.neueste}</p>
          {istAdmin ? (
            bestaetigen ? (
              <div className="mt-3 space-y-2">
                <p className="text-xs text-brand-700">
                  Die Kassa lädt den neuen Stand und baut die Dienste neu — dabei ist sie <strong>rund 1 Minute
                  offline</strong>. Nur starten, wenn gerade nicht kassiert wird. Fortfahren?
                </p>
                <div className="flex gap-2">
                  <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
                    Ja, jetzt aktualisieren
                  </Button>
                  <Button variant="secondary" onClick={() => setBestaetigen(false)}>Abbrechen</Button>
                </div>
              </div>
            ) : (
              <div className="mt-3">
                <Button variant="primary" onClick={() => { setFehler(null); setBestaetigen(true) }}>Jetzt aktualisieren</Button>
              </div>
            )
          ) : (
            <p className="mt-1 text-xs text-brand-600">Ein Update kann nur ein Admin starten.</p>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-panel-2 p-4 text-sm text-ink-muted space-y-3">
          <p>{s ? 'Die Kassa ist auf dem neuesten Stand.' : 'Status wird geladen…'}</p>
          {/* Notfall: Update auch OHNE angezeigte neuere Version anstoßen — der
              Updater holt immer das neueste GEPRÜFTE Release (signiert) von GitHub;
              nur die Anzeige kann (Cache) nachhinken. Für dringende Umstellungen im Event. */}
          {s && istAdmin && s.updaterVerfuegbar && (
            erzwingen ? (
              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-xs text-ink-muted">
                  Holt das neueste geprüfte (signierte) Release von GitHub und baut die Dienste neu — auch wenn oben
                  keine neuere Version steht. Die Kassa ist dabei <strong>rund 1 Minute offline</strong>.
                  Nur starten, wenn gerade nicht kassiert wird. Fortfahren?
                </p>
                <div className="flex gap-2">
                  <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
                    Ja, Update erzwingen
                  </Button>
                  <Button variant="secondary" onClick={() => setErzwingen(false)}>Abbrechen</Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => { setFehler(null); setErzwingen(true) }}
                className="text-xs text-ink-subtle underline hover:text-brand-700"
              >
                Update erzwingen (Notfall — auch ohne angezeigte neue Version)
              </button>
            )
          )}
        </div>
      )}

      {s?.update?.status === 'fehler' && s.update.fehler && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          Letztes Update fehlgeschlagen: {s.update.schritt || s.update.fehler}
        </div>
      )}
      {fehler && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{fehler}</div>
      )}
    </section>
  )
}

function SystemInfoSektion() {
  const istBetreiber = useIstBetreiber()

  const health = useQuery({
    queryKey: ['health'],
    queryFn:  healthApi.get,
    refetchInterval: 60_000,
    retry: false,
  })

  const monitoring = useQuery({
    queryKey: ['monitoring'],
    queryFn:  monitoringApi.system,
    refetchInterval: 10_000,
    retry: false,
    enabled: istBetreiber,
  })

  const dbOk     = health.data?.checks.db === 'ok'
  const statusOk = health.data?.status === 'ok'

  function formatUptime(sek: number) {
    if (sek < 60)   return `${sek}s`
    if (sek < 3600) return `${Math.floor(sek / 60)}min`
    const h = Math.floor(sek / 3600)
    const m = Math.floor((sek % 3600) / 60)
    return `${h}h ${m}min`
  }

  const m: MonitoringStatus | undefined = monitoring.data

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      {/* Kopfzeile */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-ink">Systeminfo</h2>
        <div className="flex items-center gap-3">
          {health.data && (
            <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${
              statusOk ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'
            }`}>
              <span className={`h-1.5 w-1.5 rounded-full ${statusOk ? 'bg-green-500' : 'bg-amber-500'}`} />
              {statusOk ? 'System ok' : 'eingeschränkt'}
            </span>
          )}
          <button
            type="button"
            onClick={() => { void health.refetch(); void monitoring.refetch() }}
            disabled={health.isFetching || monitoring.isFetching}
            className="text-xs text-brand-600 hover:text-brand-700 disabled:text-ink-subtle"
          >
            {(health.isFetching || monitoring.isFetching) ? 'Prüfe…' : '↻ Aktualisieren'}
          </button>
        </div>
      </div>

      {/* Basis-Infos */}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 text-sm">
        <div>
          <dt className="text-ink-muted">Frontend</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">v{__APP_VERSION__}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Backend</dt>
          <dd className="mt-0.5 font-mono font-medium text-ink">
            {health.isLoading ? <span className="text-ink-subtle">…</span>
              : health.data   ? `v${health.data.version}`
              : <span className="text-red-500">nicht erreichbar</span>}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Datenbank</dt>
          <dd className="mt-0.5 flex items-center gap-1.5">
            {health.isLoading ? <span className="text-ink-subtle text-sm">…</span> : (
              <>
                <span className={`h-2 w-2 rounded-full ${dbOk ? 'bg-green-500' : 'bg-red-500'}`} />
                <span className={`font-medium ${dbOk ? 'text-green-700' : 'text-red-600'}`}>
                  {dbOk ? 'verbunden' : 'getrennt'}
                </span>
                {m?.db.latenzMs != null && (
                  <span className="text-ink-subtle">{m.db.latenzMs} ms</span>
                )}
              </>
            )}
          </dd>
        </div>
        {health.data && (
          <div>
            <dt className="text-ink-muted">Laufzeit</dt>
            <dd className="mt-0.5 font-medium text-ink">{formatUptime(health.data.uptimeSek)}</dd>
          </div>
        )}
        {m && (
          <div>
            <dt className="text-ink-muted">Node.js</dt>
            <dd className="mt-0.5 font-mono text-ink">{m.nodeVersion}</dd>
          </div>
        )}
        {m && (
          <div>
            <dt className="text-ink-muted">Plattform</dt>
            <dd className="mt-0.5 font-mono text-ink">{m.platform}</dd>
          </div>
        )}
      </dl>

      {/* Speicher-Widget (nur Betreiber, nur wenn Daten vorhanden) */}
      {istBetreiber && m && (
        <div className="space-y-3 border-t border-line pt-4">
          <p className="text-xs font-semibold text-ink-muted uppercase tracking-wide">Prozess-Speicher</p>

          {/* Heap-Balken — Auslastung gegen das ECHTE V8-Limit (max-old-space).
              heapTotal ist nur der reservierte Heap und liegt konstruktionsbedingt
              immer knapp über heapUsed (90–98 % dort wären Dauer-Fehlalarm). */}
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-ink-muted">
              <span>Heap-Nutzung</span>
              <span className="font-mono">
                {m.memory.heapUsedMb} MB von {m.memory.heapLimitMb >= 1024
                  ? `${(m.memory.heapLimitMb / 1024).toFixed(1)} GB`
                  : `${m.memory.heapLimitMb} MB`} Limit
                <span className="text-ink-subtle ml-1">
                  ({Math.max(1, Math.round(m.memory.heapUsedMb / m.memory.heapLimitMb * 100))} %
                  {' '}· reserviert {m.memory.heapTotalMb} MB)
                </span>
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-panel-2 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  m.memory.heapUsedMb / m.memory.heapLimitMb > 0.85
                    ? 'bg-red-500'
                    : m.memory.heapUsedMb / m.memory.heapLimitMb > 0.65
                    ? 'bg-amber-400'
                    : 'bg-brand-500'
                }`}
                style={{ width: `${Math.min(100, Math.max(1, m.memory.heapUsedMb / m.memory.heapLimitMb * 100))}%` }}
              />
            </div>
          </div>

          {/* Plattenplatz — Datenbank, DB-Dumps und DEP-Archive teilen sich die
              Platte. Läuft sie voll, bleibt Postgres stehen UND die Sicherung
              kann nicht mehr schreiben; deshalb hier prominent mit Schwellen. */}
          {m.speicher.gesamtGb !== null && m.speicher.freiGb !== null && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-ink-muted">
                <span>Plattenplatz</span>
                <span className="font-mono">
                  {m.speicher.freiGb} GB frei von {m.speicher.gesamtGb} GB
                  <span className="text-ink-subtle ml-1">({m.speicher.freiProzent} %)</span>
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-panel-2 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    m.speicher.zustand === 'kritisch' ? 'bg-red-500'
                    : m.speicher.zustand === 'knapp'  ? 'bg-amber-400'
                    : 'bg-brand-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(1, 100 - (m.speicher.freiProzent ?? 0)))}%` }}
                />
              </div>
              {m.speicher.zustand !== 'ok' && (
                <p className={`text-xs font-semibold ${
                  m.speicher.zustand === 'kritisch' ? 'text-red-600' : 'text-amber-600'
                }`}>
                  {m.speicher.zustand === 'kritisch'
                    ? '⚠ Platte fast voll — Datenbank und Sicherungen können ausfallen. Jetzt Platz schaffen.'
                    : 'Platz wird knapp — Sicherungen und alte Exporte prüfen.'}
                </p>
              )}
            </div>
          )}
          {m.speicher.zustand === 'unbekannt' && (
            <p className="text-xs text-ink-subtle">
              Plattenplatz konnte nicht ermittelt werden ({m.speicher.pfad}).
            </p>
          )}

          {/* System-Speicher */}
          {m.system.totalMemMb > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-ink-muted">
                <span>System-RAM</span>
                <span className="font-mono">
                  {Math.round(m.system.totalMemMb - m.system.freeMemMb)} / {Math.round(m.system.totalMemMb)} MB
                  <span className="text-ink-subtle ml-1">
                    ({Math.round((m.system.totalMemMb - m.system.freeMemMb) / m.system.totalMemMb * 100)} %)
                  </span>
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-panel-2 overflow-hidden">
                <div
                  className="h-full rounded-full bg-indigo-400 transition-all"
                  style={{ width: `${Math.min(100, (m.system.totalMemMb - m.system.freeMemMb) / m.system.totalMemMb * 100)}%` }}
                />
              </div>
            </div>
          )}

          {/* RSS + Load */}
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div className="bg-panel-2 rounded-lg px-3 py-2">
              <p className="text-ink-muted">RSS</p>
              <p className="font-mono font-semibold text-ink mt-0.5">{m.memory.rssMb} MB</p>
            </div>
            <div className="bg-panel-2 rounded-lg px-3 py-2">
              <p className="text-ink-muted">CPU (user)</p>
              <p className="font-mono font-semibold text-ink mt-0.5">{m.cpu.userMs} ms</p>
            </div>
            <div className="bg-panel-2 rounded-lg px-3 py-2">
              <p className="text-ink-muted">Load Ø1min</p>
              <p className="font-mono font-semibold text-ink mt-0.5">{m.system.loadAvg1}</p>
            </div>
          </div>

          <p className="text-xs text-ink-subtle">
            Aktualisiert: {new Date(m.timestamp).toLocaleTimeString('de-AT')} · Auto-Refresh alle 10 s
          </p>
        </div>
      )}

      {/* Für alle außer dem Betreiber: nur Letzter-Check-Zeit */}
      {!istBetreiber && health.data && (
        <p className="text-xs text-ink-subtle">
          Letzter Check: {new Date(health.data.timestamp).toLocaleTimeString('de-AT')}
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// SB-Terminal: Sortiment-Sichtbarkeit (Kategorie-Toggle + Artikel-Override)
// ---------------------------------------------------------------------------

function TerminalSortimentSektion() {
  const auth        = getAuth()!
  const queryClient = useQueryClient()
  const [offen, setOffen] = useState<Set<string>>(new Set())

  const kategorienQuery = useQuery({
    queryKey: ['kategorien'],
    queryFn:  () => kategorieApi.list(true),
  })
  const artikelQuery = useQuery({
    queryKey: ['artikel', auth.mandant.id],
    queryFn:  () => artikelApi.list(auth.mandant.id),
  })

  const kategorieMutation = useMutation({
    mutationFn: ({ id, sichtbar }: { id: string; sichtbar: boolean }) =>
      kategorieApi.update(id, { terminalSichtbar: sichtbar }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['kategorien'] }),
  })
  const artikelMutation = useMutation({
    mutationFn: ({ id, wert }: { id: string; wert: boolean | null }) =>
      artikelApi.update(id, { terminalSichtbar: wert }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['artikel', auth.mandant.id] }),
  })

  const kategorien = kategorienQuery.data ?? []
  const baum       = useMemo(() => baumFlach(kategorien), [kategorien])
  const anzeigeName = useMemo(() => kategorieAnzeigeNamen(kategorien), [kategorien])
  const artikel    = artikelQuery.data ?? []
  const proKategorie = new Map<string | null, Artikel[]>()
  for (const a of artikel) {
    const key = a.kategorieId
    const liste = proKategorie.get(key) ?? []
    liste.push(a)
    proKategorie.set(key, liste)
  }
  const ohneKategorie = proKategorie.get(null) ?? []

  const toggleOffen = (id: string) => setOffen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Terminal-Sortiment</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Welche Warengruppen und Artikel am Bestellterminal angeboten werden.
          Artikel erben die Einstellung ihrer Warengruppe und können einzeln
          übersteuert werden — ganz ohne doppelte Artikelpflege.
        </p>
      </div>

      {(kategorienQuery.isLoading || artikelQuery.isLoading) ? (
        <p className="text-sm text-ink-muted">Lade Sortiment…</p>
      ) : (
        <div className="space-y-2">
          {baum.map(({ kategorie: k, tiefe }) => (
            <TerminalKategorieZeile
              key={k.id}
              kategorie={k}
              tiefe={tiefe}
              anzeigeName={anzeigeName(k.id)}
              pfad={kategoriePfad(kategorien, k.id)}
              artikel={proKategorie.get(k.id) ?? []}
              offen={offen.has(k.id)}
              onToggleOffen={() => toggleOffen(k.id)}
              onKategorieToggle={(sichtbar) => kategorieMutation.mutate({ id: k.id, sichtbar })}
              onArtikelWert={(id, wert) => artikelMutation.mutate({ id, wert })}
              speichert={kategorieMutation.isPending || artikelMutation.isPending}
            />
          ))}

          {ohneKategorie.length > 0 && (
            <div className="rounded-lg border border-line">
              <button
                type="button"
                onClick={() => toggleOffen('__ohne__')}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span className="text-sm font-medium text-ink">Ohne Warengruppe</span>
                <span className="text-xs text-ink-muted">{ohneKategorie.length} Artikel {offen.has('__ohne__') ? '▲' : '▼'}</span>
              </button>
              {offen.has('__ohne__') && (
                <div className="border-t border-line divide-y divide-line">
                  {ohneKategorie.map(a => (
                    <TerminalArtikelZeile
                      key={a.id}
                      artikel={a}
                      kategorieSichtbar={false}
                      ohneKategorie
                      onWert={(wert) => artikelMutation.mutate({ id: a.id, wert })}
                      speichert={artikelMutation.isPending}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function TerminalKategorieZeile({
  kategorie,
  tiefe,
  anzeigeName,
  pfad,
  artikel,
  offen,
  onToggleOffen,
  onKategorieToggle,
  onArtikelWert,
  speichert,
}: {
  kategorie:         Kategorie
  /** Einrückung im Warengruppen-Baum */
  tiefe:             number
  /** Name, bei Namensgleichheit der volle Pfad */
  anzeigeName:       string
  pfad:              string
  artikel:           Artikel[]
  offen:             boolean
  onToggleOffen:     () => void
  onKategorieToggle: (sichtbar: boolean) => void
  onArtikelWert:     (id: string, wert: boolean | null) => void
  speichert:         boolean
}) {
  const sichtbareAnzahl = artikel.filter(a =>
    !a.seriennummernAktiv &&
    (a.terminalSichtbar === true || (a.terminalSichtbar === null && kategorie.terminalSichtbar))
  ).length

  return (
    <div className="rounded-lg border border-line" style={{ marginLeft: `${tiefe * 1.25}rem` }} title={pfad}>
      <div className="flex items-center gap-3 px-4 py-3">
        <button type="button" onClick={onToggleOffen} className="flex flex-1 items-center gap-3 text-left">
          <span className="text-sm font-medium text-ink">{tiefe > 0 && <span aria-hidden className="mr-1 text-ink-subtle">↳</span>}{anzeigeName}</span>
          <span className="text-xs text-ink-muted">
            {sichtbareAnzahl} von {artikel.length} am Terminal {offen ? '▲' : '▼'}
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={kategorie.terminalSichtbar}
          aria-label={`Warengruppe ${anzeigeName} am Terminal`}
          disabled={speichert}
          onClick={() => onKategorieToggle(!kategorie.terminalSichtbar)}
          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus:outline-none ${
            kategorie.terminalSichtbar ? 'bg-brand-600' : 'bg-panel-2'
          }`}
        >
          <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-panel shadow transition-transform ${
            kategorie.terminalSichtbar ? 'translate-x-5' : 'translate-x-0'
          }`} />
        </button>
      </div>
      {offen && (
        <div className="border-t border-line divide-y divide-line">
          {artikel.length === 0 ? (
            <p className="px-4 py-3 text-xs text-ink-muted">Keine Artikel in dieser Warengruppe.</p>
          ) : artikel.map(a => (
            <TerminalArtikelZeile
              key={a.id}
              artikel={a}
              kategorieSichtbar={kategorie.terminalSichtbar}
              onWert={(wert) => onArtikelWert(a.id, wert)}
              speichert={speichert}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function TerminalArtikelZeile({
  artikel: a,
  kategorieSichtbar,
  ohneKategorie = false,
  onWert,
  speichert,
}: {
  artikel:           Artikel
  kategorieSichtbar: boolean
  ohneKategorie?:    boolean
  onWert:            (wert: boolean | null) => void
  speichert:         boolean
}) {
  const effektivSichtbar = !a.seriennummernAktiv && (
    a.terminalSichtbar === true || (a.terminalSichtbar === null && kategorieSichtbar)
  )

  const optionen: { wert: boolean | null; label: string }[] = ohneKategorie
    ? [{ wert: true, label: 'An' }, { wert: null, label: 'Aus' }]
    : [{ wert: null, label: 'Erbt' }, { wert: true, label: 'An' }, { wert: false, label: 'Aus' }]

  return (
    <div className="flex items-center gap-3 px-4 py-2">
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${effektivSichtbar ? 'bg-green-500' : 'bg-line-strong'}`}
        title={effektivSichtbar ? 'Am Terminal sichtbar' : 'Am Terminal nicht sichtbar'}
      />
      <span className="flex-1 text-sm text-ink">
        {a.bezeichnung}
        {a.seriennummernAktiv && (
          <span className="ml-2 text-xs text-amber-700">Seriennummern — am Terminal nicht verfügbar</span>
        )}
      </span>
      {!a.seriennummernAktiv && (
        <div className="flex rounded-md border border-line-strong overflow-hidden">
          {optionen.map(o => (
            <button
              key={String(o.wert)}
              type="button"
              disabled={speichert}
              onClick={() => onWert(o.wert)}
              className={`px-2.5 py-1 text-xs font-medium transition ${
                a.terminalSichtbar === o.wert
                  ? 'bg-brand-600 text-white'
                  : 'bg-panel text-ink-muted hover:text-ink'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Geräte verbinden: QR-Codes für Handys & Displays
// ---------------------------------------------------------------------------

/**
 * Ein QR-Scan statt IP-Tipperei: Für jedes Geräte-Frontend ein QR-Code mit der
 * fertigen URL plus die Home-Bildschirm-Anleitung. Auf dem Handy/Display läuft
 * NICHTS außer dem Browser — der Server bedient beliebig viele Geräte über
 * dieselbe Adresse, unterschieden wird per Login.
 */
function GeraeteSektion() {
  const identity = getKasseIdentity()!

  // Kassa unter einer Domain im Internet (https://kasse.<domain>): die Adressen stehen fest, WLAN und LAN-IP zählen nicht
  const imInternet = domainAusHost(window.location.protocol, window.location.hostname) !== null
  const freigabe   = useGeraeteFreigabe()

  // localhost taugt nicht für QR-Codes (das Handy würde sich selbst aufrufen).
  // Die Kette der besten Quellen liefert useServerHost — im Docker-Betrieb kann
  // das Backend die LAN-IP NICHT selbst ermitteln, dann muss sie einmal von
  // Hand eingetragen werden und wird auf diesem Gerät gemerkt.
  const erkannt = useServerHost()

  // HTTPS im LAN (Dienst „lan-https"): aktiv, und für welche IP gilt das Zertifikat?
  // Kennt der Dienst die LAN-IP, taugt sie auch als Server-Adresse (letzte Rückfallquelle).
  const lanQ = useQuery({
    queryKey:  ['lan-https'],
    queryFn:   () => ladeLanHttpsInfo(),
    staleTime: 60_000,
    retry:     false,
  })
  const [nurHttp, setNurHttp] = useState(false)

  const [host, setHost] = useState(window.location.hostname)
  const lanIp = lanQ.data?.ip
  useEffect(() => {
    if (host !== 'localhost' && host !== '127.0.0.1') return
    if (erkannt.host) setHost(erkannt.host)
    else if (erkannt.fertig && lanIp) setHost(lanIp)
  }, [erkannt.host, erkannt.fertig, lanIp, host])
  const hostUnbekannt = (host === 'localhost' || host === '127.0.0.1') && erkannt.fertig && !lanQ.isPending && !lanIp

  // KDS-Bildschirme haben keinen Login → der QR trägt einen langlebigen
  // Geräte-Token (nur für /api/kds gültig). Ohne ihn zeigt das KDS eine
  // Scan-Anleitung statt des früheren „JWT-Token einfügen"-Felds.
  const kdsTokenQ = useQuery({
    queryKey:  ['kds-geraete-token'],
    queryFn:   kdsGeraetApi.token,
    staleTime: Infinity,
    retry:     false,
    // Mit Gerätefreigabe gibt es keinen Zugang im QR-Code — der Bildschirm fragt nach dem Einrichtungs-Code
    enabled:   freigabe.isError || freigabe.data?.aktiv === false,
  })

  // Label | App (Ports: lib/geraeteAdressen — Docker bzw. Dev-Server je nach Bundle,
  // nie nach dem Host) | URL-Parameter | Hinweis
  //
  // Die Parameter sind Teil der Einrichtung: die Kellner-App braucht die
  // mandantId für die Kassen-Auswahl beim ersten PIN-Login (ohne sie nimmt das
  // Nummernfeld kommentarlos nichts an — Test-PC-Befund), Kundendisplay/
  // SB-Terminal/Abholmonitor brauchen die Kassen-Bindung.
  const APPS: { label: string; app: GeraeteApp; params?: string | undefined; hinweis: string; modul?: 'sbTerminal' }[] = [
    { label: 'Kellner-App',   app: 'kellner', params: `?mandantId=${identity.mandantId}`, hinweis: 'Handy des Kellners — PIN-Login' },
    { label: 'KDS Küche/Schank', app: 'kds', params: kdsTokenQ.data ? `?token=${kdsTokenQ.data.token}` : undefined, hinweis: 'Küchen-/Schank-Bildschirm (Station in der App wählen)' },
    { label: 'Kundendisplay', app: 'kundendisplay', params: `?kasseId=${identity.kasseId}&mandantId=${identity.mandantId}`, hinweis: 'Display Richtung Gast (diese Kasse)' },
    { label: 'Gast-Bestellung', app: 'gast', hinweis: 'QR am Tisch (siehe Tischnummern-Druck)' },
    { label: 'SB-Terminal',   app: 'terminal', params: `?kasseId=${identity.kasseId}`, hinweis: 'Selbstbedienungs-Kiosk (diese Kasse)', modul: 'sbTerminal' },
    { label: 'Abholmonitor',  app: 'abholmonitor', params: `?kasseId=${identity.kasseId}`, hinweis: 'Wandbildschirm Abholung (diese Kasse)', modul: 'sbTerminal' },
  ]
  // Mit Gerätefreigabe (Zentralserver, ops/zentral) sind die Apps für Gäste am Eingang gesperrt
  const gastApps: GeraeteApp[] = ['kundendisplay', 'gast', 'terminal', 'abholmonitor']
  const sichtbar = APPS.filter(a => (!a.modul || hasModul(a.modul)) && !(freigabe.data?.aktiv && gastApps.includes(a.app)))
  // HTTPS im LAN aktiv → gesicherte Adressen (mit der IP des Zertifikats) für die Apps,
  // die einen gesicherten Eingang haben; abschaltbar für Geräte ohne Einrichtung.
  const lanSicher = !nurHttp && lanQ.data ? lanQ.data : null
  const urlFuer  = (a: (typeof APPS)[number]) => {
    const sicher = lanSicher ? geraeteBasisSicher(a.app, lanSicher.ip) : null
    return `${sicher ?? geraeteBasis(a.app, window.location.protocol, host)}/${a.params ?? ''}`
  }

  const [kopiert, setKopiert] = useState<string | null>(null)
  const kopieren = (url: string) => {
    void navigator.clipboard.writeText(url)
    setKopiert(url)
    setTimeout(() => setKopiert(k => (k === url ? null : k)), 1500)
  }

  // PC-Pairing: am PC lässt sich kein QR scannen und niemand tippt einen JWT
  // ab — der 6-stellige Code wird stattdessen direkt am KDS-Gerät eingegeben.
  const codeMut = useMutation({ mutationFn: kdsGeraetApi.einrichtungscode })

  return (
    <>
      <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
        <div>
          <h2 className="text-lg font-semibold text-ink">Geräte verbinden</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Auf Handys und Displays wird nichts installiert — jedes Gerät öffnet einfach
            seine Adresse im Browser{imInternet ? '' : ' (gleiches WLAN)'}. QR-Code mit der Handy-Kamera
            scannen, Seite öffnen, fertig. Alle Geräte einer App nutzen dieselbe
            Adresse; unterschieden wird über den Login.
          </p>
        </div>

        {!imInternet && <div className="max-w-xs">
          <Field label="Server-Adresse (für die QR-Codes)">
            <Input
              value={host}
              onChange={e => {
                const v = e.target.value.trim()
                setHost(v)
                // Sofort merken (nicht erst bei Fokusverlust) — auf Kiosk-Geräten
                // ist der Fokuswechsel unzuverlässig. localhost wird nie gemerkt.
                merkeServerHost(v)
              }}
            />
          </Field>
          {hostUnbekannt && (
            <p className="mt-1 text-xs text-amber-600">
              Die LAN-Adresse konnte nicht automatisch ermittelt werden (im Docker-Betrieb
              prinzipiell nicht möglich). Am Kassen-Rechner <code>ipconfig</code> ausführen
              (Mac: <code>ipconfig getifaddr en0</code>) und die IPv4-Adresse hier eintragen —
              sie wird auf diesem Gerät gemerkt.
            </p>
          )}
        </div>}

        {!imInternet && <LanHttpsKarte
          info={lanQ.data}
          geprueft={!lanQ.isPending}
          host={host}
          nurHttp={nurHttp}
          setNurHttp={setNurHttp}
        />}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sichtbar.map(a => {
            const url = urlFuer(a)
            return (
              <div key={a.label} className="rounded-lg border border-line p-4 text-center space-y-2">
                <p className="text-sm font-semibold text-ink">
                  {a.label}
                  {url.startsWith('https://') && <span className="ml-1.5 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">HTTPS</span>}
                </p>
                <QRCodeSVG value={url} size={132} level="M" className="mx-auto" />
                <p className="text-xs text-ink-subtle">{a.hinweis}</p>
                <button
                  type="button"
                  onClick={() => kopieren(url)}
                  className="block w-full truncate rounded bg-panel-2 px-2 py-1 font-mono text-xs text-ink hover:bg-brand-50"
                  title="Klicken zum Kopieren"
                >
                  {kopiert === url ? 'Kopiert ✓' : url}
                </button>
                {/* PC ohne Kamera: Code an der Kassa erzeugen, am KDS eintippen */}
                {a.label.startsWith('KDS') && (
                  codeMut.data ? (
                    <div className="rounded-lg border border-brand-200 bg-brand-50 px-2 py-2 space-y-0.5">
                      <p className="font-mono text-2xl font-black tracking-[0.3em] text-brand-800">
                        {codeMut.data.code.slice(0, 3)} {codeMut.data.code.slice(3)}
                      </p>
                      <p className="text-[11px] text-brand-700">
                        Am KDS-Gerät eingeben — 10 Minuten gültig, einmal verwendbar
                      </p>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => codeMut.mutate()}
                      disabled={codeMut.isPending}
                      className="w-full rounded-lg border border-line px-2 py-1.5 text-xs font-medium text-ink-muted hover:border-brand-400 hover:text-brand-700 transition disabled:opacity-50"
                    >
                      {codeMut.isPending ? '…' : freigabe.data?.aktiv ? 'Einrichtungs-Code erzeugen' : 'Code für PC-Einrichtung (ohne Kamera)'}
                    </button>
                  )
                )}
              </div>
            )
          })}
        </div>
      </section>

      <FreigegebeneGeraete />

      <section className="rounded-xl border border-line bg-panel p-6 space-y-3">
        <h2 className="text-base font-semibold text-ink">Wie eine App aufs Handy?</h2>
        <p className="text-sm text-ink-muted">
          Nach dem Scannen die Seite zum Home-Bildschirm hinzufügen — dann startet sie
          vollbild mit eigenem Symbol, wie eine installierte App:
        </p>
        <div className="grid gap-3 sm:grid-cols-2 text-sm">
          <div className="rounded-lg bg-panel-2 p-3">
            <p className="font-semibold text-ink mb-1">Android (Chrome)</p>
            <p className="text-ink-muted">Menü ⋮ oben rechts → „Zum Startbildschirm hinzufügen"</p>
          </div>
          <div className="rounded-lg bg-panel-2 p-3">
            <p className="font-semibold text-ink mb-1">iPhone/iPad (Safari)</p>
            <p className="text-ink-muted">Teilen-Symbol → „Zum Home-Bildschirm"</p>
          </div>
        </div>
        <p className="text-xs text-ink-subtle">
          {imInternet
            ? 'Voraussetzung: Das Gerät hat Internet (WLAN oder Mobilfunk). Eine Installation braucht es auf dem Gerät nicht.'
            : 'Voraussetzung: Das Gerät ist im selben Netzwerk wie der Kassen-Rechner, und der Rechner läuft. Docker oder eine Installation braucht es auf dem Gerät nicht.'}
        </p>
      </section>
    </>
  )
}

// ---------------------------------------------------------------------------
// SB-Terminal: Geräte-URLs (Bestellterminal + Abholmonitor je Kasse)
// ---------------------------------------------------------------------------

function TerminalUrlsSektion() {
  const auth   = getAuth()!
  const kassen = auth.kassen

  const basis = (app: GeraeteApp) =>
    geraeteBasis(app, window.location.protocol, window.location.hostname)

  const [terminalBasis, setTerminalBasis] = useState(() => basis('terminal'))
  const [monitorBasis,  setMonitorBasis]  = useState(() => basis('abholmonitor'))
  const [kopiert, setKopiert] = useState<string | null>(null)

  const kopieren = (url: string, key: string) => {
    void navigator.clipboard.writeText(url)
    setKopiert(key)
    setTimeout(() => setKopiert(k => (k === key ? null : k)), 1500)
  }

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Geräte-Links</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Diese Adressen am jeweiligen Gerät im Browser (Vollbild/Kiosk-Modus) öffnen.
          Das Bestellterminal nimmt Bestellungen entgegen, der Abholmonitor zeigt die
          Bestellnummern in „Bestellt" und „Zur Abholung bereit".
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Basis-URL Bestellterminal">
          <Input value={terminalBasis} onChange={e => setTerminalBasis(e.target.value)} />
        </Field>
        <Field label="Basis-URL Abholmonitor">
          <Input value={monitorBasis} onChange={e => setMonitorBasis(e.target.value)} />
        </Field>
      </div>

      <div className="space-y-3">
        {kassen.map(k => {
          const terminalUrl = `${terminalBasis}/?kasseId=${encodeURIComponent(k.id)}`
          const monitorUrl  = `${monitorBasis}/?kasseId=${encodeURIComponent(k.id)}`
          return (
            <div key={k.id} className="rounded-lg border border-line p-4 space-y-2">
              <p className="text-sm font-semibold text-ink">{k.bezeichnung || k.kassenId}</p>
              {[
                { label: 'Bestellterminal', url: terminalUrl, key: `t-${k.id}` },
                { label: 'Abholmonitor',    url: monitorUrl,  key: `m-${k.id}` },
              ].map(zeile => (
                <div key={zeile.key} className="flex items-center gap-2">
                  <span className="w-32 shrink-0 text-xs text-ink-muted">{zeile.label}</span>
                  <code className="flex-1 truncate rounded bg-panel-2 px-2 py-1 text-xs text-ink">{zeile.url}</code>
                  <Button size="sm" variant="secondary" onClick={() => kopieren(zeile.url, zeile.key)}>
                    {kopiert === zeile.key ? 'Kopiert ✓' : 'Kopieren'}
                  </Button>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </section>
  )
}


// ---------------------------------------------------------------------------
// RKSV: Signaturerstellungseinheit (Software / A-Trust a.sign RK HSM / Signaturkarte a.sign RK CHIP)
// ---------------------------------------------------------------------------

function SeeEinheitSektion() {
  const identity    = getKasseIdentity()!
  const queryClient = useQueryClient()

  const konfig = useQuery({
    queryKey: ['see-konfig', identity.kasseId],
    queryFn:  () => seeApi.get(identity.kasseId),
  })

  const [typ, setTyp]             = useState<SeeTyp>('software')
  const [basisUrl, setBasisUrl]   = useState(ATRUST_ABNAHME_URL)
  const [benutzer, setBenutzer]   = useState('')
  const [passwort, setPasswort]   = useState('')
  const [kartePin, setKartePin]   = useState('')
  const [meldung, setMeldung]     = useState<{ typ: 'ok' | 'fehler'; text: string } | null>(null)

  useEffect(() => {
    if (!konfig.data) return
    setTyp(konfig.data.seeTyp)
    if (konfig.data.atrustBasisUrl) setBasisUrl(konfig.data.atrustBasisUrl)
    if (konfig.data.atrustBenutzer) setBenutzer(konfig.data.atrustBenutzer)
  }, [konfig.data])

  const bruecke = useQuery({
    queryKey: ['kartenbruecke', identity.kasseId],
    queryFn:  () => seeApi.kartenbruecke(identity.kasseId),
    enabled:  typ === 'atrust_chip',
    retry:    false,
  })

  const eingabe = () => ({
    seeTyp: typ,
    ...(typ === 'atrust_hsm' ? {
      atrustBasisUrl: basisUrl.trim(),
      atrustBenutzer: benutzer.trim(),
      ...(passwort ? { atrustPasswort: passwort } : {}),
    } : {}),
    ...(typ === 'atrust_chip' && kartePin ? { kartePin } : {}),
  })
  const kartenText = (r: { karte?: string | undefined; zertifikatSn?: string | undefined; hinweis?: string | undefined }) =>
    `${r.karte ?? 'Signaturkarte'}, Zertifikat ${r.zertifikatSn ?? '?'}${r.hinweis ? ` — ${r.hinweis}` : ''}`

  const testen = useMutation({
    // Karte prüfen geht bewusst OHNE PIN (kein Fehlversuch) — die PIN prüft erst „Speichern"
    mutationFn: () => seeApi.test(identity.kasseId, { seeTyp: typ, ...(typ === 'atrust_hsm' ? eingabe() : {}) }),
    onSuccess: (r) => setMeldung(r.erfolgreich
      ? { typ: 'ok',     text: typ === 'atrust_chip' ? `Karte erkannt — ${kartenText(r)}` : `Verbindung OK — ZDA ${r.zdaId}, Zertifikat ${r.zertifikatSn}` }
      : { typ: 'fehler', text: r.fehler ?? 'Verbindung fehlgeschlagen' }),
    onError: (e) => setMeldung({ typ: 'fehler', text: e instanceof Error ? e.message : 'Fehler' }),
  })

  const speichern = useMutation({
    mutationFn: () => seeApi.update(identity.kasseId, eingabe()),
    onSuccess: (r) => {
      setMeldung(r.erfolgreich
        ? { typ: 'ok',     text: `Gespeichert — die Kasse signiert jetzt mit ${
            typ === 'software' ? 'dem Software-Schlüssel (AT0)'
            : typ === 'atrust_chip' ? `der Signaturkarte (${kartenText(r)})`
            : `A-Trust (${r.zdaId})`}` }
        : { typ: 'fehler', text: r.fehler ?? 'Speichern fehlgeschlagen' })
      setPasswort('')
      setKartePin('')
      void queryClient.invalidateQueries({ queryKey: ['see-konfig', identity.kasseId] })
    },
    onError: (e) => { setKartePin(''); setMeldung({ typ: 'fehler', text: e instanceof Error ? e.message : 'Fehler' }) },
  })

  const aktuellName = (t: SeeTyp) => t === 'software' ? 'Software' : t === 'atrust_chip' ? 'Signaturkarte' : 'A-Trust HSM'

  return (
    <section className="rounded-xl border border-line bg-panel p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">Signaturerstellungseinheit (SEE)</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Womit diese Kasse RKSV-Belege signiert. Für den Echtbetrieb ist eine
          Einheit eines Vertrauensdiensteanbieters (z.&nbsp;B. A-Trust) vorgeschrieben —
          die Software-SEE ist nur für Entwicklung und Test.
        </p>
      </div>

      {konfig.data && (
        <p className="text-xs text-ink-muted">
          Aktuell: <span className="font-medium text-ink">{aktuellName(konfig.data.seeTyp)}</span>
          {' · '}ZDA {konfig.data.seeZdaId}
          {' · '}Zertifikat {konfig.data.zertifikatSn.slice(0, 16)}…
          {' · '}gültig bis {new Date(konfig.data.zertifikatGueltigBis).toLocaleDateString('de-AT')}
        </p>
      )}

      <div className="flex gap-2">
        {(['software', 'atrust_hsm', 'atrust_chip'] as SeeTyp[]).map(t => (
          <button
            key={t}
            type="button"
            onClick={() => { setTyp(t); setMeldung(null) }}
            className={`rounded-lg border px-4 py-2 text-sm font-medium transition ${
              typ === t ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-line text-ink-muted hover:text-ink'
            }`}
          >
            {t === 'software' ? 'Software (Dev)' : t === 'atrust_chip' ? 'Signaturkarte (lokal)' : 'A-Trust a.sign RK HSM'}
          </button>
        ))}
      </div>

      {typ === 'atrust_hsm' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Basis-URL">
            <Input value={basisUrl} onChange={e => setBasisUrl(e.target.value)} placeholder={ATRUST_ABNAHME_URL} />
          </Field>
          <Field label="Benutzer">
            <Input value={benutzer} onChange={e => setBenutzer(e.target.value)} placeholder="u123456789" />
          </Field>
          <Field label={konfig.data?.atrustPasswortGesetzt ? 'Passwort (leer = unverändert)' : 'Passwort'}>
            <Input type="password" value={passwort} onChange={e => setPasswort(e.target.value)} />
          </Field>
        </div>
      )}

      {typ === 'atrust_chip' && (
        <div className="space-y-3" data-testid="see-signaturkarte">
          <p className="text-sm text-ink-muted">
            A-Trust a.sign RK CHIP im Kartenleser am Kassen-PC — signiert ohne Internet. Der Leser hängt über die
            Kartenbrücke an der Kassa (ops/kartenbruecke). Mehrere Kassen dürfen dieselbe Karte nutzen.
          </p>
          {bruecke.data && !bruecke.data.erreichbar && (
            <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              {bruecke.data.fehler ?? 'Die Kartenbrücke ist nicht erreichbar.'}
            </p>
          )}
          {bruecke.data?.veraltet && (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Die Kartenbrücke am PC ist veraltet (Version {bruecke.data.version ?? 'unbekannt'}, aktuell {bruecke.data.erwartet}).
              Das Update der Kassa erneuert sie nicht — bitte am Kassen-PC einmal Kassa-Setup ausführen.
            </p>
          )}
          {bruecke.data?.erreichbar && !bruecke.data.veraltet && bruecke.data.version && (
            <p className="text-xs text-ink-muted">Kartenbrücke: Version {bruecke.data.version} (aktuell)</p>
          )}
          {konfig.data?.seeTyp === 'atrust_chip' && konfig.data.kartePinGesperrt && (
            <div role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
              Die Karte hat die gespeicherte PIN abgelehnt{konfig.data.kartePinHinweis ? ` (${konfig.data.kartePinHinweis})` : ''}.
              Die Kasse signiert erst wieder, wenn hier die richtige PIN gespeichert wird — sie versucht es nicht
              von selbst, damit die Karte nicht gesperrt wird.
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={konfig.data?.seeTyp === 'atrust_chip' && konfig.data.kartePinGesetzt && !konfig.data.kartePinGesperrt
              ? 'Karten-PIN (leer = unverändert)' : 'Karten-PIN'}>
              <Input
                type="password" inputMode="numeric" autoComplete="off" maxLength={12}
                value={kartePin} onChange={e => setKartePin(e.target.value.replace(/\D/g, ''))}
                data-testid="see-karte-pin"
              />
            </Field>
          </div>
          <p className="text-xs text-amber-700">
            ⚠️ „Speichern" prüft die PIN mit einer Probesignatur. Eine falsche PIN zählt als Fehlversuch der Karte —
            nach wenigen Fehlversuchen ist sie für immer gesperrt. Die PIN steht im PIN-Brief von A-Trust.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2">
        {(typ === 'atrust_hsm' || typ === 'atrust_chip') && (
          <Button variant="secondary" onClick={() => testen.mutate()} loading={testen.isPending}>
            {typ === 'atrust_chip' ? 'Karte prüfen (ohne PIN)' : 'Verbindung testen'}
          </Button>
        )}
        <Button onClick={() => speichern.mutate()} loading={speichern.isPending}>
          Speichern
        </Button>
      </div>

      {(typ === 'atrust_hsm' || typ === 'atrust_chip') && (
        <p className="text-xs text-amber-700">
          ⚠️ Beim Wechsel übernimmt die Kasse das A-Trust-Zertifikat — ältere Belege
          verifizieren nur noch gegen das frühere Zertifikat. Im Echtbetrieb die SEE
          nur bei einer neu angelegten Kasse wählen.
        </p>
      )}

      {meldung && (
        <p className={`text-sm ${meldung.typ === 'ok' ? 'text-green-700' : 'text-red-600'}`}>{meldung.text}</p>
      )}
    </section>
  )
}
