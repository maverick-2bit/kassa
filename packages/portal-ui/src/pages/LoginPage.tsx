/**
 * Anmeldung: Passwort + Code der Authenticator-App.
 *
 * Stufen:
 *  zugang      E-Mail + Passwort
 *  code        das Passwort stimmt, der Code der App fehlt noch
 *  einrichten  erste Anmeldung: Authenticator-App einrichten (QR-Code scannen, ersten Code bestätigen)
 */

import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { useAuth } from '../lib/auth'
import { ApiError } from '../lib/api'
import { api } from '../lib/sitzung'
import { Feld, Fehlermeldung, Karte, Knopf } from '../components/ui'

type Stufe =
  | { art: 'zugang' }
  | { art: 'code' }
  | { art: 'einrichten'; einrichtungsToken: string; secret: string; otpauthUrl: string }

/** „JBSWY3DPEHPK3PXP" → „JBSW Y3DP EHPK 3PXP" (zum Abtippen) */
const gruppiere = (secret: string) => secret.replace(/(.{4})/g, '$1 ').trim()
const nurZiffern = (s: string) => s.replace(/\D/g, '').slice(0, 6)

export function LoginPage() {
  const auth = useAuth()
  const navigate = useNavigate()
  const [stufe, setStufe] = useState<Stufe>({ art: 'zugang' })
  const [email, setEmail] = useState('')
  const [passwort, setPasswort] = useState('')
  const [code, setCode] = useState('')
  const [fehler, setFehler] = useState<string | null>(null)
  const [laeuft, setLaeuft] = useState(false)

  if (auth.sitzung) return <Navigate to="/" replace />

  const zurueck = (meldung: string | null = null) => {
    setStufe({ art: 'zugang' }); setCode(''); setPasswort(''); setFehler(meldung)
  }

  async function senden(e: FormEvent) {
    e.preventDefault()
    setFehler(null)
    setLaeuft(true)
    try {
      if (stufe.art === 'einrichten') {
        const antwort = await api.totpBestaetigen(stufe.einrichtungsToken, code)
        if (antwort.status === 'angemeldet') { auth.anmelden({ token: antwort.token, email: antwort.benutzer.email }); navigate('/', { replace: true }) }
        return
      }

      const antwort = await api.anmelden(email, passwort, stufe.art === 'code' ? code : undefined)
      if (antwort.status === 'angemeldet') {
        auth.anmelden({ token: antwort.token, email: antwort.benutzer.email })
        navigate('/', { replace: true })
      } else {
        const einrichtung = await api.totpEinrichten(antwort.einrichtungsToken)
        setStufe({ art: 'einrichten', einrichtungsToken: antwort.einrichtungsToken, secret: einrichtung.secret, otpauthUrl: einrichtung.otpauthUrl })
        setCode('')
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'code_erforderlich') {
        setStufe({ art: 'code' }); setCode(''); setFehler(null)
      } else if (err instanceof ApiError && err.status === 401 && stufe.art === 'einrichten') {
        zurueck('Die Einrichtung ist abgelaufen. Bitte neu anmelden.')
      } else {
        setFehler(err instanceof ApiError ? err.message : 'Anmeldung fehlgeschlagen.')
        if (stufe.art === 'code') setCode('')
      }
    } finally {
      setLaeuft(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-ink">Kassa Serviceportal</h1>
          <p className="mt-1 text-sm text-ink-muted">Anmeldung für den Betreiber</p>
        </div>

        <Karte className="p-6">
          <form onSubmit={(e) => void senden(e)} className="space-y-4" data-testid={`login-${stufe.art}`}>
            {stufe.art === 'zugang' && (
              <>
                <Feld id="email" label="E-Mail" type="email" autoComplete="username" autoFocus required
                  value={email} onChange={(e) => setEmail(e.target.value)} />
                <Feld id="passwort" label="Passwort" type="password" autoComplete="current-password" required
                  value={passwort} onChange={(e) => setPasswort(e.target.value)} />
              </>
            )}

            {stufe.art === 'code' && (
              <>
                <p className="text-sm text-ink-muted">Passwort stimmt. Bitte den 6-stelligen Code aus deiner Authenticator-App eingeben.</p>
                <Feld id="code" label="Code" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={6}
                  placeholder="123456" value={code} onChange={(e) => setCode(nurZiffern(e.target.value))} />
              </>
            )}

            {stufe.art === 'einrichten' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-bold text-ink">Authenticator-App einrichten</h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    Der Zugang ist mit einer zweiten Stufe geschützt. Das geht mit jeder Authenticator-App (z. B. Google Authenticator,
                    Microsoft Authenticator, Aegis).
                  </p>
                </div>
                <ol className="list-decimal space-y-1 pl-5 text-sm text-ink">
                  <li>Den QR-Code mit der App scannen — oder den Schlüssel darunter von Hand eintragen.</li>
                  <li>Den 6-stelligen Code, den die App jetzt anzeigt, unten eingeben.</li>
                </ol>
                <div className="flex justify-center">
                  <div className="rounded-lg bg-white p-3"><QRCodeSVG value={stufe.otpauthUrl} size={176} level="M" /></div>
                </div>
                <div>
                  <p className="text-xs text-ink-subtle">Schlüssel zum Abtippen</p>
                  <p data-testid="totp-secret" className="mt-0.5 select-all break-all font-mono text-sm font-semibold text-ink">{gruppiere(stufe.secret)}</p>
                </div>
                <Feld id="code" label="Code aus der App" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={6}
                  placeholder="123456" value={code} onChange={(e) => setCode(nurZiffern(e.target.value))} />
              </div>
            )}

            <Fehlermeldung>{fehler}</Fehlermeldung>

            <Knopf type="submit" className="w-full" disabled={laeuft || (stufe.art !== 'zugang' && code.length !== 6)} data-testid="login-senden">
              {laeuft ? 'Einen Moment …' : stufe.art === 'zugang' ? 'Weiter' : stufe.art === 'code' ? 'Anmelden' : 'Bestätigen und anmelden'}
            </Knopf>

            {stufe.art !== 'zugang' && (
              <button type="button" onClick={() => zurueck()} className="w-full text-center text-sm text-ink-muted hover:text-ink">‹ Zurück zur Anmeldung</button>
            )}
          </form>
        </Karte>
      </div>
    </main>
  )
}
