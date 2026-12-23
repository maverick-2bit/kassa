/**
 * Geräte-Schlüssel: Freigabe dieses Geräts über Windows Hello, Face ID oder Fingerabdruck.
 *
 * Alles, was die Kassa selbst im Browser ablegt, kann ein Aufräumprogramm löschen. Dieser Schlüssel liegt beim
 * Betriebssystem bzw. in dessen Schlüsselbund und bleibt. Gegenstück: backend services/geraete-schluessel.service.ts
 */

import {
  browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnError,
} from '@simplewebauthn/browser'
import { geraeteApi } from './api'

export const schluesselUnterstuetzt = (): boolean => browserSupportsWebAuthn()

/** Hat dieses Gerät eine eingerichtete Bildschirmsperre (PIN, Finger, Gesicht), die der Browser benutzen darf? */
export async function geraetKannSchluessel(): Promise<boolean> {
  if (!browserSupportsWebAuthn()) return false
  return platformAuthenticatorIsAvailable().catch(() => false)
}

/** Der Browser meldet Abbruch, Zeitablauf und „kein Schlüssel vorhanden" absichtlich gleich (NotAllowedError). */
function lesbar(err: unknown, abgebrochen: string): Error {
  const name = err instanceof WebAuthnError && err.cause instanceof Error ? err.cause.name : (err as Error | null)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return new Error(abgebrochen)
  if (err instanceof WebAuthnError || err instanceof DOMException) return new Error('Dieses Gerät oder dieser Browser unterstützt das nicht.')
  return err instanceof Error ? err : new Error('Das hat nicht geklappt')
}

/** Am freigegebenen Gerät, als Admin angemeldet: Schlüssel anlegen (ersetzt einen früheren). */
export async function schluesselEinrichten(): Promise<void> {
  const optionsJSON = await geraeteApi.schluesselOptionen()
  const antwort = await startRegistration({ optionsJSON }).catch((err: unknown) => {
    throw lesbar(err, 'Abgebrochen — das Gerät ist noch nicht gesichert.')
  })
  await geraeteApi.schluesselSpeichern(antwort)
}

/** Browserspeicher leer: mit dem Schlüssel ausweisen und das Geräte-Merkmal zurückbekommen. */
export async function mitSchluesselAusweisen(): Promise<{ geraetToken: string }> {
  const optionsJSON = await geraeteApi.ausweisenOptionen()
  const antwort = await startAuthentication({ optionsJSON }).catch((err: unknown) => {
    throw lesbar(err, 'Abgebrochen, oder dieses Gerät wurde noch nie gesichert. Dann bitte einen Code verwenden.')
  })
  return geraeteApi.ausweisen(antwort)
}
