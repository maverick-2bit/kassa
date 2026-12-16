import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { GERAET_FREIGABE_CODE, LoginInputSchema, PASSWORT_LINK_MINUTEN, PasswortVergessenInputSchema, PIN_LAENGE_CODE, type LoginInput } from '@kassa/shared'
import { ApiError, authApi, setupApi } from '../lib/api'
import { gemerktePinLaenge, getAuth, getGeraetToken, merkePinLaenge, setAuth } from '../lib/auth'
import { getKasseIdentity } from '../lib/kasse'
import { sichereKasseNachAnmeldung } from '../lib/kontoWechsel'
import { restzeitText, usePinSperre } from '../lib/pin-sperre'
import { leseStartseitePfad } from '../lib/startseite'
import { Field } from '../components/ui/Field'
import { Input } from '../components/ui/Input'
import { Button } from '../components/ui/Button'
import { GeraetFreigeben } from '../components/GeraetFreigeben'
import { KontenWahl } from '../components/KontenWahl'

type Tab = 'passwort' | 'pin'

/** Kassa im Internet: Dieses Gerät braucht erst einen Einrichtungs-Code (GERAETE_FREIGABE) */
const brauchtFreigabe = (err: unknown) => err instanceof ApiError && err.code === GERAET_FREIGABE_CODE

/**
 * Hat diese Installation schon Benutzer? Dann führt kein Link mehr zur Einrichtungsseite: sie ist dort
 * für alle außer dem angemeldeten Betreiber gesperrt (Einstellungen → System → Weiteren Mandanten anlegen).
 * Unbekannt (Backend nicht erreichbar) zählt wie "nicht eingerichtet" — die Abfrage darf nie blockieren.
 */
function useEingerichtet(): boolean {
  const status = useQuery({ queryKey: ['setup-status'], queryFn: setupApi.status, staleTime: 60_000, retry: false })
  return status.data?.eingerichtet === true
}

/**
 * Wohin nach der Anmeldung? Bei einem anderen Mandanten als vorher mit frischem Laden der Seite: im Speicher
 * der laufenden Seite (abgefragte Daten, gemerkte Auswahlen) steckt sonst noch der andere Betrieb.
 */
type Weiter = (pfad: string, neuLaden: boolean) => void

export function LoginPage() {
  const navigate   = useNavigate()
  // „Weiteren Mandanten anmelden" (aus dem Mandanten-Umschalter): die aktuelle Sitzung bleibt bestehen und wird beim
  // Anmelden zur Seite gelegt — nur E-Mail und Passwort, denn das PIN-Pad gehört zum Mandanten dieses Geräts.
  const [params]   = useSearchParams()
  const [weiterer] = useState(() => params.get('konto') === 'neu' && getAuth() !== null)
  // Der Mandant, in dem diese Seite geöffnet wurde (angemeldet oder zuletzt am Gerät)
  const [bisherMandantId] = useState(() => getAuth()?.mandant.id ?? getKasseIdentity()?.mandantId ?? null)
  const weiter: Weiter = (pfad, neuLaden) => (neuLaden ? window.location.assign(pfad) : navigate(pfad))
  // Ändert sich die Kasse des PIN-Pads (Mandanten-Wahl), muss das Pad neu aufgebaut werden
  const [padVersion, setPadVersion] = useState(0)
  // Ohne bekannte Kasse (frisches Gerät) zuerst den E-Mail-Login zeigen — der
  // PIN-Login setzt eine bereits gewählte Kasse voraus.
  const [tab, setTab] = useState<Tab>(() => (!weiterer && getKasseIdentity() ? 'pin' : 'passwort'))

  // Frische Installation erkennen: solange es keine Benutzer gibt, führt ein
  // Login-Formular nur in die Irre — Zugangsdaten anderer Installationen
  // funktionieren hier nicht, und genau das wird sonst als „kaputt" gemeldet.
  // Bei Fehlern (Backend noch nicht erreichbar) im Zweifel das normale Login
  // zeigen — die Statusabfrage darf die Anmeldung nie blockieren.
  const setupStatus = useQuery({
    queryKey:  ['setup-status'],
    queryFn:   setupApi.status,
    staleTime: 60_000,
    retry:     false,
  })
  const frisch = setupStatus.data?.eingerichtet === false

  return (
    <div className="min-h-screen flex items-center justify-center px-4 bg-panel-2">
      <div className="w-full max-w-md">
        <header className="mb-6 text-center">
          <div className="inline-flex items-center justify-center h-12 w-12 rounded-xl bg-brand-500 text-white mb-3">
            <svg className="h-7 w-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h18v4H3zM3 11h18v10H3zM7 15h2M7 18h2"/>
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-ink">{frisch ? 'Willkommen' : weiterer ? 'Weiteren Mandanten anmelden' : 'Anmeldung'}</h1>
        </header>

        {frisch && (
          <div className="mb-4 rounded-xl border-2 border-brand-300 bg-brand-50 p-5 text-center space-y-3">
            <p className="text-sm font-semibold text-ink">
              Diese Kassa ist noch nicht eingerichtet.
            </p>
            <p className="text-xs text-ink-muted">
              Es gibt hier noch keine Benutzer — Zugangsdaten von einer anderen
              Installation funktionieren nicht. Zuerst die Ersteinrichtung
              durchführen; die dabei vergebenen Admin-Zugangsdaten gelten dann
              für dieses Gerät.
            </p>
            <Button className="w-full" onClick={() => { window.location.href = '/setup' }}>
              Jetzt Kasse einrichten →
            </Button>
          </div>
        )}

        {weiterer && (
          <p data-testid="login-weiterer-mandant" className="mb-4 rounded-md border border-line bg-panel p-3 text-center text-xs text-ink-muted">
            Ihre aktuelle Anmeldung bleibt bestehen. Danach wechseln Sie in der Kopfleiste mit einem Klick zwischen den Mandanten.
          </p>
        )}

        {/* Tab-Umschalter */}
        {!weiterer && (
          <div className="flex rounded-lg border border-line bg-panel-2 p-1 mb-4">
            {(['pin', 'passwort'] as Tab[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition ${
                  tab === t
                    ? 'bg-panel shadow-sm text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t === 'pin' ? 'PIN' : 'E-Mail & Passwort'}
              </button>
            ))}
          </div>
        )}

        {tab === 'pin'
          ? <PinLoginForm key={padVersion} bisherMandantId={bisherMandantId} onWeiter={weiter} onMandantGewaehlt={() => setPadVersion(v => v + 1)} />
          : <PasswortLoginForm bisherMandantId={bisherMandantId} onWeiter={weiter} />
        }

        {weiterer && (
          <p className="mt-4 text-center text-xs">
            <button
              type="button"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
              className="text-brand-600 hover:underline"
            >
              Abbrechen
            </button>
          </p>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// PIN-Login
// ---------------------------------------------------------------------------

function PinLoginForm({ bisherMandantId, onWeiter, onMandantGewaehlt }: {
  bisherMandantId:   string | null
  onWeiter:          Weiter
  onMandantGewaehlt: () => void
}) {
  const eingerichtet          = useEingerichtet()
  const [pin, setPin]         = useState('')
  const [fehler, setFehler]   = useState<string | null>(null)
  const inputRef              = useRef<HTMLInputElement>(null)
  const sperre                = usePinSperre()
  // PIN, die auf die Freigabe dieses Geräts wartet
  const [wartendePin, setWartendePin] = useState<string | null>(null)

  const identity = getKasseIdentity()

  // PIN-Länge des Betriebs (4 oder 6): zuletzt bekannte sofort, dann frisch vom
  // Server — das Feld schickt nach der letzten Ziffer automatisch ab.
  const [pinLaenge, setPinLaenge] = useState(gemerktePinLaenge)
  const pinInfo = useQuery({
    queryKey:  ['pin-info', identity?.kasseId],
    queryFn:   () => authApi.pinInfo(identity!.kasseId),
    enabled:   !!identity,
    staleTime: 60_000,
    retry:     false,
  })
  useEffect(() => {
    if (!pinInfo.data) return
    setPinLaenge(pinInfo.data.pinLaenge)
    merkePinLaenge(pinInfo.data.pinLaenge)
  }, [pinInfo.data])

  const mutation = useMutation({
    mutationFn: authApi.pinLogin,
    onSuccess: async (data) => {
      setAuth(data)
      // Kasse wechseln: wenn aktuelle Kasse nicht in den zugewiesenen ist, auf die zuletzt benutzte bzw. erste umschalten
      sichereKasseNachAnmeldung(data)
      const kasseId = getKasseIdentity()?.kasseId
      const pfad = kasseId ? await leseStartseitePfad(kasseId) : '/tische'
      onWeiter(pfad, data.mandant.id !== bisherMandantId)
    },
    onError: (err, eingabe) => {
      setPin('')
      if (brauchtFreigabe(err)) { setFehler(null); setWartendePin(eingabe.pin); return }
      inputRef.current?.focus()
      // Zu viele Fehlversuche: Countdown statt Meldung — bis dahin prüft der Server nichts
      if (sperre.uebernimm(err)) { setFehler(null); return }
      // Betrieb wurde auf eine andere PIN-Länge umgestellt → Feld anpassen
      if (err instanceof ApiError && err.code === PIN_LAENGE_CODE && err.pinLaenge) {
        setPinLaenge(err.pinLaenge === 6 ? 6 : 4)
        merkePinLaenge(err.pinLaenge)
        setFehler(`PINs haben jetzt ${err.pinLaenge} Ziffern — bitte erneut eingeben.`)
        return
      }
      setFehler(err instanceof Error ? err.message : 'PIN ungültig')
    },
  })

  /** Geräte-Merkmal mitschicken: ein Fremder kann dieses Gerät dann nicht aussperren */
  const anmelden = (kasseId: string, eingabe: string, geraetToken = getGeraetToken()) => {
    mutation.mutate({ kasseId, pin: eingabe, ...(geraetToken ? { geraetToken } : {}) })
  }

  const handleDigit = (d: string) => {
    if (sperre.gesperrt) return
    const next = (pin + d).slice(0, pinLaenge)
    setPin(next)
    setFehler(null)
    if (next.length === pinLaenge && identity) anmelden(identity.kasseId, next)
  }

  const handleDelete = () => setPin(p => p.slice(0, -1))

  if (!identity) {
    return (
      <div className="rounded-xl bg-panel shadow-sm border border-line p-6 text-center">
        {eingerichtet ? (
          <p className="text-sm text-ink-muted">
            Dieses Gerät kennt noch keine Kasse. Einmal mit E-Mail und Passwort anmelden — danach geht es mit dem PIN.
          </p>
        ) : (
          <>
            <p className="text-sm text-ink-muted">Keine Kasse eingerichtet.</p>
            <button type="button" onClick={() => window.location.href = '/setup'} className="mt-2 text-sm text-brand-600 hover:underline">
              Kasse einrichten →
            </button>
          </>
        )}
      </div>
    )
  }

  if (wartendePin) {
    return (
      <GeraetFreigeben
        onFreigegeben={(geraetToken) => { setWartendePin(null); anmelden(identity.kasseId, wartendePin, geraetToken) }}
        onAbbrechen={() => setWartendePin(null)}
      />
    )
  }

  return (
    <div className="rounded-xl bg-panel shadow-sm border border-line p-6">
      <KontenWahl onGewaehlt={onMandantGewaehlt} />
      <p className="text-center text-sm text-ink-muted mb-5">PIN eingeben</p>

      {/* PIN-Punkte */}
      <div className="flex justify-center gap-3 mb-6">
        {Array.from({ length: pinLaenge }, (_, i) => (
          <div
            key={i}
            className={`h-4 w-4 rounded-full border-2 transition ${
              pin.length > i
                ? 'bg-brand-500 border-brand-500'
                : 'bg-panel border-line-strong'
            }`}
          />
        ))}
      </div>

      {sperre.gesperrt && (
        <div role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 text-center">
          Zu viele falsche PIN-Eingaben — wieder möglich in{' '}
          <span className="font-semibold tabular-nums">{restzeitText(sperre.restSekunden)}</span>
        </div>
      )}

      {fehler && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 text-center">
          {fehler}
        </div>
      )}

      {/* Numpad */}
      <div className="grid grid-cols-3 gap-2">
        {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((d, i) => (
          <button
            key={i}
            type="button"
            disabled={mutation.isPending || sperre.gesperrt || d === ''}
            onClick={() => d === '⌫' ? handleDelete() : handleDigit(d)}
            className={`h-14 rounded-xl text-xl font-semibold transition ${
              d === ''
                ? 'cursor-default'
                : d === '⌫'
                ? 'bg-panel-2 hover:bg-panel-2 text-ink-muted'
                : 'bg-panel-2 hover:bg-brand-50 hover:text-brand-700 border border-line text-ink'
            } disabled:opacity-50`}
          >
            {d}
          </button>
        ))}
      </div>

      {/* Hidden input für Keyboard auf Tablets */}
      <input
        ref={inputRef}
        type="tel"
        value={pin}
        onChange={(e) => {
          if (sperre.gesperrt) return
          const v = e.target.value.replace(/\D/g, '').slice(0, pinLaenge)
          setPin(v)
          setFehler(null)
          if (v.length === pinLaenge && identity) anmelden(identity.kasseId, v)
        }}
        className="sr-only"
        aria-hidden
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Passwort-Login
// ---------------------------------------------------------------------------

function PasswortLoginForm({ bisherMandantId, onWeiter }: { bisherMandantId: string | null; onWeiter: Weiter }) {
  const eingerichtet = useEingerichtet()
  const [serverFehler, setServerFehler] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(LoginInputSchema),
    defaultValues: { email: '', passwort: '' },
  })

  const [vergessen, setVergessen] = useState(false)

  const mutation = useMutation({
    mutationFn: authApi.login,
    onSuccess: async (data) => {
      setAuth(data)
      // Aktive Kasse sicherstellen: wenn keine oder eine nicht (mehr) zugewiesene
      // Kasse gewählt ist, auf die zuletzt benutzte bzw. erste umschalten. Wichtig bei
      // mehreren Kassen — sonst bleibt keine aktive Kasse gesetzt und Seiten crashen.
      sichereKasseNachAnmeldung(data)
      const kasseId = getKasseIdentity()?.kasseId
      // Erstpasswort: die Startseite fragt der Server erst nach der Änderung ab — die Pflicht-Seite kommt ohnehin davor
      const pfad = data.user.passwortAendern ? '/kasse' : kasseId ? await leseStartseitePfad(kasseId) : '/tische'
      onWeiter(pfad, data.mandant.id !== bisherMandantId)
    },
    onError: (err, eingabe) => {
      if (brauchtFreigabe(err)) { setAuswahl(null); setServerFehler(null); setWartend(eingabe); return }
      // Dieselbe E-Mail + dasselbe Passwort in mehreren Betrieben → Betrieb wählen lassen
      if (err instanceof ApiError && err.mandantAuswahl && err.mandantAuswahl.length > 1) {
        setAuswahl(err.mandantAuswahl)
        setServerFehler(null)
        return
      }
      setAuswahl(null)
      setServerFehler(err instanceof Error ? err.message : 'Login fehlgeschlagen')
    },
  })

  // Anmeldung, die auf die Freigabe dieses Geräts wartet
  const [wartend, setWartend] = useState<LoginInput | null>(null)
  const [auswahl, setAuswahl] = useState<Array<{ id: string; firmenname: string }> | null>(null)
  const letzteEingabe = useRef<LoginInput | null>(null)

  const anmelden = (data: LoginInput, mandantId?: string) => {
    setServerFehler(null)
    letzteEingabe.current = data
    // Auch der E-Mail-Login verlängert das Geräte-Merkmal (gleiches Gerät, gleicher Topf)
    const geraetToken = getGeraetToken()
    // Der Server erkennt den Betrieb am Passwort; nur bei mehreren Treffern wird er hier ausdrücklich gewählt
    mutation.mutate({
      ...data,
      ...(geraetToken ? { geraetToken } : {}),
      ...(mandantId ? { mandantId } : {}),
    })
  }

  if (wartend) {
    return (
      <GeraetFreigeben
        onFreigegeben={(geraetToken) => { setWartend(null); mutation.mutate({ ...wartend, geraetToken }) }}
        onAbbrechen={() => setWartend(null)}
      />
    )
  }

  if (vergessen) return <PasswortVergessenForm onZurueck={() => setVergessen(false)} />

  return (
    <form
      onSubmit={handleSubmit((data) => anmelden(data))}
      className="rounded-xl bg-panel shadow-sm border border-line p-6 space-y-4"
      noValidate
    >
      <Field label="E-Mail" htmlFor="email" required error={errors.email?.message}>
        <Input id="email" type="email" autoComplete="email" autoFocus invalid={!!errors.email} {...register('email')} />
      </Field>
      <Field label="Passwort" htmlFor="passwort" required error={errors.passwort?.message}>
        <Input id="passwort" type="password" autoComplete="current-password" invalid={!!errors.passwort} {...register('passwort')} />
      </Field>
      {serverFehler && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{serverFehler}</div>
      )}
      {auswahl && (
        <div className="rounded-md border border-line bg-panel-2 p-3 space-y-2" data-testid="login-betrieb-auswahl">
          <p className="text-sm font-medium text-ink">Mit dieser E-Mail gibt es Konten in mehreren Betrieben — wo möchtest du dich anmelden?</p>
          {auswahl.map(b => (
            <button
              key={b.id}
              type="button"
              disabled={mutation.isPending}
              onClick={() => letzteEingabe.current && anmelden(letzteEingabe.current, b.id)}
              className="block w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-left text-sm font-medium text-ink hover:border-brand-400 hover:bg-brand-50"
            >
              {b.firmenname}
            </button>
          ))}
        </div>
      )}
      <div className="pt-2 border-t border-line">
        <Button type="submit" loading={mutation.isPending} className="w-full">Einloggen</Button>
      </div>
      {eingerichtet && (
        <p className="text-center text-xs">
          <button type="button" onClick={() => setVergessen(true)} className="text-brand-600 hover:underline" data-testid="passwort-vergessen">
            Passwort vergessen?
          </button>
        </p>
      )}
      {!eingerichtet && (
        <p className="text-center text-xs text-ink-muted pt-1">
          Noch keine Kasse?{' '}
          <button type="button" onClick={() => window.location.href = '/setup'} className="text-brand-600 hover:underline">
            Kasse einrichten
          </button>
        </p>
      )}
    </form>
  )
}

// ---------------------------------------------------------------------------
// Passwort vergessen
// ---------------------------------------------------------------------------

function PasswortVergessenForm({ onZurueck }: { onZurueck: () => void }) {
  const [email, setEmail] = useState('')
  const [pruefung, setPruefung] = useState<string | null>(null)
  const mutation = useMutation({ mutationFn: authApi.passwortVergessen })
  const absenden = () => {
    const geprueft = PasswortVergessenInputSchema.safeParse({ email })
    setPruefung(geprueft.success ? null : 'Ungültige E-Mail-Adresse')
    if (geprueft.success) mutation.mutate(geprueft.data.email)
  }

  if (mutation.data) {
    return (
      <div className="rounded-xl bg-panel shadow-sm border border-line p-6 space-y-4" data-testid="passwort-vergessen-antwort">
        {mutation.data.mailAktiv ? (
          <p className="text-sm text-ink">
            Wenn es zu <span className="font-medium">{email.trim()}</span> ein Konto gibt, ist jetzt eine Mail mit einem
            Link unterwegs. Der Link gilt {PASSWORT_LINK_MINUTEN} Minuten. Keine Mail da? Auch im Spam-Ordner nachsehen.
          </p>
        ) : (
          <p className="text-sm text-ink">
            Diese Kassa kann keine Mails verschicken. Bitte den Administrator fragen — er kann das Passwort in der
            Benutzerverwaltung zurücksetzen.
          </p>
        )}
        <Button variant="secondary" className="w-full" onClick={onZurueck}>Zurück zur Anmeldung</Button>
      </div>
    )
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); absenden() }}
      className="rounded-xl bg-panel shadow-sm border border-line p-6 space-y-4"
      noValidate
    >
      <p className="text-sm text-ink-muted">
        Gib die E-Mail-Adresse deines Kontos ein. Du bekommst einen Link, mit dem du ein neues Passwort festlegst.
      </p>
      <Field label="E-Mail" htmlFor="vergessen-email" required error={pruefung ?? undefined}>
        <Input id="vergessen-email" type="email" autoComplete="email" autoFocus invalid={!!pruefung} value={email} onChange={e => setEmail(e.target.value)} />
      </Field>
      {mutation.error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {mutation.error instanceof Error ? mutation.error.message : 'Anfrage fehlgeschlagen'}
        </div>
      )}
      <div className="pt-2 border-t border-line space-y-2">
        <Button type="submit" loading={mutation.isPending} disabled={!email.trim()} className="w-full">Link schicken</Button>
        <Button type="button" variant="secondary" className="w-full" onClick={onZurueck}>Zurück</Button>
      </div>
    </form>
  )
}
